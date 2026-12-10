/**
 * 80 年代赛璐璐人设头部与胸像模型（源自 LemoLab / lemo-opuscar `cel-anime-80s/demo/head80.js`，MIT）。
 *
 * 局部坐标：颅骨球心 `(0, 0)`，半径 80；头顶 -80，眼睛 +22，鼻底 +54，嘴 +74，下巴 +114；脸朝右侧。
 * 为避免新作品被动继承原 demo 快递员造型，本模块默认 `goggles: false` 与 `headset: false`（需显式开启）。
 */
import {
  CEL80_TAU,
  type CelPalette,
  type CelPoint,
  celDraw,
  celFlutter,
  celLine,
  celMix,
  celPath,
  celPoly,
  celRgba,
  celRibbon,
} from './cel80-core'

const LW = 1.5
const LS = LW * 0.78
const LH = LW * 1.05
const LP = LW * 1.25

export type CelHeadView = 'front' | 'q' | 'side'
export type CelExprName =
  | 'neutral'
  | 'determined'
  | 'panting'
  | 'smile'
  | 'smileopen'
  | 'surprised'
  | 'talk'
  | 'closed'

export interface CelExprSpec {
  open?: number
  lid?: number
  brow?: [number, number, number]
  mouth?: string
  look?: [number, number]
  smileEyes?: boolean
  iris?: number
  sweat?: boolean
  blush?: number
  shoulders?: number
  reflect?: string
}

export interface Head80Options {
  view?: CelHeadView
  expr?: CelExprName
  E?: CelExprSpec
  reflect?: string
  look?: [number, number]
  open?: number
  mouth?: string
  lid?: number
  ph?: number
  wind?: number
  rim?: { c: string; d: [number, number] }
  skinRim?: string
  light?: [number, number]
  body?: boolean
  neck?: boolean
  neckEnd?: number
  ponytail?: boolean
  blush?: number
  detail?: boolean
  /** 默认 `false`：仅在需要飞行/骑行护目镜时显式传 `true`。 */
  goggles?: boolean
  /** 默认 `false`：仅在需要耳麦通讯造型时显式传 `true`。 */
  headset?: boolean
}

export const CEL80_EXPR: Record<CelExprName, CelExprSpec> = {
  neutral: { open: 1, lid: 0, brow: [0, 0, 2], mouth: 'closed' },
  determined: { open: 0.95, lid: 0.34, brow: [6, -3, 1], mouth: 'set', look: [0.3, 0] },
  panting: {
    open: 0.55,
    lid: 0.5,
    brow: [-6, 5, 1.5],
    mouth: 'pant',
    look: [0, 0.25],
    sweat: true,
    blush: 0.45,
    shoulders: -10,
  },
  smile: { open: 0.72, lid: 0.1, brow: [-3, -1, 3], mouth: 'smile', smileEyes: true },
  smileopen: { open: 0.74, lid: 0.08, brow: [-4, -2, 3.5], mouth: 'smileopen', smileEyes: true },
  surprised: { open: 1.12, lid: -0.25, brow: [-9, -7, 4.5], mouth: 'oh', iris: 0.78 },
  talk: { open: 1, lid: 0.1, brow: [0, 0, 2], mouth: 'talk' },
  closed: { open: 0, lid: 0, brow: [0, 0, 2], mouth: 'closed' },
}

