import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import '@/features/chat/styles/components/checkpoint-drawer.css'
import { errorMessage } from '@/shared/lib/errorMessage'
import { studioHttpApi } from '@/api'
import type { CheckpointDiffResponse, CheckpointRecord } from '@/api/checkpoints'

export interface CheckpointDrawerProps {
  projectId: string | null | undefined
  /** 用于在每轮对话/创作结束时触发轻量刷新 */
  refreshSignal: number
  disabled?: boolean
  /** 回退成功后通知宿主：工程文件已回到这一轮修改之前，宿主需刷新画面与工作稿状态 */
  onReverted?: () => void
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/** 回退结果提示：仅在后端真实记录了撤销安全点（safetyCheckpointId / safetyId）时承诺「当前现场已自动保留」。 */
function revertFeedbackMessage(
  response: { safetyCheckpointId?: string | null; safetyId?: string | null } | null | undefined,
): string {
  const safety = response?.safetyCheckpointId?.trim() || response?.safetyId?.trim() || ''
  return safety
    ? '已回退到该轮修改前（当前现场已自动保留为撤销检查点）'
    : '已恢复到该检查点（未能记录本次撤销点）'
}

/**
 * 轮次级源码检查点（Checkpoint / Diff / Revert）轻量抽屉：
 * 展示最近 10 轮真实工程改动（含 bash / 脚本修改），支持展开查看行级 unified diff 与一键回退。
 */
export function CheckpointDrawer(props: CheckpointDrawerProps) {
  if (!props.projectId) return null
  return <ProjectCheckpoints key={props.projectId} {...props} projectId={props.projectId} />
}

function ProjectCheckpoints({ projectId, refreshSignal, disabled = false, onReverted }: CheckpointDrawerProps & { projectId: string }) {
  const [items, setItems] = useState<CheckpointRecord[]>([])
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [diff, setDiff] = useState<CheckpointDiffResponse | null>(null)
  const [diffError, setDiffError] = useState<string | null>(null)
  const activeDiff = useRef<AbortController | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [retry, setRetry] = useState(0)
  const [listError, setListError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void studioHttpApi().checkpoints.list(projectId, { signal: controller.signal }).then((res) => {
      if (controller.signal.aborted) return
      if (res.projectId !== projectId || !Array.isArray(res.items)) throw new Error('未收到当前项目的检查点。')
      activeDiff.current?.abort()
      setSelectedId(null)
      setDiff(null)
      setConfirmId(null)
      setListError(null)
      setItems(res.items)
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setListError(errorMessage(error, '工程改动暂时无法更新。'))
    })
    return () => {
      controller.abort()
      activeDiff.current?.abort()
    }
  }, [projectId, refreshSignal, retry])

  const loadDiff = useCallback(async (cpId: string, retry = false) => {
    activeDiff.current?.abort()
    if (selectedId === cpId && !retry) {
      setSelectedId(null)
      setDiff(null)
      return
    }
    setSelectedId(cpId)
    setDiff(null)
    const controller = new AbortController()
    activeDiff.current = controller
    setDiffError(null)
    setFeedback(null)
    try {
      const data = await studioHttpApi().checkpoints.diff(projectId, cpId, { signal: controller.signal })
      if (data.checkpointId !== cpId || !Array.isArray(data.files)) throw new Error('未收到这一轮的文件改动。')
      if (!controller.signal.aborted) setDiff(data)
    } catch (err) {
      if (!controller.signal.aborted) setDiffError(errorMessage(err, '读取改动对比失败。'))
    }
  }, [projectId, selectedId])

  const doRevert = useCallback(async (cpId: string) => {
    if (!projectId || reverting) return
    setReverting(true)
    setFeedback(null)
    try {
      const res = await studioHttpApi().checkpoints.revert(projectId, cpId)
      activeDiff.current?.abort()
      setConfirmId(null)
      setDiff(null)
      setSelectedId(null)
      setFeedback(revertFeedbackMessage(res))
      setRetry((n) => n + 1)
      onReverted?.()
    } catch (err) {
      setFeedback(errorMessage(err, '回退失败。'))
    } finally {
      setReverting(false)
    }
  }, [projectId, reverting, onReverted])

