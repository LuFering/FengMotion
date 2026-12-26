/**
 * 监视器画面来源：实时画面（运行工程源码）还是这一版成片。
 *
 * - 没有实时预览 → 成片；
 * - 有成片可放时，实时画面还没出来（首帧未就绪）或运行出错 → 先放成片，实时预览在后台继续加载，
 *   就绪 / 修好后自动切回实时（standby）；
 * - 编译失败但已有上一次成功的画面 → 仍是实时（预览服务继续提供上一次结果）；
 * - 没有成片可放 → 实时，由实时画面自己显示加载与报错。
 *
 * 画面区与时间线必须用同一个判定，否则会出现「画面放成片、轨道却是实时」的错位。
 */
export type LiveStageMode = 'film' | 'live' | 'standby'

export interface LiveFallbackInput {
  meta: unknown | null
  runtimeError: string | null
}

export function liveStageMode(live: LiveFallbackInput | null, hasFilm: boolean): LiveStageMode {
  if (!live) return 'film'
  if (!hasFilm) return 'live'
  if (!live.meta || live.runtimeError) return 'standby'
  return 'live'
}

/** 画面下方提示条：实时预览出了什么问题；没有问题返回 null */
export function liveIssue(live: { buildError: string | null; runtimeError: string | null; meta?: unknown } | null, mode: LiveStageMode): { kind: string; detail: string; note: string } | null {
  if (!live) return null
  if (live.runtimeError) return { kind: '实时预览出错', detail: live.runtimeError, note: mode === 'standby' ? '正在播放成片' : '' }
  if (live.buildError) return { kind: '编译失败', detail: live.buildError, note: mode === 'standby' ? '正在播放成片' : live.meta === null ? '首版画面尚未生成' : '画面停在上一次成功的结果' }
  return null
}