function eye(
  g: CanvasRenderingContext2D,
  P: CelPalette,
  cx: number,
  cy: number,
  w: number,
  h: number,
  dir: number,
  fs: number,
  E: CelExprSpec,
): void {
  const open = Math.max(0, E.open ?? 1)
  const lid = E.lid || 0
  const W2 = w / 2
  const lash = P.lash || P.hair.l
  const X = (u: number) => cx + dir * u * W2
  const inY = cy + h * 0.1
  const outY = cy - h * 0.08 - (E.smileEyes ? h * 0.06 : 0)
  const topY = cy - h * 0.5 * open + lid * h * 0.32
  const botY = cy + h * 0.47 * Math.min(1, open + 0.25) - (E.smileEyes ? h * 0.3 : 0)
  if (open > 0.08) {
    const WP = celPath(
      [
        [X(-1), inY, 1],
        [X(-0.4), topY + h * 0.05],
        [X(0.3), topY],
        [X(1), outY, 1],
        [X(0.45), botY],
        [X(-0.4), botY - h * 0.02],
      ],
      true,
    )
    g.save()
    g.clip(WP)
    g.fillStyle = P.white_eye
    g.fill(WP)
    g.fillStyle = celMix(P.white_eye, P.skin.s, 0.55)
    g.fillRect(cx - w, topY - 6, w * 2, h * 0.22 + 6)
    const sc = E.iris || 1
    const iw = w * 0.25 * sc * (fs < 1 ? 0.92 : 1)
    const ih = h * 0.46 * sc
    const ix = cx + dir * W2 * 0.04 + (E.look?.[0] || 0) * w * 0.15
    const iy = cy + h * 0.08 + (E.look?.[1] || 0) * h * 0.14
    const IR = new Path2D()
    IR.ellipse(ix, iy, iw, ih, 0, 0, CEL80_TAU)
    g.fillStyle = P.eye.f
    g.fill(IR)
    g.save()
    g.clip(IR)
    g.fillStyle = P.eye.s
    g.fillRect(ix - iw, iy - ih, iw * 2, ih * 0.95)
    g.fillStyle = celMix(P.eye.s, lash, 0.5)
    g.fillRect(ix - iw, iy - ih, iw * 2, ih * 0.38)
    g.fillStyle = celMix(P.eye.l, lash, 0.3)
    g.beginPath()
    g.ellipse(ix, iy - ih * 0.02, iw * 0.46, ih * 0.52, 0, 0, CEL80_TAU)
    g.fill()
    g.fillStyle = P.eye.h || P.eye.f
    g.beginPath()
    g.ellipse(ix, iy + ih * 0.9, iw * 1.05, ih * 0.52, 0, 0, CEL80_TAU)
    g.fill()
    g.fillStyle = celMix(P.eye.h || P.eye.f, '#ffffff', 0.45)
    g.beginPath()
    g.ellipse(ix, iy + ih * 1.05, iw * 0.7, ih * 0.32, 0, 0, CEL80_TAU)
    g.fill()
    if (E.reflect) {
      g.strokeStyle = celRgba(E.reflect, 0.85)
      g.lineWidth = iw * 0.18
      g.beginPath()
      g.arc(ix, iy, ih * 0.72, 0.3, 1.3)
      g.stroke()
    }
    g.restore()
    g.strokeStyle = celMix(P.eye.l, lash, 0.5)
    g.lineWidth = LW * 0.75
    g.stroke(IR)
    g.fillStyle = '#ffffff'
    g.beginPath()
    g.ellipse(ix - dir * iw * 0.34, iy - ih * 0.34, iw * 0.42, ih * 0.27, -0.5 * dir, 0, CEL80_TAU)
    g.fill()
    g.beginPath()
    g.arc(ix + dir * iw * 0.42, iy + ih * 0.34, iw * 0.2, 0, CEL80_TAU)
    g.fill()
    g.restore()
    celLine(
      g,
      [
        [X(0.95), outY + h * 0.12],
        [X(0.5), botY + 1],
        [X(0.05), botY + 1.5],
      ],
      celMix(P.skin.l, P.skin.f, 0.35),
      LS * 0.8,
    )
  }
  const t = h * 0.19
  if (open > 0.08) {
    celDraw(
      g,
      [
        [X(-1.03), inY + 1, 1],
        [X(-0.4), topY + h * 0.05 - t * 0.6],
        [X(0.3), topY - t * 0.75],
        [X(0.95), outY - t],
        [X(1.25), outY - t * 2.1, 1],
        [X(1.03), outY + t * 0.5],
        [X(0.3), topY + t * 0.45],
        [X(-0.4), topY + h * 0.05 + t * 0.35],
        [X(-0.98), inY + t * 0.6, 1],
      ],
      { f: lash },
    )
    for (let k = 0; k < 3; k++) {
      const u = 0.55 + k * 0.2
      const bx = X(u)
      const by = topY + (outY - topY) * ((u - 0.3) / 0.7) - t * 0.5
      celDraw(
        g,
        [
          [bx - dir * 2, by, 1],
          [bx + dir * (4 + k * 3), by - h * (0.16 + k * 0.05), 1],
          [bx + dir * 3, by + 1, 1],
        ],
        { f: lash },
      )
    }
    celLine(
      g,
      [
        [X(-0.25), topY - h * 0.22],
        [X(0.45), topY - h * 0.25],
        [X(1), outY - h * 0.3],
      ],
      celMix(P.skin.l, P.skin.f, 0.3),
      LS * 0.85,
    )
  } else {
    celDraw(
      g,
      [
        [X(-1), inY, 1],
        [X(0), cy + h * 0.22],
        [X(1.05), outY + h * 0.04],
        [X(1.22), outY - t, 1],
        [X(1), outY + t * 0.8],
        [X(0), cy + h * 0.22 + t * 0.8],
        [X(-0.98), inY + t * 0.5, 1],
      ],
      { f: lash },
    )
  }
}

