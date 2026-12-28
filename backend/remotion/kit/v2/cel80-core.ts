/**
 * 80 年代赛璐璐动画核心绘制与色指定（源自 LemoLab / lemo-opuscar `cel-anime-80s`，MIT）。
 *
 * 提供：
 * - `celPath` / `celPoly` / `celDraw` / `celLine`：平涂 + 硬边阴影月牙 + 硬边高光 + 彩色描线；
 * - `celRibbon` / `celFlutter` / `celLimb`：丝带飘动（发束 / 围巾）与胶囊肢体；
 * - `createCelPalette` / `CEL80_PALETTES`：按时间带（day / night / dawn / sil / backlit）自动换算色指定，
 *   保留夜晚皮肤防发粉独立覆写，并允许传入自定义角色基础配色。
 */

export const CEL80_W = 1920
export const CEL80_H = 1080
export const CEL80_TAU = Math.PI * 2
/** 全局描线粗细倍率（大特写时临时调小，渲染完恢复 1）。 */
export const CEL80_LWK = { k: 1 }

export type CelPoint = [number, number] | [number, number, number]

export interface CelStyle {
  f?: string
  s?: string
  so?: [number, number] | null
  sh?: (CelPoint[] | Path2D)[]
  s2?: string
  sh2?: (CelPoint[] | Path2D)[]
  h?: string
  ho?: [number, number] | null
  hi?: (CelPoint[] | Path2D)[]
  rim?: { c: string; d: [number, number] } | null
  l?: string
  lw?: number
  clipFn?: (g: CanvasRenderingContext2D, P: Path2D) => void
}

export function celCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  return [c, g]
}

/** `pts`: `[[x, y], [x, y, 1]]`（第 3 项为 1 表示折角）；Catmull-Rom → 三次贝塞尔。 */
export function celPath(pts: CelPoint[], closed = true, tension = 1): Path2D {
  const p = new Path2D()
  const n = pts.length
  if (n < 2) return p
  const P = (i: number) => (closed ? pts[((i % n) + n) % n] : pts[Math.max(0, Math.min(n - 1, i))])
  p.moveTo(pts[0][0], pts[0][1])
  const segs = closed ? n : n - 1
  for (let i = 0; i < segs; i++) {
    const p0 = P(i - 1)
    const p1 = P(i)
    const p2 = P(i + 1)
    const p3 = P(i + 2)
    const k = tension / 6
    let c1x = p1[0] + (p2[0] - p0[0]) * k
    let c1y = p1[1] + (p2[1] - p0[1]) * k
    let c2x = p2[0] - (p3[0] - p1[0]) * k
    let c2y = p2[1] - (p3[1] - p1[1]) * k
    if (p1[2] || (!closed && i === 0)) {
      c1x = p1[0] + (p2[0] - p1[0]) / 3
      c1y = p1[1] + (p2[1] - p1[1]) / 3
    }
    if (p2[2] || (!closed && i === segs - 1)) {
      c2x = p2[0] - (p2[0] - p1[0]) / 3
      c2y = p2[1] - (p2[1] - p1[1]) / 3
    }
    p.bezierCurveTo(c1x, c1y, c2x, c2y, p2[0], p2[1])
  }
  if (closed) p.closePath()
  return p
}

export const celPoly = (pts: CelPoint[], closed = true): Path2D =>
  celPath(
    pts.map((q) => [q[0], q[1], 1]),
    closed,
  )

const crescent = (P: Path2D, d: [number, number]): Path2D => {
  const Q = new Path2D()
  Q.addPath(P)
  Q.addPath(P, new DOMMatrix().translate(d[0], d[1]))
  return Q
}

