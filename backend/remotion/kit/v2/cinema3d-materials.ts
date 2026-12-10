/**
 * 3D 电影高复用 PBR 材质、物理反射地面与道具原语（`@fengmotion/kit` v2）。
 *
 * 解决纯代码 3D 场景容易落入「低模纯色方块 / 无表面质感 / 缺真实倒影」的瓶颈，
 * 所有函数均为通用工业级视觉原语，不绑定特定剧情，可跨题材一行组合调用。
 */
import * as THREE from 'three'
import {Reflector} from 'three/examples/jsm/objects/Reflector.js'
import {mulberry32} from './cinema3d-presets'

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return [c, c.getContext('2d')!]
}

export interface WetAsphaltFloorOptions {
  width?: number
  depth?: number
  seed?: number
  repeat?: number
  /** 反射贴图分辨率（默认 768，兼顾画质与 Remotion 渲染速度）。 */
  reflectorResolution?: number
  /** 路面不透明度（默认 0.76，水洼区域经 alphaMap 自然透出镜面倒影）。 */
  roadOpacity?: number
}

export interface WetAsphaltFloor {
  group: THREE.Group
  reflector: Reflector
  road: THREE.Mesh
}

/** 一键创建带真实水洼镜面倒影 + 凹凸骨料颗粒的雨夜湿润柏油路面。 */
export function createWetAsphaltFloor(opts: WetAsphaltFloorOptions = {}): WetAsphaltFloor {
  const width = opts.width ?? 36
  const depth = opts.depth ?? 54
  const repeat = opts.repeat ?? 5
  const res = opts.reflectorResolution ?? 768
  const size = 512
  const rng = mulberry32(opts.seed ?? 202601)

  const [albedoC, aCtx] = makeCanvas(size, size)
  const [roughC, rCtx] = makeCanvas(size, size)
  const [bumpC, bCtx] = makeCanvas(size, size)
  const [alphaC, alCtx] = makeCanvas(size, size)

  aCtx.fillStyle = '#141922'
  aCtx.fillRect(0, 0, size, size)
  rCtx.fillStyle = '#a8a8a8'
  rCtx.fillRect(0, 0, size, size)
  bCtx.fillStyle = '#808080'
  bCtx.fillRect(0, 0, size, size)
  alCtx.fillStyle = '#c8c8c8'
  alCtx.fillRect(0, 0, size, size)

  const aImg = aCtx.getImageData(0, 0, size, size)
  const bImg = bCtx.getImageData(0, 0, size, size)
  for (let i = 0; i < size * size; i++) {
    const grain = (rng() - 0.5) * 24
    const idx = i * 4
    aImg.data[idx] = Math.max(8, Math.min(48, 18 + grain * 0.6))
    aImg.data[idx + 1] = Math.max(11, Math.min(54, 22 + grain * 0.7))
    aImg.data[idx + 2] = Math.max(16, Math.min(68, 31 + grain * 0.85))
    aImg.data[idx + 3] = 255
    const bh = Math.max(0, Math.min(255, 128 + grain * 3.8))
    bImg.data[idx] = bh
    bImg.data[idx + 1] = bh
    bImg.data[idx + 2] = bh
    bImg.data[idx + 3] = 255
  }
  aCtx.putImageData(aImg, 0, 0)
  bCtx.putImageData(bImg, 0, 0)

  for (let p = 0; p < 42; p++) {
    const cx = rng() * size
    const cy = rng() * size
    const rx = 34 + rng() * 110
    const ry = 24 + rng() * 90
    const rot = rng() * Math.PI
    const drawPuddle = (ctx: CanvasRenderingContext2D, inner: string, mid: string, outer: string) => {
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(rot)
      const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx)
      g.addColorStop(0, inner)
      g.addColorStop(0.58, mid)
      g.addColorStop(1, outer)
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
    drawPuddle(rCtx, 'rgba(8,8,8,0.98)', 'rgba(22,22,22,0.88)', 'rgba(160,160,160,0)')
    drawPuddle(alCtx, 'rgba(30,30,30,0.95)', 'rgba(66,66,66,0.82)', 'rgba(200,200,200,0)')
    drawPuddle(bCtx, 'rgba(128,128,128,0.95)', 'rgba(128,128,128,0.7)', 'rgba(128,128,128,0)')
  }

  const wrap = (tex: THREE.CanvasTexture) => {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.repeat.set(repeat, repeat)
    tex.needsUpdate = true
    return tex
  }
  const map = wrap(new THREE.CanvasTexture(albedoC))
  map.colorSpace = THREE.SRGBColorSpace

  const group = new THREE.Group()
  const reflector = new Reflector(new THREE.PlaneGeometry(width, depth), {
    clipBias: 0.003,
    textureWidth: res,
    textureHeight: res,
    color: 0x74889e,
  })
  reflector.rotation.x = -Math.PI / 2
  group.add(reflector)

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({
      map,
      roughnessMap: wrap(new THREE.CanvasTexture(roughC)),
      bumpMap: wrap(new THREE.CanvasTexture(bumpC)),
      bumpScale: 0.02,
      alphaMap: wrap(new THREE.CanvasTexture(alphaC)),
      transparent: true,
      opacity: opts.roadOpacity ?? 0.76,
      metalness: 0.28,
      roughness: 0.48,
    }),
  )
  road.rotation.x = -Math.PI / 2
  road.position.y = 0.004
  group.add(road)
  return {group, reflector, road}
}

