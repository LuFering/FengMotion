import { useState } from 'react'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { useAgents } from '../agents/context'
import type { Receipt } from '../agents/registry'
import { fmtStamp, outcome, receiptState } from './botFormat'

export function UndoReceipt({ item }: { item: Receipt }) {
  const { registry, active } = useAgents()
  return registry.canUndo(item.id) && <Button size="xs" variant="ghost" disabled={!!active} onClick={() => {
    try { registry.undo(item.id); toast('已撤销' + item.title) }
    catch (cause) { toast(cause instanceof Error ? cause.message : '请核对当前状态。') }
  }}><UiIcon icon={SemIcons.undo} size="xs" />撤销</Button>
}

export function Journal() {
  const { history } = useAgents()
  const [query, search] = useState('')
  const results = history.filter(r => [r.actor, r.title, r.target, r.message, r.basis, outcome[r.outcome]].join(' ').toLowerCase()
    .includes(query.trim().toLowerCase()))
  return <section className="agent-journal" aria-label="协作记录">
    <div className="agent-section"><h2>协作记录</h2>
      <Input type="search" aria-label="搜索协作记录" placeholder="搜索操作或对象" value={query} onChange={e => search(e.target.value)} />
    </div>
    <p>全部项目与应用操作 · 最近 60 条</p>
    <div className="agent-ledger">
      {results.length ? results.map(item => {
        const iso = new Date(item.at).toISOString()
        const summary = [item.target, item.basis, item.message || outcome[item.outcome]].filter(Boolean).join(' · ')
        return <article className="agent-receipt" key={item.id}>
          <i className="fm-dot" data-s={receiptState(item)} />
          <div><strong>{item.title}</strong><span>{item.actor}</span><p>{summary}</p></div>
          <time dateTime={iso}>{fmtStamp(iso)}</time>
          <UndoReceipt item={item} />
        </article>
      }) : <p className="agent-empty">{history.length ? '没有匹配的记录' : '完成第一次协作后，可以在这里回看结果。'}</p>}
    </div>
  </section>
}
