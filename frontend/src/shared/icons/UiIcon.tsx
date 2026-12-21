/**
 * FengMotion 统一图标层 —— 全站图标的唯一入口。
 *
 * 设计体系（「影棚圆角几何 / Cinema Squircle」）：
 *   1. 基础底座：采用 MailX 同款 @hugeicons/core-free-icons 圆角几何线条，
 *      搭配 5 档尺寸逆向光学线宽补偿（12px 1.95 → 24px 1.5），小尺寸清晰锐利、大尺寸轻盈克制；
 *   2. 品牌定制：核心影棚/AI/状态语义使用 src/shared/icons/studioGlyphs.tsx 自绘 24×24 图标，
 *      通过 .ico-tint 在激活时以 15% 当前色填充轮廓；
 *   3. 工程硬契约：
 *      · 图标只从本文件取（SemIcons / STATUS_ICONS / resolveSpriteIcon），禁止业务文件直引图标库；
 *      · 严格保持单根 <svg> 输出（不套多余 <span>），完整兼容 shadcn [&_svg] / [&>svg] 与 Radix asChild；
 *      · 颜色走 currentColor / tone，触感主题强调色自动经由 var(--acc-fg, var(--acc)) 保底对比度。
 */
import type { SVGProps } from 'react'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
  Add01Icon,
  Alert02Icon,
  AlertCircleIcon,
  Archive02Icon,
  ArrowDataTransferHorizontalIcon,
  ArrowDataTransferVerticalIcon,
  ArrowDown01Icon,
  ArrowDown02Icon,
  ArrowLeft01Icon,
  ArrowLeft02Icon,
  ArrowLeftDoubleIcon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowShrinkIcon,
  ArrowTurnBackwardIcon,
  ArrowTurnForwardIcon,
  ArrowUp01Icon,
  ArrowUp02Icon,
  ArrowUpRight01Icon,
  Attachment01Icon,
  AudioWave01Icon,
  Camera01Icon,
  Cancel01Icon,
  CancelCircleIcon,
  CheckListIcon,
  CheckmarkCircle02Icon,
  CheckmarkSquare02Icon,
  ClapperboardIcon,
  Clock01Icon,
  CodeIcon,
  ComputerIcon,
  ComputerTerminal01Icon,
  Copy01Icon,
  CornerDownLeftIcon,
  CpuIcon,
  Database01Icon,
  Delete02Icon,
  Download01Icon,
  DragDropVerticalIcon,
  File01Icon,
  File02Icon,
  FileVerifiedIcon,
  Film01Icon,
  Film02Icon,
  FilterHorizontalIcon,
  Flag01Icon,
  FloppyDiskIcon,
  FlowConnectionIcon,
  Folder01Icon,
  FolderAddIcon,
  FolderLibraryIcon,
  FolderOpenIcon,
  FullScreenIcon,
  GitBranchIcon,
  GithubIcon,
  Globe02Icon,
  GridIcon,
  GridViewIcon,
  HeadphonesIcon,
  HelpCircleIcon,
  HistoryIcon,
  Home01Icon,
  Image01Icon,
  ImageAdd01Icon,
  InboxUploadIcon,
  InformationCircleIcon,
  KeyboardIcon,
  Layers01Icon,
  Link01Icon,
  ListViewIcon,
  Loading03Icon,
  LockIcon,
  Maximize01Icon,
  Menu01Icon,
  Message01Icon,
  Minimize01Icon,
  MinusSignIcon,
  Moon02Icon,
  MoreHorizontalIcon,
  MoreVerticalIcon,
  MusicNote01Icon,
  NextIcon,
  PackageIcon,
  PaintBoardIcon,
  PencilEdit02Icon,
  PinIcon,
  PreferenceHorizontalIcon,
  PreviousIcon,
  PuzzleIcon,
  RefreshIcon,
  RepeatIcon,
  ReplayIcon,
  ScanIcon,
  Scissor01Icon,
  Search01Icon,
  SentIcon,
  Settings01Icon,
  Shield01Icon,
  ShoppingBag01Icon,
  SidebarLeft01Icon,
  SidebarLeftIcon,
  SidebarRightIcon,
  SlidersHorizontalIcon,
  Sorting05Icon,
  SourceCodeIcon,
  SparklesIcon,
  SquareIcon,
  StarIcon,
  Sun03Icon,
  Target02Icon,
  TextFontIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  Tick02Icon,
  Upload01Icon,
  UserMultiple02Icon,
  ViewIcon,
  ViewOffIcon,
  VolumeHighIcon,
  VolumeLowIcon,
  VolumeOffIcon,
} from '@hugeicons/core-free-icons'
import {
  FmAiSparkIcon,
  FmCompareSplitIcon,
  FmFrameRefIcon,
  FmFxIcon,
  FmPauseSolidIcon,
  FmPlaySolidIcon,
  FmRegionPickIcon,
  FmStatusDoneIcon,
  FmStatusFailedIcon,
  FmStatusIdleIcon,
  FmStatusRunningIcon,
  FmStatusWaitingIcon,
  FmStopSolidIcon,
  FmThirdsGuidesIcon,
  type StudioGlyph,
} from './studioGlyphs'

