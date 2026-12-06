import React, { useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Edit05 } from '@untitledui/icons'
/* 通用图标（下载、信息）用 lucide；media-icons 只留给截帧、引用帧、对比这类媒体语义（第三轮统一）。 */
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { MediaIcon } from '@/shared/icons/MediaIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionStanding, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import '@/features/workbench/styles/workbench-topbar.css'
import { TopBarInfoContent } from '@/features/workbench/components/topbar/TopBarInfoContent'
import { TopBarIconButton } from '@/features/workbench/components/topbar/TopBarIconButton'
import { TopBarTools } from '@/features/workbench/components/topbar/TopBarTools'
import { TopBarElements } from '@/features/workbench/components/topbar/TopBarElements'
import { TopBarLiveToggle } from '@/features/workbench/components/topbar/TopBarLiveToggle'
import type { ElementInspector } from '@/features/workbench/hooks/stage/useElementInspector'
import { TopBarVersionMenu } from '@/features/workbench/components/topbar/TopBarVersionMenu'

/** 顶栏宽度低于这个值就进入紧凑模式（对比、导出收进「更多」） */
const COMPACT_BELOW = 600
/** 低于这个宽度文字按钮只留图标（窗口 1100–1279，控制台 360） */
const ICON_ONLY_BELOW = 820
const EXPORT_DISABLED = '这次制作还没有产出整片，没有可导出的文件'
/** 快捷键表：只列真的接上了的 */
const SHORTCUTS: [string[], string][] = [
  [['空格'], '播放 / 暂停'],
  [['Esc'], '取消选择 / 退出对比'],
  [['←', '→'], '逐帧（时间线获得焦点时）'],
  [['[', ']'], '上一个 / 下一个切点'],
  [['I', 'O'], '设选区起点 / 终点'],
  [['/'], '在轨道上找元素'],
  [['+', '−', '0'], '放大 / 缩小 / 适应整片'],
  [['Shift'], '拖动时不吸附切点'],
]

export interface OverlayGuidesState {
  safeArea: boolean
  thirds: boolean
  mediaFacts: boolean
}

export interface WorkbenchTopBarProps {
  viewedPreview: StageVisual | null
  /**
   * 最新可交付整片：导出只认它，「最新 vN」也只报它（编辑器试片也带 revision，不能混进来）。
   */
  deliverableLead?: StageVisual | null
  /** 当前工程版本号（后端权威，可能没有对应的渲染画面） */
  projectVersionNumber?: number | null
  /** 这个工程版本号是否权威（后端明确返回）；非权威时不得无条件标「最新」 */
  projectVersionAuthoritative?: boolean
  /** 当前工程版本对应的那条画面；「回到最新版本」只能跳到它 */
  projectVersionVisual?: StageVisual | null
  availableVisuals: StageVisual[]
  previewReady: boolean
  /** 正在显示实时画面（运行工程源码）：存帧不可用，要说明原因 */
  liveFrame?: boolean
  comparison: [StageVisual, StageVisual] | null
  comparablePair: [StageVisual, StageVisual] | null
  /** 画面元素编辑：顶栏的「元素」列表从这里读 */
  elementInspector: ElementInspector
  /** 「实时 | 成片」切换的状态 */
  live: { on: boolean; available: boolean; status: 'off' | 'starting' | 'ready' | 'unavailable'; message: string; onChange: (on: boolean) => void }
  onReferenceFrame: () => void
  /** 截帧进行中（实时画面要等预览窗口回话） */
  capturing?: boolean
  /** 框选：给出操作说明并暂停（拖拽即框选） */
  onRegionHint: () => void
  onSaveFrame: () => void
  overlayGuides: OverlayGuidesState
  onToggleOverlayGuide: (key: keyof OverlayGuidesState) => void
  /** 用户显式进入的沉浸全屏（与控制台开合无关） */
  immersive: boolean
  onToggleImmersive: () => void
  onStartCompare: () => void
  onCloseCompare: () => void
  onSelectVisual: (visual: StageVisual) => void
  onOpenVersionHistory: () => void
  canExport: boolean
  onExport: () => void
  /** 这次导出的是哪一版（正在看的整片优先，否则最新整片） */
  exportTarget?: StageVisual | null
  /** 页面切换（对话页）：放在顶栏最右、与工具组拉开距离 */
  viewSwitchElement: React.ReactNode
  aiModifyTargetCapability?: CapabilityResult
  /**
   * 工作稿状态：有未出片改动时交付组出现「● 未出片 [出片]」主按钮（从画面角上挪来）。
   * null = 不知道（成片模式读不到工作稿），不显示。
   */
  draft?: { dirty: boolean; busy: boolean; onRender: () => void } | null
  /** 原生技能自己交付的成片（如 mv-r1.mp4）：可直接登记为版本，不经平台重渲 */
  skillFilms?: { items: { path: string }[]; busy: boolean; onRegister: (path: string) => void } | null

