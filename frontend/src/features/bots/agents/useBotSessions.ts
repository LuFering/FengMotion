import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { studioHttpApi } from '@/api'
import { readSseMessages } from '@/api/sse'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { toast } from '@/shared/lib/toast'
import { getBotStoreSnapshot } from '../model/botStore'
import type { Adapter, Preferences } from './catalog'
import { applyEffect, disabledTools, rememberUndo, undoTurn, type Actor, type Grant, type Turn, type TurnUndos } from './sessionEffects'

type Snapshot = { project?: string; items: Turn[]; roster: Grant[]; connected: boolean }
type Options = { env?: string; fingerprint?: string; island?: boolean }
const empty: Snapshot = { items: [], roster: [], connected: false }
const route = '/bot-sessions'
const query = (id?: string) => id ? '?projectId=' + encodeURIComponent(id) : ''
const decision = (turn: Turn, vote: string, claim?: string, reason?: string) =>
  studioHttpApi().http.post<{ claim?: string }>(route + '/' + encodeURIComponent(turn.requestId) + '/decision',
    { approvalId: turn.approval?.approvalId, decision: vote, claim, reason })

export function useBotSessions(adapter: Adapter, preferences: Preferences) {
  const selection = useHarnessSelection()
  const current = useRef({ adapter, preferences, selection })
  useLayoutEffect(() => { current.current = { adapter, preferences, selection } })
  const project = adapter.scope.projectId
  const [data, set] = useState<Snapshot>(empty)
  const [appData, setApp] = useState<Snapshot>(empty)
  const [islandId, follow] = useState<string>()
  const [undos, setUndos] = useState<TurnUndos>(() => new Map())
  useEffect(() => {
    const abort = new AbortController()
    const { signal } = abort
    const processing = new Set<string>()
    const timers = new Map<string, number>()
    const execute = async (turn: Turn) => {
      const effect = turn.approval
      if (effect?.kind !== 'client_effect' || (turn.projectId ?? undefined) !== current.current.adapter.scope.projectId
        || processing.has(effect.approvalId)) return
      processing.add(effect.approvalId)
      const origin = current.current.adapter.scope
      const { claim } = await decision(turn, 'claim')
      if (!claim) return
      const now = current.current.adapter.scope
      if (signal.aborted || origin.projectId !== now.projectId || origin.sessionId !== now.sessionId || origin.view !== now.view) {
        await decision(turn, 'deny', claim, '页面、项目或会话已变化')
        return
      }
      const { adapter, preferences } = current.current
      let result: Awaited<ReturnType<typeof applyEffect>>
      try { result = await applyEffect(adapter, preferences, turn, effect) }
      catch { await decision(turn, 'deny', claim, '应用未能执行，请检查项目和页面状态'); return }
      const undo = result.undo
      if (undo) setUndos(old => rememberUndo(old, turn.requestId, effect.toolName, undo))
      await decision(turn, 'allow_once', claim, result.summary)
    }
    const connect = async (id?: string) => {
      const setSnapshot = id ? set : setApp
      try {
        const api = studioHttpApi()
        const response = await api.http.openEventStream(route + '/stream' + query(id), { signal })
        for await (const message of readSseMessages(response, { signal, idleTimeoutMs: api.config.streamIdleTimeoutMs })) {
          if (signal.aborted) return
          if (message.event !== 'bot_session.snapshot') continue
          const snapshot = JSON.parse(message.data) as Snapshot
          const items = snapshot.items.filter(t => (t.projectId ?? undefined) === id && t.requestId && Array.isArray(t.steps))
          setSnapshot({ project: id, items, roster: snapshot.roster, connected: true })
          for (const turn of items) if (turn.state === 'running') void execute(turn).catch(() => toast('应用操作确认中断，请核对实际结果。'))
        }
      } catch { /* SSE 断开时只重读快照，不重发消息或批准。 */ }
      if (!signal.aborted) {
        setSnapshot(old => ({ ...old, connected: false }))
        timers.set(id ?? '', window.setTimeout(() => void connect(id), 2000))
      }
    }
    void connect()
    if (project) void connect(project)
    return () => { abort.abort(); timers.forEach(timer => window.clearTimeout(timer)) }
  }, [project])

  const send = useCallback(async (actor: Actor, text: string, options: Options = {}) => {
    const { adapter: { scope }, preferences, selection } = current.current
    if (scope.projectId !== project) throw new Error('项目已切换，请重新发送。')
    const member = actor === 'environment' && getBotStoreSnapshot().bots.find(bot => bot.templateId === 'environment')
    const engine = member && member.engine || selection
    const result = await studioHttpApi().http.post<{ requestId: string; duplicate?: boolean }>(route, {
      requestId: crypto.randomUUID(), actor, text, projectId: project, view: scope.view, theme: scope.theme,
      harness: engine.harness, model: engine.model, reasoningEffort: engine.reasoningEffort,
      directorSessionId: scope.sessionId, instruction: preferences.specialists.environment.instruction,
      disabled: disabledTools(preferences), focusedEnv: options.env, automaticFingerprint: options.fingerprint,
    })
    if (options.island) follow(result.requestId)
    return result
  }, [project])
  const snapshot = project ? data.project === project ? data : empty : appData
  const islandTurn = snapshot.items.find(turn => turn.requestId === islandId)
  const finished = !!islandTurn && islandTurn.state !== 'running'
  useEffect(() => {
    if (!finished) return
    const timer = window.setTimeout(() => follow(undefined), 5500)
    return () => window.clearTimeout(timer)
  }, [finished, islandId])
  return {
    ...snapshot, send, islandTurn,
    pending: [...snapshot.items, ...(project ? appData.items : [])].findLast(t => t.state === 'running' && t.approval && t.approval.kind !== 'client_effect'),
    busy: (actor: Actor) => snapshot.items.some(t => t.actor === actor && t.state === 'running'),
    vote: (turn: Turn, vote: string) => decision(turn, vote).catch(() => toast('审批已过期或已被处理。')),
    stop: (turn: Turn) => studioHttpApi().http.post(route + '/' + encodeURIComponent(turn.requestId) + '/stop', {}).catch(() => toast('停止失败。')),
    revoke: (grant: Grant) => studioHttpApi().http.post(route + '/revoke' + query(project), grant).catch(() => toast('收回绿灯失败。')),
    canUndo: (id: string) => undos.has(id),
    undo: (id: string) => {
      setUndos(old => { const next = new Map(old); next.delete(id); return next })
      // 点击时逐步提交，使下一步的保护条件读取到刚恢复的页面和主题。
      const conflict = undoTurn(undos, id, undo => flushSync(() => undo(current.current.adapter)))
      if (conflict) toast(conflict)
    },
    openTurn: (turn: Pick<Turn, 'actor' | 'projectId' | 'requestId'>) => adapter.openTurn?.(turn),
  }
}