  if (!projectId || items.length === 0) return null

  const latest = items[0]
  const latestAdded = latest.files.reduce((sum, f) => sum + f.addedLines, 0)
  const latestDeleted = latest.files.reduce((sum, f) => sum + f.deletedLines, 0)

  return (
    <div className="ckp">
      <div className="ckp-line">
        <span className="ckp-sum">本轮改动 {latest.files.length} 个文件</span>
        <span className="ckp-add">+{latestAdded}</span>
        <span className="ckp-del">−{latestDeleted}</span>
        <button type="button" className="ckp-link" aria-expanded={open} onClick={() => { setOpen((v) => !v); setFeedback(null) }}>
          {open ? '收起' : items.length > 1 ? `查看改动与回退（${items.length} 轮）` : '查看改动与回退'}
        </button>
        {listError && <span className="ckp-feedback" role="status">
          {listError} <Button size="xs" variant="ghost" onClick={() => setRetry((n) => n + 1)}>重新读取</Button>
        </span>}
        {feedback && <span className="ckp-feedback" role="status">{feedback}</span>}
      </div>

      {open && (
        <div className="ckp-panel">
          {items.map((cp) => {
            const added = cp.files.reduce((s, f) => s + f.addedLines, 0)
            const deleted = cp.files.reduce((s, f) => s + f.deletedLines, 0)
            const active = selectedId === cp.id
            const confirming = confirmId === cp.id
            return (
              <div key={cp.id} className="ckp-row" data-active={active || undefined}>
                <div className="ckp-row-head">
                  <button type="button" className="ckp-row-main" aria-expanded={active} onClick={() => void loadDiff(cp.id)}>
                    <span className="ckp-time">{formatTime(cp.createdAt)}</span>
                    <span className="ckp-prompt">{cp.prompt || `改动 ${cp.files.length} 个文件`}</span>
                    <span className="ckp-count">{cp.files.length} 文件</span>
                    <span className="ckp-add">+{added}</span>
                    <span className="ckp-del">−{deleted}</span>
                  </button>
                  {confirming ? (
                    <span className="ckp-confirm">
                      <Button size="xs" variant="destructive" disabled={disabled || reverting || Boolean(listError)} onClick={() => void doRevert(cp.id)}>
                        {reverting ? '回退中…' : '确认回退'}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmId(null)}>取消</Button>
                    </span>
                  ) : (
                    <Button size="xs" variant="ghost" disabled={disabled || reverting || Boolean(listError)} onClick={() => setConfirmId(cp.id)}>回退到这一轮之前</Button>
                  )}
                </div>

                {confirming && <div className="ckp-dim">仅回退快照内的源码、配置和素材（含 public/），保留 qa/、design/ 等临时目录。</div>}
                {active && (
                  <div className="ckp-diff">
                    {diffError ? (
                      <div className="ckp-dim" role="alert">
                        {diffError} <Button size="xs" variant="ghost" onClick={() => void loadDiff(cp.id, true)}>重试</Button>
                      </div>
                    ) : !diff ? (
                      <div className="ckp-dim">正在读取文件改动…</div>
                    ) : diff.files.length > 0 ? (
                      diff.files.map((f) => (
                        <div key={f.path} className="ckp-file">
                          <div className="ckp-file-head">
                            <span className="ckp-path">{f.path}</span>
                            <span className="ckp-dim">{f.status}</span>
                            {!f.binary && <span className="ckp-add">+{f.addedLines}</span>}
                            {!f.binary && <span className="ckp-del">−{f.deletedLines}</span>}
                            {f.binary && <span className="ckp-dim">二进制 / 大文件</span>}
                          </div>
                          {f.patch && (
                            <pre className="ckp-patch">
                              {f.patch.split('\n').map((line, i) => (
                                <div key={i} data-line={line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : line.startsWith('@@') ? 'hunk' : undefined}>
                                  {line}
                                </div>
                              ))}
                            </pre>
                          )}
                        </div>
                      ))
                    ) : (
                      <div className="ckp-dim">当前工作区与该检查点无差异</div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
