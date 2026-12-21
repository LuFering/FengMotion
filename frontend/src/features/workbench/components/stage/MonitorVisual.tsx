import { MonitorMediaPreview } from '@/features/workbench/components/MonitorZones'
import { StageFrame } from '@/features/workbench/components/StageFrame'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { MonitorOverlayGuides } from '@/features/workbench/components/MonitorOverlayGuides'
import { MonitorStageEmpty, type ProgressFrameGalleryItem } from '@/features/workbench/components/MonitorStageEmpty'
import type { ActiveCreationLiveActivity } from '@/features/workbench/hooks/stage/useActiveCreation'
import { ElementLayer } from '@/features/workbench/components/stage/ElementLayer'
import { LiveStage } from '@/features/workbench/components/stage/LiveStage'
import { ElementInspectorPopover } from '@/features/workbench/components/stage/ElementInspectorPopover'
import type { WorkbenchMonitorProps } from '@/features/workbench/components/stage/WorkbenchMonitor'
import { monitorNoticePlacement } from '@/features/workbench/model/monitorNotice'
import { liveIssue, type LiveStageMode } from '@/features/workbench/model/liveFallback'
import { Button } from '@/shared/ui/button'

export interface MonitorVisualProps {
  framing?: WorkbenchMonitorProps['framing']
  projectName: string
  inspector: WorkbenchMonitorProps['inspector']
  live: WorkbenchMonitorProps['live']
  /** 画面来源判定（与时间线同源，见 model/liveFallback.ts） */
  liveStage: LiveStageMode
  /** 制作中最近一次自检帧（N-FE-B）：还没有画面时铺进空态 */
  progressFrame?: { url: string; caption: string } | null
  /** 制作中本轮产出的过程画廊（最新在前） */
  progressFrames?: ProgressFrameGalleryItem[]
  /** 制作中实时过程动态（思考 / 工具调用 / 最新阶段说明） */
  liveActivity?: ActiveCreationLiveActivity | null
  /** 当前项目是否存在运行中的共享创作任务（包含从对话页发起的任务） */
  creationRunning?: boolean
  /** 制作中产出新过程图时，用户是否主动切回查看旧实时预览 */
  preferLiveWhileMaking?: boolean
  /** 切换「制作过程画廊 / 旧实时预览」视图 */
  onPreferLiveWhileMaking?: (prefer: boolean) => void
  /** 制作开始时间（毫秒），用于在工作台实时计时 */
  runStartedAt?: number | null
  /** 上一轮停在样图确认点：画面区直接放大 */
  awaitingSketch?: import('@/features/workbench/hooks/stage/useAwaitingSketch').AwaitingSketch | null
  onChooseSketch?: (sketch: import('@/features/workbench/hooks/stage/useAwaitingSketch').AwaitingSketch) => void
  onOtherDirection?: () => void
  /** 实时预览在工程 meta 到达前的画幅（宽 / 高，取当前这一版成片；N-FE-B） */
  liveFallbackRatio?: number | null
  askAiLive: WorkbenchMonitorProps['askAiLive']
  workbenchBusy: WorkbenchMonitorProps['workbenchBusy']
  agentReply: WorkbenchMonitorProps['agentReply']
  awaitingActive: WorkbenchMonitorProps['awaitingActive']
  backendCapability: WorkbenchMonitorProps['backendCapability']
  chat: WorkbenchMonitorProps['chat']
  filmProject: WorkbenchMonitorProps['filmProject']
  filmRenderError: WorkbenchMonitorProps['filmRenderError']
  focusFeedback: WorkbenchMonitorProps['focusFeedback']
  liveTask: WorkbenchMonitorProps['liveTask']
  loopSpan: WorkbenchMonitorProps['loopSpan']
  notice: WorkbenchMonitorProps['notice']
  openEdit: WorkbenchMonitorProps['openEdit']
  openReview: WorkbenchMonitorProps['openReview']
  overlayGuides: WorkbenchMonitorProps['overlayGuides']
  previewLocation: WorkbenchMonitorProps['previewLocation']
  previewMediaRef: WorkbenchMonitorProps['previewMediaRef']
  previewTime: WorkbenchMonitorProps['previewTime']
  projectTask: WorkbenchMonitorProps['projectTask']
  range: WorkbenchMonitorProps['range']
  realModifyBusy: WorkbenchMonitorProps['realModifyBusy']
  realRenderBusy: WorkbenchMonitorProps['realRenderBusy']
  remoteCreationBusy: WorkbenchMonitorProps['remoteCreationBusy']
  retryBackendCapability: WorkbenchMonitorProps['retryBackendCapability']
  review: WorkbenchMonitorProps['review']
  selectedVisual: WorkbenchMonitorProps['selectedVisual']
  setAgentReply: WorkbenchMonitorProps['setAgentReply']
  setBottomTab: WorkbenchMonitorProps['setBottomTab']
  setFilmRenderError: WorkbenchMonitorProps['setFilmRenderError']
  setNotice: WorkbenchMonitorProps['setNotice']
  setPreviewDuration: WorkbenchMonitorProps['setPreviewDuration']
  setPreviewFailed: WorkbenchMonitorProps['setPreviewFailed']
  setPreviewReady: WorkbenchMonitorProps['setPreviewReady']
  setPreviewTime: WorkbenchMonitorProps['setPreviewTime']
  setTrayOpen: WorkbenchMonitorProps['setTrayOpen']
  setUsedResources: WorkbenchMonitorProps['setUsedResources']
  sourceCreationBusy: WorkbenchMonitorProps['sourceCreationBusy']
  stage: WorkbenchMonitorProps['stage']
  stageLead: WorkbenchMonitorProps['stageLead']
  stageLive: WorkbenchMonitorProps['stageLive']
  stageRef: WorkbenchMonitorProps['stageRef']
  submitProjectRender: WorkbenchMonitorProps['submitProjectRender']
  submitRealModify: WorkbenchMonitorProps['submitRealModify']
  timelineFps: WorkbenchMonitorProps['timelineFps']
  usedResources: WorkbenchMonitorProps['usedResources']
  viewedPreview: WorkbenchMonitorProps['viewedPreview']
}

