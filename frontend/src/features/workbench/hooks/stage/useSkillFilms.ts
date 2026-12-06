import { useCallback, useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { notifyProjectRendered } from '@/features/project/services/projectRenderEvents'

/** 原生技能自己渲染、配好音的成片候选（如 music-mv 的 mv-r1.mp4）。 */
export interface SkillFilmCandidate { path: string; sizeBytes: number; modifiedAt: string }

/**
 * 技能自出成片：列出项目里技能交付的视频，并由用户把其中一个直接登记为版本（不经平台重渲）。
 * 对齐 T3 Code「agent 做出来的文件就是成果」；平台只负责把它记进版本历史。
 */
export function useSkillFilms(projectId: string, refreshSignal: unknown) {
  const [candidates, setCandidates] = useState<SkillFilmCandidate[]>([])
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    if (!projectId) return
    try {
      setCandidates(await studioHttpApi().http.get<SkillFilmCandidate[]>(`/projects/${encodeURIComponent(projectId)}/skill-films`))
    } catch {
      setCandidates([])
    }
  }, [projectId])

  useEffect(() => { void refresh() }, [refresh, refreshSignal])

  const register = useCallback(async (path: string, baseVersion: number): Promise<{ version: number }> => {
    setBusy(true)
    try {
      const result = await studioHttpApi().http.post<{ version: number }>(
        `/projects/${encodeURIComponent(projectId)}/skill-films`, { path, baseVersion })
      notifyProjectRendered(projectId, result.version)
      return result
    } finally {
      setBusy(false)
    }
  }, [projectId])

  return { candidates, busy, refresh, register }
}
