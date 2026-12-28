/**
 * 80 年代赛璐璐喷枪背景板与透过光特效（源自 LemoLab / lemo-opuscar `cel-anime-80s`，MIT）。
 *
 * 所有背景板一次绘制成 `color + emissive` 双画布对（`CelPlate`），逐帧只做视差平移与反射。
 * 当用户明确要求无文字/无招牌文字时，传 `showSignText: false` 改为纯粹的发光霓虹几何灯管框。
 */
import {
  CEL80_H,
  CEL80_TAU,
  CEL80_W,
  celAirbrush,
  celCanvas,
  celMix,
  celRgba,
  celRng,
  celVgrad,
} from './cel80-core'

export interface CelPlate {
  c: HTMLCanvasElement
  e: HTMLCanvasElement
  w: number
  h: number
  base?: number
}

export interface StreetPlateOptions {
  /** 是否在街面招牌框里绘制霓虹文字；`false` 时改画发光几何灯管条与边框。默认 `true`。 */
  showSignText?: boolean
  signsH?: string[]
  signsV?: string[]
}

export const CEL80_NEON = ['#ff3fa4', '#35e7ff', '#ffd23f', '#ff5a3c', '#b36bff', '#4dff9a']
const DEFAULT_SIGNS_V = ['喫茶', 'ホテル', 'ラーメン', 'カラオケ', '薬局', '洋菓子', 'ネオン', '書店', '中華', 'ビデオ']
const DEFAULT_SIGNS_H = ['BAR', 'CAFE', 'DISCO', 'HOTEL', 'RADIO', '24H', 'VIDEO', 'TAXI', 'PIZZA', 'ARCADE', 'CLUB', 'MOTEL']

