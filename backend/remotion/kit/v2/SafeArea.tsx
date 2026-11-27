import React from 'react'
import {AbsoluteFill, useVideoConfig} from 'remotion'
import {layoutGuide} from './theme'

/**
 * 安全区平台：
 * - generic：只按画布比例留标题安全边（默认，横屏片、通用竖屏）。
 * - douyin：抖音 / 视频号 / 快手类竖屏信息流——顶部状态栏与搜索、底部作者名与文案区、右侧点赞评论分享按钮都会盖住画面，
 *   主体与字幕要放在这些区域之外。横屏画布传 douyin 时按 generic 处理。
 */
export type SafePlatform = 'generic' | 'douyin'

export type SafeInsets = {top: number; right: number; bottom: number; left: number}

/**
 * 安全区四边内缩（像素）。自己排版（绝对定位）时用它，别把文字放进被平台界面盖住的区域。
 *
 * douyin 竖屏（按 1080×1920 实测界面比例）：上 8%、下 22%（作者名 + 文案 + 进度条）、右 15%（按钮栏）、左 6%。
 *
 * @example const s = safeAreaFor(1080, 1920, 'douyin') // {top: 154, right: 162, bottom: 422, left: 65}
 */
export function safeAreaFor(width: number, height: number, platform: SafePlatform = 'generic'): SafeInsets {
  const portrait = height > width
  if (platform === 'douyin' && portrait) {
    return {top: Math.round(height * 0.08), right: Math.round(width * 0.15), bottom: Math.round(height * 0.22), left: Math.round(width * 0.06)}
  }
  const {safe} = layoutGuide(width, height)
  return {top: safe.y, right: safe.x, bottom: safe.y, left: safe.x}
}

export type SafeAreaProps = {
  children?: React.ReactNode
  /** 平台安全区，默认 generic；抖音类竖屏传 'douyin'。 */
  platform?: SafePlatform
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
 * 铺满画面的安全区容器：按画布比例与平台自动留边，内容默认居中。
 * 用它放每一镜的主体，避免内容挤在角落、贴边或被平台按钮/文案盖住。
 *
 * @example <SafeArea gap={48}><TextReveal text="标题" /><BarChart data={data} /></SafeArea>
 * @example <SafeArea platform="douyin"><ProductHero src="uploads/pods.png" /></SafeArea>   // 竖屏信息流
 */
export const SafeArea: React.FC<SafeAreaProps> = ({children, platform = 'generic', align = 'center', padding = 0, direction = 'column', gap = 32, debug = false, style}) => {
  const {width, height} = useVideoConfig()
  const s = safeAreaFor(width, height, platform)
  const justify = align === 'top' ? 'flex-start' : align === 'bottom' ? 'flex-end' : align === 'stretch' ? 'stretch' : 'center'
  return (
    <AbsoluteFill style={{padding: `${s.top + padding}px ${s.right + padding}px ${s.bottom + padding}px ${s.left + padding}px`, boxSizing: 'border-box'}}>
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
  platform?: SafePlatform
  style?: React.CSSProperties
}

/**
 * 居中等宽网格：卡片、图标组、数据块按列排开，整体在画面中间。
 * 放在 SafeArea 里使用。
 *
 * @example <CenterGrid columns={3}><FeatureCard title="A" /><FeatureCard title="B" /><FeatureCard title="C" /></CenterGrid>
 */
export const CenterGrid: React.FC<CenterGridProps> = ({children, columns = 3, gap = 40, widthRatio = 1, platform = 'generic', style}) => {
  const {width, height} = useVideoConfig()
  const s = safeAreaFor(width, height, platform)
  const w = (width - s.left - s.right) * widthRatio
  return (
    <div style={{width: w, display: 'grid', gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap, alignItems: 'stretch', ...style}}>
      {children}
    </div>
  )
}