function eyeSide(
  g: CanvasRenderingContext2D,
  P: CelPalette,
  cx: number,
  cy: number,
  w: number,
  h: number,
  E: CelExprSpec,
): void {
  const open = Math.max(0, E.open ?? 1)
  const lid = E.lid || 0
  const lash = P.lash || P.hair.l
  const topY = cy - h * 0.5 * open + lid * h * 0.32
  const front = cx + w * 0.5
  const back = cx - w * 0.5
  const botY = cy + h * 0.46 - (E.smileEyes ? h * 0.26 : 0)
  if (open > 0.08) {
    const WP = celPath(
      [
        [back, cy - h * 0.12, 1],
        [cx - w * 0.1, topY],
        [front, cy + h * 0.06, 1],
        [cx, botY],
      ],
      true,
    )
    g.save()
    g.clip(WP)
    g.fillStyle = P.white_eye
    g.fill(WP)
    const ix = cx + w * 0.2
    const iy = cy + h * 0.1
    const iw = w * 0.24
    const ih = h * 0.46
    g.fillStyle = P.eye.f
    g.beginPath()
    g.ellipse(ix, iy, iw, ih, 0, 0, CEL80_TAU)
    g.fill()
    g.fillStyle = P.eye.s
    g.fillRect(ix - iw, iy - ih, iw * 2, ih * 0.95)
    g.fillStyle = celMix(P.eye.s, lash, 0.5)
    g.fillRect(ix - iw, iy - ih, iw * 2, ih * 0.38)
    g.fillStyle = P.eye.h || P.eye.f
    g.beginPath()
    g.ellipse(ix, iy + ih * 0.9, iw, ih * 0.5, 0, 0, CEL80_TAU)
    g.fill()
    g.fillStyle = '#fff'
    g.beginPath()
    g.ellipse(ix - iw * 0.15, iy - ih * 0.32, iw * 0.45, ih * 0.24, 0, 0, CEL80_TAU)
    g.fill()
    g.restore()
    const t = h * 0.17
    celDraw(
      g,
      [
        [back - w * 0.35, cy - h * 0.3 - t, 1],
        [cx - w * 0.1, topY - t * 0.6],
        [front + w * 0.04, cy + h * 0.02, 1],
        [cx - w * 0.1, topY + t * 0.5],
        [back, cy - h * 0.06, 1],
      ],
      { f: lash },
    )
    celDraw(
      g,
      [
        [back - w * 0.1, cy - h * 0.2, 1],
        [back - w * 0.5, cy - h * 0.45, 1],
        [back - w * 0.05, cy - h * 0.12, 1],
      ],
      { f: lash },
    )
    celLine(
      g,
      [
        [cx - w * 0.15, botY],
        [front - w * 0.1, cy + h * 0.26],
      ],
      celMix(P.skin.l, P.skin.f, 0.3),
      LS * 0.8,
    )
    celLine(
      g,
      [
        [back + w * 0.05, topY - h * 0.12],
        [cx + w * 0.2, topY - h * 0.2],
      ],
      celMix(P.skin.l, P.skin.f, 0.3),
      LS * 0.8,
    )
  } else {
    celDraw(
      g,
      [
        [back - w * 0.3, cy - h * 0.12, 1],
        [cx, cy + h * 0.2],
        [front, cy + h * 0.08, 1],
        [cx, cy + h * 0.28],
        [back, cy + h * 0.02, 1],
      ],
      { f: lash },
    )
  }
}

function brow(
  g: CanvasRenderingContext2D,
  P: CelPalette,
  ix: number,
  iy: number,
  ox: number,
  oy: number,
  B: [number, number, number],
): void {
  const a: [number, number] = [ix, iy + B[0]]
  const c: [number, number] = [ox, oy + B[1]]
  const m: [number, number] = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2 - B[2]]
  const col = P.lash || P.hair.l
  celDraw(
    g,
    [
      [a[0], a[1] - 1.4, 1],
      [m[0], m[1] - 1.6],
      [c[0], c[1] - 0.2, 1],
      [m[0], m[1] + 1.2],
      [a[0], a[1] + 1.4, 1],
    ],
    { f: col },
  )
}

function mouth(
  g: CanvasRenderingContext2D,
  P: CelPalette,
  cx: number,
  cy: number,
  w: number,
  type: string,
  fs = 1,
): void {
  const L = cx - w / 2
  const R = cx + (w / 2) * fs
  const lc = P.skin.l
  const lowerLip = (y: number, ww: number) => {
    celLine(
      g,
      [
        [cx - ww * 0.6, y],
        [cx + ww * 0.5, y],
      ],
      celMix(lc, P.skin.f, 0.5),
      LS * 0.75,
    )
  }
  if (type === 'closed' || type === 'set') {
    const dn = type === 'set' ? 1.6 : 0
    celLine(
      g,
      [
        [L, cy + dn],
        [cx - w * 0.12, cy - 0.6],
        [cx + w * 0.06, cy + 0.2],
        [R, cy + dn],
      ],
      lc,
      LS * 1.05,
    )
    lowerLip(cy + 5.5, w * 0.2)
  } else if (type === 'smile') {
    celLine(
      g,
      [
        [L - 1, cy - 3],
        [cx - w * 0.15, cy + 1.6],
        [cx + w * 0.1, cy + 1.6],
        [R + 1, cy - 3],
      ],
      lc,
      LS * 1.05,
    )
    lowerLip(cy + 6.5, w * 0.16)
  } else {
    let pts: CelPoint[]
    let teeth = 0
    let tongue = 0
    let bot: number
    if (type === 'smileopen') {
      pts = [
        [L - 1, cy - 3, 1],
        [cx, cy - 2],
        [R + 1, cy - 3, 1],
        [cx + w * 0.2, cy + 6],
        [cx, cy + 10],
        [cx - w * 0.22, cy + 6],
      ]
      teeth = 1
      tongue = 1
      bot = cy + 10
    } else if (type === 'pant') {
      pts = [
        [L + 1, cy + 1, 1],
        [cx, cy - 2],
        [R - 1, cy + 1, 1],
        [cx + w * 0.2, cy + 14],
        [cx, cy + 17],
        [cx - w * 0.22, cy + 14],
      ]
      teeth = 1
      tongue = 1
      bot = cy + 17
    } else if (type === 'oh') {
      pts = [
        [cx - w * 0.24, cy + 3],
        [cx, cy - 4],
        [cx + w * 0.22, cy + 3],
        [cx + w * 0.16, cy + 14],
        [cx - w * 0.16, cy + 14],
      ]
      bot = cy + 14
    } else {
      pts = [
        [L + 3, cy, 1],
        [cx, cy - 1],
        [R - 3, cy, 1],
        [cx + w * 0.08, cy + 7],
        [cx - w * 0.1, cy + 7],
      ]
      tongue = 0.8
      bot = cy + 7
    }
    const MP = celPath(pts, true)
    g.save()
    g.clip(MP)
    g.fillStyle = '#5a1a2a'
    g.fill(MP)
    if (tongue) {
      g.fillStyle = '#e0707a'
      g.beginPath()
      g.ellipse(cx, bot + 1, w * 0.28, 6, 0, 0, CEL80_TAU)
      g.fill()
    }
    if (teeth) {
      g.fillStyle = '#ffffff'
      g.fillRect(cx - w, cy - 8, w * 2, 10.5)
    }
    g.restore()
    g.strokeStyle = lc
    g.lineWidth = LS * 1.05
    g.lineJoin = 'round'
    g.stroke(MP)
    lowerLip(bot + 4.5, w * 0.14)
  }
}