/** 赛璐璐平涂 + 自动月牙硬阴影/高光/轮廓光 + 彩色描线。 */
export function celDraw(g: CanvasRenderingContext2D, pts: CelPoint[] | Path2D, o: CelStyle): Path2D {
  const P = pts instanceof Path2D ? pts : celPath(pts)
  if (o.f) {
    g.fillStyle = o.f
    g.fill(P)
  }
  const toP = (x: CelPoint[] | Path2D) => (x instanceof Path2D ? x : celPath(x))
  if (o.so || o.ho || o.rim || (o.sh && o.sh.length) || (o.hi && o.hi.length) || o.clipFn) {
    g.save()
    g.clip(P)
    if (o.so && o.s) {
      g.fillStyle = o.s
      g.fill(crescent(P, o.so), 'evenodd')
    }
    if (o.sh && o.s) {
      g.fillStyle = o.s
      for (const s of o.sh) g.fill(toP(s))
    }
    if (o.s2 && o.sh2) {
      g.fillStyle = o.s2
      for (const s of o.sh2) g.fill(toP(s))
    }
    if (o.ho && o.h) {
      g.fillStyle = o.h
      g.fill(crescent(P, o.ho), 'evenodd')
    }
    if (o.hi && o.h) {
      g.fillStyle = o.h
      for (const s of o.hi) g.fill(toP(s))
    }
    if (o.rim) {
      g.fillStyle = o.rim.c
      g.fill(crescent(P, o.rim.d), 'evenodd')
    }
    if (o.clipFn) o.clipFn(g, P)
    g.restore()
  }
  if (o.l) {
    g.strokeStyle = o.l
    g.lineWidth = (o.lw || 2.2) * CEL80_LWK.k
    g.lineJoin = 'round'
    g.lineCap = 'round'
    g.stroke(P)
  }
  return P
}

export function celLine(
  g: CanvasRenderingContext2D,
  pts: CelPoint[] | Path2D,
  col: string,
  lw = 2,
  closed = false,
): void {
  const P = pts instanceof Path2D ? pts : celPath(pts, closed)
  g.strokeStyle = col
  g.lineWidth = lw * CEL80_LWK.k
  g.lineJoin = 'round'
  g.lineCap = 'round'
  g.stroke(P)
}

/** 飘带（头发束 / 围巾）：中心线 + 宽度函数 → 闭合形。 */
export function celRibbon(spine: [number, number][], widthFn: (u: number) => number): CelPoint[] {
  const n = spine.length
  const L: CelPoint[] = []
  const R: CelPoint[] = []
  for (let i = 0; i < n; i++) {
    const a = spine[Math.max(0, i - 1)]
    const b = spine[Math.min(n - 1, i + 1)]
    let dx = b[0] - a[0]
    let dy = b[1] - a[1]
    const d = Math.hypot(dx, dy) || 1
    dx /= d
    dy /= d
    const w = widthFn(n > 1 ? i / (n - 1) : 0) / 2
    L.push([spine[i][0] - dy * w, spine[i][1] + dx * w])
    R.push([spine[i][0] + dy * w, spine[i][1] - dx * w])
  }
  return L.concat(R.reverse())
}

/** 沿方向飘动的中心线：起点 `(x, y)`，方向 `ang`，长度 `len`，段数 `n`。 */
export function celFlutter(
  x: number,
  y: number,
  ang: number,
  len: number,
  n: number,
  amp: number,
  waves: number,
  phase: number,
  droop = 0,
): [number, number][] {
  const pts: [number, number][] = []
  const ca = Math.cos(ang)
  const sa = Math.sin(ang)
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0
    const s = u * len
    const off = Math.sin(u * waves * CEL80_TAU - phase) * amp * Math.pow(u, 0.8) + droop * u * u
    pts.push([x + ca * s - sa * off, y + sa * s + ca * off])
  }
  return pts
}

/** 肢体轮廓：两端圆头的锥形胶囊。 */
export function celLimb(a: [number, number], b: [number, number], w1: number, w2: number): CelPoint[] {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const d = Math.hypot(dx, dy) || 1
  const ux = dx / d
  const uy = dy / d
  const px = -uy
  const py = ux
  const r1 = w1 / 2
  const r2 = w2 / 2
  const cap = (c: [number, number], r: number, s: number): CelPoint[] => {
    const out: CelPoint[] = []
    for (let k = 0; k <= 4; k++) {
      const an = -Math.PI / 2 + (k * Math.PI) / 4
      const ca = Math.cos(an)
      const sa = Math.sin(an)
      out.push([c[0] + (ux * ca * s + px * sa * s) * r, c[1] + (uy * ca * s + py * sa * s) * r])
    }
    return out
  }
  return cap(b, r2, 1).concat(cap(a, r1, -1))
}

