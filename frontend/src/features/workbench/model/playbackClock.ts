/** 播放时只通知时码、播放头和循环边界。暂停或定位后再同步编辑所用的 React 快照。 */
export function createPlaybackClock() {
  let seconds = 0
  const listeners = new Set<() => void>()
  return {
    getTime: () => seconds,
    setTime(value: number) {
      if (!Number.isFinite(value) || value < 0 || value === seconds) return
      seconds = value
      listeners.forEach(notify => notify())
    },
    subscribe(notify: () => void) {
      listeners.add(notify)
      return () => { listeners.delete(notify) }
    },
  }
}

export type PlaybackClock = ReturnType<typeof createPlaybackClock>

export function resumeLiveSeconds(seconds: number, fps: number, frames: number) {
  const frame = Math.round(seconds * fps)
  return Math.min(Math.max(0, frame), frames - 1) / fps
}
