import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { useHarnesses, AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { useHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { resolveEngineSelection } from '@/features/harness/model/selection'
import { type TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import { TASK_STATUS_LABEL } from '@/shared/lib/status'
import { Button } from '@/shared/ui/button'

/* ── 底部任务面板：只放「执行过程」 ─────────────────────────────
   原先还有「变更审阅」「预览记录」两页，与控制台的「审阅」「版本」页签重复，
   且「变更审阅」里「演示执行器不写文件、不产成片」已是过时文案，一并删除。
   入口仍是顶栏渲染任务菜单 / 监看区执行状态处的「打开」。 */
export function BottomTray({ records, activeId, onCancel }:
  { records: TaskRecord[]; activeId: string | null; onCancel: (id: string) => void }) {
  /* 底部托盘按当前选中引擎的真实探测显示状态，不再硬编码 deepseek。 */
  const trayProbe = useHarnesses()
  const selection = useHarnessSelection()
  const resolved = resolveEngineSelection(trayProbe, selection)
  const trayAgent = resolved.availability.state
  const trayReady = trayAgent === 'available'
  const statusLabel = resolved.modelInvalid ? '模型已失效' : AVAILABILITY_LABEL[trayAgent]
  const statusTitle = resolved.modelInvalid
    ? (resolved.modelInvalidReason ?? `${resolved.brand.short} 已选模型已失效`)
    : (resolved.availability.note ?? (trayReady ? `${resolved.brand.short} 已接入` : `${resolved.brand.short} ${AVAILABILITY_LABEL[trayAgent]}`))
  return (
    <div className="fw-tray">
      <div className="fw-tray-hd">
        <span className="fw-tray-title">执行过程</span>
        <span className="spacer" />
        <span className="num tray-note" title={statusTitle}>
          {resolved.brand.short} · {statusLabel}
        </span>
      </div>
      <div className="fw-scroll">
        <div className="fw-tray-body">
          {records.length === 0
            ? <div className="fw-tray-empty">还没有修改请求。</div>
            : <div className="flex flex-col gap-0.5">
                {records.map((r) => (
                  <div key={r.task.id} className="fw-tray-row" data-status={r.task.status}>
                    <span className="num">{r.task.createdAt}</span>
                    <span className="tray-msg">{r.events.at(-1)?.message ?? r.task.title}</span>
                    <span className="fw-count">{TASK_STATUS_LABEL[r.task.status] ?? r.task.status}</span>
                    {activeId === r.task.id && ['queued', 'running', 'building'].includes(r.task.status) && (
                      <Button className="iconbtn" variant="ghost" size="icon-xs" type="button" title="停止" aria-label="停止这个任务" onClick={() => onCancel(r.task.id)}>
                        <UiIcon icon={SemIcons.stop} size="xs" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>}
        </div>
      </div>
    </div>
  )
}
