import React from 'react'
import {Img, interpolate, staticFile, useCurrentFrame, useVideoConfig} from 'remotion'
import {FONT_SANS, progressAt, type SpringOptions} from './theme'

export type LogoRevealProps = {
  /** 图片地址：public/ 下的相对路径（如 'uploads/logo.png'，内部用 staticFile 解析）或完整 URL。不传则只显示文字标。 */
  src?: string
  /** 文字标（没有图片时的 Logo 文字，或图片旁的品牌名）。 */
  text?: string
  /** 文字标放在图片的哪一侧，默认 right。 */
  textPosition?: 'right' | 'below'
  /** 入场：pop 弹出（带轻微回弹）、scale 平滑放大、mask 圆形遮罩展开、wipe 从左擦出。默认 pop。 */
  effect?: 'pop' | 'scale' | 'mask' | 'wipe'
  /** 开始帧，默认 0。 */
  delay?: number
  /** 入场时长（帧），默认 0.8 秒。 */
  duration?: number
  springConfig?: SpringOptions
  /** 图片高度（px），默认 160；宽度按比例。 */
  size?: number
  /** 文字标字号，默认 size×0.6。 */
  fontSize?: number
  color?: string
  fontWeight?: number
  /** 文字相对图片延迟出现的帧数，默认 8。 */
  textDelay?: number
  style?: React.CSSProperties
}

const resolveSrc = (src: string) => (/^(https?:|data:|blob:|\/)/.test(src) ? src : staticFile(src))

/**
 * Logo 入场：图片（public/ 内的素材经 staticFile）和/或文字标，支持弹出、缩放、遮罩、擦除。
 *
 * @example <LogoReveal src="uploads/logo.png" text="Inkwell" effect="pop" size={180} color="#1e3a8a" />
 * @example <LogoReveal text="Inkwell" effect="mask" fontSize={160} />
 */
export const LogoReveal: React.FC<LogoRevealProps> = ({
  src, text, textPosition = 'right', effect = 'pop', delay = 0, duration, springConfig, size = 160, fontSize,
  color = 'currentColor', fontWeight = 800, textDelay = 8, style,
}) => {
  const frame = useCurrentFrame()
  const {fps} = useVideoConfig()
  const dur = duration ?? Math.round(fps * 0.8)
  const cfg = springConfig ?? (effect === 'pop' ? {damping: 11, stiffness: 140, mass: 0.8} : undefined)
  const raw = progressAt(frame, fps, delay, dur, cfg)
  /* pop 允许回弹超过 1（spring 未 clamp 前的值）；progressAt 已 clamp，这里单独算一次回弹量 */
  const local = frame - delay
  const overshoot = effect === 'pop' && local > 0 && local < dur ? Math.sin(Math.min(1, local / dur) * Math.PI) * 0.08 : 0
  const scale = effect === 'pop' ? 0.4 + 0.6 * raw + overshoot : effect === 'scale' ? 0.8 + 0.2 * raw : 1
  const opacity = effect === 'mask' || effect === 'wipe' ? 1 : interpolate(raw, [0, 0.4], [0, 1], {extrapolateRight: 'clamp'})
  const clipPath = effect === 'mask' ? `circle(${raw * 75}% at 50% 50%)` : effect === 'wipe' ? `inset(-10% ${(1 - raw) * 100}% -10% -10%)` : undefined
  const tp = text ? progressAt(frame, fps, delay + (src ? textDelay : 0), Math.round(dur * 0.8)) : 0
  const fs = fontSize ?? Math.round(size * 0.6)
  const below = textPosition === 'below'
  return (
    <div style={{display: 'inline-flex', flexDirection: below ? 'column' : 'row', alignItems: 'center', gap: size * 0.22,
      fontFamily: FONT_SANS, color, padding: size * 0.1, ...style}}>
      {src ? (
        <div style={{transform: `scale(${scale})`, opacity, clipPath, lineHeight: 0}}>
          <Img src={resolveSrc(src)} style={{height: size, width: 'auto', display: 'block'}} />
        </div>
      ) : null}
      {text ? (
        <div style={{fontSize: fs, fontWeight, lineHeight: 1.15, letterSpacing: '-0.01em', whiteSpace: 'nowrap', padding: '0.08em 0.04em',
          ...(src
            ? {opacity: tp, transform: below ? `translateY(${(1 - tp) * 0.3}em)` : `translateX(${(1 - tp) * -0.3}em)`}
            : {transform: `scale(${scale})`, opacity, clipPath})}}>
          {text}
        </div>
      ) : null}
    </div>
  )
}
