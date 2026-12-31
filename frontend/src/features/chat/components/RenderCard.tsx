import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useId, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import { Button } from '@/shared/ui/button'
import { statusOf } from '@/shared/lib/status'
import type { SourceState } from '@/api/sourceRender'
import { hasPendingSourceRender, settlePendingSourceRender } from '@/api/sourceRender'
import type { FilmRenderResult } from '@/api/workflowContext'
import { notifyProjectRendered } from '@/features/project/services/projectRenderEvents'
import { downloadDeliverable, exportFileName } from '@/features/workbench/hooks/stage/useWorkbenchExport'
import {
  CHECK_ITEM_LABEL, checksSummary, checksWarning, describeFailure, missingReasons, renderMeta,
  type RenderOutcome, type RequirementChecks,
} from '@/features/chat/model/creationTurn'
import '@/features/chat/styles/components/render-card.css'

/**
 * 成片卡：挂在产生出片结论的那一轮回复底部。
 *
 * <p>三种结论各说各的事实：出片 → 能播的视频 + 版本/时长/尺寸 + 去工作台；
 * 只改工作稿 → 说清随后出过哪一版、还是确实还没出片（判定不了就不下结论）；失败 → 明说没出片与原因。不画进度条、不编造版本号。</p>
 *
 * <p>{@code variant="compact"}（工作台对话）：出片只占一行，播放交给监视器，不在对话里再放一套播放器。
 * 对话页用默认的 {@code full}。</p>
 */
