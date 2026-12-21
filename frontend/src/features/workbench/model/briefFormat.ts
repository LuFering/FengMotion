/** 只把用户选定的画幅写成可编辑文字，不修改工程参数。 */
export const briefFormats = [
  { label: '横屏', ratio: '16:9', width: 16, height: 9 },
  { label: '竖屏', ratio: '9:16', width: 9, height: 16 },
  { label: '方形', ratio: '1:1', width: 1, height: 1 },
] as const

export type BriefFormat = typeof briefFormats[number]

function formatLine(format: BriefFormat) {
  return `画幅：${format.label} ${format.ratio}`
}

export function formatInDraft(draft: string) {
  const first = draft.split('\n', 1)[0]
  return briefFormats.find(format => formatLine(format) === first)
}

export function addBriefFormat(draft: string, format: BriefFormat) {
  const line = formatLine(format)
  if (formatInDraft(draft)) return line + draft.slice(draft.split('\n', 1)[0].length)
  return draft.trim() ? `${line}\n${draft}` : `${line}\n`
}

export function canStartBrief(draft: string) {
  const text = draft.trimEnd()
  return !text || briefFormats.some(format => formatLine(format) === text)
}
