/* Eye tracker component — third-party license details in THIRD_PARTY_NOTICES.md */

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useReducedMotion } from "@/shared/hooks/useReducedMotion";
import type { GazePoint, RobotExpression } from "@/features/robot/robotIdle";
import "@/features/workbench/styles/eye-tracker.css";

/* ══ Eye tracker ═══════════════════════════════════════════
   A ball with two eyes that watches your cursor, wherever it is
   on the page.

   ── THE EYES ARE ON THE BALL, NOT IN FRONT OF IT ───────────
   The easy version slides two shapes toward the pointer, and it
   reads as stickers on a disc. Here each eye is a point on the
   sphere's surface: looking left turns the ball, so an eye
   travels along the curve, and the one heading for the rim
   moves less and narrows as it turns away from you while the
   other swings wide. That foreshortening is the whole trick —
   it is what makes a flat circle read as something round.

   One turn (yaw and pitch) is the state, sprung toward where
   the pointer is; both eyes are read off it, so they can never
   disagree. It relaxes back to facing you when the pointer
   leaves the window, and it blinks on its own now and then.

   Written straight to the DOM every frame, never through state:
   a pointer move is not a render. */

/* ── inlined from lab/spring ──────────────────────── */
/* ── one spring, for everything that settles ───────────────
   The maths was already on this bench twice, copied by hand:
   Humidity's wheel and Brightness's column both accumulate
   velocity toward a target, damp it, and snap when both the
   delta and the velocity fall under 0.02. Two copies is a
   coincidence; five would be a policy, so it comes out here
   before the elastic blocks are written against it.

   The two shipped copies are deliberately NOT refactored onto
   this. They work, they are tuned, and rewriting the innards
   of two live components to prove a point about duplication
   is how a good afternoon becomes a bad one. This is the one
   new code uses.

   Frames, not milliseconds. `dt` is expressed in sixtieths of
   a second and the damping is RAISED to it rather than
   multiplied by it, so a dropped frame decays the same amount
   of energy as the two frames it replaced. Multiplying is the
   version that makes a spring behave differently on a busy
   page, which is the hardest kind of bug to see.

   The loop parks itself the moment the value has settled.
   CLAUDE.md is not complimentary about the one permanent
   requestAnimationFrame already on this bench and there is no
   case for five more. */

const R = 50; /* the ball's radius, in the 100-unit viewBox */

/* ── the eyes: a style, and where they rest ─────────────────
   Every style is two rounded rectangles, the same size as each
   other — the difference between styles is only their width,
   height and corner — so they all ride the same sphere and
   blink the same way. Any difference in SIZE between the two is
   depth, worked out from the turn, never drawn in.

   The face goes where you are: straight on, centred and level
   when you are on top of it, and it comes back to centre when
   the pointer leaves the window. */
type Eye = { w: number; h: number; r: number };

const STYLES: Record<string, Eye> = {
  Slant: { w: 9, h: 15, r: 4.5 },
  Dots: { w: 11, h: 11, r: 5.5 },
  Squares: { w: 12, h: 12, r: 3.5 },
};
/* half the gap between the eyes, as a fraction of the radius */
const GAP = 0.19;
/* how far a look to a corner tilts the pair, in degrees at the
   rim — a glance up and right leans them back, like the logo */
const TILT = 64;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/* ── it talks back when you poke it ─────────────────────────
   A press on the toy (never on the mark) opens a little chat
   bubble off its lower right — the pet's bubble, same shape and
   tints — types one short line into it a letter at a time,
   holds it to be read, and folds it away. Never the same line
   twice running. */
const LINES = [
  "Hey, I see you.",
  "Boop.",
  "That tickles.",
  "Hi there!",
  "Stop poking me.",
  "I'm watching you.",
  "Again? Okay.",
  "You found me.",
];
const TINTS = ["var(--brand-deep)", "var(--ok)", "var(--bad)"];
const KEY_MS = 38;
const HOLD_MS = 1500;

