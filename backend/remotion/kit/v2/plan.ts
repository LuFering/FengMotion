/**
 * 时间区间规划与校验（纯函数，不依赖 remotion，可直接 node 测试）。
 *
 * 这里集中处理三类上一轮 Agent 手写代码栽过的坑，组件内部都走这里：
 * - RC13 嵌套帧号：切点按整片帧号算，Sequence 的 from 却是段内帧号；混用后子镜头落在段外、整段全黑，
 *   或出现「burst cut invalid 2099-NaN」这种看不懂的断言。→ {@link planShots} 统一换算，非法区间给中文白话错误。
 * - RC9 静默截断：剪辑表比成片长时被悄悄截掉内容。→ {@link checkFits} 返回告警文字，组件据此报错，不悄悄截。
 * - 空段：某段没有任何镜头覆盖 → {@link coverageGaps} 找出空档。
 */

/** 一段镜头：段内帧号 [from, from + durationInFrames)。 */
export type ShotSpan = {from: number; durationInFrames: number; index: number}

export type PlanShotsInput = {
  /** 切点（整片帧号，严格递增）。 */
  cutsFilm: number[]
  /** 当前所在 Sequence 在整片里的起点与长度（帧）。不在 Sequence 里时 from=0、长度=整片。 */
  windowFrom: number
  windowFrames: number
  /** 只排到这一帧为止（整片帧号，不含）；默认窗口末尾。 */
  endFilm?: number
  /** 第一个切点之前要不要补一个镜头（index = -1，表示 intro / 第 0 个镜头）。默认 true：段首不留黑。 */
  fillHead?: boolean
  /** 报错时说明是谁，如「BeatCut（高潮段）」。 */
  label?: string
}

const fmtSec = (frames: number, fps: number) => `${(frames / fps).toFixed(2)} 秒`

/**
 * 把整片帧号的切点换成当前 Sequence 内的镜头区间（段内帧号），首尾补齐，保证窗口内没有空档。
 * 非法输入（NaN、切点不递增、区间为空）直接抛中文错误，说明是哪个切点、怎么改。
 *
 * @example planShots({cutsFilm: [90, 105, 120], windowFrom: 60, windowFrames: 120}) // → [{from: 0..}, {from: 30..}, ...]
 */
export function planShots(input: PlanShotsInput, fps = 30): ShotSpan[] {
  const label = input.label ?? 'BeatCut'
  const {cutsFilm, windowFrom, windowFrames} = input
  if (!Number.isFinite(windowFrom) || !Number.isFinite(windowFrames) || windowFrames <= 0) {
    throw new Error(`${label}：所在片段的位置算不出来（起点 ${windowFrom}、长度 ${windowFrames} 帧）。外层 <Sequence> 的 from / durationInFrames 必须是正常数字，检查是不是把毫秒或秒直接当帧号传了。`)
  }
  const winEnd = windowFrom + windowFrames
  const end = Math.min(winEnd, input.endFilm ?? winEnd)
  if (!Number.isFinite(end)) throw new Error(`${label}：结束位置不是数字（收到 ${input.endFilm}）。用 toMs（整首歌的毫秒）指定结束，不要传帧号。`)
  cutsFilm.forEach((c, i) => {
    if (!Number.isFinite(c)) throw new Error(`${label}：第 ${i + 1} 个切点不是数字（收到 ${c}）。切点应由 kit 按节拍算出，不要自己拼帧号；如果传了 fromMs / toMs，确认它们是毫秒数字。`)
    if (i > 0 && c <= cutsFilm[i - 1]) throw new Error(`${label}：第 ${i + 1} 个切点（第 ${c} 帧）不晚于上一个（第 ${cutsFilm[i - 1]} 帧），切点必须一个比一个晚。`)
  })
  if (end <= windowFrom) {
    throw new Error(`${label}：结束位置（整片第 ${end} 帧，${fmtSec(end, fps)}）在所在片段开始（第 ${windowFrom} 帧，${fmtSec(windowFrom, fps)}）之前，这一段一个镜头也排不下。检查 toMs 是不是写成了段内时间——kit 的 fromMs / toMs 一律按整首歌的时间算。`)
  }
  /* 只留窗口内的切点 */
  const inside = cutsFilm.filter((c) => c >= windowFrom && c < end)
  const spans: ShotSpan[] = []
  const fillHead = input.fillHead ?? true
  const first = inside.length ? inside[0] : end
  if (fillHead && first > windowFrom) spans.push({from: 0, durationInFrames: first - windowFrom, index: -1})
  inside.forEach((c, i) => {
    const to = i + 1 < inside.length ? inside[i + 1] : end
    if (to > c) spans.push({from: c - windowFrom, durationInFrames: to - c, index: i})
  })
  return spans
}

