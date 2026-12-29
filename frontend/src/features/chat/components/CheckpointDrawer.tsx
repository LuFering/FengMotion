import { useCallback, useEffect, useRef, useState } from 'react'
import { useProjectFilePreview } from './FilePreviewContext'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import '@/features/chat/styles/components/checkpoint-drawer.css'
import { errorMessage } from '@/shared/lib/errorMessage'
import { studioHttpApi } from '@/api'
import type { CheckpointDiffResponse, CheckpointRecord } from '@/api/checkpoints'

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

export function CheckpointDrawer({ projectId, items, listError, latestInProject, matched, refresh, onReverted }: {
  projectId: string; items: CheckpointRecord[]; listError?: string; latestInProject: boolean; matched: boolean
  refresh: () => void; onReverted?: () => void
}) {
  const openProjectFile = useProjectFilePreview()
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [diff, setDiff] = useState<CheckpointDiffResponse | null>(null)
  const [diffError, setDiffError] = useState<string | null>(null)
  const activeDiff = useRef<AbortController | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [reverting, setReverting] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  useEffect(() => () => activeDiff.current?.abort(), [])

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
      refresh()
      onReverted?.()
    } catch (err) {
      setFeedback(errorMessage(err, '回退失败。'))
    } finally {
      setReverting(false)
    }
  }, [projectId, reverting, onReverted, refresh])

  if (!projectId || items.length === 0) return null

  const latest = items[0]
  const latestAdded = latest.files.reduce((sum, f) => sum + f.addedLines, 0)
  const latestDeleted = latest.files.reduce((sum, f) => sum + f.deletedLines, 0)

  const action = open ? '收起' : items.length > 1 ? `查看改动与回退（${items.length} 轮）` : '查看改动与回退'
  return (
    <div className="ckp" data-latest={latestInProject || undefined}>
      <div className="ckp-line">
        <HintTooltip label={action} side="top">
          <Button type="button" variant="ghost" size="xs" className="ckp-link" aria-expanded={open}
            aria-label={action} onClick={() => { setOpen(v => !v); setFeedback(null) }}>
            <span className="ckp-sum">{matched ? <span>本轮改动 </span> : '项目最近改动 '}{latest.files.length} 个文件</span>
            <span className="ckp-add">+{latestAdded}</span>
            <span className="ckp-del">−{latestDeleted}</span>
            <span className="ckp-label">{action}</span>
            <UiIcon icon={open ? SemIcons.chevronUp : SemIcons.chevronDown} size="xs" />
          </Button>
        </HintTooltip>
        {listError && <span className="ckp-feedback" role="status">
          {listError} <Button size="xs" variant="ghost" onClick={refresh}>重新读取</Button>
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
                  <Button type="button" variant="ghost" size="xs" className="ckp-row-main" aria-expanded={active} onClick={() => void loadDiff(cp.id)}>
                    <span className="ckp-time">{formatTime(cp.createdAt)}</span>
                    <span className="ckp-prompt">{cp.prompt || `改动 ${cp.files.length} 个文件`}</span>
                    <span className="ckp-count">{cp.files.length} 文件</span>
                    <span className="ckp-add">+{added}</span>
                    <span className="ckp-del">−{deleted}</span>
                  </Button>
                  {confirming ? (
                    <span className="ckp-confirm">
                      <Button size="xs" variant="destructive" disabled={reverting || Boolean(listError)} onClick={() => void doRevert(cp.id)}>
                        {reverting ? '回退中…' : '确认回退'}
                      </Button>
                      <Button size="xs" variant="ghost" onClick={() => setConfirmId(null)}>取消</Button>
                    </span>
                  ) : (
                    <Button size="xs" variant="ghost" disabled={reverting || Boolean(listError)} onClick={() => setConfirmId(cp.id)}>回退到这一轮之前</Button>
                  )}
                </div>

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
                            {openProjectFile ? <HintTooltip label="预览完整文件" side="top">
                              <Button variant="ghost" size="xs" className="ckp-path" onClick={() => openProjectFile(f.path)}>{f.path}</Button>
                            </HintTooltip> : <span className="ckp-path">{f.path}</span>}
                            <span className="ckp-dim">{{ added: '新增', modified: '修改', deleted: '删除' }[f.status]}</span>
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