/* ── the body, in three shapes ──────────────────────────────
   The eyes are worked out on a sphere whatever the body is, so
   the turn reads the same on all three; the body is only the
   outline they are clipped to. The cube is a soft square, the
   pill lies on its side — both keep the eyes' resting spot
   inside them. */
const SHAPES: Record<string, string> = {
  Ball: "M50 0 A50 50 0 1 1 49.99 0 Z",
  /* a smaller circle, the same area as the hexagon, for the mark
     that changes between the two */
  Circle: "M50 7 A43 43 0 1 1 49.99 7 Z",
  Cube: "M30 6 H70 A24 24 0 0 1 94 30 V70 A24 24 0 0 1 70 94 H30 A24 24 0 0 1 6 70 V30 A24 24 0 0 1 30 6 Z",
  Pill: "M34 17 H66 A33 33 0 0 1 66 83 H34 A33 33 0 0 1 34 17 Z",
  /* six sides with softened corners: stood on a point, and lying
     on a flat side */
  Hexagon: "M59.53 8.50 L81.18 21.00 Q90.70 26.50 90.70 37.50 L90.70 62.50 Q90.70 73.50 81.18 79.00 L59.53 91.50 Q50.00 97.00 40.47 91.50 L18.82 79.00 Q9.30 73.50 9.30 62.50 L9.30 37.50 Q9.30 26.50 18.82 21.00 L40.47 8.50 Q50.00 3.00 59.53 8.50 Z",
  "Hex flat": "M91.50 59.53 L79.00 81.18 Q73.50 90.70 62.50 90.70 L37.50 90.70 Q26.50 90.70 21.00 81.18 L8.50 59.53 Q3.00 50.00 8.50 40.47 L21.00 18.82 Q26.50 9.30 37.50 9.30 L62.50 9.30 Q73.50 9.30 79.00 18.82 L91.50 40.47 Q97.00 50.00 91.50 59.53 Z",
};

/* ── morphing between shapes ────────────────────────────────
   The shapes are written as different kinds of path — arcs for
   the ball and the pill, lines and curves for the hexagon — so
   they cannot be tweened as they are. Each is read instead as
   its distance from the centre at a set of evenly spaced angles
   (they are all star-shaped about the centre, so a ray from the
   middle crosses each edge once), and a morph is those distances
   eased from one set to the other and drawn back out as a path.
   Measured once per shape, off the browser's own hit-testing,
   and kept. */
const RAYS = 120;
const radii = new Map<string, number[]>();

function measure(shape: string): number[] {
  const hit = radii.get(shape);
  if (hit) return hit;
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", SHAPES[shape] ?? SHAPES.Ball);
  svg.appendChild(path);
  document.body.appendChild(svg);
  const pt = svg.createSVGPoint();
  const out: number[] = [];
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2 - Math.PI / 2;
    let lo = 0, hi = 60;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) / 2;
      pt.x = 50 + Math.cos(a) * mid;
      pt.y = 50 + Math.sin(a) * mid;
      if (path.isPointInFill(pt)) lo = mid; else hi = mid;
    }
    out.push(lo);
  }
  svg.remove();
  radii.set(shape, out);
  return out;
}

function outline(r: number[]): string {
  let d = "";
  r.forEach((v, i) => {
    const a = (i / r.length) * Math.PI * 2 - Math.PI / 2;
    d += `${i ? "L" : "M"}${(50 + Math.cos(a) * v).toFixed(2)} ${(50 + Math.sin(a) * v).toFixed(2)}`;
  });
  return d + "Z";
}