/**
 * 监看器的画面区：播放选中的素材或当前查看的预览（含框选区域与辅助线），没有画面时显示开始制作的引导；
 * 下方附带本次使用的资源、本轮说明、渲染失败和后端能力不足等提示。
 */
export function MonitorVisual({ framing, projectName, inspector, live, liveStage, progressFrame, progressFrames, liveActivity, creationRunning, preferLiveWhileMaking, onPreferLiveWhileMaking, runStartedAt, awaitingSketch = null, onChooseSketch, onOtherDirection, liveFallbackRatio, askAiLive, workbenchBusy, awaitingActive, backendCapability, chat, filmProject, focusFeedback, liveTask, loopSpan, notice, openEdit, openReview, overlayGuides, previewLocation, previewMediaRef, previewTime, projectTask, range, realModifyBusy, realRenderBusy, remoteCreationBusy, retryBackendCapability, review, selectedVisual, setBottomTab, setNotice, setPreviewDuration, setPreviewFailed, setPreviewReady, setPreviewTime, setTrayOpen, setUsedResources, sourceCreationBusy, stage, stageLive, stageRef, submitProjectRender, submitRealModify, timelineFps, usedResources, viewedPreview }: MonitorVisualProps) {
  /* 待命：实时画面没就绪或运行出错，前台放这一版成片；实时画面留在原位透明加载，就绪 / 修好后自动切回（见 model/liveFallback.ts） */
  const standby = liveStage === 'standby'
  const issue = liveIssue(live, liveStage)
  /* 工作流记录可能仍是 none / awaiting_info，真实创作由独立任务轮询驱动（包含从对话页发起的共享创作任务）。 */
  const realRunning = Boolean(liveTask && !projectTask?.task.mock) || Boolean(creationRunning) || sourceCreationBusy || remoteCreationBusy || realRenderBusy || realModifyBusy || Boolean(progressFrame)
  /* 当旧的实时草稿（如听歌看板）正开着、而新一轮制作已产出真实新过程图（如 styles/*.png）时，
     默认将舞台前台自动切为本轮过程画廊，同时保留一键切回实时预览的按钮，避免工作台死停在旧画面上。 */
  const showMakingStage = Boolean(realRunning && progressFrame && !preferLiveWhileMaking && !viewedPreview && !selectedVisual && liveStage === 'live')
  const liveHidden = standby || showMakingStage
  return (
    <div className="fw-mon-visual" data-live-standby={liveHidden || undefined}>
      {/* 属性小窗挂到 body 上；放在画面框外面，React 事件沿组件树冒泡时不会被当成点画面 */}
      {viewedPreview && liveStage !== 'live' && <ElementInspectorPopover inspector={inspector} fps={timelineFps || 30} />}
      {/* 实时画面（Live-First）：只要工程源码就绪（即使尚无成片 MP4）即运行源码实时播放；切换过程画廊时不重载 iframe */}
      {live && (viewedPreview || liveStage === 'live') && (
        <div className="fw-stage fw-stage-frame fw-stage-live" ref={liveHidden ? undefined : stageRef}
             data-standby={liveHidden || undefined} aria-hidden={liveHidden || undefined} inert={liveHidden}>
          <LiveStage live={live} onAskAi={askAiLive} busy={workbenchBusy} fallbackRatio={liveFallbackRatio}
                     onRender={() => void submitProjectRender()} renderBusy={realRenderBusy || realModifyBusy} />
        </div>
      )}
      {live && (viewedPreview || liveStage === 'live') && !liveHidden ? null : selectedVisual && !viewedPreview && !showMakingStage ? (
        <MonitorMediaPreview key={selectedVisual.id} item={selectedVisual} />
      ) : viewedPreview && !showMakingStage ? (
        /* 这次制作做出来的那一档画面（测试帧 / 试片 / 粗略整片 / 整片）。
           只放画面本身：档位、名字和「这是哪次运行」都在上方的工具条与缩略入口里。 */
        <div className="fw-stage fw-stage-frame" ref={stageRef}
             /* 点选 / 框选在捕获阶段截下，播放器自己的控件不受影响（见 useElementInspector） */
             {...inspector.handlers}
             data-el-pick={inspector.enabled || undefined}
             data-el-hover={inspector.hovered ? '' : undefined}>
          <StageFrame key={viewedPreview.id} visual={viewedPreview} mediaRef={previewMediaRef} onTime={setPreviewTime} currentTime={previewTime} onReady={(ready) => {
            setPreviewReady(ready)
            if (ready) setPreviewFailed(false)
          }} onFailed={setPreviewFailed} onDuration={setPreviewDuration} loopSpan={loopSpan ? range.span : null} location={previewLocation}/>
          {/* 有画面时 notice 只在这里显示，底部状态条不再重复（判定见 model/monitorNotice.ts） */}
          {notice && monitorNoticePlacement(true, liveStage === 'live') === 'inline' && (
            <button type="button" className="fw-mon-notice-inline" onClick={() => setNotice('')}>
              {notice}<UiIcon icon={SemIcons.close} className="ml-1 inline size-3" />
            </button>
          )}
          {/* 画面元素标注：可点选元素的描边、选中框、落点与框选 */}
          <ElementLayer inspector={inspector} />
          {/* 辅助查看覆盖层（紧密贴合真实画面矩形，无画面不猜数值） */}
          <MonitorOverlayGuides
            mediaRef={previewMediaRef}
            overlayGuides={overlayGuides}
            fps={timelineFps}
          />
        </div>
      ) : (
        <div className="wb-making-stage-wrap">
          {showMakingStage && onPreferLiveWhileMaking ? (
            <button
              type="button"
              className="wb-making-stage-switch"
              onClick={() => onPreferLiveWhileMaking(true)}
            >
              切回实时预览
            </button>
          ) : null}
          <MonitorStageEmpty framing={framing} projectName={projectName} awaitingSketch={awaitingSketch} onChooseSketch={onChooseSketch} onOtherDirection={onOtherDirection} stage={awaitingActive && !stageLive && !realRunning ? { ...stage, lastRunStatus: 'awaiting_info' } : stage} realRunning={realRunning} progressFrame={progressFrame} progressFrames={progressFrames} liveActivity={liveActivity} runStartedAt={runStartedAt} brief={review.brief.original} correctionCount={review.corrections.length}
                             onDiscuss={() => openReview('brief')} onEdit={openEdit}
                             onRealRender={() => void (filmProject?.ready ? submitProjectRender() : awaitingActive ? focusFeedback() : submitRealModify(review.brief.original || chat.draft))} realRenderBusy={realRenderBusy || realModifyBusy || remoteCreationBusy}
                             renderTargetLabel={filmProject?.ready ? '渲染项目工程' : awaitingActive ? '补充制作要求' : '开始制作'}
                             onOpenExecution={() => { setBottomTab('activity'); setTrayOpen(true) }} />
        </div>
      )}
      {/* 正在查看历史成片、素材或手动切回旧实时预览时，右下角持续浮出本轮最新过程图，支持一键展开回主舞台。 */}
      {realRunning && progressFrame && !showMakingStage && (viewedPreview || selectedVisual || liveStage === 'live') ? (
        <details className="wb-making-preview">
          <summary aria-label="查看正在制作的画面">
            <img src={progressFrame.url} alt="" draggable={false} />
            <span>
              正在制作的画面
              <small>{progressFrame.caption}</small>
            </span>
            {liveStage === 'live' && !viewedPreview && !selectedVisual && onPreferLiveWhileMaking ? (
              <button
                type="button"
                className="wb-making-preview-expand"
                onClick={(ev) => { ev.preventDefault(); onPreferLiveWhileMaking(false) }}
              >
                全屏查看
              </button>
            ) : null}
          </summary>
          <div className="wb-making-preview-image"><img src={progressFrame.url} alt="本轮最新制作画面，还未出片" draggable={false} /></div>
        </details>
      ) : null}
      {/* 实时预览出错：画面下方一条，不遮画面；详细报错放进 title，悬停可见 */}
      {issue && viewedPreview && (
        <div className="fw-live-issue" role="alert" title={issue.detail}>
          <UiIcon icon={SemIcons.error} size="xs" />
          <span className="fw-live-issue-kind">{issue.kind}</span>
          {issue.note && <span className="fw-live-issue-note">· {issue.note}</span>}
          <span className="fw-live-issue-detail">{issue.detail}</span>
          <Button type="button" size="xs" variant="secondary" disabled={workbenchBusy}
                  onClick={() => void askAiLive(`工程源码${issue.kind === '编译失败' ? '编译失败' : '画面运行出错'}，请修复，不要改动其他画面：\n${issue.detail}`)}>
            交给 AI 修复
          </Button>
        </div>
      )}
      {usedResources.length > 0 && (
      <div className="fw-mon-notice" role="status">
        <strong>本次交给 agent 的资源：</strong>
        {usedResources.map((r) => {
          const where = r.kind === 'reference' && r.startMs != null && r.endMs != null
            ? ` · ${(r.startMs / 1000).toFixed(1)}s–${(r.endMs / 1000).toFixed(1)}s`
            : ''
          return <span key={`${r.kind}:${r.id}`}>{r.label}（{r.usage}{where}） </span>
        })}
        <button type="button" onClick={() => setUsedResources([])} aria-label="关闭"><UiIcon icon={SemIcons.close} className="ml-1 inline size-3" /></button>
      </div>
      )}
      {/* agent 这轮说了什么，左侧对话里已经有了（appendMessage / 恢复时写入）。
        这里只在对话尚未收到这条回复时才补一条 —— 两处同时显示同一句话，
        等于把同一条信息说两遍，还把画面区往下挤。 */}
      {/* 「本轮说明」浮条已删（R5-F2）：本轮说了什么只在左栏对话里，画面上不重复、不压画面。
          渲染失败改由画面外顶边的状态行报（MonitorStatusLine），这里不再单独一条 */}
      {/* 后端能力探测失败：说清缺的是什么，并给一个重新检测的入口 ——
        否则后端在打开项目之后才启动，界面会一直停在不可用状态。 */}
      {backendCapability.status === 'connection_error' && (
      <div className="fw-mon-notice" role="alert" title={backendCapability.error || undefined}>
        连不上本地服务，暂时不能在画面上圈选或按时间段修改。
        <button
          type="button"
          className="ml-1.5 underline"
          onClick={retryBackendCapability}
        >
          重新检测
        </button>
      </div>
      )}
      {/* 能力不全：只说用户能感知的那件事；缺了哪些接口放进 title，排查时悬停可见，不当正文念给用户 */}
      {(viewedPreview || liveStage === 'live') && backendCapability.status === 'unsupported' && (
      <div className="fw-mon-notice" role="status"
           title={[...(backendCapability.missingForImage ?? []), ...(backendCapability.missingForSpan ?? [])].join('、') || undefined}>
        {!backendCapability.imageSupported && !backendCapability.spanSupported
          ? '当前服务版本还不支持在画面上圈选或按时间段修改。'
          : !backendCapability.imageSupported
            ? '当前服务版本还不支持在画面上圈选修改。'
            : '当前服务版本还不支持按时间段修改。'}
        <button type="button" className="ml-1.5 underline" onClick={retryBackendCapability}>重新检测</button>
      </div>
      )}
    </div>
  )
}