export interface BrushedMetalOptions {
  color?: THREE.ColorRepresentation
  metalness?: number
  roughness?: number
  seed?: number
  repeat?: number
}

/** 创建带细密拉丝纹与轻微使用划痕的 PBR 金属材质（避免死黑/塑料色块）。 */
export function createBrushedMetalMaterial(opts: BrushedMetalOptions = {}): THREE.MeshStandardMaterial {
  const [c, ctx] = makeCanvas(512, 512)
  const [rc, rctx] = makeCanvas(512, 512)
  const rng = mulberry32(opts.seed ?? 99812)

  ctx.fillStyle = '#383d45'
  ctx.fillRect(0, 0, 512, 512)
  rctx.fillStyle = '#5c5c5c'
  rctx.fillRect(0, 0, 512, 512)

  for (let y = 0; y < 512; y++) {
    const shade = 52 + (rng() - 0.5) * 18
    ctx.fillStyle = `rgb(${shade},${shade + 3},${shade + 8})`
    ctx.fillRect(0, y, 512, 1)
    const r = 74 + (rng() - 0.5) * 44
    rctx.fillStyle = `rgb(${r},${r},${r})`
    rctx.fillRect(0, y, 512, 1)
  }
  for (let i = 0; i < 55; i++) {
    const x1 = rng() * 512
    const y1 = rng() * 512
    const len = 18 + rng() * 90
    const ang = (rng() - 0.5) * 0.5
    ctx.strokeStyle = `rgba(180,190,205,${0.05 + rng() * 0.09})`
    ctx.lineWidth = 0.8 + rng() * 0.8
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x1 + Math.cos(ang) * len, y1 + Math.sin(ang) * len)
    ctx.stroke()
  }

  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace
  const roughnessMap = new THREE.CanvasTexture(rc)
  const rep = opts.repeat ?? 1
  if (rep !== 1) {
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping
    map.repeat.set(rep, rep)
    roughnessMap.repeat.set(rep, rep)
  }
  return new THREE.MeshStandardMaterial({
    map,
    roughnessMap,
    color: opts.color ?? 0x626d7c,
    metalness: opts.metalness ?? 0.82,
    roughness: opts.roughness ?? 0.34,
  })
}

export interface CityFacadeOptions {
  litRatio?: number
  emissiveIntensity?: number
  cols?: number
  rows?: number
}