export function RenderCard({ projectId, outcome, onOpenWorkbench, variant = 'full', onPlay, onCompare, onRetry, allowRenderDraft = false, shippedIn, latest = false }: {
  projectId: string | null | undefined
  outcome: RenderOutcome
  /** 有项目工作台可去时传入 */
  onOpenWorkbench?: () => void
  variant?: 'full' | 'compact'
  /** compact：让监视器播放这一版 */
  onPlay?: () => void
  /** compact：与上一版对比；没有上一版时不传 */
  onCompare?: () => void
  /** 失败：重新出片（把这一轮的原话再发一次）。只有最后一轮、且没有任务在跑时才传 */
  onRetry?: () => void
  /** 仅当前会话最后一轮修改完成后开放出片；提交仍由服务端校验项目版本与源码指纹。 */
  allowRenderDraft?: boolean
  /** 这一轮之后紧接着出的那一版（shippedInVersion 的结果）：有 = 随后已出片 vN；null = 确知之后没出过片；不传 = 无从判断，不说「还没出片」 */
  shippedIn?: { revision: number } | null
  /** compact：这一版就是当前最新版本 */
  latest?: boolean
}) {
  if (outcome.kind === 'rendered') {
    const src = projectId ? studioHttpApi().artifacts.contentUrl(projectId, outcome.artifactPath) : ''
    if (variant === 'compact') {
      const meta = renderMeta(outcome)
      const length = outcome.fps && outcome.fps > 0 && outcome.durationInFrames
        ? `${(outcome.durationInFrames / outcome.fps).toFixed(1)} 秒` : null
      const strip = (
        <section className="rc rc-compact" data-kind="rendered" aria-label="本轮成片">
          {src ? <PosterVideo src={src} thumb /> : null}
          <span className="rc-meta" title={meta}>
            <b className="rc-title">{typeof outcome.version === 'number' ? `成片 v${outcome.version}` : '已出片'}</b>
            {length ? <span className="rc-length">{length}</span> : null}
          </span>
          {latest ? <span className="rc-latest">最新</span> : null}
          <span className="rc-actions">
            {onPlay ? <Button size="xs" variant="ghost" className="rc-play" onClick={onPlay}>播放此版</Button> : null}
            {onCompare ? <Button size="xs" variant="ghost" onClick={onCompare}>对比上一版</Button> : null}
          </span>
        </section>
      )
      if (!outcome.checks) return strip
      return (
        <div className="rc-stack">
          {strip}
          <ChecksLine checks={outcome.checks} compact />
        </div>
      )
    }
    const meta = renderMeta(outcome)
    return (
      <section className="rc" data-kind="rendered" aria-label="本轮成片">
        {src ? <PosterVideo src={src} /> : null}
        <div className="rc-foot">
          <span className="rc-meta">{meta || '已出片'}</span>
          <span className="rc-actions">
            {onOpenWorkbench ? <Button size="xs" variant="ghost" onClick={onOpenWorkbench}>在工作台打开</Button> : null}
            {projectId ? <DownloadVideo projectId={projectId} outcome={outcome} /> : null}
          </span>
        </div>
        {outcome.checks ? <ChecksLine checks={outcome.checks} /> : null}
      </section>
    )
  }
  if (outcome.kind === 'edited') {
    if (projectId && allowRenderDraft) {
      return <DraftDelivery key={projectId} projectId={projectId} onOpenWorkbench={onOpenWorkbench} variant={variant} />
    }
    /* 历史修改轮与工作台对话同一判定（shippedInVersion）：之后出过片只说「随后已出片 vN」，不担保那一版含这一轮的全部改动；
       确知没出过才说「还没出片」；版本没读到等无从判断时只说改了工作稿，不下结论 */
    const editedText = shippedIn ? `已改工作稿，随后已出片 v${shippedIn.revision}` : shippedIn === null ? '已改工作稿，还没出片' : '已改工作稿'
    return (
      <section className="rc rc-inline" data-kind="edited" data-shipped={shippedIn ? 'true' : undefined} data-variant={variant} aria-label="本轮结果">
        <div className="rc-foot">
          <span className="rc-meta">
            <i className="fm-dot" data-s={shippedIn ? 'done' : 'idle'} aria-hidden="true" />
            <span>{editedText}</span>
          </span>
          {shippedIn && onPlay && <Button size="xs" variant="ghost" className="rc-inline-btn" onClick={onPlay}>播放此版</Button>}
          {onOpenWorkbench ? <Button size="xs" variant="ghost" className="rc-inline-btn" onClick={onOpenWorkbench}>在工作台查看</Button> : null}
        </div>
      </section>
    )
  }
  /* 按真实原因说：超时 / 渲染失败 / 启动失败 / 后台重启，原文只放在悬停提示里。
     用户主动停止属于正常操作，不在消息下方再挂「你停止了这一轮」提示行；重试入口收口到输入框发送按钮。 */
  const failure = describeFailure(outcome.reason, outcome.errorCode, outcome.draftKept)
  if (failure.kind === 'stopped') return null
  return (
    <div className="rc-stack">
      <section className="rc rc-inline" data-kind="failed" data-failure={failure.kind} data-variant={variant} aria-label="本轮结果" role="status">
        <div className="rc-foot">
          <span className="rc-meta" title={failure.raw && failure.raw !== failure.text ? failure.raw : undefined}>
            <i className="fm-dot" data-s="failed" aria-hidden="true" />
            <span>{failure.text}</span>
          </span>
          {onRetry ? <Button size="xs" variant="ghost" className="rc-inline-btn" onClick={onRetry}>{failure.retryLabel}</Button> : null}
        </div>
      </section>
      {projectId && outcome.draftKept && allowRenderDraft ?
        <DraftDelivery key={projectId} projectId={projectId} onOpenWorkbench={onOpenWorkbench} variant={variant} kept /> : null}
    </div>
  )
}

function DownloadVideo({ projectId, outcome }: { projectId: string; outcome: Extract<RenderOutcome, { kind: 'rendered' }> }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const downloading = useRef(false)
  const download = async () => {
    if (downloading.current) return
    downloading.current = true
    setBusy(true)
    setNote('')
    try {
      const api = studioHttpApi()
      const project = await api.projects.get(projectId)
      const filename = exportFileName(project.name, outcome.version ?? 0, outcome.artifactPath)
      const result = await downloadDeliverable({ file: api.artifacts.contentUrl(projectId, outcome.artifactPath), name: filename, revision: outcome.version ?? 0 }, filename)
      if (!result.notified) setNote(result.message)
    } catch (e) {
      setNote(`导出失败：${e instanceof Error ? e.message : String(e)}`)
    } finally { downloading.current = false; setBusy(false) }
  }
  return <span className="rc-download">
    <Button size="xs" variant="ghost" disabled={busy} onClick={() => void download()}>{busy ? '正在获取文件…' : `导出${outcome.version == null ? '' : ` v${outcome.version}`}`}</Button>
    {note ? <span className="rc-download-note" role="status">{note}</span> : null}
  </span>
}

