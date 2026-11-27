import { useId, useRef, useState } from 'react'
import { studioHttpApi } from '@/api'
import { Button } from '@/shared/ui/button'
import { statusOf } from '@/shared/lib/status'
import {
  CHECK_ITEM_LABEL, checksSummary, checksWarning, describeFailure, missingReasons, renderMeta,
  type RenderOutcome, type RequirementChecks,
} from '@/features/chat/model/creationTurn'
import '@/features/chat/styles/components/render-card.css'

/**
 * 成片卡：挂在产生出片结论的那一轮回复底部。
 *
 * <p>三种结论各说各的事实：出片 → 能播的视频 + 版本/时长/尺寸 + 去工作台；
 * 只改工作稿 → 明说还没出片；失败 → 明说没出片与原因。不画进度条、不编造版本号。</p>
 *
 * <p>{@code variant="compact"}（工作台左栏）：出片只占一行 —— 小缩略图 +「v3 · 0:05」+「在右侧播放」
 * （+ 有上一版时「对比上一版」），播放交给右侧监视器，不在对话里再放一套播放器。
 * 对话页用默认的 {@code full}。</p>
 */
export function RenderCard({ projectId, outcome, onOpenWorkbench, variant = 'full', onPlay, onCompare, onRetry }: {
  projectId: string | null | undefined
  outcome: RenderOutcome
  /** 有项目工作台可去时传入 */
  onOpenWorkbench?: () => void
  variant?: 'full' | 'compact'
  /** compact：让右侧监视器播放这一版 */
  onPlay?: () => void
  /** compact：与上一版对比；没有上一版时不传 */
  onCompare?: () => void
  /** 失败：重新出片（把这一轮的原话再发一次）。只有最后一轮、且没有任务在跑时才传 */
  onRetry?: () => void
}) {
  if (outcome.kind === 'rendered') {
    const src = projectId ? studioHttpApi().artifacts.contentUrl(projectId, outcome.artifactPath) : ''
    if (variant === 'compact') {
      const meta = renderMeta({ version: outcome.version, durationInFrames: outcome.durationInFrames, fps: outcome.fps })
      const strip = (
        <section className="rc rc-compact" data-kind="rendered" aria-label="本轮成片">
          {src ? <PosterVideo src={src} thumb /> : null}
          <span className="rc-meta">{meta || '已出片'}</span>
          <span className="rc-actions">
            {onPlay ? <Button size="xs" variant="ghost" onClick={onPlay}>在右侧播放</Button> : null}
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
          {onOpenWorkbench ? <Button size="xs" variant="ghost" onClick={onOpenWorkbench}>在工作台打开</Button> : null}
        </div>
        {outcome.checks ? <ChecksLine checks={outcome.checks} /> : null}
      </section>
    )
  }
  if (outcome.kind === 'edited') {
    return (
      <section className="rc" data-kind="edited" data-variant={variant} aria-label="本轮结果">
        <div className="rc-foot">
          <span className="rc-meta">已改工作稿，还没出片</span>
          {onOpenWorkbench ? <Button size="xs" variant="ghost" onClick={onOpenWorkbench}>在工作台查看</Button> : null}
        </div>
      </section>
    )
  }
  /* 按真实原因说：超时 / 渲染失败 / 启动失败 / 后台重启 / 自己停的，原文只放在悬停提示里 */
  const failure = describeFailure(outcome.reason, outcome.errorCode, outcome.draftKept)
  return (
    <section className="rc" data-kind="failed" data-failure={failure.kind} data-variant={variant} aria-label="本轮结果" role="status">
      <div className="rc-foot">
        <span className="rc-meta" title={failure.raw && failure.raw !== failure.text ? failure.raw : undefined}>这一轮没有出片：{failure.text}</span>
        {onRetry ? <Button size="xs" variant="ghost" onClick={onRetry}>{failure.retryLabel}</Button> : null}
      </div>
    </section>
  )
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
 * <p>只核对源码文字与合成规格，不代表检查过画面：「未找到」是源码里没有这串字。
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
          <li className="rc-checks-note">只核对源码里的文字与合成时长、画幅，不代表检查过画面</li>
        </ul>
      ) : null}
    </div>
  )
}
