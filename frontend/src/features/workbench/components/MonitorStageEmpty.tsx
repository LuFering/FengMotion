import { useEffect, useRef, useState } from 'react'
import { aspectOf, briefFormats, DEFAULT_PICTURE_SPEC, resizeSpec, sameSpec, specSummary, type PictureSpec } from '../model/briefFormat'
import { MenuSelect } from '@/shared/components/MenuSelect'
import { Input } from '@/shared/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover'
import { HintTooltip } from '@/shared/ui/tooltip'
import type { StageState } from '@/features/workbench/model/stageVisual'
import type { ActiveCreationLiveActivity } from '@/features/workbench/hooks/stage/useActiveCreation'
import { creationPhaseLabel } from '@/features/chat/model/creationTurn'
import { Button } from '@/shared/ui/button'
import { SemIcons, STATUS_ICONS, UiIcon } from '@/shared/icons/UiIcon'
import type { AwaitingSketch } from '@/features/workbench/hooks/stage/useAwaitingSketch'
import type { LivePreviewFailureNotice, PendingQuestionInfo, StageAvailabilityIssue } from '@/features/workbench/model/stageRecovery'

export interface ProgressFrameGalleryItem {
  key: string
  url: string
  caption: string
  shortLabel: string
}

function formatLiveAction(activity: ActiveCreationLiveActivity | null | undefined): string {
  if (!activity) return '正在制作第一份画面'
  if (activity.activeActivity === 'tool' && activity.activeToolName) {
    const name = activity.activeToolName.toLowerCase()
    if (name === 'read_image' || name === 'imageview' || name === 'view_image') return '正在审看生成的画面'
    if (name === 'write' || name === 'edit' || name === 'filechange' || name === 'apply_patch') return '正在编写工程源码'
    if (name === 'read') return '正在读取文件'
    if (name === 'bash' || name === 'commandexecution' || name === 'shell') return '正在执行命令'
    if (name === 'web_search' || name === 'web_fetch' || name === 'websearch') return '正在检索参考资料'
    if (name === 'plan') return '正在制定执行计划'
    if (name === 'imagegeneration') return '正在生成视觉参考'
    return `正在调用 ${activity.activeToolName}`
  }
  if (activity.activeActivity === 'diagnostic') {
    const d = activity.activeDiagnosticDetail?.trim()
    return d ? (d.length > 48 ? `${d.slice(0, 48)}…` : d) : '模型连接波动，正在自动重试'
  }
  if (activity.activeActivity === 'thinking') return '正在思考'
  if (activity.activeActivity === 'text') return '正在回复'
  return creationPhaseLabel(activity.phase)
}

function formatToolHint(args: string | null | undefined): string | null {
  if (!args || !args.trim()) return null
  const oneLine = args.replace(/\s+/g, ' ').trim()
  return oneLine.length > 96 ? `${oneLine.slice(0, 96)}…` : oneLine
}

function formatElapsed(startedAt: number | null | undefined, nowMs: number): string | null {
  if (!startedAt || startedAt <= 0) return null
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000))
  const mm = Math.floor(secs / 60)
  const ss = String(secs % 60).padStart(2, '0')
  return `${mm}:${ss}`
}

/**
 * 监看画面区的空状态与制作中实时状态。
 * 制作中有过程画面时铺满展示并附胶片切换条；尚未出图时实时显示 Agent 的当前动作、步数、耗时与最新阶段说明，
 * 避免制作期间画面区完全静止。
 */