/** 创建带楼层檐线、水渍与细密暖冷十字窗格的都市建筑立面 PBR 材质。 */
export function createCityFacadeMaterial(seed: number, opts: CityFacadeOptions = {}): THREE.MeshStandardMaterial {
  const [c, ctx] = makeCanvas(512, 512)
  const [ec, ectx] = makeCanvas(512, 512)
  const rng = mulberry32(seed)
  const litRatio = opts.litRatio ?? 0.14
  const cols = opts.cols ?? 8
  const rows = opts.rows ?? 10
  const cw = 512 / cols
  const rh = 512 / rows

  ctx.fillStyle = '#10151f'
  ctx.fillRect(0, 0, 512, 512)
  ectx.fillStyle = '#000000'
  ectx.fillRect(0, 0, 512, 512)

  for (let i = 0; i < 48; i++) {
    ctx.fillStyle = `rgba(4,7,12,${0.18 + rng() * 0.28})`
    ctx.fillRect(rng() * 512, 0, 3 + rng() * 10, 512)
  }

  for (let r = 0; r < rows; r++) {
    ctx.fillStyle = '#1b2230'
    ctx.fillRect(0, r * rh, 512, 3)
    for (let col = 0; col < cols; col++) {
      const wx = col * cw + 11
      const wy = r * rh + 10
      const ww = cw - 22
      const wh = rh - 18
      ctx.fillStyle = '#090d14'
      ctx.fillRect(wx, wy, ww, wh)
      ctx.strokeStyle = '#202938'
      ctx.lineWidth = 1.5
      ctx.strokeRect(wx, wy, ww, wh)
      if (rng() < litRatio) {
        const warm = rng() < 0.72
        const g = ectx.createLinearGradient(wx, wy, wx, wy + wh)
        g.addColorStop(0, warm ? '#e6a65c' : '#6ea8d8')
        g.addColorStop(1, warm ? '#784014' : '#264f78')
        ectx.fillStyle = g
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4)
        ctx.fillStyle = warm ? '#c78742' : '#5c91be'
        ctx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4)
        ectx.fillStyle = 'rgba(0,0,0,0.58)'
        ectx.fillRect(wx + ww / 2 - 1, wy, 2, wh)
        ectx.fillRect(wx, wy + wh / 2 - 1, ww, 2)
        if (rng() < 0.5) ectx.fillRect(wx, wy, ww, wh * 0.35)
      }
    }
  }

  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace
  const emissiveMap = new THREE.CanvasTexture(ec)
  emissiveMap.colorSpace = THREE.SRGBColorSpace
  return new THREE.MeshStandardMaterial({
    map,
    emissiveMap,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: opts.emissiveIntensity ?? 0.55,
    roughness: 0.75,
  })
}

export interface NeonSignBoxOptions {
  color?: string
  glowColor?: string
  lightColor?: THREE.ColorRepresentation
  lightIntensity?: number
  vertical?: boolean
  width?: number
  height?: number
  bracketSide?: 'left' | 'right' | 'none'
}

/** 创建带暗色金属壳、双横支架与局部溢光的 3D 立体霓虹灯箱（拒绝悬空平涂矩形）。 */
export function createNeonSignBox(text: string, opts: NeonSignBoxOptions = {}): THREE.Group {
  const vertical = opts.vertical ?? true
  const color = opts.color ?? '#7be4ff'
  const glowColor = opts.glowColor ?? '#1fb8ff'
  const w = opts.width ?? (vertical ? 1.0 : 1.9)
  const h = opts.height ?? (vertical ? 3.2 : 0.72)

  const [c, ctx] = makeCanvas(vertical ? 192 : 512, vertical ? 512 : 160)
  ctx.fillStyle = '#0c1018'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.strokeStyle = glowColor
  ctx.lineWidth = 5
  ctx.shadowColor = glowColor
  ctx.shadowBlur = 14
  ctx.strokeRect(12, 12, c.width - 24, c.height - 24)

  ctx.fillStyle = color
  ctx.shadowColor = glowColor
  ctx.shadowBlur = 18
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  if (vertical) {
    ctx.font = '700 66px "Arial Black", "Helvetica", sans-serif'
    const chars = text.split('')
    const step = (c.height - 84) / Math.max(1, chars.length)
    chars.forEach((ch, idx) => ctx.fillText(ch, c.width / 2, 54 + step * (idx + 0.5)))
  } else {
    ctx.font = '700 68px "Georgia", serif'
    ctx.fillText(text, c.width / 2, c.height / 2 + 4)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const ironMat = new THREE.MeshStandardMaterial({color: 0x131920, metalness: 0.82, roughness: 0.34})
  const faceMat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: 1.2,
    roughness: 0.3,
  })

  const group = new THREE.Group()
  group.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.18), [ironMat, ironMat, ironMat, ironMat, faceMat, ironMat]))

  if (opts.bracketSide !== 'none') {
    const dir = opts.bracketSide === 'right' ? 1 : -1
    for (const sy of [h * 0.34, -h * 0.34]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.05, 0.05), ironMat)
      b.position.set(dir * (w / 2 + 0.45), sy, 0)
      group.add(b)
    }
  }
  if ((opts.lightIntensity ?? 8.5) > 0) {
    const pt = new THREE.PointLight(opts.lightColor ?? glowColor, opts.lightIntensity ?? 8.5, 14, 1.6)
    pt.position.set(0, 0, 0.55)
    group.add(pt)
  }
  return group
}

