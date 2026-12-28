import { useEffect, useMemo, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { useRevealTicker } from '@/features/chat/hooks/thread/useRevealTicker'
import { AgentThinking } from './AgentThinking'
import '@/features/chat/styles/components/task-list.css'

export interface TaskStepChip {
  label: string
  /** 文件类型图标等；不传就只有文字 */
  icon?: React.ReactNode
  /** 悬停时显示的完整内容（例如完整路径） */
  title?: string
  /** error：失败标记 */
  tone?: 'error'
}

export interface TaskStep {
  /** 稳定身份（工具调用 id）：新步骤到达时已有的行不重建 */
  id?: string
  label: string
  /** 等待该调用的结果帧 */
  running?: boolean
  chips?: TaskStepChip[]
  /**
   * 保留换行，按多行排版。
   *
   * <p>工具步骤是「一行一条日志」，压成单行才有日志的节奏；
   * 但思考过程是一整段自然语言，压成单行再截断就只剩开头一句，
   * 用户等于看不到思考内容。这类步骤用 `multiline` 保留原文。</p>
   */
  multiline?: boolean
}

export interface TaskItem {
  /** 稳定身份：标题里的次数会变，不能拿标题当 key，否则每来一步整组重建、重新生长 */
  id?: string
  /** 完成后的标题，如「已找到项目文件」 */
  title: string
  /** 进行中的标题，如「正在搜索项目文件」；不传则沿用 title */
  runningTitle?: string
  /** 展示动作名，原始工具名和参数摘要保留在标题提示中 */
  action?: string
  icon?: React.ReactNode
  steps: TaskStep[]
}

export interface TaskListProps {
  tasks: TaskItem[]
  /** false 时停止内部 ticker（用于「暂停」或已结束时冻结） */
  run?: boolean
  /** 第 2 个单元之后的推进间隔 */
  stepInterval?: number
  /** 第 1 个单元的延迟，避免一挂载就和用户操作撞在同一帧 */
  startDelay?: number
  /** 受控推进的目标单元数，每组一个标题，每步一个单元。 */
  revealed?: number
  /** true = 各自读完就收起；"all" = 全部读完一起收起 */
  collapseOnComplete?: boolean | 'all'
  /** 底部「正在处理」那行；false 关掉 */
  working?: string | false
  onComplete?: () => void
  className?: string
  live?: boolean
  /** 手动打开执行过程时，已有条目直接显示，之后的增量继续生长。 */
  skipInitial?: boolean
}

/* 只有最末的几个单元参与接力。大批补帧先铺好旧记录，最长排队 3 × 196ms。
   追加事件只更新目标，不重置正在等待的这一拍。终态和减弱动效立即交齐。 */
const QUEUE_LIMIT = 3
const STEP_MS = 196

function usePacedCount(target: number, enabled: boolean, skipInitial: boolean) {
  const [state, setState] = useState(() => ({
    shown: skipInitial || !enabled ? target : Math.min(target, 1),
    instant: skipInitial || !enabled ? target : 0,
  }))
  const catchUp = !enabled || target < state.shown
  const shown = catchUp ? target : Math.max(state.shown, target - QUEUE_LIMIT)
  const instant = catchUp || shown > state.shown ? shown : state.instant
  if (shown !== state.shown || instant !== state.instant) setState({ shown, instant })

  const pending = shown < target
  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => {
      setState(prev => ({ ...prev, shown: prev.shown + 1 }))
    }, STEP_MS)
    return () => window.clearTimeout(timer)
  }, [pending, shown])
  return { shown, instant }
}

