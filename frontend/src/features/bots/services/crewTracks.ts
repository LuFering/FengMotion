import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { groupTracks, type TrackGroup } from '@/features/workbench/model/timelineGroups'
import { parseSequenceManifest, type TrackCategory } from '@/features/workbench/model/sequenceManifest'

export type CrewTrack = { id: string; name: string; category: TrackCategory; locked?: boolean }
const recent = new Map<string, { sourceHash?: string; tracks: CrewTrack[] }>()
export function rememberTracks(project: string, groups: TrackGroup[], sourceHash?: string) {
  const tracks = groups.flatMap(g => g.tracks.map(t => ({ id: t.id, name: t.name, category: g.category, locked: t.locked })))
  recent.set(project, { sourceHash, tracks })
  return tracks
}

/** 优先沿用已核验的实时轨道。直接进入成员页时，读取指纹仍匹配的成片清单。 */
export function useCrewTracks(project?: string | null) {
  const [loaded, setLoaded] = useState<{ project: string; tracks: CrewTrack[] }>()
  useEffect(() => {
    if (!project) return
    let current = true
    const api = studioHttpApi()
    async function read(id: string) {
      const state = await api.http.get<{ projectId: string; sourceHash?: string; artifactPath?: string }>('/projects/' + encodeURIComponent(id) + '/source/state')
      const known = recent.get(id)
      if (!current || state.projectId !== id || !state.sourceHash) return []
      if (known?.sourceHash === state.sourceHash) return known.tracks
      if (!state.artifactPath) return []
      const manifest = parseSequenceManifest(await api.artifacts.timeline(id, state.artifactPath))
      if (!current || manifest?.sourceHash !== state.sourceHash) return []
      return rememberTracks(id, groupTracks(manifest.tracks), state.sourceHash)
    }
    void read(project).then(tracks => { if (current) setLoaded({ project, tracks }) })
      .catch(() => { if (current) setLoaded({ project, tracks: [] }) })
    return () => { current = false }
  }, [project])
  return loaded && loaded.project === project ? loaded.tracks : []
}
