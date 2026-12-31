import React, { useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { UiIcon, SemIcons, STATUS_ICONS, type IconSource } from '@/shared/icons/UiIcon'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuPortal, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import type { StageVisual } from '@/features/workbench/model/stageVisual'
import { versionBadgeLabel, versionStanding, type ProjectVersionInfo } from '@/features/workbench/model/versionIdentity'
import '@/features/workbench/styles/workbench-topbar.css'
import { TopBarIconButton } from '@/features/workbench/components/topbar/TopBarIconButton'
import { TopBarLiveToggle } from '@/features/workbench/components/topbar/TopBarLiveToggle'
import { TopBarVersionMenu } from '@/features/workbench/components/topbar/TopBarVersionMenu'

/** 顶栏宽度低于这个值时文字按钮仅显示图标（按钮保持原位，不挪进菜单） */
const COMPACT_BELOW = 600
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

function MoreMenuLabel({ icon, label, why, warning }: {
  icon: IconSource
  label: string
  why?: string
  warning?: boolean
}) {
  return (
    <>
      <UiIcon icon={icon} size="sm" tone={warning ? 'warn' : undefined} />
      <span className="wb-topbar-menu-copy">
        <span>{label}</span>
        {why && <small className="wb-topbar-menu-why">{why}</small>}
      </span>
    </>
  )
}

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
  liveSpec?: { width: number; height: number; fps: number }
  comparison: [StageVisual, StageVisual] | null
  comparablePair: [StageVisual, StageVisual] | null
  /** 「实时 | 成片」切换的状态 */
  live: { on: boolean; available: boolean; status: 'off' | 'starting' | 'ready' | 'unavailable'; message: string; onChange: (on: boolean) => void }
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
  /** dirty=null 表示尚未取得可比的源码指纹。只有同一版本的明确 clean 才能宣称一致。 */
  draft?: {
    dirty: boolean | null
    version?: number
    busy: boolean
    rendering?: boolean
    renderLabel?: string
    reconnect?: boolean
    readFailed?: boolean
    onRefresh?: () => void
    onRender: () => void
    /** 技能工作流的步骤还没走到能出片的那一步：现在不能直接出片，这句是原因（非空时出片按钮禁用并说明） */
    renderBlockedReason?: string | null
  } | null
  /** 原生技能自己交付的成片（如 mv-r1.mp4）：可直接登记为版本，不经平台重渲 */
  skillFilms?: { items: { path: string }[]; busy: boolean; onRegister: (path: string) => void } | null
  /** 项目是否已有可渲染的工程；工作流步骤没走完、出不了片而技能又已交付成片时，引导去登记技能成片 */
  filmProject?: { ready: boolean | null | undefined } | null

  stageTools?: React.ReactNode
  projectSlot?: React.ReactNode
  environmentSlot?: React.ReactNode
  botSlot?: React.ReactNode
  onShowConsole?: () => void
  timelineFps: number
  mediaElement: HTMLVideoElement | HTMLImageElement | null
  onResetLayout: () => void
  /** 场景编辑器：可用时出现在「更多」菜单里 */
  sceneEdit?: { allowed: boolean; reason?: string; onOpen: () => void; onOpenEditor?: () => void }
  /** 回到上一版（与版本面板同一套恢复）。`allowed=false` 时禁用并显示 `reason`。 */
  stepBack?: { allowed: boolean; reason?: string; label: string; onOpen: () => void }
  onOpenWorkflowPage?: () => void
  onOpenSourceRecovery?: () => void
  sourceRecoveryRequired?: boolean
}

interface HeadNote {
  tone: 'busy' | 'dirty' | 'quiet'
  text: string
}