/** 竖线从本行的转弯处接到下一行顶部，长度随实际换行变化。末行只有弯钩。 */
function StepRow({ step, enter, open }: { step: TaskStep; enter: boolean; open: boolean }) {
  // 折叠时继续接收记录，重开不补播。已有节点的动画不随开关重置。
  const [mountedOpen] = useState(open)
  return (
    <li className="tl-row" data-enter={(mountedOpen && enter) || undefined} data-running={step.running || undefined}>
      <span aria-hidden className="tl-connector">
        <svg width={12} height={15} viewBox="0 0 12 15" fill="none" className="tl-connector-hook">
          <path d="M0.5 0 V8 Q0.5 14 6.5 14 H11.5" pathLength="1" stroke="currentColor" strokeLinecap="round" />
        </svg>
      </span>
      <div className="tl-row-content">
        <div className={step.multiline ? 'tl-step tl-step--multiline' : 'tl-step'}>
          {step.label && <span className="tl-label">{step.label}</span>}
          {step.chips?.map((chip, i) => (
            <span key={i} title={chip.title}
              className={`tl-chip${chip.icon ? ' tl-chip--icon' : ''}${chip.tone === 'error' ? ' tl-chip--error' : ''}`}>
              {chip.icon && <span aria-hidden className="tl-chip-icon">{chip.icon}</span>}
              <span className="tl-chip-label">{chip.label}</span>
            </span>
          ))}
        </div>
      </div>
    </li>
  )
}

function TaskBlock({ task, headIndex, endIndex, shown, instant, total, collapseOnComplete }: {
  task: TaskItem
  headIndex: number
  endIndex: number
  shown: number
  instant: number
  total: number
  collapseOnComplete: boolean | 'all'
}) {
  const [manualOpen, setManualOpen] = useState<boolean | null>(null)
  const running = task.steps.some(step => step.running)
  const done = shown >= endIndex && !running
  const open = manualOpen ?? !(collapseOnComplete === 'all' ? shown >= total : collapseOnComplete && done)
  const title = !done && task.runningTitle ? task.runningTitle : task.title
  const failed = task.steps.filter(step => step.chips?.some(chip => chip.tone === 'error')).length
  const visible = shown - headIndex - 1
  return (
    <section className="tl-unit" data-running={running || undefined}>
      <HintTooltip enabled={Boolean(task.action)} label={title} side="top">
        <Button type="button" variant="ghost" size="sm" className="tl-task-head"
          data-enter={headIndex >= instant || undefined} aria-expanded={open}
          onClick={() => setManualOpen(!open)}>
          {task.icon}
          <span className="tl-task-title">{task.action ?? title}</span>
          {task.action && task.steps.length > 1 && <span className="tl-count">{task.steps.length} 次</span>}
          {failed > 0 && !open && <span className="tl-error">{failed} 项异常</span>}
          <UiIcon icon={SemIcons.chevronRight} className="tl-task-caret" aria-hidden />
          {running && <span className="tl-status">执行中</span>}
        </Button>
      </HintTooltip>
      <div className="tl-task-body" aria-hidden={!open} inert={!open}>
        <ul aria-live="polite" className="tl-steps">
          {task.steps.slice(0, visible).map((step, i) => (
            <StepRow key={step.id ?? i} step={step} open={open} enter={headIndex + 1 + i >= instant} />
          ))}
        </ul>
      </div>
    </section>
  )
}

export function TaskList({
  tasks,
  run = true,
  stepInterval = 850,
  startDelay = 320,
  revealed,
  collapseOnComplete = false,
  working = '正在处理',
  onComplete,
  className,
  live = false,
  skipInitial = false,
}: TaskListProps) {
  const reduce = useReducedMotion()
  const entries = useMemo(() => {
    const units: { task: TaskItem; headIndex: number; endIndex: number }[] = []
    for (const task of tasks) {
      const headIndex = units.at(-1)?.endIndex ?? 0
      units.push({ task, headIndex, endIndex: headIndex + 1 + task.steps.length })
    }
    return units
  }, [tasks])
  const total = (entries.at(-1)?.endIndex ?? 0) + (revealed === undefined ? 1 : 0)
  const target = useRevealTicker({ total, run, stepInterval, startDelay, revealed, onComplete })
  const { shown, instant } = usePacedCount(target, live && !reduce && revealed !== undefined, skipInitial)

  return (
    <div className={`tl-root${className ? ` ${className}` : ''}`}>
      {entries.map(({ task, headIndex, endIndex }, i) => shown > headIndex && (
        <TaskBlock key={task.id ?? i} task={task} headIndex={headIndex} endIndex={endIndex}
          shown={shown} instant={instant} total={total} collapseOnComplete={collapseOnComplete} />
      ))}
      {working !== false && shown > 0 && shown < total && (
        <div className="tl-working"><AgentThinking variant="stars" label={working} /></div>
      )}
    </div>
  )
}

export default TaskList
