/**
 * 霓虹几何：透视网格地面（NeonGrid）、旋转线框体（Wireframe）、粒子爆发（ParticleBurst）、冲击波（Shockwave）、
 * 高潮「炸开」组合（DropFlash）。全部 SVG 绘制、随机数用 remotion 的 random(seed)，逐帧确定，重渲结果一致。
 */
import React, {useId} from 'react'
import {AbsoluteFill, interpolate, random, useCurrentFrame, useVideoConfig} from 'remotion'
import {useFilmFrame} from './film'

const glowFilter = (id: string, blur: number) => (
  <filter id={id} x="-50%" y="-50%" width="200%" height="200%">
    <feGaussianBlur stdDeviation={blur} result="b" />
    <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
  </filter>
)
const safeId = (raw: string) => raw.replace(/[^a-zA-Z0-9_-]/g, '')

/** at（整片帧）/ atMs（整片毫秒）→ 整片帧号；都没给或不是数字时中文报错。 */
function startFrame(at: number | undefined, atMs: number | undefined, fps: number, name: string): number {
  if (typeof atMs === 'number' && Number.isFinite(atMs)) return Math.round((atMs / 1000) * fps)
  if (typeof at === 'number' && Number.isFinite(at)) return Math.round(at)
  throw new Error(`${name} 需要触发时刻：atMs（整片毫秒，如 atMs={drop.startMs}）或 at（整片帧号）。收到 at=${at}、atMs=${atMs}。`)
}

export type NeonGridProps = {
  color?: string
  /** 0–1 强度：亮度与线宽，可接 energyAt()。默认 0.7。 */
  intensity?: number
  /** 每秒向前滚动几格，默认 1.2。 */
  speed?: number
  /** 地平线位置（占画面高度），默认 0.55。 */
  horizon?: number
  /** 纵线数量，默认 18。 */
  columns?: number
  /** 每拍脉冲（0–1，可接 useBeat().pulse），让网格亮一下。 */
  pulse?: number
}

/**
 * 80 年代合成波风格的透视网格地面，向观众滚动。放在最底层做音乐片背景。
 *
 * @example <NeonGrid color="#FF3BD4" intensity={energyAt(beats, ms)} pulse={useBeat(beats).pulse} />
 */
export const NeonGrid: React.FC<NeonGridProps> = ({color = '#FF3BD4', intensity = 0.7, speed = 1.2, horizon = 0.55, columns = 18, pulse = 0}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const id = safeId(useId())
  const hy = height * horizon
  const depth = height - hy
  const phase = ((frame / fps) * speed) % 1
  const rows = 14
  const lines: React.ReactNode[] = []
  for (let i = 0; i < rows; i++) {
    /* 透视：z 均匀，屏幕 y 按 1/z 压缩 */
    const z = (i + 1 - phase) / rows
    if (z <= 0) continue
    const y = hy + depth * Math.pow(z, 2.2)
    lines.push(<line key={`h${i}`} x1={0} x2={width} y1={y} y2={y} strokeOpacity={0.25 + 0.75 * z} />)
  }
  for (let c = 0; c <= columns; c++) {
    const t = c / columns - 0.5
    lines.push(<line key={`v${c}`} x1={width / 2 + t * width * 0.12} y1={hy} x2={width / 2 + t * width * 3.2} y2={height} />)
  }
  const k = Math.min(1, intensity + pulse * 0.4)
  return (
    <AbsoluteFill>
      <svg width={width} height={height}>
        <defs>
          <linearGradient id={`${id}-fade`} x1="0" x2="0" y1="0" y2="1">
            <stop offset={horizon} stopColor={color} stopOpacity={0} />
            <stop offset={Math.min(1, horizon + 0.08)} stopColor={color} stopOpacity={1} />
          </linearGradient>
          {glowFilter(`${id}-glow`, 4 + 6 * k)}
        </defs>
        <g stroke={`url(#${id}-fade)`} strokeWidth={1.5 + 2.5 * k} opacity={0.35 + 0.65 * k} filter={`url(#${id}-glow)`}>{lines}</g>
        <line x1={0} x2={width} y1={hy} y2={hy} stroke={color} strokeWidth={2 + 3 * k} opacity={0.6 + 0.4 * k} filter={`url(#${id}-glow)`} />
      </svg>
    </AbsoluteFill>
  )
}

type Vec3 = [number, number, number]
const SHAPES: Record<string, {v: Vec3[]; e: [number, number][]}> = (() => {
  const cube: Vec3[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]
  const cubeE: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]
  const p = (1 + Math.sqrt(5)) / 2
  const ico: Vec3[] = [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]]
    .map(([x, y, z]) => [x / 1.7, y / 1.7, z / 1.7] as Vec3)
  const icoE: [number, number][] = []
  for (let a = 0; a < ico.length; a++) for (let b = a + 1; b < ico.length; b++) {
    const d = Math.hypot(ico[a][0] - ico[b][0], ico[a][1] - ico[b][1], ico[a][2] - ico[b][2])
    if (Math.abs(d - 2 / 1.7) < 0.05) icoE.push([a, b])
  }
  const oct: Vec3[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => [x * 1.4, y * 1.4, z * 1.4] as Vec3)
  const octE: [number, number][] = [[0, 2], [0, 3], [0, 4], [0, 5], [1, 2], [1, 3], [1, 4], [1, 5], [2, 4], [4, 3], [3, 5], [5, 2]]
  return {cube: {v: cube, e: cubeE}, icosahedron: {v: ico, e: icoE}, octahedron: {v: oct, e: octE}}
})()

