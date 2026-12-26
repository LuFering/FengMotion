import type {
  FontScale,
  FollowUpBehavior,
  SendKeyMode,
  ThemeId,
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
