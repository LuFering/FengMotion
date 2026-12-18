import type * as React from 'react'
import { ConsoleChrome } from '@/features/workbench/components/ConsoleChrome'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Button } from '@/shared/ui/button'
import { ArrowUpRight } from '@untitledui/icons'
import { sessionDisplayTitle, sessionOptionLabel, sessionOptionText, sessionTimeFull } from '@/features/chat/model/sessionDisplay'
import { SceneVersionPanel } from '@/features/workbench/components/SceneVersionPanel'
import { BriefDrawer } from '@/features/workbench/components/console/BriefDrawer'
import { RecordPanel } from '@/features/workbench/components/console/RecordPanel'
import { RightPanel } from '@/features/workbench/components/RightPanel'
import { clearRoundOutcome } from '@/features/chat/model/roundOutcomes'
import { useTimelineManifest } from '@/features/workbench/hooks/modify-target/useTimelineManifest'
import { useSubmitQueue } from '@/features/workbench/hooks/submit/useSubmitQueue'
import { useWorkbenchSubmit } from '@/features/workbench/hooks/submit/useWorkbenchSubmit'
import { useTargetReferences } from '@/features/workbench/hooks/modify-target/useTargetReferences'
import { useTimeRangeTarget } from '@/features/workbench/hooks/modify-target/useTimeRangeTarget'
import { useProjectRender } from '@/features/workbench/hooks/stage/useProjectRender'
import { useUnsavedReplies } from '@/features/workbench/hooks/session/useUnsavedReplies'
import { useVisualSelection } from '@/features/workbench/hooks/stage/useVisualSelection'
import { useStageTimeRange } from '@/features/workbench/components/StageTimeRange'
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
import type { WorkflowDef } from '@/features/workflow/services/workflowService'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface WorkbenchConsoleProps {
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
  handleConfirmWholeProject: ReturnType<typeof useWorkbenchSubmit>['handleConfirmWholeProject']
  handleRetrySaveAllReplies: ReturnType<typeof useUnsavedReplies>['handleRetrySaveAllReplies']
  handleRetrySaveReply: ReturnType<typeof useUnsavedReplies>['handleRetrySaveReply']
  locateReference: ReturnType<typeof useTargetReferences>['locateReference']
  onNavigate: WorkbenchProps['onNavigate']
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
  range: ReturnType<typeof useStageTimeRange>
  realModifyBusy: boolean
  realModifyError: string
  realRenderBusy: ReturnType<typeof useProjectRender>['realRenderBusy']
  /** 工作稿有未出片改动时的出片入口（与顶栏「出片」同一份）；左栏修改轮结尾用 */
  draftRender?: { dirty: boolean; busy: boolean; onRender: () => void } | null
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
  setEditMode: React.Dispatch<React.SetStateAction<boolean>>
  setLoopSpan: React.Dispatch<React.SetStateAction<boolean>>
  setNotice: React.Dispatch<React.SetStateAction<string>>
  setRealModifyError: React.Dispatch<React.SetStateAction<string>>
  setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>>
  setResourcePickerOpen: ReturnType<typeof useProjectRender>['setResourcePickerOpen']
  setScope: React.Dispatch<React.SetStateAction<'scene' | 'project' | 'selection'>>
  setSelectedArtifactId: React.Dispatch<React.SetStateAction<string | null>>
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
  taskReturnTab: SideTab
  threads: WorkbenchProps['threads']
  toggleReferenceRole: ReturnType<typeof useTargetReferences>['toggleReferenceRole']
  unsavedReplies: { userMessageId: string; reply: string; sessionId: string; requestId?: string }[]
  viewedPreview: ReturnType<typeof useVisualSelection>['viewedPreview']
}

/**
 * 工作台左栏（控制台）：页签「对话 / 版本 / 记录」切换内容，「创作要求」是覆盖在左栏上的抽屉；
 * 场景编辑态下只保留页签，内容区不再渲染（出口是编辑器的「返回工作台」或任一页签）。
 */
