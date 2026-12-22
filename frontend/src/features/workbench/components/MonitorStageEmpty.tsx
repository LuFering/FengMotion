import { useEffect, useState } from 'react'
import { briefFormats, type BriefFormat } from '../model/briefFormat'
import type { StageState } from '@/features/workbench/model/stageVisual'
import type { ActiveCreationLiveActivity } from '@/features/workbench/hooks/stage/useActiveCreation'
import { creationPhaseLabel } from '@/features/chat/model/creationTurn'
import { Button } from '@/shared/ui/button'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import type { AwaitingSketch } from '@/features/workbench/hooks/stage/useAwaitingSketch'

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
    if (name === 'read') return '正在读取技能与工程文件'
    if (name === 'bash' || name === 'commandexecution' || name === 'shell') return '正在运行分析或出图命令'
    if (name === 'web_search' || name === 'web_fetch' || name === 'websearch') return '正在检索参考资料'
    if (name === 'plan') return '正在制定执行计划'
    if (name === 'imagegeneration') return '正在生成视觉参考'
    return `正在调用 ${activity.activeToolName}`
  }
  if (activity.activeActivity === 'diagnostic') {
    const d = activity.activeDiagnosticDetail?.trim()
    return d ? (d.length > 48 ? `${d.slice(0, 48)}…` : d) : '模型连接波动，正在自动重试'
  }
  if (activity.activeActivity === 'thinking') return '正在规划构图与步骤'
  if (activity.activeActivity === 'text') return '正在整理阶段进展'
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
export function MonitorStageEmpty({ framing, projectName, stage, realRunning, progressFrame, progressFrames, liveActivity, runStartedAt, awaitingSketch = null, onChooseSketch, onOtherDirection }: {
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
  /* 以下参数保留在签名里，调用方继续按原形状传参（内容已不再渲染） */
  brief?: string
  correctionCount?: number
  onDiscuss?: () => void
  onOpenExecution?: () => void
  onEdit?: () => void
  onRealRender?: () => void
  realRenderBusy?: boolean
  renderTargetLabel?: string
}) {
  const running = Boolean(realRunning) || stage.lastRunStatus === 'running'
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!running || !runStartedAt) return
    setNowMs(Date.now())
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
            <span className="wb-awaiting-pill">待你确认</span>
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

  /* 真实任务在跑时用「正在制作」，演示执行时说明是演示 —— 两句话不能混成一句。 */
  const runningTitle = realRunning ? actionText : '正在制作第一份画面（演示）'
  const waiting = !running && stage.lastRunStatus === 'awaiting_info'
  const title = running ? runningTitle
    : waiting ? '等待你补充制作要求'
      : stage.lastRunStatus === 'failed' ? '制作遇到了问题'
        : stage.lastRunStatus === 'cancelled' ? '已暂停这次制作'
          : projectName
  const starting = !running && !waiting && stage.lastRunStatus !== 'failed' && stage.lastRunStatus !== 'cancelled'
  if (starting && framing) return <FramingPreview key={framing.key} framing={framing} projectName={projectName} onWrite={onOtherDirection} />
  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className="wb-waiting-stage" data-starting={starting || undefined}>
        {running && realRunning ? (
          <div className="wb-waiting-state">
            <span className="is-running wb-live-dot" aria-hidden="true" />
            <span>实时同步中{stepParts.length > 0 ? ` · ${stepParts.join(' · ')}` : ''}</span>
          </div>
        ) : null}
        <div className="wb-waiting-content flex flex-col items-center justify-center">
          {starting && <div className="wb-first-frame" aria-hidden="true">
            <UiIcon icon={SemIcons.film} size="md" />等待首版画面
          </div>}
          {!starting && !running && <span className="wb-waiting-symbol" aria-hidden="true"><UiIcon icon={SemIcons.film} size="xl" /></span>}
          <h2 className="text-base font-medium text-[var(--tx2)]">{title}</h2>
          {running && realRunning && liveActivity?.latestNarration ? (
            <p className="wb-live-narration">{liveActivity.latestNarration}</p>
          ) : (
            <p className="text-xs text-[var(--tx3)] mt-2 leading-relaxed">
              {waiting
                ? '在对话中回答 AI 的问题，或说说想怎么改。'
                : running
                ? '画面生成后在这里播放，制作中产出的样图与自检帧也会实时显示。'
                : stage.lastRunStatus === 'failed'
                ? '在对话中查看失败原因，调整要求后重试。'
                : stage.lastRunStatus === 'cancelled'
                ? '在对话中查看已保留的制作过程，再决定如何继续。'
                : '写下制作要求，生成后就能在这里预览和剪辑。'}
            </p>
          )}
          {!running && onOtherDirection && (
            <Button className="wb-start-brief" size="sm" onClick={onOtherDirection}>
              <UiIcon icon={SemIcons.edit} size="sm" />{waiting ? '补充制作要求' : '填写制作要求'}
            </Button>
          )}
          {running && realRunning && toolHint ? (
            <code className="wb-live-tool-hint" title={toolHint}>{liveActivity?.activeToolName}: {toolHint}</code>
          ) : null}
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
  const picked = selectedKey ? frames.find((item) => item.key === selectedKey) ?? null : null
  const active = picked ? { url: picked.url, caption: picked.caption } : frame
  const hasStrip = frames.length > 1
  return (
    <div className="wb-preflight wb-studio-preflight" aria-live="polite">
      <div className={`wb-waiting-stage wb-progress-stage${hasStrip ? ' has-strip' : ''}`}>
        <div className="wb-progress-viewport">
          <img className="wb-progress-frame" src={active.url} alt={`制作中的画面：${active.caption}`} draggable={false} />
          <span className="wb-progress-caption">
            <span className="wb-live-dot" aria-hidden="true" />
            {picked ? active.caption : `最新 · ${active.caption}`}
            {liveBadge ? ` · ${liveBadge}` : ''}
          </span>
        </div>
        {hasStrip ? (
          <div className="wb-progress-strip" role="listbox" aria-label="本轮已生成过程画面">
            {frames.map((item, idx) => {
              const isSelected = picked ? item.key === picked.key : idx === 0
              return (
                <button
                  key={item.key}
                  type="button"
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
                </button>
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
  selected?: BriefFormat
  onApply: (format: BriefFormat) => void
}

/** 新项目构图参考。仅显式加入草稿时写入画幅，切换预览不改变项目。 */
function FramingPreview({ framing, projectName, onWrite }: { framing: FramingOptions; projectName: string; onWrite?: () => void }) {
  const [format, setFormat] = useState<BriefFormat>(framing.selected ?? briefFormats[0])
  const [guides, setGuides] = useState(true)
  const applied = framing.selected === format
  const ratio = format.width / format.height
  return (
    <div className="wb-framing">
      <div className="wb-framing-header">
        <span><UiIcon icon={SemIcons.film} size="sm" />画幅预览</span>
        <Button type="button" variant="ghost" size="xs" aria-pressed={guides} onClick={() => setGuides(!guides)}>
          <UiIcon icon={SemIcons.grid} size="sm" />构图线
        </Button>
      </div>
      <div className="wb-framing-space">
        <div className="wb-framing-paper" data-guides={guides || undefined}
          style={{ aspectRatio: ratio, width: `min(100cqw, ${ratio * 100}cqh)` }}>
          <h2 title={projectName}>{projectName}</h2>
          <i className="wb-framing-corners" aria-hidden="true" />
          <span aria-live="polite">{format.label} · {format.ratio}</span>
        </div>
      </div>
      <div className="wb-framing-tools">
        <div className="wb-framing-formats" role="group" aria-label="预览画幅">
          {briefFormats.map(option => (
            <Button type="button" key={option.ratio} size="sm" variant="ghost" aria-pressed={format === option}
              onClick={() => setFormat(option)}>
              <i aria-hidden="true" style={{ aspectRatio: option.width / option.height }} />
              {option.label} <span>{option.ratio}</span>
            </Button>
          ))}
        </div>
        <Button type="button" className="wb-apply-format" variant="ghost" size="sm" onClick={() => framing.onApply(format)} disabled={applied}>
          <UiIcon icon={applied ? SemIcons.check : SemIcons.plus} size="sm" />
          {applied ? '已加入草稿' : framing.selected ? '更新草稿画幅' : '将画幅加入草稿'}
        </Button>
        {onWrite && <Button type="button" variant="ghost" size="sm" className="wb-write-brief" onClick={onWrite}>
          <UiIcon icon={SemIcons.edit} size="sm" />填写制作要求
        </Button>}
      </div>
    </div>
  )
}
