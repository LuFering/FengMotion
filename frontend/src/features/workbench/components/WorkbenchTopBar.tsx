import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import React, { useEffect, useRef, useState } from 'react'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionStanding, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import '@/features/workbench/styles/workbench-topbar.css'
import { TopBarInfoContent } from '@/features/workbench/components/topbar/TopBarInfoContent'
import { TopBarIconButton } from '@/features/workbench/components/topbar/TopBarIconButton'
import { TopBarLiveToggle } from '@/features/workbench/components/topbar/TopBarLiveToggle'
import { TopBarVersionMenu } from '@/features/workbench/components/topbar/TopBarVersionMenu'

/** 顶栏宽度低于这个值就进入紧凑模式（对比、导出收进「更多」） */
const COMPACT_BELOW = 600
const ICON_ONLY_BELOW = 690
const EXPORT_DISABLED = '这次制作还没有产出整片，没有可导出的文件'
const COMPARE_DISABLED = '只有一个版本，没有可对比的版本'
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
  /** 正在显示实时画面（运行工程源码）：存帧不可用，要说明原因 */
  liveFrame?: boolean
  comparison: [StageVisual, StageVisual] | null
  comparablePair: [StageVisual, StageVisual] | null
  /** 「实时 | 成片」切换的状态 */
  live: { on: boolean; available: boolean; status: 'off' | 'starting' | 'ready' | 'unavailable'; message: string; onChange: (on: boolean) => void }
  /** 用户显式进入的沉浸全屏（与控制台开合无关） */
  immersive: boolean
  onStartCompare: () => void
  onCloseCompare: () => void
  onSelectVisual: (visual: StageVisual) => void
  onOpenVersionHistory: () => void
  canExport: boolean
  onExport: () => void
  /** 这次导出的是哪一版（正在看的整片优先，否则最新整片） */
  exportTarget?: StageVisual | null
  /**
   * 正在导出（下载）整片：期间下载按钮显示「导出中…」并禁用，避免重复发起下载。
   * 默认 false，不传时行为与之前一致。
   */
  exporting?: boolean
  /** 页面切换（对话页）：放在顶栏最右、与工具组拉开距离 */
  viewSwitchElement?: React.ReactNode
  /**
   * 工作稿状态：有未出片改动时交付组出现「● 未出片 [出片]」主按钮（从画面角上挪来）。
   * null = 不知道（成片模式读不到工作稿），不显示。
   */
  draft?: { dirty: boolean; busy: boolean; onRender: () => void } | null
  /** 原生技能自己交付的成片（如 mv-r1.mp4）：可直接登记为版本，不经平台重渲 */
  skillFilms?: { items: { path: string }[]; busy: boolean; onRegister: (path: string) => void } | null

  stageTools?: React.ReactNode
  projectSlot?: React.ReactNode
  onShowConsole?: () => void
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

interface HeadNote {
  tone: 'busy' | 'dirty' | 'quiet'
  text: string
}

