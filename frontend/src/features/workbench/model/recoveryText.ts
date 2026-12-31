import type { ChatMessage } from '@/features/chat/hooks/useChat'

/** 从持久化的用户消息重建可编辑草稿。排除只读问答、工具输出和图片。 */
export function recoveryText(messages: ChatMessage[], hash?: string | null, duration?: number,
  brief?: { original: string; corrections: string[]; keepNotes: string }) {
  const requests = messages.filter(m => m.role === 'user' && m.mode !== 'ask' && m.text.trim())
  if (!requests.length) return ''
  const original = brief?.original.trim() || requests[0].text.trim()
  const recent = requests.map(m => m.text.trim()).filter(t => t !== original).slice(-3)
  const notes = brief?.corrections.filter(t => t !== original && !recent.includes(t)).slice(-3) ?? []
  return ['请接着当前项目的工作稿继续制作。', '最初要求', original,
    ...(notes.length ? ['项目修正记录', ...notes] : []),
    ...(brief?.keepNotes.trim() ? ['保留说明', brief.keepNotes.trim()] : []),
    ...(recent.length ? ['本次会话的最近要求', ...recent] : []),
    ...(hash ? ['当前稿指纹 ' + hash] : []),
    ...(duration && Number.isFinite(duration) && duration > 0 ? ['可回看成片时长 ' + duration.toFixed(2) + ' 秒'] : []),
  ].join('\n')
}
