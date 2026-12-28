import type { WindowScene } from '../model/windowScene'

/** 叶尖跟随枝条弯曲，远端的摆幅更大。局部阵风在枝间有相位差。 */
export function breeze(time: number, seed: number) {
  const gust = 0.7 + 0.3 * Math.sin(time * 0.64 + seed * 0.4)
  return gust * (Math.sin(time * 1.45 + seed) + 0.38 * Math.sin(time * 2.6 + seed * 1.8))
}

function drawSprig(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number) {
  const sway = breeze(time, seed)
  ctx.save()
  ctx.rotate(0.12 * sway)
  const bow = length * (0.16 + 0.075 * sway)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(length * 0.5, bow, length, 0)
  ctx.lineWidth = 2.6
  ctx.stroke()

  for (let i = 0; i < 9; i++) {
    const u = 0.16 + 0.1 * i
    const side = i % 2 ? 1 : -1
    const phase = seed + i * 2.3
    const size = length * (0.43 - u * 0.15 + Math.cos(phase) * 0.08)
    const flutter = Math.sin(time * 3.1 + phase)
    const spread = size * (0.21 + 0.065 * Math.cos(phase) + 0.03 * flutter)
    ctx.save()
    ctx.translate(length * u, 2 * bow * u * (1 - u))
    ctx.rotate(side * (1.23 - 0.8 * u + 0.22 * Math.sin(phase)) + 0.15 * flutter + 0.15 * sway)
    ctx.globalAlpha *= 0.76 + 0.2 * Math.cos(phase + 0.65 * sway)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.bezierCurveTo(size * 0.24, -spread, size * 0.57, -spread, size, 0.15 * spread)
    ctx.bezierCurveTo(size * 0.62, spread * 0.58, size * 0.4, spread, 0, 0)
    ctx.fill()
    ctx.restore()
  }
  ctx.restore()
}

/** 枝条从画面外伸入。用二次曲线上的同一点连接细枝，避免摆动时接缝脱开。 */
function drawBranch(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number) {
  const wind = breeze(time, seed)
  const bow = (0.2 + 0.06 * wind) * length
  ctx.rotate(wind * 0.06)
  ctx.beginPath()
  ctx.moveTo(0, -4)
  ctx.quadraticCurveTo(length / 2, bow, length, 0)
  ctx.quadraticCurveTo(length / 2, bow + 4, 0, 5)
  ctx.fill()
  for (let i = 0; i < 7; i++) {
    const u = 0.14 + i * 0.14
    ctx.save()
    ctx.translate(length * u, 2 * bow * u * (1 - u))
    ctx.rotate((i % 2 ? -1 : 1) * (0.88 - 0.52 * u) + Math.cos(seed + i) * 0.31)
    drawSprig(ctx, length * (0.52 - 0.21 * u), seed + i * 0.74, time)
    ctx.restore()
  }
}

function pine(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number) {
  ctx.rotate(0.035 * breeze(time, seed))
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(length * 0.45, length * 0.12, length, 0)
  ctx.lineWidth = 4
  ctx.stroke()
  for (let i = 0; i < 14; i++) {
    const u = 0.06 + i * 0.068
    const side = i % 2 ? 1 : -1
    const size = (0.48 - u * 0.29) * length
    ctx.save()
    ctx.translate(u * length, 0.24 * length * u * (1 - u))
    ctx.rotate(side * (1.16 - u * 0.56) + 0.09 * breeze(time, seed + i * 0.7))
    ctx.lineWidth = 2.4
    ctx.beginPath()
    for (let j = 0; j < 42; j++) {
      const t = j / 42
      const y = (j % 2 ? 1 : -1) * size * (0.11 + 0.06 * Math.sin(j * 0.72)) * (1 - t * 0.5)
      ctx.moveTo(t * size, 0)
      ctx.lineTo((t + 0.16) * size, y)
    }
    ctx.stroke()
    ctx.restore()
  }
}

