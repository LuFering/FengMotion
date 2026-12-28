/**
 * 界面上的时间写法 —— 全站一套（由参考片库提出，2026-11-23）。
 *
 * 不用「分:秒:帧」：`00:30:00` 读起来像 30 分钟。需要帧精度的地方，
 * 在数值旁另写「第 N 帧」（formatFrame）。
 */

/** 播放读数：`分:秒`，非整秒保留一位小数（`0:04`、`0:04.5`、`12:05`）。 */
export function formatClock(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  const m = Math.floor(tenths / 600)
  const s = Math.floor((tenths % 600) / 10)
  const t = tenths % 10
  return `${m}:${String(s).padStart(2, '0')}${t === 0 ? '' : `.${t}`}`
}

export function formatRecentTime(iso: string, now = Date.now()): string {
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return ''
  const minutes = Math.floor((now - timestamp) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前`
  const date = new Date(timestamp)
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  if (timestamp >= yesterday.getTime()) return '昨天'
  const monthDay = `${date.getMonth() + 1}/${date.getDate()}`
  return date.getFullYear() === today.getFullYear() ? monthDay : `${date.getFullYear()}/${monthDay}`
}

/**
 * 起止范围：两端精度一致。任一端有小数时两端都写一位小数
 * （`0:03.4 – 0:08.0`，而不是 `0:03.4 – 0:08`），读起来才是同一把尺子。
 */
export function formatClockRange(start: number, end: number, sep = ' – '): string {
  const frac = (v: number) => Math.round(Math.max(0, v) * 10) % 10 !== 0
  if (!frac(start) && !frac(end)) return `${formatClock(start)}${sep}${formatClock(end)}`
  const fixed = (v: number) => {
    const tenths = Math.round(Math.max(0, v) * 10)
    const m = Math.floor(tenths / 600)
    const s = Math.floor((tenths % 600) / 10)
    return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`
  }
  return `${fixed(start)}${sep}${fixed(end)}`
}

/**
 * 工作台统一读数 `m:ss.s`：固定一位小数（`0:00.5`、`0:05.1`、`12:05.0`），
 * 顶栏、画面、时间线概览、对比共用。具体选区用 formatSelectionRange 保留毫秒。
 * 2026-11-26 新增，不改 formatClock 的既有行为。
 */
export function formatTenths(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  const m = Math.floor(tenths / 600)
  const s = Math.floor((tenths % 600) / 10)
  return `${m}:${String(s).padStart(2, '0')}.${tenths % 10}`
}

/** 起止范围的 `m:ss.s` 写法：`0:00.5–0:02.8` */
export function formatTenthsRange(start: number, end: number, sep = '–'): string {
  return `${formatTenths(start)}${sep}${formatTenths(end)}`
}

/** 已选范围和对应批注保留有效毫秒，至少一位小数，避免两个相邻帧读数相同。 */
export function formatSelectionRange(start: number, end: number): string {
  const stamp = (time: number) => formatMediaTime(time).replace(/^0(?=\d:)/, '').replace(/(\.\d+?)0+$/, '$1')
  return `${stamp(start)}–${stamp(end)}`
}

/** 时长的人话写法：「4 秒」「4.5 秒」「1 分 5 秒」。 */
export function formatDuration(seconds: number): string {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  if (tenths < 600) return `${tenths % 10 === 0 ? tenths / 10 : (tenths / 10).toFixed(1)} 秒`
  const m = Math.floor(tenths / 600)
  const s = Math.round((tenths % 600) / 10)
  return s === 0 ? `${m} 分` : `${m} 分 ${s} 秒`
}

/** 帧精度的补充说明：「第 102 帧」。帧号从 0 起，与 Remotion 一致。 */
export function formatFrame(seconds: number, fps: number): string {
  return `第 ${Math.max(0, Math.round(seconds * fps))} 帧`
}

/**
 * 媒体时间戳的权威写法：`mm:ss.mmm`，按毫秒四舍五入后再拆分（59.9996 → `01:00.000`，不会出现 `00:60`）。
 * 工作台引用条、监看区读数与对话输入框的目标胶囊共用这一个函数，同一帧只有一种读数。
 * 不假设帧率：任意视频文件都按秒计。
 */
export function formatMediaTime(seconds: number): string {
  const millis = Math.max(0, Math.round(seconds * 1000))
  const minutes = Math.floor(millis / 60000)
  const wholeSeconds = Math.floor(millis / 1000) % 60
  return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(millis % 1000).padStart(3, '0')}`
}