export interface RainSystemOptions {
  count?: number
  seed?: number
  xRange?: [number, number]
  yMax?: number
  zRange?: [number, number]
  color?: THREE.ColorRepresentation
  opacity?: number
  streakLength?: number
  windX?: number
}

export interface RainSystem {
  mesh: THREE.LineSegments
  update: (timeSec: number) => void
}

/** 创建确定性 3D 分层雨丝系统（支持冷蓝背景雨与暖金光锥逆光雨双层叠加）。 */
export function createRainSystem(opts: RainSystemOptions = {}): RainSystem {
  const count = opts.count ?? 1000
  const xRange = opts.xRange ?? [-8, 8]
  const yMax = opts.yMax ?? 10
  const zRange = opts.zRange ?? [-16, 4]
  const len = opts.streakLength ?? 0.26
  const windX = opts.windX ?? -0.08
  const rng = mulberry32(opts.seed ?? 77312)

  const pos = new Float32Array(count * 6)
  const seeds = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = xRange[0] + rng() * (xRange[1] - xRange[0])
    seeds[i * 4 + 1] = rng() * yMax
    seeds[i * 4 + 2] = zRange[0] + rng() * (zRange[1] - zRange[0])
    seeds[i * 4 + 3] = 7.5 + rng() * 4.5
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  const mesh = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({
      color: opts.color ?? 0x92bce6,
      transparent: true,
      opacity: opts.opacity ?? 0.2,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  )

  const update = (timeSec: number) => {
    const arr = geo.attributes.position.array as Float32Array
    for (let i = 0; i < count; i++) {
      const bx = seeds[i * 4]
      const by = seeds[i * 4 + 1]
      const bz = seeds[i * 4 + 2]
      const sp = seeds[i * 4 + 3]
      const y = (((by - timeSec * sp) % yMax) + yMax) % yMax
      const o = i * 6
      arr[o] = bx
      arr[o + 1] = y
      arr[o + 2] = bz
      arr[o + 3] = bx + windX
      arr[o + 4] = y - len
      arr[o + 5] = bz
    }
    geo.attributes.position.needsUpdate = true
  }
  update(0)
  return {mesh, update}
}

export interface PaperNoteOptions {
  headline: string
  subtext?: string
  width?: number
  height?: number
  seed?: number
}

/** 创建带 3D 十字折痕起伏、雨水浸湿暗痕与清晰钢笔手写字的微距叙事便签纸（已控亮度防过曝）。 */
export function createPaperNoteMesh(opts: PaperNoteOptions): THREE.Mesh {
  const w = 1024
  const h = 640
  const rng = mulberry32(opts.seed ?? 5550194)
  const [c, ctx] = makeCanvas(w, h)
  const [rc, rctx] = makeCanvas(w, h)
  const [bc, bctx] = makeCanvas(w, h)

  const paperGrad = ctx.createLinearGradient(0, 0, w, h)
  paperGrad.addColorStop(0, '#9c8d74')
  paperGrad.addColorStop(0.55, '#8f7f66')
  paperGrad.addColorStop(1, '#786851')
  ctx.fillStyle = paperGrad
  ctx.fillRect(0, 0, w, h)
  rctx.fillStyle = '#dcdcdc'
  rctx.fillRect(0, 0, w, h)
  bctx.fillStyle = '#808080'
  bctx.fillRect(0, 0, w, h)

  for (let i = 0; i < 3200; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(90,72,48,0.06)' : 'rgba(255,248,232,0.06)'
    ctx.fillRect(rng() * w, rng() * h, 2 + rng() * 4, 1)
  }
  ctx.strokeStyle = 'rgba(72, 108, 138, 0.26)'
  ctx.lineWidth = 2
  for (let y = 130; y < h - 40; y += 72) {
    ctx.beginPath()
    ctx.moveTo(46, y)
    ctx.lineTo(w - 46, y)
    ctx.stroke()
  }

  const drawCrease = (x1: number, y1: number, x2: number, y2: number) => {
    ctx.strokeStyle = 'rgba(42,32,20,0.24)'
    ctx.lineWidth = 8
    ctx.beginPath()
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()
    bctx.strokeStyle = '#404040'
    bctx.lineWidth = 10
    bctx.beginPath()
    bctx.moveTo(x1, y1)
    bctx.lineTo(x2, y2)
    bctx.stroke()
  }
  drawCrease(w * 0.51, 0, w * 0.49, h)
  drawCrease(0, h * 0.52, w, h * 0.49)

  const drawStain = (cx: number, cy: number, rx: number, ry: number) => {
    const g = ctx.createRadialGradient(cx, cy, rx * 0.15, cx, cy, rx)
    g.addColorStop(0, 'rgba(64, 52, 38, 0.4)')
    g.addColorStop(1, 'rgba(64, 52, 38, 0)')
    ctx.fillStyle = g
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, 0.3, 0, Math.PI * 2)
    ctx.fill()
    const rg = rctx.createRadialGradient(cx, cy, rx * 0.1, cx, cy, rx)
    rg.addColorStop(0, 'rgba(38,38,38,0.95)')
    rg.addColorStop(1, 'rgba(220,220,220,0)')
    rctx.fillStyle = rg
    rctx.beginPath()
    rctx.ellipse(cx, cy, rx, ry, 0.3, 0, Math.PI * 2)
    rctx.fill()
  }
  drawStain(w * 0.86, h * 0.82, 200, 160)
  drawStain(w * 0.14, h * 0.18, 130, 100)

  ctx.save()
  ctx.translate(w * 0.5, h * 0.44)
  ctx.rotate(-0.024)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#18243d'
  ctx.font = 'italic 700 116px "Georgia", "Times New Roman", serif'
  ctx.fillText(opts.headline, 0, 0)
  ctx.strokeStyle = 'rgba(24, 36, 61, 0.65)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(-280, 66)
  ctx.quadraticCurveTo(0, 74, 280, 62)
  ctx.stroke()
  if (opts.subtext) {
    ctx.fillStyle = '#25324c'
    ctx.font = 'italic 500 44px "Georgia", "Times New Roman", serif'
    ctx.fillText(opts.subtext, 10, 134)
  }
  ctx.restore()

  const pw = opts.width ?? 0.24
  const ph = opts.height ?? 0.15
  const geo = new THREE.PlaneGeometry(pw, ph, 28, 18)
  const posAttr = geo.attributes.position
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i)
    const y = posAttr.getY(i)
    const ridgeX = Math.exp(-Math.abs(x) * 45) * 0.0028
    const ridgeY = Math.exp(-Math.abs(y) * 55) * 0.0022
    const curl = Math.pow(Math.max(0, (Math.abs(x) - pw * 0.3) * 8), 2) * 0.004
    posAttr.setZ(i, ridgeX + ridgeY + curl)
  }
  geo.computeVertexNormals()

  const map = new THREE.CanvasTexture(c)
  map.colorSpace = THREE.SRGBColorSpace
  return new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({
      map,
      roughnessMap: new THREE.CanvasTexture(rc),
      bumpMap: new THREE.CanvasTexture(bc),
      bumpScale: 0.002,
      roughness: 0.78,
      metalness: 0.04,
    }),
  )
}

