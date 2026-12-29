import { useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { statusOf, fmtDay } from '@/shared/lib/status'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useAgents } from '../agents/context'
import type { Receipt } from '../agents/registry'

const outcome = { success: '已完成', failed: '未完成', rejected: '未执行', undone: '已撤销' } as const
function ReceiptLine({ item }: { item: Receipt }) {
  const { registry, active } = useAgents()
  const status = statusOf(item.outcome === 'success' ? 'done' : item.outcome === 'failed' ? 'failed' : 'idle')
  const stamp = new Date(item.at)
  const time = stamp.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = fmtDay(stamp.toISOString())
  const summary = [item.target, item.basis, item.message || outcome[item.outcome]].filter(Boolean).join(' · ')
  return <div className="agent-receipt">
    <i className="fm-dot" data-s={status.s} />
    <span>{item.actor}</span>
    <HintTooltip label={item.title} meta={summary} side="bottom">
      <div className="agent-receipt-text" tabIndex={0}>
        <strong>{item.title}</strong>
        <small>{item.outcome === 'success' && item.message === '已打开' ? item.basis + ' · 已打开' : summary}</small>
      </div>
    </HintTooltip>
    <time dateTime={stamp.toISOString()}>{day !== '今天' && day + ' '}{time}</time>
    {registry.canUndo(item.id) && <Button size="xs" variant="ghost" disabled={!!active} onClick={() => {
      try { registry.undo(item.id); toast('已撤销' + item.title) }
      catch (cause) { toast(cause instanceof Error ? cause.message : '请核对当前状态。') }
    }}><UiIcon icon={SemIcons.undo} size="xs" />撤销</Button>}
  </div>
}

export function Journal() {
  const { history } = useAgents()
  const [all, expand] = useState(false)
  return <section className="agent-journal" aria-label="协作记录">
    <div className="agent-section"><h2>协作记录</h2>
      {history.length > 4 && <Button variant="ghost" size="xs" onClick={() => expand(!all)} aria-expanded={all}>
        {all ? '收起' : '全部记录'}<UiIcon icon={all ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
      </Button>}
    </div>
    {history.length ? history.slice(0, all ? undefined : 4).map(item => <ReceiptLine key={item.id} item={item} />)
      : <p className="agent-empty"><UiIcon icon={SemIcons.history} size="sm" />第一次协作后，你可以在这里回看结果和撤销操作。</p>}
  </section>
}
