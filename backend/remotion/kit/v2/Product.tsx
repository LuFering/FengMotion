/**
 * 产品宣传组件：产品主图（ProductHero，完整不裁切）、参数标注（SpecCallout）、结尾价格卡（PriceEndCard）。
 */
import React, {useId} from 'react'
import {AbsoluteFill, Img, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig} from 'remotion'
import {WhiteKeyFilter, LogoReveal} from './LogoReveal'
import {safeAreaFor, type SafePlatform} from './SafeArea'
import {FONT_NUMERIC, FONT_SANS, layoutGuide, toRatio} from './theme'
import {calloutElbowY} from './geometry'
import {breakCost, splitUnits} from './captions'
import {splitCjk} from './text'

const resolveSrc = (src: string) => (/^(https?:|data:|blob:|\/)/.test(src) ? src : staticFile(src.replace(/^public\//, '')))
const safeId = (raw: string) => raw.replace(/[^a-zA-Z0-9_-]/g, '')

export type ProductHeroProps = {
  /** 产品图：public/ 下的相对路径（透明底 PNG 最好）。 */
  src: string
  /** 产品图可占的最大宽高（占画面比例），默认竖屏 0.78×0.5、横屏 0.5×0.66。图片按 contain 缩放，**整件产品始终完整可见**。 */
  maxWidth?: number
  maxHeight?: number
  /** 中心位置（占画面比例），默认 x 0.5、y 0.45。 */
  x?: number
  y?: number
  /** 入场：rise 上浮淡入（默认）、scale 放大、none。 */
  enter?: 'rise' | 'scale' | 'none'
  delay?: number
  /** 轻微上下漂浮（px 幅度），默认画面短边的 1%；0 关闭。 */
  float?: number
  /** 轻微左右摆动角度（度），默认 2；0 关闭。 */
  rotate?: number
  /** 柔光投影，默认 true。 */
  shadow?: boolean
  /** 背后的柔光圆颜色，默认 rgba(255,255,255,0.18)；null 关闭。 */
  glow?: string | null
  /** 白底产品图去白（见 LogoReveal.whiteToAlpha）。 */
  whiteToAlpha?: boolean
  style?: React.CSSProperties
}

/**
 * 产品主图：完整居中（object-fit: contain，任何比例素材都不裁主体）+ 柔光 + 投影 + 轻漂浮。
 * 放在 AbsoluteFill 里，自己按画面比例定位，不需要外层 SafeArea。
 *
 * @example <ProductHero src="uploads/pods.png" />
 * @example <ProductHero src="uploads/pods.jpg" whiteToAlpha y={0.4} maxHeight={0.42} />
 */
export const ProductHero: React.FC<ProductHeroProps> = ({src, maxWidth, maxHeight, x: rawX, y: rawY, enter = 'rise', delay = 0, float, rotate = 2,
  shadow = true, glow = 'rgba(255,255,255,0.18)', whiteToAlpha = false, style}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const fid = `kit-hero-${safeId(useId())}`
  const portrait = height > width
  /* 比例参数一律过 toRatio：只收数字（比例 0.5 或像素 640），写成 '50%' 之类直接报中文错误，不会算出 NaN */
  const boxW = width * toRatio(maxWidth, width, portrait ? 0.78 : 0.5, 'ProductHero.maxWidth')
  const boxH = height * toRatio(maxHeight, height, portrait ? 0.5 : 0.66, 'ProductHero.maxHeight')
  const x = toRatio(rawX, width, 0.5, 'ProductHero.x')
  const y = toRatio(rawY, height, 0.45, 'ProductHero.y')
  const p = enter === 'none' ? 1 : spring({frame: frame - delay, fps, config: {damping: 200, stiffness: 90}})
  const amp = Number.isFinite(float) ? (float as number) : Math.min(width, height) * 0.01
  const t = (frame - delay) / fps
  const dy = (enter === 'rise' ? (1 - p) * boxH * 0.12 : 0) + Math.sin(t * Math.PI * 0.8) * amp
  const sc = enter === 'scale' ? 0.85 + 0.15 * p : 1
  const rot = Math.sin(t * Math.PI * 0.5) * rotate
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      {glow ? <div style={{position: 'absolute', left: width * x - boxW * 0.5, top: height * y - boxW * 0.5, width: boxW, height: boxW, borderRadius: '50%',
        background: `radial-gradient(circle, ${glow} 0%, rgba(255,255,255,0) 65%)`, opacity: p}} /> : null}
      {whiteToAlpha ? <WhiteKeyFilter id={fid} /> : null}
      <div style={{position: 'absolute', left: width * x - boxW / 2, top: height * y - boxH / 2, width: boxW, height: boxH, display: 'flex',
        alignItems: 'center', justifyContent: 'center', opacity: Math.min(1, p * 1.4), transform: `translateY(${dy}px) scale(${sc}) rotate(${rot}deg)`, ...style}}>
        <Img src={resolveSrc(src)} style={{maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain', display: 'block',
          filter: [whiteToAlpha ? `url(#${fid})` : '', shadow ? `drop-shadow(0 ${boxH * 0.05}px ${boxH * 0.06}px rgba(0,0,0,0.45))` : ''].filter(Boolean).join(' ') || undefined}} />
      </div>
    </AbsoluteFill>
  )
}

/** 把 '-42dB'、'36h'、'¥399'、'4.2g' 拆成前缀 / 数字 / 后缀，数字部分可滚动。 */
export function splitSpecValue(value: string): {prefix: string; number: number | null; decimals: number; suffix: string} {
  const m = /^(.*?)(-?\d+(?:\.\d+)?)(.*)$/.exec(value)
  if (!m) return {prefix: value, number: null, decimals: 0, suffix: ''}
  return {prefix: m[1], number: Number(m[2]), decimals: (m[2].split('.')[1] ?? '').length, suffix: m[3]}
}

export type SpecCalloutProps = {
  /** 数值，如 '-42dB'、'36h'、'4.2g'。数字部分会从 0 滚到目标值。 */
  value: string
  /** 说明，如「主动降噪」。 */
  label: string
  /** 引线起点（产品上的点），占画面比例，如 {x: 0.52, y: 0.42}。 */
  anchor: {x: number; y: number}
  /** 标注放在锚点的哪一侧，默认 right。 */
  side?: 'left' | 'right'
  /** 引线水平长度（占画面宽度），默认 0.14。 */
  length?: number
  /** 引线先斜向上走多少（占画面高度），默认 -0.06（负数向上）。 */
  rise?: number
  /** 要避让的产品框（占画面比例，如 {x0: 0.27, y0: 0.45, x1: 0.73, y1: 0.63}）。说明文字或水平引线会压到它时，拐点自动抬到产品顶上方；不传则不避让。 */
  avoid?: {x0: number; y0: number; x1: number; y1: number}
  accent?: string
  color?: string
  delay?: number
  fontSize?: number
  platform?: SafePlatform
}

/**
 * 参数标注：锚点圆点 → 折线引线画出 → 大号数字滚动 + 说明文字。会自动夹在安全区内，不出画。
 *
 * @example <SpecCallout value="-42dB" label="主动降噪" anchor={{x: 0.55, y: 0.4}} side="right" />
 */
export const SpecCallout: React.FC<SpecCalloutProps> = ({value, label, anchor, side = 'right', length: rawLength, rise: rawRise, avoid, accent = '#22E4FF', color = '#FFFFFF',
  delay = 0, fontSize, platform = 'generic'}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const {type} = layoutGuide(width, height)
  const insets = safeAreaFor(width, height, platform)
  const fs = fontSize ?? Math.round(type.title * 1.25)
  const length = toRatio(rawLength, width, 0.14, 'SpecCallout.length')
  const rise = toRatio(rawRise, height, -0.06, 'SpecCallout.rise')
  const ax = toRatio(anchor?.x, width, 0.5, 'SpecCallout.anchor.x') * width, ay = toRatio(anchor?.y, height, 0.45, 'SpecCallout.anchor.y') * height
  const textW0 = Math.max(fs * 4.2, Math.min(width, height) * 0.038 * Math.max(4, label.length) * 1.05)
  /* 标注放不下就整体翻到另一侧（引线 + 文字一起翻），不把文字硬推回去压在产品上——产品片实测右侧放不下时文字盖住了耳机 */
  /* 两侧都放不下（长说明 + 锚点靠中）：挑空间大的一侧，文字宽度收进该侧空间、说明折行，绝不越过引线压回产品 */
  const lineSpan = Math.abs(rise) * height * 0.6 + length * width + fs * 0.2
  const room = (d: number) => (d > 0 ? width - insets.right - (ax + lineSpan) : ax - lineSpan - insets.left)
  const want = side === 'right' ? 1 : -1
  const dir = room(want) >= textW0 || room(want) >= room(-want) ? want : -want
  const effSide = dir > 0 ? 'right' : 'left'
  const textW = Math.max(fs * 2.4, Math.min(textW0, room(dir)))
  const wrap = textW < textW0
  const labelFs = Math.max(fs * 0.4, Math.min(width, height) * 0.038)
  const labelUnits = splitCjk(label)
  const labelLines = wrap
    ? splitUnits(labelUnits.map((u) => labelFs * (/^[\x00-\x7f]+$/.test(u) ? 0.58 * u.length : 1)), textW - labelFs * 0.6, (m) => breakCost(labelUnits, m))
      .map((g) => g.map((i) => labelUnits[i]).join(''))
    : [label]
  const bx = ax + dir * Math.abs(rise) * height * 0.6, by0 = ay + rise * height
  let cx = bx + dir * length * width
  cx = Math.min(width - insets.right, Math.max(insets.left, cx))
  const tx = effSide === 'right' ? Math.min(cx + fs * 0.2, width - insets.right - textW) : Math.max(cx - fs * 0.2 - textW, insets.left)
  /* 避让产品框：文字框高度 = 数字行 + 间距 + 说明行（含深底内边距）；压到产品时拐点抬到产品顶上方（产品片实测 36h 说明压在左耳机上） */
  const textH = fs + fs * 0.14 + labelLines.length * labelFs * 1.25 + labelFs * 0.24
  const avoidPx = avoid ? {x0: avoid.x0 * width, y0: avoid.y0 * height, x1: avoid.x1 * width, y1: avoid.y1 * height} : null
  const by = calloutElbowY(by0, {x0: tx, y0: by0 - fs * 1.05, x1: tx + textW, y1: by0 - fs * 1.05 + textH}, bx, cx, avoidPx, fs * 0.25, insets.top)
  const dot = spring({frame: frame - delay, fps, config: {damping: 14, stiffness: 220}})
  const line = interpolate(frame - delay - 4, [0, fps * 0.4], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
  const txt = spring({frame: frame - delay - Math.round(fps * 0.35), fps, config: {damping: 200, stiffness: 120}})
  const count = interpolate(frame - delay - Math.round(fps * 0.35), [0, fps * 0.7], [0, 1], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
  const seg1 = Math.hypot(bx - ax, by - ay), seg2 = Math.abs(cx - bx)
  const total = seg1 + seg2
  const spec = splitSpecValue(value)
  const shown = spec.number === null ? value : `${spec.prefix}${(spec.number * (1 - Math.pow(1 - count, 3))).toFixed(spec.decimals)}${spec.suffix}`
  return (
    <AbsoluteFill style={{pointerEvents: 'none'}}>
      <svg width={width} height={height} style={{position: 'absolute', inset: 0}}>
        <circle cx={ax} cy={ay} r={fs * 0.14 * dot} fill={accent} />
        <circle cx={ax} cy={ay} r={fs * 0.3 * dot} fill="none" stroke={accent} strokeOpacity={0.5} strokeWidth={2} />
        <polyline points={`${ax},${ay} ${bx},${by} ${cx},${by}`} fill="none" stroke={accent} strokeWidth={Math.max(2, fs * 0.04)}
          strokeDasharray={total} strokeDashoffset={total * (1 - line)} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div style={{position: 'absolute', left: tx, top: by - fs * 1.05, width: textW, textAlign: effSide === 'right' ? 'left' : 'right',
        opacity: txt, transform: `translateY(${(1 - txt) * fs * 0.3}px)`, fontFamily: FONT_SANS, color}}>
        <div style={{fontFamily: FONT_NUMERIC, fontVariantNumeric: 'tabular-nums', fontSize: fs, fontWeight: 900, lineHeight: 1, whiteSpace: 'nowrap',
          textShadow: '0 2px 12px rgba(0,0,0,0.45)'}}>{shown}</div>
        {/* 说明小字：至少画面短边的 3.8%（竖屏约 41px）+ 半透明深底——压在白色产品上也看得清（产品片实测）；
            需要折行时按字幕的断点规则断（不拆「小时」这类词） */}
        <div style={{display: 'inline-block', fontSize: labelFs, fontWeight: 700, marginTop: fs * 0.14, color: accent, lineHeight: 1.25,
          padding: `${labelFs * 0.12}px ${labelFs * 0.3}px`, borderRadius: labelFs * 0.25, background: 'rgba(6,10,18,0.72)'}}>
          {labelLines.map((l, i) => <div key={i} style={{whiteSpace: 'nowrap'}}>{l}</div>)}
        </div>
      </div>
    </AbsoluteFill>
  )
}

export type PriceEndCardProps = {
  /** 品牌 Logo（public/ 相对路径）。 */
  logo?: string
  /** 产品图（public/ 相对路径），完整显示不裁切。 */
  product?: string
  /** 产品名。 */
  name: string
  /** 价格，如 '¥399'。 */
  price: string
  /** 原价（划线），如 '¥499'。 */
  originalPrice?: string
  /** 价格前的小标签，如「首发价」。 */
  priceLabel?: string
  /** 标语，如 'HEAR THE DETAIL'。 */
  tagline?: string
  /** 行动按钮文字，如「立即抢购」。 */
  cta?: string
  accent?: string
  /** 背景（CSS），默认深色径向渐变；结尾卡自带背景，绝不黑屏。 */
  background?: string
  color?: string
  whiteToAlpha?: boolean
  platform?: SafePlatform
}

/** 结尾卡建议时长（帧）：入场约 1 秒 + 静止停留 ≥1.5 秒。Sequence 时长不要短于它。 */
export function endCardFrames(fps: number, holdSeconds = 1.8): number {
  return Math.round(fps * (1 + Math.max(1.5, holdSeconds)))
}

/**
 * 结尾价格卡：Logo → 产品图 → 产品名 → 价格（大号，原价划线）→ CTA 按钮 → 标语，依次入场，约 1 秒内全部到位后保持静止。
 * 自带背景，放在片子最后一个 Sequence，时长用 endCardFrames(fps)（≥1.5 秒停留），片尾不黑屏、不提前结束。
 *
 * @example <Sequence from={total - endCardFrames(fps)} durationInFrames={endCardFrames(fps)}>
 *   <PriceEndCard logo="uploads/logo.png" product="uploads/pods.png" name="Pods Air" price="¥399" originalPrice="¥499" cta="立即抢购" tagline="HEAR THE DETAIL" />
 * </Sequence>
 */
export const PriceEndCard: React.FC<PriceEndCardProps> = ({logo, product, name, price, originalPrice, priceLabel, tagline, cta, accent = '#22E4FF',
  background = 'radial-gradient(ellipse at 50% 40%, #1c2433 0%, #0a0d14 70%)', color = '#FFFFFF', whiteToAlpha = false, platform = 'generic'}) => {
  const frame = useCurrentFrame()
  const {fps, width, height} = useVideoConfig()
  const {type, portrait} = layoutGuide(width, height)
  const insets = safeAreaFor(width, height, platform)
  const at = (i: number) => spring({frame: frame - Math.round(i * fps * 0.12), fps, config: {damping: 200, stiffness: 140}})
  const item = (i: number): React.CSSProperties => ({opacity: at(i), transform: `translateY(${(1 - at(i)) * type.body}px)`})
  const logoH = Math.round(type.title * (portrait ? 1.1 : 1.2))
  return (
    <AbsoluteFill style={{background, color, fontFamily: FONT_SANS}}>
      <div style={{position: 'absolute', left: insets.left, right: insets.right, top: insets.top, bottom: insets.bottom, display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: type.body * 0.9, textAlign: 'center'}}>
        {logo ? <div style={item(0)}><LogoReveal src={logo} effect="scale" size={logoH} whiteToAlpha={whiteToAlpha} style={{padding: 0}} /></div> : null}
        {product ? (
          <div style={{...item(1), width: '100%', height: portrait ? height * 0.26 : height * 0.32, display: 'flex', alignItems: 'center', justifyContent: 'center'}}>
            <Img src={resolveSrc(product)} style={{maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', filter: 'drop-shadow(0 18px 24px rgba(0,0,0,0.5))'}} />
          </div>
        ) : null}
        <div style={{...item(2), fontSize: type.title, fontWeight: 800, lineHeight: 1.2}}>{name}</div>
        <div style={{...item(3), display: 'flex', alignItems: 'baseline', gap: type.body * 0.6, fontFamily: FONT_NUMERIC, fontVariantNumeric: 'tabular-nums'}}>
          {priceLabel ? <span style={{fontFamily: FONT_SANS, fontSize: type.body, fontWeight: 600, color: accent}}>{priceLabel}</span> : null}
          <span style={{fontSize: type.hero, fontWeight: 900, lineHeight: 1}}>{price}</span>
          {originalPrice ? <span style={{fontSize: type.body, opacity: 0.55, textDecoration: 'line-through'}}>{originalPrice}</span> : null}
        </div>
        {cta ? <div style={{...item(4), padding: `${type.body * 0.45}px ${type.body * 1.4}px`, borderRadius: 999, background: accent, color: '#0a0d14',
          fontSize: type.body * 1.05, fontWeight: 800}}>{cta}</div> : null}
        {tagline ? <div style={{...item(5), fontSize: type.caption * 1.3, letterSpacing: '0.32em', fontWeight: 600, opacity: 0.8 * at(5)}}>{tagline}</div> : null}
      </div>
    </AbsoluteFill>
  )
}
