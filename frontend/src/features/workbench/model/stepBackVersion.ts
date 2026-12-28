import type { ProjectSceneVersion } from '@/api/taskClient'

/**
 * 「回到上一版」的目标：当前场景版本之下最近的一个版本。
 *
 * <p>能否恢复与版本面板（SceneVersionPanel）同一条判定：工程渲染快照必须带
 * `sourceSnapshot` 才能还原工程，否则只能看、不能恢复。恢复本身走同一个
 * `restore(target, expected)`（后端 scene/versions/{v}/restore），会以目标版本的
 * 内容新建一版，不删除任何历史。</p>
 *
 * <p>不可用时返回原因（写给用户看的一句话），界面据此禁用并说明，不留假按钮。</p>
 */
export type StepBackTarget =
  | { ok: true; target: number; current: number }
  | { ok: false; reason: string }

export function versionRestorable(item: Pick<ProjectSceneVersion, 'film'>): boolean {
  const film = item.film as { kind?: string; sourceSnapshot?: string } | null
  const sourceProject = !!film && film.kind === 'project-render'
  return !sourceProject || !!film.sourceSnapshot
}

export function stepBackTarget(
  items: ReadonlyArray<Pick<ProjectSceneVersion, 'version' | 'film'>>,
  currentVersion: number | null | undefined,
  state: { loading?: boolean; loadError?: string | null; restoring?: number | null; busy?: boolean } = {},
): StepBackTarget {
  if (state.restoring != null) return { ok: false, reason: '正在恢复版本…' }
  if (state.busy) return { ok: false, reason: '任务进行中，结束后再回退' }
  if (state.loadError) return { ok: false, reason: '版本记录读取失败' }
  if (state.loading && items.length === 0) return { ok: false, reason: '正在读取版本记录…' }
  const current = currentVersion || Math.max(0, ...items.map((it) => it.version))
  if (!current) return { ok: false, reason: '还没有版本' }
  const older = items.filter((it) => it.version < current).sort((a, b) => b.version - a.version)
  const prev = older[0]
  if (!prev) return { ok: false, reason: '只有一版，没有上一版' }
  if (!versionRestorable(prev)) return { ok: false, reason: `v${prev.version} 缺少工程快照，不能恢复` }
  return { ok: true, target: prev.version, current }
}
