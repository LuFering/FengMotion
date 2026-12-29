import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useEffect, useState } from 'react'
import { readSourceRecovery, recoverSource, type SourceRecoveryStatus } from '@/api/sourceRender'
import { errorMessage } from '@/shared/lib/errorMessage'
import { Button } from '@/shared/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import '@/features/workbench/components/console/console.css'

/** 未收尾工作稿写入的恢复确认窗。恢复只应用所选日志记录，不会改动其他项目文件。 */
export function SourceRecoveryDialog({ projectId, open, onClose, onRecovered }: {
  projectId: string
  open: boolean
  onClose: () => void
  onRecovered: () => void
}) {
  const [reloadTick, setReloadTick] = useState(0)
  const loadKey = `${projectId}:${open ? 'open' : 'closed'}:${reloadTick}`
  const [loadState, setLoadState] = useState<{ key: string; status: SourceRecoveryStatus | null; error: string } | null>(null)
  const [selectedState, setSelectedState] = useState<{ key: string; id: string | null } | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [submitErrorState, setSubmitErrorState] = useState<{ key: string; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    let active = true
    void readSourceRecovery(projectId).then((next) => {
      if (!active) return
      setLoadState({ key: loadKey, status: next, error: '' })
      setSelectedState({
        key: loadKey,
        id: next.recoveries.find((item) => ['applied', 'prepared'].includes(item.state))?.id ?? null,
      })
    }).catch((cause: unknown) => {
      if (active) setLoadState({ key: loadKey, status: null, error: errorMessage(cause, '读取工作稿恢复记录失败，请检查本机服务后重试。') })
    })
    return () => { active = false }
  }, [open, projectId, loadKey])

  const settled = loadState?.key === loadKey
  const loading = open && !settled
  const status = settled ? loadState.status : null
  const selectedId = selectedState?.key === loadKey ? selectedState.id : null
  const recoveryRef = useSlidingIndicator({ activeKey: selectedId })
  const setSelectedId = (id: string | null) => setSelectedState({ key: loadKey, id })
  const submitError = submitErrorState?.key === loadKey ? submitErrorState.text : ''
  const error = submitError || (settled ? loadState.error : '')

  const refreshStatus = () => {
    if (recovering) return
    setSubmitErrorState(null)
    setReloadTick((n) => n + 1)
  }

  const recover = async () => {
    if (!status || recovering) return
    setRecovering(true)
    setSubmitErrorState(null)
    try {
      await recoverSource(projectId, {
        sourceHash: status.sourceHash,
        lockToken: status.lock?.token ?? null,
        recoveryId: selectedId,
      })
      onRecovered()
      onClose()
    } catch (cause) {
      const msg = errorMessage(cause, '工作稿恢复失败，请重新读取状态后重试。')
      const nextTick = reloadTick + 1
      const nextKey = `${projectId}:${open ? 'open' : 'closed'}:${nextTick}`
      setSubmitErrorState({ key: nextKey, text: msg })
      setReloadTick(nextTick)
    } finally {
      setRecovering(false)
    }
  }

  const candidates = status?.recoveries.filter((item) => ['applied', 'prepared'].includes(item.state)) ?? []
  const selected = selectedId ? candidates.find((item) => item.id === selectedId) : null
  /* 对齐后端 SourceRecoveryService：只要写入锁或任意待恢复记录的属主进程仍存活，都必须阻断恢复。 */
  const blockedByLiveWriter = Boolean(status?.lock?.alive || candidates.some((item) => item.ownerAlive))
  const canRecover = Boolean(status && !loading && !recovering && !blockedByLiveWriter && (selectedId ? selected : candidates.length === 0))

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !recovering) onClose() }}>
      <DialogContent className="wb-stepback wb-source-recovery">
        <DialogHeader className="wb-stepback-head">
          <DialogTitle className="wb-stepback-title">源码异常恢复</DialogTitle>
          <DialogDescription className="wb-stepback-desc">核对工作稿写入记录后恢复到一致状态，再继续预览或出片。</DialogDescription>
        </DialogHeader>
        {loading ? <p className="wb-stepback-desc" role="status">正在读取恢复记录…</p> : null}
        {status ? (
          <div className="wb-source-recovery-summary">
            <div className="wb-source-recovery-row"><span>当前工作稿</span><code>{status.sourceHash}</code></div>
            <div className="wb-source-recovery-row"><span>写入锁</span><span>{status.lock ? (status.lock.alive ? '仍在占用' : '进程已退出，等待恢复') : '当前无锁'}</span></div>
            {candidates.length ? (
              <div ref={recoveryRef} className="wb-source-recovery-list fm-slide" aria-label="可恢复的备份">
                <span className="fm-slide-thumb" aria-hidden="true" />
                {candidates.map((item) => (
                  <Button key={item.id} type="button" variant="ghost" size="sm"
                    className="wb-source-recovery-item" aria-pressed={selectedId === item.id} onClick={() => setSelectedId(item.id)}>
                    <span className="wb-source-recovery-item-copy"><strong>{item.state === 'applied' ? '写入中断记录' : '待完成记录'}</strong><code>{item.id}</code><small>变更前 {item.beforeHash} · 变更后 {item.afterHash}</small></span>
                    <span className="wb-source-recovery-item-state">{item.ownerAlive ? '进程仍在线' : '进程已退出'}</span>
                  </Button>
                ))}
              </div>
            ) : <p className="wb-stepback-desc">没有可回滚的备份记录。确认后会核对并释放已退出进程留下的写入锁。</p>}
            {blockedByLiveWriter ? <p className="wb-stepback-desc" role="status">工作稿仍被运行中的进程占用。请等当前操作结束后重新读取恢复记录。</p> : null}
            {status.recoveries.filter((item) => !['applied', 'prepared'].includes(item.state)).map((item) => (
              <div key={item.id} className="wb-source-recovery-row"><span>其他记录 · {item.state}</span><code>{item.id}</code></div>
            ))}
          </div>
        ) : null}
        {error ? <div className="wb-stepback-callout" data-tone="error" role="alert"><UiIcon icon={SemIcons.error} size="sm" className="wb-stepback-callout-icon" /><div className="wb-stepback-callout-copy"><strong>无法恢复工作稿</strong><p>{error}</p></div></div> : null}
        <DialogFooter className="wb-stepback-footer">
          <Button variant="ghost" disabled={loading || recovering} onClick={refreshStatus}>重新读取</Button>
          <Button variant="outline" disabled={recovering} onClick={onClose}>取消</Button>
          <Button disabled={!canRecover} onClick={() => void recover()}>
            {recovering && <UiIcon icon={STATUS_ICONS.running} size="xs" />}{recovering ? '恢复中…' : '确认恢复工作稿'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
