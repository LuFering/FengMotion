/** The native film owns its timing. Metadata describes real authored ranges, never inferred layers. */
export type NativeTimelineClip = {
  id: string
  name: string
  kind: 'shape' | 'text' | 'audio' | 'image' | 'video'
  start: number
  duration: number
}
export type NativeTimeline = {
  schemaVersion: 1
  timeUnit: 'seconds'
  durationSeconds: number
  tracks: {id: string; name: string; clips: NativeTimelineClip[]}[]
}

const kinds = new Set(['shape', 'text', 'audio', 'image', 'video'])
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max
const number = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

export function parseNativeTimeline(value: unknown, durationSeconds: number, fps: number): NativeTimeline | null {
  if (value === null || value === undefined) return null
  const fail = (): never => {throw new Error('NativeFilm 轨道元数据无效：需明确秒单位、真实范围和唯一身份')}
  if (typeof value !== 'object') return fail()
  const raw = value as NativeTimeline
  if (raw.schemaVersion !== 1 || raw.timeUnit !== 'seconds'
      || !number(raw.durationSeconds, 1 / 240, 36000)
      || Math.abs(raw.durationSeconds - durationSeconds) > 1 / fps + 0.000001
      || !Array.isArray(raw.tracks) || !raw.tracks.length || raw.tracks.length > 60) return fail()
  const trackIds = new Set<string>()
  let count = 0
  const tracks = raw.tracks.map((track) => {
    if (!track || !text(track.id, 100) || trackIds.has(track.id) || !text(track.name, 60)
        || !Array.isArray(track.clips) || !track.clips.length || (count += track.clips.length) > 400) return fail()
    trackIds.add(track.id)
    const clipIds = new Set<string>()
    let previousEnd = 0
    const clips = track.clips.map((clip) => {
      if (!clip || !text(clip.id, 100) || clipIds.has(clip.id) || !text(clip.name, 80)
          || !kinds.has(clip.kind) || !number(clip.start, 0, durationSeconds)
          || !number(clip.duration, 0.001, durationSeconds)
          || clip.start + clip.duration > durationSeconds + 0.000001
          || clip.start < previousEnd - 0.000001) return fail()
      clipIds.add(clip.id)
      previousEnd = clip.start + clip.duration
      return {id: clip.id, name: clip.name, kind: clip.kind, start: clip.start, duration: clip.duration}
    })
    return {id: track.id, name: track.name, clips}
  })
  return {schemaVersion: 1, timeUnit: 'seconds', durationSeconds: raw.durationSeconds, tracks}
}

export function nativeTimelineRows(timeline: NativeTimeline | null, scope: string, frames: number, fps: number) {
  const tracks = timeline?.tracks ?? [{id: 'native-picture', name: '原生画面', clips: [
    {id: 'full-film', name: '原生画面（未提供分段）', kind: 'shape' as const, start: 0, duration: frames / fps},
  ]}]
  return tracks.flatMap((track) => track.clips.map((clip) => {
    // A range t >= start first appears at ceil(start * fps), not at the nearer earlier frame.
    const from = Math.max(0, Math.ceil(clip.start * fps - 0.000001))
    const end = Math.min(frames, Math.ceil((clip.start + clip.duration) * fps - 0.000001))
    return {
      id: `${scope}:${track.id}:${clip.id}`,
      displayName: clip.name,
      type: clip.kind === 'shape' || clip.kind === 'text' ? 'sequence' : clip.kind,
      from,
      duration: end - from,
      showInTimeline: true,
      fmNativeTrack: {id: `${scope}:${track.id}`, name: track.name},
      fmNativeKind: clip.kind,
    }
  })).filter((row) => row.duration > 0)
}
