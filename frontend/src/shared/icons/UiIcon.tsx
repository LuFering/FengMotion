/**
 * 图标规范层 —— 全站图标的唯一入口。
 *
 * 为什么要有这一层：
 *   改造前全站直接 import lucide-react，散落 48 种 strokeWidth、20+ 种 size，
 *   同一个语义出现 3 个图标（X / XIcon / X as XMark、AlertTriangle / AlertCircle / CircleAlert）。
 *   视觉上表现为粗细不一、大小跳跃、主次不分。
 *
 * ── 图标库选型（2026-11-18 二次调整）────────────────────────────
 * 首轮试过 Phosphor：圆角线帽在 20px 下偏软，「工作流」的曲线东倒西歪、
 * 「社区」三个人形挤成一团、「更多」三个点大小不一 —— 实测截图确认不够精致。
 *
 * 现用 Untitled UI Icons（@untitledui/icons，GitHub: untitleduico/icons）：
 *   · 由产品设计师在 Figma 里逐像素绘制，1,100+ 免费图标，个人与商业项目均可免费使用；
 *   · 中性、克制、无风格化装饰，专为现代 UI 设计；
 *   · 单一线性风格、统一栅格与视觉重量，不做多字重导致的不一致；
 *   · 无运行时依赖，按图标 tree-shake。
 *
 * 约定：
 *   1. 图标只从本文件取，不直接 import @untitledui/icons；
 *   2. 尺寸只用 ICON_SIZE 五档，不再写 size={13} 这类任意值；
 *   3. 颜色走 currentColor，父级 hover/active 自动跟随。
 */
import type { SVGProps } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera01,
  Check,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy01,
  Dataflow02,
  DotsHorizontal,
  Download01,
  Edit05,
  Eye,
  File02,
  Film01,
  Folder,
  HelpCircle,
  Home02,
  Image01,
  InfoCircle,
  Loading01,
  MessageCircle01,
  Moon01,
  SearchLg,
  Settings01,
  Sliders01,
  Sun,
  Terminal,
  Trash01,
  Play,
  PauseCircle,
  VolumeMax,
  VolumeX,
  Plus,
  RefreshCcw01,
  Scissors01,
  Upload01,
  Users03,
  X,
} from '@untitledui/icons'

/**
 * Untitled UI 图标组件的类型。
 * 每个图标导出为 FC<Props>，Props extends SVGProps<SVGSVGElement>。
 * 这里直接从 Home02 反推，避免手写签名与实际不一致（手写时 focusable 类型就对不上）。
 */
export type UntIcon = typeof Home02

/** 尺寸五档 —— 不再出现第 6 种。 */
export const ICON_SIZE = {
  /** 12px 行内微标（状态点旁、徽标内） */
  xs: 12,
  /** 14px 按钮内、行内操作 */
  sm: 14,
  /** 16px 工具栏、面板头 */
  md: 16,
  /** 20px 侧栏一级项 */
  lg: 20,
  /** 24px 空状态、引导位 */
  xl: 24,
} as const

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

/**
 * 统一图标组件。
 *
 * 用法：<UiIcon icon={Home02} size="lg" />
 *      <UiIcon icon={X} size="sm" tone="dim" label="关闭" />
 *
 * label：给了就作为可访问名，不给则 aria-hidden。
 * 纯装饰图标不传 label —— 避免读屏读到一串无意义的图标名。
 */
export function UiIcon({
  icon: Glyph,
  size = 'md',
  tone,
  label,
  fill,
  className = '',
}: {
  icon: UntIcon
  size?: IconSize
  tone?: IconTone
  label?: string
  /** 仅在需要实心/空心切换时传（如收藏星标）；普通图标不传，保持描边 */
  fill?: string
  className?: string
}) {
  /* 状态图标（STATUS_ICON 里那五个实心镂空 + loading）自动带 .ico-status，
     调用方不用在每个用了 STATUS_ICON 的页面里记得补这个类。 */
  const isStatusGlyph = STATUS_GLYPHS.has(Glyph)
  return (
    <Glyph
      size={ICON_SIZE[size]}
      className={[SIZE_CLASS[size], tone ? TONE_CLASS[tone] : '', isStatusGlyph ? 'ico-status' : '', className].filter(Boolean).join(' ')}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      focusable="false"
      {...(fill ? { fill } : {})}
    />
  )
}

/**
 * 语义图标表 —— 全站同一含义只允许一个图标。
 * 用 <UiIcon icon={SemIcons.close} /> 即可，不用记 Untitled 的编号命名。
 */
