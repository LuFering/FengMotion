import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'
import '@/features/chat/styles/components/checkpoint-drawer.css'
import { studioHttpApi } from '@/api'
import type { CheckpointDiffResponse, CheckpointRecord } from '@/api/checkpoints'

export interface CheckpointDrawerProps {
  projectId: string | null | undefined
  /** 用于在每轮对话/创作结束时触发轻量刷新 */
  refreshSignal: number
  disabled?: boolean
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

/**
 * 轮次级源码检查点（Checkpoint / Diff / Revert）轻量抽屉：
 * 展示最近 10 轮真实工程改动（含 bash / 脚本修改），支持展开查看行级 unified diff 与一键回退。
 */
export function CheckpointDrawer({ projectId, refreshSignal, disabled = false }: CheckpointDrawerProps) {
  const [items, setItems] = useState<CheckpointRecord[]>([])
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [diff, setDiff] = useState<CheckpointDiffResponse | null>(null)
  const [diffLoading, setDiffLoading] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const reload = useCallback(async (signal?: AbortSignal) => {
    if (!projectId) {
      setItems([])
      return
    }
    try {
      const res = await studioHttpApi().checkpoints.list(projectId, { signal })
      if (!signal?.aborted) setItems(res.items ?? [])
    } catch {
      // 后端旧版本无此端点或离线时静默隐藏，不打扰对话
    }
  }, [projectId])

  useEffect(() => {
    const controller = new AbortController()
    setSelectedId(null)
    setDiff(null)
    setConfirmId(null)
    void reload(controller.signal)
    return () => controller.abort()
  }, [reload, refreshSignal])

  const loadDiff = useCallback(async (cpId: string) => {
    if (!projectId) return
    if (selectedId === cpId) {
      setSelectedId(null)
      setDiff(null)
      return
    }
    setSelectedId(cpId)
    setDiff(null)
    setDiffLoading(true)
    setFeedback(null)
    try {
      const data = await studioHttpApi().checkpoints.diff(projectId, cpId)
      setDiff(data)
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '读取改动对比失败')
    } finally {
      setDiffLoading(false)
    }
  }, [projectId, selectedId])

  const doRevert = useCallback(async (cpId: string) => {
    if (!projectId || reverting) return
    setReverting(true)
    setFeedback(null)
    try {
      await studioHttpApi().checkpoints.revert(projectId, cpId)
      setConfirmId(null)
      setDiff(null)
      setSelectedId(null)
      setFeedback('已回退到该轮修改前（当前现场已自动保留为撤销检查点）')
      await reload()
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : '回退失败')
    } finally {
      setReverting(false)
    }
  }, [projectId, reverting, reload])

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
                      <Button size="xs" variant="destructive" disabled={disabled || reverting} onClick={() => void doRevert(cp.id)}>
                        {reverting ? '回退中…' : '确认回退'}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmId(null)}>取消</Button>
                    </span>
                  ) : (
                    <Button size="xs" variant="ghost" disabled={disabled || reverting} onClick={() => setConfirmId(cp.id)}>回退到这一轮之前</Button>
                  )}
                </div>

                {active && (
                  <div className="ckp-diff">
                    {diffLoading ? (
                      <div className="ckp-dim">正在读取文件改动…</div>
                    ) : diff && diff.files.length > 0 ? (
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
