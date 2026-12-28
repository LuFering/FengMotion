import React from 'react'
import { SemIcons, UiIcon, type IconSize, type IconSource } from './UiIcon'

/**
 * 监看与播控图标适配层 —— 统一收口至 24×24 FengMotion 影棚圆角几何体系。
 *
 * 改造前依赖 Vidstack 32×32 实心厚块路径，在工作台顶栏/时间线里与 24×24 细线图标
 * 粗细割裂；现统一映射至 SemIcons 与自绘影棚图标（FmPlaySolidIcon / FmCompareSplitIcon /
 * FmThirdsGuidesIcon / FmFrameRefIcon / FmRegionPickIcon），保留原有 MediaIcon 签名零破坏。
 */
const MEDIA_ICON_MAP = {
  add: SemIcons.plus,
  comment: SemIcons.frameRef,
  camera: SemIcons.camera,
  download: SemIcons.download,
  theatreMode: SemIcons.maximize,
  theatreModeExit: SemIcons.minimize,
  info: SemIcons.info,
  settings: SemIcons.settings,
  menuHorizontal: SemIcons.more,
  queueList: SemIcons.queue,
  chevronDown: SemIcons.chevronDown,
  chevronLeft: SemIcons.chevronLeft,
  chevronRight: SemIcons.chevronRight,
  xMark: SemIcons.close,
  eye: SemIcons.eye,
  fullscreen: SemIcons.fullscreen,
  fullscreenExit: SemIcons.fullscreenExit,
  play: SemIcons.play,
  pause: SemIcons.pause,
  repeat: SemIcons.repeat,
  replay: SemIcons.replay,
  compare: SemIcons.compare,
  dashedBox: SemIcons.regionPick,
  thirdsGrid: SemIcons.thirdsGuides,
} as const satisfies Record<string, IconSource>

export type MediaIconName = keyof typeof MEDIA_ICON_MAP

export interface MediaIconProps {
  name: MediaIconName
  size?: number
  className?: string
  style?: React.CSSProperties
}

function toIconSize(px: number): IconSize {
  if (px <= 12) return 'xs'
  if (px <= 14) return 'sm'
  if (px <= 17) return 'md'
  if (px <= 20) return 'lg'
  return 'xl'
}

export function MediaIcon({
  name,
  size = 16,
  className,
}: MediaIconProps) {
  const icon = MEDIA_ICON_MAP[name] ?? SemIcons.info
  return <UiIcon icon={icon} size={toIconSize(size)} className={className} />
}
