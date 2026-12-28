import { useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import { onProjectRendered } from '@/features/project/services/projectRenderEvents'
import type { ShippableVersion } from '@/features/chat/model/creationTurn'

/**
 * 对话页判定历史修改轮「随后已出片 vN」用的场景版本，与工作台左栏同一来源（项目的场景版本列表）。
 * 带上成片文件（契约里 artifactPath 可为 null）：没有成片的版本不算出片，也不会被越过（见 shippedInVersion）。
 *
 * <p>只在线程里有修改轮时才读（enabled）；项目出片事件或 refreshKey 变化（又一轮结束）时重读。
 * 没读到或读失败为 null：界面据此不下「还没出片」的结论，只说改了工作稿。</p>
 */
export function useShippableVersions(projectId: string | null | undefined, enabled: boolean, refreshKey: string | number): ShippableVersion[] | null {
  const [loaded, setLoaded] = useState<{ projectId: string; versions: ShippableVersion[] } | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!projectId) return
    return onProjectRendered((event) => { if (event.projectId === projectId) setTick((n) => n + 1) })
  }, [projectId])
  useEffect(() => {
    if (!projectId || !enabled) return
    let alive = true
    studioHttpApi().task.sceneVersions(projectId).then(
      (list) => {
        if (alive) setLoaded({ projectId, versions: list.map((v) => ({ revision: v.version, createdAt: v.createdAt, restored: v.source === 'restore', artifactPath: v.artifactPath })) })
      },
      /* 刷新失败保留上一次读到的同项目列表；从没读到过就仍是 null（不下结论） */
      () => { if (alive) setLoaded((prev) => (prev && prev.projectId === projectId ? prev : null)) },
    )
    return () => { alive = false }
  }, [projectId, enabled, refreshKey, tick])
  return loaded && loaded.projectId === projectId ? loaded.versions : null
}
