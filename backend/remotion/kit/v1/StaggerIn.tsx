import React from 'react'
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion'
import {progressAt, type SpringOptions} from './theme'

export type StaggerInProps = {
  children: React.ReactNode
  /** 开始帧，默认 0。 */
  delay?: number
  /** 相邻子元素间隔（帧），默认 8。 */
  stagger?: number
  /** 每个子元素入场时长（帧），默认 0.6 秒。 */
  duration?: number
  /** 入场方向：up 自下而上、down、left 自右向左、right、scale 放大、fade 纯淡入。默认 up。 */
  from?: 'up' | 'down' | 'left' | 'right' | 'scale' | 'fade'
  /** 位移距离（px），默认 60。 */
  distance?: number
  springConfig?: SpringOptions
  /** 排列：row 横排、column 竖排，默认 row。 */
  direction?: 'row' | 'column'
  /** 子元素间距（px），默认 40。 */
  gap?: number
  /** 主轴对齐，默认 center。 */
  justify?: React.CSSProperties['justifyContent']
  align?: React.CSSProperties['alignItems']
  style?: React.CSSProperties
}

/**
 * 子元素依次入场（卡片、列表、图标组）。每个直接子元素包一层，按顺序错开出现；
 * 容器用 flex 排布，宽高由子元素决定，不裁切子元素的位移和阴影。
 *
 * @example
 * <StaggerIn stagger={10} gap={48}>
 *   <FeatureCard title="秒速记录" />
 *   <FeatureCard title="双向链接" />
 *   <FeatureCard title="离线可用" />
 * </StaggerIn>
 */
export const StaggerIn: React.FC<StaggerInProps> = ({
  children, delay = 0, stagger = 8, duration, from = 'up', distance = 60, springConfig,
  direction = 'row', gap = 40, justify = 'center', align = 'stretch', style,
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const dur = duration ?? Math.round(fps * 0.6)
  const items = React.Children.toArray(children)
  return (
    <div style={{display: 'flex', flexDirection: direction, gap, justifyContent: justify, alignItems: align, ...style}}>
      {items.map((child, i) => {
        const p = progressAt(frame, fps, delay + i * stagger, dur, springConfig ?? {damping: 18, stiffness: 120})
        const opacity = interpolate(p, [0, 0.6], [0, 1], {extrapolateRight: 'clamp'})
        const d = (1 - p) * distance
        const transform = from === 'up' ? `translateY(${d}px)` : from === 'down' ? `translateY(${-d}px)`
          : from === 'left' ? `translateX(${d}px)` : from === 'right' ? `translateX(${-d}px)`
          : from === 'scale' ? `scale(${0.85 + 0.15 * p})` : undefined
        return <div key={i} style={{opacity, transform, display: 'flex'}}>{child}</div>
      })}
    </div>
  )
}
