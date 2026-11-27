/**
 * 版面几何纯函数（不依赖 remotion，可直接 node 测试）：比例参数规整、cover 裁切的焦点定位。
 */
/**
 * 尺寸 / 位置参数统一换成「占画面比例」：组件里所有比例参数都过这一道，Agent 写成什么都不会算出 NaN。
 * - 数字 0–1.5：就是比例（1.2 = 比画面大 20%）
 * - 数字 > 1.5：当像素，按 total（画面宽或高）换算
 * - 字符串 '140%'：按百分比；'320px' / '320'：按像素
 * - 其他（undefined、NaN、'auto'）：用 fallback
 *
 * @example toRatio('140%', height, 0.5) // 1.4
 */
export function toRatio(value: unknown, total: number, fallback: number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback
    return Math.abs(value) > 1.5 && total > 0 ? value / total : value
  }
  if (typeof value === 'string') {
    const t = value.trim()
    const n = parseFloat(t)
    if (!Number.isFinite(n)) return fallback
    if (t.endsWith('%')) return n / 100
    return toRatio(n, total, fallback)
  }
  return fallback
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
