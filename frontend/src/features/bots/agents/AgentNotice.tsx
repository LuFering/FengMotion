import { createPortal } from 'react-dom'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/shared/ui/dialog'
import { statusOf } from '@/shared/lib/status'
import { HintTooltip } from '@/shared/ui/tooltip'
import { dismissToast, toast } from '@/shared/lib/toast'
import { useAgents } from './context'
import '../styles/agent-notice.css'

export function AgentNotice({ suspended }: { suspended: boolean }) {
  const { active, registry, history, scope, folded, fold, open, chatHost } = useAgents()
  const latest = history[0]
  const inChat = scope.view === 'bots' && chatHost?.isConnected && chatHost
  const notice = useRef<number | undefined>(undefined)
  const seen = useRef(latest?.id)
  const card = useRef<HTMLElement>(null)
  // 设置占用键盘焦点时保留请求，避免用 Esc 关闭设置却拒绝了后面的审批。
  const waiting = active?.phase === 'approval' && !folded && !suspended
  useEffect(() => {
    if (notice.current != null) dismissToast(notice.current)
    notice.current = undefined
  }, [scope.view, scope.projectId, latest?.id, open, active?.id])
  useEffect(() => {
    if (!latest || seen.current === latest.id) return
    seen.current = latest.id
    if (latest.actor === '你' || (scope.view === 'bots' && !chatHost?.dataset.member && latest.chat && latest.chat.projectId === scope.projectId)) return
    if (latest.outcome !== 'success') {
      if (latest.actor === '全局 Bot' && latest.message) notice.current = toast(latest.message)
      return
    }
    if (registry.canUndo(latest.id) && latest.message !== '已打开') {
      notice.current = toast(latest.title, { action: { label: '撤销', run: () => {
        try { registry.undo(latest.id); notice.current = toast('已撤销' + latest.title) }
        catch (e) { toast(e instanceof Error ? e.message : '操作无法撤销。') }
      } } })
    } else if (latest.actor === '全局 Bot' && latest.message && latest.message !== '已打开') notice.current = toast(latest.message)
  }, [latest, registry, chatHost, scope.projectId, scope.view])
  useLayoutEffect(() => {
    if (!waiting) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented) return
      if (document.querySelector('[data-radix-popper-content-wrapper] :is([role="dialog"],[role="menu"],[role="listbox"])')) return
      e.preventDefault()
      e.stopImmediatePropagation()
      registry.decide(active.id, 'reject')
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [waiting, active?.id, registry])
  if (!waiting) return null
  const { id, title, target, actor, detail, risk, reversible, green } = active
  const nested = document.querySelector('[data-slot="dialog-content"][data-state="open"]:not(.agent-nested)')
  const inline = inChat && !nested && (inChat.dataset.member
    ? (active.domain === 'studio' || active.domain === 'environment') && active.projectId === inChat.dataset.project && (active.memberId
      ? active.memberId === inChat.dataset.member : !!active.registryId && active.registryId === inChat.dataset.registry)
    : active.chat && active.chat.projectId === inChat.dataset.project) ? inChat : null
  const body = <section className="agent-approval" ref={card} aria-label="操作审批" tabIndex={-1} role="alertdialog"
    aria-labelledby="agent-action" aria-describedby="agent-scope">
    <header><UiIcon icon={SemIcons.shield} size="sm" />{inline ? title : actor}<span><i className="fm-dot" data-s={statusOf('waiting').s} />{risk}</span>
      {!nested && <HintTooltip label="收起到灵动岛，稍后审批"><Button variant="ghost" size="icon-xs" aria-label="稍后审批" onClick={fold}>
        <UiIcon icon={SemIcons.chevronDown} size="xs" /></Button></HintTooltip>}
    </header>
    <div id="agent-scope">
      <strong className={inline ? 'sr-only' : undefined} id="agent-action">{inline ? actor + ' · ' + title : title}</strong>
      <p>{target}</p>
      {detail && !(inline && active.delegation) && <p className="agent-impact">{detail}</p>}
      <small>{reversible ? '可撤销' : '无法一键撤销'}{green && ' · 绿灯范围 ' + green}</small>
    </div>
    <footer>
      <Button size="sm" variant="ghost" onClick={() => registry.decide(id, 'reject')}>拒绝</Button>
      {green && <Button size="sm" variant="outline" onClick={() => registry.decide(id, 'green')}>
        <i className="fm-dot" data-s={statusOf('done').s} />此类开绿灯</Button>}
      <Button size="sm" onClick={() => registry.decide(id, 'once')}>本次允许</Button>
    </footer>
  </section>
  // 本页发起的请求紧随这句对话。离开对话后沿用右下通知与灵动岛。
  if (inline) return createPortal(body, inline)
  // Keep an approval initiated in a modal reachable inside its focus stack.
  if (nested) {
    return <Dialog open onOpenChange={show => { if (!show) registry.decide(id, 'reject') }}>
      <DialogContent className="fm-toast agent-notice agent-nested" data-placement="bottom-right" showCloseButton={false}
        onOpenAutoFocus={e => { e.preventDefault(); card.current?.focus() }}>
        <DialogTitle className="sr-only">{title}</DialogTitle><DialogDescription className="sr-only">{target}</DialogDescription>{body}
      </DialogContent>
    </Dialog>
  }
  return <div className="fm-toast agent-notice" data-placement="bottom-right" aria-live="polite">{body}</div>
}
