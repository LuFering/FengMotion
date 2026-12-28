import { useCallback, useEffect, useState } from 'react'
import { studioHttpApi } from '@/api'
import {
  ENVIRONMENT_KIND_OPTIONS,
  environmentKindLabel,
  formatEnvironmentBytes,
  injectProjectEnvironment,
  listProjectEnvironments,
  parseIncludePaths,
  probeProjectEnvironment,
  refreshProjectEnvironment,
  removeProjectEnvironment,
  type EnvironmentKindInput,
  type ProjectEnvironmentItem,
  type ProjectEnvironmentProbe,
} from '@/api/projectEnvironments'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/shared/ui/dialog'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Textarea } from '@/shared/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import '@/features/workbench/styles/workbench/environment-dialog.css'

function kindIcon(kind: string) {
  if (kind === 'product-ui') return SemIcons.layers
  if (kind === 'blender') return SemIcons.package
  if (kind === 'codebase') return SemIcons.code
  return SemIcons.folderOpen
}

export function ProjectEnvironmentMenu({ projectId, compact = false }: {
  projectId: string
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [count, setCount] = useState(0)

  const syncCount = useCallback(async (signal?: AbortSignal) => {
    try {
      const http = studioHttpApi().http
      const data = await listProjectEnvironments(http, projectId, signal)
      if (!signal?.aborted) setCount(data.items.length)
    } catch {
      // 忽略背景探测失败，打开弹窗时显式报错
    }
  }, [projectId])

  useEffect(() => {
    const controller = new AbortController()
    void syncCount(controller.signal)
    return () => controller.abort()
  }, [syncCount])

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={compact ? 'icon-sm' : 'sm'}
            className={`wb-topbar-icon-btn wb-env-trigger ${compact ? '' : 'wb-topbar-text-btn'}`.trim()}
            aria-label={count > 0 ? `环境上下文（已注入 ${count} 个）` : '注入外部环境上下文'}
            onClick={() => setOpen(true)}
          >
            <UiIcon icon={SemIcons.layers} size="md" />
            {!compact && <span className="wb-topbar-btn-text">环境</span>}
            {count > 0 && <span className="wb-env-trigger-badge" aria-hidden="true">{count}</span>}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {count > 0
            ? `已注入 ${count} 个只读外部环境，点击查看、同步或添加`
            : '注入产品界面、Blender 场景或代码库，让 AI 理解真实环境'}
        </TooltipContent>
      </Tooltip>
      <EnvironmentInjectDialog
        projectId={projectId}
        open={open}
        onOpenChange={setOpen}
        onCountChange={setCount}
      />
    </>
  )
}