function lock(x0: number, y0: number, x1: number, y1: number, tx: number, ty: number, bend = 0): CelPoint[] {
  const mx = (x0 + x1) / 2
  const my = (y0 + y1) / 2
  const dx = tx - mx
  const dy = ty - my
  const L = Math.hypot(dx, dy) || 1
  const nx = -dy / L
  const ny = dx / L
  return [
    [x0, y0],
    [x0 + dx * 0.55 + nx * bend, y0 + dy * 0.55 + ny * bend],
    [tx, ty, 1],
    [x1 + dx * 0.5 + nx * bend * 0.7, y1 + dy * 0.5 + ny * bend * 0.7],
    [x1, y1],
  ]
}

function halo(
  g: CanvasRenderingContext2D,
  P: CelPalette,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  a0: number,
  a1: number,
  th: number,
  teeth: number,
  tilt = 0,
): void {
  const up: [number, number][] = []
  const dn: [number, number][] = []
  for (let i = 0; i <= teeth * 2; i++) {
    const u = i / (teeth * 2)
    const a = a0 + (a1 - a0) * u
    const env = Math.sin(u * Math.PI) * 0.7 + 0.3
    up.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry + Math.sin(a) * tilt])
    const depth = th * env * (i % 2 ? 1.9 : 0.55)
    dn.push([cx + Math.cos(a) * (rx - depth * 0.15), cy + Math.sin(a) * ry + depth + Math.sin(a) * tilt])
  }
  g.fillStyle = celMix(P.hair.h || P.hair.f, '#ffffff', 0.3)
  g.beginPath()
  up.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])))
  for (let i = dn.length - 1; i >= 0; i--) g.lineTo(dn[i][0], dn[i][1])
  g.closePath()
  g.fill()
}

interface ViewSpec {
  face: CelPoint[]
  neck: CelPoint[]
  chinShadow: CelPoint[]
  farShade: CelPoint[]
  eyes: { x: number; y: number; w: number; h: number; dir?: number; fs?: number; side?: boolean }[]
  brows: [number, number, number, number][]
  nose: (P: CelPalette) => (g: CanvasRenderingContext2D) => void
  mouth: { x: number; y: number; w: number; fs: number } | null
  blush: [number, number, number, number][]
  cup: [number, number]
}