/** 三区顶栏：左（返回 · 项目名 · 版本 · 状态），中（实时/成片），右（画面 · 对比 · 单一主操作 · 更多）。 */
export function WorkbenchTopBar({
  viewedPreview, deliverableLead, projectVersionNumber, projectVersionAuthoritative, projectVersionVisual,
  availableVisuals, liveFrame = false, liveSpec, comparison, comparablePair, live,
  onStartCompare, onCloseCompare, onSelectVisual, onOpenVersionHistory, canExport, onExport, exportTarget = null, exporting = false, skillFilms = null, filmProject = null,
  stageTools, draft, timelineFps, mediaElement,
  onResetLayout, sceneEdit, stepBack, onOpenWorkflowPage, onOpenSourceRecovery, sourceRecoveryRequired = false, projectSlot, environmentSlot, botSlot, onShowConsole,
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
  const hasStage = hasVersion || liveFrame || Boolean(draft?.dirty) || Boolean(draft?.busy)
  const currentVersionLabel = viewedPreview
    ? (viewedPreview.origin === 'scene' ? `成片 v${viewedPreview.revision}` : versionBadgeLabel(viewedPreview))
    : (liveFrame ? '实时草稿' : '无版本')

  const naturalWidth = liveFrame ? liveSpec?.width ?? 0 : mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoWidth : mediaElement.naturalWidth) : 0
  const naturalHeight = liveFrame ? liveSpec?.height ?? 0 : mediaElement ? (mediaElement instanceof HTMLVideoElement ? mediaElement.videoHeight : mediaElement.naturalHeight) : 0
  const fps = liveFrame ? liveSpec?.fps ?? 0 : timelineFps
  const spec = [
    naturalWidth > 0 && naturalHeight > 0 ? `${naturalWidth} × ${naturalHeight}` : '',
    fps > 0 ? `${fps} fps` : '',
  ].filter(Boolean).join(' · ')

  const sourceLive = liveFrame
  const filmFallback = live.on && live.available && !sourceLive && viewedPreview?.media === 'video'
  /* 来源说明只写「增量信息」：版本号已经由左上角的版本菜单给出，这里不再重复 currentVersionLabel */
  const sourceNote = !hasStage ? null
    : sourceLive ? '实时画面 · 运行工程源码'
      : filmFallback ? (live.status === 'starting' ? '实时预览启动中' : '正在播放成片')
        : viewedPreview ? (viewedPreview.origin === 'scene' ? '已渲染成片' : viewedPreview.tierLabel) : null

  const pastVersion = isHistorical || isOlderThanKnown
  const checking = draft?.dirty === null && draft.version == null && !draft.readFailed
  /* 工作流步骤没走到能出片的那一步：原因在状态说明里给出。
     项目还没有可渲染的工程、而技能已经交付了成片时，顺带告诉用户可以先登记技能成片。 */
  const renderBlocked = draft?.renderBlockedReason?.trim() || ''
  const skillFilmReady = filmProject?.ready === false && Boolean(skillFilms?.items.length)
  const renderBlockedNote = renderBlocked
    ? (skillFilmReady ? `${renderBlocked} · 技能已生成成片，可在「更多」里登记为版本` : renderBlocked)
    : ''
  const headNote: HeadNote | null = draft?.rendering ? { tone: 'busy', text: draft.renderLabel ?? '正在出片…' }
    : draft?.reconnect ? { tone: 'dirty', text: '出片结果待确认' }
    : renderBlockedNote ? { tone: 'quiet', text: renderBlockedNote }
    : pastVersion ? { tone: 'quiet', text: isHistorical ? '历史版本 · 仅供回看' : '较早版本' }
    : draft?.busy ? { tone: 'busy', text: '工程处理中…' }
    : draft?.dirty ? { tone: 'dirty', text: '工作稿有未出片改动' }
    : draft?.readFailed ? { tone: 'dirty', text: '工作稿读取失败' }
    : checking ? { tone: 'quiet', text: '核对工作稿…' }
    : draft?.dirty === null ? { tone: 'quiet', text: '工作稿与成片是否一致未知' }
    : draft && standing === 'current' && viewedPreview && draft.version === viewedPreview.revision
      ? { tone: 'quiet', text: `工作稿与 v${viewedPreview.revision} 一致` }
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
  // 留出版本和实时切换的完整点击区域。先收起辅助操作文字，主操作仍展示版本。
  const compactTools = compact || (hasVersion && width < 750)

  const exportVersion = exportTarget ?? deliverableLead
  const exportTip = exportVersion
    ? (exportVersion.id === deliverableLead?.id ? `下载最新整片 v${exportVersion.revision}` : `下载正在看的 v${exportVersion.revision}`)
    : '下载最新版本'
  const downloadText = exporting ? '导出中…' : exportVersion ? `下载 v${exportVersion.revision}` : '下载'
  const downloadLabel = exporting ? '导出中…' : exportVersion ? `下载 v${exportVersion.revision}` : '下载最新版本'
  const exportDisabledReason = exporting ? '正在导出，请稍候' : EXPORT_DISABLED
  const showRenderAction = Boolean(draft && !pastVersion && !comparison && (draft.dirty || draft.rendering))
  const showRecovery = draft && !comparison && (draft.reconnect || (draft.readFailed && draft.onRefresh))
  const recoverLabel = draft?.reconnect ? '接回出片任务' : '重新读取工作稿'
  const showDownload = Boolean(canExport && exportVersion?.file && !comparison)

  const sourceStatus = filmFallback && live.status === 'unavailable' ? '实时预览不可用'
    : filmFallback || sourceLive || viewedPreview?.origin !== 'scene' ? sourceNote : null
  const identityTitle = [headNote?.text, sourceStatus].filter(Boolean).join(' · ') || undefined
  const compareTip = comparison ? '退出对比 (Esc)' : comparablePair ? `对比 ${versionBadgeLabel(comparablePair[0])} 与 ${versionBadgeLabel(comparablePair[1])}` : '对比版本'

  const hasLeftIdentity = hasVersion || liveFrame || Boolean(headNote && !comparison)
  const showMenuDownload = showRenderAction && !showRecovery && showDownload
  const hasDeliveryMenuGroup = showMenuDownload || Boolean(skillFilms?.items.length)
  const hasWorkflowMenuGroup = Boolean(sceneEdit || onOpenWorkflowPage)
  const hasVersionMenuGroup = Boolean(stepBack || onOpenSourceRecovery)
  const hasInspectTools = Boolean(stageTools || hasVersion)

  return (
    <header className="wb-topbar" ref={headerRef} data-compact={compact || undefined} aria-label="编辑台工具">
      <div className="wb-topbar-row">
        {/* ── 左区：返回 · 项目名▾ · 版本▾ · 状态胶囊 ── */}
        <div className="wb-topbar-group wb-topbar-left">
          {projectSlot && <div className="wb-topbar-project">{projectSlot}</div>}
          {projectSlot && hasLeftIdentity && <span className="wb-topbar-sep" aria-hidden="true" />}
          {hasLeftIdentity && (
            <div className="wb-topbar-cluster wb-topbar-identity" role="group" aria-label="版本" title={identityTitle}>
              {hasVersion ? (
                <TopBarVersionMenu
                  availableVisuals={availableVisuals}
                  currentVersionLabel={currentVersionLabel}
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
              ) : liveFrame ? (
                <span className="wb-topbar-live-badge" title="正在实时运行工程源码；满意后点击右侧「出片」生成成片">
                  <i className="wb-topbar-live-dot" aria-hidden="true" />
                  实时草稿
                </span>
              ) : null}
              {headNote && !comparison && !draft?.rendering && (
                <span className="wb-topbar-note" data-tone={headNote.tone} title={identityTitle ?? headNote.text}>
                  {headNote.tone === 'busy' ? <UiIcon icon={STATUS_ICONS.running} size="xs" /> : <i aria-hidden="true" />}
                  <span>{headNote.text}</span>
                </span>
              )}
            </div>
          )}
        </div>

        {/* ── 中区：实时 / 成片分段 ── */}
        {hasVersion && live.available && !comparison && (
          <div className="wb-topbar-center">
            <TopBarLiveToggle
              live={live.on}
              available={live.available}
              status={live.status}
              message={live.message}
              onChange={live.onChange}
              suppressTooltip={isAnyMenuOpen}
            />
          </div>
        )}

        {/* ── 右区：「环境」·「Bot」·「画面」·「对比」│ 单一主操作 ·「···」 ── */}
        <div className="wb-topbar-group wb-topbar-right">
          {environmentSlot}
          {botSlot}
          {sourceRecoveryRequired && onOpenSourceRecovery && <TopBarIconButton
            label="源码异常恢复" text={compact ? undefined : '恢复源码'}
            icon={<UiIcon icon={SemIcons.warning} size="sm" />} onClick={onOpenSourceRecovery}
            suppressTooltip={isAnyMenuOpen}
          />}
          {(hasStage || sceneEdit || onOpenWorkflowPage || onOpenSourceRecovery || stepBack) && (
            <div className="wb-topbar-cluster" role="group" aria-label="交付">
              {hasStage && <>
              {stageTools && (
                <Popover open={toolsOpen} onOpenChange={setToolsOpen}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size={compactTools ? 'icon-sm' : 'sm'}
                          className={`wb-topbar-icon-btn wb-picture-settings ${compactTools ? '' : 'wb-topbar-text-btn'}`.trim()}
                          aria-label="画面工具"
                        >
                          <UiIcon icon={SemIcons.sliders} size="md" />
                          {!compactTools && <span className="wb-topbar-btn-text">画面</span>}
                        </Button>
                      </PopoverTrigger>
                    </TooltipTrigger>
                    {!isAnyMenuOpen && <TooltipContent side="bottom" sideOffset={6}>引用当前帧、截帧和辅助线</TooltipContent>}
                  </Tooltip>
                  <PopoverContent
                    className="wb-picture-palette"
                    aria-label="画面工具"
                    align="end"
                    sideOffset={10}
                    onClick={event => {
                      if ((event.target as HTMLElement).closest('.wb-topbar-tool-group:first-child button, button[aria-label="全屏"], button[aria-label="退出全屏"]')) setToolsOpen(false)
                    }}
                  >
                    <div><strong>画面工具</strong><span className="wb-topbar-stage-spec">{spec}</span></div>
                    {stageTools}
                  </PopoverContent>
                </Popover>
              )}

              {(comparison || comparablePair) && (
                <TopBarIconButton
                  icon={<UiIcon icon={SemIcons.compare} size="md" />}
                  label={comparison ? '退出对比' : '对比版本'}
                  tooltip={compareTip}
                  active={Boolean(comparison)}
                  onClick={comparison ? onCloseCompare : onStartCompare}
                  suppressTooltip={isAnyMenuOpen}
                  text={compactTools ? undefined : comparison ? '退出对比' : '对比'}
                />
              )}

              {hasInspectTools && <span className="wb-topbar-sep" aria-hidden="true" />}

              {showRecovery && draft && (
                <TopBarIconButton
                  label={recoverLabel}
                  text={compact ? undefined : draft.reconnect ? '接回任务' : '重试'}
                  icon={<UiIcon icon={SemIcons.refresh} size="sm" />}
                  onClick={draft.reconnect ? draft.onRender : draft.onRefresh}
                  suppressTooltip={isAnyMenuOpen}
                />
              )}
              {showRenderAction && !showRecovery && draft ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="default"
                      size={compact ? 'icon-sm' : 'sm'}
                      className={`wb-topbar-primary-btn ${compact ? 'wb-topbar-primary-icon' : ''}`.trim()}
                      disabled={draft.busy || Boolean(renderBlocked)}
                      onClick={draft.onRender}
                      aria-label={draft.rendering ? draft.renderLabel ?? '正在出片…' : draft.busy ? '工程处理中，稍后可出片' : hasVersion ? '出片（工作稿有未出片改动，生成新版本）' : '出片（渲染导出 MP4 成片）'}
                    >
                      {draft.rendering ? <UiIcon icon={STATUS_ICONS.running} size="sm" /> : <UiIcon icon={SemIcons.sparkles} size="sm" />}
                      {!compact && <span className="wb-topbar-btn-text">{draft.rendering ? '出片中…' : hasVersion ? '生成新版' : '出片'}</span>}
                    </Button>
                  </TooltipTrigger>
                  {!isAnyMenuOpen && (
                    <TooltipContent side="bottom" sideOffset={6}>
                      {draft.rendering
                        ? '正在渲染成片，请稍候'
                        : draft.busy
                          ? '工程处理中，完成后可出片'
                          : renderBlocked
                            ? renderBlockedNote
                            : hasVersion
                              ? '工作稿有未出片改动，点击渲染新版本'
                              : '当前为实时预览，满意后点击离线渲染导出 MP4'}
                    </TooltipContent>
                  )}
                </Tooltip>
              ) : showDownload ? (
                <TopBarIconButton
                  className={exporting ? 'wb-topbar-dl wb-topbar-dl-busy' : 'wb-topbar-dl'}
                  icon={exporting ? <UiIcon icon={STATUS_ICONS.running} size="sm" /> : <UiIcon icon={SemIcons.download} size="sm" />}
                  label={downloadLabel}
                  text={compact ? undefined : downloadText}
                  tooltip={exportTip}
                  disabled={exporting || !canExport}
                  disabledReason={exportDisabledReason}
                  onClick={onExport}
                  suppressTooltip={isAnyMenuOpen}
                />
              ) : null}

              </>}
              <DropdownMenu open={moreMenuOpen} onOpenChange={setMoreMenuOpen}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" variant="ghost" size="icon-sm" className="wb-topbar-icon-btn" aria-label="更多工作台操作">
                        <UiIcon icon={SemIcons.more} size="md" />
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  {!isAnyMenuOpen && <TooltipContent side="bottom" sideOffset={6}>更多</TooltipContent>}
                </Tooltip>
                <DropdownMenuContent align="end" collisionPadding={8} sticky="always" className="fm-menu wb-topbar-more-menu">
                  {showMenuDownload && (
                    <DropdownMenuItem className="fm-menu-item" disabled={exporting || !canExport} onClick={onExport}>
                      <MoreMenuLabel icon={SemIcons.download} label={downloadText}
                        why={exporting ? exportDisabledReason : draft?.rendering ? '上一版成片 · 新版本出片中' : '上一版成片 · 不含未出片改动'} />
                    </DropdownMenuItem>
                  )}
                  {skillFilms?.items.slice(0, 3).map((item) => (
                    <DropdownMenuItem
                      key={item.path}
                      className="fm-menu-item"
                      disabled={skillFilms.busy}
                      title={item.path}
                      onClick={() => skillFilms.onRegister(item.path)}
                    >
                      <MoreMenuLabel icon={SemIcons.film} label="登记技能成片为版本" why={item.path} />
                    </DropdownMenuItem>
                  ))}
                  {hasDeliveryMenuGroup && <DropdownMenuSeparator />}

                  {sceneEdit?.onOpenEditor && (
                    <DropdownMenuItem className="fm-menu-item" onClick={sceneEdit.onOpenEditor}>
                      <MoreMenuLabel icon={SemIcons.creations} label="打开场景编辑器" />
                    </DropdownMenuItem>
                  )}
                  {sceneEdit && (
                    <DropdownMenuItem className="fm-menu-item" disabled={!sceneEdit.allowed} onClick={sceneEdit.onOpen}>
                      <MoreMenuLabel icon={SemIcons.edit} label="编辑当前画面" why={!sceneEdit.allowed ? sceneEdit.reason : undefined} />
                    </DropdownMenuItem>
                  )}
                  {onOpenWorkflowPage && (
                    <DropdownMenuItem className="fm-menu-item" onClick={onOpenWorkflowPage}>
                      <MoreMenuLabel icon={SemIcons.workflow} label="查看工作流流程图" />
                    </DropdownMenuItem>
                  )}
                  {hasWorkflowMenuGroup && <DropdownMenuSeparator />}

                  {stepBack && (
                    <DropdownMenuItem className="fm-menu-item" disabled={!stepBack.allowed} onClick={() => window.setTimeout(stepBack.onOpen, 0)}>
                      <MoreMenuLabel icon={SemIcons.undo} label={stepBack.label} why={!stepBack.allowed ? stepBack.reason : undefined} />
                    </DropdownMenuItem>
                  )}
                  {onOpenSourceRecovery && (
                    <DropdownMenuItem className="fm-menu-item" onClick={() => window.setTimeout(onOpenSourceRecovery, 0)}>
                      <MoreMenuLabel icon={sourceRecoveryRequired ? SemIcons.warning : SemIcons.fileCode} label="源码异常恢复"
                        warning={sourceRecoveryRequired} why={sourceRecoveryRequired ? '工作稿需要先恢复' : undefined} />
                    </DropdownMenuItem>
                  )}
                  {hasVersionMenuGroup && <DropdownMenuSeparator />}

                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger className="fm-menu-item">
                      <MoreMenuLabel icon={SemIcons.keyboard} label="快捷键" />
                    </DropdownMenuSubTrigger>
                    <DropdownMenuPortal>
                      <DropdownMenuSubContent className="fm-menu wb-topbar-keys" sideOffset={10} collisionPadding={8}>
                        {SHORTCUTS.map(([keys, what]) => (
                          <div key={what} className="wb-topbar-key-row">
                            <span>{what}</span>
                            <span className="wb-topbar-kbds">{keys.map((k) => <kbd key={k}>{k}</kbd>)}</span>
                          </div>
                        ))}
                      </DropdownMenuSubContent>
                    </DropdownMenuPortal>
                  </DropdownMenuSub>
                  <DropdownMenuItem className="fm-menu-item" onClick={onResetLayout}>
                    <MoreMenuLabel icon={SemIcons.gridView} label="重置工作台布局" />
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          {onShowConsole && (
            <>
              {hasStage && <span className="wb-topbar-sep" aria-hidden="true" />}
              <TopBarIconButton
                className="wb-console-toggle"
                icon={<UiIcon icon={SemIcons.panelRight} size="md" />}
                label="显示控制台"
                text={compactTools ? undefined : '对话'}
                tooltip="显示对话、编排、文件与版本"
                onClick={onShowConsole}
              />
            </>
          )}
        </div>
      </div>
    </header>
  )
}
