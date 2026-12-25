export type LocalTimePhase = 'dawn' | 'day' | 'dusk' | 'night'

export const LOCAL_TIME_PHASE_LABEL: Record<LocalTimePhase, string> = {
  dawn: '清晨',
  day: '白昼',
  dusk: '黄昏',
  night: '夜间',
}

/** Resolve the current phase from the user's device-local clock and timezone. */
export function getLocalTimePhase(date: Date = new Date()): LocalTimePhase {
  if (!Number.isFinite(date.getTime())) return 'night'

  const localHour = date.getHours() + date.getMinutes() / 60
  if (localHour >= 5 && localHour < 8) return 'dawn'
  if (localHour >= 8 && localHour < 16.5) return 'day'
  if (localHour >= 16.5 && localHour < 20) return 'dusk'
  return 'night'
}

function smoothStep(low: number, high: number, value: number) {
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)))
  return t * t * (3 - 2 * t)
}

/** 以设备时间模拟一天的光照。周期跨过零点，和自动选景的时段边界相互独立。 */
export function getWindowLight(date: Date) {
  const hour = Number.isFinite(date.getTime()) ? date.getHours() + date.getMinutes() / 60 : 0
  const arc = (hour - 12.5) * Math.PI / 12
  const elevation = Math.cos(arc)
  const direction = Math.sin(arc)
  const night = 1 - smoothStep(-0.42, 0.15, elevation)
  const twilight = 1 - smoothStep(0, 0.6, Math.abs(elevation - 0.08))
  return {
    direction,
    elevation,
    night,
    twilight,
    // 低角度的晨昏光拉长投影，正午收短。
    stretch: 1 - Math.abs(elevation),
    fog: 1 - smoothStep(0, 0.93, elevation),
    lamps: 1 - smoothStep(-0.33, 0.32, elevation),
    moon: 1 - smoothStep(-0.24, 0.36, elevation),
  }
}

export function getLocalTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'local'
  } catch {
    return 'local'
  }
}
