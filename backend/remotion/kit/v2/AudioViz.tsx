/**
 * 音频可视化：频谱柱（AudioSpectrum）、波形线（AudioWaveform）、能量环（EnergyRing）。
 * 数据来自 @remotion/media-utils 的 useAudioData + visualizeAudio（运行时自带，项目无需安装）；音频解码期间自动挡住截帧。
 * 这些组件只「看」音频不「放」音频：声音仍由项目里的 <Audio> 负责。
 */
import React, {useId} from 'react'
import {AbsoluteFill, staticFile, useVideoConfig} from 'remotion'
import {useFilmFrame} from './film'
import {useAudioData, visualizeAudio} from '@remotion/media-utils'

const resolveSrc = (src: string) => (/^(https?:|data:|blob:|\/)/.test(src) ? src : staticFile(src.replace(/^public\//, '')))

/** 2 的幂，visualizeAudio 要求。 */
const pow2 = (n: number) => 2 ** Math.max(4, Math.min(12, Math.round(Math.log2(Math.max(16, n)))))

/**
 * 当前帧的频谱（0–1，低频在前）。音频还在解码时返回全 0 数组。
 * 低频能量天然偏大、高频偏小，这里按对数压缩并做轻度均衡，柱子高度更均匀。
 */
export function useSpectrum(src: string, bars = 48, options: {smoothing?: boolean; offsetFrames?: number; songStartMs?: number} = {}): number[] {
  /* 整片帧号（RC13：放在 Sequence 里也不错位）；截片段时 songStartMs = <SongClip fromMs>，和声音对齐 */
  const frame = useFilmFrame()
  const {fps} = useVideoConfig()
  const audioData = useAudioData(resolveSrc(src))
  if (!audioData) return new Array(bars).fill(0)
  const songFrame = frame + (options.offsetFrames ?? 0) + Math.round(((options.songStartMs ?? 0) / 1000) * fps)
  const raw = visualizeAudio({fps, frame: songFrame, audioData, numberOfSamples: pow2(bars * 2), smoothing: options.smoothing ?? true})
  /* 只取前一半（高频段几乎没有内容），重采样到 bars 根 */
  const usable = raw.slice(0, Math.max(bars, Math.floor(raw.length / 2)))
  const out: number[] = []
  for (let i = 0; i < bars; i++) {
    const a = Math.floor((i / bars) * usable.length)
    const b = Math.max(a + 1, Math.floor(((i + 1) / bars) * usable.length))
    let m = 0
    for (let k = a; k < b; k++) m = Math.max(m, usable[k])
    const eq = 0.6 + (i / bars) * 1.4
    out.push(Math.min(1, Math.log10(1 + m * eq * 30) / Math.log10(31)))
  }
  return out
}

export type AudioSpectrumProps = {
  /** 音频地址：public/ 下的相对路径（如 'uploads/music.mp3'）。 */
  src: string
  bars?: number
  /** 颜色；传两个颜色时从左到右渐变。默认霓虹青→品红。 */
  colors?: [string, string] | string
  /** 发光强度（px），默认 18；0 关闭。 */
  glow?: number
  /** 柱子最大高度占组件高度的比例，默认 1。 */
  heightRatio?: number
  /** mirror：上下对称（默认 false）。 */
  mirror?: boolean
  /** 组件宽高（px），默认铺满画面宽、高 30%。 */
  width?: number
  height?: number
  /** 只为兼容旧写法保留，一般不传（组件已按整片帧号取数）。 */
  offsetFrames?: number
  /** 截歌曲片段时填 <SongClip> 的 fromMs（毫秒），频谱就和声音对齐。 */
  songStartMs?: number
  style?: React.CSSProperties
}

/**
 * 频谱柱：每根柱子随对应频段跳动，带霓虹发光。放在画面底部或中间做音乐可视化。
 *
 * @example <AbsoluteFill style={{justifyContent: 'flex-end'}}><AudioSpectrum src="uploads/music.mp3" mirror /></AbsoluteFill>
 */
export const AudioSpectrum: React.FC<AudioSpectrumProps> = ({src, bars = 48, colors = ['#22E4FF', '#FF3BD4'], glow = 18, heightRatio = 1, mirror = false,
  width, height, offsetFrames, songStartMs, style}) => {
  const cfg = useVideoConfig()
  const w = width ?? cfg.width
  const h = height ?? Math.round(cfg.height * 0.3)
  const values = useSpectrum(src, bars, {offsetFrames, songStartMs})
  const uid = `kit-viz-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [c1, c2] = Array.isArray(colors) ? colors : [colors, colors]
  const gap = (w / bars) * 0.28
  const bw = w / bars - gap
  return (
    <svg width={w} height={h} style={{overflow: 'visible', ...style}}>
      <defs>
        <linearGradient id={`${uid}-g`} x1="0" x2="1" y1="0" y2="0"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient>
        {glow ? <filter id={`${uid}-glow`} x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation={glow / 3} result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter> : null}
      </defs>
      <g filter={glow ? `url(#${uid}-glow)` : undefined} fill={`url(#${uid}-g)`}>
        {values.map((v, i) => {
          const bh = Math.max(bw * 0.6, v * h * heightRatio * (mirror ? 0.5 : 1))
          const x = i * (bw + gap) + gap / 2
          const y = mirror ? h / 2 - bh : h - bh
          return <rect key={i} x={x} y={y} width={bw} height={mirror ? bh * 2 : bh} rx={bw / 2} />
        })}
      </g>
    </svg>
  )
}

export type AudioWaveformProps = Omit<AudioSpectrumProps, 'bars' | 'mirror' | 'heightRatio'> & {
  /** 采样点数，默认 64。 */
  points?: number
  strokeWidth?: number
}

/**
 * 波形线：频谱连成一条上下对称的平滑曲线（示波器感），比柱子更「线框」。
 *
 * @example <AudioWaveform src="uploads/music.mp3" colors="#22E4FF" />
 */
export const AudioWaveform: React.FC<AudioWaveformProps> = ({src, points = 64, colors = ['#22E4FF', '#FF3BD4'], glow = 14, width, height, strokeWidth = 4, offsetFrames, songStartMs, style}) => {
  const cfg = useVideoConfig()
  const w = width ?? cfg.width
  const h = height ?? Math.round(cfg.height * 0.25)
  const values = useSpectrum(src, points, {offsetFrames, songStartMs})
  const uid = `kit-viz-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const [c1, c2] = Array.isArray(colors) ? colors : [colors, colors]
  const pts = values.map((v, i) => [ (i / (points - 1)) * w, h / 2 - (i % 2 ? -1 : 1) * v * h * 0.45 ] as const)
  const d = pts.reduce((acc, [x, y], i) => {
    if (i === 0) return `M ${x} ${y}`
    const [px, py] = pts[i - 1]
    const cx = (px + x) / 2
    return `${acc} C ${cx} ${py}, ${cx} ${y}, ${x} ${y}`
  }, '')
  return (
    <svg width={w} height={h} style={{overflow: 'visible', ...style}}>
      <defs>
        <linearGradient id={`${uid}-g`} x1="0" x2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient>
        {glow ? <filter id={`${uid}-glow`} x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation={glow / 3} result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter> : null}
      </defs>
      <path d={d} fill="none" stroke={`url(#${uid}-g)`} strokeWidth={strokeWidth} strokeLinecap="round" filter={glow ? `url(#${uid}-glow)` : undefined} />
    </svg>
  )
}

export type EnergyRingProps = {
  src: string
  /** 环半径（px），默认画面短边的 0.22。 */
  radius?: number
  bars?: number
  colors?: [string, string] | string
  glow?: number
  /** 中间放的东西（Logo、封面、标题）。 */
  children?: React.ReactNode
  /** 只为兼容旧写法保留，一般不传（组件已按整片帧号取数）。 */
  offsetFrames?: number
  /** 截歌曲片段时填 <SongClip> 的 fromMs（毫秒），频谱就和声音对齐。 */
  songStartMs?: number
}

/**
 * 能量环：频谱绕成一圈向外放射，中间放 Logo / 封面；整体随低频轻微放大。居中铺满画面。
 *
 * @example <EnergyRing src="uploads/music.mp3"><LogoReveal src="uploads/logo.png" /></EnergyRing>
 */
export const EnergyRing: React.FC<EnergyRingProps> = ({src, radius, bars = 72, colors = ['#22E4FF', '#FF3BD4'], glow = 16, children, offsetFrames, songStartMs}) => {
  const {width, height} = useVideoConfig()
  const r = radius ?? Math.min(width, height) * 0.22
  const values = useSpectrum(src, bars / 2, {offsetFrames, songStartMs})
  const uid = `kit-viz-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  /* 左右对称：前半圈用频谱，后半圈镜像，接缝不跳 */
  const ring = [...values, ...[...values].reverse()]
  const bass = values.slice(0, 4).reduce((s, v) => s + v, 0) / 4
  const [c1, c2] = Array.isArray(colors) ? colors : [colors, colors]
  const size = (r + r * 0.7) * 2
  return (
    <AbsoluteFill style={{alignItems: 'center', justifyContent: 'center'}}>
      <div style={{position: 'relative', width: size, height: size, transform: `scale(${1 + bass * 0.08})`}}>
        <svg width={size} height={size} style={{position: 'absolute', inset: 0, overflow: 'visible'}}>
          <defs>
            <linearGradient id={`${uid}-g`} x1="0" x2="1" y1="0" y2="1"><stop offset="0" stopColor={c1} /><stop offset="1" stopColor={c2} /></linearGradient>
            {glow ? <filter id={`${uid}-glow`} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation={glow / 3} result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter> : null}
          </defs>
          <g filter={glow ? `url(#${uid}-glow)` : undefined} stroke={`url(#${uid}-g)`} strokeLinecap="round" strokeWidth={Math.max(3, (2 * Math.PI * r) / ring.length * 0.45)}>
            {ring.map((v, i) => {
              const a = (i / ring.length) * Math.PI * 2 - Math.PI / 2
              const len = r * 0.08 + v * r * 0.6
              const cx = size / 2, cy = size / 2
              return <line key={i} x1={cx + Math.cos(a) * r} y1={cy + Math.sin(a) * r} x2={cx + Math.cos(a) * (r + len)} y2={cy + Math.sin(a) * (r + len)} />
            })}
          </g>
          <circle cx={size / 2} cy={size / 2} r={r * 0.96} fill="none" stroke={c1} strokeOpacity={0.35} strokeWidth={2} />
        </svg>
        <div style={{position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>{children}</div>
      </div>
    </AbsoluteFill>
  )
}
