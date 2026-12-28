import React from 'react'
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion'
import {FONT_SANS, isCjk, progressAt, type SpringOptions} from './theme'

export type TextRevealProps = {
  text: string
  /** 拆分方式：char 按字、word 按词、line 按行（text 里用 \n 分行）。默认 auto：中文按字、其他按词。 */
  by?: 'auto' | 'char' | 'word' | 'line'
  /** 入场方式：rise 上浮淡入、fade 纯淡入、blur 模糊变清晰、mask 自下而上遮罩擦出。默认 rise。 */
  effect?: 'rise' | 'fade' | 'blur' | 'mask'
  /** 开始帧，默认 0。 */
  delay?: number
  /** 相邻单元间隔（帧）；默认按字 2、按词 4、按行 8。 */
  stagger?: number
  /** 每个单元入场时长（帧），默认 0.5 秒。 */
  duration?: number
  springConfig?: SpringOptions
  fontSize?: number
  color?: string
  fontWeight?: number
  /** 行高，默认 1.25。 */
  lineHeight?: number
  /** 对齐，默认 center。 */
  align?: 'left' | 'center' | 'right'
  /** 字距（em），中文大字建议 0.02~0.06，默认 0.02。 */
  letterSpacing?: number
  /** 最大宽度（px），超过自动换行；默认不限制。 */
  maxWidth?: number
  style?: React.CSSProperties
}

/**
 * 文字逐字 / 逐词 / 逐行入场。中文默认按字拆分；入场位移在每个单元自己的行框内，
 * 加了上下留白，不会被行框或父容器裁掉（mask 效果除外，它本身就是遮罩擦出）。
 *
 * @example <TextReveal text="你的想法，值得被记住" fontSize={130} fontWeight={800} color="#1e2a4a" />
 * @example <TextReveal text={'第一行\n第二行'} by="line" effect="blur" align="left" />
 */
export const TextReveal: React.FC<TextRevealProps> = ({
  text, by = 'auto', effect = 'rise', delay = 0, stagger, duration, springConfig, fontSize = 96,
  color = 'currentColor', fontWeight = 700, lineHeight = 1.25, align = 'center', letterSpacing = 0.02, maxWidth, style,
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const mode = by === 'auto' ? (isCjk(text) ? 'char' : 'word') : by
  const step = stagger ?? (mode === 'char' ? 2 : mode === 'word' ? 4 : 8)
  const dur = duration ?? Math.round(fps * 0.5)
  const lines = text.split('\n')
  let index = 0
  const justify = align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start'

  const unit = (content: string, key: string) => {
    const p = progressAt(frame, fps, delay + index * step, dur, springConfig)
    index += 1
    const opacity = effect === 'mask' ? 1 : interpolate(p, [0, 1], [0, 1])
    const transform = effect === 'rise' ? `translateY(${(1 - p) * 0.45}em)` : effect === 'mask' ? `translateY(${(1 - p) * 105}%)` : undefined
    const filter = effect === 'blur' ? `blur(${(1 - p) * 0.25 * fontSize}px)` : undefined
    const inner = <span style={{display: 'inline-block', opacity, transform, filter, whiteSpace: 'pre'}}>{content}</span>
    return (
      <span key={key} style={{display: 'inline-block', overflow: effect === 'mask' ? 'hidden' : 'visible',
        paddingTop: effect === 'mask' ? 0 : '0.1em', paddingBottom: effect === 'mask' ? '0.06em' : '0.1em', verticalAlign: 'top'}}>
        {inner}
      </span>
    )
  }

  return (
    <div style={{fontFamily: FONT_SANS, fontSize, color, fontWeight, lineHeight, letterSpacing: `${letterSpacing}em`,
      textAlign: align, maxWidth, ...style}}>
      {lines.map((line, li) => {
        const pieces = mode === 'line' ? [line] : mode === 'char' ? Array.from(line) : line.split(/(\s+)/).filter((s) => s.length > 0)
        return (
          <div key={`l${li}`} style={{display: 'flex', flexWrap: 'wrap', justifyContent: justify}}>
            {pieces.map((piece, pi) => (/^\s+$/.test(piece) ? <span key={`s${pi}`} style={{whiteSpace: 'pre'}}>{piece}</span> : unit(piece, `u${pi}`)))}
          </div>
        )
      })}
    </div>
  )
}
