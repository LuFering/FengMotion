/**
 * 成片交付。
 *
 * <p>上半部分是本项目的真实交付：可交付整片（最新、未过期的整片档）与局部试片分开列出，
 * 导出只认整片，试片明确标为不在交付范围。判定口径与工作台顶栏「导出最新版本」一致。</p>
 *
 * <p>下半部分是 QC 复刻页（public/replica/qc-preview-v2.html），内容是固定的示例数据
 * （Demo Project），不是本项目的文件，也不是真实检测结果 —— 必须醒目标为演示，
 * 不能让用户把它当成本项目的交付清单或 QC 结论。默认折叠，展开后才加载。</p>
 */
import { documentsStatus, initializeDocuments, subscribeDocuments } from '@/shared/local-documents/localDocuments'
import { useSyncExternalStore, useEffect, useMemo, useState, useRef } from 'react'
import type { ProjectSummary } from '@/features/project/model/projects'
import type { TaskRecord } from '@/features/creation/hooks/useAgentTasks'
import { studioHttpApi } from '@/api'
import type { ProjectSceneVersion } from '@/api/taskClient'
import { stageState, type StageVisual } from '@/features/workbench/model/stageVisual'
import { versionItemLabel } from '@/features/workbench/model/versionIdentity'
import { workflowService } from '@/features/workflow/services/workflowService'
import { editorRenderVisuals } from '@/features/scene-editor/services/sceneRender'
import { downloadDeliverable, exportFileName } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import { ErrorState } from '@/shared/components/fm/ErrorState'
import { LoadingState } from '@/shared/components/fm/LoadingState'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { toast } from '@/shared/lib/toast'
import { errorMessage } from '@/shared/lib/errorMessage'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import { MediaTransport } from '@/shared/components/MediaTransport'
import '@/features/creation/styles/delivery.css'

interface FilmSpec { width?: number; height?: number; fps?: number; durationSeconds?: number }
interface DeliveryRow { visual: StageVisual; spec: FilmSpec; sizeBytes?: number }

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined)
function specOf(film: unknown): FilmSpec {
  const f = (film && typeof film === 'object' ? film : {}) as Record<string, unknown>
  return { width: num(f.width), height: num(f.height), fps: num(f.fps), durationSeconds: num(f.durationSeconds) ?? (num(f.durationMs) ? Number(f.durationMs) / 1000 : undefined) }
}
function specText(row: DeliveryRow): string {
  const { width, height, fps, durationSeconds } = row.spec
  const parts = [
    row.visual.media === 'video' ? 'MP4 视频' : '图片',
    width && height ? `${width}×${height}` : '',
    fps ? `${fps} fps` : '',
    durationSeconds ? `${durationSeconds.toFixed(1)} 秒` : '',
    row.sizeBytes ? `${(row.sizeBytes / 1024 / 1024).toFixed(1)} MB` : '',
  ].filter(Boolean)
  return parts.join(' · ')
}
const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function useDeliveryRows(projectId: string) {
  // 父级按项目挂载。版本、试片、文件大小与本地工作流相互独立。
  const { ready, epoch, initError } = useSyncExternalStore(subscribeDocuments, documentsStatus, documentsStatus)
  const [versions, setVersions] = useState<ProjectSceneVersion[]>()
  const [sceneError, setSceneError] = useState('')
  const [sizes, setSizes] = useState(new Map<string, number>())
  const [editors, setEditors] = useState<StageVisual[]>([])
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let alive = true
    void studioHttpApi().task.sceneVersions(projectId).then(list => {
      if (alive) setVersions(list)
    }).catch(error => {
      if (alive) setSceneError(errorMessage(error, '本地服务没有返回版本列表，请稍后重试。'))
    })
    return () => { alive = false }
  }, [projectId, attempt])

  useEffect(() => {
    let alive = true
    void studioHttpApi().artifacts.list(projectId).then(({ items }) => {
      if (alive) setSizes(new Map(items.map(a => [a.path, a.sizeBytes])))
    }).catch(() => { /* 大小缺失不影响下载 */ })
    return () => { alive = false }
  }, [projectId])

  useEffect(() => {
    if (!ready) return
    let alive = true
    void editorRenderVisuals(projectId).then(list => {
      if (alive) setEditors(list)
    }).catch(() => { /* 编辑器试片不参与整片判定 */ })
    return () => { alive = false }
  }, [projectId, ready, epoch])

  const flows = useMemo(() => {
    if (!ready || !epoch) return []
    const workflows = workflowService.listWorkflows().filter(w => w.projectId === projectId)
    return stageState(workflows, workflowService.listRuns()).visuals
  }, [projectId, ready, epoch])
  const rows = useMemo(() => {
    const api = studioHttpApi()
    const sceneRows: DeliveryRow[] = (versions ?? []).filter((v: ProjectSceneVersion) => Boolean(v.artifactPath)).map((v) => ({
      visual: {
        id: `scene:${v.version}`, origin: 'scene', tier: 'final', tierLabel: v.source === 'restore' ? `回退版本 v${v.version}` : `场景版本 v${v.version}`,
        name: v.artifactPath!.split('/').pop() ?? v.artifactPath!, media: 'video', file: api.artifacts.contentUrl(projectId, v.artifactPath!),
        artifactPath: v.artifactPath!, runId: `scene-${v.version}`, artifactId: `scene-${v.version}`, workflowId: '', revision: v.version,
        createdAt: v.createdAt, artifactKind: 'scene-version', stale: false,
      },
      spec: specOf(v.film),
      sizeBytes: sizes.get(v.artifactPath!),
    }))
    const others = [...editors, ...flows].map(visual => ({ visual, spec: {} }))
    const seen = new Set<string>()
    return [...sceneRows, ...others]
      .filter(r => !seen.has(r.visual.file) && seen.add(r.visual.file))
      .sort((a, b) => b.visual.createdAt.localeCompare(a.visual.createdAt))
  }, [projectId, versions, sizes, editors, flows])
  const error = [sceneError, initError && '工作流记录未能读取，请重试。'].filter(Boolean).join('')
  const retry = () => {
    if (sceneError) { setSceneError(''); setAttempt(n => n + 1) }
    if (initError) void initializeDocuments().catch(() => { /* 订阅状态显示错误 */ })
  }
  return { rows, error, retry, loading: (!versions && !sceneError) || (!ready && !initError) }
}

