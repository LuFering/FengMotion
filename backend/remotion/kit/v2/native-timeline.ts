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

/**
 * 实时预览 / 运行期安全解析：
 * 1) 优先按严格契约解析；
 * 2) 兼容原生页面常见简写（如 duration / track 缺 id / clip 用 end 与 label、缺 kind），归一化后再经严格校验；
 * 3) 若仍无效，返回 warning 并降级为 null（使用默认「原生画面」轨道），绝不阻断画面渲染。
 */
export function resolveNativeTimeline(value: unknown, durationSeconds: number, fps: number): {
  timeline: NativeTimeline | null
  warning: string | null
} {
  if (value === null || value === undefined) return {timeline: null, warning: null}
  try {
    return {timeline: parseNativeTimeline(value, durationSeconds, fps), warning: null}
  } catch (strictError) {
    const normalized = normalizeLooseNativeTimeline(value, durationSeconds, fps)
    if (normalized) {
      try {
        return {timeline: parseNativeTimeline(normalized, durationSeconds, fps), warning: null}
      } catch {
        // 归一化后仍不满足范围/单调性等约束，降级回默认单轨
      }
    }
    const message = strictError instanceof Error ? strictError.message : String(strictError)
    return {timeline: null, warning: message}
  }
}

function normalizeLooseNativeTimeline(value: unknown, durationSeconds: number, fps: number): NativeTimeline | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  if (raw.timeUnit !== undefined && raw.timeUnit !== 'seconds') return null
  if (!Array.isArray(raw.tracks) || !raw.tracks.length || raw.tracks.length > 60) return null
  const rawDuration = typeof raw.durationSeconds === 'number'
    ? raw.durationSeconds
    : (typeof raw.duration === 'number' ? raw.duration : durationSeconds)
  if (!Number.isFinite(rawDuration) || Math.abs(rawDuration - durationSeconds) > Math.max(1 / fps + 0.01, 0.25)) {
    return null
  }
  const tracks: NativeTimeline['tracks'] = []
  for (let ti = 0; ti < raw.tracks.length; ti++) {
    const t = raw.tracks[ti]
    if (!t || typeof t !== 'object') return null
    const tr = t as Record<string, unknown>
    if (!Array.isArray(tr.clips) || !tr.clips.length) return null
    const trackId = text(tr.id, 100) ? tr.id : `track-${ti + 1}`
    const trackName = text(tr.name, 60) ? tr.name : (text(tr.label, 60) ? tr.label : `轨道 ${ti + 1}`)
    const clips: NativeTimelineClip[] = []
    for (let ci = 0; ci < tr.clips.length; ci++) {
      const c = tr.clips[ci]
      if (!c || typeof c !== 'object') return null
      const cr = c as Record<string, unknown>
      const clipId = text(cr.id, 100) ? cr.id : `${trackId}-clip-${ci + 1}`
      const clipName = text(cr.name, 80) ? cr.name : (text(cr.label, 80) ? cr.label : clipId)
      const clipKind = (typeof cr.kind === 'string' && kinds.has(cr.kind) ? cr.kind : 'shape') as NativeTimelineClip['kind']
      const start = typeof cr.start === 'number' ? cr.start : NaN
      let dur = typeof cr.duration === 'number'
        ? cr.duration
        : (typeof cr.end === 'number' && Number.isFinite(start) ? cr.end - start : NaN)
      if (!Number.isFinite(start) || !Number.isFinite(dur) || dur <= 0) return null
      if (start + dur > durationSeconds && start + dur <= durationSeconds + Math.max(1 / fps + 0.01, 0.25)) {
        dur = Math.max(0.001, durationSeconds - start)
      }
      clips.push({id: clipId, name: clipName, kind: clipKind, start, duration: dur})
    }
    tracks.push({id: trackId, name: trackName, clips})
  }
  return {schemaVersion: 1, timeUnit: 'seconds', durationSeconds, tracks}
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
