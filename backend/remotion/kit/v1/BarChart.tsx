import React from 'react'
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion'
import {formatNumber, NumberText, type NumberFormat} from './CountUp'
import {FONT_SANS, progressAt, type SpringOptions} from './theme'

export type BarDatum = {
  /** 柱下标签，如「2020」。 */
  label: string
  value: number
  /** 单根柱的颜色（覆盖 color / highlight 配色）。 */
  color?: string
  /** 柱下第二行小字，如「预估」。 */
  note?: string
}

export type BarChartProps = {
  data: BarDatum[]
  /** 图表宽高（px），默认 1500×640。图表在这个盒子内绘制，标签与数字都不会超出。 */
  width?: number
  height?: number
  /** 纵轴最大值，默认取数据最大值×1.15。 */
  max?: number
  /** 第一根柱开始生长的帧，默认 0。 */
  delay?: number
  /** 相邻两根柱的开始间隔（帧），默认 8。 */
  stagger?: number
  /** 每根柱生长时长（帧），默认 0.9 秒。 */
  growDuration?: number
  springConfig?: SpringOptions
  /** 柱顶数值的格式（与 CountUp 相同），数值随柱子一起滚动。 */
  valueFormat?: NumberFormat
  /** 是否显示柱顶数值，默认 true。 */
  showValues?: boolean
  /** 要高亮的柱子下标；其余柱子在高亮开始后变暗。 */
  highlightIndex?: number
  /** 高亮开始帧（相对图表），默认所有柱子长完后 10 帧。 */
  highlightAt?: number
  color?: string
  highlightColor?: string
  /** 高亮后非高亮柱的不透明度，默认 0.35。 */
  dimOpacity?: number
  textColor?: string
  /** 网格线条数（0 不画），默认 4。 */
  gridLines?: number
  gridColor?: string
  /** 是否画底部基线（横轴），默认 true。 */
  axis?: boolean
  /** 柱宽占每格的比例，默认 0.56。 */
  barRatio?: number
  /** 柱顶圆角（px），默认 10。 */
  radius?: number
  /** 标签字号（px），默认 34；数值字号默认标签×1.3。 */
  labelSize?: number
  valueSize?: number
}

/**
 * 柱状图：逐根生长，柱顶数字随高度同步滚动，可高亮某一根。
 * 所有文字都在 width×height 盒子内排版（预留顶部数值区和底部标签区），不会被裁切。
 *
 * @example
 * <BarChart data={[{label: '2020', value: 5.4}, {label: '2025', value: 50, note: '预估'}]}
 *   valueFormat={{decimals: 1, suffix: '%'}} highlightIndex={1} color="#3f6f55" highlightColor="#22c55e" />
 */
export const BarChart: React.FC<BarChartProps> = ({
  data, width = 1500, height = 640, max, delay = 0, stagger = 8, growDuration, springConfig,
  valueFormat = {}, showValues = true, highlightIndex, highlightAt, color = '#60a5fa', highlightColor = '#f59e0b',
  dimOpacity = 0.35, textColor = '#e5e7eb', gridLines = 4, gridColor = 'rgba(255,255,255,0.12)', axis = true,
  barRatio = 0.56, radius = 10, labelSize = 34, valueSize,
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const grow = growDuration ?? Math.round(fps * 0.9)
  const vSize = valueSize ?? Math.round(labelSize * 1.3)
  const hasNote = data.some((d) => d.note)
  const labelArea = labelSize * 1.7 + (hasNote ? labelSize * 1.2 : 0)
  const valueArea = showValues ? vSize * 1.6 : labelSize * 0.6
  const plotH = Math.max(10, height - labelArea - valueArea)
  const top = Math.max(...data.map((d) => d.value), 0)
  const scaleMax = max ?? (top > 0 ? top * 1.15 : 1)
  const slot = width / Math.max(1, data.length)
  const barW = slot * barRatio
  const allDone = delay + stagger * Math.max(0, data.length - 1) + grow
  const hiStart = highlightAt ?? allDone + 10
  const hi = highlightIndex === undefined ? 0
    : interpolate(frame, [hiStart, hiStart + Math.round(fps * 0.4)], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})

  return (
    <div style={{position: 'relative', width, height, fontFamily: FONT_SANS, color: textColor}}>
      {Array.from({length: gridLines}, (_, i) => {
        const y = valueArea + plotH - (plotH * (i + 1)) / gridLines
        return <div key={`g${i}`} style={{position: 'absolute', left: 0, right: 0, top: y, height: 1, background: gridColor}} />
      })}
      {axis ? <div style={{position: 'absolute', left: 0, right: 0, top: valueArea + plotH, height: 2, background: gridColor.replace(/[\d.]+\)$/, '0.4)')}} /> : null}
      {data.map((d, i) => {
        const p = progressAt(frame, fps, delay + i * stagger, grow, springConfig)
        const h = (Math.max(0, d.value) / scaleMax) * plotH * p
        const isHi = highlightIndex === i
        const base = d.color ?? color
        const fill = isHi ? mix(base, highlightColor, hi) : base
        const opacity = highlightIndex === undefined || isHi ? 1 : 1 - (1 - dimOpacity) * hi
        const cx = slot * i + slot / 2
        const shown = p >= 1 ? d.value : d.value * p
        const appear = interpolate(p, [0, 0.15], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
        return (
          <React.Fragment key={`b${i}`}>
            <div style={{position: 'absolute', left: cx - barW / 2, width: barW, top: valueArea + plotH - h, height: h,
              background: fill, opacity, borderRadius: `${radius}px ${radius}px 0 0`,
              boxShadow: isHi && hi > 0 ? `0 0 ${40 * hi}px ${mixAlpha(highlightColor, 0.45 * hi)}` : undefined}} />
            {showValues ? (
              <div style={{position: 'absolute', left: cx - slot / 2, width: slot, top: valueArea + plotH - h - vSize * 1.45,
                textAlign: 'center', opacity: appear * opacity, transform: `scale(${1 + 0.12 * (isHi ? hi : 0)})`, transformOrigin: '50% 100%'}}>
                <NumberText value={shown} widest={[d.value]} format={valueFormat} fontSize={vSize}
                  color={isHi && hi > 0 ? highlightColor : textColor} fontWeight={700} affixScale={0.62} />
              </div>
            ) : null}
            <div style={{position: 'absolute', left: cx - slot / 2, width: slot, top: valueArea + plotH + labelSize * 0.45,
              textAlign: 'center', fontSize: labelSize, lineHeight: 1.2, fontWeight: isHi ? 700 : 500, opacity: Math.max(opacity, 0.6),
              fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap'}}>
              {d.label}
              {d.note ? <div style={{fontSize: labelSize * 0.7, opacity: 0.7, marginTop: labelSize * 0.15}}>{d.note}</div> : null}
            </div>
          </React.Fragment>
        )
      })}
    </div>
  )
}

/** 供测试/静态标注使用：柱顶显示文字。 */
export const barValueText = (d: BarDatum, f: NumberFormat = {}) => formatNumber(d.value, f)

function hex(c: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return null
  const s = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1]
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as [number, number, number]
}

/** 两个 #hex 颜色按 t 混合；非 hex 时 t≥0.5 取后者。 */
export function mix(a: string, b: string, t: number): string {
  const x = hex(a)
  const y = hex(b)
  if (!x || !y) return t >= 0.5 ? b : a
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t))
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

function mixAlpha(c: string, alpha: number): string {
  const x = hex(c)
  return x ? `rgba(${x[0]}, ${x[1]}, ${x[2]}, ${alpha})` : c
}
