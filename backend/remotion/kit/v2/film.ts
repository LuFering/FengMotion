/**
 * 整片时间换算（kit 内部共用，也导出给项目用）。
 *
 * 为什么需要：Remotion 的 useCurrentFrame() 在 <Sequence> 里返回「段内帧」，而节拍、高潮点、字幕都是按整首歌 / 整片算的。
 * 上一轮 Agent 在嵌套 Sequence 里混用绝对帧和段内帧，子镜头全落在段外，高潮 16 秒全黑（RC13）。
 * kit 组件一律在内部用这里的 hook 拿「整片帧号」与「所在段的窗口」，对外只收毫秒（整片时间），调用方不用再传 offsetFrames。
 */
import {useContext} from 'react'
import {Internals, useCurrentFrame, useVideoConfig} from 'remotion'

/** 当前组件所在 Sequence 的窗口（整片帧号）；不在任何 Sequence 里时就是整片。 */
export type FilmWindow = {
  /** 段的起点（整片帧号）。 */
  from: number
  /** 段长（帧）。 */
  durationInFrames: number
  /** 是否在某个 Sequence 里。 */
  inSequence: boolean
}

/**
 * 当前所在 Sequence 在整片里的位置。嵌套多层 Sequence 时 from 已经累加好。
 *
 * @example const {from, durationInFrames} = useSequenceWindow()
 */
export function useSequenceWindow(): FilmWindow {
  const ctx = useContext(Internals.SequenceContext)
  const {durationInFrames} = useVideoConfig()
  if (!ctx) return {from: 0, durationInFrames, inSequence: false}
  return {from: ctx.cumulatedFrom + ctx.relativeFrom, durationInFrames: ctx.durationInFrames, inSequence: true}
}

/**
 * 整片帧号：不管嵌套几层 Sequence，都返回从成片第 0 帧算起的帧号。
 * 节拍 / 高潮点 / 字幕这类「按整首歌算」的时间都用它比较，不要用 useCurrentFrame()。
 *
 * @example const filmFrame = useFilmFrame(); const ms = frameToMs(filmFrame, fps)
 */
export function useFilmFrame(): number {
  const frame = useCurrentFrame()
  const win = useSequenceWindow()
  return frame + win.from
}