/** 完整对话中的当前工作稿出片入口，与工作台共用有基线校验、可重连的渲染客户端。 */
function DraftDelivery({ projectId, onOpenWorkbench, kept = false, variant = 'full' }: { projectId: string; onOpenWorkbench?: () => void; kept?: boolean; variant?: 'full' | 'compact' }) {
  const [source, setSource] = useState<SourceState | null>(null)
  const [result, setResult] = useState<FilmRenderResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [readAttempt, setReadAttempt] = useState(0)
  const submitting = useRef(false)
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = () => {
      if (document.hidden) { timer = setTimeout(read, 5000); return }
      const api = studioHttpApi()
      setError('')
      void settlePendingSourceRender(api.http, projectId)
        .then(() => api.http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`))
        .then(state => {
          if (!active || state.projectId !== projectId) return
          setSource(state)
          if (state.operationBusy) timer = setTimeout(read, 5000)
        })
        .catch(e => { if (active) setError(`工作稿状态未能读取：${e instanceof Error ? e.message : String(e)}`) })
    }
    read()
    return () => { active = false; clearTimeout(timer) }
  }, [projectId, readAttempt])
  const render = async () => {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')
    try {
      const current = await studioHttpApi().http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
      if (current.projectId !== projectId) throw new Error('工作稿状态不属于当前项目')
      setSource(current)
      if (current.status === 'clean' && current.artifactPath) {
        await settlePendingSourceRender(studioHttpApi().http, projectId)
        return
      }
      const rendered = await studioHttpApi().workflowContext.renderFilm(projectId)
      const latest = await studioHttpApi().http.get<SourceState>(`/projects/${encodeURIComponent(projectId)}/source/state`)
      setSource(latest)
      if (latest.projectId === projectId && latest.status === 'clean' && latest.artifactPath === rendered.artifactPath) setResult(rendered)
      else setError(`已出片 v${rendered.version}，当前工作稿还有新改动，可以再次出片`)
      notifyProjectRendered(projectId, rendered.version)
    } catch (e) { setError(`本次未出片，工作稿仍保留：${e instanceof Error ? e.message : String(e)}`) }
    finally { submitting.current = false; setBusy(false) }
  }
  if (result) return <RenderCard projectId={projectId} outcome={{ kind: 'rendered', ...result }} onOpenWorkbench={onOpenWorkbench} variant={variant} />
  const clean = source?.status === 'clean' && source.artifactPath
  const reconnect = hasPendingSourceRender(projectId)
  return <section className="rc rc-inline" data-kind="edited" data-variant={variant} aria-label="当前工作稿出片">
    <div className="rc-foot">
      <span className="rc-meta" role="status">
        <i className="fm-dot" data-s={busy ? 'running' : clean ? 'done' : 'idle'} aria-hidden="true" />
        <span>{busy ? '正在出片，完成后可播放和导出' : !source ? error ? '工作稿状态暂未确认' : '正在核对工作稿状态' : clean ? `当前工作稿已出片 v${source.version}` : kept ? '工作稿已保留，可尝试出片' : '工作稿有改动，尚未出片'}</span>
      </span>
      <span className="rc-inline-actions">
        {!source && error ? <Button size="xs" variant="outline" onClick={() => setReadAttempt(n => n + 1)}>重新读取</Button>
          : !clean ? <Button size="xs" variant="secondary" disabled={busy || (!source && !reconnect) || Boolean(source?.operationBusy && !reconnect)} onClick={() => void render()}>{busy ? '出片中…' : reconnect ? '接回出片任务' : !source ? '正在读取…' : error ? '重试出片' : kept ? '从保留稿出片' : '出片生成新版本'}</Button> : null}
        {clean ? <DownloadVideo projectId={projectId} outcome={{ kind: 'rendered', version: source.version, artifactPath: source.artifactPath! }} /> : null}
        {onOpenWorkbench ? <Button size="xs" variant="ghost" className="rc-inline-btn" onClick={onOpenWorkbench}>在工作台查看</Button> : null}
      </span>
    </div>
    {error ? <NoticeBanner tone="error" title={error} /> : null}
  </section>
}

/** 封面取片中约 40% 处的位置（片头常是淡入的全黑） */
const POSTER_AT = 0.4

/**
 * 成片视频：未播放时停在一帧有代表性的画面上，第一次播放从头开始。
 *
 * <p>仍是原生 video 控件，不另做播放器：加载元数据后跳到 {@link POSTER_AT} 处当封面；
 * 用户第一次点播放（且还停在封面那一帧）时回到 0 再播。之后的拖动、暂停都不再干预。
 * {@code thumb}：紧凑条里的缩略图，只取封面帧，无控件、不可播放。</p>
 */
function PosterVideo({ src, thumb = false }: { src: string; thumb?: boolean }) {
  const posterAt = useRef<number | null>(null)
  const played = useRef(false)
  return (
    <video
      className={thumb ? 'rc-thumb' : 'rc-video'}
      src={src}
      controls={!thumb}
      muted={thumb}
      aria-hidden={thumb || undefined}
      tabIndex={thumb ? -1 : undefined}
      preload={thumb ? 'metadata' : 'auto'}
      playsInline
      onLoadedMetadata={(e) => {
        const v = e.currentTarget
        if (played.current || !Number.isFinite(v.duration) || v.duration <= 0) return
        posterAt.current = v.duration * POSTER_AT
        v.currentTime = posterAt.current
      }}
      onPlay={(e) => {
        const v = e.currentTarget
        if (played.current) return
        played.current = true
        if (posterAt.current !== null && Math.abs(v.currentTime - posterAt.current) < 0.05) v.currentTime = 0
      }}
    />
  )
}

/**
 * 需求核对行：一行小字 + 可展开的逐项清单（契约 §14）。
 *
 * <p>文字与规格按源码核对，画面检查只代表抽样；具体证据与状态以逐项说明为准。
 * 状态呈现走 status.ts（圆点旁必须带文字）。</p>
 */
function ChecksLine({ checks, compact = false }: { checks: RequirementChecks; compact?: boolean }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  const summary = checksSummary(checks)
  const style = statusOf(summary.status)
  /* 未满足项直接列白话原因，不用点开；比例低时再加一条醒目提示（RC11：「3/6」看不出片子有问题） */
  const warning = checksWarning(checks)
  const reasons = missingReasons(checks)
  return (
    <div className="rc-checks" data-s={summary.status} data-warn={warning ? 'true' : undefined} data-variant={compact ? 'compact' : 'full'}>
      {warning ? (
        <p className="rc-checks-warn" role="status">
          <i className="fm-dot" data-s="failed" aria-hidden="true" />
          <b>{warning}</b>
          <span>可以直接回复让它补上下面这些</span>
        </p>
      ) : null}
      <div className="rc-checks-line">
        <i className="fm-dot" data-s={style.s} aria-hidden="true" />
        <span className="rc-checks-text" title={summary.text}>{summary.text}</span>
        <Button size="xs" variant="ghost" aria-expanded={open} aria-controls={listId} onClick={() => setOpen((v) => !v)}>
          {open ? '收起' : '查看全部'}
        </Button>
      </div>
      {reasons.length > 0 ? (
        <ul className="rc-checks-missing" aria-label="没达到的要求">
          {reasons.map((r, i) => <li key={i}>{r}</li>)}
        </ul>
      ) : null}
      {open ? (
        <ul id={listId} className="rc-checks-list">
          {checks.items.map((item, index) => (
            <li key={`${item.kind}-${index}`} data-s={item.status}>
              <i className="fm-dot" data-s={item.status === 'passed' ? 'done' : item.status === 'missing' ? 'failed' : 'idle'} aria-hidden="true" />
              <span className="rc-checks-state">{CHECK_ITEM_LABEL[item.status]}</span>
              <span className="rc-checks-label">{item.label}</span>
              {item.detail ? <span className="rc-checks-detail">{item.detail}</span> : null}
            </li>
          ))}
          {checks.followUp ? <li className="rc-checks-note">出片前已按缺失项让 Agent 补过一轮</li> : null}
          <li className="rc-checks-note">文字与规格按工程核对；画面检查仅覆盖抽样，不代表检查过画面的每一帧</li>
        </ul>
      ) : null}
    </div>
  )
}
