import type { ImportState } from '@/features/assets/hooks/useAssetImport'
import type { FolderRow } from '@/features/assets/services/assetApiService'
import type { ProjectOption } from '@/features/assets/model/assetTree'

/**
 * 这批素材导入到哪里：按开始导入时的快照写，不随当前分类变化。
 * 项目分类下导入 → 归属该项目；文件夹下导入 → 全局素材库的该文件夹；其他 → 全局素材库、未归属项目。
 */
export function importDestination(state: Pick<ImportState, 'folderId' | 'projectId'>, folders: FolderRow[], projects: ProjectOption[]): string {
  if (state.projectId) {
    const name = projects.find((p) => p.id === state.projectId)?.name
    return name ? `项目「${name}」` : '项目（已不在列表中）'
  }
  if (state.folderId) {
    const name = folders.find((f) => f.id === state.folderId)?.name
    return `全局素材库 · 文件夹「${name ?? '已删除的文件夹'}」`
  }
  return '全局素材库 · 未归属项目'
}
