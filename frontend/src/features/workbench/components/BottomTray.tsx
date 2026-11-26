import { UiIcon } from '@/shared/icons/UiIcon'
import { Square } from '@untitledui/icons'
import { type ReactNode } from 'react'
import { useHarnesses, availabilityOf } from '@/features/harness/hooks/useHarnesses'
import { type TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import { TASK_STATUS_LABEL } from '@/shared/lib/status'

/* ── 底部任务面板：只放「执行过程」 ─────────────────────────────
   原先还有「变更审阅」「预览记录」两页，与控制台的「审阅」「版本」页签重复，
   且「变更审阅」里「演示执行器不写文件、不产成片」已是过时文案，一并删除。
   入口仍是顶栏渲染任务菜单 / 监看区执行状态处的「打开」。 */
export function BottomTray({ workflowLog, records, activeId, onCancel }:
  { workflowLog: ReactNode; records: TaskRecord[]; activeId: string | null; onCancel: (id: string) => void }) {
  /* 底部托盘的 Agent 状态同样读真实探测，不再写死「离线」。 */
  const trayProbe = useHarnesses()
  const trayAgent = availabilityOf(trayProbe, 'deepseek').state
  const trayReady = trayAgent === 'available'
  return (
    <div className="fw-tray">
      <div className="fw-tray-hd">
        <span className="fw-tray-title">执行过程</span>
        <span className="spacer" />
        <span className="num tray-note" title={trayReady ? 'Agent 已接入' : 'Agent 未接入'}>
          {trayReady ? '已接入' : trayAgent === 'checking' ? '检测中…' : '未接入'}
        </span>
      </div>
      <div className="fw-scroll">
        <div className="fw-tray-body">
          {workflowLog}
          {records.length === 0
            ? <div className="fw-tray-empty">还没有修改请求。</div>
            : <div className="flex flex-col gap-0.5">
                {records.map((r) => (
                  <div key={r.task.id} className="fw-tray-row" data-status={r.task.status}>
                    <span className="num">{r.task.createdAt}</span>
                    <span className="tray-msg">{r.events.at(-1)?.message ?? r.task.title}</span>
                    <span className="fw-count">{TASK_STATUS_LABEL[r.task.status] ?? r.task.status}</span>
                    {activeId === r.task.id && ['queued', 'running', 'building'].includes(r.task.status) && (
                      <button className="iconbtn" type="button" title="停止" aria-label="停止这个任务" onClick={() => onCancel(r.task.id)}>
                        <UiIcon icon={Square} className="size-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>}
        </div>
      </div>
    </div>
  )
}
