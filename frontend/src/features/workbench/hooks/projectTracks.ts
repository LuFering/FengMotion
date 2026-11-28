import { useEffect, useState } from 'react'

import { studioHttpApi } from '@/api'
import type { SequenceTrack } from '@/features/workbench/model/sequenceManifest'
import { toSequenceTrack } from '@/features/workbench/model/projectTracks'

export type ProjectTracksStatus = 'loading' | 'ready' | 'empty' | 'error'

/**
 * 项目当前轨道：项目建立时就存在，随编辑变化。
 *
 * <p>它回答的是「这个项目现在有哪些轨」，不是「某一版成片长什么样」。
 * 所以它只作为成片清单与实时预览都不可用时的兜底来源：
 * 那时时间线仍能显示项目的真实结构，而不是一片空白。</p>
 */
export function useProjectTracks(projectId: string): { status: ProjectTracksStatus; tracks: SequenceTrack[] } {
  const [state, setState] = useState<{ key: string; status: ProjectTracksStatus; tracks: SequenceTrack[] }>({
    key: '',
    status: 'loading',
    tracks: [],
  })

  useEffect(() => {
    let active = true
    setState({ key: projectId, status: 'loading', tracks: [] })
    studioHttpApi()
      .projects.tracks(projectId)
      .then((result) => {
        if (!active) return
        const tracks = result.tracks.map(toSequenceTrack)
        setState({ key: projectId, status: tracks.length ? 'ready' : 'empty', tracks })
      })
      .catch(() => {
        /* 读不到就是读不到：不回退成假轨道，也不把错误说成「没有轨道」。
           界面按 error 状态如实提示，交给上层决定怎么说。 */
        if (active) setState({ key: projectId, status: 'error', tracks: [] })
      })
    return () => { active = false }
  }, [projectId])

  /* 切换项目的那一帧，旧项目的轨道不能当作新项目的用。 */
  return state.key === projectId
    ? { status: state.status, tracks: state.tracks }
    : { status: 'loading', tracks: [] }
}
