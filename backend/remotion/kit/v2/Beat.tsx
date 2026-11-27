/**
 * 节拍驱动的组件：useBeat（当前帧的节拍状态）、BeatCut（按拍轮换子镜头）、BeatPulse（按拍缩放/闪亮的包裹层）。
 * 节拍数据格式见 beats.ts 的 BeatData（毫秒）。
 */
import React, {useMemo} from 'react'
import {AbsoluteFill, Audio, Sequence, staticFile, useVideoConfig} from 'remotion'
import {useFilmFrame} from './film'
import {beatInfoAt, cutsOnBeats, frameToMs, sectionAt, sectionPlan, type BeatData, type BeatInfo, type CutsOnBeatsOptions, type SectionRole, type SectionSpan} from './beats'

/**
 * 段落帧区间（intro/build/drop/break/outro），按段落安排镜头与动效强度。
 *
 * @example const plan = useSectionPlan(beats); const drop = plan.find((s) => s.role === 'drop')
 */
export function useSectionPlan(beats: BeatData): SectionSpan[] {
  const {fps} = useVideoConfig()
  return useMemo(() => sectionPlan(beats, fps), [beats, fps])
}

/**
 * 当前帧的节拍状态：beatIndex、pulse（拍上 1 → 衰减到 0）、isDownbeat、section、energy。
 * 帧号一律按**整片**算（内部用 useFilmFrame）：放在 BeatCut 子镜头、任意层 Sequence 里都不用再传偏移（RC13）。
 * offsetFrames 只为兼容旧写法保留，额外再加的帧数，一般不要传。
 *
 * @example const {pulse, energy} = useBeat(beats); <div style={{transform: `scale(${1 + pulse * 0.06 * energy})`}} />
 */
export function useBeat(beats: BeatData, options: {offsetFrames?: number; decayBeats?: number} = {}): BeatInfo {
  const frame = useFilmFrame()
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
  /** 只在这些段落角色里切，如 ['drop'] = 只在高潮段快切；其余段落保持上一个镜头。默认全部段落。 */
  roles?: SectionRole[]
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
export const BeatCut: React.FC<BeatCutProps> = ({beats, children, intro, tailFrames, endFrame, roles, ...options}) => {
  const {fps, durationInFrames} = useVideoConfig()
  const end = endFrame ?? durationInFrames
  /* 切点比拍点早 1–2 帧，判断所在段落时按拍点本身（往后 2 帧）算 */
  const cuts = useMemo(() => cutsOnBeats(beats, fps, options).filter((f) => f < end
      && (!roles?.length || roles.includes(sectionAt(beats, frameToMs(f + 2, fps))?.role ?? 'build'))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [beats, fps, end, roles?.join(','), options.every, options.phase, options.lead, options.fromMs, options.toMs, options.downbeatsOnly, options.minGapFrames, options.durationMs])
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

export type SongClipProps = {
  /** 歌曲：public/ 下的相对路径（如 'uploads/song.mp3'）。 */
  src: string
  /** 从歌曲第几毫秒开始（整首歌时间）。和 clipBeats 用同一个数。 */
  fromMs: number
  /** 到第几毫秒结束（不传就播到片尾）。 */
  toMs?: number
  /** 音量 0–1，默认 1。 */
  volume?: number
  /** 片头 / 片尾淡入淡出（毫秒），默认 0 / 600：截在歌中间时结尾不戛然而止。 */
  fadeInMs?: number
  fadeOutMs?: number
}

/**
 * 截一段歌来做短片：只写毫秒，内部按**成片 fps** 换算 trimBefore / trimAfter（RC6：上一轮按源片帧率换算，声音错位）。
 * 节拍用 clipBeats(beats, {fromMs, toMs})，两边同一组数，切点与声音天然对齐；频谱类组件传 songStartMs={fromMs}。
 *
 * @example
 * <SongClip src="uploads/song.mp3" fromMs={60000} toMs={90000} />
 * const clip = clipBeats(beats, {fromMs: 60000, toMs: 90000})
 */
export const SongClip: React.FC<SongClipProps> = ({src, fromMs, toMs, volume = 1, fadeInMs = 0, fadeOutMs = 600}) => {
  const {fps, durationInFrames} = useVideoConfig()
  if (!Number.isFinite(fromMs) || fromMs < 0) throw new Error(`SongClip 的 fromMs 要是 ≥0 的毫秒数，收到 ${fromMs}。从第 60 秒开始写 fromMs={60000}。`)
  if (toMs !== undefined && !(toMs > fromMs)) throw new Error(`SongClip 的 toMs（${toMs}）必须大于 fromMs（${fromMs}），都是毫秒。`)
  if (fromMs > 0 && fromMs < 1000 && (toMs ?? 0) < 1000) throw new Error(`SongClip 的区间 ${fromMs}–${toMs} 看起来是秒而不是毫秒；60 秒请写 60000。`)
  const startFrame = Math.round((fromMs / 1000) * fps)
  const clipFrames = toMs === undefined ? durationInFrames : Math.max(1, Math.round(((toMs - fromMs) / 1000) * fps))
  if (toMs !== undefined && clipFrames + 1 < durationInFrames) {
    warnSongOnce(`SongClip 只截了 ${((toMs - fromMs) / 1000).toFixed(2)} 秒，比成片（${(durationInFrames / fps).toFixed(2)} 秒）短，最后 ${((durationInFrames - clipFrames) / fps).toFixed(2)} 秒没有声音。把 toMs 改大，或片长改成 msToFrame(toMs - fromMs, fps)。`)
  }
  const inF = Math.max(0, Math.round((fadeInMs / 1000) * fps))
  const outF = Math.max(0, Math.round((fadeOutMs / 1000) * fps))
  const end = Math.min(clipFrames, durationInFrames)
  return (
    <Audio src={staticFile(src.replace(/^public\//, ''))} trimBefore={startFrame} trimAfter={startFrame + clipFrames}
      volume={(f) => {
        const a = inF > 0 ? Math.min(1, f / inF) : 1
        const b = outF > 0 ? Math.min(1, Math.max(0, (end - f) / outF)) : 1
        return volume * a * b
      }} />
  )
}

const songWarned = new Set<string>()
const warnSongOnce = (msg: string) => {
  if (songWarned.has(msg)) return
  songWarned.add(msg)
  console.warn(`[kit] ${msg}`)
}
