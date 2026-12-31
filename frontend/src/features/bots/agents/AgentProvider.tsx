import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { newPreviews } from '../model/members'
import { AgentContext, type EnvironmentHint } from './context'
import { ActionRegistry } from './registry'
import { useBotSessions } from './useBotSessions'
import type { Adapter, Domain } from './catalog'

function storage() {
  try { return window.localStorage } catch { return undefined }
}

export function AgentProvider({ adapter, children }: { adapter: Adapter; children: ReactNode }) {
  // 设置中第一次指定模型时仍使用协作页的成员 ID，保留该成员尚未发送的草稿。
  const [environmentHint, announceEnvironment] = useState<EnvironmentHint>()
  useEffect(() => {
    if (!environmentHint) return
    const timer = window.setTimeout(() => announceEnvironment(undefined), environmentHint.taskId ? 5000 : 8500)
    return () => window.clearTimeout(timer)
  }, [environmentHint])
  const [chatHost, setChatHost] = useState<HTMLDivElement | null>(null)
  const [previews] = useState(newPreviews)
  const [focusDomain, setFocus] = useState<Domain>()
  const consumeDomain = useCallback(() => setFocus(undefined), [])
  const [requested, setRequested] = useState<{ draft: string }>()
  const [registry] = useState(() => new ActionRegistry(adapter, storage()))
  const state = useSyncExternalStore(registry.subscribe, registry.read)
  const sessions = useBotSessions(adapter, state)
  const [visible, setVisible] = useState(false)
  const summon = useCallback((draft = '') => { setRequested({ draft }); setVisible(true) }, [])
  const { active } = state
  const [foldedId, setFolded] = useState<string>()
  const fold = () => {
    setFolded(active?.id)
    document.querySelector<HTMLElement>('.fm-island-trigger')?.focus({ preventScroll: true })
  }
  const review = useCallback(() => {
    setFolded(undefined)
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.agent-approval')?.focus({ preventScroll: true }))
  }, [])
  const folded = !!active && active.id === foldedId
  const open = visible && !active
  const toggle = useCallback(() => {
    if (active) review()
    else if (visible) setVisible(false)
    else summon()
  }, [active, visible, summon, review])
  useLayoutEffect(() => {
    registry.attach({ ...adapter, navigate: (view, id, domain) => {
      adapter.navigate(view, id, domain)
      setFocus(domain)
      if (domain) setVisible(false)
    } })
  })
  useLayoutEffect(() => registry.subscribe(() => {
    if (registry.read().active) setVisible(false)
  }), [registry])
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented || event.repeat) return
      if (open && event.key === 'Escape' && !document.querySelector('[role="menu"]')) {
        event.preventDefault()
        event.stopImmediatePropagation()
        setVisible(false)
        document.querySelector<HTMLElement>('.fm-island-trigger')?.focus({ preventScroll: true })
        return
      }
      if (event.key.toLowerCase() === 'j' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        if (document.querySelector('[aria-modal="true"],[data-slot="dialog-content"]')) return
        event.preventDefault()
        toggle()
      }
    }
    const outside = (event: PointerEvent) => {
      if (open && !(event.target as Element).closest('.fm-island, [role="menu"]')) setVisible(false)
    }
    window.addEventListener('keydown', keydown, true)
    window.addEventListener('pointerdown', outside, true)
    return () => {
      window.removeEventListener('keydown', keydown, true)
      window.removeEventListener('pointerdown', outside, true)
    }
  }, [toggle, open])
  return <AgentContext value={{ ...state, sessions, environmentHint, announceEnvironment, chatHost, setChatHost, previews, openBotSettings: adapter.openBotSettings, scope: adapter.scope, registry, perform: registry.perform,
    folded, fold, review, open, toggle, summon, requested, focusDomain, consumeDomain }}>{children}</AgentContext>
}
