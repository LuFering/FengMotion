import { useLayoutEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { toast } from '@/shared/lib/toast'
import { VIEW_META } from '@/shared/navigation/views'
import { useAgents } from './context'
import { DOMAINS, domains, pages, THEME, type Shortcut, type Theme } from './catalog'

export function IslandCommand() {
  const { registry, sessions, scope, active, requested, toggle, review } = useAgents()
  const [text, setText] = useState(requested?.draft ?? '')
  const field = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }) }, [requested])
  if (active) {
    const ask = active.phase === 'approval'
    const label = <><span className="fm-island-project">{active.title}</span><span className="fm-island-stage" data-executing={!ask}>{active.step}</span></>
    return ask ? <Button variant="ghost" className="fm-island-link" onClick={review} aria-label={'查看审批 ' + active.title}>
      {label}<UiIcon icon={SemIcons.shield} size="sm" /></Button>
      : <span className="fm-island-content" data-phase="running" role="status">{label}<span className="fm-island-eq"><i /><i /><i /><i /></span></span>
  }
  const execute = async (command: Shortcut) => {
    toggle()
    try {
      const { summary, undo } = await registry.shortcut(command)
      if (undo && command.kind === 'theme') toast(summary, { action: { label: '撤销', run: () => {
        try { undo() } catch { toast('主题已再次变更。') }
      } } })
    } catch (e) { toast(e instanceof Error ? e.message : '无法执行快捷操作。') }
  }
  const send = async () => {
    if (!text.trim() || sessions.busy('global')) return
    try { await sessions.send('global', text.trim(), { island: true }); toggle() }
    catch (e) { toast(e instanceof Error ? e.message : '未能发送。') }
  }
  const choices: { group: string; label: string; command: Shortcut }[] = [
    ...Object.keys(THEME).filter(t => t !== scope.theme).map(t => ({
      group: '切换主题', label: THEME[t as Theme], command: { kind: 'theme' as const, theme: t as Theme },
    })),
    { group: '应用', label: '设置', command: { kind: 'settings', updates: false } },
    { group: '应用', label: 'Bot 与权限', command: { kind: 'botSettings', domain: 'global' } },
    { group: '应用', label: '检查更新入口', command: { kind: 'settings', updates: true } },
    ...pages.map(view => ({ group: '页面', label: VIEW_META[view].title, command: { kind: 'navigate' as const, view } })),
    ...domains.map(domain => ({ group: '专员', label: DOMAINS[domain].name, command: { kind: 'visit' as const, domain } })),
    ...scope.projects.map(p => ({ group: '项目', label: p.name, command: { kind: 'open' as const, projectId: p.id } })),
  ]
  return <div className="fm-island-command" aria-label="全局 Bot" role="region">
    <Input ref={field} aria-label="给全局 Bot 下指令" value={text} maxLength={12000}
      placeholder="打开素材库，或新建项目 春日…" onChange={e => setText(e.target.value)}
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void send() }
      }} />
    <MenuSelect label="操作" ariaLabel="选择操作" value="" allValue="" quiet align="end"
      options={choices.map(({ group, label }, i) => ({ value: String(i), label, group }))}
      onChange={index => void execute(choices[Number(index)].command)} />
    {text.trim() ? <HintTooltip label="执行指令" kbd="Enter" side="bottom"><Button size="icon-xs" className="agent-submit"
      aria-label="执行指令" disabled={sessions.busy('global')} onClick={() => void send()}><UiIcon icon={SemIcons.arrowUp} size="sm" /></Button></HintTooltip>
      : <HintTooltip label="收起" kbd="Esc" side="bottom"><Button variant="ghost" size="icon-xs" aria-label="收起指令" onClick={toggle}>
        <UiIcon icon={SemIcons.close} size="sm" /></Button></HintTooltip>}
  </div>
}