// 眼型用球面上的局部坐标绘制。只有睁眼使用原来的动态圆角矩形，
// 其余笔画和小道具共用同一个投影，斜视时不会悬在球体表面。
function eyeArtwork(mood: RobotExpression, right: boolean) {
  switch (mood) {
    case "starry":
      return <path className="eyt-star" d="M0-14C2-5 3-3 11 0C3 3 2 5 0 14C-2 5-3 3-11 0C-3-3-2-5 0-14Z" />;
    case "bashful":
      return <>
        <path className="eyt-expr" d="M-7.5 0 Q0 -7 7.5 0" strokeWidth="5.5" />
        <path className="eyt-expr eyt-blush" transform={right ? undefined : "scale(-1 1)"}
          d="M5 8l-3 5 M12 8l-3 5" strokeWidth="3.3" />
      </>;
    case "skeptical":
      return right
        ? <path className="eyt-expr" d="M-7 1L7 3" strokeWidth="6.5" />
        : <path className="eyt-expr eyt-raised" d="M-9-13 Q-6-19 6-15" strokeWidth="4.6" />;
    case "delighted":
      return <path className="eyt-grin" d="M-10 4C-8-12 8-12 10 4Q10 8 7 6Q0-2-7 6Q-10 8-10 4Z" />;
    case "hearts":
      return <path className="eyt-heart" d="M0-4C-4-13-15-7-8 2L0 10L8 2C15-7 4-13 0-4Z" />;
    case "dizzy":
      return <g transform={right ? "scale(-1 1)" : undefined}>
        <path className="eyt-expr eyt-spiral" d="M0 1C4 2 5-4 0-5C-7-7-11 4-4 8C4 13 13 4 8-6" strokeWidth="4.1" />
      </g>;
    case "peek":
      return right
        ? <path className="eyt-peek" d="M-8-2Q-8-6-4-6L5-7Q8-7 8-3C8 12-8 12-8-2Z" />
        : <path className="eyt-expr" d="M-8 0 Q0 5 8 0" strokeWidth="5.6" />;
    case "squint":
      return <path className="eyt-slit" transform={right ? "scale(-1 1)" : undefined}
        d="M-9-2Q-9-4-6-4L7-2C12-1 10 4 5 4L-5 3Q-9 3-9-2Z" />;
    case "happy":
      return <path className="eyt-expr" d="M-8 3 Q0 -9 8 3" strokeWidth="5.8" />;
    case "sleepy":
      return <path className="eyt-expr" d="M-8 -1 Q0 6 8 -1" strokeWidth="5.4" />;
    case "squeezed":
      return <path className="eyt-expr" d={right ? "M7-7L-7 0L7 7" : "M-7-7L7 0L-7 7"} strokeWidth="5.8" />;
    case "wink":
      return right && <path className="eyt-expr" d="M-8 3 Q0 -8.5 8 3" strokeWidth="6.2" />;
    case "furrow":
      return <path className="eyt-expr eyt-furrow-brow" d={right ? "M-9-11L9-17" : "M-9-17L9-11"} strokeWidth="4.2" />;
    case "panic":
      return <g className="eyt-panic">
        <circle className="eyt-panic-sclera" r={right ? 8.2 : 10} />
        <circle className="eyt-panic-pupil" r="3.1" />
        <path className="eyt-expr" d={right ? "M-7-16L9-11" : "M-9-12L7-17"} strokeWidth="3.6" />
      </g>;
  }
}

// 一侧眨眼或挑眉时，另一侧仍能随指针自然眨眼。
function openEye(mood: RobotExpression, right: boolean, eye: Eye): Eye | null {
  switch (mood) {
    case "neutral": return eye;
    case "wink": return right ? null : eye;
    case "skeptical": return right ? null : { ...eye, h: eye.h * .78 };
    case "curious": return { ...eye, w: eye.w * 1.06, h: eye.h * (right ? .66 : 1.16) };
    case "focused": return { ...eye, w: eye.w * 1.06, h: eye.h * .76 };
    case "furrow": return { ...eye, w: eye.w * 1.06, h: eye.h * .72 };
    case "wake": return { ...eye, w: eye.w * 1.12, h: eye.h * 1.16 };
    default: return null;
  }
}