const VIEWS: Record<CelHeadView, ViewSpec> = {
  front: {
    face: [[-66, -40], [-67, 4], [-64, 36], [-57, 64], [-44, 88], [-24, 105], [0, 114], [24, 105], [44, 88], [57, 64], [64, 36], [67, 4], [66, -40], [36, -64], [-36, -64]],
    neck: [[-27, 76], [27, 76], [30, 138], [-30, 138]],
    chinShadow: [[-40, 74], [40, 74], [40, 92], [24, 105], [0, 115], [-24, 105], [-40, 92]],
    farShade: [[90, 26], [90, 120], [26, 108], [44, 92], [54, 70], [60, 46], [64, 26]],
    eyes: [{ x: -38, y: 22, w: 40, h: 36, dir: -1, fs: 1 }, { x: 38, y: 22, w: 40, h: 36, dir: 1, fs: 1 }],
    brows: [[-16, -6, -56, -4], [16, -6, 56, -4]],
    nose: (P) => (g) => {
      g.fillStyle = P.skin.s
      g.beginPath()
      g.moveTo(3, 40)
      g.lineTo(7, 53)
      g.lineTo(1, 55)
      g.closePath()
      g.fill()
      celLine(g, [[-3, 55], [3, 55.5]], P.skin.l, LS)
    },
    mouth: { x: 0, y: 74, w: 24, fs: 1 },
    blush: [[-42, 48, 13, 4.5], [42, 48, 13, 4.5]],
    cup: [-72, 26],
  },
  q: {
    face: [[-64, -44], [-67, -4], [-66, 30], [-60, 60], [-46, 86], [-24, 104], [4, 114], [24, 108], [38, 94], [46, 78], [48, 64], [53, 46], [55, 30], [50, 16], [53, 0], [54, -40], [18, -64], [-36, -64]],
    neck: [[-36, 66], [12, 90], [16, 138], [-40, 138]],
    chinShadow: [[-46, 64], [20, 64], [20, 96], [4, 115], [-24, 104], [-46, 86]],
    farShade: [[90, 30], [90, 120], [18, 112], [34, 98], [41, 82], [44, 68], [47, 54], [51, 42], [55, 30]],
    eyes: [{ x: -21, y: 22, w: 44, h: 38, dir: -1, fs: 1 }, { x: 35, y: 20, w: 26, h: 35, dir: 1, fs: 0.6 }],
    brows: [[0, -4, -42, -2], [24, -6, 48, -1]],
    nose: (P) => (g) => {
      g.fillStyle = P.skin.s
      g.beginPath()
      g.moveTo(42, 42)
      g.lineTo(45, 51)
      g.lineTo(39, 55)
      g.lineTo(39, 49)
      g.closePath()
      g.fill()
      celLine(g, [[38, 55.5], [44, 53]], P.skin.l, LS)
    },
    mouth: { x: 24, y: 75, w: 22, fs: 0.7 },
    blush: [[-30, 48, 14, 4.5], [44, 46, 6, 3.5]],
    cup: [-60, 26],
  },
  side: {
    face: [[60, -50], [72, -24], [75, -2], [70, 14], [75, 30], [83, 47, 1], [77, 52], [78, 59], [80, 64], [75, 69], [78, 74], [72, 84], [76, 98, 1], [62, 111], [30, 106], [4, 90], [-8, 60], [-10, 20], [18, -52]],
    neck: [[-12, 60], [16, 100], [12, 126], [-36, 126]],
    chinShadow: [[-20, 58], [50, 58], [62, 111], [30, 106], [4, 90]],
    farShade: [[-40, -60], [8, -60], [2, 0], [-4, 40], [0, 70], [-40, 90]],
    eyes: [{ x: 58, y: 22, w: 26, h: 36, side: true }],
    brows: [[52, -4, 72, -3]],
    nose: (P) => (g) => {
      celLine(g, [[72, 49], [76, 50]], P.skin.l, LS)
    },
    mouth: null,
    blush: [[58, 50, 9, 3.5]],
    cup: [-4, 26],
  },
}

interface HairSpec {
  back: CelPoint[]
  cap: CelPoint[]
  locks: [number, number, number, number, number, number, number][]
  strays: [number, number, number, number, number][]
  side: [number, number, number, number, number, number, number][]
  halo: [number, number, number, number, number, number, number, number]
  goggles: [number, number, number][]
}

const HAIR: Record<CelHeadView, HairSpec> = {
  front: {
    back: [[-80, -20], [-84, 30], [-74, 70], [-40, 84], [40, 84], [74, 70], [84, 30], [80, -20], [0, -60]],
    cap: [[-84, 8], [-90, -40], [-68, -84], [-26, -102], [26, -102], [68, -84], [90, -40], [84, 8], [66, -26], [0, -54], [-66, -26]],
    locks: [[-52, -82, -20, -90, -38, -10, 0], [20, -90, 52, -82, 40, -8, 0], [-90, -52, -52, -72, -76, 6, -5], [-70, -74, -26, -86, -52, -2, -3], [-44, -86, -2, -92, -24, -12, 3], [-16, -92, 20, -90, 0, 14, 0], [4, -90, 44, -86, 22, -14, -3], [28, -82, 70, -70, 50, -2, 3], [52, -70, 90, -52, 78, 6, 5]],
    strays: [[-6, -90, -16, 6, 6], [30, -84, 36, 0, -5]],
    side: [[-76, -40, -58, -54, -70, 104, -8], [76, -40, 58, -54, 70, 104, 8]],
    halo: [0, -8, 74, 58, Math.PI * 1.1, Math.PI * 1.9, 8, 9],
    goggles: [[-22, -96, 20], [22, -96, 20]],
  },
  q: {
    back: [[-78, -30], [-92, 20], [-86, 70], [-56, 88], [-18, 80], [36, 62], [56, 20], [56, -20], [-10, -60]],
    cap: [[-88, 4], [-94, -44], [-70, -88], [-24, -104], [24, -100], [58, -78], [66, -46], [60, -8], [46, -30], [0, -54], [-58, -34]],
    locks: [[-56, -86, -24, -94, -40, -8, 0], [0, -96, 28, -90, 18, -10, 0], [-96, -50, -60, -72, -84, 10, -6], [-76, -76, -34, -88, -58, -4, -4], [-50, -88, -6, -94, -28, -14, 2], [-20, -94, 18, -94, 8, 12, 2], [4, -94, 42, -86, 26, -12, 4], [26, -86, 62, -70, 46, -2, 5], [46, -72, 70, -52, 60, 4, 5]],
    strays: [[-20, -92, -34, 4, 5], [20, -92, 30, -2, -4]],
    side: [[-78, -44, -58, -58, -76, 106, -10], [56, -40, 62, -30, 58, 72, 8]],
    halo: [-12, -10, 72, 58, Math.PI * 1.12, Math.PI * 1.85, 8, 8],
    goggles: [[-12, -100, 20], [30, -96, 13]],
  },
  side: {
    back: [[-20, -60], [-60, -40], [-62, 10], [-46, 36], [-16, 42], [-12, 20], [0, -40]],
    cap: [[-64, 18], [-74, -30], [-58, -78], [-18, -100], [30, -96], [64, -74], [76, -46], [64, -40], [30, -58], [-4, -40], [-12, 0], [-38, 28]],
    locks: [[10, -96, 40, -88, 60, -4, 4], [30, -90, 58, -76, 78, 0, 6], [42, -80, 76, -60, 86, -6, 8], [52, -66, 80, -46, 82, 6, 6]],
    strays: [[40, -86, 70, 10, 6]],
    side: [[2, -60, 22, -50, 16, 64, 10]],
    halo: [0, -10, 66, 58, Math.PI * 1.1, Math.PI * 1.82, 8, 8],
    goggles: [[56, -84, 12]],
  },
}

