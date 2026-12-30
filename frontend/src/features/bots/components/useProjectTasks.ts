import { readHarnessSelection, type HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { isTrackLocked } from '@/features/workbench/model/lockedTracks'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushMemberProfiles, primaryProfile } from '../services/memberProfiles'
import { getBotStoreSnapshot } from '../model/botStore'
import { refreshProjectTasks, watchProjectTasks, type TaskSnapshot } from '../services/projectTaskStream'
import { studioHttpApi } from '@/api'
import type { LocalRequest } from '../agents/catalog'
import { useAgents } from '../agents/context'
import { bindingLabel, captureOrigin, checkBinding, delegationCeiling, delegationMember, delegationText, delegationTitle, verifyDelegation } from '../model/crewDelegation'
import { trackLinks, projectTaskTitle, type CrewDispatch, type ProjectBotTask, type Roster, type TrackBinding } from '../model/projectTasks'
import { changeProjectTask, projectPath, type TaskAction } from '../services/projectTasks'
import { subtitleFollowup, subtitleOrder, subtitleRequestKey, subtitleRestriction } from '../model/reviewHandoff'

type CurrentDraft = { readonly current?: { sourceHash: string; version: number } }

/** 每个工作台共用一个连接，重连收到整份快照，不依赖浏览器轮询或本机任务缓存。 */
export function useProjectTasks(projectId: string | null, name?: string, engine?: HarnessSelection, draft?: CurrentDraft) {
  return useTaskConnection(projectId, name, engine, draft)
}