/** 狭长竹叶：末端带相位滞后的轻颤。 */
function drawBambooLeaf(ctx: CanvasRenderingContext2D, length: number, width: number) {
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(length * 0.22, -width, length * 0.62, -width * 0.65, length, 0)
  ctx.bezierCurveTo(length * 0.62, width * 0.65, length * 0.22, width, 0, 0)
  ctx.fill()
}

/** 庭前竹竿：带竹节环与节间分叉的纤长竹叶簇。 */
function drawBambooCulm(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number, thickness: number) {
  const wind = breeze(time, seed)
  const bow = (0.09 + 0.045 * wind) * length
  ctx.rotate(wind * 0.04)
  const segments = 5
  let prevX = 0
  let prevY = 0
  for (let s = 1; s <= segments; s++) {
    const u = s / segments
    const nx = length * u
    const ny = 2 * bow * u * (1 - u)
    const w = thickness * (1 - u * 0.36)
    ctx.lineWidth = w
    ctx.lineCap = 'butt'
    ctx.beginPath()
    ctx.moveTo(prevX, prevY)
    ctx.lineTo(nx, ny)
    ctx.stroke()
    // 竹节环：垂直于竿体的细微加粗节点。
    const angle = Math.atan2(ny - prevY, nx - prevX)
    ctx.save()
    ctx.translate(nx, ny)
    ctx.rotate(angle)
    ctx.fillRect(-1.4, -w * 0.74, 2.8, w * 1.48)
    // 上半部竹节抽出细枝与 3~5 片狭长竹叶。
    if (s >= 2) {
      const side = (s + Math.round(seed)) % 2 ? 1 : -1
      const twigLen = length * (0.28 - u * 0.08)
      const sway = breeze(time, seed + s * 1.13)
      ctx.save()
      ctx.rotate(side * (0.64 - u * 0.16) + sway * 0.09)
      ctx.lineWidth = Math.max(1.5, w * 0.3)
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.quadraticCurveTo(twigLen * 0.5, side * twigLen * 0.12, twigLen, 0)
      ctx.stroke()
      const blades = s === segments ? 4 : 5
      for (let k = 0; k < blades; k++) {
        const bu = 0.26 + (k / blades) * 0.72
        const fan = (k - (blades - 1) / 2) * 0.34 + side * 0.18
        const flutter = Math.sin(time * 2.7 + seed + s * 2.1 + k * 1.4)
        const leafLen = twigLen * (0.64 + 0.18 * Math.cos(seed + k * 1.7))
        ctx.save()
        ctx.translate(twigLen * bu, side * twigLen * 0.12 * 2 * bu * (1 - bu))
        ctx.rotate(fan + 0.12 * flutter + 0.1 * sway)
        ctx.globalAlpha *= 0.78 + 0.18 * Math.cos(k + sway)
        drawBambooLeaf(ctx, leafLen, leafLen * 0.115)
        ctx.restore()
      }
      ctx.restore()
    }
    ctx.restore()
    prevX = nx
    prevY = ny
  }
}

/** 湖畔垂柳与水岸细芦：轻盈下垂的长弧枝条与对生细叶。 */
function drawWillowFrond(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number) {
  const wind = breeze(time, seed)
  const bow = (0.18 + 0.08 * wind) * length
  ctx.rotate(wind * 0.075)
  ctx.lineWidth = 2.4
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(length * 0.48, bow, length, bow * 0.45)
  ctx.stroke()
  for (let i = 0; i < 13; i++) {
    const u = 0.1 + i * 0.068
    const side = i % 2 ? 1 : -1
    const px = length * u
    const py = 2 * bow * u * (1 - u) + bow * 0.45 * u * u
    const flutter = Math.sin(time * 2.4 + seed * 1.7 + i * 1.25)
    const leafLen = length * (0.21 - u * 0.08 + 0.03 * Math.cos(seed + i))
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(side * (0.85 - u * 0.36) + 0.14 * flutter + 0.12 * wind)
    ctx.globalAlpha *= 0.72 + 0.22 * Math.cos(i + wind * 0.5)
    drawBambooLeaf(ctx, leafLen, leafLen * 0.11)
    ctx.restore()
  }
}