export interface LitCurtainWindow {
  group: THREE.Group
  /** 动态调节窗户点亮程度（0=漆黑，1=温柔亮起，不烧白）。 */
  setLit: (level01: number) => void
}

/** 创建带布艺窗帘剪影、外凸窗框窗台与可控暖光的 3D 公寓情绪主窗。 */
export function createLitCurtainWindow(width = 1.38, height = 1.75): LitCurtainWindow {
  const [c, ctx] = makeCanvas(256, 320)
  const wg = ctx.createLinearGradient(0, 0, 0, 320)
  wg.addColorStop(0, '#ffe3a8')
  wg.addColorStop(0.55, '#f2a44c')
  wg.addColorStop(1, '#9e4c18')
  ctx.fillStyle = wg
  ctx.fillRect(0, 0, 256, 320)
  ctx.fillStyle = 'rgba(28,14,6,0.68)'
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.lineTo(66, 0)
  ctx.quadraticCurveTo(34, 150, 52, 320)
  ctx.lineTo(0, 320)
  ctx.closePath()
  ctx.fill()
  ctx.beginPath()
  ctx.moveTo(256, 0)
  ctx.lineTo(192, 0)
  ctx.quadraticCurveTo(220, 150, 204, 320)
  ctx.lineTo(256, 320)
  ctx.closePath()
  ctx.fill()

  const winTex = new THREE.CanvasTexture(c)
  winTex.colorSpace = THREE.SRGBColorSpace
  const paneMat = new THREE.MeshStandardMaterial({
    map: winTex,
    emissiveMap: winTex,
    emissive: new THREE.Color(0xffb454),
    emissiveIntensity: 0,
    roughness: 0.35,
  })

  const group = new THREE.Group()
  group.add(new THREE.Mesh(new THREE.PlaneGeometry(width, height), paneMat))
  const barMat = new THREE.MeshStandardMaterial({color: 0x12161d, roughness: 0.55, metalness: 0.5})
  group.add(new THREE.Mesh(new THREE.BoxGeometry(width + 0.1, 0.055, 0.09), barMat))
  group.add(new THREE.Mesh(new THREE.BoxGeometry(0.055, height + 0.1, 0.09), barMat))
  const sill = new THREE.Mesh(new THREE.BoxGeometry(width + 0.24, 0.09, 0.24), barMat)
  sill.position.set(0, -height / 2 - 0.04, 0.09)
  group.add(sill)

  const light = new THREE.PointLight(0xffaa48, 0, 16, 1.5)
  light.position.set(0, 0, 0.85)
  group.add(light)

  return {
    group,
    setLit(level01: number) {
      const v = Math.max(0, Math.min(1.3, level01))
      paneMat.emissiveIntensity = v * 1.65
      light.intensity = v * 16.5
    },
  }
}

