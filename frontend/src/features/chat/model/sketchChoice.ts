/**
 * 方向样帧的选择消息（契约 skills.md §5）。
 *
 * 用户点「用这个方向」时发回一条普通用户消息，以 `[sketch — <id>]` 开头 ——
 * 与提问卡答案（`[form answers — id]`）同一条路：后端 DirectionContext 认这个前缀判断「已给方向」，
 * 前端认它判断样帧卡「已选」，刷新后从历史消息里照样推得出来。
 */
export const SKETCH_PREFIX = '[sketch — '

/** 点选某个样帧要发的消息。 */
export function sketchChoiceMessage(id: string, label: string): string {
  return `${SKETCH_PREFIX}${id}] 用「${label}」这个方向`
}

/** 这条用户消息选的是哪张样帧；不是样帧选择返回 null。 */
export function chosenSketchId(text: string | undefined | null): string | null {
  if (!text) return null
  const t = text.trim()
  if (!t.startsWith(SKETCH_PREFIX)) return null
  const end = t.indexOf(']')
  return end > SKETCH_PREFIX.length ? t.slice(SKETCH_PREFIX.length, end).trim() : null
}

/**
 * 样帧选择消息在用户气泡里显示的文字：去掉 `[sketch — id]` 机器头，只留「用「…」这个方向」。
 * 只改显示，发给后端的原文不变；不是样帧选择、或去掉机器头后没有文字时返回 null（照原文显示）。
 */
export function sketchChoiceDisplay(text: string | undefined | null): string | null {
  if (chosenSketchId(text) === null) return null
  const t = (text ?? '').trim()
  const rest = t.slice(t.indexOf(']') + 1).trim()
  return rest || null
}