export function EnvironmentInjectDialog({ projectId, open, onOpenChange, onCountChange }: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onCountChange?: (count: number) => void
}) {
  const [items, setItems] = useState<ProjectEnvironmentItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [sourcePath, setSourcePath] = useState('')
  const [kind, setKind] = useState<EnvironmentKindInput>('auto')
  const [name, setName] = useState('')
  const [includeRaw, setIncludeRaw] = useState('')
  const [note, setNote] = useState('')

  const [probing, setProbing] = useState(false)
  const [probe, setProbe] = useState<ProjectEnvironmentProbe | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const canPickDir = typeof window !== 'undefined' && typeof window.fengmotion?.pickDirectory === 'function'

  const refreshList = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setLoadError(null)
    try {
      const http = studioHttpApi().http
      const data = await listProjectEnvironments(http, projectId, signal)
      if (!signal?.aborted) {
        setItems(data.items)
        onCountChange?.(data.items.length)
      }
    } catch (err) {
      if (!signal?.aborted) {
        setLoadError(err instanceof Error ? err.message : '读取已注入环境失败')
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [projectId, onCountChange])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void refreshList(controller.signal)
    return () => controller.abort()
  }, [open, refreshList])

  const handlePickDirectory = async () => {
    const picker = window.fengmotion?.pickDirectory
    if (!picker) return
    try {
      const picked = await picker()
      if (!picked) return
      setSourcePath(picked)
      setProbe(null)
      setFormError(null)
      void runProbe(picked, kind)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '选择目录失败')
    }
  }

  const runProbe = async (targetPath = sourcePath, targetKind = kind) => {
    const trimmed = targetPath.trim()
    if (!trimmed) {
      setFormError('请先选择或输入外部环境目录 / .blend 文件路径')
      return
    }
    setProbing(true)
    setFormError(null)
    try {
      const http = studioHttpApi().http
      const result = await probeProjectEnvironment(http, projectId, { sourcePath: trimmed, kind: targetKind })
      setProbe(result)
      if (!name.trim() && result.suggestedName) setName(result.suggestedName)
    } catch (err) {
      setProbe(null)
      setFormError(err instanceof Error ? err.message : '探测外部环境失败')
    } finally {
      setProbing(false)
    }
  }

  const handleInject = async () => {
    const trimmed = sourcePath.trim()
    if (!trimmed) {
      setFormError('请先填写外部环境路径')
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      const http = studioHttpApi().http
      const created = await injectProjectEnvironment(http, projectId, {
        sourcePath: trimmed,
        kind,
        name: name.trim() || undefined,
        note: note.trim() || undefined,
        includePaths: parseIncludePaths(includeRaw),
      })
      const next = [...items, created]
      setItems(next)
      onCountChange?.(next.length)
      setSourcePath('')
      setName('')
      setIncludeRaw('')
      setNote('')
      setProbe(null)
      toast(`已注入「${created.name}」（${created.fileCount} 个文件）`)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '注入环境失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRefreshItem = async (item: ProjectEnvironmentItem) => {
    setBusyId(item.id)
    try {
      const http = studioHttpApi().http
      const updated = await refreshProjectEnvironment(http, projectId, item.id)
      setItems((prev) => prev.map((entry) => (entry.id === item.id ? updated : entry)))
      toast(`已重新同步「${updated.name}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '重新同步失败')
    } finally {
      setBusyId(null)
    }
  }

  const handleRemoveItem = async (item: ProjectEnvironmentItem) => {
    setBusyId(item.id)
    try {
      const http = studioHttpApi().http
      await removeProjectEnvironment(http, projectId, item.id)
      setItems((prev) => {
        const next = prev.filter((entry) => entry.id !== item.id)
        onCountChange?.(next.length)
        return next
      })
      toast(`已移除环境「${item.name}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '移除环境失败')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="wb-env-dialog">
        <DialogHeader className="wb-env-header">
          <DialogTitle className="wb-env-title">
            <UiIcon icon={SemIcons.layers} size="md" />
            <span>环境上下文注入</span>
          </DialogTitle>
          <DialogDescription className="wb-env-desc">
            显式授权只读外部环境（产品界面源码、Blender 3D 场景、代码库等）生成轻量快照与导览清单，让 AI 在沙箱内理解真实结构、配色与交互细节；不会影响源码指纹与打包速度。
          </DialogDescription>
        </DialogHeader>

        <div className="wb-env-scroll">
          <section className="wb-env-section" aria-label="已注入环境">
            <div className="wb-env-section-head">
              <span>已注入环境</span>
              <span className="wb-env-count">{loading ? '读取中…' : `${items.length} 个`}</span>
            </div>

            {loadError && (
              <div className="wb-env-error" role="alert">
                <UiIcon icon={SemIcons.error} size="sm" />
                <span>{loadError}</span>
              </div>
            )}

            {!loading && !loadError && items.length === 0 && (
              <div className="wb-env-empty">
                <UiIcon icon={SemIcons.folderOpen} size="md" />
                <span>还没有注入任何外部环境</span>
                <span>可在下方挂载产品界面代码、Blender `.blend` 场景或代码仓库。</span>
              </div>
            )}

            {items.length > 0 && (
              <div className="wb-env-list">
                {items.map((item) => {
                  const busy = busyId === item.id
                  return (
                    <article key={item.id} className="wb-env-card">
                      <div className="wb-env-card-top">
                        <div className="wb-env-card-title-row">
                          <UiIcon icon={kindIcon(item.kind)} size="sm" />
                          <span className="wb-env-card-name">{item.name}</span>
                          <span className="wb-env-kind-pill">{environmentKindLabel(item.kind)}</span>
                        </div>
                        <div className="wb-env-card-actions">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`重新同步「${item.name}」`}
                                disabled={busy}
                                onClick={() => void handleRefreshItem(item)}
                              >
                                <UiIcon icon={busy ? SemIcons.loading : SemIcons.refresh} size="xs" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>重新扫描源目录并更新快照</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`移除「${item.name}」`}
                                disabled={busy}
                                onClick={() => void handleRemoveItem(item)}
                              >
                                <UiIcon icon={SemIcons.trash} size="xs" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>从当前项目移除此环境快照</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                      <div className="wb-env-meta">
                        <span>来源：{item.displaySource}</span>
                        <span>{item.fileCount} 个文件 · {formatEnvironmentBytes(item.totalBytes)}</span>
                        <span>清单：{item.manifestPath}</span>
                      </div>
                      <p className="wb-env-summary">{item.summary}</p>
                      {item.note && <p className="wb-env-note">展示重点：{item.note}</p>}
                      {item.designTokens.length > 0 && (
                        <div className="wb-env-tokens" aria-label="提取的设计变量预览">
                          {item.designTokens.slice(0, 6).map((token) => (
                            <span key={token} className="wb-env-token">{token}</span>
                          ))}
                          {item.designTokens.length > 6 && (
                            <span className="wb-env-token">+{item.designTokens.length - 6} 项</span>
                          )}
                        </div>
                      )}
                      {item.warnings.map((w) => (
                        <div key={w} className="wb-env-warning" role="status">
                          <UiIcon icon={SemIcons.warning} size="xs" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          <section className="wb-env-section" aria-label="注入新环境">
            <div className="wb-env-section-head">
              <span>注入新环境</span>
              <span className="wb-env-count">只读快照 · 仅授权当前项目</span>
            </div>

            <div className="wb-env-form">
              <div className="wb-env-field">
                <label className="wb-env-label" htmlFor="wb-env-source-path">源目录或场景文件</label>
                <div className="wb-env-path-row">
                  <Input
                    id="wb-env-source-path"
                    value={sourcePath}
                    placeholder="输入产品前端目录、.blend 文件或代码仓库路径"
                    onChange={(e) => { setSourcePath(e.target.value); setProbe(null) }}
                  />
                  {canPickDir && (
                    <Button type="button" variant="outline" size="sm" onClick={() => void handlePickDirectory()}>
                      <UiIcon icon={SemIcons.folderOpen} size="xs" />
                      <span>选择目录</span>
                    </Button>
                  )}
                  <Button type="button" variant="outline" size="sm" disabled={probing || !sourcePath.trim()} onClick={() => void runProbe()}>
                    <UiIcon icon={probing ? SemIcons.loading : SemIcons.search} size="xs" />
                    <span>探测</span>
                  </Button>
                </div>
              </div>

              <div className="wb-env-field">
                <span className="wb-env-label">环境类型</span>
                <div className="wb-env-kind-group" role="radiogroup" aria-label="环境类型">
                  {ENVIRONMENT_KIND_OPTIONS.map((opt) => (
                    <Button
                      key={opt.value}
                      type="button"
                      variant={kind === opt.value ? 'default' : 'outline'}
                      size="sm"
                      aria-pressed={kind === opt.value}
                      onClick={() => setKind(opt.value)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              </div>

              {probe && (
                <div className="wb-env-probe-box" role="status">
                  <div className="wb-env-probe-head">
                    <UiIcon icon={SemIcons.success} size="xs" />
                    <span>已识别为「{environmentKindLabel(probe.effectiveKind)}」· 预计提取 {probe.estimatedFiles} 个文件</span>
                  </div>
                  <span>{probe.summary}</span>
                  {probe.warnings.map((w) => (
                    <div key={w} className="wb-env-warning">
                      <UiIcon icon={SemIcons.warning} size="xs" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              <div className="wb-env-grid-2">
                <div className="wb-env-field">
                  <label className="wb-env-label" htmlFor="wb-env-name">显示名称（可选）</label>
                  <Input
                    id="wb-env-name"
                    value={name}
                    placeholder="如：FengMotion 产品界面"
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="wb-env-field">
                  <label className="wb-env-label" htmlFor="wb-env-includes">重点子路径（可选，逗号分隔）</label>
                  <Input
                    id="wb-env-includes"
                    value={includeRaw}
                    placeholder="如：frontend/src/features/workbench"
                    onChange={(e) => setIncludeRaw(e.target.value)}
                  />
                </div>
              </div>

              <div className="wb-env-field">
                <label className="wb-env-label" htmlFor="wb-env-note">展示重点说明（可选，会随摘要送给 AI）</label>
                <Textarea
                  id="wb-env-note"
                  rows={2}
                  value={note}
                  placeholder="说明希望模型重点参考哪些界面、组件交互、镜头或材质信息"
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>

              {formError && (
                <div className="wb-env-error" role="alert">
                  <UiIcon icon={SemIcons.error} size="sm" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="wb-env-form-footer">
                <span className="wb-env-hint">提取上限 60 文件 / 1.5 MB，默认跳过符号链接与依赖目录</span>
                <Button type="button" disabled={submitting || !sourcePath.trim()} onClick={() => void handleInject()}>
                  <UiIcon icon={submitting ? SemIcons.loading : SemIcons.plus} size="xs" />
                  <span>{submitting ? '注入中…' : '注入环境'}</span>
                </Button>
              </div>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}
