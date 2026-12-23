import { HARNESSES } from '@/features/harness/model/harnesses'

/**
 * 设置的数据模型与本机持久化。
 *
 * 覆盖五大核心域：
 *   · 通用（输入快捷键、插话/排队策略、完成提醒、本地服务连接）
 *   · 外观（三主题、跟随系统、字号、工作台时间线密度、减弱动效）
 *   · 创作预设（一键场景预设、画幅/时长/帧率/分辨率、预览回放与时间格式）
 *   · AI 与模型（默认引擎/模型/思考强度、全局导演风格说明、思考过程展开）
 *   · 数据与存储（预设导出/导入、草稿与布局缓存清理、恢复默认）
 */

export type ThemeId = 'dark' | 'light' | 'tactile'
export type FontScale = 'compact' | 'normal' | 'large'
export type TimelineDensity = 'standard' | 'compact'
export type SendKeyMode = 'enter' | 'mod-enter'
export type FollowUpBehavior = 'queue' | 'steer'
export type AspectRatio = '16:9' | '9:16' | '1:1'
export type TargetDuration = 15 | 30 | 60 | 90
export type VideoFps = 24 | 30 | 60
export type VideoResolution = '720p' | '1080p' | '4k'
export type TimeDisplay = 'timecode' | 'seconds' | 'frames'

export interface Settings {
  /* ── 外观 ── */
  theme: ThemeId
  followSystemTheme: boolean
  fontScale: FontScale
  timelineDensity: TimelineDensity
  reduceMotion: boolean

  /* ── 通用交互 ── */
  sendKey: SendKeyMode
  followUpBehavior: FollowUpBehavior
  notifyOnComplete: boolean

  /* ── 创作与渲染预设 ── */
  aspectRatio: AspectRatio
  targetDuration: TargetDuration
  fps: VideoFps
  resolution: VideoResolution
  previewLoop: boolean
  loopSelectionByDefault: boolean
  previewMuted: boolean
  timeDisplay: TimeDisplay

  /* ── AI 与模型 ── */
  harness: string
  model: string
  reasoningEffort: string
  directorPrompt: string
  autoExpandThinking: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  followSystemTheme: false,
  fontScale: 'normal',
  timelineDensity: 'standard',
  reduceMotion: false,

  sendKey: 'enter',
  followUpBehavior: 'queue',
  notifyOnComplete: false,

  aspectRatio: '16:9',
  targetDuration: 30,
  fps: 30,
  resolution: '1080p',
  previewLoop: true,
  loopSelectionByDefault: false,
  previewMuted: false,
  timeDisplay: 'timecode',

  harness: 'deepseek',
  model: 'deepseek-chat',
  reasoningEffort: '',
  directorPrompt: '',
  autoExpandThinking: false,
}

/** 反馈与开源仓库入口 */
export const FEEDBACK = {
  email: '' as string,
  issuesUrl: 'https://github.com/LuFering/FengMotion/issues/new/choose',
  repoUrl: 'https://github.com/LuFering/FengMotion',
  issuesListUrl: 'https://github.com/LuFering/FengMotion/issues',
} as const

const STORE = 'fengmotion:settings'

const FONT_SCALES: readonly FontScale[] = ['compact', 'normal', 'large']
const DENSITIES: readonly TimelineDensity[] = ['standard', 'compact']
const SEND_KEYS: readonly SendKeyMode[] = ['enter', 'mod-enter']
const FOLLOW_UPS: readonly FollowUpBehavior[] = ['queue', 'steer']
const RATIOS: readonly AspectRatio[] = ['16:9', '9:16', '1:1']
const DURATIONS: readonly TargetDuration[] = [15, 30, 60, 90]
const FPS_VALUES: readonly VideoFps[] = [24, 30, 60]
const RESOLUTIONS: readonly VideoResolution[] = ['720p', '1080p', '4k']
const TIME_DISPLAYS: readonly TimeDisplay[] = ['timecode', 'seconds', 'frames']

const listeners = new Set<() => void>()

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function notifySettingsChanged() {
  for (const fn of listeners) fn()
}

/**
 * 逐项收口：任何来自本机存储或外部预设文件的损坏/过时字段都会被安全归一化，
 * 且自动剔除已废弃字段（如旧版壁纸与启动页）。
 */
