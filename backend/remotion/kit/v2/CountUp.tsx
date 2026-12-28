import React from 'react'
import {useCurrentFrame, useVideoConfig} from 'remotion'
import {FONT_NUMERIC, progressAt, type SpringOptions} from './theme'

/** 中文数量单位：value 按单位折算后显示，如 1200000 + '万' → 「120万」。 */
export type CnUnit = '万' | '亿' | '万亿'
const UNIT_DIVISOR: Record<CnUnit, number> = {'万': 1e4, '亿': 1e8, '万亿': 1e12}

export type NumberFormat = {
  /** 小数位数，默认 0。 */
  decimals?: number
  /** 千分位分隔，默认 true（1,200,000）。 */
  separator?: boolean
  /** 中文单位：先按单位折算再显示，单位紧跟数字。 */
  unit?: CnUnit
  /** 前缀，如 '¥'、'+'。 */
  prefix?: string
  /** 后缀，如 '%'、'篇'、'+'。 */
  suffix?: string
}

/** 把数字格式化成显示文字（与 CountUp 用同一套规则，可单独用于静态标注）。 */
export function formatNumber(value: number, format: NumberFormat = {}): string {
  const {decimals = 0, separator = true, unit, prefix = '', suffix = ''} = format
  const scaled = unit ? value / UNIT_DIVISOR[unit] : value
  const fixed = Math.abs(scaled).toFixed(decimals)
  const [intPart, frac] = fixed.split('.')
  const grouped = separator ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : intPart
  const sign = scaled < 0 && Number(fixed) !== 0 ? '-' : ''
  return `${prefix}${sign}${grouped}${frac ? `.${frac}` : ''}${unit ?? ''}${suffix}`
}

export type CountUpProps = NumberFormat & {
  /** 终值（未折算的原始数）。 */
  to: number
  /** 起始值，默认 0。 */
  from?: number
  /** 开始帧（相对所在 Sequence），默认 0。 */
  delay?: number
  /** 滚动时长（帧），默认 1.2 秒。 */
  duration?: number
  /** 传入则用 spring 曲线，否则 ease-out。 */
  springConfig?: SpringOptions
  /** 字号（px），默认 120。 */
  fontSize?: number
  color?: string
  fontWeight?: number
  /** 单位/后缀相对数字的字号比例，默认 0.5；设为 1 则同大。 */
  affixScale?: number
  style?: React.CSSProperties
}

/**
 * 数字滚动。等宽数字、按最长显示文字预留宽度：滚动过程中不抖动、不换行、不裁切；
 * 结束时严格等于 to。
 *
 * @example <CountUp to={1200000} unit="万" suffix="篇" fontSize={160} color="#1e3a8a" />  // 0 → 120万篇
 * @example <CountUp to={50} decimals={1} suffix="%" delay={20} />                            // 0.0% → 50.0%
 */
export const CountUp: React.FC<CountUpProps> = ({
  to, from = 0, delay = 0, duration, springConfig, fontSize = 120, color = 'currentColor', fontWeight = 700,
  affixScale = 0.5, style, ...format
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const p = progressAt(frame, fps, delay, duration ?? Math.round(fps * 1.2), springConfig)
  const value = p >= 1 ? to : from + (to - from) * p
  return <NumberText value={value} widest={[from, to]} format={format} fontSize={fontSize} color={color}
    fontWeight={fontWeight} affixScale={affixScale} style={style} />
}

type NumberTextProps = {
  value: number
  /** 用于预留宽度的候选值（取显示最长者）。 */
  widest: number[]
  format: NumberFormat
  fontSize: number
  color: string
  fontWeight: number
  affixScale: number
  style?: React.CSSProperties
}

/** 拆成 前缀 / 数字 / 单位+后缀 三段：数字与单位分开设字号。 */
function parts(value: number, format: NumberFormat) {
  const {prefix = '', suffix = '', unit} = format
  const scaled = unit ? value / UNIT_DIVISOR[unit] : value
  const digits = formatNumber(scaled, {decimals: format.decimals, separator: format.separator})
  return {prefix, digits, tail: `${unit ?? ''}${suffix}`}
}

/** 内部：把数字与前后缀分开排版，并用隐藏的最长文字撑住宽度。 */
export const NumberText: React.FC<NumberTextProps> = ({value, widest, format, fontSize, color, fontWeight, affixScale, style}) => {
  const render = (v: number, hidden: boolean) => {
    const {prefix, digits, tail} = parts(v, format)
    const affix: React.CSSProperties = {fontSize: fontSize * affixScale, fontWeight, marginLeft: tail ? fontSize * 0.04 : 0}
    return (
      <span aria-hidden={hidden} style={{gridArea: '1 / 1', visibility: hidden ? 'hidden' : 'visible',
        display: 'inline-flex', alignItems: 'baseline', justifyContent: 'center', whiteSpace: 'nowrap'}}>
        {prefix ? <span style={{...affix, marginLeft: 0, marginRight: fontSize * 0.04}}>{prefix}</span> : null}
        <span>{digits}</span>
        {tail ? <span style={affix}>{tail}</span> : null}
      </span>
    )
  }
  const longest = widest.reduce((a, b) => (formatNumber(b, format).length > formatNumber(a, format).length ? b : a), widest[0] ?? value)
  return (
    <span style={{display: 'inline-grid', lineHeight: 1.15, padding: `${fontSize * 0.06}px ${fontSize * 0.04}px`,
      fontFamily: FONT_NUMERIC, fontVariantNumeric: 'tabular-nums', fontFeatureSettings: '"tnum" 1',
      fontSize, fontWeight, color, letterSpacing: '-0.01em', ...style}}>
      {render(longest, true)}
      {render(value, false)}
    </span>
  )
}
