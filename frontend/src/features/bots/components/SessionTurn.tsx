import { useState, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { VIEW_META } from '@/shared/navigation/views'
import { THEME, type Page, type Theme } from '../agents/catalog'
import { useAgents } from '../agents/context'
import { labels, type Turn } from '../agents/sessionEffects'
import type { Bot } from '../model/types'
import { Activity, Answer, Question } from './Dialogue'
import { EnvironmentDelivery } from './EnvironmentDelivery'
import '../styles/conversation-task.css'
import '../styles/agent-notice.css'

const failures: Record<string, string> = {
  user_denied: '未获允许', environment_denied: '来源不可用或已撤权', effect_not_confirmed: '应用未确认',
  tool_failed: '执行失败', invalid_arguments: '参数无效', grant_revoked: '绿灯已撤回',
}
const verbs: Record<string, string> = { click: '点击', hover: '悬停', wait: '等待', theme: '切换主题', capture: '拍摄' }
function approvalDetail(detail: string) {
  try {
    const { project, target, arguments: args } = JSON.parse(detail)
    const steps = args.steps?.map((step: { action: string; label?: string; selector?: string; theme?: Theme; ms?: number }) =>
      verbs[step.action] + ' ' + (step.label ?? step.selector ?? (step.theme ? THEME[step.theme] : step.ms + ' 毫秒'))).join(' → ')
    const subject = args.text || args.name || steps || THEME[args.theme as Theme] || VIEW_META[args.view as Page]?.title ||
      (args.updates ? '检查更新入口' : '')
    return { project, target, subject }
  } catch { return {} }
}

export function SessionTurn({ turn, member, avatar }: { turn: Turn; member?: Bot; avatar?: ReactNode }) {
  const { sessions } = useAgents()
  const [open, expand] = useState(false)
  const [evidence, show] = useState<number>()
  const [voting, setVoting] = useState(false)
  const { approval } = turn
  const detail = approval && approvalDetail(approval.detail)
  const reversible = approval && ['app_set_theme', 'app_navigate'].includes(approval.toolName)
  return <article className="agent-turn" data-task={turn.requestId}>
    <Question text={turn.text} />
    <Answer member={member} time={new Date(turn.createdAt).toISOString()} avatar={avatar}>
      {!!turn.steps.length && <div className="bt-dialogue-process">
        <Button variant="ghost" size="xs" aria-expanded={open} onClick={() => expand(!open)}>
          <UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />工具过程 · {turn.steps.length} 项
        </Button>
        <ol hidden={!open}>{turn.steps.map(({ tool, result }, i) => <li key={i}>
          <Button variant="ghost" size="xs" disabled={!result} aria-expanded={evidence === i}
            onClick={() => show(evidence === i ? undefined : i)}>{labels[tool] ?? tool} · {result?.error
              ? failures[result.error] ?? '未执行' : result ? '已返回' : '正在处理'}</Button>
          {evidence === i && result && <pre className="bot-tool-fact">{JSON.stringify(result, null, 2)}</pre>}
        </li>)}</ol>
      </div>}
      {approval && approval.kind !== 'client_effect' && <div className="agent-chat-approval"><section className="agent-approval" data-question-form={approval.approvalId} aria-label="操作审批" tabIndex={-1}>
        <header><UiIcon icon={SemIcons.shield} size="sm" />{approval.toolName.startsWith('env_') ? '析境' : member?.name ?? '全局 Bot'}<span>{approval.kind === 'L1' ? reversible ? '应用操作 · 可撤销' : '应用操作' : '项目变更 · 无法一键撤销'}</span></header>
        <div><strong>{labels[approval.toolName] ?? approval.toolName}</strong>
          {(detail?.target || detail?.subject) && <p>{detail.target || detail.subject}</p>}
          {detail?.project && <small>{detail.project}</small>}
          {detail?.subject && detail.target && <small>{detail.subject}</small>}
          <p className="agent-impact">{approval.toolName === 'env_refresh' ? '开绿灯后，工作台发现本项目的环境有变化时可自动同步。' :
            '绿灯只适用于' + (turn.projectId ? '本项目' : '全应用对话') + '中的这项操作，可在 Bot 页收回。'}</p>
        </div>
        <footer>{([['deny', '拒绝'], ['allow_session', '此类开绿灯'], ['allow_once', '本次允许']] as const).map(([vote, label]) =>
          <Button key={vote} variant={vote === 'allow_once' ? 'default' : 'outline'} size="sm" disabled={voting} onClick={() => {
            setVoting(true)
            void sessions.vote(turn, vote).finally(() => setVoting(false))
          }}>{label}</Button>)}</footer>
      </section></div>}
      {turn.state === 'running' && (!approval || approval.kind === 'client_effect') && <div>
        <Activity>{approval ? '正在应用操作' : turn.thinking ? '正在思考' : '正在处理'}</Activity>
        <Button size="xs" variant="ghost" onClick={() => void sessions.stop(turn)}>停止</Button>
      </div>}
      {turn.reply && <div className="bot-session-reply">{turn.reply}</div>}
      {turn.error && <p role="status">{turn.error}</p>}
      {turn.projectId && turn.steps.filter(s => s.tool === 'env_refresh' || s.tool === 'env_attach' || s.tool === 'env_capture').map(({ result }, i) =>
        result && <EnvironmentDelivery key={i} task={result} projectId={turn.projectId!} global={turn.actor === 'global'} />)}
      {turn.state !== 'running' && sessions.canUndo(turn.requestId) && <Button size="xs" variant="ghost" onClick={() => sessions.undo(turn.requestId)}>撤销界面操作</Button>}
    </Answer>
  </article>
}