export function RenderDelivery({
  project, onOpenWorkbench,
}: {
  project?: ProjectSummary
  tasks?: { records: TaskRecord[] }
  /** 回到工作台出片 / 重新渲染。不传就不渲染这类按钮。 */
  onOpenWorkbench?: () => void
} = {}) {
  // 复刻 iframe 首屏数秒空白会使用户以为页面坏了；onLoad 前盖一层骨架提示。
  const [loaded, setLoaded] = useState(false)
  /* 演示区默认折叠：首屏留给真实交付 */
  const [demoOpen, setDemoOpen] = useState(false)
  const projectId = project?.id ?? ''
  const { loading, error, rows, retry } = useDeliveryRows(projectId)
  /* 与工作台同一口径：只认最新、未过期的整片档；试片 / 测试帧永远不进导出。 */
  const deliverable = useMemo(() => rows.find((r) => r.visual.tier === 'final' && !r.visual.stale) ?? null, [rows])
  const proofs = useMemo(() => rows.filter((r) => r.visual.tier !== 'final'), [rows])
  const [exporting, setExporting] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null)
  const exportFilm = async () => {
    if (!deliverable) return
    setExporting(true)
    setResult(null)
    try {
      const outcome = await downloadDeliverable(deliverable.visual, exportFileName(project?.name, deliverable.visual.revision, deliverable.visual.file))
      setResult(outcome)
      toast(outcome.message)
    } finally {
      setExporting(false)
    }
  }
  const disabledReason = loading
    ? '正在读取本项目的版本…'
    : error
      ? '读不到版本列表，暂时无法确认可交付整片。'
      : !deliverable
        ? proofs.length
          ? `本项目还没有整片，只有 ${proofs.length} 条局部试片；试片不能作为交付导出。先在工作台渲染出整片。`
          : '本项目还没有渲染出整片，没有可交付的文件。先在工作台提出制作要求并出片。'
        : ''

  return (
    <div className="acr flex flex-col overflow-y-auto" data-project={project?.name ?? ''}>
      <section className="delivery-main" aria-label="本项目交付">
        <header className="delivery-heading"><h1>成片交付</h1></header>
        {deliverable && error && <NoticeBanner tone="warn" title="部分版本未更新" body={error} action={{ label: '重试', onClick: retry }} />}
        {!deliverable && loading ? <LoadingState variant="preview" label="正在读取交付版本" /> : !deliverable && error ? <ErrorState title="暂时读不到交付版本" body={error} onRetry={retry} />
          : deliverable ? <div className="delivery-layout">
            <DeliveryPreview key={deliverable.visual.file} row={deliverable} />
            <div className="delivery-info">
              <span className="delivery-version">{versionItemLabel(deliverable.visual)} · {loading ? '正在核对其他版本' : error ? '已读取的整片' : '最新整片'}</span>
              <h2>{project?.name || '视频作品'}</h2>
              <p className="delivery-spec">{specText(deliverable)}</p>
              <p className="delivery-date">出片于 {when(deliverable.visual.createdAt)}</p>
              <Button className="delivery-export" disabled={exporting} onClick={() => void exportFilm()}>
                <UiIcon icon={exporting ? SemIcons.loading : SemIcons.download} size="md" />
                {exporting ? '正在获取文件…' : `导出 ${versionItemLabel(deliverable.visual)}`}
              </Button>
              <p className="delivery-filename">{exportFileName(project?.name, deliverable.visual.revision, deliverable.visual.file)}</p>
              {result && <p role={result.ok ? 'status' : 'alert'} className="delivery-feedback">{result.message}</p>}
              <details className="delivery-history"><summary>其他整片版本 · {Math.max(0, rows.filter(row => row.visual.tier === 'final').length - 1)}</summary>
                {rows.filter(row => row.visual.tier === 'final' && row.visual.id !== deliverable.visual.id).map(row => <div key={row.visual.id}>
                  <span>{versionItemLabel(row.visual)}<small>{when(row.visual.createdAt)}</small></span>
                  <Button variant="ghost" size="sm" onClick={() => void downloadDeliverable(row.visual, exportFileName(project?.name, row.visual.revision, row.visual.file)).then(outcome => toast(outcome.message))}>导出</Button>
                </div>)}
              </details>
            </div>
          </div> : <EmptyState icon="film" title="还没有可交付的整片" body={disabledReason}
            action={onOpenWorkbench ? { label: '去工作台', onClick: onOpenWorkbench } : undefined} />}
        {proofs.length > 0 && <details className="delivery-proofs"><summary>局部试片 {proofs.length} 条 · 不作为整片交付</summary>
          {proofs.map(row => <p key={row.visual.id}>{versionItemLabel(row.visual)} · {row.visual.tierLabel}</p>)}
        </details>}
      </section>
      {/* QC 区是外部复刻演示页（iframe，内容与样式不由本页控制、不跟随主题）：默认折叠，
          真实交付区占首屏；展开后才加载 iframe，折叠条本身用主题 token。 */}
      <details className="acr-demo group flex min-h-0 flex-col border-b border-[var(--line)] bg-[var(--panel)]" open={demoOpen} onToggle={(e) => setDemoOpen(e.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center gap-2 border-l-2 border-l-[var(--warn)] px-6 py-2.5 text-[11px] leading-relaxed text-[var(--tx2)] hover:bg-[var(--hover)] focus-visible:outline-2 focus-visible:outline-[var(--acc)]">
          <UiIcon icon={SemIcons.collapse} size="xs" className="shrink-0 -rotate-90 transition-transform group-open:rotate-0" />
          <b className="font-medium text-[var(--warn)]">演示示例</b>
          <span>{demoOpen ? '收起' : '展开查看'}</span>
          <span className="min-w-0 truncate text-[var(--tx3)]">
            · 外部 QC 演示页（Demo Project，固定样例），文件与检测结果都不是{project?.name ? `「${project.name}」` : '本项目'}的；真实 QC 检测尚未接入，页内表头与配色不随主题。
          </span>
        </summary>
        {demoOpen && (
          <div className="relative h-[max(480px,calc(100vh-240px))] flex-none">
            {!loaded && (
              <div className="acr-loading" role="status" aria-live="polite">
                <span className="acr-loading-spin" aria-hidden="true" />
                正在加载演示页…
              </div>
            )}
            <iframe
              className="acr-frame"
              src="./replica/qc-preview-v2.html"
              title="演示示例：QC 页面（Demo Project，非本项目数据）"
              onLoad={() => setLoaded(true)}
            />
          </div>
        )}
      </details>
    </div>
  )
}


function DeliveryPreview({ row }: { row: DeliveryRow }) {
  const media = useRef<HTMLVideoElement>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [metadata, setMetadata] = useState('')
  return <div className="delivery-preview">
    <div className="delivery-screen">
      {failed ? <ErrorState title="这一版画面暂时无法播放" body="文件可能已移动或连接中断。" onRetry={() => { setFailed(false); setAttempt(n => n + 1) }} />
        : <video key={attempt} ref={media} src={row.visual.file} playsInline preload="metadata" aria-label={`${versionItemLabel(row.visual)} 成片预览`}
          onError={() => setFailed(true)} onLoadedMetadata={event => { const v = event.currentTarget; setMetadata(`${v.videoWidth}×${v.videoHeight} · ${v.duration.toFixed(1)} 秒`); v.currentTime = Math.min(.1, v.duration) }} />}
    </div>
    <MediaTransport mediaRef={media} mediaKey={`${row.visual.file}:${attempt}:${failed}`} disabled={failed} fallbackDuration={row.spec.durationSeconds} />
    {metadata && <p className="delivery-media-facts">{metadata}</p>}
  </div>
}
