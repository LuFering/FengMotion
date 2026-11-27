import React from 'react'
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion'
import {formatNumber, type NumberFormat} from './CountUp'
import {FONT_SANS, progressAt} from './theme'

export type LinePoint = {label: string; value: number}

export type LineChartProps = {
  data: LinePoint[]
  /** 图表宽高（px），默认 1500×600；标签与数值都排在盒子内。 */
  width?: number
  height?: number
  /** 纵轴最小/最大值；默认 0 到数据最大值×1.15。 */
  min?: number
  max?: number
  /** 开始帧，默认 0。 */
  delay?: number
  /** 折线画完所需帧数，默认 1.5 秒。 */
  drawDuration?: number
  color?: string
  /** 线宽，默认 6。 */
  strokeWidth?: number
  /** 折线下方填充渐变，默认 true。 */
  area?: boolean
  /** 显示数据点和数值，默认 true。 */
  showPoints?: boolean
  valueFormat?: NumberFormat
  textColor?: string
  gridLines?: number
  gridColor?: string
  labelSize?: number
  /** 高亮的点下标（放大并换色）。 */
  highlightIndex?: number
  highlightColor?: string
}

/**
 * 折线图：从左到右画出，数据点随线到达依次出现并标出数值。
 *
 * @example <LineChart data={[{label: '1月', value: 12}, {label: '2月', value: 30}]} valueFormat={{suffix: '万'}} color="#22c55e" />
 */
export const LineChart: React.FC<LineChartProps> = ({
  data, width = 1500, height = 600, min = 0, max, delay = 0, drawDuration, color = '#60a5fa', strokeWidth = 6,
  area = true, showPoints = true, valueFormat = {}, textColor = '#e5e7eb', gridLines = 4, gridColor = 'rgba(255,255,255,0.12)',
  labelSize = 30, highlightIndex, highlightColor = '#f59e0b',
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const dur = drawDuration ?? Math.round(fps * 1.5)
  const p = progressAt(frame, fps, delay, dur)
  const vSize = Math.round(labelSize * 1.15)
  const padTop = vSize * 1.8
  const padBottom = labelSize * 1.9
  const padX = Math.max(labelSize * 1.6, 40)
  const plotW = width - padX * 2
  const plotH = Math.max(10, height - padTop - padBottom)
  const top = max ?? Math.max(...data.map((d) => d.value), 1) * 1.15
  const n = Math.max(1, data.length - 1)
  const pts = data.map((d, i) => ({x: padX + (plotW * i) / n, y: padTop + plotH - ((d.value - min) / (top - min || 1)) * plotH}))
  let length = 0
  const seg = pts.slice(1).map((pt, i) => { const l = Math.hypot(pt.x - pts[i].x, pt.y - pts[i].y); length += l; return l })
  const drawn = length * p
  const path = pts.map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')
  /* 每个点被线「到达」时的进度 */
  let acc = 0
  /* 乘 0.9：每个点的出现窗口是 [reach, reach+0.1]，最后一个点也要在线画完（p=1）时完整出现 */
  const reach = pts.map((_, i) => { if (i > 0) acc += seg[i - 1]; return (length > 0 ? acc / length : 1) * 0.9 })
  const gid = `fmlc${Math.round(width)}${Math.round(height)}`
  const baseY = padTop + plotH
  const areaPath = `${path} L${pts[pts.length - 1]?.x ?? 0},${baseY} L${pts[0]?.x ?? 0},${baseY} Z`
  return (
    <div style={{position: 'relative', width, height, fontFamily: FONT_SANS, color: textColor}}>
      <svg width={width} height={height} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
        <defs>
          <linearGradient id={gid} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.35} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
          <clipPath id={`${gid}c`}><rect x={0} y={0} width={padX + plotW * p + strokeWidth} height={height} /></clipPath>
        </defs>
        {Array.from({length: gridLines + 1}, (_, i) => (
          <line key={i} x1={padX} x2={padX + plotW} y1={padTop + (plotH * i) / gridLines} y2={padTop + (plotH * i) / gridLines}
            stroke={gridColor} strokeWidth={i === gridLines ? 2 : 1} />
        ))}
        {area ? <path d={areaPath} fill={`url(#${gid})`} clipPath={`url(#${gid}c)`} /> : null}
        <path d={path} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round"
          strokeDasharray={length} strokeDashoffset={length - drawn} />
        {showPoints ? pts.map((pt, i) => {
          const s = interpolate(p, [reach[i], reach[i] + 0.1], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
          const hi = highlightIndex === i
          return <circle key={i} cx={pt.x} cy={pt.y} r={(hi ? strokeWidth * 2.4 : strokeWidth * 1.6) * s} fill={hi ? highlightColor : color}
            stroke="rgba(0,0,0,0.25)" strokeWidth={2} />
        }) : null}
      </svg>
      {data.map((d, i) => {
        const s = interpolate(p, [reach[i] + 0.02, reach[i] + 0.1], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
        const hi = highlightIndex === i
        return (
          <React.Fragment key={i}>
            {showPoints ? <div style={{position: 'absolute', left: pts[i].x - 150, width: 300, top: pts[i].y - vSize * 1.7, textAlign: 'center',
              fontSize: hi ? vSize * 1.2 : vSize, fontWeight: 700, opacity: s, color: hi ? highlightColor : textColor,
              fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', lineHeight: 1.2}}>{formatNumber(d.value, valueFormat)}</div> : null}
            <div style={{position: 'absolute', left: pts[i].x - 150, width: 300, top: baseY + labelSize * 0.5, textAlign: 'center',
              fontSize: labelSize, lineHeight: 1.2, opacity: 0.85, whiteSpace: 'nowrap'}}>{d.label}</div>
          </React.Fragment>
        )
      })}
    </div>
  )
}
