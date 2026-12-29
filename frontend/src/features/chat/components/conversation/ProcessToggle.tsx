import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import type { ProcessSummary } from '@/features/chat/model/processSummary'

/** 时长白话：「42 秒」「6 分 12 秒」「1 小时 3 分」。 */
function formatTurnDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000))
  if (total < 60) return `${total} 秒`
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h} 小时 ${m} 分`
  return s > 0 ? `${m} 分 ${s} 秒` : `${m} 分`
}

/**
 * 一轮结束后，整个执行过程收成的这一行（对照 T3 Code「Worked for 3m 12s」）：
 * 「▸ 用时 6 分 12 秒 · 22 个动作 · music-mv」，点开回看思考、工具调用与制作叙述。
 *
 * <p>用时只用后端记下的真实时长（回复结论里的 elapsedMs）；拿不到就不写，只给动作数——不拿消息时间去减出一个假数字。</p>
 *
 * @param state 这一轮的结果：失败写「未完成」、停止写「已停止」，正常完成不加状态词
 */
export function ProcessToggle({ summary, open, onToggle, state = 'done', elapsedMs, skillName, activeAction }: {
  summary: ProcessSummary
  open: boolean
  onToggle: () => void
  state?: 'running' | 'done' | 'failed' | 'stopped' | 'waiting' | 'asked'
  elapsedMs?: number | null
  skillName?: string | null
  activeAction?: string
}) {
  const actions = summary.tools + summary.thoughts
  const lead = state === 'running' ? '执行中' : state === 'waiting' ? '等待补充' : state === 'asked' ? '已提问'
    : state === 'failed' ? '未完成' : state === 'stopped' ? '已停止'
      : elapsedMs ? '用时 ' + formatTurnDuration(elapsedMs) : '已完成'
  return (
    <Button variant="ghost" size="sm" type="button" className="cv3-process-toggle" aria-expanded={open} onClick={onToggle}>
      <UiIcon icon={SemIcons.expand} size="sm" className={`cv3-process-caret${open ? ' is-open' : ''}`} aria-hidden />
      <span className="cv3-process-title" data-state={state}>{lead}</span>
      {state !== 'done' && elapsedMs ? <span className="cv3-process-meta">{formatTurnDuration(elapsedMs)}</span> : null}
      {actions > 0 ? <span className="cv3-process-meta">{actions} 个动作</span> : null}
      {!open && state === 'running' && activeAction && !summary.botTask && (
        <span key={activeAction} className="cv3-process-meta cv3-process-active">{activeAction}</span>
      )}
      {summary.failed > 0 && (state === 'failed'
        ? <span className="cv3-process-failed">{summary.failed} 个失败</span>
        : <span className="cv3-process-meta">{state === 'done' ? `含 ${summary.failed} 次重试` : `${summary.failed} 个动作未完成`}</span>)}
      {summary.botTask && <span className="cv3-process-meta">{summary.botTask}</span>}
      {skillName ? <span className="cv3-process-skill" title={`本轮按「${skillName}」技能制作`}>{skillName}</span> : null}
    </Button>
  )
}