function sideMouth(g: CanvasRenderingContext2D, P: CelPalette, type: string): void {
  const lc = P.skin.l
  if (type === 'closed' || type === 'set') {
    celLine(g, [[69, 69], [77, 69]], lc, LS * 1.05)
  } else if (type === 'smile') {
    celLine(g, [[67, 66], [71, 70], [77, 69]], lc, LS * 1.05)
  } else {
    const MP = celPath([[69, 67, 1], [78, 66], [76, type === 'pant' ? 79 : 75], [70, 74]], true)
    g.fillStyle = '#5a1a2a'
    g.fill(MP)
    g.strokeStyle = lc
    g.lineWidth = LS
    g.stroke(MP)
  }
}

function body(g: CanvasRenderingContext2D, P: CelPalette, view: CelHeadView, E: CelExprSpec): void {
  const dx = view === 'front' ? 0 : view === 'q' ? -14 : -34
  const dy = E.shoulders || 0
  celDraw(
    g,
    [
      [-190 + dx, 330],
      [-182 + dx, 206 + dy],
      [-140 + dx, 158 + dy],
      [-60 + dx, 138 + dy * 0.5],
      [50 + dx, 138 + dy * 0.5],
      [124 + dx, 156 + dy],
      [166 + dx, 204 + dy],
      [176 + dx, 330],
    ],
    {
      f: P.jacket.f,
      s: P.jacket.s,
      so: [-30, -10],
      h: P.jacket.h,
      ho: [8, 6],
      l: P.jacket.l,
      lw: LW * 1.1,
      clipFn: (gg) => {
        gg.fillStyle = P.stripe.f
        gg.fill(celPoly([[-172 + dx, 214 + dy], [-156 + dx, 190 + dy], [-138 + dx, 330], [-160 + dx, 330]]))
        gg.fill(celPoly([[150 + dx, 190 + dy], [166 + dx, 214 + dy], [158 + dx, 330], [136 + dx, 330]]))
      },
    },
  )
  celDraw(
    g,
    [
      [-64 + dx, 146 + dy * 0.5],
      [-40 + dx, 120 + dy * 0.5],
      [40 + dx, 120 + dy * 0.5],
      [62 + dx, 146 + dy * 0.5],
      [40 + dx, 160],
      [-40 + dx, 160],
    ],
    { f: P.jacket.f, s: P.jacket.s, so: [-8, -8], l: P.jacket.l, lw: LW },
  )
  celLine(g, [[2 + dx, 158], [6 + dx, 330]], P.jacket.l, LW)
}

function scarf(g: CanvasRenderingContext2D, P: CelPalette, view: CelHeadView, E: CelExprSpec): void {
  const dx = view === 'front' ? 0 : view === 'q' ? -14 : -34
  const dy = (E.shoulders || 0) * 0.5
  celDraw(
    g,
    [
      [-44 + dx, 126 + dy],
      [-20 + dx, 121 + dy],
      [30 + dx, 123 + dy],
      [50 + dx, 127 + dy],
      [51 + dx, 134 + dy],
      [26 + dx, 137 + dy],
      [-20 + dx, 135 + dy],
      [-45 + dx, 133 + dy],
    ],
    {
      f: P.scarf.f,
      s: P.scarf.s,
      so: [-4, -8],
      h: P.scarf.h,
      ho: [0, 3],
      l: P.scarf.l,
      lw: LW,
      sh: [
        [[-4 + dx, 120 + dy], [4 + dx, 137 + dy], [-4 + dx, 138 + dy], [-12 + dx, 120 + dy]],
        [[30 + dx, 122 + dy], [36 + dx, 137 + dy], [30 + dx, 138 + dy], [24 + dx, 122 + dy]],
      ],
    },
  )
  celDraw(
    g,
    [
      [12 + dx, 133 + dy],
      [32 + dx, 135 + dy],
      [38 + dx, 196],
      [26 + dx, 210],
      [16 + dx, 190],
    ],
    { f: P.scarf.f, s: P.scarf.s, so: [-5, -4], l: P.scarf.l, lw: LW },
  )
  celLine(g, [[18 + dx, 152 + dy], [24 + dx, 192]], P.scarf.l, LW * 0.6)
}