export function celHex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function celMix(a: string, b: string, t: number): string {
  const A = celHex(a)
  const B = celHex(b)
  return (
    '#' +
    A.map((v, i) =>
      Math.max(0, Math.min(255, Math.round(v + (B[i] - v) * t)))
        .toString(16)
        .padStart(2, '0'),
    ).join('')
  )
}

export function celRgba(c: string, a: number): string {
  const [r, g, b] = celHex(c)
  return `rgba(${r},${g},${b},${a})`
}

/** 确定性伪随机生成器（Mulberry32）。 */
export function celRng(seed: number): () => number {
  let s = seed | 0
  return function () {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const celHash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** 喷枪：柔边椭圆光斑。 */
export function celAirbrush(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  col: string,
  a = 1,
  soft = 1,
): void {
  g.save()
  g.translate(x, y)
  g.scale(1, ry / rx)
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx)
  gr.addColorStop(0, celRgba(col, a))
  gr.addColorStop(Math.max(0, 1 - soft), celRgba(col, a))
  gr.addColorStop(1, celRgba(col, 0))
  g.fillStyle = gr
  g.beginPath()
  g.arc(0, 0, rx, 0, CEL80_TAU)
  g.fill()
  g.restore()
}

export function celVgrad(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  stops: [number, string][],
): void {
  const gr = g.createLinearGradient(0, y, 0, y + h)
  for (const [o, c] of stops) gr.addColorStop(o, c)
  g.fillStyle = gr
  g.fillRect(x, y, w, h)
}

/* ==================== 色指定系统（Color Models） ==================== */

export interface CelColorSwatch {
  f: string
  s: string
  h?: string
  l: string
}

export interface CelPalette {
  skin: CelColorSwatch
  blush: string
  hair: CelColorSwatch
  lash: string
  jacket: CelColorSwatch
  stripe: CelColorSwatch
  scarf: CelColorSwatch
  pants: CelColorSwatch
  boot: CelColorSwatch
  glove: CelColorSwatch
  cuff: CelColorSwatch
  strap: CelColorSwatch
  lens: CelColorSwatch
  phone: CelColorSwatch
  white: CelColorSwatch
  teal: CelColorSwatch
  magenta: CelColorSwatch
  dark: CelColorSwatch
  chrome: CelColorSwatch
  gold: CelColorSwatch
  tire: CelColorSwatch
  seat: CelColorSwatch
  eye: CelColorSwatch
  white_eye: string
  mouth: string
  [key: string]: CelColorSwatch | string
}

export type CelTimeOfDay = 'day' | 'night' | 'dawn' | 'sil' | 'backlit'

export const CEL80_BASE_PALETTE: CelPalette = {
  skin: { f: '#ffd9c4', s: '#e2a395', h: '#fff1e8', l: '#5a2e2e' },
  blush: '#ff9a9a',
  hair: { f: '#4a3472', s: '#2d1e4e', h: '#8f74cc', l: '#2e1850' },
  lash: '#1c0f26',
  jacket: { f: '#2f6fe2', s: '#1d45a2', h: '#86b6ff', l: '#112459' },
  stripe: { f: '#f4f6fb', s: '#b7c0d9', l: '#44506e' },
  scarf: { f: '#ff6b6b', s: '#cf3d5b', h: '#ffb6a2', l: '#761b34' },
  pants: { f: '#363c5c', s: '#20243c', h: '#5b6490', l: '#0d0f1f' },
  boot: { f: '#48424f', s: '#2a2632', h: '#80798f', l: '#121016' },
  glove: { f: '#3e3a4a', s: '#26232f', h: '#7a7690', l: '#100e16' },
  cuff: { f: '#22c3b2', s: '#138578', l: '#0b3d38' },
  strap: { f: '#5a4c66', s: '#3a3044', l: '#16101c' },
  lens: { f: '#86e6ff', s: '#3a9fd0', h: '#ffffff', l: '#1d3a58' },
  phone: { f: '#2a2a34', s: '#16161d', h: '#5c5c70', l: '#08080c' },
  white: { f: '#f3f6fc', s: '#a9b3cd', h: '#ffffff', l: '#39456a' },
  teal: { f: '#1fc4b2', s: '#12857c', h: '#8ff5e8', l: '#0b3e3a' },
  magenta: { f: '#ff4fa8', s: '#b8327a', l: '#5c1238' },
  dark: { f: '#2b2d40', s: '#181a26', h: '#50546e', l: '#08090f' },
  chrome: { f: '#dfe7f3', s: '#646f90', h: '#ffffff', l: '#2b3350' },
  gold: { f: '#e2b24e', s: '#9a6c28', h: '#fff0b0', l: '#4d3210' },
  tire: { f: '#23232f', s: '#15151c', h: '#565873', l: '#07070b' },
  seat: { f: '#2e2a36', s: '#1b1822', h: '#5d5670', l: '#0a090d' },
  eye: { f: '#5b3fb0', s: '#2c1d66', h: '#b69cff', l: '#150a33' },
  white_eye: '#fbf8ff',
  mouth: '#9a3b4a',
}

export const CEL80_LIGHTS: Record<
  CelTimeOfDay,
  { lit: [number, number, number]; shade: [number, number, number]; line: [number, number, number] }
> = {
  day: { lit: [1, 1, 1], shade: [1, 1, 1], line: [1, 1, 1] },
  night: { lit: [0.78, 0.74, 1.0], shade: [0.58, 0.52, 0.92], line: [0.8, 0.7, 1.1] },
  dawn: { lit: [1.04, 0.9, 0.84], shade: [0.86, 0.66, 0.8], line: [1, 0.8, 0.85] },
  sil: { lit: [0.2, 0.16, 0.32], shade: [0.14, 0.1, 0.24], line: [0.3, 0.2, 0.5] },
  backlit: { lit: [0.42, 0.3, 0.55], shade: [0.24, 0.16, 0.36], line: [0.4, 0.25, 0.5] },
}

const mulColor = (c: string, m: [number, number, number]): string => {
  const v = celHex(c)
  return (
    '#' +
    v
      .map((x, i) =>
        Math.max(0, Math.min(255, Math.round(x * m[i])))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

/** 按时间带派生完整色指定表；支持传自定义基础配色，不会改动 `CEL80_BASE_PALETTE`。 */
export function createCelPalette(
  name: CelTimeOfDay,
  customBase?: Partial<CelPalette>,
): CelPalette {
  const L = CEL80_LIGHTS[name]
  const base: Record<string, CelColorSwatch | string> = { ...CEL80_BASE_PALETTE }
  if (customBase) {
    for (const [k, v] of Object.entries(customBase)) {
      if (v !== undefined) base[k] = typeof v === 'string' ? v : { ...v }
    }
  }
  const out: Record<string, CelColorSwatch | string> = {}
  for (const [k, v] of Object.entries(base)) {
    if (typeof v === 'string') {
      out[k] = mulColor(v, L.lit)
      continue
    }
    const swatch: Record<string, string> = {}
    for (const [kk, c] of Object.entries(v)) {
      if (c) swatch[kk] = mulColor(c, kk === 's' ? L.shade : kk === 'l' ? L.line : L.lit)
    }
    out[k] = swatch as unknown as CelColorSwatch
  }
  const pal = out as unknown as CelPalette
  /* 夜景皮肤单独指定：中性偏冷的亮部 + 冷紫阴影，避免直接乘色整张脸发粉。 */
  if (name === 'night' && !customBase?.skin) {
    Object.assign(pal.skin, { f: '#e9c9c4', s: '#9b82b4', h: '#fff2f2' })
    pal.blush = '#e0869a'
  }
  return pal
}

export const CEL80_PALETTES: Record<CelTimeOfDay, CelPalette> = {
  day: createCelPalette('day'),
  night: createCelPalette('night'),
  dawn: createCelPalette('dawn'),
  sil: createCelPalette('sil'),
  backlit: createCelPalette('backlit'),
}
