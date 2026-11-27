/**
 * 测量文字宽度（canvas 2D），替代 @remotion/layout-utils 的 measureText，免一个运行时依赖。
 * 渲染、截帧自检与实时预览都跑在 Chromium 里，canvas 可用；没有 document 时按字数估算（中文 1em、其他 0.55em）。
 *
 * 注意：字体没加载完就测，量到的是回退字体的宽度。组件里先 useKitFontsReady() 再测。
 */
const cache = new Map<string, number>()
let ctx: CanvasRenderingContext2D | null | undefined

function context(): CanvasRenderingContext2D | null {
  if (ctx !== undefined) return ctx
  ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  return ctx
}

export type MeasureInput = {text: string; fontFamily: string; fontSize: number; fontWeight?: number | string; letterSpacingEm?: number}

/** 文字宽度（px），含 letterSpacing。结果按参数缓存。 */
export function measureTextWidth({text, fontFamily, fontSize, fontWeight = 400, letterSpacingEm = 0}: MeasureInput): number {
  const key = `${fontWeight}|${fontSize}|${fontFamily}|${letterSpacingEm}|${text}`
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  const chars = Array.from(text)
  const c = context()
  let w: number
  if (c) {
    c.font = `${fontWeight} ${fontSize}px ${fontFamily}`
    w = c.measureText(text).width
  } else {
    w = chars.reduce((s, ch) => s + (/[　-鿿＀-￯]/.test(ch) ? 1 : 0.55) * fontSize, 0)
  }
  w += chars.length * letterSpacingEm * fontSize
  cache.set(key, w)
  return w
}

/** 字体就绪后清缓存（fonts.ts 调用），避免回退字体的测量结果残留。 */
export function clearMeasureCache(): void {
  cache.clear()
}