/** 绘制 80 年代赛璐璐人物头部与可选立领/围巾胸像。 */
export function drawHead80(g: CanvasRenderingContext2D, P: CelPalette, o: Head80Options = {}): void {
  const view: CelHeadView = o.view || 'q'
  const V = VIEWS[view]
  const Hh = HAIR[view]
  const E: CelExprSpec = { ...CEL80_EXPR[o.expr || 'neutral'], ...(o.E || {}) }
  if (o.reflect) E.reflect = o.reflect
  if (o.look) E.look = o.look
  if (o.open != null) E.open = o.open
  if (o.mouth) E.mouth = o.mouth
  if (o.lid != null) E.lid = o.lid

  const ph = o.ph || 0
  const wind = o.wind ?? 0.4
  const rim = o.rim ?? null
  const hairSt = { f: P.hair.f, s: P.hair.s, h: P.hair.h, l: P.hair.l, lw: LH, rim }
  const lx = o.light?.[0] ?? -1
  const ly = o.light?.[1] ?? -0.8
  const SO = (k: number): [number, number] => [lx * k, ly * k]

  if (o.ponytail !== false) {
    const px = view === 'front' ? 0 : view === 'q' ? -54 : -50
    const py = view === 'front' ? -40 : -80
    for (let k = 0; k < 4; k++) {
      let ang: number
      if (view === 'front') {
        ang = Math.PI / 2 + (k < 2 ? 1 : -1) * (0.28 + (k % 2) * 0.16) - Math.sin(ph * CEL80_TAU + k) * 0.05 * wind
      } else {
        ang = (Math.PI + 0.25 - k * 0.12) * wind + (Math.PI / 2 + 0.45 - k * 0.1) * (1 - wind)
      }
      const len = view === 'front' ? 200 - (k % 2) * 30 : 300 - k * 40
      const sp = celFlutter(
        px + (view === 'front' ? (k < 2 ? -44 : 44) : (k - 1.5) * 6),
        py + k * 5,
        ang,
        len,
        14,
        (10 + k * 5) * wind + 3,
        1,
        ph * CEL80_TAU + k * 1.9,
        (view === 'front' ? 0 : -(10 + k * 20)) * wind,
      )
      celDraw(
        g,
        celRibbon(sp, (u) => Math.pow(1 - u, 0.85) * (view === 'front' ? 46 : 60 - k * 8) + 1),
        { ...hairSt, f: k === 2 || k === 1 ? P.hair.s : P.hair.f, so: SO(8) },
      )
    }
  }
  celDraw(g, Hh.back, { ...hairSt, f: P.hair.s, so: SO(10), s: celMix(P.hair.s, '#000000', 0.25) })

  if (o.body !== false) body(g, P, view, E)
  if (o.neck !== false) {
    celDraw(
      g,
      celPoly(V.neck.map(([x, y]) => [x, Math.min(y, o.neckEnd ?? 999)])),
      { f: P.skin.f, s: P.skin.s, l: P.skin.l, lw: LS, sh: [V.chinShadow] },
    )
  }
  if (o.body !== false) scarf(g, P, view, E)

  celDraw(g, V.face, {
    f: P.skin.f,
    s: P.skin.s,
    l: P.skin.l,
    lw: LS,
    h: P.skin.h,
    sh: o.light ? [] : [V.farShade],
    so: o.light ? SO(12) : null,
    rim: o.skinRim ? { c: o.skinRim, d: [-lx * 2.5, -ly * 2] } : null,
    clipFn: (gg) => {
      gg.fillStyle = celMix(P.skin.f, P.skin.s, 0.7)
      for (const L of Hh.locks) {
        const [x0, y0, x1, y1, tx, ty, b] = L
        gg.fill(celPath(lock(x0 - 4, y0 + 8, x1 + 6, y1 + 8, tx + 3, ty + 9, b)))
      }
      gg.fillRect(-120, -120, 240, view === 'side' ? 58 : 62)
    },
  })
  for (const [x, y, rx, ry] of V.blush) {
    g.fillStyle = celRgba(P.blush, o.blush ?? E.blush ?? 0.2)
    g.beginPath()
    g.ellipse(x, y, rx, ry, 0, 0, CEL80_TAU)
    g.fill()
  }

  V.nose(P)(g)
  if (V.mouth) mouth(g, P, V.mouth.x, V.mouth.y, V.mouth.w, E.mouth || 'closed', V.mouth.fs)
  else sideMouth(g, P, E.mouth || 'closed')
  for (const ey of V.eyes) {
    if (ey.side) eyeSide(g, P, ey.x, ey.y, ey.w, ey.h, E)
    else eye(g, P, ey.x, ey.y, ey.w, ey.h, ey.dir ?? 1, ey.fs ?? 1, E)
  }

  celDraw(g, Hh.cap, { ...hairSt, so: SO(10) })
  if (view !== 'front' && o.ponytail !== false) {
    const px = view === 'q' ? -54 : -50
    celDraw(g, [[px - 14, -92], [px + 6, -96], [px + 12, -72], [px - 8, -66]], {
      f: P.magenta.f,
      s: P.magenta.s,
      so: SO(3),
      l: P.magenta.l,
      lw: LS,
    })
  }
  if (o.headset === true) {
    const [cx, cy] = V.cup
    celLine(g, [[cx + 2, cy - 12], [cx + 8, -64], [cx + 34, -100]], P.phone.f, 5)
  }
  for (const L of Hh.side) {
    const [x0, y0, x1, y1, tx, ty, b] = L
    const sw = Math.sin(ph * CEL80_TAU) * 4 * wind
    celDraw(g, lock(x0, y0, x1, y1, tx - 10 * wind + sw, ty, b), { ...hairSt, so: SO(7) })
  }
  const lf = Math.sin(ph * CEL80_TAU) * 2 * wind
  g.save()
  g.fillStyle = P.hair.s
  for (const L of Hh.locks) {
    const [x0, y0, x1, y1, tx, ty, b] = L
    g.fill(celPath(lock(x0 - 10, y0, x1 + 10, y1, tx, ty + 3 + lf, b)))
  }
  g.restore()
  const lockSt = { ...hairSt, l: celMix(P.hair.l, P.hair.s, 0.45), lw: LH * 0.6 }
  for (const L of Hh.locks) {
    const [x0, y0, x1, y1, tx, ty, b] = L
    celDraw(g, lock(x0, y0, x1, y1, tx, ty + lf, b), { ...lockSt, so: SO(6) })
  }
  for (const [x0, y0, tx, ty, b] of Hh.strays) {
    celDraw(g, lock(x0 - 2, y0, x0 + 2, y0, tx, ty + lf, b), {
      f: P.hair.f,
      l: celMix(P.hair.l, P.hair.s, 0.3),
      lw: LH * 0.6,
    })
  }
  const hz = Hh.halo
  g.save()
  const HC = new Path2D()
  HC.addPath(celPath(Hh.cap))
  for (const L of Hh.locks) {
    const [x0, y0, x1, y1, tx, ty, b] = L
    HC.addPath(celPath(lock(x0, y0, x1, y1, tx, ty + lf, b)))
  }
  g.clip(HC)
  halo(g, P, hz[0], hz[1], hz[2], hz[3], hz[4], hz[5], hz[6], hz[7])
  g.restore()

  for (const b of V.brows) brow(g, P, b[0], b[1], b[2], b[3], E.brow || [0, 0, 2])
  if (E.sweat) {
    const sx = view === 'side' ? 40 : view === 'q' ? -58 : -62
    celDraw(g, [[sx, -16, 1], [sx + 7, 0], [sx, 6], [sx - 7, 0]], {
      f: '#e8f8ff',
      l: '#4a6a98',
      lw: LS,
      h: '#ffffff',
      hi: [[[sx - 3, -2], [sx - 1, -6], [sx - 4, 2]]],
    })
  }

  if (o.goggles === true) {
    for (const [x, y, rw] of Hh.goggles) {
      const L = new Path2D()
      L.ellipse(x, y, rw, rw * 0.66, 0, 0, CEL80_TAU)
      celDraw(g, L, {
        f: P.lens.f,
        s: P.lens.s,
        sh: [[[x - rw, y], [x + rw, y - 4], [x + rw, y + rw], [x - rw, y + rw]]],
        l: '#141420',
        lw: LP,
        h: P.lens.h,
        hi: [[[x - rw * 0.6, y - rw * 0.35], [x - rw * 0.1, y - rw * 0.5], [x - rw * 0.4, y]]],
      })
      g.strokeStyle = P.chrome.s
      g.lineWidth = 2.6
      g.beginPath()
      g.ellipse(x, y, rw + 2.5, rw * 0.66 + 2.5, 0, 0, CEL80_TAU)
      g.stroke()
    }
    if (Hh.goggles.length === 2) {
      const [a, b] = Hh.goggles
      celDraw(
        g,
        celPoly([[a[0] + a[2], a[1] - 4], [b[0] - b[2], b[1] - 4], [b[0] - b[2], b[1] + 4], [a[0] + a[2], a[1] + 4]]),
        { f: P.strap.f, l: '#141420', lw: LW },
      )
    }
  }
  if (o.headset === true) {
    const [cx, cy] = V.cup
    const cup = new Path2D()
    cup.ellipse(cx, cy, 14, 20, 0, 0, CEL80_TAU)
    celDraw(g, cup, { f: P.phone.f, s: P.phone.s, so: SO(3), h: P.phone.h, ho: [-lx * 2, -ly * 2], l: '#08080c', lw: LP })
    const mx = view === 'side' ? 70 : view === 'q' ? 8 : -10
    const my = view === 'side' ? 80 : 86
    celLine(g, [[cx + 6, cy + 14], [(cx + mx) / 2, my + 2], [mx, my]], P.phone.f, 3)
    const mic = new Path2D()
    mic.ellipse(mx, my, 6, 4.5, 0, 0, CEL80_TAU)
    celDraw(g, mic, { f: P.phone.h, l: '#08080c', lw: LW * 0.8 })
    g.fillStyle = '#ff9a3c'
    g.beginPath()
    g.arc(cx, cy, 3, 0, CEL80_TAU)
    g.fill()
  }
}