export function useTaskConnection(projectId: string | null, name?: string, engine?: HarnessSelection, draft?: CurrentDraft) {
  const { perform, specialists, scope } = useAgents()
  const [snapshot, setSnapshot] = useState<TaskSnapshot>()
  const reload = useCallback(() => { if (projectId) refreshProjectTasks(projectId) }, [projectId])
  const submitting = useRef(new Set<string>())
  useEffect(() => projectId ? watchProjectTasks(projectId, setSnapshot) : undefined, [projectId])
  const current = snapshot?.projectId === projectId ? snapshot : undefined
  const roster = current?.roster
  const latest = useRef(current)
  const latestPermission = useRef(engine?.permissionMode)
  useLayoutEffect(() => {
    latest.current = current
    latestPermission.current = engine?.permissionMode
  }, [current, engine?.permissionMode])
  const links = useMemo(() => trackLinks(roster, current?.items ?? []), [current, roster])
  const projectName = name || scope.projects.find(p => p.id === projectId)?.name || projectId
  const approve = <T,>(title: string, target: string, detail: string, execute: () => Promise<T>,
    options: Partial<Pick<LocalRequest, 'domain' | 'actor' | 'ceiling' | 'registryId' | 'entryKey'>> = {}) => {
    if (!projectId) throw new Error('请先选择项目')
    return perform({ domain: 'studio', actor: 'specialist', projectId, title, target, detail, ...options }, () => {
      if (latest.current?.projectId !== projectId || latest.current.error) {
        throw new Error('项目或任务连接已变化，请重新核对。')
      }
      if (options.actor === 'harness' && latestPermission.current !== engine?.permissionMode) {
        throw new Error('工作台权限已改变，请重新确认委托。')
      }
      return execute()
    })
  }
  const limits = (botId: string, trackId?: string, apply = false, harness = false, permission = engine?.permissionMode) =>
    delegationCeiling({ botId, apply, harness, permission, binding: trackId ? links.get(trackId)?.binding : undefined,
      locked: !!projectId && !!trackId && isTrackLocked(projectId, trackId) })
  const checkTrack = (id?: string) => {
    if (!id) return
    checkBinding(links.get(id)?.binding, latest.current?.roster?.bindings.find(item => item.trackId === id))
    if (projectId && isTrackLocked(projectId, id)) throw new Error('这条轨道已锁定，请先在时间线解锁。')
  }
  const checkSubtitle = (track: string, source?: string | null, version?: number) => {
    if (draft && source && (!draft.current || draft.current.sourceHash !== source || draft.current.version !== version)) {
      throw new Error('时间线已变化，请重新审片。')
    }
    const reason = subtitleRestriction(latest.current?.roster, track, id => isTrackLocked(projectId!, id))
    if (reason) throw new Error(reason)
  }
  const change = async (task: ProjectBotTask, action: TaskAction) => {
    if (!projectId || task.projectId !== projectId) throw new Error('这项任务不属于当前项目')
    if (submitting.current.has(task.taskId)) throw new Error('这项操作仍在处理中，请稍候。')
    submitting.current.add(task.taskId)
    try {
      // 人工停止与断开连接始终可用，禁用专员后也能收回在途任务。
      if (action === 'cancel') await changeProjectTask(projectId, task, action)
      else await approve('采用' + projectTaskTitle(task), task.botId === 'subtitle' && task.track ? '整轨 · ' + task.track : task.trackId || '当前工作稿',
        '写入工作稿 · ' + (task.changedFiles?.join('、') || task.summary), async () => {
          const fresh = latest.current?.items.find(t => t.taskId === task.taskId)
          if (!fresh || fresh.state !== task.state || fresh.sourceHash !== task.sourceHash || fresh.botId !== task.botId ||
            fresh.trackId !== task.trackId || fresh.sessionId !== task.sessionId || fresh.advisory ||
            fresh.candidateHash !== task.candidateHash || fresh.baseVersion !== task.baseVersion ||
            fresh.track !== task.track || fresh.requestId !== task.requestId) {
            throw new Error('候选稿已变化，请重新核对。')
          }
          checkTrack(task.trackId)
          if (fresh.botId === 'subtitle' && !fresh.trackId && fresh.track && fresh.selection?.reviewTaskId) {
            checkSubtitle(fresh.track, fresh.sourceHash, fresh.baseVersion)
          }
          await changeProjectTask(projectId, task, action)
        }, { domain: task.botId === 'environment' ? 'environment' : 'studio',
          registryId: task.botId, entryKey: 'task:' + task.taskId, ceiling: task.advisory ? 'deny' : limits(task.botId, task.trackId, true) })
    } finally {
      submitting.current.delete(task.taskId)
    }
  }
  const post = useCallback(async <T,>(route: string, body: object) => {
    if (!projectId) throw new Error('请先选择项目')
    return studioHttpApi().http.post<T>(projectPath(projectId) + route, body)
  }, [projectId])
  const updateRoster = async (route: string, body: object) => {
    const next = await post<Roster>(route, body)
    if (!Array.isArray(next?.members) || !Array.isArray(next.bindings)) throw new Error('未收到有效的项目名册。')
    // SSE 可能先于 HTTP 响应到达，不能回写较旧的名册。
    setSnapshot(prev => prev && prev.projectId === projectId && prev.roster === roster ? { ...prev, roster: next } : prev)
    return next
  }
  const submit = async (input: CrewDispatch, key: string = crypto.randomUUID()) => {
    if (!projectId) throw new Error('请先选择项目')
    // 析境优先使用服务端固定模型。等刚才的改选或恢复跟随写入，再核对项目与成员。
    const scout = scope.view === 'bots' && input.botId === 'environment' && (input.scout?.mode === 'advisory'
      || (input.scout?.mode === 'capture' && !input.scout.steps))
    const selection = scout ? primaryProfile(getBotStoreSnapshot().bots, 'environment')?.engine : undefined
    if (scout) {
      await flushMemberProfiles()
      const current = primaryProfile(getBotStoreSnapshot().bots, 'environment')?.engine
      if (latest.current?.projectId !== projectId || latest.current.error || current?.harness !== selection?.harness
        || current?.model !== selection?.model || current?.reasoningEffort !== selection?.reasoningEffort) {
        throw new Error('项目或析境的模型已变化，请核对后重新委托。')
      }
    }
    const previous = input.previousTaskId ? latest.current?.items.find(t => t.taskId === input.previousTaskId) : undefined
    if (input.previousTaskId) {
      const initial = current?.items.find(t => t.taskId === input.previousTaskId)
      if (!initial || !previous || previous.botId !== input.botId || previous.answered || previous.state !== 'awaiting_info'
        || previous.sessionId !== initial.sessionId || previous.requestId !== initial.requestId || previous.track !== initial.track
        || previous.sourceHash !== initial.sourceHash || previous.baseVersion !== initial.baseVersion || previous.trackId !== initial.trackId
        || (previous.choices?.length && !previous.choices.includes(input.answer ?? ''))) throw new Error('请重新核对原任务。')
      if (previous.botId === 'subtitle' && previous.track && !previous.trackId && previous.selection?.reviewTaskId) {
        checkSubtitle(previous.track, previous.sourceHash, previous.baseVersion)
      }
    }
    checkTrack(input.trackId ?? previous?.trackId)
    let requestKey = key
    const pin = input.selection
    if (pin && 'reviewTaskId' in pin) {
      const report = latest.current?.items.find(t => t.taskId === pin.reviewTaskId)
      const index = 'pinIndex' in pin && typeof pin.pinIndex === 'number' ? pin.pinIndex : -1
      const original = current?.items.find(t => t.taskId === pin.reviewTaskId)
      const order = report && subtitleOrder(report, index)
      const track = report?.pins?.[index]?.track
      if (!original || !report || !order || !track || input.trackId || input.botId !== order.botId || input.previousTaskId
        || original.sessionId !== report.sessionId || original.botId !== report.botId || original.baseVersion !== report.baseVersion
        || original.pins?.[index]?.track !== track || !('atSeconds' in pin) || pin.atSeconds !== order.selection.atSeconds
        || !('sourceHash' in pin) || pin.sourceHash !== order.selection.sourceHash) throw new Error('审片标记已变化，请重新审片。')
      checkSubtitle(track, pin.sourceHash, report.baseVersion)
      const followup = subtitleFollowup(latest.current!.items, report, index)
      if (followup && !['cancelled', 'failed', 'interrupted'].includes(followup.state)) {
        throw new Error('同一字幕已有委托，请在原标记查看。')
      }
      requestKey = subtitleRequestKey(report, track, followup)
    }
    const { harness, model, reasoningEffort } = input.harness ? input : selection ?? engine ?? readHarnessSelection()
    const role = delegationMember(latest.current?.roster, input.botId).role
    if (role !== delegationMember(roster, input.botId).role) throw new Error('专员职责已改变，请重新委托。')
    const text = delegationText(role, input, specialists[role === 'environment' ? 'environment' : 'studio'].instruction)
    const task = await post<ProjectBotTask>('', { ...input, text, harness, model, reasoningEffort, key: requestKey })
    return verifyDelegation(task, projectId, input)
  }
  const dispatch = (input: CrewDispatch, key?: string, target?: string) => {
    const domain = input.botId === 'environment' ? 'environment' : 'studio'
    const prior = current?.items.find(item => item.taskId === input.previousTaskId)
    const trackId = input.trackId ?? prior?.trackId
    const binding = roster?.bindings.find(item => item.trackId === trackId && item.botId === input.botId)
    const capture = input.scout?.mode === 'capture'
    const confirmEnvironment = capture || (domain === 'environment' && !!input.previousTaskId)
    const selection = input.selection
    const file = selection && 'reviewTaskId' in selection && 'pinIndex' in selection && typeof selection.pinIndex === 'number'
      ? current?.items.find(item => item.taskId === selection.reviewTaskId)?.pins?.[selection.pinIndex]?.track
      : prior?.selection?.reviewTaskId && !trackId ? prior.track : undefined
    if (file) checkSubtitle(file)
    const node = selection && 'nodeId' in selection && typeof selection.nodeId === 'string' && '工作流节点 · ' + selection.nodeId
    const detail = capture ? ['抓拍授权环境', input.scout?.url && captureOrigin(input.scout.url),
      input.scout?.steps && input.scout.steps.length + ' 步'].filter(Boolean).join(' · ')
      : input.answer ? '继续原任务 · ' + input.answer : input.scout ? input.text
      : selection && 'reviewTaskId' in selection ? '每行最多 16 字 · 采用前再次确认'
      : binding ? bindingLabel(binding.mode) : '仅本次'
    return approve('委托' + delegationTitle(roster, input), target || input.scout?.envId || trackId || (file && '整轨 · ' + file) || node || '当前工作稿',
      detail || '仅限已授权环境', () => submit(input, key), { domain, registryId: input.botId,
        entryKey: input.previousTaskId ? 'task:' + input.previousTaskId : undefined, ceiling: limits(input.botId, trackId) ?? (confirmEnvironment ? 'ask' : undefined) })
  }
  const delegateMention = (botId: string, target: string, prompt: string, send: (text: string) => Promise<boolean>,
    trackId?: string, permission?: HarnessSelection['permissionMode']) => {
    const member = delegationMember(roster, botId)
    const domain = member.role === 'environment' ? 'environment' : 'studio'
    return approve('委托' + delegationTitle(roster, { botId }), domain === 'environment' ? '项目授权环境' : target,
      domain === 'environment' ? '按本轮原话核对授权环境，可能整理索引或抓拍界面。' : '从工作台当前会话发起，保留本轮消息与委托记录。', async () => {
        checkTrack(trackId)
        if (member.role !== delegationMember(latest.current?.roster, botId).role) throw new Error('专员职责已改变，请重新委托。')
        return send(delegationText(member.role, { botId, text: prompt }, specialists[domain].instruction, true)!)
      }, { domain, registryId: botId, actor: 'harness', ceiling: limits(botId, trackId, false, true, permission) })
  }
  return { projectId: projectId ?? undefined, projectName, links, items: current?.items ?? [], roster, error: current?.error, reload, change, dispatch, delegateMention,
    checkProject: () => approve('并行检查工作稿', '工作台 · 整片', '试渲、字幕断行与素材缺件检查，共 3 项委托。', async () => {
      const results = await Promise.allSettled(['review', 'subtitle', 'visual'].map(botId => submit({ botId })))
      const failed = results.filter(r => r.status === 'rejected')
      if (failed.length) throw new Error(failed.length + ' 项未派出，请核对任务记录')
    }),
    disconnect: (trackId: string, botId: string | undefined, taskIds: string[], keepBinding = false) =>
      updateRoster('/bindings/disconnect', { trackId, botId, taskIds, ...(keepBinding && { keepBinding }) }),
    unmount: (botId: string, skillId: string, revision: number) => updateRoster('/helpers', { botId, skillId, revision, remove: true }),
    bindFree: (items: TrackBinding[]) => approve('批量连接轨道', items.length + ' 条空闲轨道', '保留已有连接和任务。', () => {
      items.forEach(item => checkTrack(item.trackId))
      return updateRoster('/bindings/free', items)
    }, { ceiling: 'ask' }),
    bind: (input: TrackBinding, target?: string) => approve('连接' + delegationMember(roster, input.botId).name,
      target || input.trackId, [bindingLabel(input.mode), input.track,
        delegationMember(roster, input.botId).role === 'subtitle' && '每行最多 ' + input.maxChars + ' 字'].filter(Boolean).join(' · '), () => {
        checkTrack(input.trackId)
        return updateRoster('/bindings', input)
      }, { ceiling: 'ask', registryId: input.botId }),
  }
}