/** 项目与版本在左，画面来源和工具、交付在右。 */
export function WorkbenchTopBar({
  viewedPreview, deliverableLead, projectVersionNumber, projectVersionAuthoritative, projectVersionVisual,
  availableVisuals, liveFrame = false, comparison, comparablePair, live, immersive,
  onStartCompare, onCloseCompare, onSelectVisual, onOpenVersionHistory, canExport, onExport, exportTarget = null, exporting = false, viewSwitchElement, skillFilms = null,
  stageTools, draft, projectName, projectDuration, timelineFps, mediaElement, currentTime,
  onResetLayout, onOpenBrief, sceneEdit, stepBack, workflowMenu, projectSlot, onShowConsole,
}: WorkbenchTopBarProps) {
  const [versionMenuOpen, setVersionMenuOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const isAnyMenuOpen = versionMenuOpen || moreMenuOpen || toolsOpen

  const versionInfo: ProjectVersionInfo = {
    version: typeof projectVersionNumber === 'number' ? projectVersionNumber : null,
    source: projectVersionAuthoritative ? 'backend' : (typeof projectVersionNumber === 'number' ? 'visuals' : 'unknown'),
    authoritative: projectVersionAuthoritative === true,
  }
  const standing = versionStanding(viewedPreview, versionInfo)
  const isHistorical = standing === 'historical'
  const isOlderThanKnown = standing === 'older_than_known'

  const hasVersion = Boolean(viewedPreview)
  const hasStage = hasVersion || liveFrame || Boolean(draft?.dirty)
  const currentVersionLabel = viewedPreview
    ? (viewedPreview.origin === 'scene' ? `成片 v${viewedPreview.revision}` : versionBadgeLabel(viewedPreview))
    : (liveFrame ? '实时草稿' : '无版本')

  const naturalWidth = mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoWidth : mediaElement.naturalWidth) : 0
  const naturalHeight = mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoHeight : mediaElement.naturalHeight) : 0
  const spec = [
    naturalWidth > 0 && naturalHeight > 0 ? `${naturalWidth} × ${naturalHeight}` : '',
    timelineFps > 0 ? `${timelineFps} fps` : '',
  ].filter(Boolean).join(' · ')

  const sourceLive = liveFrame
  const filmFallback = live.on && live.available && !sourceLive && viewedPreview?.media === 'video'
  /* 来源说明只写「增量信息」：版本号已经由左上角的版本菜单给出，这里不再重复 currentVersionLabel */
  const sourceNote = !hasStage ? null
    : sourceLive ? '实时画面 · 运行工程源码'
      : filmFallback ? (live.status === 'starting' ? '实时预览启动中' : '正在播放成片')
        : viewedPreview ? (viewedPreview.origin === 'scene' ? '已渲染成片' : viewedPreview.tierLabel) : null

  const headNote: HeadNote | null = draft?.busy ? { tone: 'busy', text: '正在出片…' }
    : draft?.dirty ? { tone: 'dirty', text: '工作稿有未出片改动' }
      : isHistorical ? { tone: 'quiet', text: '历史版本 · 仅供审阅与对比' }
        : draft && standing === 'current' && viewedPreview ? { tone: 'quiet', text: `工作稿与 v${viewedPreview.revision} 一致` }
          : null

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
  const exportLabel = exporting ? '导出中…' : exportVersion ? `导出 v${exportVersion.revision}` : '导出最新版本'
  const exportDisabledReason = exporting ? '正在导出，请稍候' : EXPORT_DISABLED
  const showDownload = hasVersion || canExport
  const sourceStatus = filmFallback && live.status === 'unavailable' ? '实时预览不可用'
    : filmFallback || sourceLive || viewedPreview?.origin !== 'scene' ? sourceNote : null
  const sceneEditReason = sceneEdit?.reason || '当前画面不支持直接编辑'
  const compareTip = comparison ? '退出对比 (Esc)' : comparablePair ? `对比 ${versionBadgeLabel(comparablePair[0])} 与 ${versionBadgeLabel(comparablePair[1])}` : COMPARE_DISABLED

  return (
    <header className="wb-topbar" ref={headerRef} data-compact={compact || undefined} data-icon-only={iconOnly || undefined} aria-label="编辑台工具">
      <div className="wb-topbar-row">
        <div className="wb-topbar-project-stack">
          <div className="wb-topbar-group wb-topbar-left">
            {projectSlot && <div className="wb-topbar-project">{projectSlot}</div>}

            <div className="wb-topbar-cluster wb-topbar-identity" role="group" aria-label="版本">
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
                </>
              ) : liveFrame ? (
                <span className="wb-topbar-live-badge" title="正在实时运行工程源码；满意后点击右侧「导出 MP4」生成成片">
                  <i className="wb-topbar-live-dot" aria-hidden="true" />
                  实时草稿
                </span>
              ) : null}
              {comparison && (
                <span className="wb-topbar-comparison-desc">{versionBadgeLabel(comparison[0])} ↔ {versionBadgeLabel(comparison[1])}</span>
              )}
              {headNote && !comparison && (
                <span className="wb-topbar-note" data-tone={headNote.tone} title={headNote.text}>
                  {/* 出片中用与画面状态行同一枚「运行中」微标；其余状态保持安静的中性圆点 */}
                  {headNote.tone === 'busy' ? <UiIcon icon={STATUS_ICONS.running} size="xs" /> : <i aria-hidden="true" />}
                  <span>{headNote.text}</span>
                </span>
              )}
            </div>
          </div>
          {hasStage && !comparison && sourceStatus && (
            <div className="wb-topbar-facts">
              {sourceStatus && <span className="wb-topbar-stage-note" title={sourceStatus}>{sourceStatus}</span>}
            </div>
          )}
        </div>
        {hasVersion && !comparison && <TopBarLiveToggle live={live.on} available={live.available} status={live.status} message={live.message}
          onChange={live.onChange} suppressTooltip={isAnyMenuOpen} />}
        <div className="wb-topbar-group wb-topbar-right">
          {viewSwitchElement && (!hasStage || compact || immersive) && <div className="wb-topbar-switch-slot">{viewSwitchElement}</div>}
          {hasStage && (
            <div className="wb-topbar-cluster" role="group" aria-label="交付">
              {stageTools && (
                <Popover open={toolsOpen} onOpenChange={setToolsOpen}>
                  <PopoverTrigger asChild>
                    <Button className="wb-topbar-icon-btn wb-picture-settings" variant="ghost" size="sm" aria-label="画面工具" title="引用、框选、截帧和辅助线">
                      <UiIcon icon={SemIcons.sliders} size="md" />{!iconOnly && <span>画面</span>}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="wb-picture-palette" aria-label="画面工具" align="end" sideOffset={10}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest('.wb-topbar-tool-group:first-child button')) setToolsOpen(false)
                    }}>
                    <div><strong>画面工具</strong><span className="wb-topbar-stage-spec">{spec}</span></div>
                    {stageTools}
                  </PopoverContent>
                </Popover>
              )}
              <DropdownMenu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="wb-topbar-icon-btn" aria-label="更多工作台操作">
                        <UiIcon icon={SemIcons.more} size="md" />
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
                      <DropdownMenuItem className="wb-topbar-menu-item" disabled={exporting || !canExport} onClick={onExport}>
                        <span>{exportLabel}</span>
                        {!exporting && !canExport && <small className="wb-topbar-menu-why">还没有整片</small>}
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  {!compact && !canExport && !hasVersion && (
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
              {sceneEdit?.allowed && !compact && (
                <TopBarIconButton
                  icon={<UiIcon icon={SemIcons.edit} size="md" />}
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
                      data-tone={canExport ? 'line' : undefined}
                      disabled={draft.busy}
                      onClick={draft.onRender}
                      aria-label={hasVersion ? '工作稿有未出片的改动，出片生成新版本' : '实时预览满意后，导出 MP4 成片'}
                    >
                      <UiIcon icon={SemIcons.download} size="xs" />
                      <span>{draft.busy ? '出片中…' : hasVersion ? '重新出片' : '导出 MP4'}</span>
                    </button>
                  </TooltipTrigger>
                  {!isAnyMenuOpen && (
                    <TooltipContent side="bottom" sideOffset={6}>
                      {hasVersion ? '工作稿有未出片改动，点击渲染新版本' : '当前为实时预览，满意后点击离线渲染导出 MP4'}
                    </TooltipContent>
                  )}
                </Tooltip>
              ) : null}
              {hasVersion && !compact && (
                <TopBarIconButton
                  icon={<UiIcon icon={SemIcons.compare} size="md" />}
                  label={comparison ? '退出对比' : '对比版本'}
                  tooltip={compareTip}
                  active={Boolean(comparison)}
                  disabled={!comparison && !comparablePair}
                  disabledReason={COMPARE_DISABLED}
                  onClick={comparison ? onCloseCompare : onStartCompare}
                  suppressTooltip={isAnyMenuOpen}
                  text={iconOnly ? undefined : comparison ? '退出对比' : '对比'}
                />
              )}
              {showDownload && !compact && (
                <TopBarIconButton
                  className={exporting ? 'wb-topbar-dl wb-topbar-dl-busy' : 'wb-topbar-dl'}
                  icon={exporting ? <UiIcon icon={STATUS_ICONS.running} size="sm" /> : <UiIcon icon={SemIcons.download} size="md" />}
                  label={exportLabel}
                  text={exporting ? '导出中…' : exportVersion && exportVersion.id !== viewedPreview?.id ? `下载 v${exportVersion.revision}` : '下载'}
                  tooltip={exportTip}
                  disabled={exporting || !canExport}
                  disabledReason={exportDisabledReason}
                  onClick={onExport}
                  suppressTooltip={isAnyMenuOpen}
                />
              )}
            </div>
          )}
          {onShowConsole && (
            <TopBarIconButton className="wb-console-toggle" icon={<UiIcon icon={SemIcons.panelRight} size="md" />}
              label="显示控制台" text={iconOnly ? undefined : '对话'} tooltip="显示对话、版本与记录" onClick={onShowConsole} />
          )}
        </div>
      </div>
    </header>
  )
}