/** 任意受支持的图标源：Hugeicons 矢量数据、FengMotion 定制影棚组件、或兼容的 SVG 组件 */
export type IconSource =
  | IconSvgElement
  | StudioGlyph
  | React.ComponentType<SVGProps<SVGSVGElement> & { size?: number; color?: string }>

/** 向下兼容别名（旧调用点可能按 UntIcon 注解类型） */
export type UntIcon = IconSource

/** 尺寸五档 —— 全站统一尺度，侧栏导航以 16px 为基准。 */
export const ICON_SIZE = {
  /** 12px 行内微标（状态点旁、徽标内、折叠指示） */
  xs: 12,
  /** 14px 按钮内、行内操作、胶囊内图标 */
  sm: 14,
  /** 16px 侧栏导航、工具栏、面板头、表单控件 */
  md: 16,
  /** 18px 强调型图标 */
  lg: 18,
  /** 24px 空状态、引导位 */
  xl: 24,
} as const

/** 逆向光学线宽阶梯 —— 对齐 MailX 16px 纤细锐利质感，暗底与反白胶囊下皆通透利落 */
export const ICON_STROKE: Record<IconSize, number> = {
  xs: 1.75,
  sm: 1.65,
  md: 1.55,
  lg: 1.5,
  xl: 1.45,
}

export type IconSize = keyof typeof ICON_SIZE
export type IconTone = 'fg' | 'dim' | 'acc' | 'ok' | 'warn' | 'bad'

const SIZE_CLASS: Record<IconSize, string> = {
  xs: 'ico ico-xs',
  sm: 'ico ico-sm',
  md: 'ico ico-md',
  lg: 'ico ico-lg',
  xl: 'ico ico-xl',
}

export const TONE_CLASS: Record<IconTone, string> = {
  fg: 'ico-fg',
  dim: 'ico-dim',
  acc: 'ico-acc',
  ok: 'ico-ok',
  warn: 'ico-warn',
  bad: 'ico-bad',
}

export interface UiIconProps {
  icon: IconSource
  size?: IconSize
  tone?: IconTone
  /** 给了就作为读屏可访问名；装饰图标不传，保持 aria-hidden="true" */
  label?: string
  /** 激活态：微增光学线宽并点亮定制图标内部柔和双色微光 */
  active?: boolean
  /** T3 Code 静默态（用于已完成工具步骤等非禁用弱提示） */
  muted?: boolean
  /** 极少数场景覆盖默认光学线宽 */
  strokeWidth?: number
  /** 仅在需要实心/空心切换时传（如收藏星标 fill="currentColor"） */
  fill?: string
  /** 透传给 shadcn Button 的 data-icon="inline-start" | "inline-end" */
  dataIcon?: 'inline-start' | 'inline-end'
  className?: string
}

