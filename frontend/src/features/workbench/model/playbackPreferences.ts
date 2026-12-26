import { useState } from 'react'

const defaults = {
  repeat: false,
  mute: false,
  selection: false,
  dense: false,
  clock: 'timecode' as 'timecode' | 'seconds' | 'frames',
}
type Preferences = typeof defaults
const prefix = 'fengmotion:workbench:playback:'
export function playbackValue<K extends keyof Preferences>(key: K): Preferences[K] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(prefix + key) ?? 'null')
    if (key === 'clock' ? value === 'frames' || value === 'seconds' : typeof value === 'boolean') {
      return value as Preferences[K]
    }
  } catch { /* 使用初始值 */ }
  return defaults[key]
}

export function rememberPlayback<K extends keyof Preferences>(key: K, value: Preferences[K]) {
  try { localStorage.setItem(prefix + key, JSON.stringify(value)) } catch { /* 仅本次有效 */ }
}

export function usePlaybackPreference<K extends keyof Preferences>(key: K) {
  const [value, set] = useState(() => playbackValue(key))
  return [value, (next: Preferences[K]) => {
    set(next)
    rememberPlayback(key, next)
  }] as const
}