export interface RetroDisplay {
  mesh: THREE.Mesh
  texture: THREE.CanvasTexture
  setText: (text: string, active?: boolean, blink?: boolean) => void
}

/** 创建可逐帧更新文字的复古琥珀数码显示屏（适用于拨号屏、车站钟、车内时钟等）。 */
export function createRetroDisplay(width = 0.22, height = 0.058, initialText = 'READY'): RetroDisplay {
  const [canvas, ctx] = makeCanvas(512, 128)
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  let lastKey = ''

  const setText = (text: string, active = true, blink = false) => {
    const key = `${text}|${active}|${blink}`
    if (key === lastKey) return
    lastKey = key
    ctx.fillStyle = '#0a0d0e'
    ctx.fillRect(0, 0, 512, 128)
    ctx.strokeStyle = '#3b424d'
    ctx.lineWidth = 6
    ctx.strokeRect(4, 4, 504, 120)
    ctx.fillStyle = 'rgba(255, 170, 72, 0.04)'
    for (let y = 10; y < 120; y += 6) ctx.fillRect(10, y, 492, 2)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const fitFont = (weight: number, basePx: number) => {
      const maxWidth = 440
      let px = basePx
      ctx.font = `${weight} ${px}px "Courier New", monospace`
      const measured = ctx.measureText(text).width
      if (measured > maxWidth && measured > 0) {
        px = Math.max(20, Math.floor((px * maxWidth) / measured))
        ctx.font = `${weight} ${px}px "Courier New", monospace`
      }
    }
    if (active) {
      ctx.shadowColor = '#ff9d3b'
      ctx.shadowBlur = 14
      ctx.fillStyle = blink ? '#ffda9e' : '#ffad4d'
      fitFont(700, 52)
      ctx.fillText(text, 256, 68, 444)
      ctx.shadowBlur = 0
    } else {
      ctx.fillStyle = '#6c7c76'
      fitFont(600, 34)
      ctx.fillText(text, 256, 68, 444)
    }
    texture.needsUpdate = true
  }

  setText(initialText, false)
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(width, height),
    new THREE.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 1.15,
      roughness: 0.2,
      metalness: 0.2,
    }),
  )
  return {mesh, texture, setText}
}
