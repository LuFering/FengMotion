import type { Settings } from '@/features/settings/model/settings-model'

export function launchTheme(settings: Pick<Settings, 'theme' | 'followSystemTheme'>, dark: boolean) {
  return settings.followSystemTheme ? (dark ? 'dark' : 'light') : settings.theme
}

/** 重载仍要等壳交付端口，但不再播放片头。调试参数只消费一次。 */
export function shouldPlayIntro(desktop: boolean, replay: boolean, seen: boolean) {
  return replay || (desktop && !seen)
}

export type Readiness = 'backend' | 'page' | 'ready' | 'failed'
export type Phase = 'compose' | 'wait' | 'fly' | 'still' | 'finish' | 'failed'

export function nextPhase(phase: Phase, readiness: Readiness, reduce: boolean, event: 'sync' | 'awake' | 'skip'): Phase {
  if (readiness === 'failed') return 'failed'
  if (phase === 'finish' || phase === 'failed') return phase
  if (reduce || phase === 'still') return readiness === 'ready' ? 'finish' : 'still'
  if (event === 'skip' && readiness === 'ready') return 'finish'
  if (phase === 'wait' || event === 'awake') return readiness === 'ready' ? 'fly' : 'wait'
  return phase
}