export function MonitorStageEmpty({ framing, stage, realRunning, progressFrame, progressFrames, liveActivity, runStartedAt, awaitingSketch = null, onChooseSketch, onOtherDirection, availability = null, onRetryAvailability, livePreviewFailure = null, liveStarting = false, onReconnectLive, pendingQuestion = null, onAnswerQuestion, onRealRender, realRenderBusy, renderBlockedReason = null }: {
  framing?: FramingOptions
  projectName: string
  stage: StageState
  /** 真实任务在跑（与工作流演示状态分开）：驱动画面与标题 */
  realRunning?: boolean
  /** 制作中 Agent 最近一次自检/过程帧（N-FE-B）：有就铺进画面区，制作时也能看到画面 */
  progressFrame?: { url: string; caption: string } | null
  /** 制作中本轮产出的过程画廊（最新在前）：超过 1 张时底部提供胶片缩略切换 */
  progressFrames?: ProgressFrameGalleryItem[]
  /** 制作中的实时 SSE 活动摘要 */
  liveActivity?: ActiveCreationLiveActivity | null
  /** 制作开跑时间（毫秒） */
  runStartedAt?: number | null
  /** 上一轮停在「等你确认」的样图：画面区直接放大它，不再写「等待你补充制作要求」 */
  awaitingSketch?: AwaitingSketch | null
  /** 「用这个方向」：与对话里样帧卡同一条消息 */
  onChooseSketch?: (sketch: AwaitingSketch) => void
  /** 「换一个方向」：把输入框聚焦，让用户说想怎么改 */
  onOtherDirection?: () => void
  /** 服务断开或历史/版本读取失败：显式恢复态，绝不伪装成空项目 */
  availability?: StageAvailabilityIssue | null
  onRetryAvailability?: () => void
  /** 工作稿存在、尚无成片且实时预览启动失败时的恢复态 */
  livePreviewFailure?: LivePreviewFailureNotice | null
  /** 工作稿存在、尚无成片且实时预览正在启动 */
  liveStarting?: boolean
  onReconnectLive?: () => void
  /** 当前会话末尾存在尚未作答的 AI 提问表单 */
  pendingQuestion?: PendingQuestionInfo | null
  onAnswerQuestion?: () => void
  /* 以下参数保留在签名里，调用方继续按原形状传参 */
  brief?: string
  correctionCount?: number
  onDiscuss?: () => void
  onOpenExecution?: () => void
  onEdit?: () => void
  onRealRender?: () => void
  realRenderBusy?: boolean
  /** 技能工作流的步骤还没走到能出片的那一步：这时「直接生成成片」也会被拦下，先说明原因并禁用 */
  renderBlockedReason?: string | null
  renderTargetLabel?: string
}) {
  const running = Boolean(realRunning) || stage.lastRunStatus === 'running'
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!running || !runStartedAt) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running, runStartedAt])

  const actionText = formatLiveAction(liveActivity)
  const elapsed = formatElapsed(runStartedAt, nowMs)
  const stepParts: string[] = []
  if (liveActivity && liveActivity.toolCount > 0) stepParts.push(`已执行 ${liveActivity.toolCount} 步操作`)
  if (liveActivity && liveActivity.reasoningCount > 0) stepParts.push(`${liveActivity.reasoningCount} 段思考`)
  if (elapsed) stepParts.push(`已运行 ${elapsed}`)
  const toolHint = liveActivity?.activeActivity === 'tool' ? formatToolHint(liveActivity.activeToolArgs) : null

  if (running && progressFrame) {
    /* 动作、步数、耗时都在画面上方的状态行里，画面角标只说这是哪一张图 */
    return <ProgressFrameStage frame={progressFrame} frames={progressFrames ?? []} liveBadge={null} />
  }

  if (!running && awaitingSketch) {
    return (
      <div className="wb-preflight wb-studio-preflight" aria-live="polite">
        <div className="wb-awaiting-stage">
          {/* 决定行在上：状态、方向名、两个动作同一行；画面本身不再压按钮，也不铺黑底 */}
          <div className="wb-awaiting-head">
            <span className="wb-awaiting-pill">
              <span className="fm-dot" data-s="waiting" aria-hidden="true" />
              待你确认
            </span>
            <span className="wb-awaiting-title">{awaitingSketch.label}</span>
            {awaitingSketch.description ? <span className="wb-awaiting-desc">{awaitingSketch.description}</span> : null}
            <span className="wb-awaiting-actions">
              {onOtherDirection ? <Button size="sm" variant="ghost" onClick={onOtherDirection}>换一个方向</Button> : null}
              {onChooseSketch ? <Button size="sm" onClick={() => onChooseSketch(awaitingSketch)}>用这个方向</Button> : null}
            </span>
          </div>
          <div className="wb-awaiting-frame">
            <img src={awaitingSketch.url} alt={`等待确认的样图：${awaitingSketch.label}`} draggable={false} />
          </div>
        </div>
      </div>
    )
  }

  if (!running && availability) {
    return (
      <div className="wb-preflight wb-studio-preflight" role="alert" aria-live="assertive">
        <div className="wb-waiting-stage">
          <div className="wb-waiting-content wb-state-card">
            <span className="wb-waiting-symbol" data-tone="error" aria-hidden="true">
              <UiIcon icon={SemIcons.error} size="lg" />
            </span>
            <h2>{availability.title}</h2>
            <p className="wb-waiting-desc">{availability.detail}</p>
            {onRetryAvailability && (
              <div className="wb-state-actions">
                <Button className="wb-start-brief" size="sm" onClick={onRetryAvailability}>
                  <UiIcon icon={SemIcons.refresh} size="sm" />{availability.actionLabel}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>
    )
  }

  const renderBlocked = renderBlockedReason?.trim() || ''
  if (!running && livePreviewFailure && !livePreviewFailure.hasFilm) {
    return (
      <div className="wb-preflight wb-studio-preflight" role="alert" aria-live="polite">
        <div className="wb-waiting-stage">
          <div className="wb-waiting-content wb-state-card">
            <span className="wb-waiting-symbol" data-tone="error" aria-hidden="true">
              <UiIcon icon={SemIcons.error} size="lg" />
            </span>
            <h2>{livePreviewFailure.title}</h2>
            <p className="wb-waiting-desc">
              {livePreviewFailure.detail} · {livePreviewFailure.note}{renderBlocked ? ` · ${renderBlocked}` : ''}
            </p>
            <div className="wb-state-actions">
              {onReconnectLive && (
                <Button size="sm" variant="secondary" onClick={onReconnectLive}>
                  <UiIcon icon={SemIcons.refresh} size="sm" />重启预览
                </Button>
              )}
              {livePreviewFailure.dirty && onRealRender && (
                <Button size="sm" disabled={realRenderBusy || Boolean(renderBlocked)} onClick={onRealRender}>
                  <UiIcon icon={SemIcons.download} size="sm" />{realRenderBusy ? '正在出片…' : '直接生成成片'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    )
  }

  if (!running && liveStarting) {
    return (
      <div className="wb-preflight wb-studio-preflight" aria-live="polite">
        <div className="wb-waiting-stage" data-running="true">
          <div className="wb-waiting-content wb-running-card">
            <span className="wb-running-badge" data-tone="running">
              <UiIcon icon={STATUS_ICONS.running} size="xs" />
              <span>正在启动实时预览…</span>
            </span>
            <span className="wb-waiting-symbol" data-tone="running" aria-hidden="true">
              <UiIcon icon={SemIcons.film} size="lg" />
            </span>
            <h2>正在准备实时画面</h2>
            <p className="wb-waiting-desc">工作稿源码已就绪，稍候即可在画布中直接播放和调整。</p>
          </div>
        </div>
      </div>
    )
  }

  if (!running && pendingQuestion) {
    return (
      <div className="wb-preflight wb-studio-preflight" aria-live="polite">
        <div className="wb-waiting-stage">
          <div className="wb-question-card">
            <span className="wb-question-pill">
              <span className="fm-dot" data-s="waiting" aria-hidden="true" />
              等待你的确认
            </span>
            <h2>{pendingQuestion.title}</h2>
            <p>在右侧完成选择后，AI 会继续制作。</p>
            {(onAnswerQuestion || onOtherDirection) && (
              <Button type="button" variant="secondary" size="sm" className="wb-question-cta" onClick={onAnswerQuestion ?? onOtherDirection}>
                <UiIcon icon={SemIcons.chat} size="sm" />
                <span>去回答</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const runningTitle = realRunning ? actionText : '正在执行项目工作流'
  const waiting = !running && stage.lastRunStatus === 'awaiting_info'
  const title = running ? runningTitle
    : waiting ? '查看对话中的回复'
      : stage.lastRunStatus === 'failed' ? '制作遇到了问题'
        : stage.lastRunStatus === 'cancelled' ? '已暂停这次制作'
          : '等待首版画面'
  const starting = !running && !waiting && stage.lastRunStatus !== 'failed' && stage.lastRunStatus !== 'cancelled'
  if (starting && framing) return <FramingPreview key={framing.key} framing={framing} onWrite={onOtherDirection} />

  if (running) {
    const isDiagnostic = Boolean(realRunning && liveActivity?.activeActivity === 'diagnostic')
    return (
      <div className="wb-preflight wb-studio-preflight" aria-live="polite">
        <div className="wb-waiting-stage" data-running="true">
          <div className="wb-waiting-content wb-running-card">
            {realRunning ? (
              <span className="wb-running-badge" data-tone={isDiagnostic ? 'warn' : 'running'}>
                <UiIcon icon={isDiagnostic ? SemIcons.warning : STATUS_ICONS.running} size="xs" />
                <span>{isDiagnostic ? '连接波动 · 自动重试中' : '实时同步中'}</span>
              </span>
            ) : null}
            <span className="wb-waiting-symbol" data-tone={isDiagnostic ? 'warn' : 'running'} aria-hidden="true">
              <UiIcon icon={STATUS_ICONS.running} size="lg" />
            </span>
            <h2>{title}</h2>
            {realRunning && liveActivity?.latestNarration ? (
              <p className="wb-live-narration">{liveActivity.latestNarration}</p>
            ) : (
              <p className="wb-waiting-desc">
                画面生成后在这里播放，制作中产出的样图与自检帧也会实时显示。
              </p>
            )}
            {realRunning && stepParts.length > 0 ? (
              <div className="wb-live-metrics" aria-label="当前任务进度统计">
                {stepParts.map((part) => (
                  <span key={part} className="wb-live-metric">{part}</span>
                ))}
              </div>
            ) : null}
            {realRunning && toolHint ? (
              <div className="wb-live-tool-hint" title={`${liveActivity?.activeToolName}: ${toolHint}`}>
                <UiIcon icon={SemIcons.terminal} size="xs" />
                <code>{liveActivity?.activeToolName}: {toolHint}</code>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    )
  }

  const idleTone = stage.lastRunStatus === 'failed' ? 'error' : waiting ? 'warn' : 'neutral'
  const idleIcon = stage.lastRunStatus === 'failed'
    ? SemIcons.error
    : waiting
      ? SemIcons.chat
      : stage.lastRunStatus === 'cancelled'
        ? SemIcons.stop
        : SemIcons.film

  // 通用空态也应解释出片被工作流步骤阻塞的原因。
  const blockedNote = !running && renderBlocked ? <p className="wb-waiting-desc" role="status">{renderBlocked}</p> : null

  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className="wb-waiting-stage" data-starting={starting || undefined}>
        <div className="wb-waiting-content wb-state-card">
          {starting ? (
            <div className="wb-first-frame" aria-hidden="true">
              <UiIcon icon={SemIcons.film} size="md" />
            </div>
          ) : (
            <span className="wb-waiting-symbol" data-tone={idleTone} aria-hidden="true">
              <UiIcon icon={idleIcon} size="lg" />
            </span>
          )}
          <h2>{title}</h2>
          <p className="wb-waiting-desc">
            {waiting
              ? '可以继续讨论，或补充下一步的制作要求。'
              : stage.lastRunStatus === 'failed'
                ? '在对话中查看失败原因，调整要求后重试。'
                : stage.lastRunStatus === 'cancelled'
                  ? '在对话中查看已保留的制作过程，再决定如何继续。'
                  : '写下制作要求，生成后就能在这里预览和剪辑。'}
          </p>
          {blockedNote}
          {!starting && onOtherDirection && (
            <div className="wb-state-actions">
              <Button className="wb-start-brief" size="sm" onClick={onOtherDirection}>
                <UiIcon icon={SemIcons.edit} size="sm" />{waiting ? '查看回复' : '返回对话'}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * 制作中的实时画面区：默认跟随最新一帧（风格样图 / 角色自检 / 场景样图 / 自检帧），
 * 本轮产出多张时底部显示轻量胶片条，可随时点选查看任意已生成样图而不打断制作。
 */
function ProgressFrameStage({ frame, frames, liveBadge }: {
  frame: { url: string; caption: string }
  frames: ProgressFrameGalleryItem[]
  liveBadge?: string | null
}) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const pickedIndex = selectedKey ? frames.findIndex((item) => item.key === selectedKey) : -1
  const picked = pickedIndex >= 0 ? frames[pickedIndex] : null
  const active = picked ? { url: picked.url, caption: picked.caption } : frame
  const hasStrip = frames.length > 1
  const activeIndex = picked ? pickedIndex : 0
  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className={`wb-waiting-stage wb-progress-stage${hasStrip ? ' has-strip' : ''}`}>
        <div className="wb-progress-viewport">
          <img className="wb-progress-frame" src={active.url} alt={`制作中的画面：${active.caption}`} draggable={false} />
        </div>
        <div className="wb-progress-bar">
          <span className="wb-progress-caption" data-viewing={picked ? 'history' : 'latest'}>
            <span className={picked ? 'fm-dot' : 'wb-live-dot'} data-s={picked ? 'idle' : 'running'} aria-hidden="true" />
            <span className="wb-progress-caption-text">
              {picked ? active.caption : `最新 · ${active.caption}`}
              {liveBadge ? ` · ${liveBadge}` : ''}
            </span>
            {hasStrip ? (
              <span className="wb-progress-counter">{activeIndex + 1} / {frames.length}</span>
            ) : null}
          </span>
          {picked ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="wb-progress-latest-btn"
              onClick={() => setSelectedKey(null)}
            >
              回到最新
            </Button>
          ) : null}
        </div>
        {hasStrip ? (
          <div className="wb-progress-strip" role="listbox" aria-label="本轮已生成过程画面">
            {frames.map((item, idx) => {
              const isSelected = picked ? item.key === picked.key : idx === 0
              return (
                <Button
                  key={item.key}
                  type="button"
                  variant="ghost"
                  size="xs"
                  role="option"
                  aria-selected={isSelected}
                  className="wb-progress-thumb"
                  onClick={() => setSelectedKey(idx === 0 ? null : item.key)}
                  title={item.caption}
                >
                  <span className="wb-progress-thumb-img">
                    <img src={item.url} alt="" draggable={false} />
                  </span>
                  <span className="wb-progress-thumb-name">{idx === 0 ? `最新 · ${item.shortLabel}` : item.shortLabel}</span>
                </Button>
              )
            })}
          </div>
        ) : null}
      </div>
    </div>
  )
}


export interface FramingOptions {
  key: string
  project: PictureSpec
  hasSettings: boolean

  showChat: boolean
  /** 保存项目画面规格；传入 null 表示恢复项目默认规格。 */
  onSave: (spec: PictureSpec | null) => Promise<boolean>
}

function FramingPreview({ framing, onWrite }: { framing: FramingOptions; onWrite?: () => void }) {
  const [guides, setGuides] = useState(true)
  const [open, setOpen] = useState(false)
  const [draftSpec, setDraftSpec] = useState<PictureSpec | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const revision = useRef(0)
  const lastAttempt = useRef<PictureSpec | null>(null)
  const durationTimerRef = useRef<number | null>(null)
  const savedTimerRef = useRef<number | null>(null)
  const { project } = framing
  const spec = draftSpec ?? project
  const ratio = spec.width / spec.height
  const format = aspectOf(spec)
  const isDefault = sameSpec(spec, DEFAULT_PICTURE_SPEC)
  const sizes = [720, 1080, 2160].map(edge => resizeSpec(spec, format ?? briefFormats[0], edge))
  const size = (s: PictureSpec) => `${s.width} × ${s.height}`
  if (!sizes.some(s => size(s) === size(spec))) sizes.unshift(spec)

  useEffect(() => () => {
    if (durationTimerRef.current !== null) window.clearTimeout(durationTimerRef.current)
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
  }, [])

  const commitSpec = (next: PictureSpec | null) => {
    if (durationTimerRef.current !== null) {
      window.clearTimeout(durationTimerRef.current)
      durationTimerRef.current = null
    }
    const attempt = ++revision.current
    lastAttempt.current = next
    setDraftSpec(next ?? DEFAULT_PICTURE_SPEC)
    setJustSaved(false)
    setSaving(true)
    setSaveError('')
    void framing.onSave(next).then(saved => {
      if (attempt !== revision.current) return
      if (!saved) throw new Error('项目未保存画面规格。')
      setDraftSpec(null)
      setJustSaved(true)
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current)
      savedTimerRef.current = window.setTimeout(() => setJustSaved(false), 1800)
    }).catch(cause => {
      if (attempt === revision.current) setSaveError(cause instanceof Error && cause.message || '画面规格保存失败。')
    }).finally(() => {
      if (attempt === revision.current) setSaving(false)
    })
  }

  const scheduleDurationSave = (next: PictureSpec) => {
    revision.current += 1
    setJustSaved(false)
    setSaveError('')
    setDraftSpec(next)
    if (durationTimerRef.current !== null) window.clearTimeout(durationTimerRef.current)
    durationTimerRef.current = window.setTimeout(() => {
      durationTimerRef.current = null
      commitSpec(next)
    }, 450)
  }

  const flushDurationSave = () => {
    if (durationTimerRef.current !== null && draftSpec) {
      commitSpec(draftSpec)
    }
  }

  const statusText = saving ? '保存中…'
    : saveError ? '保存失败'
      : justSaved ? '已保存'
        : ''

  return (
    <div className="wb-framing">
      <div className="wb-framing-stage">
        <div className="wb-framing-header">
          <span className="wb-framing-heading">
            <UiIcon icon={SemIcons.monitor} size="md" />
            <span>画面预览</span>
          </span>
          {!open && statusText && (
            <div className="wb-framing-save wb-spec-status" role="status" data-state={saveError ? 'error' : justSaved ? 'saved' : undefined}>
              {saveError ? (
                <Button type="button" variant="ghost" size="xs" onClick={() => commitSpec(lastAttempt.current)}>
                  <UiIcon icon={SemIcons.refresh} size="xs" />保存失败，重试
                </Button>
              ) : statusText}
            </div>
          )}
          <HintTooltip label={guides ? '隐藏构图与安全区辅助线' : '显示构图与安全区辅助线'} side="bottom" sideOffset={6}>
            <Button type="button" variant="ghost" size="xs" className="wb-framing-guide-btn" aria-pressed={guides} onClick={() => setGuides(!guides)}>
              <UiIcon icon={SemIcons.thirdsGuides} size="sm" />构图线
            </Button>
          </HintTooltip>
        </div>
        <div className="wb-framing-space">
          <div className="wb-framing-content">
            <div className="wb-framing-paper" data-guides={guides || undefined}
              style={{ aspectRatio: ratio, width: `min(100cqw, calc((100cqh - var(--framing-controls)) * ${ratio}))` }}>
              {guides && <i className="wb-framing-safe" aria-hidden="true" />}
              <div className="wb-framing-placeholder">
                <span className="wb-framing-mark" aria-hidden="true">
                  <span><UiIcon icon={SemIcons.play} size="lg" /></span>
                </span>
                <span className="wb-framing-title">工作稿将在这里预览</span>
                {onWrite && (
                  <Button type="button" variant="ghost" size="sm" className="wb-write-brief" onClick={onWrite}>
                    {framing.showChat ? '打开对话' : '描述想法'}
                    <UiIcon icon={SemIcons.chevronRight} size="sm" />
                  </Button>
                )}
              </div>
            </div>
            <div className="wb-framing-tools">
              <div className="wb-framing-formats" role="group" aria-label="画幅比例">
                {briefFormats.map(option => (
                  <Button type="button" key={option.ratio} size="sm" variant="ghost" aria-pressed={format === option}
                    aria-label={option.label + ' ' + option.ratio} disabled={saving}
                    onClick={() => { if (format !== option) commitSpec(resizeSpec(spec, option)) }}>
                    <i aria-hidden="true" style={{ aspectRatio: option.width / option.height }} />
                    <span>{option.label}</span>{option.ratio}
                  </Button>
                ))}
              </div>
              <Popover open={open} onOpenChange={nextOpen => {
                if (!nextOpen) flushDurationSave()
                setOpen(nextOpen)
              }}>
                <PopoverTrigger asChild>
                  <Button type="button" variant="ghost" size="sm" className="wb-spec-trigger" aria-label="画面规格" aria-describedby="wb-current-picture-spec">
                    <UiIcon icon={SemIcons.sliders} size="sm" />
                    <span id="wb-current-picture-spec" className="wb-framing-spec">
                      {format && <span className="sr-only">{format.ratio} · </span>}{specSummary(spec)}
                    </span>
                    <UiIcon icon={SemIcons.chevronDown} size="xs" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent side="top" align="end" sideOffset={8} className="wb-picture-spec" aria-label="画面规格">
                  <div className="wb-spec-body">
                    <div className="wb-spec-head">
                      <strong>画面规格</strong>
                      {statusText ? (
                        <span className="wb-spec-status" data-state={saveError ? 'error' : justSaved ? 'saved' : undefined}>
                          {statusText}
                        </span>
                      ) : null}
                    </div>
                    <div className="wb-spec-row">分辨率
                      <MenuSelect label="" field ariaLabel="分辨率" value={size(spec)} disabled={!format}
                        options={sizes.map(s => ({ value: size(s), label: size(s) }))}
                        onChange={value => {
                          const next = sizes.find(s => size(s) === value)
                          if (next) commitSpec(next)
                        }} />
                    </div>
                    <div className="wb-spec-row">帧率
                      <MenuSelect label="" field ariaLabel="帧率" value={String(spec.fps)}
                        options={[...new Set([24, 25, 30, 50, 60, spec.fps])].sort((a,b) => a-b).map(fps => ({ value: String(fps), label: fps + ' fps' }))}
                        onChange={value => commitSpec({ ...spec, fps: Number(value) })} />
                    </div>
                    <label className="wb-spec-row">时长（秒）
                      <Input type="number" min="0.001" step="0.001" placeholder="不限" value={spec.targetDurationMs / 1000 || ''}
                        onChange={event => {
                          const raw = event.target.valueAsNumber
                          const targetDurationMs = Number.isFinite(raw) && raw > 0 ? Math.round(raw * 1000) : 0
                          scheduleDurationSave({ ...spec, targetDurationMs })
                        }}
                        onBlur={flushDurationSave}
                        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); flushDurationSave() } }} />
                    </label>
                    {saveError ? (
                      <p className="wb-spec-error" role="alert">{saveError} 草稿已保留。
                        <Button type="button" variant="ghost" size="sm" onClick={() => commitSpec(lastAttempt.current)}>重试保存</Button>
                      </p>
                    ) : (
                      <p>自动保存到当前项目设置，制作时生效，不会写入对话内容。</p>
                    )}
                    <div className="wb-spec-actions">
                      <Button type="button" variant="ghost" size="sm" disabled={isDefault || saving}
                        onClick={() => commitSpec(null)}>
                        恢复默认
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => { flushDurationSave(); setOpen(false) }}>
                        完成
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
