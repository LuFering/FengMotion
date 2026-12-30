import { DEFAULT_HARNESS_ID, normalizeHarnessId, permissionOptions, type PermissionMode } from '@/features/harness/model/harnesses'

/** 只持久化全局偏好。旧版导入文件也走同一白名单。 */
export type ThemeId = 'dark' | 'light' | 'tactile'
export type FontScale = 'compact' | 'normal' | 'large'
export type SendKeyMode = 'enter' | 'mod-enter'
export type FollowUpBehavior = 'queue' | 'steer'
export type Startup = 'home' | 'projects' | 'last'

export interface Settings {
  /* ── 外观 ── */
  theme: ThemeId
  followSystemTheme: boolean
  fontScale: FontScale
  reduceMotion: boolean

  /* ── 通用交互 ── */
  sendKey: SendKeyMode
  followUpBehavior: FollowUpBehavior
  notifyOnComplete: boolean
  notificationSound: boolean

  startup: Startup

  /* ── AI 与模型 ── */
  defaultPermissionMode: PermissionMode
  harness: string
  model: string
  reasoningEffort: string
  autoExpandThinking: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  followSystemTheme: false,
  fontScale: 'normal',
  reduceMotion: false,

  sendKey: 'enter',
  followUpBehavior: 'queue',
  notifyOnComplete: false,
  notificationSound: true,

  startup: 'home',

  defaultPermissionMode: 'full_access',
  harness: DEFAULT_HARNESS_ID,
  model: '',
  reasoningEffort: '',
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
const SEND_KEYS: readonly SendKeyMode[] = ['enter', 'mod-enter']
const FOLLOW_UPS: readonly FollowUpBehavior[] = ['queue', 'steer']
const listeners = new Set<() => void>()

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function notifySettingsChanged() {
  for (const fn of listeners) fn()
}

/**
 * 逐项收口：任何来自本机存储或外部偏好文件的损坏/过时字段都会被安全归一化，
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
  const reduceMotion = input.reduceMotion === true

  const sendKey: SendKeyMode = input.sendKey && SEND_KEYS.includes(input.sendKey)
    ? input.sendKey
    : DEFAULT_SETTINGS.sendKey
  const followUpBehavior: FollowUpBehavior = input.followUpBehavior && FOLLOW_UPS.includes(input.followUpBehavior)
    ? input.followUpBehavior
    : DEFAULT_SETTINGS.followUpBehavior
  const notifyOnComplete = input.notifyOnComplete === true

  const harness = normalizeHarnessId(input.harness) || DEFAULT_SETTINGS.harness
  const model = typeof input.model === 'string' ? input.model.trim() : ''
  const reasoningEffort = typeof input.reasoningEffort === 'string' ? input.reasoningEffort.trim() : ''
  const autoExpandThinking = input.autoExpandThinking === true

  return {
    theme,
    followSystemTheme,
    fontScale,
    reduceMotion,
    sendKey,
    followUpBehavior,
    notifyOnComplete,
    notificationSound: input.notificationSound !== false,
    startup: input.startup === 'projects' || input.startup === 'last' ? input.startup : 'home',
    defaultPermissionMode: permissionOptions.find(option => option.value === input.defaultPermissionMode)?.value ?? DEFAULT_SETTINGS.defaultPermissionMode,
    harness,
    model,
    reasoningEffort,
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

/* ── 偏好导出 / 导入 ──────────────────────────────── */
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
  const name = `fengmotion-preferences-${stamp}.json`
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
    throw new Error('不是 FengMotion 的设置偏好文件')
  }
  if (typeof d.version !== 'number' || !Number.isInteger(d.version) || d.version < 1) {
    throw new Error('偏好文件版本无效')
  }
  if (d.version > PRESET_BUNDLE_VERSION) {
    throw new Error('偏好文件版本高于当前应用，请升级后再导入')
  }
  if (!d.settings || typeof d.settings !== 'object' || Array.isArray(d.settings)) {
    throw new Error('偏好文件中没有设置内容')
  }
  return normalizeSettings(d.settings)
}

/* ── 本地临时缓存清理工具 ───────────────────────────────────── */

/** 清理本机残留的未发送对话草稿，返回清除条数。 */
export async function clearDraftCaches(): Promise<number> {
  const { clearCachedDrafts } = await import('@/features/chat/model/draft/draftStore')
  return clearCachedDrafts()
}
