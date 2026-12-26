import type { SequenceEntry, SequenceManifest, SequenceTrack } from './sequenceManifest'

export interface FilmSamples {
  projectId: string
  sourceHash: string
  tracks: SequenceTrack[]
}

/** 仅装饰已核对的成片轨。保留清单中的 ID、时段和修改目标，不按位置猜测同名片段。 */
export function withFilmSamples(manifest: SequenceManifest, projectId: string, samples: FilmSamples | null) {
  const tracks = manifest.tracks
  if (!samples || samples.projectId !== projectId || !manifest.sourceHash || manifest.sourceHash !== samples.sourceHash ||
    manifest.origin !== 'render-runtime') return tracks

  const clips = tracks.flatMap(t => t.clips)
  const live = samples.tracks.flatMap(t => t.clips.map(clip => ({ clip, track: t })))
  const match = (a: SequenceEntry, b: SequenceEntry, name = b.name) =>
    a.name === name && Math.abs(a.start - b.start) < 1e-5 && Math.abs(a.duration - b.duration) < 1e-5
  const skip = new Set<SequenceEntry>()
  const found = new Map<SequenceEntry, typeof live[number]>()
  for (const item of live) {
    const { clip } = item
    if (clip.src || !clip.thumbnail && !clip.audio && !clip.mediaName) continue
    const same = clips.filter(c => c.kind === clip.kind && match(c, clip, clip.mediaName))
    if (same.length !== 1 || live.filter(({ clip: other }) => other.kind === clip.kind &&
      match(same[0], other, other.mediaName)).length !== 1) continue
    found.set(same[0], item)
    if (clip.mediaName) {
      const shells = clips.filter(c => c.kind === 'shape' && match(c, clip))
      if (shells.length === 1 && live.filter(other => match(other.clip, clip)).length === 1) skip.add(shells[0])
    }
  }
  // 渲染器会把多张图片都记作 <Img>。只按具名外层定位，整组一一对应才隐藏重复的图片行。
  const singletons = new Set(tracks.filter(t => t.clips.length === 1).map(t => t.clips[0]))
  const namedImages = live.filter(item => item.clip.kind === 'image' && item.clip.mediaName)
  for (const { clip } of namedImages) {
    const images = clips.filter(c => c.kind === 'image' && match(c, clip, clip.mediaName))
    if (images.length < 2 || skip.has(images[0]) || !images.every(c => singletons.has(c))) continue
    const peers = live.filter(item => item.clip.kind === 'image' && match(images[0], item.clip, item.clip.mediaName))
    if (peers.length !== images.length || peers.some(item => !item.clip.mediaName)) continue
    const wrappers = peers.map(item => clips.filter(c => c.kind === 'shape' && match(c, item.clip)))
    if (!wrappers.every(group => group.length === 1) || new Set(wrappers.flat()).size !== peers.length) continue
    peers.forEach((item, i) => found.set(wrappers[i][0], item))
    images.forEach(c => skip.add(c))
  }
  const order = (track: SequenceTrack) => {
    const row = found.get(track.clips[0])?.track
    return row ? samples.tracks.indexOf(row) : samples.tracks.length
  }
  return [...tracks].sort((a, b) => order(a) - order(b)).flatMap(track => {
    if (track.clips.length === 1 && skip.has(track.clips[0])) return []
    const first = found.get(track.clips[0])
    const category = first && track.clips.every(c => found.get(c)?.track.category === first.track.category)
      ? first.track.category : track.category
    return [{ ...track, category, clips: track.clips.map(c => {
      const source = found.get(c)?.clip
      return source ? { ...c, thumbnail: source.thumbnail, audio: source.audio, displayName: source.mediaName ? source.name : undefined } : c
    }) }]
  })
}
