import React from 'react'
import {AbsoluteFill, interpolate, Sequence, useCurrentFrame, useVideoConfig, Easing} from 'remotion'

export type TransitionKind = 'none' | 'fade' | 'slide-left' | 'slide-right' | 'slide-up' | 'wipe-left' | 'wipe-right' | 'zoom'

export type SceneSpec = {
  /** 这一镜的画面。 */
  content: React.ReactNode
  /** 这一镜时长（帧），含与下一镜重叠的转场部分。 */
  durationInFrames: number
  /** 进入这一镜时用的转场（第一镜忽略），默认取 SceneSequence 的 transition。 */
  transition?: TransitionKind
  /** 便于阅读的名字，会作为 Sequence 的 name 出现在时间线上。 */
  name?: string
}

export type SceneSequenceProps = {
  scenes: SceneSpec[]
  /** 默认转场，默认 fade。 */
  transition?: TransitionKind
  /** 转场时长（帧），默认 0.5 秒；相邻两镜在这段时间内重叠。 */
  transitionDuration?: number
  /** 每一镜的底色（转场时露出的背景），默认透明。 */
  background?: string
}

/**
 * 计算各镜起点与总时长：相邻两镜重叠 transitionDuration 帧。
 * 用它算 Composition 的 durationInFrames，保证片长与镜头一致。
 *
 * @example const {total} = sceneTimeline(scenes, 15) // 写进 film.config.json 与 <Composition durationInFrames>
 */
export function sceneTimeline(scenes: Pick<SceneSpec, 'durationInFrames'>[], transitionDuration: number) {
  const starts: number[] = []
  let cursor = 0
  scenes.forEach((s, i) => {
    starts.push(cursor)
    cursor += s.durationInFrames - (i < scenes.length - 1 ? transitionDuration : 0)
  })
  return {starts, total: Math.max(1, cursor)}
}

/** 单个转场的样式：p 从 0（刚开始进入）到 1（完全进入）。entering=false 表示离场的那一镜。 */
export function transitionStyle(kind: TransitionKind, p: number, entering: boolean): React.CSSProperties {
  const e = Easing.inOut(Easing.cubic)(Math.min(1, Math.max(0, p)))
  switch (kind) {
    /* 离场镜保持不透明、入场镜在上层淡入：交叉溶解中点不会透出底色而整体变暗 */
    case 'fade': return entering ? {opacity: e} : {}
    case 'slide-left': return {transform: `translateX(${entering ? (1 - e) * 100 : -e * 100}%)`}
    case 'slide-right': return {transform: `translateX(${entering ? -(1 - e) * 100 : e * 100}%)`}
    case 'slide-up': return {transform: `translateY(${entering ? (1 - e) * 100 : -e * 100}%)`}
    case 'wipe-left': return entering ? {clipPath: `inset(0 0 0 ${(1 - e) * 100}%)`} : {}
    case 'wipe-right': return entering ? {clipPath: `inset(0 ${(1 - e) * 100}% 0 0)`} : {}
    case 'zoom': return entering ? {opacity: e, transform: `scale(${1.08 - 0.08 * e})`} : {opacity: 1 - e * 0.6, transform: `scale(${1 + 0.04 * e})`}
    default: return {}
  }
}

const SceneLayer: React.FC<{children: React.ReactNode; enter?: TransitionKind; exit?: TransitionKind; duration: number; td: number; background?: string}> = ({children, enter, exit, duration, td, background}) => {
  const frame = useCurrentFrame()
  let style: React.CSSProperties = {}
  if (enter && enter !== 'none' && frame < td) style = transitionStyle(enter, interpolate(frame, [0, td], [0, 1]), true)
  if (exit && exit !== 'none' && frame >= duration - td) {
    style = {...style, ...transitionStyle(exit, interpolate(frame, [duration - td, duration], [0, 1]), false)}
  }
  return <AbsoluteFill style={{background, ...style}}>{children}</AbsoluteFill>
}

/**
 * 把多个镜头串成一条片子，镜头之间带转场（淡入淡出、推移、擦除、缩放）。
 * 共享运行时没有 @remotion/transitions，这里用 Sequence + interpolate 实现，打包零额外依赖。
 * 每一镜内部 useCurrentFrame() 从 0 开始计数。
 *
 * @example
 * <SceneSequence transition="fade" transitionDuration={15} scenes={[
 *   {content: <Hook />, durationInFrames: 120},
 *   {content: <Features />, durationInFrames: 180, transition: 'slide-left'},
 * ]} />
 */
export const SceneSequence: React.FC<SceneSequenceProps> = ({scenes, transition = 'fade', transitionDuration, background}) => {
  const {fps} = useVideoConfig()
  const td = transitionDuration ?? Math.round(fps * 0.5)
  const {starts} = sceneTimeline(scenes, td)
  return (
    <AbsoluteFill>
      {scenes.map((scene, i) => {
        const enter = i === 0 ? undefined : (scene.transition ?? transition)
        const next = scenes[i + 1]
        const exit = next ? (next.transition ?? transition) : undefined
        /* 擦除类转场只动进入的那一镜，离场镜保持不动 */
        return (
          <Sequence key={i} from={starts[i]} durationInFrames={scene.durationInFrames} name={scene.name ?? `scene-${i + 1}`}>
            <SceneLayer enter={enter} exit={exit} duration={scene.durationInFrames} td={td} background={background}>{scene.content}</SceneLayer>
          </Sequence>
        )
      })}
    </AbsoluteFill>
  )
}
