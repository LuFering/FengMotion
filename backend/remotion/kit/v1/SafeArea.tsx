import React from 'react'
import {AbsoluteFill, useVideoConfig} from 'remotion'
import {layoutGuide} from './theme'

export type SafeAreaProps = {
  children?: React.ReactNode
  /** 内容在安全区里的对齐：center 居中（默认）、top、bottom、stretch 撑满。 */
  align?: 'center' | 'top' | 'bottom' | 'stretch'
  /** 额外内边距（px），叠加在安全区上。 */
  padding?: number
  /** 子元素排列方向，默认 column。 */
  direction?: 'row' | 'column'
  gap?: number
  /** 调试：画出安全区边框（出片前去掉）。 */
  debug?: boolean
  style?: React.CSSProperties
}

/**
 * 铺满画面的安全区容器：按画布比例（16:9 / 9:16）自动留边，内容默认居中。
 * 用它放每一镜的主体，避免内容挤在角落或贴边。
 *
 * @example <SafeArea gap={48}><TextReveal text="标题" /><BarChart data={data} /></SafeArea>
 */
export const SafeArea: React.FC<SafeAreaProps> = ({children, align = 'center', padding = 0, direction = 'column', gap = 32, debug = false, style}) => {
  const {width, height} = useVideoConfig()
  const {safe} = layoutGuide(width, height)
  const justify = align === 'top' ? 'flex-start' : align === 'bottom' ? 'flex-end' : align === 'stretch' ? 'stretch' : 'center'
  return (
    <AbsoluteFill style={{padding: `${safe.y + padding}px ${safe.x + padding}px`, boxSizing: 'border-box'}}>
      <div style={{flex: 1, display: 'flex', flexDirection: direction, justifyContent: direction === 'column' ? justify : 'center',
        alignItems: direction === 'column' ? 'center' : justify, gap, minHeight: 0, minWidth: 0,
        outline: debug ? '2px dashed rgba(255,0,128,0.7)' : undefined, ...style}}>
        {children}
      </div>
    </AbsoluteFill>
  )
}

export type CenterGridProps = {
  children: React.ReactNode
  /** 列数，默认 3。 */
  columns?: number
  gap?: number
  /** 网格总宽占安全区宽度的比例，默认 1。 */
  widthRatio?: number
  style?: React.CSSProperties
}

/**
 * 居中等宽网格：卡片、图标组、数据块按列排开，整体在画面中间。
 * 放在 SafeArea 里使用。
 *
 * @example <CenterGrid columns={3}><FeatureCard title="A" /><FeatureCard title="B" /><FeatureCard title="C" /></CenterGrid>
 */
export const CenterGrid: React.FC<CenterGridProps> = ({children, columns = 3, gap = 40, widthRatio = 1, style}) => {
  const {width, height} = useVideoConfig()
  const {safe} = layoutGuide(width, height)
  const w = (width - safe.x * 2) * widthRatio
  return (
    <div style={{width: w, display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap, alignItems: 'stretch', ...style}}>
      {children}
    </div>
  )
}
