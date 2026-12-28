// 远近景取样固定，调整窗口或切主题时不重排光点和雨雪。
function sample(i: number) {
  const n = Math.sin(78.233 * i + 19.7) * 43758.5453
  return n - Math.floor(n)
}

function fit({ canvas }: CanvasRenderingContext2D) {
  const w = canvas.clientWidth
  const h = canvas.clientHeight
  canvas.width = w
  canvas.height = h
  return { w, h, style: getComputedStyle(canvas) }
}

export function prepareSnow(ctx: CanvasRenderingContext2D, snowfall: number) {
  const { w, h, style } = fit(ctx)
  ctx.fillStyle = style.color
  const flakes = Array.from({ length: Math.min(430, Math.ceil(w * h / 3200)) }, (_, i) => ({
    x: sample(i) * (w + 160), y: sample(i + 801) * (h + 80),
    depth: sample(i + 1602), phase: sample(i + 2403) * Math.PI * 2,
    visibility: Math.min(1, Math.max(0, (0.74 + snowfall * 0.32 - sample(i + 3204)) * 8)),
  }))
  return (time: number) => {
    ctx.clearRect(0, 0, w, h)
    for (const { x, y, depth, phase, visibility } of flakes) {
      const speed = 17 + depth * 49
      const drift = Math.sin(time * 0.84 + phase) * (8 + depth * 16)
      const px = (x + time * speed * 0.22 + drift + 30) % (w + 160) - 80
      const py = (y + time * speed) % (h + 80) - 40
      ctx.globalAlpha = visibility * (0.42 + 0.55 * depth)
      ctx.beginPath()
      ctx.arc(px, py, 0.82 + depth ** 3 * 2.7, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

export function prepareRain(ctx: CanvasRenderingContext2D, lamps: number) {
  const { w, h, style } = fit(ctx)
  ctx.lineCap = 'round'
  ctx.strokeStyle = style.color
  const drops = Array.from({ length: Math.min(560, Math.ceil(w * h / 2480)) }, (_, i) => ({
    x: sample(i) * (w + 160), y: sample(i + 801) * (h + 80), speed: 270 + sample(i + 1602) * 440,
  }))
  // 窗外街灯的散焦光圈。雨幕使亮度轻微起伏。
  const lamp = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  const warm = style.getPropertyValue('--pj-lamp')
  lamp.addColorStop(0, style.getPropertyValue('--fm-caption-ink'))
  lamp.addColorStop(0.23, warm)
  lamp.addColorStop(1, 'transparent')
  return (time: number) => {
    ctx.clearRect(0, 0, w, h)
    for (let i = 0; i < 32; i++) {
      const brightness = Math.min(1, Math.max(0, (lamps - sample(i + 820) * 0.72) / 0.28))
      if (!brightness) continue
      const radius = 9 + 36 * sample(i + 67) ** 2
      const distance = w * 0.18 * sample(i + 392)
      const x = i % 3 ? w - distance : distance
      const y = h * (0.46 + sample(i + 73) * 0.4) + distance * 0.16
      ctx.save()
      ctx.translate(x + Math.sin(time * 0.44 + i) * 4, y)
      ctx.scale(radius, radius * (1 + 0.36 * sample(i)))
      ctx.globalAlpha = brightness * (0.2 + 0.21 * Math.sin(time * 0.74 + i) ** 2)
      ctx.fillStyle = lamp
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    ctx.globalAlpha = 0.39
    ctx.lineWidth = 1
    ctx.beginPath()
    for (const { x, y, speed } of drops) {
      const px = (x + time * speed * 0.18) % (w + 160) - 80
      const py = (y + time * speed) % (h + 80) - 40
      ctx.moveTo(px, py)
      ctx.lineTo(px + speed * 0.0045, py + speed * 0.025)
    }
    ctx.stroke()
  }
}

/** 庭前竹影：白昼光束里的微尘浮动 + 暮夜渐亮的廊檐暖灯晕。 */
export function prepareBambooGlow(ctx: CanvasRenderingContext2D, lamps: number) {
  const { w, h, style } = fit(ctx)
  const moteColor = style.color
  const warm = style.getPropertyValue('--pj-lamp')
  const lantern = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  lantern.addColorStop(0, style.getPropertyValue('--fm-caption-ink'))
  lantern.addColorStop(0.28, warm)
  lantern.addColorStop(1, 'transparent')
  const motes = Array.from({ length: Math.min(48, Math.ceil(w * h / 22000)) }, (_, i) => ({
    x: sample(i + 120) * w,
    y: sample(i + 520) * h,
    size: 1.1 + sample(i + 920) * 1.9,
    speed: 6 + sample(i + 1320) * 12,
    phase: sample(i + 1720) * Math.PI * 2,
  }))
  const lanterns = [
    { x: w * 0.91, y: h * 0.78, r: Math.min(w, h) * 0.22, threshold: 0.14, seed: 1.1 },
    { x: w * 0.08, y: h * 0.84, r: Math.min(w, h) * 0.17, threshold: 0.34, seed: 2.7 },
    { x: w * 0.96, y: h * 0.34, r: Math.min(w, h) * 0.14, threshold: 0.52, seed: 4.3 },
  ]
  return (time: number) => {
    ctx.clearRect(0, 0, w, h)
    // 暮夜暖灯随 lamps 渐次点亮。
    for (const item of lanterns) {
      const lit = Math.min(1, Math.max(0, (lamps - item.threshold) / 0.35))
      if (!lit) continue
      ctx.save()
      ctx.translate(item.x + Math.sin(time * 0.38 + item.seed) * 6, item.y + Math.cos(time * 0.3 + item.seed) * 4)
      ctx.scale(item.r, item.r * 0.86)
      ctx.globalAlpha = lit * (0.28 + 0.07 * Math.sin(time * 0.65 + item.seed))
      ctx.fillStyle = lantern
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    // 白昼浮尘在低亮度下极轻柔地漂移。
    const dayDust = Math.max(0.22, 1 - lamps * 0.72)
    ctx.fillStyle = moteColor
    for (const m of motes) {
      const px = (m.x + Math.sin(time * 0.32 + m.phase) * 26 + time * 4 + w) % w
      const py = (m.y - time * m.speed + h * 100) % h
      const breath = 0.35 + 0.65 * Math.sin(time * 0.7 + m.phase) ** 2
      ctx.globalAlpha = dayDust * 0.34 * breath
      ctx.beginPath()
      ctx.arc(px, py, m.size, 0, Math.PI * 2)
      ctx.fill()
    }
  }
}

/** 湖畔水光：湖面反射投射在墙面与窗畔的流动水波光斑，随日照方向与昼夜强弱迁移。 */
export function prepareWaterCaustics(ctx: CanvasRenderingContext2D, direction: number, night: number, twilight: number) {
  const { w, h, style } = fit(ctx)
  const caustic = style.getPropertyValue('--pj-caustic') || style.color
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  glow.addColorStop(0, caustic)
  glow.addColorStop(0.45, style.getPropertyValue('--pj-caustic-soft') || 'transparent')
  glow.addColorStop(1, 'transparent')
  const count = Math.min(24, Math.max(12, Math.ceil(w / 62)))
  const patches = Array.from({ length: count }, (_, i) => ({
    u: sample(i + 30),
    v: sample(i + 310),
    rx: 56 + sample(i + 610) * 116,
    ry: 14 + sample(i + 910) * 26,
    phase: sample(i + 1210) * Math.PI * 2,
    speed: 0.45 + sample(i + 1510) * 0.55,
    tilt: -0.22 + (sample(i + 1810) - 0.5) * 0.24,
  }))
  // 白昼最明亮，黄昏拉长偏暖，夜间转为更克制的银蓝月波。
  const intensity = 0.56 - night * 0.28 + twilight * 0.14
  const shiftX = direction * w * 0.09
  return (time: number) => {
    ctx.clearRect(0, 0, w, h)
    for (const p of patches) {
      const wave = Math.sin(time * p.speed + p.phase)
      const ripple = Math.cos(time * p.speed * 1.45 + p.phase * 1.3)
      // 光斑沿左右窗边与上方水天交界游移，自然避开正中阅读卡。
      const side = p.u < 0.5 ? p.u * 0.44 : 0.78 + (p.u - 0.5) * 0.44
      const x = w * side + shiftX + wave * 28
      const y = h * (0.08 + p.v * 0.84) + ripple * 14
      const rx = p.rx * (1 + 0.22 * wave)
      const ry = p.ry * (1 + 0.28 * ripple)
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(p.tilt + direction * 0.12 + 0.06 * wave)
      ctx.scale(rx, ry)
      ctx.globalAlpha = intensity * (0.45 + 0.55 * (0.5 + 0.5 * wave))
      ctx.fillStyle = glow
      ctx.fillRect(-1, -1, 2, 2)
      ctx.restore()
    }
    // 叠加几道极轻的水纹折射细亮弧，让「水光流动」一眼可辨却不杂乱。
    ctx.strokeStyle = caustic
    ctx.lineCap = 'round'
    ctx.lineWidth = 1.6
    for (let i = 0; i < 10; i++) {
      const p = patches[i]
      const wave = Math.sin(time * p.speed * 1.1 + p.phase)
      const side = i % 2 === 0 ? 0.03 + sample(i + 2100) * 0.17 : 0.8 + sample(i + 2400) * 0.17
      const x = w * side + shiftX * 0.6 + wave * 22
      const y = h * (0.14 + sample(i + 2700) * 0.74) + Math.cos(time * p.speed + p.phase) * 10
      const span = 42 + sample(i + 3000) * 64
      ctx.globalAlpha = intensity * (0.24 + 0.22 * Math.sin(time * 0.9 + p.phase) ** 2)
      ctx.beginPath()
      ctx.moveTo(x - span * 0.5, y)
      ctx.quadraticCurveTo(x, y - 8 - wave * 6, x + span * 0.5, y + 3)
      ctx.stroke()
    }
  }
}

/** 檐下樱雪：慢速翻飞、带 3D 扁率翻转与柔风飘移的零星花瓣。 */
export function prepareBlossomPetals(ctx: CanvasRenderingContext2D, duskWeight: number) {
  const { w, h, style } = fit(ctx)
  const petalColor = style.getPropertyValue('--pj-petal') || style.color
  const count = Math.min(54, Math.max(22, Math.ceil(w * h / 22000)))
  const petals = Array.from({ length: count }, (_, i) => ({
    x: sample(i + 40) * (w + 180),
    y: sample(i + 440) * (h + 120),
    depth: sample(i + 840),
    phase: sample(i + 1240) * Math.PI * 2,
    tumble: 0.9 + sample(i + 1640) * 1.4,
    spin: (sample(i + 2040) - 0.5) * 1.1,
    visibility: Math.min(1, Math.max(0, (0.76 + duskWeight * 0.24 - sample(i + 2440)) * 6)),
  }))
  return (time: number) => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = petalColor
    for (const p of petals) {
      if (!p.visibility) continue
      const speedY = 18 + p.depth * 32
      const speedX = 11 + p.depth * 18
      const gust = Math.sin(time * 0.62 + p.phase) * (20 + p.depth * 22)
      const px = (p.x - time * speedX + gust + w * 100) % (w + 180) - 90
      const py = (p.y + time * speedY) % (h + 120) - 60
      const r = 3.2 + p.depth * 4.4
      const flip = 0.28 + 0.72 * Math.abs(Math.cos(time * p.tumble + p.phase))
      ctx.save()
      ctx.translate(px, py)
      ctx.rotate(p.phase + time * p.spin + Math.sin(time * 0.8 + p.phase) * 0.45)
      ctx.scale(1, flip)
      ctx.globalAlpha = p.visibility * (0.42 + 0.48 * p.depth)
      // 柔和花瓣轮廓：一端略圆、一端微尖。
      ctx.beginPath()
      ctx.moveTo(-r, 0)
      ctx.bezierCurveTo(-r * 0.5, -r * 0.72, r * 0.55, -r * 0.62, r, 0)
      ctx.bezierCurveTo(r * 0.55, r * 0.62, -r * 0.5, r * 0.72, -r, 0)
      ctx.fill()
      ctx.restore()
    }
  }
}
