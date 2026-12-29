const smooth = (t: number) => t * t * (3 - 2 * t)

/** 只在飞行和揭幕期间测量。活动中的岛会展开，落点是胶囊内的真实头像。 */
export function flyToIsland(layer: HTMLElement, finish: () => void) {
  const bot = layer.querySelector<HTMLElement>('.fm-launch-bot')!
  const wake = layer.querySelector<HTMLElement>('.fm-launch-wake')!
  const target = document.querySelector<HTMLElement>('.fm-titlebar .fm-island-core .fm-island-trigger')
  const start = performance.now()
  let frame: number
  const draw = (now: number) => {
    const rect = target?.getBoundingClientRect()
    if (!rect?.width || !rect.height) return finish()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    const dx = x - innerWidth / 2
    const dy = y - innerHeight / 2
    const elapsed = Math.max(0, now - start)
    const t = smooth(Math.min(1, elapsed / 860))
    const startSize = Math.min(innerHeight * 0.18, 148)
    const baseWidth = bot.offsetWidth || startSize
    const scale = (startSize * (1 - t) + rect.width * t) / baseWidth
    bot.style.transform = `translate(-50%, -50%) translate(${dx * t}px, ${dy * t}px) scale(${scale})`

    wake.style.transform = `translate(${dx * t}px, ${dy * t}px) scale(${1 - t * .8}, ${t})`
    wake.style.opacity = String(Math.sin(t * Math.PI) * .45)

    if (elapsed >= 860) {
      // 先在头像下方开一个等大的孔，再把同心的圆口扩到最远一角。
      const reveal = Math.min(1, (elapsed - 860) / 640)
      const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
      const iris = rect.width / 2 + radius * smooth(reveal)
      layer.style.setProperty('--aperture', `${iris}px at ${x}px ${y}px`)
      layer.dataset.docked = ''
      bot.style.opacity = String(Math.max(0, 1 - reveal * 5))
      if (reveal === 1) return finish()
    }
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return () => cancelAnimationFrame(frame)
}
