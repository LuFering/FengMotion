import type { FilmCreateResult } from '@/api/workflowContext'
import { publishSignal } from '@/shared/lib/islandSignals'
import { speechSummary } from '../model/speechSummary'

/** 只摘取允许展示的状态与次数。诊断详情可能带有上游原始错误、地址或用户输入。 */
export function runtimeStage(kind?: string | null, detail?: string | null): string | null {
  if (kind === 'compacted') return '上下文已整理'
  if (kind === 'compaction') return /已.*压缩|压缩完成/.test(detail ?? '') ? '上下文已整理' : '正在整理上下文'
  if (kind !== 'retry') return null
  const attempt = /(?:第|重试|重连|retry(?:ing)?|reconnect(?:ing)?|attempt)\s*(\d{1,3})\s*\/\s*(\d{1,3})\b/i.exec(detail ?? '')
  const count = attempt && +attempt[1] > 0 && +attempt[1] <= +attempt[2] ? ` ${attempt[1]}/${attempt[2]}` : ''
  const code = /\b(413|429|502|503|504)\b/.exec(detail ?? '')
  return (code ? `上游 ${code[1]} · ` : '') + '正在重试' + count
}

export function publishDiagnostic(projectId: string | null | undefined, id: string, kind?: string | null, detail?: string | null, fromMonitor = false) {
  const stage = runtimeStage(kind, detail)
  if (stage) publishSignal({ id: 'health:' + id, projectId, source: 'health', status: 'done', stage, monitorRetry: fromMonitor && kind === 'retry' })
}

const received = new Set<string>()

/** 同一终态可由提交方和列表刷新同时收到。只报离线转写，不带素材名、路径或字幕内容。 */
export function publishSpeechReceipt(projectId: string, requestId: string, resources: FilmCreateResult['resources']) {
  const id = `speech:${projectId}:${requestId}`
  if (received.has(id) || !Array.isArray(resources)) return
  const summary = speechSummary(resources.filter(item => item?.speech?.source === 'asr'))
  if (!summary) return
  if (received.size >= 128) received.delete(received.values().next().value!)
  received.add(id)
  publishSignal({ id, projectId, source: 'media', status: summary.warning ? 'failed' : 'done', stage: summary.title })
}
