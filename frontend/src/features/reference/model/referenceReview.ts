import type { LocalSegment, ServerVideo } from '../services/referenceApiService'

/** 以片单顺序和片内时间定位。剔除来源已移除的片段，不用推断或分析状态代替观察。 */
export function referenceReview(films: ServerVideo[], segments: LocalSegment[]) {
  const order = new Map(films.map((film, index) => [film.id, index]))
  const sorted = segments.filter(s => order.has(s.videoId))
    .sort((a, b) => order.get(a.videoId)! - order.get(b.videoId)! || a.start - b.start || a.index - b.index)
  const counts = new Map<string, number>()
  for (const item of sorted) counts.set(item.videoId, (counts.get(item.videoId) ?? 0) + 1)
  const known = films.filter(film => Number.isFinite(film.durationMs) && film.durationMs > 0)
  return {
    seconds: known.reduce((total, film) => total + film.durationMs, 0) / 1000,
    unknown: films.length - known.length,
    count: sorted.length,
    incomplete: films.filter(film => film.segmentCount > (counts.get(film.id) ?? 0)).length,
    unmarked: films.filter(film => !counts.has(film.id) && !film.segmentCount),
    observations: sorted.filter(s => !s.observation.trim()),
    suggestions: sorted.filter(s => !s.suggestion.trim()),
  }
}
