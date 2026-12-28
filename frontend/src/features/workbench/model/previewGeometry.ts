/** 媒体时间戳写法已收进 shared/lib/time（对话输入框也要用）；这里保留同名转出，冻结签名不变。 */
export { formatMediaTime } from '@/shared/lib/time'

/** The actual picture rectangle inside an object-fit:contain element, excluding letterboxing. */
export function containedMediaRect(box: { left: number; top: number; width: number; height: number }, naturalWidth: number, naturalHeight: number) {
  if (box.width <= 0 || box.height <= 0 || naturalWidth <= 0 || naturalHeight <= 0) return null
  const scale = Math.min(box.width / naturalWidth, box.height / naturalHeight)
  const width = naturalWidth * scale
  const height = naturalHeight * scale
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}