  projectName: string
  projectDuration: number
  timelineFps: number
  mediaElement: HTMLVideoElement | HTMLImageElement | null
  currentTime: number
  onResetLayout: () => void
  onOpenBrief: () => void
  /** 场景编辑器：可用时顶栏显示图标；不可用时只在「更多」里出现并写明原因 */
  sceneEdit?: { allowed: boolean; reason?: string; onOpen: () => void }
  /** 回到上一版（与版本面板同一套恢复）。`allowed=false` 时禁用并显示 `reason`。 */
  stepBack?: { allowed: boolean; reason?: string; label: string; onOpen: () => void }
  /** 多步技能工作流入口：从常驻横幅收敛进「更多」菜单，按需查看不占画面高度 */
  workflowMenu?: {
    hasSteps: boolean
    inStepReview: boolean
    onToggleStepReview?: () => void
    onOpenWorkflowPage: () => void
  }
}

/**
 * 工作台单行影棚顶栏（44px）：
 *   左：画布工具 ｜ 版本与模式（无成片时只显示安静的「实时草稿」态，有成片后显示版本下拉 + 实时|成片）
 *   右：唯一主操作（导出 MP4 / 出片）+ 更多 ··· ｜ 页面切换（对话 | 工作台）
 */
export function WorkbenchTopBar({
  viewedPreview, deliverableLead, projectVersionNumber, projectVersionAuthoritative, projectVersionVisual,
  availableVisuals, previewReady, liveFrame = false, comparison, comparablePair, elementInspector, live,
  onReferenceFrame, capturing = false, onRegionHint, onSaveFrame, overlayGuides, onToggleOverlayGuide, immersive, onToggleImmersive,
  onStartCompare, onCloseCompare, onSelectVisual, onOpenVersionHistory, canExport, onExport, exportTarget = null, viewSwitchElement, skillFilms = null,
  aiModifyTargetCapability, draft, projectName, projectDuration, timelineFps, mediaElement, currentTime,
  onResetLayout, onOpenBrief, sceneEdit, stepBack, workflowMenu,
}: WorkbenchTopBarProps) {
  // 菜单展开状态：展开时自动抑制 Tooltip，避免菜单与悬浮提示重叠
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [guidesMenuOpen, setGuidesMenuOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const isAnyMenuOpen = versionMenuOpen || guidesMenuOpen || moreMenuOpen

  /* 「历史」只在同一条版本序列内、且工程版本权威时才成立（见 versionIdentity） */
  const versionInfo: ProjectVersionInfo = {
    version: typeof projectVersionNumber === 'number' ? projectVersionNumber : null,
    source: projectVersionAuthoritative ? 'backend' : (typeof projectVersionNumber === 'number' ? 'visuals' : 'unknown'),
    authoritative: projectVersionAuthoritative === true,
  }
  const standing = versionStanding(viewedPreview, versionInfo)
  const isHistorical = standing === 'historical'
  const isOlderThanKnown = standing === 'older_than_known'

  // 没有成片且无实时工程时绝不虚构“v1”，显示为“无版本”；有实时工程时标明“实时草稿”
  const hasVersion = Boolean(viewedPreview)
  const hasStage = hasVersion || liveFrame || Boolean(draft?.dirty)
  const currentVersionLabel = hasVersion ? versionBadgeLabel(viewedPreview) : (liveFrame ? '实时草稿' : '无版本')
  const isGuidesActive = overlayGuides.safeArea || overlayGuides.thirds || overlayGuides.mediaFacts

  const naturalWidth = mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoWidth : mediaElement.naturalWidth) : 0
  const naturalHeight = mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoHeight : mediaElement.naturalHeight) : 0

  /* 顶栏宽度：窄到放不下文字就只留图标；再窄就把对比、导出收进「更多」 */
  const headerRef = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(1200)
  useEffect(() => {
    const node = headerRef.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    ro.observe(node)
    return () => ro.disconnect()
  }, [])
  const compact = width < COMPACT_BELOW
  const iconOnly = width < ICON_ONLY_BELOW

  const exportVersion = exportTarget ?? deliverableLead
  const exportTip = exportVersion
    ? (exportVersion.id === deliverableLead?.id ? `导出最新整片 v${exportVersion.revision}` : `导出正在看的 v${exportVersion.revision}`)
    : '导出最新版本'
  const exportLabel = exportVersion ? `导出 v${exportVersion.revision}` : '导出最新版本'
  /* 实时画面是网页实时渲染的，存不了视频帧原图；存帧只对成片可用 */
  const saveFrame = liveFrame
    ? { disabled: true, short: '切到成片后可用' }
    : { disabled: !previewReady, short: '画面还在加载' }
  const sceneEditReason = sceneEdit?.reason || '当前画面不支持直接编辑'
  const compareTip = comparison ? '退出对比 (Esc)' : comparablePair ? `对比 ${versionBadgeLabel(comparablePair[0])} 与 ${versionBadgeLabel(comparablePair[1])}` : '对比版本'

  return (
    <header className="wb-topbar" ref={headerRef} data-compact={compact || undefined} data-icon-only={iconOnly || undefined} aria-label="编辑台工具">
      <div className="wb-topbar-row">
        {/* 左侧：画布工具 ｜ 版本与模式（同一信息只说一次，杜绝“实时”三连重复） */}
        <div className="wb-topbar-group wb-topbar-left">
          {hasStage && !comparison && (
            <div className="wb-topbar-cluster" role="group" aria-label="画面工具">
              <TopBarTools
                aiModifyTargetCapability={aiModifyTargetCapability}
                guidesMenuOpen={guidesMenuOpen}
                isAnyMenuOpen={isAnyMenuOpen}
                isGuidesActive={isGuidesActive}
                onReferenceFrame={onReferenceFrame}
                capturing={capturing}
                onRegionHint={onRegionHint}
                onToggleOverlayGuide={onToggleOverlayGuide}
                onToggleImmersive={onToggleImmersive}
                overlayGuides={overlayGuides}
                immersive={immersive}
                previewReady={previewReady}
                setGuidesMenuOpen={setGuidesMenuOpen}
              />
              {!live.on && hasVersion && (
                <TopBarElements inspector={elementInspector} fps={timelineFps} suppressTooltip={isAnyMenuOpen} />
              )}
            </div>
          )}
          {hasStage && !comparison && <span className="wb-topbar-divider" aria-hidden="true" />}

          <div className="wb-topbar-cluster" role="group" aria-label="版本">
            {hasVersion ? (
              <>
                <TopBarVersionMenu
                  availableVisuals={availableVisuals}
                  currentVersionLabel={currentVersionLabel}
                  deliverableLead={deliverableLead}
                  hasVersion={hasVersion}
                  isHistorical={isHistorical}
                  isOlderThanKnown={isOlderThanKnown}
                  onOpenVersionHistory={onOpenVersionHistory}
                  onSelectVisual={onSelectVisual}
                  projectVersionAuthoritative={projectVersionAuthoritative}
                  projectVersionNumber={projectVersionNumber}
                  projectVersionVisual={projectVersionVisual}
                  setVersionMenuOpen={setVersionMenuOpen}
                  versionMenuOpen={versionMenuOpen}
                  viewedPreview={viewedPreview}
                />
                {!comparison && (
                  <TopBarLiveToggle live={live.on} available={live.available} status={live.status} message={live.message}
                                    onChange={live.onChange} suppressTooltip={isAnyMenuOpen} />
                )}
              </>
            ) : liveFrame ? (
              <span className="wb-topbar-live-badge" title="正在实时运行工程源码；满意后点击右侧「导出 MP4」生成成片">
                <i className="wb-topbar-live-dot" aria-hidden="true" />
                实时草稿
              </span>
            ) : (
              <span className="wb-topbar-empty-tag">尚未出片</span>
            )}
            {comparison && (
              <span className="wb-topbar-comparison-desc">{versionBadgeLabel(comparison[0])} ↔ {versionBadgeLabel(comparison[1])}</span>
            )}
            {hasVersion && !compact && (comparison || comparablePair) && (
              <TopBarIconButton
                icon={<MediaIcon name="compare" size={18} />}
                label={comparison ? '退出对比' : '对比版本'}
                tooltip={compareTip}
                active={Boolean(comparison)}
                onClick={comparison ? onCloseCompare : onStartCompare}
                suppressTooltip={isAnyMenuOpen}
                text={iconOnly ? undefined : comparison ? '退出对比' : '对比'}
              />
            )}
          </div>
        </div>

        {/* 右侧：唯一主操作 + 更多 ··· ｜ 页面切换 */}
        <div className="wb-topbar-group wb-topbar-right">
          {hasStage && (
            <div className="wb-topbar-cluster" role="group" aria-label="交付">
              {sceneEdit?.allowed && !compact && (
                <TopBarIconButton
                  icon={<UiIcon icon={Edit05} size="md" />}
                  label="在场景编辑器中编辑"
                  tooltip="在场景编辑器中编辑"
                  onClick={sceneEdit.onOpen}
                  suppressTooltip={isAnyMenuOpen}
                />
              )}
              {draft?.dirty ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="wb-topbar-primary-btn"
                      disabled={draft.busy}
                      onClick={draft.onRender}
                      aria-label={hasVersion ? '工作稿有未出片的改动，出片生成新版本' : '实时预览满意后，导出 MP4 成片'}
                    >
                      <UiIcon icon={SemIcons.download} size="xs" />
                      <span>{draft.busy ? '导出中…' : hasVersion ? '重新出片' : '导出 MP4'}</span>
                    </button>
                  </TooltipTrigger>
                  {!isAnyMenuOpen && (
                    <TooltipContent side="bottom" sideOffset={6}>
                      {hasVersion ? '工作稿有未出片改动，点击渲染新版本' : '当前为实时预览，满意后点击离线渲染导出 MP4'}
                    </TooltipContent>
                  )}
                </Tooltip>
              ) : null}
              {canExport && !compact && (
                <TopBarIconButton
                  icon={<UiIcon icon={SemIcons.download} size="md" />}
                  label={exportLabel}
                  text={iconOnly ? undefined : exportVersion ? `下载 v${exportVersion.revision}` : '下载'}
                  tooltip={exportTip}
                  onClick={onExport}
                  suppressTooltip={isAnyMenuOpen}
                />
              )}
              <DropdownMenu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="wb-topbar-icon-btn" aria-label="更多工作台操作">
                        <MediaIcon name="menuHorizontal" size={18} />
                      </button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  {!isAnyMenuOpen && <TooltipContent side="bottom" sideOffset={6}>更多</TooltipContent>}
                </Tooltip>
                <DropdownMenuContent align="end" className="wb-topbar-menu">
                  {compact && (
                    <>
                      <DropdownMenuItem className="wb-topbar-menu-item" disabled={!comparison && !comparablePair}
                                        onClick={comparison ? onCloseCompare : onStartCompare}>
                        <span>{comparison ? '退出对比' : '对比版本'}</span>
                        {!comparison && !comparablePair && <small className="wb-topbar-menu-why">只有一个版本</small>}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="wb-topbar-menu-item" disabled={!canExport} onClick={onExport}>
                        <span>{exportLabel}</span>
                        {!canExport && <small className="wb-topbar-menu-why">还没有整片</small>}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {!compact && !canExport && (
                    <DropdownMenuItem className="wb-topbar-menu-item" disabled onClick={onExport}>
                      <span>下载成片文件</span>
                      <small className="wb-topbar-menu-why">{EXPORT_DISABLED}</small>
                    </DropdownMenuItem>
                  )}
                  {skillFilms && skillFilms.items.length > 0 && (
                    <>
                      {skillFilms.items.slice(0, 3).map((item) => (
                        <DropdownMenuItem key={item.path} className="wb-topbar-menu-item" disabled={skillFilms.busy}
                                          onClick={() => skillFilms.onRegister(item.path)}>
                          <span>登记技能成片为版本</span>
                          <small className="wb-topbar-menu-why">{item.path}</small>
                        </DropdownMenuItem>
                      ))}
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {sceneEdit && (compact || !sceneEdit.allowed) && (
                    <DropdownMenuItem className="wb-topbar-menu-item" disabled={!sceneEdit.allowed} onClick={sceneEdit.onOpen}>
                      <span>在场景编辑器中编辑</span>
                      {!sceneEdit.allowed && <small className="wb-topbar-menu-why">{sceneEditReason}</small>}
                    </DropdownMenuItem>
                  )}
                  {!comparison && (
                    <DropdownMenuItem className="wb-topbar-menu-item" disabled={saveFrame.disabled} onClick={onSaveFrame}>
                      <span>保存当前帧 (PNG)</span>
                      {saveFrame.disabled && <small className="wb-topbar-menu-why">{saveFrame.short}</small>}
                    </DropdownMenuItem>
                  )}
                  {workflowMenu && (
                    <>
                      <DropdownMenuSeparator />
                      {workflowMenu.hasSteps && workflowMenu.onToggleStepReview && (
                        <DropdownMenuItem className="wb-topbar-menu-item" onClick={workflowMenu.onToggleStepReview}>
                          <span>{workflowMenu.inStepReview ? '切回实时画面' : '打开步骤审看面板'}</span>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem className="wb-topbar-menu-item" onClick={workflowMenu.onOpenWorkflowPage}>
                        <span>查看工作流流程图</span>
                      </DropdownMenuItem>
                    </>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="wb-topbar-menu-item">项目信息</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="wb-topbar-menu w-64">
                      <TopBarInfoContent
                        currentTime={currentTime}
                        currentVersionLabel={currentVersionLabel}
                        naturalHeight={naturalHeight}
                        naturalWidth={naturalWidth}
                        onOpenBrief={onOpenBrief}
                        projectDuration={projectDuration}
                        projectName={projectName}
                        timelineFps={timelineFps}
                      />
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="wb-topbar-menu-item">快捷键</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="wb-topbar-menu wb-topbar-keys">
                      {SHORTCUTS.map(([keys, what]) => (
                        <div key={what} className="wb-topbar-key-row">
                          <span>{what}</span>
                          <span className="wb-topbar-kbds">{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>
                        </div>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  {stepBack && (
                    /* 推迟一拍再开确认框：菜单关闭时会把焦点还给触发按钮，同拍打开的弹窗会被立即关掉 */
                    <DropdownMenuItem className="wb-topbar-menu-item" disabled={!stepBack.allowed} onClick={() => window.setTimeout(stepBack.onOpen, 0)}>
                      <span>{stepBack.label}</span>
                      {!stepBack.allowed && stepBack.reason && <small className="wb-topbar-menu-why">{stepBack.reason}</small>}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem className="wb-topbar-menu-item" onClick={onResetLayout}>
                    <span>重置工作台布局</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          {hasStage && <span className="wb-topbar-divider" aria-hidden="true" />}
          <div className="wb-topbar-switch-slot">{viewSwitchElement}</div>
        </div>
      </div>
    </header>
  )
}
