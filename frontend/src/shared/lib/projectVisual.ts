const TONE_COUNT = 6

/** 按项目标识确定性映射到 6 组低饱和影棚色调（参照 T3 Code 项目色标 + MuseDesk 平面色板）。 */
export function projectToneOf(seed: string): number {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0
  }
  return Math.abs(hash) % TONE_COUNT
}

/** 提取紧凑辨识首字：中文取首个有效字，拉丁字母取最多前 2 位大写。 */
export function projectMonogramOf(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return ''
  const ascii = trimmed.match(/^[A-Za-z0-9]+/)
  if (ascii) return ascii[0].slice(0, 2).toUpperCase()
  return Array.from(trimmed)[0] ?? ''
}