export function WorkbenchConsole({ draftRender = null, adjustPendingConfirm, boundSessionId, cancelQueued, cancelTaskAndHold, chat, clearReferences, constraints, currentProjectRef, currentSceneState, currentSession, defaultTarget, editMode, effectiveTarget, executionPhase, filmProject, focusChatKey, focusFeedback, getRoundOutcome, handleConfirmWholeProject, handleRetrySaveAllReplies, handleRetrySaveReply, locateReference, onNavigate, onSelectSession, openReview, openTaskRecords, pendingSubmits, projectId, projectName, projectSessions, projectRecords, projectTask, projectVersion, projectVersionNumber, projectWorkflows, range, realModifyBusy, realModifyError, realRenderBusy, references, remoteCreationBusy, removeReference, review, runQuickAction, sceneVersions, scope, scopeShort, selectSideTab, sessionDraft, setComparison, setComparisonAt, setBoundSessionId, setConstraints, setEditMode, setLoopSpan, setNotice, setRealModifyError, setReferences, setResourcePickerOpen, setScope, setSelectedArtifactId, setSelectedVisual, setSideTab, setTargetReference, setTrayOpen, setWorkbenchDraftText, showPreview, sideTab, sourceCreationBusy, stage, stageLead, startQueued, submit, targetEvaluation, taskReturnTab, threads, toggleReferenceRole, unsavedReplies, viewedPreview }: WorkbenchConsoleProps) {
  const activeSession = projectSessions.find((s) => s.id === currentSession?.id) ?? projectSessions[0]
  return (
    <div className="open-workbench-conversation">
      {/* 标题与页签栏是这一列所有面板共用的底座：
          对话 / 版本 / 记录 都在这条页签上，
          切换时只换下面的内容区，导航本身在任何情况下（包括编辑态）均不消失。 */}
      <ConsoleChrome
        sideTab={sideTab}
        editing={editMode}
        onChange={(next) => { if (editMode) setEditMode(false); selectSideTab(next) }}
        trailing={!editMode && (
          <div className="wb-console-head">
            {projectSessions.length > 1 && activeSession && <MenuSelect
              className="wb-console-session-select"
              label=""
              quiet
              ariaLabel="切换会话"
              align="end"
              value={activeSession.id}
              onChange={(v) => { setBoundSessionId(v); onSelectSession?.(v) }}
              title={`${sessionDisplayTitle(activeSession)} · ${sessionTimeFull(activeSession.updatedAt)}`}
              options={projectSessions.map((x) => ({ value: x.id, label: sessionOptionText(x), title: sessionOptionLabel(x, projectName) }))}
            />}
            <Button size="icon-sm" variant="ghost" aria-label="打开完整对话" title="打开完整对话" onClick={() => onNavigate('conversation')}>
              <ArrowUpRight size={16} />
            </Button>
          </div>
        )}
      />
      {/* 创作要求：项目菜单打开（sideTab 'brief' / 旧 'settings'），抽屉覆盖在左栏上，下面仍是对话 */}
      <BriefDrawer projectId={projectId} review={review}
        open={!editMode && (sideTab === 'brief' || (sideTab as string) === 'settings')}
        onClose={() => selectSideTab('chat')} />
      {/* 编辑态：控制台只留上面的页签；场景对象与属性在右侧编辑器里，出口是编辑器的「返回工作台」或任一页签。 */}
      {editMode ? null : sideTab === 'versions' ? (
        <SceneVersionPanel projectId={projectId} scene={currentSceneState} versions={sceneVersions}
          viewedVersion={viewedPreview?.origin === 'scene' ? viewedPreview.revision : undefined}
          onView={(visual) => showPreview(visual)}
          onCompare={(left, right) => { setEditMode(false); setSelectedArtifactId(null); setSelectedVisual(null); setComparison([left, right]); setComparisonAt(null); setTrayOpen(false) }}
          onClose={() => { selectSideTab('chat'); void sceneVersions.refresh(true) }}/>
      ) : sideTab === 'task' || sideTab === 'review' ? (
        /* 记录：创作任务 + 出片任务（后端真实列表），出了版本的挂审阅状态 */
        <RecordPanel projectId={projectId} onShowVersion={(v) => {
          const visual = stage.visuals.find((x) => x.origin === 'scene' && x.revision === v)
          if (visual) showPreview(visual)
        }} />
      ) : (
        <RightPanel sourceMode={!!filmProject?.ready || projectWorkflows.length > 0 || !currentSceneState?.initialized} realModifyBusy={realModifyBusy || realRenderBusy || remoteCreationBusy} realModifyError={realModifyError}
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
                   currentSession={currentSession}
                   /* 工程任务（改工程/渲染/工作流/远程）不能用会话流停止，
                      单独传下去，让输入框只在「确实能停」时显示停止键。 */
                   engineeringBusy={realModifyBusy || realRenderBusy || remoteCreationBusy || sourceCreationBusy}
                   onNotice={setNotice}
                   onRetryMessages={(sid) => void threads?.loadMessages(sid, { force: true })}
                   isSessionLoading={currentSession && threads ? threads.isSessionLoadingMessages(currentSession.id) : false}
                   chat={chat} sideTab={sideTab} setSideTab={selectSideTab}
                   focusChatKey={focusChatKey}
                   scope={scope}
                   scopeShort={scopeShort} projectId={projectId} target={effectiveTarget} preview={viewedPreview ?? stageLead}
                   stageLead={stageLead}
                   sessionDraft={sessionDraft}
                   onRestoreVersion={(ver) => void sceneVersions.restore(ver)}
                   onViewLead={() => showPreview(stageLead)}
                   rangeSpan={range.active && range.span ? range.span : null}
                   onOpenTask={openTaskRecords}
                   onBackFromTask={() => { setEditMode(false); setSideTab(taskReturnTab) }}
                   constraints={constraints} setConstraints={setConstraints}
                   activeTask={projectTask?.task ?? null} cancelTask={cancelTaskAndHold}
                   records={projectRecords} onSubmit={submit} onQuickAction={runQuickAction}
                   pending={pendingSubmits} onStartQueued={startQueued} onCancelQueued={cancelQueued}
                   onNavigate={onNavigate}
                   references={references} onRemoveReference={removeReference}
                   onLocateReference={locateReference} onToggleReferenceRole={toggleReferenceRole}
                   onClearReferences={clearReferences}
                   onAddReferences={(refs) => setReferences((old) => [...old, ...refs.filter((ref) => !old.some((o) => o.id === ref.id))])}
                   onUpdateReference={(ref) => setReferences((old) => old.map((o) => (o.id === ref.id ? ref : o)))}
                   onOpenResourcePicker={() => setResourcePickerOpen(true)} onScopeChange={(next) => { setScope(next); setTargetReference(next === 'project' ? currentProjectRef : defaultTarget) }}
                   onResumeRequest={(request) => {
                     setReferences(structuredClone(request.references ?? [])); setConstraints(structuredClone(request.constraints)); setScope(request.scope); setWorkbenchDraftText(request.prompt); focusFeedback()
                   }} onOpenReview={openReview} keepNotes={review.keepNotes}
                   onCompareVersions={(before, after) => {
                     setEditMode(false); setSelectedArtifactId(null); setComparison([before, after]); setTrayOpen(false)
                   }}
                   onShowPreview={(visual) => showPreview(visual)}
                   versionVisuals={stage.visuals.filter((x) => x.origin === 'scene')}
                   draftRender={draftRender}
                   onClearRange={() => { range.reset(); setLoopSpan(false) }}
                   onResetScope={() => { setScope('project'); setTargetReference(currentProjectRef) }}
        />
      )}
    </div>
  )
}
