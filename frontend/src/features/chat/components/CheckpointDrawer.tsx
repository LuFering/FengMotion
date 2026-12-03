import { useCallback, useEffect, useState } from 'react'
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
    <div style={{ marginBottom: 6, fontSize: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => { setOpen((v) => !v); setFeedback(null) }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '3px 9px',
            borderRadius: 999,
            border: '1px solid var(--border, rgba(255,255,255,0.12))',
            background: open ? 'rgba(255,255,255,0.08)' : 'transparent',
            color: 'var(--text-secondary, #b8b8c2)',
            cursor: 'pointer',
            fontSize: 12,
          }}
        >
          <span>改动检查点（{items.length}）</span>
          <span style={{ color: '#4ade80' }}>+{latestAdded}</span>
          <span style={{ color: '#f87171' }}>-{latestDeleted}</span>
          <span>{open ? '收起' : '查看 Diff / 回退'}</span>
        </button>
        {feedback && <span style={{ color: 'var(--text-secondary, #a1a1aa)' }}>{feedback}</span>}
      </div>

      {open && (
        <div
          style={{
            marginTop: 6,
            padding: 10,
            borderRadius: 10,
            border: '1px solid var(--border, rgba(255,255,255,0.12))',
            background: 'var(--surface, rgba(24,24,28,0.92))',
            maxHeight: 320,
            overflowY: 'auto',
          }}
        >
          {items.map((cp) => {
            const added = cp.files.reduce((s, f) => s + f.addedLines, 0)
            const deleted = cp.files.reduce((s, f) => s + f.deletedLines, 0)
            const active = selectedId === cp.id
            const confirming = confirmId === cp.id
            return (
              <div
                key={cp.id}
                style={{
                  padding: '6px 8px',
                  borderRadius: 8,
                  marginBottom: 4,
                  background: active ? 'rgba(255,255,255,0.06)' : 'transparent',
                  border: '1px solid rgba(255,255,255,0.06)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => void loadDiff(cp.id)}
                    style={{
                      flex: 1,
                      textAlign: 'left',
                      background: 'none',
                      border: 'none',
                      color: 'inherit',
                      cursor: 'pointer',
                      padding: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      minWidth: 0,
                    }}
                  >
                    <span style={{ opacity: 0.6, flexShrink: 0 }}>{formatTime(cp.createdAt)}</span>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cp.prompt || `改动 ${cp.files.length} 个文件`}
                    </span>
                    <span style={{ opacity: 0.7, flexShrink: 0 }}>{cp.files.length} 文件</span>
                    <span style={{ color: '#4ade80', flexShrink: 0 }}>+{added}</span>
                    <span style={{ color: '#f87171', flexShrink: 0 }}>-{deleted}</span>
                  </button>
                  {confirming ? (
                    <span style={{ display: 'inline-flex', gap: 4, flexShrink: 0 }}>
                      <button
                        type="button"
                        disabled={disabled || reverting}
                        onClick={() => void doRevert(cp.id)}
                        style={{ padding: '2px 8px', borderRadius: 6, border: 'none', background: '#ef4444', color: '#fff', cursor: 'pointer', fontSize: 11 }}
                      >
                        {reverting ? '回退中…' : '确认回退'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmId(null)}
                        style={{ padding: '2px 6px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.16)', background: 'none', color: 'inherit', cursor: 'pointer', fontSize: 11 }}
                      >
                        取消
                      </button>
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={disabled || reverting}
                      onClick={() => setConfirmId(cp.id)}
                      style={{
                        padding: '2px 8px',
                        borderRadius: 6,
                        border: '1px solid rgba(255,255,255,0.16)',
                        background: 'none',
                        color: 'inherit',
                        cursor: disabled ? 'not-allowed' : 'pointer',
                        opacity: disabled ? 0.45 : 0.9,
                        fontSize: 11,
                        flexShrink: 0,
                      }}
                    >
                      回退到此轮前
                    </button>
                  )}
                </div>

                {active && (
                  <div style={{ marginTop: 8, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                    {diffLoading ? (
                      <div style={{ opacity: 0.6 }}>正在读取文件改动…</div>
                    ) : diff && diff.files.length > 0 ? (
                      diff.files.map((f) => (
                        <div key={f.path} style={{ marginBottom: 8 }}>
                          <div style={{ fontFamily: 'monospace', fontSize: 11, marginBottom: 3, display: 'flex', gap: 8 }}>
                            <span>{f.path}</span>
                            <span style={{ opacity: 0.6 }}>{f.status}</span>
                            {!f.binary && <span style={{ color: '#4ade80' }}>+{f.addedLines}</span>}
                            {!f.binary && <span style={{ color: '#f87171' }}>-{f.deletedLines}</span>}
                            {f.binary && <span style={{ opacity: 0.6 }}>二进制 / 大文件</span>}
                          </div>
                          {f.patch && (
                            <pre
                              style={{
                                margin: 0,
                                padding: 6,
                                borderRadius: 6,
                                background: 'rgba(0,0,0,0.35)',
                                fontFamily: 'monospace',
                                fontSize: 11,
                                overflowX: 'auto',
                                maxHeight: 160,
                                lineHeight: 1.45,
                              }}
                            >
                              {f.patch.split('\n').map((line, i) => (
                                <div
                                  key={i}
                                  style={{
                                    color: line.startsWith('+')
                                      ? '#86efac'
                                      : line.startsWith('-')
                                        ? '#fca5a5'
                                        : line.startsWith('@@')
                                          ? '#93c5fd'
                                          : 'inherit',
                                  }}
                                >
                                  {line}
                                </div>
                              ))}
                            </pre>
                          )}
                        </div>
                      ))
                    ) : (
                      <div style={{ opacity: 0.6 }}>当前工作区与该检查点无差异</div>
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
