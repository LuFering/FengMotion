/**
 * 节拍驱动的组件：useBeat（当前帧的节拍状态）、BeatCut（按拍轮换子镜头）、BeatPulse（按拍缩放/闪亮的包裹层）。
 * 节拍数据格式见 beats.ts 的 BeatData（毫秒）。
 */
import React, {useMemo} from 'react'
import {AbsoluteFill, Sequence, useCurrentFrame, useVideoConfig} from 'remotion'
import {beatInfoAt, cutsOnBeats, type BeatData, type BeatInfo, type CutsOnBeatsOptions} from './beats'

/**
 * 当前帧的节拍状态：beatIndex、pulse（拍上 1 → 衰减到 0）、isDownbeat、section、energy。
 * 注意：在 Sequence 里调用时帧号是局部的，传 offsetFrames（该 Sequence 的 from）换回整片帧号。
 *
 * @example const {pulse, energy} = useBeat(beats); <div style={{transform: `scale(${1 + pulse * 0.06 * energy})`}} />
 */
export function useBeat(beats: BeatData, options: {offsetFrames?: number; decayBeats?: number} = {}): BeatInfo {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  return beatInfoAt(beats, frame + (options.offsetFrames ?? 0), fps, {decayBeats: options.decayBeats})
}

export type BeatCutProps = CutsOnBeatsOptions & {
  beats: BeatData
  /** 轮换的子镜头；切点数多于子镜头时循环使用。 */
  children: React.ReactNode[]
  /** 第一个切点之前显示哪个子镜头，默认第 0 个。 */
  intro?: React.ReactNode
  /** 最后一个切点之后到片尾的帧数，默认 1 拍。 */
  tailFrames?: number
  /** 只切到这一帧为止（不含），默认整片 durationInFrames。 */
  endFrame?: number
}

/**
 * 按拍切换子镜头的容器：切点由 cutsOnBeats 算出（默认每拍一切、提前 1 帧），保证画面切换落在鼓点上。
 * 每个子镜头内部 useCurrentFrame() 从 0 开始。
 *
 * @example
 * <BeatCut beats={beats} every={2} fromMs={30000} toMs={60000}>
 *   {[<ShotA />, <ShotB />, <ShotC />]}
 * </BeatCut>
 */
export const BeatCut: React.FC<BeatCutProps> = ({beats, children, intro, tailFrames, endFrame, ...options}) => {
  const {fps, durationInFrames} = useVideoConfig()
  const end = endFrame ?? durationInFrames
  const cuts = useMemo(() => cutsOnBeats(beats, fps, options).filter((f) => f < end),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [beats, fps, end, options.every, options.phase, options.lead, options.fromMs, options.toMs, options.downbeatsOnly, options.minGapFrames, options.durationMs])
  const shots = React.Children.toArray(children)
  if (!shots.length) return null
  const lastLen = tailFrames ?? (cuts.length >= 2 ? cuts[cuts.length - 1] - cuts[cuts.length - 2] : fps)
  return (
    <AbsoluteFill>
      {intro && cuts.length && cuts[0] > 0 ? <Sequence from={0} durationInFrames={cuts[0]} name="beat-intro">{intro}</Sequence> : null}
      {cuts.map((from, i) => {
        const to = i + 1 < cuts.length ? cuts[i + 1] : Math.min(end, from + lastLen)
        if (to <= from) return null
        return <Sequence key={from} from={from} durationInFrames={to - from} name={`beat-${i + 1}`}>{shots[i % shots.length]}</Sequence>
      })}
    </AbsoluteFill>
  )
}

export type BeatPulseProps = {
  beats: BeatData
  children?: React.ReactNode
  /** 拍上的放大幅度，默认 0.06（按能量缩放：高潮段满幅，安静段约 1/5）。 */
  scale?: number
  /** 拍上的提亮幅度（brightness），默认 0.25。 */
  flash?: number
  /** 只在重拍上跳，默认 false。 */
  downbeatsOnly?: boolean
  offsetFrames?: number
  style?: React.CSSProperties
}

/**
 * 包一层：每拍轻微放大 + 提亮，强度随段落能量变化。适合包住整镜画面或标题。
 *
 * @example <BeatPulse beats={beats}><Img src={staticFile('uploads/cover.jpg')} /></BeatPulse>
 */
export const BeatPulse: React.FC<BeatPulseProps> = ({beats, children, scale = 0.06, flash = 0.25, downbeatsOnly = false, offsetFrames, style}) => {
  const b = useBeat(beats, {offsetFrames})
  const p = downbeatsOnly && !b.isDownbeat ? 0 : b.pulse * b.energy
  return (
    <AbsoluteFill style={{transform: `scale(${1 + p * scale})`, filter: flash ? `brightness(${1 + p * flash})` : undefined, ...style}}>
      {children}
    </AbsoluteFill>
  )
}
