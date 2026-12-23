import type {
  AspectRatio,
  FontScale,
  FollowUpBehavior,
  SendKeyMode,
  TargetDuration,
  ThemeId,
  TimeDisplay,
  TimelineDensity,
  VideoFps,
  VideoResolution,
} from '@/features/settings/model/settings-model'

/** 主题样片定义（三套主题） */
export const THEMES: Array<{ id: ThemeId; label: string }> = [
  { id: 'dark', label: '深色' },
  { id: 'light', label: '浅色' },
  { id: 'tactile', label: '纸感' },
]

export const FONT_SCALES: Array<{ value: FontScale; label: string }> = [
  { value: 'compact', label: '紧凑' },
  { value: 'normal', label: '标准' },
  { value: 'large', label: '舒适' },
]

export const TIMELINE_DENSITIES: Array<{ value: TimelineDensity; label: string }> = [
  { value: 'standard', label: '标准' },
  { value: 'compact', label: '紧凑' },
]

export const SEND_KEY_OPTIONS: Array<{ value: SendKeyMode; label: string }> = [
  { value: 'enter', label: 'Enter 发送' },
  { value: 'mod-enter', label: 'Ctrl+Enter' },
]

export const FOLLOW_UP_OPTIONS: Array<{ value: FollowUpBehavior; label: string }> = [
  { value: 'queue', label: '加入队列' },
  { value: 'steer', label: '立即插话' },
]

export const TIMEOUT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '15000', label: '15 秒' },
  { value: '30000', label: '30 秒' },
  { value: '60000', label: '60 秒' },
]

/* ── 创作与渲染一键场景预设 ───────────────────────────────── */
export interface CreationScenePreset {
  id: string
  name: string
  desc: string
  aspectRatio: AspectRatio
  targetDuration: TargetDuration
  fps: VideoFps
  resolution: VideoResolution
}

export const CREATION_SCENE_PRESETS: readonly CreationScenePreset[] = [
  {
    id: 'landscape-explainer',
    name: '横屏讲解 / 宣传',
    desc: 'B站、YouTube 与产品演示标准规格',
    aspectRatio: '16:9',
    targetDuration: 30,
    fps: 30,
    resolution: '1080p',
  },
  {
    id: 'vertical-short',
    name: '竖屏短视频 / 广告',
    desc: '抖音、小红书与 Reels 竖屏快节奏',
    aspectRatio: '9:16',
    targetDuration: 15,
    fps: 30,
    resolution: '1080p',
  },
  {
    id: 'cinema-4k',
    name: '电影感 4K 成片',
    desc: '24fps 电影帧率与 4K 高清输出',
    aspectRatio: '16:9',
    targetDuration: 60,
    fps: 24,
    resolution: '4k',
  },
  {
    id: 'square-motion',
    name: '方形社媒动效',
    desc: '60fps 丝滑动画卡片与产品循环展示',
    aspectRatio: '1:1',
    targetDuration: 15,
    fps: 60,
    resolution: '1080p',
  },
] as const

export const ASPECT_RATIO_OPTIONS: Array<{ value: AspectRatio; label: string }> = [
  { value: '16:9', label: '16:9 横屏' },
  { value: '9:16', label: '9:16 竖屏' },
  { value: '1:1', label: '1:1 方形' },
]

export const DURATION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '15', label: '15 秒' },
  { value: '30', label: '30 秒' },
  { value: '60', label: '60 秒' },
  { value: '90', label: '90 秒' },
]

export const FPS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '24', label: '24 fps' },
  { value: '30', label: '30 fps' },
  { value: '60', label: '60 fps' },
]

export const RESOLUTION_OPTIONS: Array<{ value: VideoResolution; label: string }> = [
  { value: '720p', label: '720p' },
  { value: '1080p', label: '1080p' },
  { value: '4k', label: '4K' },
]

export const TIME_DISPLAY_OPTIONS: Array<{ value: TimeDisplay; label: string }> = [
  { value: 'timecode', label: '时间码' },
  { value: 'seconds', label: '秒数' },
  { value: 'frames', label: '帧数' },
]

/* ── AI 全局导演风格快捷预设 ──────────────────────────────── */
export const DIRECTOR_STYLE_PRESETS: ReadonlyArray<{ id: string; label: string; prompt: string }> = [
  {
    id: 'clean-tech',
    label: '极简科技演示',
    prompt: '整体保持高对比极简排版，动效克制流畅，核心数据与标题居中突出，避免花哨转场与高频闪烁。',
  },
  {
    id: 'fast-explainer',
    label: '快节奏口播科普',
    prompt: '节奏明快，每 3–5 秒切换视觉重点；中文字幕清晰易读、关键词重点标注，配合简洁图形辅助说明。',
  },
  {
    id: 'cinematic-story',
    label: '电影叙事氛围',
    prompt: '注重光影层次与情绪留白，镜头推进平缓有呼吸感，字幕克制置底，保持统一色调与叙事节奏。',
  },
]

/** 「设置与偏好」占用量：真实量一下 localStorage 里的设置 JSON */
export function settingsBytes(): number {
  try {
    const raw = localStorage.getItem('fengmotion:settings') ?? ''
    return Math.max(1, Math.ceil(new TextEncoder().encode(raw).byteLength / 1024))
  } catch { return 0 }
}