/** 檐下花枝：婉转枝干与五瓣柔焦花簇。 */
function drawBlossomCluster(ctx: CanvasRenderingContext2D, radius: number, phase: number) {
  for (let p = 0; p < 5; p++) {
    const a = phase + (p * Math.PI * 2) / 5
    ctx.save()
    ctx.rotate(a)
    ctx.beginPath()
    ctx.ellipse(radius * 0.54, 0, radius * 0.52, radius * 0.33, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }
}

function drawBlossomBranch(ctx: CanvasRenderingContext2D, length: number, seed: number, time: number) {
  const wind = breeze(time, seed)
  const bow = (0.17 + 0.055 * wind) * length
  ctx.rotate(wind * 0.05)
  ctx.beginPath()
  ctx.moveTo(0, -3.5)
  ctx.quadraticCurveTo(length * 0.42, bow, length, bow * 0.12)
  ctx.quadraticCurveTo(length * 0.44, bow + 3.5, 0, 4.2)
  ctx.fill()
  for (let i = 0; i < 6; i++) {
    const u = 0.18 + i * 0.145
    const side = i % 2 ? 1 : -1
    const px = length * u
    const py = 2 * bow * u * (1 - u) + bow * 0.12 * u * u
    const twigLen = length * (0.34 - u * 0.14)
    const sway = breeze(time, seed + i * 0.92)
    ctx.save()
    ctx.translate(px, py)
    ctx.rotate(side * (0.82 - u * 0.32) + sway * 0.08 + Math.cos(seed + i) * 0.22)
    ctx.lineWidth = Math.max(1.8, 3.2 - u * 1.4)
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.quadraticCurveTo(twigLen * 0.5, side * twigLen * 0.14, twigLen, 0)
    ctx.stroke()
    for (let k = 0; k < 4; k++) {
      const ku = 0.32 + k * 0.22
      const bx = twigLen * ku
      const by = side * twigLen * 0.14 * 2 * ku * (1 - ku)
      const r = length * (0.044 + 0.015 * Math.cos(seed + i * 3 + k * 1.9)) * (1 - u * 0.25)
      ctx.save()
      ctx.translate(bx, by)
      ctx.globalAlpha *= 0.78 + 0.18 * Math.sin(time * 1.8 + i + k)
      drawBlossomCluster(ctx, r, seed + i * 1.3 + k * 0.9)
      ctx.restore()
    }
    ctx.restore()
  }
}

export function prepareWindowLight(ctx: CanvasRenderingContext2D, scene: WindowScene) {
  const { canvas } = ctx
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  // 柔焦投影无需按设备像素比绘制。
  const ratio = Math.min(0.5, 800 / width)
  canvas.width = Math.ceil(width * ratio)
  canvas.height = Math.ceil(height * ratio)
  ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
  const style = getComputedStyle(canvas)
  ctx.fillStyle = ctx.strokeStyle = style.color
  const scale = Math.min(width / 1120, height / 760, 1.45)
  // 用同一阵风驱动透光斑，渐变只在尺寸、时段或主题变化时创建。
  const light = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  light.addColorStop(0, style.getPropertyValue('--pj-glint'))
  light.addColorStop(1, 'transparent')
  const branch = (x: number, y: number, angle: number, length: number, seed: number, alpha: number, time: number, extra = 7) => {
    ctx.save()
    ctx.translate(width * x, height * y)
    ctx.scale(scale, scale)
    ctx.rotate(angle)
    ctx.globalAlpha = alpha
    if (scene === 'snow') pine(ctx, length, seed, time)
    else if (scene === 'bamboo') drawBambooCulm(ctx, length, seed, time, extra)
    else if (scene === 'water') drawWillowFrond(ctx, length, seed, time)
    else if (scene === 'blossom') drawBlossomBranch(ctx, length, seed, time)
    else drawBranch(ctx, length, seed, time)
    ctx.restore()
  }

  return (time: number) => {
    ctx.clearRect(0, 0, width, height)
    if (scene === 'snow') {
      branch(1.04, 0.08, 2.86, 390, 3, 0.91, time)
      branch(1.04, 0.19, 2.08, 240, 6, 0.63, time)
      branch(-0.07, 0.96, -0.66, 310, 9, 0.54, time)
      return
    }
    if (scene === 'bamboo') {
      // 右侧三竿高低错落的修竹 + 左下近景一竿，避开中心卡片区。
      branch(0.95, 1.04, -1.78, 660, 2, 0.84, time, 8.5)
      branch(1.03, 1.02, -1.96, 540, 5, 0.66, time, 6.8)
      branch(0.84, 1.06, -1.66, 420, 8, 0.42, time, 5.4)
      branch(0.03, 1.05, -1.32, 470, 11, 0.52, time, 6.4)
      for (let i = 0; i < 5; i++) {
        const wind = breeze(time, 2 + i * 0.85)
        ctx.save()
        ctx.translate(width - scale * (90 + i * 76 + wind * 18), scale * (110 + 92 * (i % 3) + wind * 14))
        ctx.rotate(-1.05)
        ctx.scale(scale * (124 + 20 * wind), scale * (28 + 8 * wind))
        ctx.globalAlpha = 0.44 + 0.18 * wind
        ctx.fillStyle = light
        ctx.fillRect(-1, -1, 2, 2)
        ctx.restore()
      }
      return
    }
    if (scene === 'water') {
      branch(1.02, -0.04, 2.28, 430, 1, 0.78, time)
      branch(0.92, -0.06, 2.02, 340, 4, 0.58, time)
      branch(1.05, 0.14, 2.48, 300, 7, 0.52, time)
      branch(-0.03, 0.92, -0.82, 320, 10, 0.5, time)
      return
    }
    if (scene === 'blossom') {
      branch(1.05, 0.05, 2.92, 440, 2, 0.84, time)
      branch(0.88, -0.05, 2.18, 250, 6, 0.58, time)
      branch(-0.04, 0.88, -0.86, 300, 10, 0.48, time)
      for (let i = 0; i < 5; i++) {
        const wind = breeze(time, 3 + i * 0.9)
        ctx.save()
        ctx.translate(width - scale * (70 + i * 68 + wind * 22), scale * (74 + 78 * (i % 3) + wind * 16))
        ctx.rotate(-0.85)
        ctx.scale(scale * (104 + 22 * wind), scale * (34 + 10 * wind))
        ctx.globalAlpha = 0.48 + 0.2 * wind
        ctx.fillStyle = light
        ctx.fillRect(-1, -1, 2, 2)
        ctx.restore()
      }
      return
    }
    if (scene === 'moon') {
      branch(1.04, 0.03, 2.51, 249, 2, 0.78, time)
      branch(1.05, 0.12, 1.94, 332, 4, 0.7, time)
      branch(-0.05, 0.65, -1.07, 362, 9, 0.56, time)
      return
    }
    if (scene === 'rain') {
      branch(-0.04, 0, 0.9, 280, 2, 0.66, time)
      branch(1.05, -0.02, 2.55, 360, 6, 0.67, time)
      return
    }
    branch(1.05, 0.04, 2.96, 430, 1, 0.83, time)
    branch(0.86, -0.05, 2.17, 195, 5, 0.58, time)
    branch(1.06, 0.16, 1.98, 260, 3, 0.62, time)
    branch(-0.04, 0.9, -0.98, 260, 7, 0.44, time)
    for (let i = 0; i < 7; i++) {
      const wind = breeze(time, 1 + i * 0.74)
      ctx.save()
      ctx.translate(width - scale * (60 + i * 64 + wind * 25), scale * (68 + 70 * (i % 3) + wind * 20))
      ctx.rotate(-0.9)
      ctx.scale(scale * (112 + 26 * wind), scale * (38 + 12 * wind))
      ctx.globalAlpha = 0.58 + 0.23 * wind
      ctx.fillStyle = light
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
  }
}