export function celNeonText(
  g: CanvasRenderingContext2D,
  e: CanvasRenderingContext2D,
  txt: string,
  x: number,
  y: number,
  size: number,
  col: string,
  vertical = false,
  font = 'sans-serif',
): void {
  for (const [ctx, pass] of [
    [g, 0],
    [e, 1],
  ] as [CanvasRenderingContext2D, number][]) {
    ctx.save()
    ctx.font = `800 ${size}px "${font}", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    const chars = vertical ? [...txt] : [txt]
    chars.forEach((ch, i) => {
      const yy = vertical ? y + (i - (chars.length - 1) / 2) * size * 1.05 : y
      if (pass === 0) {
        ctx.strokeStyle = celRgba(col, 0.9)
        ctx.lineWidth = size * 0.16
        ctx.strokeText(ch, x, yy)
        ctx.strokeStyle = celMix(col, '#ffffff', 0.75)
        ctx.lineWidth = size * 0.05
        ctx.strokeText(ch, x, yy)
      } else {
        ctx.strokeStyle = col
        ctx.lineWidth = size * 0.2
        ctx.strokeText(ch, x, yy)
        ctx.strokeStyle = celMix(col, '#ffffff', 0.5)
        ctx.lineWidth = size * 0.06
        ctx.strokeText(ch, x, yy)
      }
    })
    ctx.restore()
  }
}

export function celNeonRect(
  g: CanvasRenderingContext2D,
  e: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  col: string,
  r = 10,
): void {
  for (const [ctx, pass] of [
    [g, 0],
    [e, 1],
  ] as [CanvasRenderingContext2D, number][]) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    ctx.strokeStyle = pass ? col : celRgba(col, 0.85)
    ctx.lineWidth = pass ? 8 : 6
    ctx.stroke()
    ctx.strokeStyle = celMix(col, '#ffffff', pass ? 0.4 : 0.75)
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
  }
}

function drawAbstractNeonBars(
  g: CanvasRenderingContext2D,
  e: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  col: string,
  vertical: boolean,
  R: () => number,
): void {
  const accent = CEL80_NEON[(Math.floor(R() * (CEL80_NEON.length - 1)) + 1) % CEL80_NEON.length]
  for (const [ctx, pass] of [
    [g, 0],
    [e, 1],
  ] as [CanvasRenderingContext2D, number][]) {
    ctx.save()
    ctx.lineCap = 'round'
    const count = vertical ? 4 : 3
    for (let i = 0; i < count; i++) {
      const tubeCol = i % 2 === 0 ? col : accent
      ctx.strokeStyle = pass ? tubeCol : celMix(tubeCol, '#ffffff', 0.55)
      ctx.lineWidth = pass ? 6 : 4
      ctx.beginPath()
      if (vertical) {
        const yy = y + 18 + ((h - 36) * (i + 0.5)) / count
        ctx.moveTo(x + 14, yy)
        ctx.lineTo(x + w - 14, yy)
      } else {
        const xx = x + 20 + ((w - 40) * i) / count
        const segW = ((w - 40) / count) * 0.72
        const yy = y + h * (i % 2 === 0 ? 0.38 : 0.62)
        ctx.moveTo(xx, yy)
        ctx.lineTo(xx + segW, yy)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

/** 街面楼群喷枪画板（可横向无缝循环）。`mode: 'night' | 'dawn'`。 */
export function createStreetPlate(
  LW: number,
  Hh: number,
  seed = 3,
  mode: 'night' | 'dawn' = 'night',
  opts: StreetPlateOptions = {},
): CelPlate {
  const [c, g] = celCanvas(LW, Hh)
  const [ec, e] = celCanvas(LW, Hh)
  const R = celRng(seed)
  e.fillStyle = '#000'
  e.fillRect(0, 0, LW, Hh)
  const night = mode === 'night'
  const showText = opts.showSignText !== false
  const signsH = opts.signsH ?? DEFAULT_SIGNS_H
  const signsV = opts.signsV ?? DEFAULT_SIGNS_V

  const bldg: [number, number][] = []
  for (let x = 0; x < LW; ) {
    const w = 240 + R() * 340
    bldg.push([x, Math.min(w, LW - x)])
    x += w + (R() < 0.25 ? 60 + R() * 140 : 0)
  }
  const base = Hh
  for (const [x, w] of bldg) {
    if (w < 120) continue
    const top = R() < 0.35 ? 140 + R() * 220 : -20
    const hue = [
      night ? '#2a1f4a' : '#6a4a6a',
      night ? '#1f2446' : '#5a4a70',
      night ? '#34203f' : '#7a5566',
      night ? '#232a3d' : '#5b5c78',
    ][Math.floor(R() * 4)]
    celVgrad(g, x, top, w, base - top, [
      [0, celMix(hue, '#000000', 0.45)],
      [0.7, hue],
      [1, celMix(hue, night ? '#ff4fa8' : '#ffb080', 0.18)],
    ])
    g.fillStyle = celRgba('#000000', 0.25)
    g.fillRect(x + w - 10, top, 10, base - top)
    g.fillStyle = celRgba('#ffffff', 0.06)
    g.fillRect(x, top, 5, base - top)
    if (top > 0) {
      g.fillStyle = celMix(hue, '#000000', 0.6)
      g.fillRect(x - 6, top - 10, w + 12, 12)
    }
    const cols = Math.max(2, Math.floor(w / 70))
    const cw = w / cols
    for (let yy = top + 40; yy < base - 250; yy += 86) {
      for (let i = 0; i < cols; i++) {
        const wx = x + i * cw + cw * 0.2
        const ww = cw * 0.6
        const lit = R() < (night ? 0.38 : 0.15)
        const winCol = lit ? (R() < 0.7 ? '#ffd98a' : '#9fe8ff') : celMix(hue, '#000000', 0.35)
        g.fillStyle = winCol
        g.fillRect(wx, yy, ww, 44)
        if (lit) {
          e.fillStyle = celRgba(winCol, 0.35)
          e.fillRect(wx, yy, ww, 44)
          g.fillStyle = celRgba('#000000', 0.25)
          g.fillRect(wx, yy + 30, ww, 14)
        }
        g.fillStyle = celRgba('#000000', 0.35)
        g.fillRect(wx, yy + 44, ww, 5)
      }
    }
    if (R() < 0.6) {
      const ax = x + R() * (w - 60)
      g.fillStyle = '#4a4a5e'
      g.fillRect(ax, base - 330, 50, 32)
      g.fillStyle = '#2a2a38'
      g.beginPath()
      g.arc(ax + 25, base - 314, 11, 0, CEL80_TAU)
      g.fill()
    }
    g.strokeStyle = celRgba('#000000', 0.35)
    g.lineWidth = 4
    g.beginPath()
    g.moveTo(x + w * 0.88, top < 0 ? 0 : top)
    g.lineTo(x + w * 0.88, base)
    g.stroke()

    const sy = base - 210
    const shopCol = ['#ffcf7a', '#ffe7b0', '#ff9f7a', '#9fdcff'][Math.floor(R() * 4)]
    g.fillStyle = celMix(hue, '#000000', 0.5)
    g.fillRect(x + 8, sy - 20, w - 16, 230)
    celVgrad(g, x + 20, sy + 10, w - 40, 180, [
      [0, celRgba(shopCol, night ? 0.95 : 0.5)],
      [1, celRgba(celMix(shopCol, '#ff6a3c', 0.4), night ? 0.8 : 0.4)],
    ])
    e.fillStyle = celRgba(shopCol, night ? 0.45 : 0.12)
    e.fillRect(x + 20, sy + 10, w - 40, 180)
    g.fillStyle = celRgba('#2a1830', 0.7)
    for (let k = 0; k < 3; k++) {
      const px = x + 40 + R() * (w - 100)
      if (R() < 0.5) {
        g.beginPath()
        g.ellipse(px, sy + 90, 14, 16, 0, 0, CEL80_TAU)
        g.fill()
        g.fillRect(px - 20, sy + 106, 40, 90)
      } else {
        g.fillRect(px - 30, sy + 120, 60, 70)
      }
    }
    g.fillStyle = celRgba('#000000', 0.5)
    for (let k = 1; k < 3; k++) g.fillRect(x + 20 + ((w - 40) * k) / 3 - 3, sy + 10, 6, 180)

    const aw = CEL80_NEON[Math.floor(R() * CEL80_NEON.length)]
    for (let k = 0; k < (w - 16) / 36; k++) {
      g.fillStyle = k % 2 ? celMix(aw, '#1a1030', 0.45) : celMix('#f0e8f0', '#1a1030', 0.35)
      g.beginPath()
      g.moveTo(x + 8 + k * 36, sy - 24)
      g.lineTo(x + 8 + k * 36 + 36, sy - 24)
      g.lineTo(x + 8 + k * 36 + 40, sy + 14)
      g.lineTo(x + 4 + k * 36, sy + 14)
      g.fill()
    }

    const ncol = CEL80_NEON[Math.floor(R() * CEL80_NEON.length)]
    const txt = signsH[Math.floor(R() * signsH.length)]
    const sgy = sy - 110
    const sw = Math.min(w - 40, 60 + txt.length * 52)
    const sx = x + (w - sw) / 2
    g.fillStyle = '#120b1e'
    g.fillRect(sx, sgy - 42, sw, 84)
    if (night || R() < 0.5) {
      if (showText) {
        celNeonText(g, e, txt, x + w / 2, sgy + 2, 56, ncol, false, 'Kanit')
      } else {
        drawAbstractNeonBars(g, e, sx + 8, sgy - 34, sw - 16, 68, ncol, false, R)
      }
      celNeonRect(g, e, sx + 8, sgy - 34, sw - 16, 68, ncol, 8)
    } else if (showText) {
      g.font = '800 italic 56px Kanit, sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = celMix(ncol, '#ffffff', 0.3)
      g.fillText(txt, x + w / 2, sgy + 2)
    } else {
      drawAbstractNeonBars(g, e, sx + 8, sgy - 34, sw - 16, 68, ncol, false, R)
    }
    if (night) celAirbrush(g, x + w / 2, sgy, sw * 0.8, 120, ncol, 0.22)

    if (R() < 0.7) {
      const vx = x + (R() < 0.5 ? 26 : w - 26)
      const vt = signsV[Math.floor(R() * signsV.length)]
      const vcol = CEL80_NEON[Math.floor(R() * CEL80_NEON.length)]
      const vh = vt.length * 72 + 40
      const vy = Math.max(top + 30, sgy - 70 - vh)
      g.fillStyle = '#150d22'
      g.fillRect(vx - 38, vy, 76, vh)
      g.fillStyle = celRgba('#000000', 0.4)
      g.fillRect(vx + 32, vy, 6, vh)
      if (night || R() < 0.4) {
        if (showText) {
          celNeonText(g, e, vt, vx, vy + vh / 2, 60, vcol, true, 'Dela Gothic One')
        } else {
          drawAbstractNeonBars(g, e, vx - 32, vy + 6, 64, vh - 12, vcol, true, R)
        }
        celNeonRect(g, e, vx - 32, vy + 6, 64, vh - 12, vcol, 6)
        celAirbrush(g, vx, vy + vh / 2, 110, vh * 0.7, vcol, night ? 0.2 : 0.08)
      } else if (showText) {
        g.font = '60px "Dela Gothic One", sans-serif'
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillStyle = celMix(vcol, '#ffffff', 0.2)
        ;[...vt].forEach((ch, i) => g.fillText(ch, vx, vy + vh / 2 + (i - (vt.length - 1) / 2) * 63))
      } else {
        drawAbstractNeonBars(g, e, vx - 32, vy + 6, 64, vh - 12, vcol, true, R)
      }
    }
  }
  return { c, e: ec, w: LW, h: Hh }
}

/** 远景城市天际线（可循环视差）。 */
export function createSkylinePlate(
  LW: number,
  Hh: number,
  seed = 9,
  mode: 'night' | 'dawn' = 'night',
): CelPlate {
  const [c, g] = celCanvas(LW, Hh)
  const [ec, e] = celCanvas(LW, Hh)
  const R = celRng(seed)
  e.fillStyle = '#000'
  e.fillRect(0, 0, LW, Hh)
  const night = mode === 'night'
  for (let layer = 0; layer < 2; layer++) {
    const col = night ? (layer ? '#241a48' : '#1a1438') : layer ? '#8a5a7a' : '#a07088'
    for (let x = -100; x < LW + 100; ) {
      const w = 60 + R() * 160
      const h = (layer ? 180 : 260) + R() * (layer ? 260 : 420)
      const y = Hh - h
      g.fillStyle = col
      g.fillRect(x, y, w, h)
      if (R() < 0.3) {
        g.fillRect(x + w / 2 - 3, y - 60, 6, 60)
        e.fillStyle = '#ff2a2a'
        e.beginPath()
        e.arc(x + w / 2, y - 60, 4, 0, CEL80_TAU)
        e.fill()
        g.fillStyle = '#ff5050'
        g.beginPath()
        g.arc(x + w / 2, y - 60, 3, 0, CEL80_TAU)
        g.fill()
        g.fillStyle = col
      }
      g.fillStyle = celRgba(night ? '#6a5aa8' : '#ffd0b0', layer ? 0.35 : 0.22)
      g.fillRect(x, y, 3, h)
      const cols = Math.max(1, Math.floor(w / 16))
      const rows = Math.floor(h / 22)
      const lit = night ? (layer ? 0.3 : 0.18) : 0.05
      for (let rI = 0; rI < rows; rI++) {
        if (R() < 0.3) continue
        for (let cI = 0; cI < cols; cI++) {
          if (R() > lit) continue
          const wx = x + 6 + cI * 16
          const wy = y + 12 + rI * 22
          if (wx > x + w - 10) continue
          const cc = R() < 0.75 ? '#ffcf80' : '#8fdcff'
          g.fillStyle = celRgba(cc, layer ? 0.85 : 0.55)
          g.fillRect(wx, wy, 7, 9)
          if (night) {
            e.fillStyle = celRgba(cc, layer ? 0.35 : 0.2)
            e.fillRect(wx, wy, 7, 9)
          }
        }
      }
      x += w + R() * 30
    }
    celVgrad(g, 0, Hh * 0.45, LW, Hh * 0.55, [
      [0, celRgba(night ? '#ff4fa8' : '#ffb080', 0)],
      [1, celRgba(night ? '#ff4fa8' : '#ffc090', layer ? 0.28 : 0.18)],
    ])
  }
  return { c, e: ec, w: LW, h: Hh }
}

/** 横向运动模糊（"流し"背景）：防快速平移动画频闪。 */
export function smearPlate(plate: CelPlate, px: number, n = 10): CelPlate {
  const out: Partial<Record<'c' | 'e', HTMLCanvasElement>> = {}
  for (const k of ['c', 'e'] as const) {
    const [c, g] = celCanvas(plate.w, plate.h)
    g.globalAlpha = 1 / n
    for (let i = 0; i < n; i++) {
      const dx = (i / (n - 1) - 0.5) * px
      g.drawImage(plate[k], dx, 0)
      g.drawImage(plate[k], dx + (dx < 0 ? plate.w : -plate.w), 0)
    }
    out[k] = c
  }
  return { c: out.c!, e: out.e!, w: plate.w, h: plate.h }
}

/** 湿路面倒影画板：翻转 + 纵向拖影 + 模糊 + 横向水纹压暗。 */
export function createReflectPlate(plate: CelPlate, Hr: number, strength = 0.8): CelPlate {
  const out: Partial<Record<'c' | 'e', HTMLCanvasElement>> = {}
  for (const k of ['c', 'e'] as const) {
    const [c, g] = celCanvas(plate.w, Hr)
    if (k === 'e') {
      g.fillStyle = '#000'
      g.fillRect(0, 0, plate.w, Hr)
    }
    g.save()
    g.filter = 'blur(5px)'
    for (let i = 0; i < 6; i++) {
      g.globalAlpha = (k === 'c' ? 0.3 : 0.28) * (1 - i / 7)
      g.save()
      g.translate(0, i * 26)
      g.scale(1, -1.15)
      g.drawImage(plate[k], 0, -plate.h, plate.w, plate.h)
      g.restore()
    }
    g.restore()
    g.globalAlpha = 1
    g.globalCompositeOperation = k === 'c' ? 'source-atop' : 'multiply'
    for (let y = 0; y < Hr; y += 6) {
      const a = 0.12 + 0.1 * Math.sin(y * 0.37) + 0.08 * Math.sin(y * 1.3)
      g.fillStyle = k === 'c' ? celRgba('#0a0616', a) : `rgb(${255 * (1 - a)},${255 * (1 - a)},${255 * (1 - a)})`
      g.fillRect(0, y, plate.w, 3)
    }
    g.globalCompositeOperation = k === 'c' ? 'source-atop' : 'multiply'
    const gr = g.createLinearGradient(0, 0, 0, Hr)
    if (k === 'c') {
      gr.addColorStop(0, celRgba('#000000', 0))
      gr.addColorStop(1, celRgba('#05030c', 0.7))
    } else {
      gr.addColorStop(0, `rgb(${255 * strength},${255 * strength},${255 * strength})`)
      gr.addColorStop(1, 'rgb(40,40,40)')
    }
    g.fillStyle = gr
    g.fillRect(0, 0, plate.w, Hr)
    out[k] = c
  }
  return { c: out.c!, e: out.e!, w: plate.w, h: Hr }
}

export function drawLoopPlate(
  g: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  w: number,
  x: number,
  y: number,
  dw?: number,
  dh?: number,
): void {
  let ox = ((x % w) + w) % w
  ox -= w
  for (let xx = ox; xx < CEL80_W; xx += w) {
    g.drawImage(img, xx, y, dw ?? img.width, dh ?? img.height)
  }
}

function lampDot(g: CanvasRenderingContext2D, e: CanvasRenderingContext2D, x: number, y: number, col: string): void {
  g.fillStyle = celMix(col, '#ffffff', 0.5)
  g.beginPath()
  g.arc(x, y, 4, 0, CEL80_TAU)
  g.fill()
  e.fillStyle = col
  e.beginPath()
  e.arc(x, y, 7, 0, CEL80_TAU)
  e.fill()
}

/** 纵向摇镜远景长画板：星空 + 细月 + 喷枪粉紫染云 + 远景高楼群。 */
export function createTallFarPlate(Hh = 3200, seed = 21): CelPlate {
  const [c, g] = celCanvas(CEL80_W, Hh)
  const [ec, e] = celCanvas(CEL80_W, Hh)
  const R = celRng(seed)
  e.fillStyle = '#000'
  e.fillRect(0, 0, CEL80_W, Hh)
  celVgrad(g, 0, 0, CEL80_W, Hh, [
    [0, '#04031a'],
    [0.25, '#120d38'],
    [0.5, '#2c1552'],
    [0.7, '#6a2468'],
    [1, '#2a1238'],
  ])
  for (let i = 0; i < 260; i++) {
    const x = R() * CEL80_W
    const y = R() * 1400
    const r = R() < 0.1 ? 1.8 : 0.9
    g.fillStyle = celRgba('#e8e0ff', 0.35 + R() * 0.5)
    g.beginPath()
    g.arc(x, y, r, 0, CEL80_TAU)
    g.fill()
  }
  celAirbrush(g, 1420, 420, 260, 260, '#b9a8ff', 0.18)
  const moon = new Path2D()
  moon.arc(1420, 420, 70, 0, CEL80_TAU)
  const cut = new Path2D()
  cut.arc(1420, 420, 70, 0, CEL80_TAU)
  cut.arc(1448, 404, 66, 0, CEL80_TAU)
  for (const [ctx, col] of [
    [g, '#fff6e0'],
    [e, celRgba('#fff0d0', 0.8)],
  ] as [CanvasRenderingContext2D, string][]) {
    ctx.save()
    ctx.clip(moon)
    ctx.fillStyle = col
    ctx.fill(cut, 'evenodd')
    ctx.restore()
  }
  g.save()
  g.filter = 'blur(18px)'
  for (let i = 0; i < 26; i++) {
    const y = 700 + R() * 900
    const x = R() * 2200 - 140
    const w = 300 + R() * 500
    const h = 40 + R() * 70
    g.fillStyle = celRgba('#3a2a6a', 0.55)
    g.beginPath()
    g.ellipse(x, y, w, h, 0, 0, CEL80_TAU)
    g.fill()
    g.fillStyle = celRgba('#c0508a', 0.25 + ((y - 700) / 900) * 0.3)
    g.beginPath()
    g.ellipse(x + 20, y + h * 0.5, w * 0.8, h * 0.45, 0, 0, CEL80_TAU)
    g.fill()
  }
  g.restore()
  for (let layer = 0; layer < 3; layer++) {
    const col = ['#1a1236', '#221842', '#2c1f50'][layer]
    for (let x = -60; x < 1980; ) {
      const w = 110 + R() * 200
      const top = 1350 + layer * 260 + R() * 380
      celVgrad(g, x, top, w, Hh - top, [
        [0, celMix(col, '#6a4aa0', 0.25)],
        [0.2, col],
        [1, celMix(col, '#000', 0.3)],
      ])
      g.fillStyle = celRgba('#8a6ad0', 0.25)
      g.fillRect(x, top, 3, Hh - top)
      if (R() < 0.45) {
        g.fillStyle = col
        g.fillRect(x + w * 0.5 - 3, top - 90, 6, 90)
        lampDot(g, e, x + w * 0.5, top - 90, '#ff3040')
      }
      if (R() < 0.3) {
        g.fillStyle = col
        g.beginPath()
        g.moveTo(x, top)
        g.lineTo(x + w / 2, top - 70)
        g.lineTo(x + w, top)
        g.fill()
      }
      const cols = Math.floor(w / 18)
      const lit = 0.12 + layer * 0.08
      for (let yy = top + 20; yy < Hh; yy += 24) {
        if (R() < 0.25) continue
        for (let i = 0; i < cols; i++) {
          if (R() > lit) continue
          const cc = R() < 0.7 ? '#ffcf80' : '#8fdcff'
          g.fillStyle = celRgba(cc, 0.7)
          g.fillRect(x + 6 + i * 18, yy, 8, 10)
          e.fillStyle = celRgba(cc, 0.25)
          e.fillRect(x + 6 + i * 18, yy, 8, 10)
        }
      }
      x += w + R() * 20
    }
    celVgrad(g, 0, 1500 + layer * 300, CEL80_W, 900, [
      [0, celRgba('#ff4fa8', 0)],
      [1, celRgba('#ff4fa8', 0.12)],
    ])
  }
  return { c, e: ec, w: CEL80_W, h: Hh }
}

/** 纵向近景长画板：两侧霓虹大楼 + 底部湿地街道。 */
export function createTallNearPlate(
  street: CelPlate,
  Hh = 3600,
  seed = 33,
  opts: StreetPlateOptions = {},
): CelPlate {
  const [c, g] = celCanvas(CEL80_W, Hh)
  const [ec, e] = celCanvas(CEL80_W, Hh)
  const R = celRng(seed)
  const showText = opts.showSignText !== false
  e.fillStyle = '#000'
  e.fillRect(0, 0, CEL80_W, Hh)
  const base = Hh - 330
  g.drawImage(street.c, 600, 0, CEL80_W, street.h, 0, base - street.h, CEL80_W, street.h)
  e.drawImage(street.e, 600, 0, CEL80_W, street.h, 0, base - street.h, CEL80_W, street.h)
  for (const side of [0, 1]) {
    const x0 = side ? CEL80_W - 330 : 0
    const w = 330
    const top = 600 + side * 300
    celVgrad(g, x0, top, w, base - top, [
      [0, '#1c1432'],
      [0.6, '#2a1c44'],
      [1, '#3a2248'],
    ])
    g.fillStyle = celRgba('#000', 0.35)
    g.fillRect(side ? x0 : x0 + w - 16, top, 16, base - top)
    for (let yy = top + 40; yy < base - 300; yy += 80) {
      for (let i = 0; i < 4; i++) {
        const lit = R() < 0.3
        const wx = x0 + 24 + i * 76
        g.fillStyle = lit ? '#ffd28a' : '#140e26'
        g.fillRect(wx, yy, 48, 46)
        if (lit) {
          e.fillStyle = celRgba('#ffd28a', 0.3)
          e.fillRect(wx, yy, 48, 46)
        }
      }
    }
    for (let k = 0; k < 2; k++) {
      const sx = side ? x0 - 20 : x0 + w + 20
      const sy = top + 500 + k * 900
      const txt = side ? (k ? 'カラオケ' : 'ホテル') : k ? '喫茶' : 'ネオン'
      const col = side ? (k ? '#35e7ff' : '#ff3fa4') : k ? '#ffd23f' : '#b36bff'
      const sh = txt.length * 118 + 60
      g.fillStyle = '#130b20'
      g.fillRect(sx - 60, sy, 120, sh)
      if (showText) {
        celNeonText(g, e, txt, sx, sy + sh / 2, 100, col, true, 'Dela Gothic One')
      } else {
        drawAbstractNeonBars(g, e, sx - 52, sy + 8, 104, sh - 16, col, true, R)
      }
      celNeonRect(g, e, sx - 52, sy + 8, 104, txt.length * 118 + 44, col, 8)
      celAirbrush(g, sx, sy + txt.length * 60, 240, txt.length * 110, col, 0.16)
    }
  }
  celVgrad(g, 0, base, CEL80_W, Hh - base, [
    [0, '#1a1030'],
    [1, '#0a0614'],
  ])
  g.save()
  g.globalAlpha = 0.35
  g.filter = 'blur(6px)'
  g.translate(0, base * 2)
  g.scale(1, -1)
  g.drawImage(c, 0, base - 700, CEL80_W, 700, 0, base - 700, CEL80_W, 700)
  g.restore()
  e.save()
  e.globalAlpha = 0.4
  e.filter = 'blur(6px)'
  e.translate(0, base * 2)
  e.scale(1, -1)
  e.drawImage(ec, 0, base - 700, CEL80_W, 700, 0, base - 700, CEL80_W, 700)
  e.restore()
  g.fillStyle = '#4a3d66'
  g.fillRect(0, base, CEL80_W, 5)
  return { c, e: ec, w: CEL80_W, h: Hh, base }
}

/* ==================== 透过光、雨花与速度线特效 ==================== */

export function celRain(
  g: CanvasRenderingContext2D,
  e: CanvasRenderingContext2D | null,
  drawing: number,
  o: { seed?: number; n?: number; ang?: number; len?: [number, number]; a?: number; col?: string; w?: number } = {},
): void {
  const R = celRng(1000 + (drawing % 3) * 77 + (o.seed || 0))
  const n = o.n ?? 220
  const ang = o.ang ?? 0.25
  const len = o.len ?? [40, 110]
  const a = o.a ?? 0.35
  const col = o.col || '#cfe3ff'
  const sx = Math.sin(ang)
  const cy = Math.cos(ang)
  g.save()
  g.lineCap = 'round'
  for (let i = 0; i < n; i++) {
    const x = R() * (CEL80_W + 400) - 200
    const y = R() * (CEL80_H + 200) - 100
    const L = len[0] + R() * (len[1] - len[0])
    const near = R()
    g.strokeStyle = celRgba(col, a * (0.35 + near * 0.65))
    g.lineWidth = 0.8 + near * (o.w ?? 1.6)
    g.beginPath()
    g.moveTo(x, y)
    g.lineTo(x - sx * L, y - cy * L)
    g.stroke()
    if (e && near > 0.85) {
      e.strokeStyle = celRgba(col, 0.18)
      e.lineWidth = 2
      e.beginPath()
      e.moveTo(x, y)
      e.lineTo(x - sx * L, y - cy * L)
      e.stroke()
    }
  }
  g.restore()
}

export function celSplashes(
  g: CanvasRenderingContext2D,
  drawing: number,
  y0: number,
  y1: number,
  n = 40,
  col = '#cfe3ff',
  seed = 0,
): void {
  const R = celRng(500 + drawing * 13 + seed)
  g.save()
  g.strokeStyle = celRgba(col, 0.45)
  g.lineWidth = 1.4
  for (let i = 0; i < n; i++) {
    const y = y0 + R() * (y1 - y0)
    const s = 0.4 + ((y - y0) / (y1 - y0)) * 1.2
    const x = R() * CEL80_W
    g.beginPath()
    g.ellipse(x, y, 10 * s, 3 * s, 0, 0, CEL80_TAU)
    g.stroke()
    g.beginPath()
    g.moveTo(x - 5 * s, y)
    g.lineTo(x - 8 * s, y - 9 * s)
    g.moveTo(x, y - 1)
    g.lineTo(x, y - 12 * s)
    g.moveTo(x + 5 * s, y)
    g.lineTo(x + 8 * s, y - 9 * s)
    g.stroke()
  }
  g.restore()
}

export function celSpeedLines(
  g: CanvasRenderingContext2D,
  drawing: number,
  o: {
    type?: 'radial' | 'horizontal'
    n?: number
    col?: string
    a?: number
    wmul?: number
    r0?: number
    cx?: number
    cy?: number
    hmax?: number
    seed?: number
  },
): void {
  const R = celRng(3000 + drawing * 31 + (o.seed || 0))
  const col = o.col || '#ffffff'
  g.save()
  if (o.type === 'radial') {
    const n = o.n || 90
    const cx = o.cx ?? CEL80_W / 2
    const cy = o.cy ?? CEL80_H / 2
    for (let i = 0; i < n; i++) {
      const a = R() * CEL80_TAU
      const w = (0.004 + R() * 0.018) * (o.wmul || 1)
      const r0 = (o.r0 || 160) + R() * 260
      const r1 = 2400
      g.fillStyle = celRgba(col, (o.a || 0.8) * (0.4 + R() * 0.6))
      g.beginPath()
      g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
      g.lineTo(cx + Math.cos(a - w) * r1, cy + Math.sin(a - w) * r1)
      g.lineTo(cx + Math.cos(a + w) * r1, cy + Math.sin(a + w) * r1)
      g.fill()
    }
  } else {
    const n = o.n || 70
    for (let i = 0; i < n; i++) {
      const y = R() * CEL80_H
      const L = 300 + R() * 1400
      const x = R() * (CEL80_W + L) - L
      const h = 1 + R() * (o.hmax || 7)
      const gr = g.createLinearGradient(x, 0, x + L, 0)
      gr.addColorStop(0, celRgba(col, 0))
      gr.addColorStop(0.3, celRgba(col, (o.a || 0.7) * (0.4 + R() * 0.6)))
      gr.addColorStop(1, celRgba(col, 0))
      g.fillStyle = gr
      g.fillRect(x, y, L, h)
    }
  }
  g.restore()
}

export function celFlare(
  e: CanvasRenderingContext2D,
  x: number,
  y: number,
  s = 1,
  col = '#bfe6ff',
  o: { streak?: number; spikes?: number; rot?: number; ghosts?: boolean; ghostA?: number } = {},
): void {
  e.save()
  e.globalCompositeOperation = 'lighter'
  const core = e.createRadialGradient(x, y, 0, x, y, 180 * s)
  core.addColorStop(0, celRgba('#ffffff', 0.95))
  core.addColorStop(0.12, celRgba(col, 0.6))
  core.addColorStop(1, celRgba(col, 0))
  e.fillStyle = core
  e.beginPath()
  e.arc(x, y, 180 * s, 0, CEL80_TAU)
  e.fill()

  const L = (o.streak ?? 900) * s
  const hh = 5 * s
  const gr = e.createLinearGradient(x - L, 0, x + L, 0)
  gr.addColorStop(0, celRgba(col, 0))
  gr.addColorStop(0.5, celRgba(celMix(col, '#ffffff', 0.6), 0.9))
  gr.addColorStop(1, celRgba(col, 0))
  e.fillStyle = gr
  e.fillRect(x - L, y - hh, L * 2, hh * 2)
  e.fillStyle = celRgba('#ffffff', 0.8)
  e.fillRect(x - L * 0.3, y - 1.2 * s, L * 0.6, 2.4 * s)

  const spikes = o.spikes ?? 6
  const rot = o.rot ?? 0.3
  for (let k = 0; k < spikes; k++) {
    const a = rot + (k * CEL80_TAU) / spikes
    const len = (k % 2 ? 160 : 300) * s
    e.save()
    e.translate(x, y)
    e.rotate(a)
    const sg = e.createLinearGradient(0, 0, len, 0)
    sg.addColorStop(0, celRgba('#ffffff', 0.8))
    sg.addColorStop(1, celRgba(col, 0))
    e.fillStyle = sg
    e.beginPath()
    e.moveTo(0, -3 * s)
    e.lineTo(len, 0)
    e.lineTo(0, 3 * s)
    e.fill()
    e.restore()
  }

  if (o.ghosts !== false) {
    const cx = CEL80_W / 2
    const cy = CEL80_H / 2
    const dx = cx - x
    const dy = cy - y
    const G: [number, number, string, number][] = [
      [0.35, 40, '#7fffd4', 0.16],
      [0.62, 22, '#ff9fe0', 0.22],
      [1.15, 70, '#8fb0ff', 0.1],
      [1.4, 30, '#ffe08a', 0.18],
      [1.75, 110, '#b08aff', 0.07],
    ]
    for (const [k, r, c, a] of G) {
      const gx = x + dx * k * 2
      const gy = y + dy * k * 2
      e.fillStyle = celRgba(c, a * (o.ghostA ?? 1))
      e.beginPath()
      for (let j = 0; j < 6; j++) {
        const aa = (j * CEL80_TAU) / 6 + 0.3
        if (j === 0) e.moveTo(gx + Math.cos(aa) * r * s, gy + Math.sin(aa) * r * s)
        else e.lineTo(gx + Math.cos(aa) * r * s, gy + Math.sin(aa) * r * s)
      }
      e.fill()
    }
  }
  e.restore()
}

export function celLamp(
  g: CanvasRenderingContext2D | null,
  e: CanvasRenderingContext2D | null,
  x: number,
  y: number,
  r: number,
  col: string,
  a = 1,
): void {
  if (g) {
    g.fillStyle = celMix(col, '#ffffff', 0.7)
    g.beginPath()
    g.arc(x, y, r * 0.45, 0, CEL80_TAU)
    g.fill()
  }
  if (e) {
    const gr = e.createRadialGradient(x, y, 0, x, y, r * 3)
    gr.addColorStop(0, celRgba(col, a))
    gr.addColorStop(0.3, celRgba(col, a * 0.5))
    gr.addColorStop(1, celRgba(col, 0))
    e.fillStyle = gr
    e.beginPath()
    e.arc(x, y, r * 3, 0, CEL80_TAU)
    e.fill()
  }
}

export function celTrail(
  g: CanvasRenderingContext2D | null,
  e: CanvasRenderingContext2D | null,
  pts: [number, number][],
  col: string,
  w = 6,
): void {
  for (const [ctx, ww, a] of [
    [e, w * 3, 0.7],
    [e, w, 1],
    [g, w * 0.5, 0.9],
  ] as [CanvasRenderingContext2D | null, number, number][]) {
    if (!ctx) continue
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (let i = 1; i < pts.length; i++) {
      const f = 1 - i / pts.length
      ctx.strokeStyle = celRgba(ctx === g ? celMix(col, '#ffffff', 0.6) : col, a * f)
      ctx.lineWidth = ww * (0.4 + 0.6 * f)
      ctx.beginPath()
      ctx.moveTo(pts[i - 1][0], pts[i - 1][1])
      ctx.lineTo(pts[i][0], pts[i][1])
      ctx.stroke()
    }
    ctx.restore()
  }
}

/**
 * 将赛璐璐主体遮罩为纯黑压入 `emissive` 画布，
 * 防止背景霓虹光斑和辉光穿透角色躯体（`STYLE.md` §2 铁律）。
 */
export function stampCelMask(
  e: CanvasRenderingContext2D,
  drawMaskFn: (ctx: CanvasRenderingContext2D) => void,
): void {
  e.save()
  e.globalCompositeOperation = 'source-over'
  e.fillStyle = '#000000'
  e.strokeStyle = '#000000'
  drawMaskFn(e)
  e.restore()
}
