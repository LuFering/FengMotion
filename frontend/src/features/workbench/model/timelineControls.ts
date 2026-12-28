/** 时间线快捷键：禁用 / 不可用时统一提前返回，不改选区或播放头（#29）。 */
export const TIMELINE_SHORTCUT_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', '[', ']', 'i', 'I', 'o', 'O', '+', '=', '-', '_', '0',
])
export function isTimelineShortcutKey(key: string): boolean {
  return TIMELINE_SHORTCUT_KEYS.has(key)
}

/** 至少能看清单帧（12 帧）所需的最大缩放；按实际 frameFps 计算，避免写死 30fps 假设（#30）。 */
export const MIN_VISIBLE_FRAMES = 12
export function frameAwareMaxZoom(maxZoom: number, limit: number, frameFps: number | undefined): number {
  const base = Math.max(1, Number.isFinite(maxZoom) ? maxZoom : 1)
  if (!frameFps || !Number.isFinite(frameFps) || frameFps <= 0 || !(limit > 0)) return base
  const framePrecisionZoom = (limit * frameFps) / MIN_VISIBLE_FRAMES
  return Number.isFinite(framePrecisionZoom) ? Math.max(base, framePrecisionZoom) : base
}