export function normalizeSettings(input: Partial<Settings>): Settings {
  const theme: ThemeId = input.theme === 'light' || input.theme === 'dark' || input.theme === 'tactile'
    ? input.theme
    : DEFAULT_SETTINGS.theme
  const followSystemTheme = input.followSystemTheme === true
  const fontScale: FontScale = input.fontScale && FONT_SCALES.includes(input.fontScale)
    ? input.fontScale
    : DEFAULT_SETTINGS.fontScale
  const timelineDensity: TimelineDensity = input.timelineDensity && DENSITIES.includes(input.timelineDensity)
    ? input.timelineDensity
    : DEFAULT_SETTINGS.timelineDensity
  const reduceMotion = input.reduceMotion === true

  const sendKey: SendKeyMode = input.sendKey && SEND_KEYS.includes(input.sendKey)
    ? input.sendKey
    : DEFAULT_SETTINGS.sendKey
  const followUpBehavior: FollowUpBehavior = input.followUpBehavior && FOLLOW_UPS.includes(input.followUpBehavior)
    ? input.followUpBehavior
    : DEFAULT_SETTINGS.followUpBehavior
  const notifyOnComplete = input.notifyOnComplete === true

  const aspectRatio: AspectRatio = input.aspectRatio && RATIOS.includes(input.aspectRatio)
    ? input.aspectRatio
    : DEFAULT_SETTINGS.aspectRatio
  const targetDuration: TargetDuration = typeof input.targetDuration === 'number' && DURATIONS.includes(input.targetDuration as TargetDuration)
    ? (input.targetDuration as TargetDuration)
    : DEFAULT_SETTINGS.targetDuration
  const fps: VideoFps = typeof input.fps === 'number' && FPS_VALUES.includes(input.fps as VideoFps)
    ? (input.fps as VideoFps)
    : DEFAULT_SETTINGS.fps
  const resolution: VideoResolution = input.resolution && RESOLUTIONS.includes(input.resolution)
    ? input.resolution
    : DEFAULT_SETTINGS.resolution
  const previewLoop = input.previewLoop === undefined ? DEFAULT_SETTINGS.previewLoop : input.previewLoop === true
  const loopSelectionByDefault = input.loopSelectionByDefault === true
  const previewMuted = input.previewMuted === true
  const timeDisplay: TimeDisplay = input.timeDisplay && TIME_DISPLAYS.includes(input.timeDisplay)
    ? input.timeDisplay
    : DEFAULT_SETTINGS.timeDisplay

  const h = HARNESSES.find((x) => x.id === input.harness) ?? HARNESSES[0]
  const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : h.models[0]
  const reasoningEffort = typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : ''
  const directorPrompt = typeof input.directorPrompt === 'string' ? input.directorPrompt.slice(0, 600) : ''
  const autoExpandThinking = input.autoExpandThinking === true

  return {
    theme,
    followSystemTheme,
    fontScale,
    timelineDensity,
    reduceMotion,
    sendKey,
    followUpBehavior,
    notifyOnComplete,
    aspectRatio,
    targetDuration,
    fps,
    resolution,
    previewLoop,
    loopSelectionByDefault,
    previewMuted,
    timeDisplay,
    harness: h.id,
    model,
    reasoningEffort,
    directorPrompt,
    autoExpandThinking,
  }
}

/** 读取持久化设置；兼容旧版仅存 fengmotion:theme 的迁移。 */
export function loadSettings(): Settings {
  let rawObj: Partial<Settings> = {}
  try {
    const raw = localStorage.getItem(STORE)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        rawObj = parsed as Partial<Settings>
      }
    } else {
      const legacyTheme = localStorage.getItem('fengmotion:theme')
      if (legacyTheme === 'light' || legacyTheme === 'tactile' || legacyTheme === 'dark') {
        rawObj = { theme: legacyTheme }
      }
    }
  } catch {
    /* localStorage 不可用 → 回退默认 */
  }
  return normalizeSettings(rawObj)
}

export function saveSettings(s: Settings): boolean {
  try {
    localStorage.setItem(STORE, JSON.stringify(normalizeSettings(s)))
    notifySettingsChanged()
    return true
  } catch {
    return false
  }
}

/* ── 创作预设与偏好导出 / 导入 ──────────────────────────────── */
const PRESET_BUNDLE_APP = 'fengmotion-desktop'
const PRESET_BUNDLE_VERSION = 2

export interface SettingsPresetBundle {
  app: string
  version: number
  exportedAt: string
  settings: Settings
}

export function exportSettingsBundle(settings: Settings): SettingsPresetBundle {
  return {
    app: PRESET_BUNDLE_APP,
    version: PRESET_BUNDLE_VERSION,
    exportedAt: new Date().toISOString(),
    settings: normalizeSettings(settings),
  }
}

export function downloadSettingsBundle(settings: Settings): string {
  const data = exportSettingsBundle(settings)
  const text = JSON.stringify(data, null, 2)
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  const name = `fengmotion-presets-${stamp}.json`
  const blob = new Blob([text], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
  return name
}

export function readSettingsBundle(raw: string): Settings {
  let data: unknown
  try { data = JSON.parse(raw) } catch { throw new Error('不是合法的 JSON 文件') }
  const d = data as Partial<SettingsPresetBundle> | null
  if (!d || typeof d !== 'object' || d.app !== PRESET_BUNDLE_APP) {
    throw new Error('不是 FengMotion 的设置预设文件')
  }
  if (typeof d.version !== 'number' || !Number.isInteger(d.version) || d.version < 1) {
    throw new Error('预设文件版本无效')
  }
  if (d.version > PRESET_BUNDLE_VERSION) {
    throw new Error('预设文件版本高于当前应用，请升级后再导入')
  }
  if (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings)) {
    throw new Error('预设文件中没有设置内容')
  }
  return normalizeSettings(d.settings)
}

/* ── 本地临时缓存清理工具 ───────────────────────────────────── */

/** 清理本机残留的未发送对话草稿，返回清除条数。 */
export function clearDraftCaches(): number {
  try {
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('fengmotion:session-draft:v1:'))
    for (const k of keys) localStorage.removeItem(k)
    return keys.length
  } catch {
    return 0
  }
}

/** 重置拖拽记录过的工作台分栏宽度、时间线高度与轨道折叠状态，返回清除条数。 */
export function resetWorkbenchLayoutCaches(): number {
  try {
    const keys = Object.keys(localStorage).filter((k) =>
      k === 'fengmotion:workbench:chat-width:v4'
      || k.startsWith('fm-tl-height:')
      || k.startsWith('fm-tl-groups:'),
    )
    for (const k of keys) localStorage.removeItem(k)
    return keys.length
  } catch {
    return 0
  }
}