export function EyeTracker({
  /* how far the ball turns toward the pointer, 0..100 */
  follow = 60,
  /* how much the turn overshoots and settles, 0..100 */
  bounce = 30,
  size = 100,
  shape = "Cube",
  eyes: look = "Slant",
  /* the eyes' size against the body; a small mark wants them
     bigger than a big one does to read at all */
  eyeScale = 1,
  /* the eyes' width on its own, for a thinner or fuller stroke */
  eyeWidth = 1,
  /* how round the eyes' corners are, 1 fully round; below 1 they
     start to square off */
  eyeRound = 1,
  /* the eyes' height on its own */
  eyeHeight = 1,
  /* a mark rather than a toy: it ignores the pointer, looks
     straight ahead, glances somewhere every five seconds and
     blinks every two */
  idle = false,
  /* the box it watches inside, as a selector; left unset it is the
     card, stage or board it sits in */
  within,
  /* Include the navigation and header above the chosen panel. */
  extendToViewportOrigin = false,
  /* Disable click-to-talk bubble when hosted inside a clickable shell like Dynamic Island. */
  interactive = true,
  smile = false,
  expression = "neutral",
  gazeTarget = null,
  className,
}: {
  follow?: number;
  bounce?: number;
  size?: number;
  shape?: string;
  eyes?: string;
  eyeScale?: number;
  eyeWidth?: number;
  eyeRound?: number;
  eyeHeight?: number;
  idle?: boolean;
  within?: string;
  extendToViewportOrigin?: boolean;
  interactive?: boolean;
  smile?: boolean;
  expression?: RobotExpression;
  /** 短时追视移动中的元素，可直接沿用眼球的弹簧，无需逐帧重渲染。 */
  gazeTarget?: GazePoint | HTMLElement | null;
  className?: string;
} = {}) {
  const still = useReducedMotion();
  const mood = still ? "neutral" : expression;
  const box = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState("");
  const [talking, setTalking] = useState(false);
  const [tint, setTint] = useState(TINTS[0]);
  const turn = useRef(0);
  const lastLine = useRef(-1);
  useEffect(() => () => { turn.current++; }, []);
  const poke = async () => {
    if (idle || !interactive) return;
    const mine = ++turn.current;
    const pool = LINES.map((_, i) => i).filter((i) => i !== lastLine.current);
    const i = pool[Math.floor(Math.random() * pool.length)];
    lastLine.current = i;
    const line = LINES[i];
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    setTint(TINTS[Math.floor(Math.random() * TINTS.length)]);
    setTyped(still ? line : "");
    setTalking(true);
    for (let k = 1; !still && k <= line.length; k++) {
      await wait(KEY_MS + Math.random() * 30);
      if (mine !== turn.current) return;
      setTyped(line.slice(0, k));
    }
    await wait(HOLD_MS);
    if (mine !== turn.current) return;
    setTalking(false);
  };
  const eyes = useRef<(SVGGElement | null)[]>([]);
  const knobs = useRef({ follow, bounce, eyeScale });
  const pupils = useRef<(SVGRectElement | null)[]>([]);
  const projections = useRef<(SVGGElement | null)[]>([]);
  const gazeRef = useRef(gazeTarget);
  const resumeRef = useRef<(() => void) | null>(null);
  const base = STYLES[look] ?? STYLES.Slant;
  const lids = useMemo(() => {
    const eye = {
      w: base.w * eyeScale * eyeWidth,
      h: base.h * eyeScale * eyeHeight,
      r: base.r * eyeScale * eyeWidth * eyeRound,
    };
    return [openEye(mood, false, eye), openEye(mood, true, eye)];
  }, [base, eyeScale, eyeWidth, eyeHeight, eyeRound, mood]);
  const eyeNow = useRef(lids);
  useLayoutEffect(() => {
    knobs.current = { follow, bounce, eyeScale };
    eyeNow.current = lids;
    gazeRef.current = gazeTarget;
    resumeRef.current?.();
  }, [follow, bounce, eyeScale, lids, gazeTarget]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    /* where the face is on the ball (fractions of the radius),
       its speed, and where it is heading — one spring on a point,
       read as a turn when the eyes are drawn */
    const t = { x: 0, y: 0, vx: 0, vy: 0 };
    // 编排视线优先，但不覆盖指针目标。动作一结束便回到最新指针或正前方。
    const aimPoint = { x: 0, y: 0 };
    let raf = 0;
    let prev = 0;
    let blink = 0;
    let nextBlink = performance.now() + 2200;

    const draw = (now: number) => {
      /* a blink is 160ms down and up, as a squash on each eye */
      let lid = 1;
      if (!still && now > nextBlink) {
        blink = now;
        nextBlink = now + (idle ? 2000 : 2600 + Math.random() * 3200);
      }
      const since = now - blink;
      if (blink && since < 160) {
        const opening = since / 160;
        lid = 1 - .92 * Math.sin(Math.PI * (opening < .35 ? opening / .7 : .5 + (opening - .35) / 1.3));
      }

      /* the turn that brings the front of the ball to the face's
         spot: yaw about the vertical, pitch about the horizontal */
      const as = (v: number) => Math.asin(clamp(v, -0.92, 0.92));
      const yaw = as(t.x);
      const pitch = -as(t.y);
      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      /* the pair leans with a diagonal look and stands level on
         the axes: up-right and down-left lean one way, the other
         two the other, nothing straight on */
      const tilt = TILT * t.x * t.y;
      /* bigger eyes stand a little further apart */
      const g0 = GAP * Math.max(1, knobs.current.eyeScale * 0.8);

      [-g0, g0].forEach((x0, i) => {
        const g = eyes.current[i];
        if (!g) return;
        /* the eye as a point on the unit sphere, either side of
           the front, turned with the ball */
        const z0 = Math.sqrt(1 - x0 * x0);
        const x1 = x0 * cy + z0 * sy;
        const z1 = -x0 * sy + z0 * cy;
        const y2 = -z1 * sp;
        const z2 = z1 * cp;
        /* depth: the eye nearer the rim is further from you, so it
           is smaller all over and narrower still across the turn */
        const near = clamp(z2, 0, 1);
        const k = 0.45 + 0.55 * near;
        const sx = k * (0.7 + 0.3 * near);
        /* ── the size is written as a size, never as a scale ──
           A scale stretches the corner with the shape: an eye
           narrowed for depth or squashed by a blink had elliptical
           corners, rounder on one side than the other. Writing the
           width and height directly keeps every corner the same
           radius, clamped so it never exceeds half a side. */
        const e0 = eyeNow.current[i];
        const rect = pupils.current[i];
        if (rect && e0) {
          const w = e0.w * sx;
          const h = Math.max(.6, e0.h * k * lid);
          rect.setAttribute("x", (-w / 2).toFixed(2));
          rect.setAttribute("y", (-h / 2).toFixed(2));
          rect.setAttribute("width", w.toFixed(2));
          rect.setAttribute("height", h.toFixed(2));
          rect.setAttribute("rx", Math.min(e0.r, w / 2, h / 2).toFixed(2));
        }
        projections.current[i]?.setAttribute("transform", `scale(${sx.toFixed(3)} ${k.toFixed(3)})`);
        g.setAttribute(
          "transform",
          `translate(${(50 + x1 * R).toFixed(2)} ${(50 + y2 * R).toFixed(2)}) rotate(${tilt.toFixed(2)})`,
        );
        g.style.opacity = z2 < 0.05 ? "0" : "1";
      });
    };

    /* ── it only runs while it can be seen ───────────────────
       Off screen or in a background tab the loop stops; it starts
       again the moment the ball comes back into view */
    if (still) {
      // 静态头像只画一次，不启动眨眼、指针监听或逐帧循环。
      draw(performance.now());
      return;
    }
    let seen = true;
    let wakeTimer = 0;
    const followElement = (subject: HTMLElement) => {
      const source = el.getBoundingClientRect();
      const target = subject.getBoundingClientRect();
      const dx = target.left + target.width / 2 - source.left - source.width / 2;
      const dy = target.top + target.height / 2 - source.top - source.height / 2;
      const amount = .48 / Math.max(60, Math.hypot(dx, dy));
      return { x: dx * amount, y: dy * amount };
    };
    const tick = (now: number) => {
      if (!seen || document.hidden) { raf = 0; prev = 0; return; }
      const dt = prev ? Math.min(2.5, (now - prev) / 16.67) : 1;
      prev = now;
      const gaze = gazeRef.current;
      const target = gaze instanceof HTMLElement ? followElement(gaze) : gaze ?? aimPoint;
      const tx = clamp(target.x, -.85, .85);
      const ty = clamp(target.y, -.85, .85);
      /* one spring for both axes; Bounce loosens the damping */
      const k = .06;
      const d = .34 - (clamp(knobs.current.bounce, 0, 100) / 100) * .22;
      t.vx += ((tx - t.x) * k - t.vx * d) * dt;
      t.vy += ((ty - t.y) * k - t.vy * d) * dt;
      t.x += t.vx * dt;
      t.y += t.vy * dt;
      draw(now);
      // 顶栏常驻头像静止时不用每帧改写 SVG。指针移动或眨眼前再唤醒。
      if (!(gaze instanceof HTMLElement) && now - blink >= 160 && Math.abs(tx - t.x) + Math.abs(ty - t.y) + Math.abs(t.vx) + Math.abs(t.vy) < 0.001) {
        raf = 0;
        prev = 0;
        wakeTimer = window.setTimeout(resume, Math.max(0, nextBlink - now));
      } else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const resume = () => {
      window.clearTimeout(wakeTimer);
      if (!raf && seen && !document.hidden) raf = requestAnimationFrame(tick);
    };
    resumeRef.current = resume;
    const io = new IntersectionObserver(([e]) => { seen = e.isIntersecting; resume(); });
    io.observe(el);
    document.addEventListener("visibilitychange", resume);
    const unwatch = () => {
      if (resumeRef.current === resume) resumeRef.current = null;
      window.clearTimeout(wakeTimer);
      io.disconnect();
      document.removeEventListener("visibilitychange", resume);
    };

    /* ── the face goes where you are ──────────────────────────
       A spot out along the pointer's direction, further the
       further away you are — so on top of it the face is dead
       centre, and off in a corner it is out by that corner's
       rim, turned, one eye smaller and the pair leaning. */
    /* ── only while you are in its card ─────────────────────
       It watches the pointer while the pointer is inside the
       card, stage or board it sits in, and faces front again the
       moment you leave — a wall of these all turning after a
       cursor crossing the page read as noise. The reach is
       measured against that card, so the eyes arrive at the rim
       as you arrive at its edge. */
    const frame = el.closest<HTMLElement>(within ?? ".bench-card, .dtl-block, .board, .sf-thumb") ?? el;
    const aim = (e: PointerEvent) => {
      if (!gazeRef.current) resume();
      const f = frame.getBoundingClientRect();
      /* The workbench also watches its navigation and header, but
         stops at the conversation edge and above the composer. */
      const left = extendToViewportOrigin ? 0 : f.left;
      const top = extendToViewportOrigin ? 0 : f.top;
      if (e.clientX < left || e.clientX > f.right || e.clientY < top || e.clientY > f.bottom) {
        aimPoint.x = 0;
        aimPoint.y = 0;
        return;
      }
      const r = el.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      const reach = Math.max(60, Math.min(f.width, f.height) * 0.28);
      const far = Math.min(0.85, Math.tanh(d / reach) * (clamp(knobs.current.follow, 0, 100) / 100) * 1.5);
      aimPoint.x = (dx / d) * far;
      aimPoint.y = (dy / d) * far;
    };
    const rest = () => {
      aimPoint.x = 0; aimPoint.y = 0;
      if (!gazeRef.current) resume();
    };

    /* ── idle: straight ahead, and now and then a glance ──────
       Every 5 seconds it looks off in a random direction,
       holds it for a moment, and comes back to centre. */
    if (idle) {
      let glance = 0;
      const look = () => {
        const a = Math.random() * Math.PI * 2;
        const far = 0.45 + Math.random() * 0.25;
        aimPoint.x = Math.cos(a) * far;
        aimPoint.y = Math.sin(a) * far;
        if (!gazeRef.current) resume();
        glance = window.setTimeout(() => {
          rest();
          glance = window.setTimeout(look, 5000 - 900);
        }, 900);
      };
      glance = window.setTimeout(look, 5000);
      return () => {
        cancelAnimationFrame(raf);
        unwatch();
        window.clearTimeout(glance);
      };
    }

    window.addEventListener("pointermove", aim, { passive: true });
    document.documentElement.addEventListener("pointerleave", rest);
    return () => {
      cancelAnimationFrame(raf);
      unwatch();
      window.removeEventListener("pointermove", aim);
      document.documentElement.removeEventListener("pointerleave", rest);
    };
  }, [still, idle, within, extendToViewportOrigin]);

  const s = clamp(size, 16, 180);
  const [initialBody] = useState(() => SHAPES[shape] ?? SHAPES.Ball);
  const clip = `eyt-clip-${useId().replace(/:/g, "")}`;

  /* ── a change of shape is a morph, not a swap ─────────────
     The first shape is drawn from its own path; every change
     after that eases the outline across in about half a second,
     with a little overshoot so it lands. Both the body and the
     clip the eyes sit in are written each frame. */
  const bodyEl = useRef<SVGPathElement>(null);
  const clipEl = useRef<SVGPathElement>(null);
  const shown = useRef<number[] | null>(null);
  const from = useRef(shape);
  useLayoutEffect(() => {
    if (still) {
      from.current = shape;
      shown.current = null;
      const d = SHAPES[shape] ?? SHAPES.Ball;
      bodyEl.current?.setAttribute("d", d);
      clipEl.current?.setAttribute("d", d);
      return;
    }
    if (from.current === shape) return;
    const start = shown.current ?? measure(from.current);
    const end = measure(shape);
    from.current = shape;
    const t0 = performance.now();
    const ms = 520;
    let raf = 0;
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      /* ease out with a touch of overshoot */
      const c = 1.3;
      const e = 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2);
      const r = start.map((a, i) => a + (end[i] - a) * e);
      shown.current = r;
      const d = outline(r);
      bodyEl.current?.setAttribute("d", d);
      clipEl.current?.setAttribute("d", d);
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [shape, still]);
  return (
    <div
      className={className ? `eyt ${className}` : "eyt"}
      ref={box}
      data-expression={mood}
      style={{ "--eyt-size": `${s}px` } as React.CSSProperties}
      role="img"
      aria-label="A ball with two eyes that follows the cursor"
    >
      <svg
        className="eyt-ball"
        viewBox="0 0 100 100"
        data-poke={idle || !interactive ? undefined : true}
        onClick={interactive ? poke : undefined}
      >
        <defs>
          <clipPath id={clip}>
            <path ref={clipEl} d={initialBody} />
          </clipPath>
        </defs>
        <path ref={bodyEl} className="eyt-body" d={initialBody} />
        <g clipPath={`url(#${clip})`}>
          {lids.map((lid, i) => {
            const art = eyeArtwork(mood, i === 1);
            return <g key={i} className="eyt-orbit" ref={n => { eyes.current[i] = n; }}
              transform={`translate(${50 + (i ? 1 : -1) * R * GAP * Math.max(1, eyeScale * .8)} 50)`}>
              {lid && <rect className="eyt-eye" ref={n => { pupils.current[i] = n; }}
                x={-lid.w / 2} y={-lid.h / 2} width={lid.w} height={lid.h} rx={lid.r} />}
              {art && <g ref={n => { projections.current[i] = n; }}>
                <g key={mood} className="eyt-pose">{art}</g>
              </g>}
              {smile && mood === "neutral" && <path className="eyt-smile" d="M-7 2 Q0 -9 7 2" fill="none" stroke="var(--fill-on)" strokeWidth="7" strokeLinecap="round" />}
            </g>;
          })}
        </g>
      </svg>
      {idle || !interactive ? null : (
        <span
          className="eyt-say"
          data-on={talking || undefined}
          aria-live="polite"
          style={{ "--tint": tint } as React.CSSProperties}
        >
          <span>{typed}</span>
          <span className="eyt-caret" />
        </span>
      )}
    </div>
  );
}