/**
 * 统一图标组件（严格单根 <svg> 输出）。
 */
export function UiIcon({
  icon,
  size = 'md',
  tone,
  label,
  active = false,
  muted = false,
  strokeWidth,
  fill,
  dataIcon,
  className = '',
}: UiIconProps) {
  const px = ICON_SIZE[size]
  const activeStroke = size === 'md' ? 1.7 : Math.min(1.95, ICON_STROKE[size] + 0.15)
  const resolvedStroke = strokeWidth ?? (active ? activeStroke : ICON_STROKE[size])
  const classes = [
    SIZE_CLASS[size],
    tone ? TONE_CLASS[tone] : '',
    active ? 'ico-active' : '',
    muted ? 'ico-muted' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ')

  const a11yProps = label
    ? ({ role: 'img' as const, 'aria-label': label, 'aria-hidden': false as const })
    : ({ 'aria-hidden': true as const })

  const extraProps = {
    ...(dataIcon ? { 'data-icon': dataIcon } : {}),
    ...(fill ? { fill } : {}),
  }

  if (Array.isArray(icon)) {
    return (
      <HugeiconsIcon
        icon={icon as IconSvgElement}
        size={px}
        strokeWidth={resolvedStroke}
        color="currentColor"
        className={classes}
        focusable="false"
        {...a11yProps}
        {...extraProps}
      />
    )
  }

  const Glyph = icon as StudioGlyph
  return (
    <Glyph
      size={px}
      strokeWidth={resolvedStroke}
      color="currentColor"
      className={classes}
      focusable="false"
      {...a11yProps}
      {...extraProps}
    />
  )
}

/**
 * T3 Code 风格精密状态微标表（与 status.ts 五态键一一对应）。
 */
export const STATUS_ICONS = {
  done: FmStatusDoneIcon,
  running: FmStatusRunningIcon,
  waiting: FmStatusWaitingIcon,
  failed: FmStatusFailedIcon,
  idle: FmStatusIdleIcon,
} as const

export type StatusIconKey = keyof typeof STATUS_ICONS

/**
 * 语义图标表 —— 全站同一含义只允许一个图标。
 * 核心影棚领域图标采用 FengMotion 自绘 studioGlyphs，通用 UI 图标采用 MailX 同源 Hugeicons。
 */
export const SemIcons = {
  /* ── 导航与外壳（100% 同源 Hugeicons 统一光学网格与笔触张力）── */
  home: Home01Icon,
  creations: ClapperboardIcon,
  /** 兼容旧 key，语义已升级为场记板「我的创作」 */
  creation: ClapperboardIcon,
  workflow: FlowConnectionIcon,
  library: FolderLibraryIcon,
  reference: Film02Icon,
  fx: FmFxIcon,
  pendingBox: InboxUploadIcon,
  community: UserMultiple02Icon,
  more: MoreHorizontalIcon,
  moreVertical: MoreVerticalIcon,
  settings: Settings01Icon,
  menu: Menu01Icon,
  panelLeftClose: SidebarLeftIcon,
  panelLeftOpen: SidebarLeft01Icon,
  panelRight: SidebarRightIcon,
  chevronsLeft: ArrowLeftDoubleIcon,

  /* ── 通用动作 ── */
  close: Cancel01Icon,
  check: Tick02Icon,
  plus: Add01Icon,
  minus: MinusSignIcon,
  copy: Copy01Icon,
  edit: PencilEdit02Icon,
  trash: Delete02Icon,
  search: Search01Icon,
  refresh: RefreshIcon,
  download: Download01Icon,
  upload: Upload01Icon,
  send: SentIcon,
  save: FloppyDiskIcon,
  filter: FilterHorizontalIcon,
  sort: Sorting05Icon,
  sortVertical: ArrowDataTransferVerticalIcon,
  compare: FmCompareSplitIcon,
  swap: ArrowDataTransferHorizontalIcon,
  undo: ArrowTurnBackwardIcon,
  redo: ArrowTurnForwardIcon,
  link: Link01Icon,
  attach: Attachment01Icon,
  pin: PinIcon,
  archive: Archive02Icon,
  external: ArrowUpRight01Icon,
  returnKey: CornerDownLeftIcon,
  terminal: ComputerTerminal01Icon,
  sliders: SlidersHorizontalIcon,
  preferences: PreferenceHorizontalIcon,
  keyboard: KeyboardIcon,
  cancel: CancelCircleIcon,
  scissors: Scissor01Icon,
  maximize: Maximize01Icon,
  minimize: Minimize01Icon,
  scan: ScanIcon,
  target: Target02Icon,
  shield: Shield01Icon,
  dragHandle: DragDropVerticalIcon,

  /* ── 方向 ── */
  back: ArrowLeft02Icon,
  forward: ArrowRight02Icon,
  arrowUp: ArrowUp02Icon,
  arrowDown: ArrowDown02Icon,
  chevronLeft: ArrowLeft01Icon,
  chevronRight: ArrowRight01Icon,
  chevronUp: ArrowUp01Icon,
  chevronDown: ArrowDown01Icon,
  /** 兼容旧 key */
  expand: ArrowRight01Icon,
  collapse: ArrowDown01Icon,

  /* ── 播放与影棚监看（MotionHarness 风格）── */
  play: FmPlaySolidIcon,
  pause: FmPauseSolidIcon,
  stop: FmStopSolidIcon,
  skipBack: PreviousIcon,
  skipForward: NextIcon,
  repeat: RepeatIcon,
  replay: ReplayIcon,
  volume: VolumeHighIcon,
  volumeLow: VolumeLowIcon,
  mute: VolumeOffIcon,
  fullscreen: FullScreenIcon,
  fullscreenExit: ArrowShrinkIcon,
  frameRef: FmFrameRefIcon,
  regionPick: FmRegionPickIcon,
  thirdsGuides: FmThirdsGuidesIcon,
  camera: Camera01Icon,
  grid: GridIcon,
  gridView: GridViewIcon,
  listView: ListViewIcon,
  queue: CheckListIcon,

  /* ── AI / 对话 / 工具轨迹（T3 Code 风格）── */
  aiSpark: FmAiSparkIcon,
  sparkles: SparklesIcon,
  chat: Message01Icon,
  thumbsUp: ThumbsUpIcon,
  thumbsDown: ThumbsDownIcon,
  globe: Globe02Icon,
  branch: GitBranchIcon,
  monitor: ComputerIcon,
  bag: ShoppingBag01Icon,

  /* ── 状态 ── */
  success: CheckmarkCircle02Icon,
  warning: Alert02Icon,
  error: AlertCircleIcon,
  info: InformationCircleIcon,
  help: HelpCircleIcon,
  loading: Loading03Icon,
  clock: Clock01Icon,
  history: HistoryIcon,
  checkSquare: CheckmarkSquare02Icon,
  square: SquareIcon,
  star: StarIcon,
  flag: Flag01Icon,
  lock: LockIcon,
  eye: ViewIcon,
  eyeOff: ViewOffIcon,

  /* ── 内容与文件类型 ── */
  film: Film01Icon,
  image: Image01Icon,
  imagePlus: ImageAdd01Icon,
  audio: MusicNote01Icon,
  waveform: AudioWave01Icon,
  headphones: HeadphonesIcon,
  file: File01Icon,
  fileText: File02Icon,
  fileVerified: FileVerifiedIcon,
  fileCode: SourceCodeIcon,
  code: CodeIcon,
  text: TextFontIcon,
  folder: Folder01Icon,
  folderOpen: FolderOpenIcon,
  folderPlus: FolderAddIcon,
  layers: Layers01Icon,
  package: PackageIcon,
  database: Database01Icon,

  /* ── 设置与主题 ── */
  palette: PaintBoardIcon,
  cpu: CpuIcon,
  puzzle: PuzzleIcon,
  sun: Sun03Icon,
  moon: Moon02Icon,
  github: GithubIcon,
} as const satisfies Record<string, IconSource>

export type SemIconName = keyof typeof SemIcons

/**
 * 历史 paba-icons.svg 雪碧图名称 → 统一 SemIcons 映射。
 * 覆盖全站 57 个活跃 symbol（包含原先在雪碧图中缺失导致空白的 alert-triangle / chevron-left）。
 */
export const LEGACY_SPRITE_ICON: Record<string, IconSource> = {
  'alert-triangle': SemIcons.warning,
  'arrow-left': SemIcons.back,
  'arrow-right': SemIcons.forward,
  'arrow-up': SemIcons.arrowUp,
  'arrow-up-right': SemIcons.external,
  'audio-lines': SemIcons.waveform,
  box: SemIcons.package,
  camera: SemIcons.camera,
  check: SemIcons.check,
  'chevron-down': SemIcons.chevronDown,
  'chevron-left': SemIcons.chevronLeft,
  'chevron-right': SemIcons.chevronRight,
  'chevron-up': SemIcons.chevronUp,
  'circle-alert': SemIcons.error,
  'circle-check': SemIcons.success,
  'circle-help': SemIcons.help,
  clapperboard: SemIcons.creations,
  copy: SemIcons.copy,
  cylinder: SemIcons.database,
  download: SemIcons.download,
  ellipsis: SemIcons.more,
  'file-text': SemIcons.fileText,
  film: SemIcons.reference,
  filter: SemIcons.filter,
  'folder-open': SemIcons.folderOpen,
  'folder-plus': SemIcons.folderPlus,
  github: SemIcons.github,
  history: SemIcons.history,
  house: SemIcons.home,
  image: SemIcons.image,
  'image-plus': SemIcons.imagePlus,
  info: SemIcons.info,
  layers: SemIcons.library,
  'layout-grid': SemIcons.gridView,
  link: SemIcons.link,
  list: SemIcons.listView,
  'loader-circle': SemIcons.loading,
  'lock-keyhole': SemIcons.lock,
  music: SemIcons.audio,
  'panel-left-close': SemIcons.panelLeftClose,
  'panel-left-open': SemIcons.panelLeftOpen,
  'panel-right': SemIcons.panelRight,
  pause: SemIcons.pause,
  pencil: SemIcons.edit,
  pilcrow: SemIcons.text,
  play: SemIcons.play,
  plus: SemIcons.plus,
  'refresh-cw': SemIcons.refresh,
  search: SemIcons.search,
  'send-box': SemIcons.pendingBox,
  sort: SemIcons.sort,
  sparkles: SemIcons.sparkles,
  'square-check': SemIcons.checkSquare,
  star: SemIcons.star,
  'star-fill': SemIcons.star,
  'trash-2': SemIcons.trash,
  'undo-2': SemIcons.undo,
  upload: SemIcons.upload,
  workflow: SemIcons.workflow,
  x: SemIcons.close,
}

export function resolveSpriteIcon(name: string): { icon: IconSource; filled: boolean } {
  return {
    icon: LEGACY_SPRITE_ICON[name] ?? SemIcons.info,
    filled: name === 'star-fill',
  }
}

export {
  FmAiSparkIcon,
  FmCompareSplitIcon,
  FmCreationsIcon,
  FmFrameRefIcon,
  FmFxIcon,
  FmHomeIcon,
  FmLibraryIcon,
  FmPauseSolidIcon,
  FmPendingBoxIcon,
  FmPlaySolidIcon,
  FmReferenceIcon,
  FmRegionPickIcon,
  FmStatusDoneIcon,
  FmStatusFailedIcon,
  FmStatusIdleIcon,
  FmStatusRunningIcon,
  FmStatusWaitingIcon,
  FmStopSolidIcon,
  FmThirdsGuidesIcon,
  FmWorkflowIcon,
} from './studioGlyphs'