export const SemIcons = {
  /* 导航 */
  home: Home02,
  creation: MessageCircle01,
  workflow: Dataflow02,
  community: Users03,
  more: DotsHorizontal,
  settings: Settings01,

  /* 通用动作 */
  close: X,
  check: Check,
  plus: Plus,
  copy: Copy01,
  edit: Edit05,
  trash: Trash01,
  search: SearchLg,
  refresh: RefreshCcw01,
  download: Download01,
  upload: Upload01,
  terminal: Terminal,
  sliders: Sliders01,

  /* 方向 */
  back: ArrowLeft,
  forward: ArrowRight,
  expand: ChevronRight,
  collapse: ChevronDown,

  /* 播放控制 */
  play: Play,
  pause: PauseCircle,
  volume: VolumeMax,
  mute: VolumeX,

  /* 状态 */
  warning: AlertTriangle,
  error: AlertCircle,
  info: InfoCircle,
  loading: Loading01,
  done: CheckCircle,
  idle: Clock,
  unknown: HelpCircle,

  /* 内容类型 */
  film: Film01,
  image: Image01,
  camera: Camera01,
  scissors: Scissors01,
  folder: Folder,
  eye: Eye,

  /* 主题（侧栏 Dock 三段切换用） */
  themeLight: Sun,
  themeDark: Moon01,
  themeTactile: File02,
} as const

export type SemIconName = keyof typeof SemIcons

/**
 * 实心状态图标 —— 12–14px 下比线性图标表意更清楚的一组。
 * 统一用单条 <path fillRule="evenodd"> 在实心圆/三角上镂空内部符号：
 * 不叠第二种填色，不依赖任何背景色，浅/深/纸感三主题下都通透清晰。
 */
function makeFilledIcon(d: string): UntIcon {
  const Glyph = ({ size = 16, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) => (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      {...rest}
    >
      <path fillRule="evenodd" clipRule="evenodd" d={d} />
    </svg>
  )
  return Glyph as unknown as UntIcon
}

/** 实心圆 + 镂空对勾 —— done */
export const CircleCheckFilled = makeFilledIcon(
  'M8 1a7 7 0 100 14A7 7 0 008 1zM4.2 8.6L6.6 11L11.8 5.6L10.6 4.4L6.6 8.6L5.4 7.4Z',
)
/** 实心圆 + 镂空感叹号 —— failed */
export const CircleAlertFilled = makeFilledIcon(
  'M8 1a7 7 0 100 14A7 7 0 008 1zM7.25 4H8.75L8.4 9.5H7.6ZM7.3 11H8.7V12.4H7.3Z',
)
/** 实心圆角三角 + 镂空感叹号 —— waiting */
export const AlertTriangleFilled = makeFilledIcon(
  'M8.582 2.848L13.918 12.452Q14.5 13.5 13.3 13.5L2.7 13.5Q1.5 13.5 2.082 12.452L7.418 2.848Q8 1.8 8.582 2.848ZM7.4 5.5H8.6L8.3 10H7.7ZM7.4 11.6H8.6V12.8H7.4Z',
)
/** 实心圆 + 镂空指针 —— idle */
export const ClockFilled = makeFilledIcon(
  'M8 1a7 7 0 100 14A7 7 0 008 1zM7.6 3.5H8.4V7.6H11V8.4H7.6Z',
)
/** 实心圆 + 镂空问号 —— unknown */
export const HelpCircleFilled = makeFilledIcon(
  'M8 1a7 7 0 100 14A7 7 0 008 1zM6.6 5.3C6.6 3.9 7.6 3.3 8.3 3.3C9.3 3.3 10.1 4 10.1 5C10.1 6.4 8.4 6.6 8.4 8.3H7.3C7.3 6 9 5.9 9 5C9 4.5 8.6 4.2 8.2 4.2C7.7 4.2 7.4 4.5 7.4 5.3ZM7.3 9.8H8.4V10.9H7.3Z',
)

/** UiIcon 据此自动给状态图标补 `.ico-status`（见 brand.css 的基线微调），调用方不用记得逐处加 className。 */
const STATUS_GLYPHS = new Set<UntIcon>([
  CircleCheckFilled, CircleAlertFilled, AlertTriangleFilled, ClockFilled, HelpCircleFilled, SemIcons.loading,
])

/**
 * 状态图标与色调的统一映射 —— 全站状态图标的唯一来源，
 * 禁止各页面复制或自行发明与 ProjectStage 不符的字段。
 */
export type StatusIconKey = 'unknown' | 'idle' | 'running' | 'waiting' | 'done' | 'failed'

export const STATUS_ICON: Record<StatusIconKey, { icon: UntIcon; tone: IconTone; spin?: boolean }> = {
  unknown: { icon: HelpCircleFilled, tone: 'dim' },
  idle: { icon: ClockFilled, tone: 'dim' },
  running: { icon: SemIcons.loading, tone: 'acc', spin: true },
  waiting: { icon: AlertTriangleFilled, tone: 'warn' },
  done: { icon: CircleCheckFilled, tone: 'ok' },
  failed: { icon: CircleAlertFilled, tone: 'bad' },
}
