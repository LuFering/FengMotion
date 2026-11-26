import { Icon } from '@/features/assets/components/AssetIcon'
import type { ImportState } from '@/features/assets/hooks/useAssetImport'
import type { FolderRow } from '@/features/assets/services/assetApiService'
import type { ProjectOption } from '@/features/assets/model/assetTree'

/** 成功项超过这个数就折成「等 N 项」，失败项永远逐条列出 */
const SUCCESS_SHOWN = 6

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

export function AssetImportStatus({ state, importing, folders, projects, onRetry, onDismiss }: {
  state: ImportState
  importing: boolean
  folders: FolderRow[]
  projects: ProjectOption[]
  onRetry: () => void
  onDismiss: () => void
}) {
  const failed = state.failed
  const dest = importDestination(state, folders, projects)
  const shown = state.succeeded.slice(0, SUCCESS_SHOWN)
  const rest = state.succeeded.length - shown.length
  const title = importing
    ? `正在导入 ${state.index} / ${state.total}`
    : failed.length
      ? `${state.done} 项已入库，${failed.length} 项失败`
      : `${state.done} 项已入库`
  return (
    <div className="mya-import-status" role="status" data-error={failed.length > 0 || undefined}>
      <Icon name={importing ? 'loader-circle' : failed.length ? 'circle-alert' : 'check'} />
      <div>
        <strong>{title}<span className="mya-import-dest"> · 导入到 {dest}</span></strong>
        {importing && <span className="mya-import-now">{state.name}</span>}
        {!importing && failed.length > 0 && (
          <ul className="mya-import-fails" aria-label="失败明细">
            {failed.map((f, i) => (
              <li key={`${f.name}-${i}`}><b title={f.name}>{f.name}</b><em>{f.error}</em></li>
            ))}
          </ul>
        )}
        {!importing && shown.length > 0 && (
          <span className="mya-import-ok" title={state.succeeded.join('、')}>
            成功：{shown.join('、')}{rest > 0 ? ` 等 ${state.succeeded.length} 项` : ''}
          </span>
        )}
      </div>
      {!importing && failed.length > 0 && <button className="mya-toolbtn" onClick={onRetry}>重试失败项</button>}
      {!importing && <button className="mya-iconbtn" aria-label="关闭导入结果" onClick={onDismiss}><Icon name="x" /></button>}
    </div>
  )
}
