import { useCallback, useEffect, useRef, useState } from 'react'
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

  const readRef = useRef<AbortController | null>(null)
  const refresh = useCallback(() => {
    if (!projectId) return Promise.resolve()
    readRef.current?.abort()
    const controller = new AbortController()
    readRef.current = controller
    return studioHttpApi().http.get<SkillFilmCandidate[]>(
        `/projects/${encodeURIComponent(projectId)}/skill-films`, { signal: controller.signal })
      .then(items => {
        if (!controller.signal.aborted && Array.isArray(items)) setCandidates(items)
      })
      // 保留上次读到的候选，瞬时断连不能使正在选择的成片消失。
      .catch(() => undefined)
  }, [projectId])

  useEffect(() => {
    void refresh()
    return () => readRef.current?.abort()
  }, [refresh, refreshSignal])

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
