/**
 * 口播组件：按片段表拼接原片（TalkingCut）、横屏人物裁竖屏（PortraitCrop）、关键词卡（KeywordCard）、人名条（LowerThird）。
 */
import React, {useEffect, useState} from 'react'
import {AbsoluteFill, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion'
import {getVideoMetadata} from '@remotion/media-utils'
import {cutFrames, type CutSegment} from './cut'
import {safeAreaFor, type SafePlatform} from './SafeArea'
import {FONT_SANS, layoutGuide, toRatio} from './theme'
import {coverPosition} from './geometry'
import {checkFits} from './plan'
import {useSequenceWindow} from './film'

const warned = new Set<string>()
/** 开发期中文提示：同一句只说一次，避免每帧刷屏。 */
const warnOnce = (msg: string | null) => {
  if (!msg || warned.has(msg)) return
  warned.add(msg)
  console.warn(`[kit] ${msg}`)
}
import {splitCjk} from './text'

const resolveSrc = (src: string) => (/^(https?:|data:|blob:|\/)/.test(src) ? src : staticFile(src.replace(/^public\//, '')))

export type PortraitCropProps = {
  /** 视频地址：public/ 下的相对路径（如 'uploads/talk.mp4'）或完整 URL。 */
  src: string
  /**
   * 原片宽高（像素），一般不用填：组件会读视频真实尺寸，读到后以真实尺寸为准（填错也不会变形或偏到一角）。
   * 只在读不到元数据时作兜底。
   */
  sourceWidth?: number
  sourceHeight?: number
  /** 焦点（人脸中心）在原片里的位置，0–1。默认 x 0.5、y 0.4。 */
  focusX?: number
  focusY?: number
  /** 在「铺满」基础上再放大，默认 1（1.15 = 拉近一点）。 */
  zoom?: number
  /** 从原片第几帧开始播（TalkingCut 内部用）。 */
  trimBefore?: number
  volume?: number
  muted?: boolean
  style?: React.CSSProperties
}

/**
 * 把任意比例的视频铺满当前画布（cover），并按焦点平移——横屏人物素材做 9:16 时人物在画面中间，不会只占一角。
 * 画布与原片比例相同时等于普通全屏播放。
 *
 * @example <PortraitCrop src="uploads/talk.mp4" focusX={0.47} focusY={0.38} />
 */
export const PortraitCrop: React.FC<PortraitCropProps> = ({src, sourceWidth, sourceHeight, focusX = 0.5, focusY = 0.4, zoom = 1,
  trimBefore, volume, muted, style}) => {
  const {width, height} = useVideoConfig()
  const url = resolveSrc(src)
  const real = useVideoSize(url)
  const fx = clamp01(focusX)
  const fy = clamp01(focusY)
  const z = Number.isFinite(zoom) ? Math.max(1, zoom) : 1
  /* 真实尺寸优先；读不到时用调用方给的，再不行按画布同比例（等于普通全屏，不会拉伸） */
  const sw = real?.width ?? (positive(sourceWidth) ? sourceWidth : width)
  const sh = real?.height ?? (positive(sourceHeight) ? sourceHeight : height)
  const pos = coverPosition(width, height, sw, sh, fx, fy)
  return (
    <AbsoluteFill style={{overflow: 'hidden', background: '#000', ...style}}>
      {/* 视频本身始终 object-fit: cover 铺满画布：比例由浏览器按真实像素算，任何参数都不会让画面变形或只占一角 */}
      <OffthreadVideo src={url} trimBefore={trimBefore} volume={volume} muted={muted}
        style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', objectPosition: `${pos.x}% ${pos.y}%`,
          transform: z > 1 ? `scale(${z})` : undefined, transformOrigin: `${fx * 100}% ${fy * 100}%`}} />
    </AbsoluteFill>
  )
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5)
const positive = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

const sizeCache = new Map<string, {width: number; height: number} | null>()

/** 读视频真实宽高（@remotion/media-utils getVideoMetadata）；读的期间挡住截帧，读不到返回 null 并退回参数。 */
function useVideoSize(url: string): {width: number; height: number} | null {
  const [size, setSize] = useState(() => sizeCache.get(url) ?? null)
  const [handle] = useState(() => (sizeCache.has(url) ? null : delayRender(`读取视频尺寸 ${url}`)))
  useEffect(() => {
    if (handle === null) return
    let alive = true
    getVideoMetadata(url)
      .then((m) => (m.width > 0 && m.height > 0 ? {width: m.width, height: m.height} : null))
      .catch(() => null)
      .then((s) => {
        sizeCache.set(url, s)
        if (alive) setSize(s)
        continueRender(handle)
      })
    return () => { alive = false }
  }, [url, handle])
  return size
}

export type TalkingCutProps = Omit<PortraitCropProps, 'trimBefore'> & {
  /** buildTalkingCut(captions).segments。 */
  segments: CutSegment[]
}

/**
 * 按片段表无缝拼接口播原片（剪掉语气词与长停顿），画面按 PortraitCrop 规则铺满。
 * 字幕用同一次 buildTalkingCut 返回的 captions，天然同步。
 *
 * @example
 * const cut = buildTalkingCut(captions)
 * <TalkingCut src="uploads/talk.mp4" segments={cut.segments} focusX={0.47} />
 * <TikTokCaptions captions={cut.captions} platform="douyin" />
 */
export const TalkingCut: React.FC<TalkingCutProps> = ({segments, ...crop}) => {
  const {fps} = useVideoConfig()
  const win = useSequenceWindow()
  /* RC9：片段表总长和可用时长对不上时不悄悄截断——放不下直接报错，片尾空出来就提示会黑屏 */
  const contentMs = segments.length ? segments[segments.length - 1].outEndMs : 0
  const fit = checkFits(contentMs, win.durationInFrames, fps, '口播剪辑（TalkingCut）')
  if (!fit.ok) throw new Error(fit.message ?? '口播剪辑放不下')
  warnOnce(fit.message)
  if (!segments.length) warnOnce('TalkingCut 收到空的片段表（segments 为空），这一段会是黑屏。检查 buildTalkingCut 的输入字幕是否读到了。')
  return (
    <AbsoluteFill>
      {cutFrames(segments, fps).map((s, i) => (
        <Sequence key={i} from={s.from} durationInFrames={s.durationInFrames} name={`cut-${i + 1}`}>
          <PortraitCrop {...crop} trimBefore={s.startFrom} />
        </Sequence>
      ))}
    </AbsoluteFill>
  )
}

export type KeywordCardProps = {
  /** 关键词大字，如「按月领工资」。 */
  text: string
  /** 小字补充。 */
  sub?: string
  /** 强调色（下划线 / 底条），默认 #FF7A1A。 */
  accent?: string
  /** 位置：竖直方向占画面高度比例（中心），默认 0.3（字幕之上）。 */
  y?: number
  /** 入场延迟（帧）。 */
  delay?: number
  /** 停留帧数后淡出；不传一直显示（由外层 Sequence 控制时长）。 */
  hold?: number
  fontSize?: number
  platform?: SafePlatform
}

/**
 * 关键词大字卡：逐字弹入 + 强调色下划线扫过。放在口播画面上层、字幕之上，点题用（每 5–8 秒一个即可）。
 *
 * @example <Sequence from={msToFrame(9200, fps)} durationInFrames={60}><KeywordCard text="普普通通的小员工" /></Sequence>
 */
export const KeywordCard: React.FC<KeywordCardProps> = ({text, sub, accent = '#FF7A1A', y: rawY, delay = 0, hold, fontSize, platform = 'generic'}) => {
  const y = toRatio(rawY, useVideoConfig().height, 0.3, 'KeywordCard.y')
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const {type} = layoutGuide(width, height)
  const insets = safeAreaFor(width, height, platform)
  const fs = fontSize ?? Math.round(type.hero * 0.72)
  const units = splitCjk(text)
  const step = Math.max(1, Math.round(fps * 0.04))
  const underline = interpolate(frame - delay - units.length * step, [0, fps * 0.35], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
  const out = hold === undefined ? 1 : interpolate(frame - delay - hold, [0, fps * 0.25], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
  return (
    <AbsoluteFill style={{pointerEvents: 'none', opacity: out}}>
      <div style={{position: 'absolute', left: insets.left, right: insets.right, top: `${y * 100}%`, transform: 'translateY(-50%)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: fs * 0.2, fontFamily: FONT_SANS}}>
        <div style={{position: 'relative', display: 'flex', flexWrap: 'wrap', justifyContent: 'center', padding: `0 ${fs * 0.1}px ${fs * 0.12}px`}}>
          {units.map((u, i) => {
            const p = spring({frame: frame - delay - i * step, fps, config: {damping: 12, stiffness: 200, mass: 0.6}})
            return (
              <span key={i} style={{display: 'inline-block', whiteSpace: 'pre', fontSize: fs, fontWeight: 900, color: '#fff', lineHeight: 1.15,
                transform: `translateY(${(1 - p) * fs * 0.4}px) scale(${0.6 + 0.4 * p})`, opacity: Math.min(1, p * 1.5),
                WebkitTextStroke: `${Math.max(2, fs * 0.08)}px #000`, paintOrder: 'stroke fill', textShadow: `0 ${fs * 0.06}px ${fs * 0.2}px rgba(0,0,0,0.5)`}}>{u}</span>
            )
          })}
          <div style={{position: 'absolute', left: 0, bottom: 0, height: fs * 0.14, width: `${underline * 100}%`, background: accent, borderRadius: fs * 0.07, zIndex: -1}} />
        </div>
        {/* 小字：至少画面短边的 4.2%（竖屏 1080 宽约 45px）+ 半透明底板——口播实测 0.36 倍无底板时在花背景上几乎看不清 */}
        {sub ? <div style={{fontSize: Math.max(fs * 0.46, Math.min(width, height) * 0.042), fontWeight: 700, color: '#fff', opacity: underline, lineHeight: 1.3,
          padding: `${fs * 0.06}px ${fs * 0.22}px`, borderRadius: fs * 0.1, background: 'rgba(0,0,0,0.55)', textShadow: '0 2px 6px rgba(0,0,0,0.6)'}}>{sub}</div> : null}
      </div>
    </AbsoluteFill>
  )
}

export type LowerThirdProps = {
  name: string
  /** 头衔 / 身份。 */
  title?: string
  accent?: string
  delay?: number
  /** 停留帧数后滑出；不传一直显示。 */
  hold?: number
  platform?: SafePlatform
}

/**
 * 人名条：强调色竖条 + 姓名 + 头衔，从左滑入。竖屏抖音会自动抬到底部文案区之上、避开右侧按钮。
 *
 * @example <Sequence from={15} durationInFrames={110}><LowerThird name="冯佳晨" title="汉服博主" platform="douyin" /></Sequence>
 */
export const LowerThird: React.FC<LowerThirdProps> = ({name, title, accent = '#FF7A1A', delay = 0, hold, platform = 'generic'}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const {type} = layoutGuide(width, height)
  const insets = safeAreaFor(width, height, platform)
  const p = spring({frame: frame - delay, fps, config: {damping: 200, stiffness: 140}})
  const out = hold === undefined ? 0 : spring({frame: frame - delay - hold, fps, config: {damping: 200, stiffness: 160}})
  const x = (1 - p) * -40 + out * -40
  const opacity = Math.max(0, p - out)
  const fs = Math.round(type.title * 0.85)
  /* 竖屏放在中下方（字幕区之上），横屏在左下 */
  const bottom = height > width ? insets.bottom + height * 0.16 : insets.bottom
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <div style={{position: 'absolute', left: insets.left, bottom, display: 'flex', alignItems: 'stretch', gap: fs * 0.3,
        transform: `translateX(${x}px)`, opacity, fontFamily: FONT_SANS}}>
        <div style={{width: Math.max(4, fs * 0.12), background: accent, borderRadius: 4, transform: `scaleY(${p})`, transformOrigin: 'top'}} />
        <div style={{display: 'flex', flexDirection: 'column', justifyContent: 'center', padding: `${fs * 0.15}px ${fs * 0.4}px ${fs * 0.15}px ${fs * 0.1}px`,
          background: 'rgba(10,10,14,0.55)', borderRadius: fs * 0.12}}>
          <div style={{fontSize: fs, fontWeight: 800, color: '#fff', lineHeight: 1.2}}>{name}</div>
          {title ? <div style={{fontSize: fs * 0.55, fontWeight: 500, color: 'rgba(255,255,255,0.82)', lineHeight: 1.3}}>{title}</div> : null}
        </div>
      </div>
    </AbsoluteFill>
  )
}