/**
 * 找出 [0, total) 里没有被任何区间覆盖的空档（帧）。出片自检用：空档就是会黑屏的地方。
 *
 * @example coverageGaps([{from: 0, durationInFrames: 60}, {from: 90, durationInFrames: 30}], 150) // [{from: 60, to: 90}, {from: 120, to: 150}]
 */
export function coverageGaps(spans: {from: number; durationInFrames: number}[], total: number, minFrames = 1): {from: number; to: number}[] {
  const sorted = spans.filter((s) => s.durationInFrames > 0).map((s) => ({s: s.from, e: s.from + s.durationInFrames})).sort((a, b) => a.s - b.s)
  const gaps: {from: number; to: number}[] = []
  let cursor = 0
  for (const r of sorted) {
    if (r.s - cursor >= minFrames) gaps.push({from: cursor, to: Math.min(r.s, total)})
    cursor = Math.max(cursor, r.e)
    if (cursor >= total) break
  }
  if (total - cursor >= minFrames) gaps.push({from: cursor, to: total})
  return gaps.filter((g) => g.to > g.from)
}

export type FitCheck = {
  /** 内容长度能放进可用时长。 */
  ok: boolean
  /** 放不下的部分（毫秒，内容比可用时长长多少）。 */
  overflowMs: number
  /** 可用时长比内容长多少（毫秒）：这段在片尾会没有画面。 */
  underflowMs: number
  /** 中文说明；ok 且没有明显空尾时为 null。 */
  message: string | null
}

/**
 * 内容（如口播剪辑后的总长）能不能放进可用时长（如 Composition / 外层 Sequence 的长度）。
 * 放不下时不要截：返回 ok=false 与说明，由组件报错（RC9：上一轮剪辑代码悄悄截掉了结尾的话）。
 * 可用时长多出 tolerance 以上会提示片尾空画面。
 *
 * @example checkFits(cut.durationMs, durationInFrames, fps, '口播剪辑')
 */
export function checkFits(contentMs: number, availableFrames: number, fps: number, label = '内容', toleranceMs = 500): FitCheck {
  const availableMs = (availableFrames / fps) * 1000
  const overflowMs = Math.max(0, Math.round(contentMs - availableMs))
  const underflowMs = Math.max(0, Math.round(availableMs - contentMs))
  const sec = (ms: number) => (ms / 1000).toFixed(2)
  if (overflowMs > 1000 / fps) {
    return {ok: false, overflowMs, underflowMs: 0,
      message: `${label}有 ${sec(contentMs)} 秒，但这里只有 ${sec(availableMs)} 秒（${availableFrames} 帧），最后 ${sec(overflowMs)} 秒会被截掉。` +
        `把 film.config.json 和 <Composition> 的 durationInFrames 改成至少 ${Math.ceil((contentMs / 1000) * fps)}（= msToFrame(cut.durationMs, fps)），或者在剪辑时少保留一些内容。`}
  }
  if (underflowMs > toleranceMs) {
    return {ok: true, overflowMs: 0, underflowMs,
      message: `${label}只有 ${sec(contentMs)} 秒，这里留了 ${sec(availableMs)} 秒，最后 ${sec(underflowMs)} 秒没有画面（会黑屏）。把时长改成 ${Math.ceil((contentMs / 1000) * fps)} 帧左右，或在片尾补结尾卡。`}
  }
  return {ok: true, overflowMs: 0, underflowMs, message: null}
}
