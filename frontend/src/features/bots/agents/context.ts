import { createContext, useContext } from 'react'
import { type Adapter, type Domain, type Scope } from './catalog'
import type { Bot } from '../model/types'
import type { PartnerSignal } from '../model/partnerActivity'
import { ActionRegistry } from './registry'

const unavailable = (): never => { throw new Error('当前窗口没有应用操作权限。') }
const scope: Scope = { view: 'home', theme: 'light', followSystemTheme: false, projects: [] }
const adapter: Adapter = { scope, theme: unavailable, settings: unavailable, openBotSettings: unavailable, navigate: unavailable, create: unavailable, compose: unavailable }
const registry = new ActionRegistry(adapter)
export const BotTitleSlot = createContext<HTMLDivElement | null>(null)
export type PartnerStage = { projectId: string; sessionId: string; requestId: string; stage: string }
export const PartnerContext = createContext<{
  reportStage?: (value?: PartnerStage) => void
  signals: PartnerSignal[]
  inspect: (id: string) => void
  reading: (value: boolean) => void
}>({ signals: [], inspect: unavailable, reading: () => {} })

export type EnvironmentHint = { project: string; envId: string; name: string; taskId?: string; changes?: number }
export type AgentContextValue = ReturnType<ActionRegistry['read']> & {
  sessions: ReturnType<typeof import('./useBotSessions').useBotSessions>
  environmentHint?: EnvironmentHint; announceEnvironment: (hint?: EnvironmentHint) => void
  scope: Scope; registry: ActionRegistry; perform: ActionRegistry['perform']
  chatHost: HTMLDivElement | null; setChatHost: (node: HTMLDivElement | null) => void
  previews: Bot[]; openBotSettings: Adapter['openBotSettings']
  focusDomain?: Domain; consumeDomain: () => void
  folded: boolean; fold: () => void; review: () => void
  open: boolean; toggle: () => void; summon: (draft?: string) => void; requested?: { draft: string }
}
export const AgentContext = createContext<AgentContextValue>({
  sessions: { islandTurn: undefined, connected: false, items: [], roster: [], send: unavailable, busy: () => false, vote: unavailable, stop: unavailable, revoke: unavailable, canUndo: () => false, undo: unavailable, openTurn: unavailable, pending: undefined },
  ...registry.read(), registry, announceEnvironment: () => {}, chatHost: null, setChatHost: unavailable, scope, previews: [], openBotSettings: unavailable, folded: false, fold: unavailable, review: unavailable, open: false, toggle: unavailable, summon: unavailable,
  consumeDomain: unavailable, perform: async () => unavailable(),
})
export const useAgents = () => useContext(AgentContext)
