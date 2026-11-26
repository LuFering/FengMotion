/**
 * 字体回退、动画参数与版面建议值。所有组件共用。
 */
import {Easing, interpolate, spring} from 'remotion'

/** 中文优先的无衬线字体栈：本机装了哪个用哪个，不依赖网络字体。 */
export const FONT_SANS =
  '"Noto Sans CJK SC", "Noto Sans SC", "Source Han Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK TC", system-ui, -apple-system, "Segoe UI", sans-serif'

/** 数字用的字体栈：等宽数字（tabular-nums）配合使用，滚动时不抖动。 */
export const FONT_NUMERIC =
  '"Inter", "SF Pro Display", "Helvetica Neue", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", system-ui, sans-serif'

/** spring 参数；不传时用偏稳的默认值（几乎不回弹）。 */
export type SpringOptions = {damping?: number; mass?: number; stiffness?: number; overshootClamping?: boolean}

export const DEFAULT_SPRING: Required<SpringOptions> = {damping: 200, mass: 1, stiffness: 120, overshootClamping: false}

/**
 * 从 delay 帧开始、持续 duration 帧的 0→1 进度。
 * 传 springConfig 时用 spring（duration 作为时长提示），否则用 ease-out 三次曲线。
 * 结束后严格等于 1，保证数字、长度最终落在准确值上。
 */
export function progressAt(frame: number, fps: number, delay: number, duration: number, springConfig?: SpringOptions): number {
  const local = frame - delay
  if (local <= 0) return 0
  if (local >= duration) return 1
  if (springConfig) {
    const value = spring({frame: local, fps, durationInFrames: duration, config: {...DEFAULT_SPRING, ...springConfig}})
    return Math.min(1, Math.max(0, value))
  }
  return interpolate(local, [0, duration], [0, 1], {easing: Easing.out(Easing.cubic), extrapolateLeft: 'clamp', extrapolateRight: 'clamp'})
}

/** 判断是否以中日韩文字为主：按字拆分动画时用。 */
export function isCjk(text: string): boolean {
  return /[㐀-鿿豈-﫿぀-ヿ가-힯]/.test(text)
}

/**
 * 版面建议值（按画布短边计算），16:9 与 9:16 都适用。
 *
 * - safe：标题安全区内边距（左右、上下，像素）。主体内容放在安全区内。
 * - type：字号建议。hero=开场大字，title=镜头标题，body=正文/卡片标题，caption=注释/来源。
 *
 * @example const {safe, type} = layoutGuide(1920, 1080) // safe.x=96 safe.y=86 type.hero≈130
 */
export function layoutGuide(width: number, height: number) {
  const short = Math.min(width, height)
  const portrait = height > width
  return {
    portrait,
    safe: {x: Math.round(width * (portrait ? 0.07 : 0.05)), y: Math.round(height * (portrait ? 0.06 : 0.08))},
    type: {
      hero: Math.round(short * (portrait ? 0.11 : 0.12)),
      title: Math.round(short * 0.068),
      body: Math.round(short * 0.037),
      caption: Math.round(short * 0.024),
    },
  }
}
