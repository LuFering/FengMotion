import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import type { RestoreFailure } from '@/features/workbench/hooks/useSceneVersions'

/**
 * 「回到上一版」的二次确认。恢复与版本面板同一个 restore（scene/versions/{v}/restore）：
 * 以上一版的工程内容新建一版，当前版本仍留在版本记录里。失败原因原样显示，弹窗不关。
 */
export function StepBackDialog({ pending, restoring, failure, onCancel, onConfirm }: {
  pending: { target: number; current: number } | null
  restoring: number | null
  failure: RestoreFailure | null
  onCancel: () => void
  onConfirm: () => void
}) {
  const busy = restoring !== null
  return (
    <Dialog open={pending !== null} onOpenChange={(next) => { if (!next && !busy) onCancel() }}>
      <DialogContent showCloseButton={!busy} className="wb-stepback">
        {pending && (
          <>
            <DialogHeader>
              <DialogTitle>回到上一版（v{pending.target}）？</DialogTitle>
              <DialogDescription>
                将以 v{pending.target} 的工程内容新建一版继续编辑，v{pending.current} 仍保留在版本记录里。
              </DialogDescription>
            </DialogHeader>
            {failure && <NoticeBanner tone="error" title="没能恢复" body={failure.message} />}
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={onCancel}>取消</Button>
              <Button disabled={busy} onClick={onConfirm}>{busy ? '恢复中…' : `回到 v${pending.target}`}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
