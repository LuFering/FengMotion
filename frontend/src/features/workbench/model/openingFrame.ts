/**
 * 监视器打开一个版本时停在哪一帧（R6-G1）。
 *
 * <p>片头常是淡入 / 弹入：0 秒只有背景，停在那儿看起来像没加载。规则：</p>
 * <ul>
 *   <li>首个「有主体」的采样帧：缩略图里有足够多的明显边缘（形状、文字的轮廓）。
 *       纯色、平滑渐变背景几乎没有边缘，不算主体；纯黑首帧自然也不算。</li>
 *   <li>判不出（全部采样都没主体、读不到画面、超时）→ 片长约 40%（与对话里成片卡的封面一致）。</li>
 *   <li>首个主体就在 0 秒 → 不动。</li>
 * </ul>
 * <p>用户按播放时，若播放头还停在自动定位的那一帧，先回到 0 再播（与成片卡一致）；
 * 用户手动拖动过、播过，就不再干预。</p>
 */

/** 与成片卡封面同一个比例 */
export const OPENING_FALLBACK_RATIO = 0.4

/** 认定「有主体」的边缘像素占比下限（64×36 缩略图上约 10 个边缘像素） */
export const SUBJECT_EDGE_RATIO = 0.004

/** 相邻像素亮度差超过它算一条边缘（平滑渐变在缩略图上相邻差通常 < 4） */
const EDGE_STEP = 24

function luma(data: ArrayLike<number>, i: number): number {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
}

/**
 * 画面里明显边缘像素的占比（0~1）。data 为 RGBA，按行排列，width × height。
 * 只看向右、向下两个邻居：够区分「有轮廓的东西」与「一片底色 / 渐变」。
 */
export function edgeRatio(data: ArrayLike<number>, width: number, height: number): number {
  if (!(width > 1 && height > 1) || data.length < width * height * 4) return 0
  let edges = 0
  for (let y = 0; y < height - 1; y++) {
    for (let x = 0; x < width - 1; x++) {
      const i = (y * width + x) * 4
      const here = luma(data, i)
      if (Math.abs(here - luma(data, i + 4)) > EDGE_STEP || Math.abs(here - luma(data, i + width * 4)) > EDGE_STEP) edges++
    }
  }
  return edges / ((width - 1) * (height - 1))
}

export function hasSubject(ratio: number, threshold = SUBJECT_EDGE_RATIO): boolean {
  return ratio >= threshold
}

/** 判不出主体时的位置：片长约 40%；片长未知返回 null */
export function fallbackOpening(duration: number): number | null {
  return Number.isFinite(duration) && duration > 0 ? Math.round(duration * OPENING_FALLBACK_RATIO * 1000) / 1000 : null
}

export type OpeningPick = { t: number; reason: 'subject' | 'fallback' }

/**
 * 由采样结果定位置。samples 按时间升序；duration 用于兜底。
 * 返回 null：片长未知又没采到主体，保持原位。
 */
export function pickOpening(samples: { t: number; subject: boolean }[], duration: number): OpeningPick | null {
  const hit = samples.find((s) => s.subject)
  if (hit) return { t: hit.t, reason: 'subject' }
  const t = fallbackOpening(duration)
  return t === null ? null : { t, reason: 'fallback' }
}

/** 按播放时要不要先回到 0：播放头还停在自动定位的位置（容差约 2 帧） */
export function rewindOnPlay(current: number, autoAt: number | null, tolerance = 0.07): boolean {
  return autoAt !== null && autoAt > 0 && Math.abs(current - autoAt) <= tolerance
}
