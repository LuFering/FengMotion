import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { CrewPolicy } from '@/features/bots/components/CrewPolicy'
import { useAgents } from '@/features/bots/agents/context'
import { ScoutPanel } from '@/features/bots/components/ScoutPanel'
import { useCrew } from '@/features/bots/components/crewContext'
import { useProjectTasks } from '@/features/bots/components/useProjectTasks'
import { scoutChange } from '@/features/bots/model/scout'
import { projectTaskActive } from '@/features/bots/model/projectTasks'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import {
  ENVIRONMENT_KIND_OPTIONS,
  attachSource, listSources, type EnvironmentSource,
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
import { Switch } from '@/shared/ui/switch'
import { statusOf } from '@/shared/lib/status'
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
  if (kind === 'figma') return SemIcons.palette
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

  const [stale, setStale] = useState<ProjectEnvironmentItem>()
  const { announceEnvironment, sessions, specialists, scope } = useAgents()
  const inWorkbench = scope.view === 'production' && scope.projectId === projectId
  const latest = sessions.items.findLast(turn => turn.actor === 'environment' && turn.projectId === projectId &&
    turn.state !== 'running' && turn.steps.some(step => step.tool === 'env_refresh' && step.result?.refreshDiff))
  const [openedAt] = useState(() => Date.now())
  const announced = useRef(openedAt)
  const detected = useRef(new Map<string, string>())
  useEffect(() => {
    if (!inWorkbench || !latest || latest.createdAt < announced.current) return
    const fact = latest.steps.findLast(step => step.tool === 'env_refresh' && step.result?.refreshDiff)?.result
    if (!fact?.envId || !fact.refreshDiff) return
    announced.current = latest.createdAt + 1
    const diff = fact.refreshDiff
    announceEnvironment({ project: projectId, envId: fact.envId, name: fact.environmentName ?? '环境', taskId: latest.requestId,
      changes: diff.addedFiles.count + diff.modifiedFiles.count + diff.removedFiles.count })
  }, [latest, announceEnvironment, projectId, inWorkbench])
  useEffect(() => () => announceEnvironment(undefined), [announceEnvironment])
  const reactToChange = useEffectEvent((items: ProjectEnvironmentItem[]) => {
    if (!sessions.connected || specialists.environment.policy === 'deny') return
    const allowed = sessions.roster.some(g => g.actor === 'environment' && g.tool === 'env_refresh')
    const keyFor = (item: ProjectEnvironmentItem) => (allowed && item.sourceFingerprint ? 'auto:' : 'hint:') +
      projectId + '/' + (item.sourceFingerprint ?? item.syncedAt)
    const item = items.find(candidate => detected.current.get(candidate.id) !== keyFor(candidate))
    if (!item || sessions.busy('environment')) return
    const key = keyFor(item)
    const green = allowed && item.sourceFingerprint
    detected.current.set(item.id, key)
    if (!green) announceEnvironment({ project: projectId, envId: item.id, name: item.name })
    else void sessions.send('environment', '请同步这个环境的变更并简要说明重点。', { env: item.id, fingerprint: item.sourceFingerprint ?? undefined }).catch(() => {
      if (detected.current.get(item.id) !== key) return
      detected.current.delete(item.id)
      announceEnvironment({ project: projectId, envId: item.id, name: item.name })
    })
  })
  const busy = sessions.busy('environment')
  const grant = sessions.roster.some(g => g.actor === 'environment' && g.tool === 'env_refresh')
  useEffect(() => {
    if (open || !inWorkbench) return
    const controller = new AbortController()
    let checking = false
    const check = () => {
      if (document.hidden || checking) return
      checking = true
      void listProjectEnvironments(studioHttpApi().http, projectId, controller.signal).then(data => {
        if (controller.signal.aborted) return
        setCount(data.items.length)
        const changed = data.items.filter(item => item.syncStatus === 'stale')
        setStale(changed[0])
        if (changed.length) reactToChange(changed)
      }).catch(() => undefined).finally(() => { checking = false })
    }
    check()
    const timer = window.setInterval(check, 15000)
    window.addEventListener('focus', check)
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', check) }
  }, [projectId, open, latest?.requestId, sessions.connected, grant, inWorkbench, busy])

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size={compact ? 'icon-sm' : 'sm'}
            className={`wb-topbar-icon-btn wb-env-trigger ${compact ? '' : 'wb-topbar-text-btn'}`.trim()}
            aria-label={stale ? '项目环境 · 源目录有新改动' : count > 0 ? `环境上下文（已注入 ${count} 个）` : '注入外部环境上下文'}
            onClick={() => setOpen(true)}
          >
            <UiIcon icon={SemIcons.layers} size="md" />
            {!compact && <span className="wb-topbar-btn-text">环境</span>}
            {stale && <i className="fm-dot" data-s={statusOf('waiting').s} />}
            {count > 0 && !stale && <span className="wb-env-trigger-badge" aria-hidden="true">{count}</span>}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {stale ? stale.name + ' · 源目录有新改动' : count > 0
            ? `已注入 ${count} 个外部环境（含认知清单与可上屏资产），点击管理或抓拍`
            : '注入产品界面、Figma 设计、Blender 场景或代码库，让 AI 理解真实环境'}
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
  const [sources, setSources] = useState<EnvironmentSource[]>([])
  const [save, setSave] = useState(true)
  const [libraryError, setLibraryError] = useState('')
  const [items, setItems] = useState<ProjectEnvironmentItem[]>([])
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [captureTargetId, setCaptureTargetId] = useState<string | null>(null)
  const { specialists } = useAgents()
  const context = useCrew()
  const parent = context?.projectId === projectId ? context : undefined
  const standalone = useProjectTasks(open && !parent ? projectId : null)
  const crew = parent ?? standalone
  const version = scoutChange(crew.items)
  const [sourcePath, setSourcePath] = useState('')
  const [kind, setKind] = useState<EnvironmentKindInput>('auto')
  const kindRef = useSlidingIndicator({ activeKey: kind })
  const [name, setName] = useState('')
  const [liveUrl, setLiveUrl] = useState('')
  const [includeRaw, setIncludeRaw] = useState('')
  const [note, setNote] = useState('')

  const [probing, setProbing] = useState(false)
  const [probe, setProbe] = useState<ProjectEnvironmentProbe | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const canPickDir = typeof window !== 'undefined' && typeof window.fengmotion?.pickDirectory === 'function'

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    let alive = true
    Promise.resolve().then(() => {
      if (!alive) return
      setLoading(true)
      setLoadError(null)
      return listProjectEnvironments(studioHttpApi().http, projectId, controller.signal)
        .then((data) => {
          if (!alive || controller.signal.aborted) return
          setItems(data.items)
          onCountChange?.(data.items.length)
        })
        .catch((err: unknown) => {
          if (!alive || controller.signal.aborted) return
          setLoadError(err instanceof Error ? err.message : '读取已注入环境失败')
        })
        .finally(() => {
          if (alive && !controller.signal.aborted) setLoading(false)
        })
    })
    return () => { alive = false; controller.abort() }
  }, [open, projectId, onCountChange, version])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void listSources(studioHttpApi().http, controller.signal).then(data => {
      if (!controller.signal.aborted) { setSources(data.items); setLibraryError('') }
    }, () => { if (!controller.signal.aborted) setLibraryError('暂时无法读取环境源库') })
    return () => controller.abort()
  }, [open, items.length])

  const mount = async (id: string) => {
    setBusyId(id)
    try {
      const item = await attachSource(studioHttpApi().http, projectId, id)
      setItems(prev => [...prev.filter(e => e.id !== item.id), item])
      onCountChange?.(items.length + 1)
      toast('已挂载「' + item.name + '」')
    } catch (e) { toast(e instanceof Error ? e.message : '挂载失败') }
    finally { setBusyId(null) }
  }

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
      setFormError('请先选择或输入外部环境目录 / .blend / Figma Token JSON 路径')
      return
    }
    setProbing(true)
    setFormError(null)
    try {
      const result = await probeProjectEnvironment(studioHttpApi().http, projectId, { sourcePath: trimmed, kind: targetKind })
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
      const created = await injectProjectEnvironment(studioHttpApi().http, projectId, {
        sourcePath: trimmed, saveToLibrary: save,
        kind,
        name: name.trim() || undefined,
        liveUrl: liveUrl.trim() || undefined,
        note: note.trim() || undefined,
        includePaths: parseIncludePaths(includeRaw),
      })
      const next = [...items, created]
      setItems(next)
      onCountChange?.(next.length)
      setSourcePath('')
      setName('')
      setLiveUrl('')
      setIncludeRaw('')
      setNote('')
      setProbe(null)
      toast(`已注入「${created.name}」（${created.fileCount} 文件 · ${created.assets.length} 资产）`)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : '注入环境失败')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRefreshItem = async (item: ProjectEnvironmentItem) => {
    setBusyId(item.id)
    try {
      const updated = await refreshProjectEnvironment(studioHttpApi().http, projectId, item.id)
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
      await removeProjectEnvironment(studioHttpApi().http, projectId, item.id)
      setItems((prev) => {
        const next = prev.filter((entry) => entry.id !== item.id)
        onCountChange?.(next.length)
        return next
      })
      if (captureTargetId === item.id) setCaptureTargetId(null)
      toast(`已移除环境「${item.name}」`)
    } catch (err) {
      toast(err instanceof Error ? err.message : '移除环境失败')
    } finally {
      setBusyId(null)
    }
  }

  const handleOpenCapture = (item: ProjectEnvironmentItem) => {
    if (captureTargetId === item.id) {
      setCaptureTargetId(null)
      return
    }
    setCaptureTargetId(item.id)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="wb-env-dialog">
        <DialogHeader className="wb-env-header">
          <DialogTitle className="wb-env-title">
            <UiIcon icon={SemIcons.layers} size="md" />
            <span>项目环境</span>
          </DialogTitle>
          <DialogDescription className="wb-env-desc">
            仅从你授权的来源读取资料。勘景结果保存在当前项目，抓拍和品牌素材可在制作时引用。
          </DialogDescription>
        </DialogHeader>

        <div className="wb-env-scroll">
          <section className="wb-env-section" aria-label="环境源库">
            <div className="wb-env-section-head">从环境源库一键挂载</div>
            {libraryError ? <span role="alert">{libraryError}</span> : !sources.length
              ? <span className="wb-env-hint">授权新目录并保存后，可在其他项目直接挂载。</span>
              : sources.map(source => {
                const item = items.find(entry => entry.sourceId === source.sourceId)
                const stale = item?.syncStatus === 'stale'
                return <div key={source.sourceId} className="wb-env-origin">
                  <UiIcon icon={SemIcons.folderOpen} size="sm" />
                  <span>{source.name}<small>{source.displaySource}</small></span>
                  <small><i className="fm-dot" data-s={statusOf(!source.available || stale ? 'waiting' : 'done').s} />
                    {!source.available ? '源缺失' : stale ? '有新改动' : item ? '已挂载' : '可用'}</small>
                  <Button size="sm" variant="outline" disabled={!source.available || loading || !!loadError || !!busyId || submitting}
                    onClick={() => item ? void handleRefreshItem(item) : void mount(source.sourceId)}>{item ? '刷新' : '挂载'}</Button>
                </div>
              })}
          </section>
          <CrewPolicy domain="environment" projectId={projectId} />
          {crew.error && <div role="alert">任务连接中断 <Button size="xs" variant="ghost" onClick={crew.reload}>重新连接</Button></div>}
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
                <span>可在下方挂载产品界面代码、Figma Token、Blender `.blend` 场景或代码仓库。</span>
              </div>
            )}

            {items.length > 0 && (
              <div className="wb-env-list">
                {items.map((item) => {
                  const busy = busyId === item.id || crew.items.some(t => t.envId === item.id && projectTaskActive(t))
                  const unavailable = item.syncStatus === 'source_missing' || item.syncStatus === 'unlinked'
                  const assets = item.assets ?? []
                  const captures = item.liveCaptures ?? []
                  const showCap = captureTargetId === item.id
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
                                variant={showCap ? 'default' : 'ghost'}
                                size="icon-sm"
                                aria-label={`抓拍「${item.name}」实时界面`}
                                disabled={busy || unavailable || specialists.environment.policy === 'deny' || !crew.roster?.environment}
                                onClick={() => handleOpenCapture(item)}
                              >
                                <UiIcon icon={SemIcons.camera} size="xs" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>抓拍运行中的本机界面截图与 DOM 几何树</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`重新同步「${item.name}」`}
                                disabled={busy || unavailable}
                                onClick={() => void handleRefreshItem(item)}
                              >
                                <UiIcon icon={busyId === item.id ? SemIcons.loading : SemIcons.refresh} size="xs" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>重新扫描源目录并更新快照与品牌资产</TooltipContent>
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
                            <TooltipContent>从当前项目移除此环境快照与自动提取的资产</TooltipContent>
                          </Tooltip>
                        </div>
                      </div>
                      <div className="wb-env-meta">
                        <span>来源：{item.displaySource}</span>
                        <span>{item.fileCount} 文件 · {formatEnvironmentBytes(item.totalBytes)}</span>
                        <span>{assets.length} 视觉资产</span>
                        {captures.length > 0 && <span>{captures.length} 活体抓拍</span>}
                      </div>
                      <p className="wb-env-summary">{item.summary}</p>
                      {item.note && <p className="wb-env-note">展示重点：{item.note}</p>}

                      {assets.length > 0 && (
                        <div className="wb-env-assets-row">
                          <span className="wb-env-sublabel">已自动注入可上屏品牌 / 视觉资产（<code>public/env-assets/</code>）</span>
                          <div className="wb-env-tokens">
                            {assets.slice(0, 6).map((a) => (
                              <span key={a.staticPath} className="wb-env-token">{a.name}</span>
                            ))}
                            {assets.length > 6 && <span className="wb-env-token">+{assets.length - 6} 个</span>}
                          </div>
                        </div>
                      )}

                      {item.staleReason && <span className="wb-env-hint">{item.staleReason}</span>}
                      {!unavailable && <ScoutPanel compact project={projectId} item={item} crew={crew}
                        expanded={showCap} toggle={() => handleOpenCapture(item)} onAsk={() => onOpenChange(false)}
                        onCaptured={updated => setItems(prev => prev.map(entry => entry.id === updated.id ? updated : entry))} />}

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
              <span>授权新的本机目录</span>

            </div>

            <div className="wb-env-form">
              <div className="wb-env-field">
                <label className="wb-env-label" htmlFor="wb-env-source-path">源目录、.blend 场景或 Figma Token 文件</label>
                <div className="wb-env-path-row">
                  <Input
                    id="wb-env-source-path" type="text" autoComplete="off" spellCheck={false}
                    value={sourcePath}
                    placeholder="输入本机路径，仅录入时可见"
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
                <div ref={kindRef} className="wb-env-kind-group fm-slide fm-slide-track" role="radiogroup" aria-label="环境类型">
                  <span className="fm-slide-thumb" aria-hidden="true" />
                  {ENVIRONMENT_KIND_OPTIONS.map((opt) => (
                    <Button
                      key={opt.value}
                      type="button"
                      variant="ghost"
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
                    <span>
                      已识别为「{environmentKindLabel(probe.effectiveKind)}」· 预计 {probe.estimatedFiles} 文件
                      {typeof probe.estimatedAssets === 'number' && probe.estimatedAssets > 0 ? ` · ${probe.estimatedAssets} 视觉资产` : ''}
                    </span>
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
                  <label className="wb-env-label" htmlFor="wb-env-live-url">运行中界面地址（可选，本机活体抓拍）</label>
                  <Input
                    id="wb-env-live-url"
                    value={liveUrl}
                    placeholder="http://127.0.0.1:5173"
                    onChange={(e) => setLiveUrl(e.target.value)}
                  />
                </div>
              </div>

              <div className="wb-env-field">
                <label className="wb-env-label" htmlFor="wb-env-includes">重点子路径（可选，逗号分隔）</label>
                <Input
                  id="wb-env-includes"
                  value={includeRaw}
                  placeholder="如：frontend/src/features/workbench, frontend/src/styles"
                  onChange={(e) => setIncludeRaw(e.target.value)}
                />
              </div>

              <div className="wb-env-field">
                <label className="wb-env-label" htmlFor="wb-env-note">展示重点说明（仅在这里保留，不写入事实摘要）</label>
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

              <label className="wb-env-origin"><Switch checked={save} onCheckedChange={setSave} />同时保存到环境源库，供其他项目复用</label>
              <div className="wb-env-form-footer">
                <span className="wb-env-hint">上限 60 文件 / 1.5 MB + 16 个 Logo/资产，自动跳过依赖与符号链接</span>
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