export type WireframeProps = {
  shape?: 'cube' | 'icosahedron' | 'octahedron'
  /** 尺寸（px，外接半径），默认画面短边的 0.22。 */
  size?: number
  color?: string
  /** 每秒旋转圈数，默认 0.15。 */
  speed?: number
  /** 额外放大（0–1，可接 pulse）。 */
  pulse?: number
  strokeWidth?: number
  /** 中心位置（占画面比例），默认居中。 */
  x?: number
  y?: number
}

/**
 * 旋转的发光线框几何体（立方体 / 二十面体 / 八面体），透视投影，近处线更亮。
 *
 * @example <Wireframe shape="icosahedron" color="#22E4FF" pulse={useBeat(beats).pulse} />
 */
export const Wireframe: React.FC<WireframeProps> = ({shape = 'icosahedron', size, color = '#22E4FF', speed = 0.15, pulse = 0, strokeWidth = 3, x = 0.5, y = 0.5}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const id = safeId(useId())
  const r = (size ?? Math.min(width, height) * 0.22) * (1 + pulse * 0.12)
  const t = (frame / fps) * speed * Math.PI * 2
  const {v, e} = SHAPES[shape]
  const proj = v.map(([px, py, pz]) => {
    /* 绕 Y 再绕 X 旋转 */
    const x1 = px * Math.cos(t) + pz * Math.sin(t)
    const z1 = -px * Math.sin(t) + pz * Math.cos(t)
    const y2 = py * Math.cos(t * 0.6) - z1 * Math.sin(t * 0.6)
    const z2 = py * Math.sin(t * 0.6) + z1 * Math.cos(t * 0.6)
    const s = 3 / (3 + z2)
    return {sx: width * x + x1 * r * s, sy: height * y + y2 * r * s, z: z2}
  })
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <svg width={width} height={height}>
        <defs>{glowFilter(`${id}-glow`, 5 + pulse * 6)}</defs>
        <g stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" filter={`url(#${id}-glow)`}>
          {e.map(([a, b], i) => (
            <line key={i} x1={proj[a].sx} y1={proj[a].sy} x2={proj[b].sx} y2={proj[b].sy}
              strokeOpacity={interpolate((proj[a].z + proj[b].z) / 2, [-1.5, 1.5], [1, 0.3], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})} />
          ))}
        </g>
      </svg>
    </AbsoluteFill>
  )
}

export type ParticleBurstProps = {
  /** 爆发的帧（相对当前 Sequence）。 */
  /** 触发时刻：**整片**帧号（放在任何 Sequence 里都按整片算，RC13）。和 atMs 二选一。 */
  at?: number
  /** 触发时刻：整片毫秒（推荐，如 drop.startMs）。 */
  atMs?: number
  count?: number
  colors?: string[]
  /** 持续帧数，默认 0.9 秒。 */
  duration?: number
  /** 飞行半径（px），默认画面对角线的 0.45。 */
  spread?: number
  x?: number
  y?: number
  seed?: string
}

/**
 * 粒子爆发：从一点向四周喷出发光粒子，减速、拖尾、淡出。
 *
 * @example <ParticleBurst atMs={drop.startMs} count={140} />
 */
export const ParticleBurst: React.FC<ParticleBurstProps> = ({at, atMs, count = 120, colors = ['#22E4FF', '#FF3BD4', '#FFFFFF', '#FFE14D'], duration, spread, x = 0.5, y = 0.5, seed = 'burst'}) => {
  const frame = useFilmFrame()
  const {fps, width, height} = useVideoConfig()
  const id = safeId(useId())
  const dur = duration ?? Math.round(fps * 0.9)
  const local = frame - startFrame(at, atMs, fps, 'ParticleBurst')
  if (local < 0 || local > dur) return null
  const p = local / dur
  const ease = 1 - Math.pow(1 - p, 3)
  const R = spread ?? Math.hypot(width, height) * 0.45
  const cx = width * x, cy = height * y
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <svg width={width} height={height}>
        <defs>{glowFilter(`${id}-glow`, 4)}</defs>
        <g filter={`url(#${id}-glow)`} strokeLinecap="round">
          {Array.from({length: count}, (_, i) => {
            const a = random(`${seed}-a-${i}`) * Math.PI * 2
            const dist = R * (0.25 + 0.75 * random(`${seed}-d-${i}`)) * ease
            const tail = R * 0.06 * (1 - p)
            const px = cx + Math.cos(a) * dist, py = cy + Math.sin(a) * dist
            const w = 2 + random(`${seed}-w-${i}`) * 5
            return <line key={i} x1={px - Math.cos(a) * tail} y1={py - Math.sin(a) * tail} x2={px} y2={py}
              stroke={colors[i % colors.length]} strokeWidth={w * (1 - p * 0.6)} strokeOpacity={1 - p} />
          })}
        </g>
      </svg>
    </AbsoluteFill>
  )
}

