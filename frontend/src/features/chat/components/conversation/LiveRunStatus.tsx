import { useEffect, useState } from 'react'
import { RunningDivider, ThinkingIndicator } from '@/features/chat/components'
import { shortArgs } from '@/features/chat/components/toolDisplay'
import { describeCall } from '@/features/chat/components/toolDisplay'

export interface AgentPhase { phase: string; label?: string; callId?: string; arguments?: string; isError?: boolean }

/**
 * 一轮回复运行期间常驻在对话最底部的状态行：此刻在做什么，加上已用时长。
 *
 * <p>照 dsh 的 RunningStatus：只要这一轮还在跑，它就是最后一行，跟着内容往下走；
 * 正文开始输出后也不消失（以前只在「还没有正文」时显示，正文一出来就不知道它还在不在干活）。
 * 阶段取后端透传的真实状态，不按时长猜。整轮结束才撤掉。</p>
 *
 * @param startedAt 这一轮开始的时间（毫秒）；没有就不显示计时
 * @param hasText   这一轮是否已经开始输出正文
 */
export function LiveRunStatus({ phase, startedAt, hasText, afterUser, label: override }: {
  phase: AgentPhase | null
  startedAt: number | null
  hasText: boolean
  afterUser: boolean
  /** 调用方知道更具体的阶段时（例如工作台的「正在渲染视频画面」）直接给文案 */
  label?: string
}) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!startedAt) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])

  const detail = phase?.arguments ? shortArgs(phase.arguments) : ''
  const diagLabel = phase?.phase === 'diagnostic' && phase.label
    ? (phase.label.length > 64 ? `${phase.label.slice(0, 64)}…` : phase.label)
    : null
  const toolLine = phase?.phase === 'tool' && phase.label
    ? describeCall({ name: phase.label, arguments: phase.arguments }, true)
    : null
  const label = override ?? (phase?.phase === 'tool'
    ? phase.isError
      ? `工具失败：${phase.label ?? '工具调用'}`
      : toolLine ? `${toolLine.verb}${toolLine.object ? ` ${toolLine.object.length > 44 ? `${toolLine.object.slice(0, 44)}…` : toolLine.object}` : ''}` : `正在调用 ${phase.label ?? '工具'}${detail ? ` · ${detail}` : ''}`
    : phase?.phase === 'diagnostic'
      ? diagLabel ?? '模型连接波动，正在自动重试'
      : phase?.phase === 'thinking'
        ? '正在思考'
        : hasText ? '正在生成回复' : '正在处理')

  const elapsed = startedAt ? Math.max(0, now - startedAt) / 1000 : undefined
  return (
    <div className="cv3-live-status">
      {/* dsh 只在「上一块不是用户消息」时画这条 0.5px 分隔线：紧跟用户发言时气泡本身就够分隔 */}
      {afterUser ? null : <RunningDivider />}
      {/* 状态与当前阶段一一对应（thinking / tool / 回复），不是随便挑一个好看的动画 */}
      {/* 计时不传进 ThinkingIndicator：它的 role="status" 是 live region，里面放 1 Hz 跳动的数字，
          读屏会每秒把「正在思考 0:07」整行重念一遍。计时器渲染在 live region 之外并 aria-hidden，
          外层 span 与 .ti 同为 flex 行、同间距，视觉与原先一致 */}
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <ThinkingIndicator
          phase={phase?.phase === 'thinking' ? 'solving' : phase?.phase === 'tool' ? 'searching' : 'working'}
          label={label}
        />
        {elapsed !== undefined ? (
          <span className="ti-elapsed" aria-hidden="true" data-testid="live-run-elapsed">{formatElapsedSeconds(elapsed)}</span>
        ) : null}
      </span>
    </div>
  )
}

/** 与 ThinkingIndicator 内部同一格式：秒 → "0:07" / "1:23"，超过 99 分钟封顶 */
function formatElapsedSeconds(sec: number): string {
  const total = Math.min(Math.max(0, Math.floor(sec)), 99 * 60 + 59)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
