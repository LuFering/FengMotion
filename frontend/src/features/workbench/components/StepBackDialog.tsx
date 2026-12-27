import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import type { RestoreFailure } from '@/features/workbench/hooks/useSceneVersions'
import '@/features/workbench/components/console/console.css'

/**
 * 版本恢复的二次确认（覆盖顶栏「回到上一版」、版本列表「恢复工程到此版本」与历史版本条「恢复至此版」）。
 * 恢复与版本面板同一个 restore（scene/versions/{v}/restore）：
 * 以目标版本的工程内容新建一版，当前版本仍留在版本记录里；若工作稿有未出片改动，先明确提示覆盖风险。
 */
export function StepBackDialog({ pending, restoring, failure, dirtyDraft = false, onCancel, onConfirm }: {
  pending: { target: number; current: number } | null
  restoring: number | null
  failure: RestoreFailure | null
  /** 工作稿是否存在尚未出片的改动 */
  dirtyDraft?: boolean | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const busy = restoring !== null
  return (
    <Dialog open={pending !== null} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent showCloseButton={!busy} className="wb-stepback">
        {pending && (
          <>
            <DialogHeader className="wb-stepback-head">
              <DialogTitle className="wb-stepback-title">恢复到 v{pending.target}？</DialogTitle>
              <DialogDescription className="wb-stepback-desc">
                将以 v{pending.target} 的工程内容新建一版继续编辑
                {pending.current > 0 ? `，v${pending.current} 仍保留在版本记录里。` : '。'}
                仅恢复纳入快照的源码、配置和素材（含 public/），不会改动 qa/、design/ 等临时目录。
              </DialogDescription>
            </DialogHeader>
            {dirtyDraft !== false && (
              <div className="wb-stepback-callout" data-tone="warn" role="status">
                <UiIcon icon={SemIcons.warning} size="sm" className="wb-stepback-callout-icon" />
                <div className="wb-stepback-callout-copy">
                  <strong>{dirtyDraft === null ? '无法确认工作稿是否已出片' : '当前工作稿有未出片的改动'}</strong>
                  <p>恢复后，当前尚未出片的修改会被 v{pending.target} 覆盖；如需保留请先出片。</p>
                </div>
              </div>
            )}
            {failure && (
              <div className="wb-stepback-callout" data-tone="error" role="alert">
                <UiIcon icon={SemIcons.error} size="sm" className="wb-stepback-callout-icon" />
                <div className="wb-stepback-callout-copy">
                  <strong>没能恢复</strong>
                  <p>{failure.message}</p>
                </div>
              </div>
            )}
            <DialogFooter className="wb-stepback-footer">
              <Button variant="outline" disabled={busy} onClick={onCancel}>取消</Button>
              <Button disabled={busy} onClick={onConfirm}>
                {busy && <UiIcon icon={STATUS_ICONS.running} size="xs" />}
                {busy ? '恢复中…' : `确认恢复到 v${pending.target}`}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