export type ShockwaveProps = {
  /** 触发时刻：**整片**帧号（放在任何 Sequence 里都按整片算，RC13）。和 atMs 二选一。 */
  at?: number
  /** 触发时刻：整片毫秒（推荐，如 drop.startMs）。 */
  atMs?: number
  color?: string
  duration?: number
  /** 最大半径（px），默认画面对角线的 0.6。 */
  radius?: number
  /** 同时几道波，默认 2。 */
  rings?: number
  x?: number
  y?: number
}

/**
 * 冲击波：从一点扩散的发光圆环，越扩越细越淡。适合落在重拍 / 高潮第一拍上。
 *
 * @example <Shockwave atMs={drop.startMs} color="#22E4FF" />
 */
export const Shockwave: React.FC<ShockwaveProps> = ({at, atMs, color = '#FFFFFF', duration, radius, rings = 2, x = 0.5, y = 0.5}) => {
  const frame = useFilmFrame()
  const {fps, width, height} = useVideoConfig()
  const id = safeId(useId())
  const dur = duration ?? Math.round(fps * 0.7)
  const R = radius ?? Math.hypot(width, height) * 0.6
  const local = frame - startFrame(at, atMs, fps, 'Shockwave')
  if (local < 0 || local > dur + rings * 4) return null
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <svg width={width} height={height}>
        <defs>{glowFilter(`${id}-glow`, 6)}</defs>
        <g fill="none" stroke={color} filter={`url(#${id}-glow)`}>
          {Array.from({length: rings}, (_, i) => {
            const p = Math.min(1, Math.max(0, (local - i * 4) / dur))
            if (p <= 0 || p >= 1) return null
            const e = 1 - Math.pow(1 - p, 2.5)
            return <circle key={i} cx={width * x} cy={height * y} r={R * e} strokeWidth={Math.max(1, 28 * (1 - p))} strokeOpacity={1 - p} />
          })}
        </g>
      </svg>
    </AbsoluteFill>
  )
}

export type DropFlashProps = {
  /** 高潮第一拍所在帧（相对当前 Sequence）。 */
  /** 触发时刻：**整片**帧号（放在任何 Sequence 里都按整片算，RC13）。和 atMs 二选一。 */
  at?: number
  /** 触发时刻：整片毫秒（推荐，如 drop.startMs）。 */
  atMs?: number
  color?: string
  /** 被震动的画面（不传就只叠加闪光与粒子）。 */
  children?: React.ReactNode
  /** 震屏幅度（px），默认画面短边的 1.2%；0 关闭。 */
  shake?: number
  /** 白闪最高不透明度，默认 0.85。 */
  flash?: number
  particles?: number
}

/**
 * 高潮「炸开」：白闪（2–3 帧到顶后快速消退）+ 冲击波 + 粒子爆发 + 短促震屏。放在 drop 第一拍上。
 * 白闪不会停留成全白画面：峰值后 0.3 秒内退完。
 *
 * @example <DropFlash atMs={drop.startMs}><MainShot /></DropFlash>
 */
export const DropFlash: React.FC<DropFlashProps> = ({at, atMs, color = '#22E4FF', children, shake, flash = 0.85, particles = 140}) => {
  const frame = useFilmFrame()
  const {fps, width, height} = useVideoConfig()
  const local = frame - startFrame(at, atMs, fps, 'DropFlash')
  const amp = shake ?? Math.min(width, height) * 0.012
  const shakeT = Math.max(0, 1 - local / (fps * 0.35))
  const dx = local >= 0 && shakeT > 0 ? (random(`sx-${frame}`) - 0.5) * 2 * amp * shakeT : 0
  const dy = local >= 0 && shakeT > 0 ? (random(`sy-${frame}`) - 0.5) * 2 * amp * shakeT : 0
  const white = local < 0 ? 0 : interpolate(local, [0, 2, Math.round(fps * 0.3)], [flash, flash, 0], {extrapolateRight: 'clamp'})
  return (
    <AbsoluteFill>
      <AbsoluteFill style={{transform: `translate(${dx}px, ${dy}px) scale(${1 + 0.03 * shakeT * (local >= 0 ? 1 : 0)})`}}>{children}</AbsoluteFill>
      <Shockwave at={at} atMs={atMs} color={color} />
      <ParticleBurst at={at} atMs={atMs} count={particles} seed={`drop-${at ?? atMs}`} />
      {white > 0 ? <AbsoluteFill style={{background: '#fff', opacity: white, mixBlendMode: 'screen'}} /> : null}
    </AbsoluteFill>
  )
}
