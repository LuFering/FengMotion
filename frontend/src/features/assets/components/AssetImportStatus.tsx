import { importDestination } from '../model/assetDestination'
import { Icon } from '@/features/assets/components/AssetIcon'
import type { ImportState } from '@/features/assets/hooks/useAssetImport'
import type { FolderRow } from '@/features/assets/services/assetApiService'
import type { ProjectOption } from '@/features/assets/model/assetTree'

/** 成功项超过这个数就折成「等 N 项」，失败项永远逐条列出 */
const SUCCESS_SHOWN = 6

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
