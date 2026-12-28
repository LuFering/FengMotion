/**
 * 3D 电影光学后处理预设与确定性伪随机（纯 TypeScript，无浏览器依赖，供单测与运行时共用）。
 */

export type Cinema3DPreset = 'noirRain' | 'goldenFilm' | 'cleanCinema'

export interface Cinema3DPostOptions {
  /** UnrealBloom 强度（默认 0.36–0.44，克制不糊全屏）。 */
  bloomStrength: number
  /** UnrealBloom 半径。 */
  bloomRadius: number
  /** UnrealBloom 高光阈值（建议 ≥0.80 避免纸张/灯箱大面积烧白）。 */
  bloomThreshold: number
  /** 镜头边缘光学柔和度（模拟大光圈 35mm/85mm 边缘散景衰减）。 */
  edgeBlur: number
  /** ACES Filmic 曝光系数。 */
  exposure: number
  /** 整体淡入淡出（0~1）。 */
  fade: number
  /** 2.39:1 宽银幕上下黑边比例（0 表示无遮幅，0.105 对应标准宽银幕）。 */
  letterbox: number
  /** 35mm 胶片细颗粒强度（默认 0.032）。 */
  grain: number
  /** 暗角衰减强度（默认 0.44）。 */
  vignette: number
  /** 暗部青蓝分离色调 [r, g, b]。 */
  shadowTint: [number, number, number]
  /** 高光暖琥珀分离色调 [r, g, b]。 */
  highlightTint: [number, number, number]
}

export const CINEMA3D_PRESETS: Record<Cinema3DPreset, Cinema3DPostOptions> = {
  /** 雨夜霓虹 / 王家卫 / 银翼杀手冷暖强光比电影调色。 */
  noirRain: {
    bloomStrength: 0.4,
    bloomRadius: 0.48,
    bloomThreshold: 0.82,
    edgeBlur: 0.36,
    exposure: 1.12,
    fade: 1.0,
    letterbox: 0.105,
    grain: 0.032,
    vignette: 0.44,
    shadowTint: [0.84, 0.96, 1.12],
    highlightTint: [1.06, 1.01, 0.93],
  },
  /** 黄金时刻 / 胶片暖调剧情片。 */
  goldenFilm: {
    bloomStrength: 0.38,
    bloomRadius: 0.52,
    bloomThreshold: 0.84,
    edgeBlur: 0.34,
    exposure: 1.08,
    fade: 1.0,
    letterbox: 0.105,
    grain: 0.028,
    vignette: 0.38,
    shadowTint: [0.92, 0.95, 1.04],
    highlightTint: [1.1, 1.02, 0.88],
  },
  /** 现代克制通透电影摄影（无宽银幕黑边，微颗粒）。 */
  cleanCinema: {
    bloomStrength: 0.28,
    bloomRadius: 0.4,
    bloomThreshold: 0.88,
    edgeBlur: 0.22,
    exposure: 1.04,
    fade: 1.0,
    letterbox: 0,
    grain: 0.018,
    vignette: 0.28,
    shadowTint: [0.95, 0.98, 1.03],
    highlightTint: [1.03, 1.01, 0.97],
  },
}

/** 合并预设与局部覆盖，返回新对象且不篡改原预设。 */
export function resolveCinema3DOptions(
  preset: Cinema3DPreset = 'noirRain',
  overrides?: Partial<Cinema3DPostOptions>,
): Cinema3DPostOptions {
  const base = CINEMA3D_PRESETS[preset] ?? CINEMA3D_PRESETS.noirRain
  return {
    ...base,
    ...overrides,
    shadowTint: overrides?.shadowTint ? [...overrides.shadowTint] : [...base.shadowTint],
    highlightTint: overrides?.highlightTint ? [...overrides.highlightTint] : [...base.highlightTint],
  }
}

/** 确定性伪随机（Mulberry32），确保 Remotion 任意帧重渲像素 100% 一致。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
