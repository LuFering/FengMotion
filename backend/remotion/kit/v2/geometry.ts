/**
 * 版面几何纯函数（不依赖 remotion，可直接 node 测试）：比例参数规整、cover 裁切的焦点定位。
 */
/**
 * 尺寸 / 位置参数统一换成「占画面比例」。kit 的尺寸参数**只收数字**（硬约定 2），组件里所有比例参数都过这一道：
 * - 不传（undefined / null）：用 fallback
 * - 数字 0–1.5：就是比例（1.2 = 比画面大 20%）
 * - 数字 > 1.5：当像素，按 total（画面宽或高）换算
 * - 字符串（'44%'、'320px'、'auto'）、NaN、Infinity：直接抛中文错误，说清是哪个参数、收到什么、该怎么写。
 *   不悄悄换算、也不悄悄用默认值——上一轮把 height 写成 '140%' 参与运算算出 NaN、画面错位却没人发现。
 *
 * @param name 参数名（写进错误提示，如 'ProductHero.maxHeight'）
 * @example toRatio(0.44, height, 0.5) // 0.44
 * @example toRatio(640, width, 0.5)   // 640 / width
 */
export function toRatio(value: unknown, total: number, fallback: number, name = '尺寸参数'): number {
  if (value === undefined || value === null) return fallback
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`kit 参数 ${name} 收到 ${value}（不是有效数字），通常是上游算式出错，比如拿字符串 '140%' 参与了加减乘除。请传比例（0–1.5，如 0.44）或像素数字（如 640）。`)
    }
    return Math.abs(value) > 1.5 && total > 0 ? value / total : value
  }
  throw new Error(`kit 参数 ${name} 只收数字，收到 ${JSON.stringify(value)}。${ratioHint(value)}`)
}

/** 给非数字尺寸写一句「应该怎么改」。 */
function ratioHint(value: unknown): string {
  if (typeof value !== 'string') return '请传比例（0–1.5，如 0.44）或像素数字（如 640）。'
  const t = value.trim()
  const n = parseFloat(t)
  if (!Number.isFinite(n)) return '请传比例（0–1.5，如 0.44）或像素数字（如 640）；要自动大小就不传这个参数。'
  if (t.endsWith('%')) return `百分比请写成比例：${JSON.stringify(value)} → ${+(n / 100).toFixed(4)}。`
  return `像素请直接写数字：${JSON.stringify(value)} → ${n}。`
}

/**
 * cover 铺满时让焦点尽量落在画面中心的 object-position（百分比，0–100）。纯函数，node 可测。
 * object-position p% 表示「图片的 p% 处对齐容器的 p% 处」，偏移 = p × (容器 − 图片)；令焦点落在中心解出 p，再夹到 0–100（不露边）。
 */
export function coverPosition(canvasW: number, canvasH: number, srcW: number, srcH: number, focusX: number, focusY: number): {x: number; y: number} {
  const scale = Math.max(canvasW / srcW, canvasH / srcH)
  const axis = (canvas: number, img: number, f: number) => {
    const overflow = img - canvas
    if (overflow <= 0.5) return 50
    return Math.min(100, Math.max(0, ((f * img - canvas / 2) / overflow) * 100))
  }
  return {x: axis(canvasW, srcW * scale, focusX), y: axis(canvasH, srcH * scale, focusY)}
}
