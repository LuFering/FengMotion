import { setSessionDraft } from '@/features/chat/model/draft/draftStore'
import { readProjectText } from '../../hooks/rightpanel/useConsoleRecords'
import { parseCorrections } from './consoleRecords'
import { recoveryText } from '../../model/recoveryText'
import { type FrameAction } from '@/features/workbench/components/rightpanel/FrameShortcut'
import { type CurrentFilm } from '@/features/workbench/components/rightpanel/MessageFilmstrip'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import type * as React from 'react'
import { CreatorCue, CreatorSheet } from './CreatorSheet'
import type { CreatorWorkflow } from '../../model/creatorSheet'
import { ConsoleChrome, RoundMenu } from '@/features/workbench/components/ConsoleChrome'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { sessionDisplayTitle, sessionOptionLabel, sessionOptionText, sessionTimeFull } from '@/features/chat/model/sessionDisplay'
import { SceneVersionPanel } from '@/features/workbench/components/SceneVersionPanel'
import { BriefDrawer } from '@/features/workbench/components/console/BriefDrawer'
import { ProjectFilesPanel } from './ProjectFilesPanel'
import { FilePreviewContext } from '@/features/chat/components/FilePreviewContext'
import { consoleRoute } from '../../model/workbenchConsole'
import { lazy, useCallback, useMemo, useRef, useState } from 'react'
import { clearRoundOutcome } from '@/features/chat/model/roundOutcomes'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useSubmitQueue } from '@/features/workbench/hooks/submit/useSubmitQueue'
import { useWorkbenchSubmit } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useTargetReferences } from '@/features/workbench/hooks/modify-target/useTargetReferences'
import { useTimeRangeTarget } from '@/features/workbench/hooks/modify-target/useTimeRangeTarget'
import { useProjectRender } from '@/features/workbench/hooks/stage/useProjectRender'
import { useUnsavedReplies } from '@/features/workbench/hooks/session/useUnsavedReplies'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import { useStageTimeRange } from '@/features/workbench/hooks/stage/useStageTimeRange'
import { useWorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { useWorkbenchExport } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import { useSceneVersions } from '@/features/workbench/hooks/useSceneVersions'
import { useSessionDraft } from '@/features/chat/hooks/useDraftStore'
import type { ModificationConstraints, AgentReference } from '@/api/studioApi'
import type { ProjectSceneState } from '@/api/taskClient'
import type { Session } from '@/features/chat/hooks/useSessions'
import type { SideTab } from '@/features/workbench/model/workbenchConsole'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import type { ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import type { WorkflowDef, WorkflowRun } from '@/features/workflow/services/workflowService'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { UploadReferenceScope } from '@/features/workbench/hooks/review/useReviewContext'

const RightPanel = lazy(() => import('@/features/workbench/components/RightPanel').then(module => ({ default: module.RightPanel })))
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface WorkbenchConsoleProps {
  collapsed?: boolean
  narrow: boolean
  onCollapse: () => void
  adjustPendingConfirm: ReturnType<typeof useTimelineManifest>['adjustPendingConfirm']
  boundSessionId: string | null
  cancelQueued: ReturnType<typeof useSubmitQueue>['cancelQueued']
  cancelTaskAndHold: ReturnType<typeof useWorkbenchSubmit>['cancelTaskAndHold']
  chat: WorkbenchProps['chat']
  clearReferences: ReturnType<typeof useTargetReferences>['clearReferences']
  constraints: ModificationConstraints
  currentProjectRef: ReturnType<typeof useTimeRangeTarget>['currentProjectRef']
  currentSceneState: ProjectSceneState | null
  currentSession: Session | null
  defaultTarget: ReturnType<typeof useTimeRangeTarget>['defaultTarget']
  editMode: boolean
  effectiveTarget: ReturnType<typeof useTimeRangeTarget>['effectiveTarget']
  executionPhase: string
  filmProject: ReturnType<typeof useProjectRender>['filmProject']
  focusChatKey: number
  focusFeedback: ReturnType<typeof useTargetReferences>['focusFeedback']
  getRoundOutcome: ReturnType<typeof useProjectRender>['getRoundOutcome']
  homeTransfer?: WorkbenchProps['homeTransfer']
  onHomeTransferConsumed?: WorkbenchProps['onHomeTransferConsumed']
  handleConfirmWholeProject: ReturnType<typeof useWorkbenchSubmit>['handleConfirmWholeProject']
  handleRetrySaveAllReplies: ReturnType<typeof useUnsavedReplies>['handleRetrySaveAllReplies']
  handleRetrySaveReply: ReturnType<typeof useUnsavedReplies>['handleRetrySaveReply']
  locateReference: ReturnType<typeof useTargetReferences>['locateReference']
  onAddScopedReferences?: (refs: AgentReference[], scope?: UploadReferenceScope) => void
  onUpdateScopedReference?: (ref: AgentReference, scope?: UploadReferenceScope) => void
  onNavigate: WorkbenchProps['onNavigate']
  /** 源码检查点回退成功：工作台据此刷新画面与工作稿状态 */
  onSourceReverted?: () => void
  onOpenSettings?: WorkbenchProps['onOpenSettings']
  onSeekTime?: (seconds: number) => void
  revealVersion: number | null
  setRevealVersion: (version: number | null) => void
  sourceHash?: string | null
  onSelectSession: WorkbenchProps['onSelectSession']
  openReview: (tab: SideTab) => void
  openTaskRecords: ReturnType<typeof useTimeRangeTarget>['openTaskRecords']
  pendingSubmits: ReturnType<typeof useSubmitQueue>['pendingSubmits']
  projectId: WorkbenchProps['projectId']
  projectName: ReturnType<typeof useVisualSelection>['projectName']
  projectRecords: TaskRecord[]
  projectSessions: Session[]
  projectTask: TaskRecord | null
  projectVersion: ProjectVersionInfo
  projectVersionNumber: number | null
  projectWorkflows: WorkflowDef[]
  projectRuns: WorkflowRun[]
  workflow: CreatorWorkflow
  onOpenWorkflow?: WorkbenchProps['onOpenWorkflow']
  onOpenBots?: WorkbenchProps['onOpenBots']
  onReferenceAdoption: (text: string, id: string, mode: 'full' | 'voice') => void
  appendWorkbenchDraftText: (text: string) => void
  range: ReturnType<typeof useStageTimeRange>
  realModifyBusy: boolean
  realModifyError: string
  realRenderBusy: ReturnType<typeof useProjectRender>['realRenderBusy']
  renderStartedAt?: number | null
  /** 工作稿有未出片改动时的出片入口（与顶栏「出片」同一份）；左栏修改轮结尾用 */
  messages: import('@/features/chat/hooks/useChat').ChatMessage[]
  onRevealRound: (roundId: string, sessionId?: string | null) => void
  currentFilm?: CurrentFilm
  frameAction?: FrameAction
  draftRender?: {
    dirty: boolean | null; rendering: boolean; renderLabel?: string; busy: boolean
    renderBlockedReason?: string | null; reconnect: boolean; onRender: () => void
  } | null
  /** 当前工作稿是否有未出片改动（恢复版本前提示覆盖风险） */
  dirtyDraft?: boolean | null
  /** 从历史版本条或目标胶囊发起恢复时走统一二次确认弹窗 */
  onRequestRestore?: (version: number) => void
  references: AgentReference[]
  remoteCreationBusy: boolean
  removeReference: ReturnType<typeof useTargetReferences>['removeReference']
  review: ReturnType<typeof useWorkbenchReview>
  runQuickAction: ReturnType<typeof useWorkbenchExport>['runQuickAction']
  sceneVersions: ReturnType<typeof useSceneVersions>
  scope: 'scene' | 'project' | 'selection'
  scopeShort: ReturnType<typeof useTimeRangeTarget>['scopeShort']
  selectSideTab: ReturnType<typeof useTargetReferences>['selectSideTab']
  sessionDraft: ReturnType<typeof useSessionDraft>
  setBoundSessionId: React.Dispatch<React.SetStateAction<string | null>>
  setComparison: React.Dispatch<React.SetStateAction<[StageVisual, StageVisual] | null>>
  setComparisonAt: React.Dispatch<React.SetStateAction<{ timeSeconds?: number; bbox?: { x: number; y: number; w: number; h: number } } | null>>
  setConstraints: React.Dispatch<React.SetStateAction<ModificationConstraints>>
  onLeaveEdit: (next: SideTab) => void
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setRealModifyError: React.Dispatch<React.SetStateAction<string>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setResourcePickerOpen: ReturnType<typeof useProjectRender>['setResourcePickerOpen']
  setScope: React.Dispatch<React.SetStateAction<'scene' | 'project' | 'selection'>>
  setSelectedVisual: ReturnType<typeof useVisualSelection>['setSelectedVisual']
  setSideTab: React.Dispatch<React.SetStateAction<SideTab>>
  setTargetReference: ReturnType<typeof useTimeRangeTarget>['setTargetReference']
  setTrayOpen: React.Dispatch<React.SetStateAction<boolean>>
  setWorkbenchDraftText: (text: string) => void
  showPreview: ReturnType<typeof useSubmitQueue>['showPreview']
  sideTab: SideTab
  sourceCreationBusy: boolean
  stage: { visuals: StageVisual[]; hasRun: boolean; lastRunStatus: 'none' | 'running' | 'completed' | 'failed' | 'cancelled' | 'awaiting_info'; requestOnly: boolean }
  stageLead: StageVisual
  startQueued: ReturnType<typeof useSubmitQueue>['startQueued']
  submit: ReturnType<typeof useWorkbenchSubmit>['submit']
  targetEvaluation: ReturnType<typeof useTimelineManifest>['targetEvaluation']
  /** 旧「任务」页签的返回目标；任务页签已并入「版本 → 执行日志」，仅待 Workbench 停传后删除 */
  taskReturnTab: SideTab
  threads: WorkbenchProps['threads']
  toggleReferenceRole: ReturnType<typeof useTargetReferences>['toggleReferenceRole']
  unsavedReplies: { userMessageId: string; reply: string; sessionId: string; requestId?: string }[]
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
}

/**
 * 工作台右栏（控制台）：页签「对话 / 编排 / 文件 / 版本」切换内容，「创作要求」是覆盖在控制台上的抽屉；
 * 场景编辑态下只保留页签，内容区不再渲染（出口是编辑器的「返回工作台」或任一页签）。
 */
export function WorkbenchConsole({ revealVersion, setRevealVersion, sourceHash, collapsed = false, messages, onRevealRound, narrow, onCollapse, currentFilm, frameAction, draftRender = null, dirtyDraft = false, onRequestRestore, adjustPendingConfirm, boundSessionId, cancelQueued, cancelTaskAndHold, chat, clearReferences, constraints, currentProjectRef, currentSceneState, currentSession, defaultTarget, editMode, effectiveTarget, executionPhase, filmProject, focusChatKey, focusFeedback, getRoundOutcome, homeTransfer = null, onHomeTransferConsumed, handleConfirmWholeProject, handleRetrySaveAllReplies, handleRetrySaveReply, locateReference, onAddScopedReferences, onUpdateScopedReference, onNavigate, onSourceReverted, onOpenSettings, onSeekTime, onSelectSession, openReview, openTaskRecords, pendingSubmits, projectId, projectName, projectSessions, projectRecords, projectTask, projectVersion, projectVersionNumber, projectWorkflows, projectRuns, workflow, onOpenWorkflow, onOpenBots, onReferenceAdoption, appendWorkbenchDraftText, range, realModifyBusy, realModifyError, realRenderBusy, renderStartedAt = null, references, remoteCreationBusy, removeReference, review, runQuickAction, sceneVersions, scope, scopeShort, selectSideTab, sessionDraft, setComparison, setComparisonAt, setBoundSessionId, setConstraints, onLeaveEdit, setLoopSpan, setNotice, setRealModifyError, setReferences, setResourcePickerOpen, setScope, setSelectedVisual, setTargetReference, setTrayOpen, setWorkbenchDraftText, showPreview, setSideTab, sideTab, sourceCreationBusy, stage, stageLead, startQueued, submit, targetEvaluation, threads, toggleReferenceRole, unsavedReplies, viewedPreview }: WorkbenchConsoleProps) {
  const activeSession = projectSessions.find((s) => s.id === currentSession?.id) ?? projectSessions[0]
  const consoleRef = useRef<HTMLDivElement>(null)
  const route = consoleRoute(sideTab)
  const [file, setFile] = useState<{ projectId: string; path: string } | null>(null)
  const films = useMemo(() => new Set(sceneVersions.versions.flatMap(item => item.artifactPath ? [item.artifactPath] : [])), [sceneVersions.versions])
  if (file && (sideTab !== 'files' || file.projectId !== projectId)) setFile(null)
  const openProjectFile = useCallback((path: string) => {
    setFile({ projectId, path })
    setSideTab('files')
  }, [projectId, setSideTab])
  const referenceFile = (path: string) => {
    appendWorkbenchDraftText('【项目文件】' + path)
    focusFeedback()
  }
  const openVersion = (version: number) => { setRevealVersion(version); selectSideTab('versions') }
  const openSheet = (section: 'workflow' | 'bots' = 'workflow') => {
    selectSideTab('sheet')
    requestAnimationFrame(() => {
      const target = consoleRef.current?.querySelector<HTMLElement>('[data-section="' + section + '"]')
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: 'start' })
    })
  }
  const showChanges = () => {
    selectSideTab('chat')
    requestAnimationFrame(() => {
      const latest = consoleRef.current?.querySelector<HTMLElement>('.ckp[data-latest] .ckp-link')
      if (!latest) { setNotice('当前对话暂无可定位的检查点。'); return }
      if (latest.getAttribute('aria-expanded') !== 'true') latest.click()
      latest.focus({ preventScroll: true })
      latest.scrollIntoView({ block: 'center' })
    })
  }
  const rounds = messages.filter(message => message.role === 'user')
  return (
    <FilePreviewContext value={openProjectFile}>
    <div id="wb-console" ref={consoleRef} className="open-workbench-conversation" role={narrow && !editMode ? 'dialog' : 'region'} aria-label="工作台控制台" aria-hidden={collapsed || undefined} inert={collapsed || undefined} data-collapsed={collapsed || undefined} onKeyDown={(event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || editMode
        || !narrow || !event.currentTarget.contains(event.target as Node)
        || event.currentTarget.querySelector('.tp-confirm, .tp-pop, [aria-expanded=true][aria-haspopup]')
        || sideTab === 'brief' || (sideTab as string) === 'settings') return
      event.stopPropagation()
      onCollapse()
    }}>
      {/* 标题与页签栏是这一列所有面板共用的底座：
          对话 / 编排 / 文件 / 版本 都在这条页签上，
          切换时只换下面的内容区，导航本身在任何情况下（包括编辑态）均不消失。 */}
      <ConsoleChrome
        sideTab={sideTab}
        editing={editMode}
        onChange={editMode ? onLeaveEdit : selectSideTab}
        trailing={!editMode && (
          <div className="wb-console-head">
            {projectSessions.length > 1 && activeSession && (
              <MenuSelect
                className="wb-console-session-select"
                icon={<UiIcon icon={SemIcons.swap} size="sm" />}
                iconOnly
                label=""
                quiet
                ariaLabel="切换会话"
                align="end"
                value={activeSession.id}
                onChange={(v) => { setBoundSessionId(v); onSelectSession?.(v) }}
                hint={`切换会话 · ${sessionDisplayTitle(activeSession)} · ${sessionTimeFull(activeSession.updatedAt)}`}
                options={projectSessions.map((x) => ({ value: x.id, label: sessionOptionText(x), title: sessionOptionLabel(x, projectName) }))}
              />
            )}
            <HintTooltip label="收起控制台" side="left">
              <Button type="button" size="icon-sm" variant="ghost" className="wb-console-toggle-btn" aria-label="收起控制台" onClick={onCollapse}>
                <UiIcon icon={SemIcons.panelRight} size="md" />
              </Button>
            </HintTooltip>
          </div>
        )}
      />
      {/* 项目要求：项目菜单打开（sideTab 'brief' / 旧 'settings'），居中悬浮弹窗展示 */}
      <BriefDrawer projectId={projectId} review={review}
        open={!editMode && (sideTab === 'brief' || sideTab === 'settings')}
        onClose={() => selectSideTab('chat')} />
      {!editMode && sideTab === 'sheet' && (
        <CreatorSheet key={projectId} projectId={projectId} projectWorkflows={projectWorkflows} projectRuns={projectRuns}
          workflow={workflow} projectVersion={projectVersion} draftRender={draftRender}
          currentSceneState={currentSceneState} dirtyDraft={dirtyDraft} review={review}
          busy={realModifyBusy || realRenderBusy || remoteCreationBusy || sourceCreationBusy}
          onWorkflow={target => target && onOpenWorkflow ? onOpenWorkflow(target) : onNavigate('methods')}
          onOpenBots={onOpenBots} onReferenceAdoption={onReferenceAdoption}
          onFiles={() => selectSideTab('files')} onReference={referenceFile}
          onVersions={openVersion} onCompose={focusFeedback}
          onPick={() => { selectSideTab('chat'); setResourcePickerOpen(true) }} />
      )}
      {!editMode && sideTab === 'files' && (
        <ProjectFilesPanel key={projectId} projectId={projectId} films={films} target={file?.projectId === projectId ? file.path : null}
          onOpen={path => path ? openProjectFile(path) : setFile(null)} onReference={referenceFile} />
      )}
      {!editMode && sideTab === 'chat' && <div className="wb-chat-anchors">
        <RoundMenu rounds={rounds} onRevealRound={onRevealRound} />
        <CreatorCue projectId={projectId} workflow={workflow} onOpen={openSheet} />
      </div>}
      {!editMode && route.tab === 'versions' && (
        <SceneVersionPanel key={projectId} projectId={projectId} projectName={projectName} scene={currentSceneState} versions={sceneVersions}
          history={route.history} onHistory={view => view === 'task' ? openTaskRecords() : selectSideTab('versions')}
          messages={messages} activeSessionId={boundSessionId ?? currentSession?.id ?? null}
          realRenderBusy={realRenderBusy} projectRuns={projectRuns} onOpenBots={onOpenBots} onOpenWorkflow={onOpenWorkflow}
          draftRender={draftRender} onCheckpoints={showChanges} onOpenVersions={openVersion} onRevealRound={onRevealRound}
          onRetryPrompt={prompt => {
            setWorkbenchDraftText(prompt)
            focusFeedback()
            setNotice('已把原话放回输入框，确认后发送即可重试。')
          }}
          viewedVersion={viewedPreview?.origin === 'scene' ? viewedPreview.revision : undefined}
          revealVersion={revealVersion ?? undefined} onRevealed={() => setRevealVersion(null)}
          dirtyDraft={dirtyDraft}
          onRequestRestore={onRequestRestore}
          onNotice={setNotice}
          onView={(visual) => { showPreview(visual); if (narrow) onCollapse() }}
          onCompare={(left, right) => { setSelectedVisual(null); setComparison([left, right]); setComparisonAt(null); setTrayOpen(false) }}
          onClose={() => { selectSideTab('chat'); void sceneVersions.refresh(true) }}/>
      )}
      {!editMode && (
        <RightPanel onBrowseWorkflows={workflow.loading ? undefined : workflow.binding?.workflowId || workflow.error || projectWorkflows.length
                      ? () => openSheet() : () => onNavigate('methods')}
                   projectHasWorkflow={Boolean(workflow.binding?.workflowId || workflow.error || projectWorkflows.length)}
                   stepWorkflow={workflow.binding?.integrationRevision != null}
                   sourceMode={!!filmProject?.ready || projectWorkflows.length > 0 || !currentSceneState?.initialized} realModifyBusy={realModifyBusy || remoteCreationBusy} renderStartedAt={renderStartedAt} realModifyError={realModifyError}
                   projectVersion={projectVersion}
                   projectVersionNumber={projectVersionNumber}
                   projectVersionAuthoritative={projectVersion.authoritative}
                   executionPhase={executionPhase}
                   unsavedReplies={unsavedReplies}
                   onRetrySaveReply={handleRetrySaveReply}
                   onRetrySaveAllReplies={handleRetrySaveAllReplies}
                   onClearRealModifyError={() => setRealModifyError('')}
                   adjustPendingConfirm={adjustPendingConfirm}
                   canConfirmWholeProject={Boolean(adjustPendingConfirm || targetEvaluation.status === 'unsupported_target')}
                   onConfirmWholeProject={handleConfirmWholeProject}
                   getRoundOutcome={getRoundOutcome}
                   onClearRoundOutcome={(userMessageId) => clearRoundOutcome(projectId, boundSessionId, userMessageId)}
                   homeTransfer={homeTransfer}
                   onHomeTransferConsumed={onHomeTransferConsumed}
                   currentSession={currentSession}
                   /* 工程任务（改工程/渲染/工作流/远程）不能用会话流停止，
                      单独传下去，让输入框只在「确实能停」时显示停止键。 */
                   engineeringBusy={realModifyBusy || realRenderBusy || remoteCreationBusy || sourceCreationBusy}
                   onNotice={setNotice}
                   onSourceReverted={onSourceReverted}
                   onRetryMessages={(sid) => void threads?.loadMessages(sid, { force: true })}
                   isSessionLoading={currentSession && threads ? threads.isSessionLoadingMessages(currentSession.id) : false}
                   chat={chat} sideTab={sideTab} setSideTab={selectSideTab}
                   focusChatKey={focusChatKey}
                   scope={scope}
                   scopeShort={scopeShort} projectId={projectId} target={effectiveTarget} preview={viewedPreview ?? stageLead}
                   stageLead={stageLead}
                   sessionDraft={sessionDraft}
                   onRestoreVersion={(ver) => {
                     if (onRequestRestore) onRequestRestore(ver)
                     else void sceneVersions.restore(ver, currentSceneState?.version || undefined)
                   }}
                   onViewLead={() => showPreview(stageLead)}
                   rangeSpan={range.active && range.span ? range.span : null}
                   onOpenTask={openTaskRecords}
                   constraints={constraints} setConstraints={setConstraints}
                   activeTask={projectTask?.task ?? null} cancelTask={cancelTaskAndHold}
                   records={projectRecords} onSubmit={(prompt, options) => submit(prompt, undefined, options)} onQuickAction={runQuickAction}
                   pending={pendingSubmits} onStartQueued={startQueued} onCancelQueued={cancelQueued}
                   onNavigate={onNavigate}
                   onOpenSettings={onOpenSettings}
                   references={references} onRemoveReference={removeReference}
                   onLocateReference={(ref) => { locateReference(ref); if (narrow && ref.kind === 'preview') onCollapse() }} onToggleReferenceRole={toggleReferenceRole}
                   onClearReferences={clearReferences}
                   onAddReferences={(refs, uploadScope) => {
                     if (onAddScopedReferences) onAddScopedReferences(refs, uploadScope)
                     else setReferences((old) => [...old, ...refs.filter((ref) => !old.some((o) => o.id === ref.id))])
                   }}
                   onUpdateReference={(ref, uploadScope) => {
                     if (onUpdateScopedReference) onUpdateScopedReference(ref, uploadScope)
                     else setReferences((old) => old.map((o) => (o.id === ref.id ? ref : o)))
                   }}
                   onResumeDraft={threads && projectId && currentSession ? async () => {
                     const panel = consoleRef.current
                     const stillHere = () => panel?.isConnected && panel.querySelector('.fw-panel')?.getAttribute('data-session-id') === currentSession.id
                     const [original, history] = await Promise.all(['prompt.original.md', 'corrections.md'].map(
                       name => readProjectText(projectId, name).catch(() => null)))
                     if (!stillHere()) return
                     const text = recoveryText(messages, sourceHash, currentFilm?.duration, {
                       original: original || review.original,
                       corrections: [...parseCorrections(history ?? ''), ...review.corrections].map(c => c.text),
                       keepNotes: review.keepNotes,
                     })
                     if (!text) { setNotice('原要求尚未加载，请稍后重试。'); return }
                     const { session, error } = await threads.create({ projectId, projectSetup: 'create' })
                     if (error || !session || session.projectId !== projectId) {
                       setNotice(error || '未能建立新会话，原会话仍保留。')
                       return
                     }
                     setSessionDraft(projectId, session.id, { text })
                     if (!stillHere()) return
                     setBoundSessionId(session.id)
                     onSelectSession?.(session.id)
                     setNotice('已整理续做草稿。可切换引擎，附件和画面选区请按需重新添加。')
                   } : undefined}
                   onStartBrief={text => {
                     setWorkbenchDraftText(text)
                     focusFeedback()
                   }}
                   onOpenResourcePicker={() => setResourcePickerOpen(true)} onScopeChange={(next) => { setScope(next); setTargetReference(next === 'project' ? currentProjectRef : defaultTarget) }}
                   onResumeRequest={(request) => {
                     setReferences(structuredClone(request.references ?? [])); setConstraints(structuredClone(request.constraints)); setScope(request.scope); setWorkbenchDraftText(request.prompt); focusFeedback()
                   }} onOpenReview={openReview} keepNotes={review.keepNotes}
                   onCompareVersions={(before, after) => {
                     setComparison([before, after]); setComparisonAt(null); setTrayOpen(false)
                   }}
                   onShowPreview={(visual) => { showPreview(visual); if (narrow) onCollapse() }}
                   onSeekTime={onSeekTime ? (seconds) => { onSeekTime(seconds); if (narrow) onCollapse() } : undefined}
                   versionVisuals={stage.visuals.filter((x) => x.origin === 'scene')}
                   messages={messages}
                   currentFilm={currentFilm}
                   frameAction={frameAction}
                   draftRender={draftRender}
                   onClearRange={() => { range.reset(); setLoopSpan(false) }}
                   onResetScope={() => { setScope('project'); setTargetReference(currentProjectRef) }}
                   onPersistSteerMessage={threads ? async (sid, text, idempotencyKey) => {
                     const saved = await threads.sendMessage(sid, text, { idempotencyKey })
                     chat.appendMessage(saved)
                   } : undefined}
        />
      )}
    </div>
    </FilePreviewContext>
  )
}
