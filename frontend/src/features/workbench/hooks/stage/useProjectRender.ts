import { projectNotFound } from '@/api/errors'
import type * as React from 'react'
import { useRef, useEffect, useEffectEvent, useState, useCallback } from 'react'
import type { CreationState, FilmProjectState } from '@/api/workflowContext'
import { useRoundOutcomes, recordRoundOutcome } from '@/features/chat/model/roundOutcomes'
import type { OverlayGuidesState } from '@/features/workbench/components/WorkbenchTopBar'
import { studioHttpApi } from '@/api'
import { cancelWorktreeRender, hasPendingSourceRender, renderFailureInfo, resumeWorktreeRender, settlePendingSourceRender, type RenderJob } from '@/api/sourceRender'
import { errorMessage } from '@/shared/lib/errorMessage'
import { formatRenderErrorDetail } from '@/features/workbench/model/monitorStatus'
import { shouldRestoreLatestState, backfillRoundOutcomes } from '@/features/chat/services/roundOutcomeBackfill'
import { notifyProjectRendered, onProjectRendered } from '@/features/project/services/projectRenderEvents'
import { creationSnapshot } from '@/features/chat/services/creationTurnsStore'
import { describeFailure, isRunningState } from '@/features/chat/model/creationTurn'
import { useWorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { useSceneVersions } from '@/features/workbench/hooks/useSceneVersions'
import type { WorkbenchProps } from '@/features/workbench/Workbench'
import type { ProjectSceneState } from '@/api/taskClient'
import type { AgentReference } from '@/api/studioApi'

/**
 * 判断异步恢复读回的 `saved.references` 是否允许写回当前工作台引用列表（#07）。
 * 必须同时满足：属于当前激活会话、用户尚未本地编辑/选择目标、草稿中无局部目标快照，且服务端引用非空。
 */
export function shouldRestoreSavedReferences(args: {
  saved: Pick<CreationState, 'sessionId' | 'references'> | null | undefined
  boundSessionId: string | null | undefined
  referencesEdited: boolean
  hasLocalTargetSnapshot?: boolean
}): boolean {
  const { saved, boundSessionId, referencesEdited, hasLocalTargetSnapshot = false } = args
  if (referencesEdited || hasLocalTargetSnapshot) return false
  if (!boundSessionId || !saved?.sessionId || saved.sessionId !== boundSessionId) return false
  return Array.isArray(saved.references) && saved.references.length > 0
}

/** 识别创作或出片链返回的未收尾工作稿错误码。 */
export function isSourceRecoveryRequired(error: unknown): boolean {
  const value = error as { code?: unknown; errorCode?: unknown; details?: { rawCode?: unknown } } | null
  const code = value?.details?.rawCode ?? value?.code ?? value?.errorCode
  return code === 'source_recovery_required' || (typeof error === 'string' && /source_recovery_required|工作稿存在未收尾写入/.test(error))
}

export interface UseProjectRenderArgs {
  boundSessionId: string | null
  chat: WorkbenchProps['chat']
  editorExportTick: number
  /** 当前草稿是否持有局部目标快照（用于防止异步恢复冲掉用户刚选的局部目标） */
  hasLocalTargetSnapshotRef?: React.RefObject<boolean>
  notice: string
  /** 用户显式进入的沉浸全屏；控制台收起（含窄窗自动收起）不算全屏 */
  immersive: boolean
  projectId: WorkbenchProps['projectId']
  sourceCreationBusy: boolean
  realModifyBusy: boolean
  referencesEdited: React.RefObject<boolean>
  remoteCreationBusy: boolean
  rereadRuns: () => void
  restoredCreationAt: React.RefObject<string | null>
  review: ReturnType<typeof useWorkbenchReview>
  runsTick: number
  sceneVersions: ReturnType<typeof useSceneVersions>
  setCurrentSceneState: React.Dispatch<React.SetStateAction<ProjectSceneState | null>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setRealModifyError: React.Dispatch<React.SetStateAction<string>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setRemoteCreationBusy: React.Dispatch<React.SetStateAction<boolean>>
  sourceOperation: React.RefObject<boolean>
  tasks: WorkbenchProps['tasks']
  threads: WorkbenchProps['threads']
}

/**
 * 工作台的工程状态与真实渲染：读取 Remotion 工程与创作记录，恢复并回填各轮结论，渲染工程并在出新版本后刷新画面。
 * 另管全屏时隐藏主导航、提示条自动消失、辅助覆盖层与资源库引用面板的开合。
 */
export function useProjectRender({ sourceCreationBusy, boundSessionId, chat, editorExportTick, hasLocalTargetSnapshotRef, notice, immersive, projectId, realModifyBusy, referencesEdited, remoteCreationBusy, rereadRuns, restoredCreationAt: restoredCreationAtRef, review, runsTick, sceneVersions, setCurrentSceneState, setNotice, setRealModifyError, setReferences, setRemoteCreationBusy, sourceOperation: sourceOperationRef, tasks, threads }: UseProjectRenderArgs) {
  /* 沉浸全屏（仅用户显式进入）时隐藏主导航并挂 wb-fullscreen-active；
     退出或工作台卸载时清理，并恢复进入前的 hm-nav-hidden 状态（契约 §3.6）。 */
  const prevNavHiddenRef = useRef<boolean | null>(null)
  useEffect(() => {
    if (immersive) {
      if (prevNavHiddenRef.current === null) {
        prevNavHiddenRef.current = document.body.classList.contains('hm-nav-hidden')
      }
      document.body.classList.add('hm-nav-hidden')
      document.body.classList.add('wb-fullscreen-active')
    } else {
      if (prevNavHiddenRef.current === false) {
        document.body.classList.remove('hm-nav-hidden')
      }
      prevNavHiddenRef.current = null
      document.body.classList.remove('wb-fullscreen-active')
    }
    return () => {
      if (prevNavHiddenRef.current === false) {
        document.body.classList.remove('hm-nav-hidden')
      }
      document.body.classList.remove('wb-fullscreen-active')
    }
  }, [immersive])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 4500)
    return () => window.clearTimeout(timer)
  }, [notice, setNotice])
  /* 真实渲染：状态与提交。
     与「运行演示」不同，这条走真实后端 —— 会在项目目录里产出一个能播放的 mp4。
     界面必须让用户分清两者，所以按钮文案与结果提示都写明「真实」。 */
  const [realRenderBusy, setRealRenderBusy] = useState(false)
  /** 本次出片开始的时间（毫秒），供对话底部状态计时；不出片时为 null */
  const [renderStartedAt, setRenderStartedAt] = useState<number | null>(null)
  const [cancellingRender, setCancellingRender] = useState(false)
  const renderInFlightRef = useRef(false)
  const cancellingRenderRef = useRef(false)
  /* 项目工程：agent 写的 Remotion 源码。ready=true 表示有可渲染的工程。
     就绪时「真实渲染」渲染的是这份工程，而不是内置标题卡 ——
     后者只是占位，渲出来的不是用户要的片子。 */
  const [savedFilm, setFilmProject] = useState<FilmProjectState | null>(null)
  const filmProject = savedFilm?.projectId === projectId ? savedFilm : null
  const [filmRenderError, setFilmRenderError] = useState('')
  const [recoveryRequiredState, setRecoveryRequiredState] = useState<{ sessionId: string | null; value: boolean }>({ sessionId: boundSessionId, value: false })
  const recoveryRequired = recoveryRequiredState.sessionId === boundSessionId ? recoveryRequiredState.value : false
  const setRecoveryRequired = useCallback((value: boolean) => {
    setRecoveryRequiredState({ sessionId: boundSessionId, value })
  }, [boundSessionId])
  /* 记录已手动恢复过的创作状态键，切会话再切回时不再把旧的 source_recovery_required 错误重新弹起 */
  const recoveredCreationKeyRef = useRef<string | null>(null)
  const markCurrentCreationRecovered = useCallback(() => {
    recoveredCreationKeyRef.current = restoredCreationAtRef.current
  }, [restoredCreationAtRef])
  /* agent 最近一次改工程后的说明。用户需要知道「它到底改了什么」，
     而不是只看到画面变了却不知道为什么。 */
  const [agentReplyState, setAgentReplyState] = useState<{ sessionId: string | null; value: string }>({ sessionId: boundSessionId, value: '' })
  const agentReply = agentReplyState.sessionId === boundSessionId ? agentReplyState.value : ''
  const setAgentReply: React.Dispatch<React.SetStateAction<string>> = useCallback((next) => {
    setAgentReplyState((prev) => {
      const current = prev.sessionId === boundSessionId ? prev.value : ''
      return { sessionId: boundSessionId, value: typeof next === 'function' ? next(current) : next }
    })
  }, [boundSessionId])
  /* 这次创作实际解析到的三库资源。
     消息里存了引用不等于 agent 用上了 —— 把解析结果显示出来，
     用户才能核对「我选的素材/参考片/特效有没有真的传下去」。 */
  /* agent 在等用户补充信息时的原文说明。
     非空表示这一轮它只提问、没有改工程 —— 界面据此显示等待条，
     而不是把上一版画面当成「刚改好」播放。 */
  /**
   * 「本轮未改动工程」的结论 —— **必须带消息身份**。
   *
   * <p>原先是项目级单值（只存一段文本）：它没有消息 id，
   * 界面上只能靠「最后一条 AI 回复」推断该挂给哪一轮，
   * 于是历史上每条回复都会读到同一个当前值 —— 把上一轮的结果
   * 贴到错误的轮次上。</p>
   *
   * <p>现在记录 `userMessageId`（触发这轮修改的用户消息）与 `requestId`，
   * 渲染时按消息 id 精确匹配；匹配不上就**明确降级**（不显示），
   * 绝不猜。</p>
   */
  /**
   * 「本轮未改动工程」结果 —— 改为**按轮次**存在共享 store 里
   * （`shell/roundOutcomes`），工作台侧栏与完整对话区读同一份。
   *
   * <p>此前它是单条 state：新一轮结论会替换上一轮，历史结论丢失，
   * 对话区也读不到。现在按「项目 + 会话 + 用户消息 id」存，
   * 两轮结论可以同时存在、各显示各的。</p>
   */
  const getRoundOutcome = useRoundOutcomes(projectId, boundSessionId)
  /* 仍在执行/刚完成时用于顶部状态；不再承担「哪一轮」的语义 */
  const [awaitingActiveState, setAwaitingActiveState] = useState<{ sessionId: string | null; value: boolean }>({ sessionId: boundSessionId, value: false })
  const awaitingActive = awaitingActiveState.sessionId === boundSessionId ? awaitingActiveState.value : false
  const setAwaitingActive: React.Dispatch<React.SetStateAction<boolean>> = useCallback((next) => {
    setAwaitingActiveState((prev) => {
      const current = prev.sessionId === boundSessionId ? prev.value : false
      return { sessionId: boundSessionId, value: typeof next === 'function' ? next(current) : next }
    })
  }, [boundSessionId])
  /* 辅助查看覆盖层（三分构图线、安全区、画面规格） */
  const [overlayGuides, setOverlayGuides] = useState<OverlayGuidesState>({
    safeArea: false,
    thirds: false,
    mediaFacts: false,
  })
  const toggleOverlayGuide = useCallback((key: keyof OverlayGuidesState) => {
    setOverlayGuides((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])
  /* 「从资源库引用」面板：素材/参考片/特效要在提交前挂到这一轮的意见上。
     没有这个入口时，用户选不到三库资源，只能靠调接口验证 —— 界面上走不通。 */
  const [resourcePickerOpen, setResourcePickerOpen] = useState(false)
  const [usedResources, setUsedResources] = useState<NonNullable<import('@/api/workflowContext').FilmCreateResult['resources']>>([])
  // 入口落盘后仍可能在等待首次编译。串行读取文件进展，切换项目后丢弃旧响应。
  const producing = realModifyBusy || remoteCreationBusy || sourceCreationBusy
  useEffect(() => {
    let active = true
    let timer: number | undefined
    let pending = false
    const read = async () => {
      if (!active || pending || document.hidden) return
      window.clearTimeout(timer)
      pending = true
      try {
        const state = await studioHttpApi().workflowContext.film(projectId)
        if (!active || state.projectId !== projectId) return
        setFilmProject(previous => {
          // 原子保存之间短暂缺文件，保留现有监听器以接收修复后的 reload。
          if (producing && previous?.projectId === projectId && previous.ready && !state.ready) {
            return { ...previous, latestSource: state.latestSource }
          }
          return state
        })
      } catch (error) {
        if (active && projectNotFound(error)) { active = false; setFilmProject(null); return }
        if (active && !producing) setFilmProject(null)
      } finally {
        pending = false
        if (active && producing) timer = window.setTimeout(read, 4500)
      }
    }
    void read()
    document.addEventListener('visibilitychange', read)
    return () => {
      active = false
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', read)
    }
  }, [projectId, runsTick, editorExportTick, producing])

  // 核对结果按会话和任务去重；用户此时选择的目标、草稿与消息取自最新的一次提交。
  const applySavedState = useEffectEvent((saved: CreationState) => {
    if (sourceOperationRef.current) return
    setRemoteCreationBusy(saved.state === 'running')
    const key = JSON.stringify([boundSessionId, saved.updatedAt, saved.state, saved.requestId])
    if (key !== restoredCreationAtRef.current) {
      restoredCreationAtRef.current = key
      /* 恢复路径：把结论写回**正确的轮次**。
         两个身份都要对上才写：
         · `sessionId` —— 这个状态属于哪条会话。恢复请求只带 projectId，
           拿到的是「项目最近一次」，它可能属于另一个会话；用当前界面会话
           顶替就会把 B 的结论写进 A 的作用域。
         · `userMessageId` —— 属于哪一轮。
         任一缺失或不符就**不写**（降级不显示），绝不按「最近一轮」猜。

         ⚠️ 两个前提：
         1. 必须在会话校验**之后**处理：`chat` 是 App 层共享实例
            （对话区读同一份），先写会让别的会话的内容跟过去。
         2. **不要自造消息 id**：这条回复在服务端已经有真实记录
            （创作完成时会自动落库），这里再追加一条 `creation:...` 的本地消息，
            与历史加载回来的真实消息 id 不同 —— 两者会同时存在，变成重复回复。

         所以这里只恢复**轮次结论**与侧栏说明；回复本体交给消息历史。
         如果本页确实还没有这条（历史尚未加载），强制重读一次真实消息。 */
      if (shouldRestoreLatestState(saved, projectId, boundSessionId)) {
        /* agentReply 也是「这一轮改了什么」的说明，同样属于当前会话 ——
           在校验之前写会让别的会话的说明显示在当前会话侧栏里。 */
        setAgentReply(saved.reply ?? '')
        recordRoundOutcome(projectId, boundSessionId, {
          reply: saved.reply ?? '',
          userMessageId: saved.userMessageId!,
          ...(saved.requestId ? { requestId: saved.requestId } : {}),
        })
        /* 本页缺这条真实回复时重读历史；已有就不动，避免重复。 */
        const hasReply = chat.messages.some(
          (m) => m.role === 'ai' && m.taskId === saved.userMessageId,
        )
        if (!hasReply && threads && boundSessionId) {
          void threads.loadMessages(boundSessionId, { force: true })
        }
      }
      const belongsToActiveSession = !saved.sessionId || !boundSessionId || saved.sessionId === boundSessionId
      const alreadyRecovered = recoveredCreationKeyRef.current !== null && recoveredCreationKeyRef.current === key
      if (belongsToActiveSession) {
        setAwaitingActive(saved.state === 'awaiting_info')
        if (!alreadyRecovered) {
          const isNormalStop = Boolean(saved.error && describeFailure(saved.error).kind === 'stopped')
          setRealModifyError(isNormalStop ? '' : (saved.error ?? ''))
          if (!isNormalStop && isSourceRecoveryRequired(saved.error)) setRecoveryRequired(true)
        }
      }
      if (shouldRestoreSavedReferences({
        saved,
        boundSessionId,
        referencesEdited: referencesEdited.current,
        hasLocalTargetSnapshot: hasLocalTargetSnapshotRef?.current ?? false,
      })) {
        setReferences(saved.references!)
      }
    }
  })

  useEffect(() => {
    restoredCreationAtRef.current = null
  }, [boundSessionId, restoredCreationAtRef])

  const refreshScene = useEffectEvent((current: () => boolean, initial?: CreationState) => {
    // 挂载时已有版本和场景请求。恢复记录明确指向尚未读到的新成片时仍要补读。
    if (initial && (initial.state !== 'rendered' || initial.version == null ||
      sceneVersions.versions.some(v => v.version === initial.version))) return
    void sceneVersions.refresh(true)
    void tasks.currentScene(projectId).then(probe => {
      if (current() && probe.scene) setCurrentSceneState(probe.scene)
    })
  })
  const refreshVersions = sceneVersions.refresh
  const readCurrentScene = tasks.currentScene
  const refreshSceneNow = useCallback(() => {
    void refreshVersions(true)
    void readCurrentScene(projectId).then(probe => {
      if (probe.scene) setCurrentSceneState(probe.scene)
    })
  }, [projectId, readCurrentScene, refreshVersions, setCurrentSceneState])

  const restoredProject = useRef<string | null>(null)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let request = 0
    let lastError = ''
    // 首次挂载已有场景和版本读取。只为后续状态变化、恢复可见或重试补读。
    const restore = async () => {
      if (!active || document.hidden) return
      const id = ++request
      const current = () => active && request === id
      try {
        const saved = await studioHttpApi().workflowContext.creation(projectId)
        if (!current()) return
        if (lastError) {
          const resolved = lastError
          setRealModifyError(existing => existing === resolved ? '' : existing)
          lastError = ''
        }
        const firstRead = id === 1 && restoredProject.current !== projectId
        restoredProject.current = projectId
        if (!saved) {
          const snapshot = creationSnapshot(projectId)
          const hasRunning = snapshot.jobs.some(job => isRunningState(job.state))
          setRemoteCreationBusy(hasRunning)
          if (!document.hidden) timer = setTimeout(() => void restore(), hasRunning ? 4000 : 15000)
          return
        }
        applySavedState(saved)
        const running = saved.state === 'running'
        if (!running) {
          refreshScene(current, firstRead ? saved : undefined)
        } else if (!document.hidden) timer = setTimeout(() => void restore(), 4000)
      } catch (error) {
        if (!current()) return
        if (projectNotFound(error)) { active = false; setRemoteCreationBusy(false); return }
        lastError = '读取创作记录失败：' + errorMessage(error, '本机服务暂时不可用，恢复连接后会自动重试。')
        setRealModifyError(lastError)
        if (!document.hidden) timer = setTimeout(() => void restore(), 15000)
      }
    }
    const onVisible = () => {
      if (!document.hidden && active) {
        if (timer) clearTimeout(timer)
        void restore()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    void restore()
    return () => { active = false; if (timer) clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible) }
    /* 依赖里必须有 boundSessionId：它可能由「自动选出会话」在挂载之后才赋值，
       也可能因用户切换会话而变。漏掉它的话，切换/自动绑定之后不会重新读取，
       于是「切回 A 成功过一次」不能代表所有进入顺序都可靠。 */
    // 按项目、会话与运行轮次恢复，不随 hooks 的对象引用重复请求。
  }, [projectId, boundSessionId, runsTick, setRealModifyError, setRemoteCreationBusy])

  /* 历史轮次回填：按「项目 + 会话」拉该会话真实发生过的创作轮次，逐条写进共享 store。
     与上面「读最近一次状态」是两件事 —— 那个只能恢复最近一轮，这里补全历史。 */
  const ensureHistoryLoaded = useEffectEvent((sid: string, userMessageIds: string[]) => {
    /* 服务端有、本页没有的轮次：只写结论没用，回复本身也要读回来，
       否则界面上找不到可挂载的消息（外部窗口/后台任务的典型情况）。 */
    const known = new Set(
      chat.messages.map((m) => m.taskId).filter(Boolean) as string[],
    )
    if (userMessageIds.some((id) => !known.has(id))) {
      void threads?.loadMessages(sid, { force: true })
    }
  })
  useEffect(() => {
    if (!projectId || !boundSessionId) return
    let active = true
    const sid = boundSessionId
    void backfillRoundOutcomes(projectId, sid, {
      onRoundsFound: (userMessageIds) => {
        if (!active) return
        ensureHistoryLoaded(sid, userMessageIds)
      },
    })
    return () => { active = false }
  }, [projectId, boundSessionId])

  /* 进工作台就把该项目的任务历史读回来。
     任务已经落库，但前端记录只在内存 —— 不回读的话刷新一次历史就"没了"，
     用户会以为渲染结果丢了。切换项目时也重新读。 */
  const loadHistory = useEffectEvent((id: string) => { void tasks.loadHistory(id) })
  useEffect(() => {
    loadHistory(projectId)
  }, [projectId])

  const [renderDisconnected, setRenderDisconnected] = useState(false)
  // 只接回当前标签页留存的任务。断线后再次点击仍走 GET，不重发渲染。
  const submitProjectRender = async (resumeOnly = false, confirmedJob?: RenderJob): Promise<boolean> => {
    const reconnect = resumeOnly || hasPendingSourceRender(projectId)
    if (renderInFlightRef.current || (sourceOperationRef.current && !reconnect) || realRenderBusy || (!reconnect && (realModifyBusy || remoteCreationBusy))) return false
    const ownsSourceOperation = !sourceOperationRef.current
    setRenderDisconnected(false)
    if (ownsSourceOperation) sourceOperationRef.current = true
    renderInFlightRef.current = true
    setRealRenderBusy(true)
    setRenderStartedAt(reconnect ? null : Date.now())
    setFilmRenderError('')
    try {
      const result = reconnect
        ? await resumeWorktreeRender(studioHttpApi().http, projectId, confirmedJob)
        : await studioHttpApi().workflowContext.renderFilm(projectId, review.brief.original || undefined)
      setNotice(`已出片 v${result.version}`)
      /* 渲染提交了新版本：广播 project-rendered（R6-G1）。下方订阅负责刷新版本列表与当前场景、重读记录；
         监视器据此切到新版本并从 0 自动播放；对话页开着也会刷新。原来这里只在本地刷新、不广播，
         顶栏「出片」后新版本不会自动播放。 */
      if (reconnect) {
        refreshSceneNow()
        rereadRuns()
      } else notifyProjectRendered(projectId, result.version)
      return true
    } catch (error) {
      const failure = renderFailureInfo(error)
      const code = failure.code
      if (code === 'source_recovery_required' || code === 'recovery_manual_required') {
        setRecoveryRequired(true)
        setFilmRenderError(formatRenderErrorDetail(failure.message))
        return false
      }
      if (hasPendingSourceRender(projectId)) {
        setRenderDisconnected(true)
        setNotice('暂时无法确认出片结果，恢复连接后可接回原任务。')
        return false
      }
      if (code === 'source_changed' || code === 'scene_version_conflict') {
        refreshSceneNow()
        const message = code === 'source_changed'
          ? '工作稿已变化，已刷新版本列表，请核对最新基线后重新出片。'
          : '项目版本已变化，已刷新版本列表，请核对最新版本后重新出片。'
        setFilmRenderError(formatRenderErrorDetail(message))
        return false
      }
      if (code === 'source_already_rendered' || code === 'source_render_outdated' || code === 'render_queue_full') {
        setNotice(errorMessage(error, '请核对工作稿与成片版本'))
        rereadRuns()
        return false
      }
      if (code === 'render_cancelled') {
        setFilmRenderError('')
        setNotice('已取消出片，工作稿仍保留')
        return false
      }
      /* 失败原因要透出来：渲染失败可能是语法错误、超时、缺入口，
         每种都指向不同的下一步，一句「渲染失败」等于没说。 */
      const message = failure.code ? failure.message : errorMessage(error, failure.message)
      setFilmRenderError(formatRenderErrorDetail(message))
      return false
    } finally {
      renderInFlightRef.current = false
      setRenderStartedAt(null)
      cancellingRenderRef.current = false
      setCancellingRender(false)
      if (ownsSourceOperation) sourceOperationRef.current = false
      setRealRenderBusy(false)
    }
  }

  const reconnectingRef = useRef(false)
  const reconnectRender = useEffectEvent(async (isActive: () => boolean) => {
    if (reconnectingRef.current) return
    reconnectingRef.current = true
    try {
      if (!hasPendingSourceRender(projectId)) {
        if (isActive()) setRenderDisconnected(false)
        return
      }
      const settled = await settlePendingSourceRender(studioHttpApi().http, projectId)
      if (!isActive()) return
      if (settled.status === 'missing' || settled.status === 'none') {
        setRenderDisconnected(false)
        return
      }
      if (settled.status === 'in_flight') {
        setRenderDisconnected(false)
        if (!renderInFlightRef.current) void submitProjectRender(true)
        return
      }
      if (settled.status === 'terminal') {
        setRenderDisconnected(false)
        refreshScene(isActive)
        rereadRuns()
        if (settled.job.state === 'rendered') {
          setFilmRenderError('')
          return
        }
        const failure = renderFailureInfo(settled.job)
        if (settled.job.state === 'cancelled' || failure.code === 'render_cancelled') {
          setFilmRenderError('')
          setNotice(failure.message)
          return
        }
        setFilmRenderError(failure.message)
        setNotice(failure.message)
        return
      }
      if (settled.status === 'active') {
        setRenderDisconnected(false)
        void submitProjectRender(true, settled.job)
        return
      }
      if (settled.status === 'unconfirmed') setRenderDisconnected(true)
    } catch {
      if (!isActive()) return
      if (hasPendingSourceRender(projectId)) setRenderDisconnected(true)
      else setRenderDisconnected(false)
    } finally {
      reconnectingRef.current = false
    }
  })
  useEffect(() => {
    let active = true
    const isActive = () => active
    const timer = window.setTimeout(() => { void reconnectRender(isActive) }, 0)
    const onOnline = () => { void reconnectRender(isActive) }
    const onVisibility = () => { if (!document.hidden) void reconnectRender(isActive) }
    window.addEventListener('online', onOnline)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      window.clearTimeout(timer)
      window.removeEventListener('online', onOnline)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [projectId])

  /** 取消当前出片；没有进行中的请求时安全返回 false，不打扰用户。 */
  const cancelProjectRender = async (): Promise<boolean> => {
    if (cancellingRenderRef.current) return false
    cancellingRenderRef.current = true
    setCancellingRender(true)
    let keepStopping = false
    try {
      const job = await cancelWorktreeRender(studioHttpApi().http, projectId)
      keepStopping = job !== null && renderInFlightRef.current
      return job !== null
    } catch (error) {
      setNotice(`取消出片失败：${errorMessage(error, '请稍后重试')}`)
      return false
    } finally {
      if (!keepStopping) {
        cancellingRenderRef.current = false
        setCancellingRender(false)
      }
    }
  }

  /* 对话里自动渲染出了新版本（无论在对话页还是工作台侧栏发的消息）：和手动渲染成功后一样刷新，
     画面区立刻能播这一版，不用手动重开。 */
  const onNewRender = useEffectEvent(() => {
    setFilmRenderError('')
    rereadRuns()
  })
  useEffect(() => {
    let revision = 0
    const unsubscribe = onProjectRendered(event => {
      if (event.projectId !== projectId) return
      const id = ++revision
      onNewRender()
      refreshScene(() => id === revision)
    })
    return () => {
      revision += 1
      unsubscribe()
    }
  }, [projectId])
  return { realRenderBusy, renderDisconnected, renderStartedAt, cancellingRender, filmProject, setAgentReply, setAwaitingActive, setUsedResources, getRoundOutcome, setResourcePickerOpen, overlayGuides, toggleOverlayGuide, awaitingActive, submitProjectRender, cancelProjectRender, usedResources, agentReply, filmRenderError, setFilmRenderError, resourcePickerOpen, recoveryRequired, setRecoveryRequired, markCurrentCreationRecovered }
}
