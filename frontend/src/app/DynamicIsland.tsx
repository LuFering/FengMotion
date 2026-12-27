import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { MemberPortrait } from '@/features/bots/components/BotParts'
import type { MemberTarget } from '@/features/bots/model/members'
import { CrewButton, IslandCrew } from './IslandCrew'
import { crewPageDelay, nextCrewPage, useIslandCrew } from './useIslandCrew'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import type { ProjectSummary } from '@/features/project/model/projects'
import { activityPriority, isStageExecuting, type Activity, type IslandTarget } from './islandActivity'
import { IslandSatellite } from './IslandSatellite'
import { useIslandSwipe } from './useIslandSwipe'
import { useIslandActivities } from './useIslandActivities'

export interface DynamicIslandProps {
  activities: Activity[]
  projects: ProjectSummary[]
  recent?: ProjectSummary[]
  blocked?: boolean
  memberProjectId?: string | null
  onOpenMember?: (target: MemberTarget, excerpt?: string) => void
  onOpenSearch: () => void
  onNewProject?: () => void
  onOpenActivity?: (target: IslandTarget) => void
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const refresh = () => setNow(Date.now())
    const timer = window.setInterval(refresh, 1000)
    return () => window.clearInterval(timer)
  }, [])
  const total = Math.max(0, Math.floor((now - start) / 1000))
  const two = (n: number) => String(n).padStart(2, '0')
  return <span className="fm-island-time" role="timer">{two(Math.floor(total / 60))}:{two(total % 60)}</span>
}

function Signal({ item, secondary = false }: { item: Activity; secondary?: boolean }) {
  if (item.status === 'running' && item.startedAt) {
    return <span className="fm-island-eq" aria-hidden="true"><i /><i /><i /><i /><i /></span>
  }
  const icon = item.status === 'failed' ? SemIcons.error : item.status === 'unknown' ? SemIcons.help
    : item.status === 'waiting' ? SemIcons.chat : item.status === 'done' ? SemIcons.check : SemIcons.clock
  return <UiIcon icon={icon} size={secondary ? 'md' : 'sm'} />
}

/** 每段代表一项活动，刻度并非完成百分比。 */
function ActivityRing({ items, index }: { items: Activity[]; index: number }) {
  const count = Math.min(12, items.length)
  const arc = 360 / count
  return <svg className="fm-island-ring" viewBox="0 0 30 30" aria-hidden="true">
    {Array.from({ length: count }, (_, n) => {
      const pos = items.length > count ? (index + n) % items.length : n
      return <circle key={items[pos].id} data-state={items[pos].status} cx="15" cy="15" r="13.3" pathLength="360"
        strokeDasharray={arc - (count === 1 ? 0 : 13) + ' 360'} strokeWidth={index === pos ? 2 : 1.15}
        transform={'rotate(' + (arc * n - 83.5) + ' 15 15)'} />
    })}
  </svg>
}

const subtitleFace = { portrait: 'subtitle', icon: 'scan', tone: 3 } as const
const faceFor = (item: Activity) => item.delegation ? subtitleFace : item.face
const person = (item: Activity) => item.delegation ? '小字' : item.botName

function actionFor(item: Activity) {
  if (item.botId) return '看对话'
  if (item.workflowId) return '看工作流'
  if (item.status === 'waiting') return '去补充'
  if (item.status === 'done') return '看结果'
  return item.status === 'running' ? '看进度' : '去查看'
}

const spring = { type: 'spring', stiffness: 510, damping: 40, mass: 0.82 } as const
const diameter = 30

function projectName(projects: ProjectSummary[], item: Activity) {
  return projects.find(p => p.id === item.projectId)?.name
}

function stageLabel(item: Activity) {
  return (item.mock ? '演示 · ' : '') + (item.delegation ?? item.stage)
}

export function DynamicIsland({ activities, projects, recent = [], blocked, memberProjectId, onOpenMember, onOpenSearch, onNewProject, onOpenActivity }: DynamicIslandProps) {
  const [toolsOpen, setToolsOpen] = useState(false)
  const [minimized, setMinimized] = useState<string>()
  const [selection, setSelection] = useState<{ priority: number; id: string }>()
  const [direction, setDirection] = useState(1)
  const [recentId, setRecentId] = useState<string>()
  const [previewId, setPreviewId] = useState<string>()
  const [hovering, setHovering] = useState(false)
  const [focused, setFocused] = useState(false)
  const [moreMembers, setMoreMembers] = useState(false)
  const { items, dismiss } = useIslandActivities(activities, !blocked && !minimized && (hovering || focused))
  const first = items[0]
  const key = first && first.id + first.status
  const priority = first && activityPriority(first)
  const index = selection && priority === selection.priority ? Math.max(0, items.findIndex(item => item.id === selection.id)) : 0
  const nextIndex = (index + 1) % Math.max(1, items.length)
  const next = items.length > 1 ? items[nextIndex] : undefined
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const recentIndex = Math.max(0, recent.findIndex(p => p.id === recentId))
  const project = onOpenActivity && recent[recentIndex]
  const context = memberProjectId === undefined ? (first ? items[index].projectId : project?.id) : memberProjectId
  const memberProject = onOpenMember && !blocked ? projects.find(p => p.id === context) : undefined
  const picker = useIslandCrew(memberProject?.id, root, trigger, moreMembers)
  const closePicker = useEffectEvent(picker.close)
  const crew = picker.crew && !blocked ? projects.find(p => p.id === picker.crew?.projectId) : undefined
  const expanded = !blocked && (!!crew || (first ? minimized !== key : toolsOpen))
  const multiple = !crew && (first ? !!next : !!project && recent.length > 1)
  const split = expanded && (!!crew || (first ? !!next : !!onNewProject))
  const peeking = !crew && !!next && previewId === next.id && expanded
  const reduced = useReducedMotion()
  const lineId = useId()
  const [width, setWidth] = useState(diameter)
  if (toolsOpen && (first || blocked)) setToolsOpen(false)
  if (!toolsOpen && recentId) setRecentId(undefined)
  if (minimized && minimized !== key) setMinimized(undefined)
  if (selection && (selection.priority !== priority || items[index]?.id !== selection.id)) setSelection(undefined)
  if (previewId && !peeking) setPreviewId(undefined)

  const step = (delta: number) => {
    setPreviewId(undefined)
    setDirection(delta)
    if (next) {
      const target = items[(index + delta + items.length) % items.length]
      setSelection({ priority, id: target.id })
    } else if (!first && recent.length > 1) {
      setRecentId(recent[(recentIndex + delta + recent.length) % recent.length].id)
    }
  }
  const { line, x, events, preview } = useIslandSwipe(expanded && multiple, reduced, step)
  const delta = preview || (peeking ? 1 : 0)
  const shown = (index + delta + items.length) % Math.max(1, items.length)
  const current = items[shown]
  const shownRecent = (recentIndex + preview + recent.length) % Math.max(1, recent.length)
  const visibleProject = onOpenActivity && recent[shownRecent]
  const name = current && projectName(projects, current)
  const summary = crew ? '项目成员，' + crew.name : current ? [name ?? '创作任务', person(current), stageLabel(current), items.length > 1 && (shown + 1) + '/' + items.length].filter(Boolean).join('，') : '创作助手'
  const crewAction = moreMembers ? '下一组成员' : '退出成员选择'
  // 主岛内容的自然宽度独立于弹簧，收拢时不会压缩文字或换行。
  useLayoutEffect(() => {
    const el = line.current!
    const measure = () => setWidth(el.offsetWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [line])
  const hasPicker = !!picker.crew
  useEffect(() => {
    if (!toolsOpen && !hasPicker) return
    const close = () => { setToolsOpen(false); closePicker() }
    if (hasPicker && !crew) { close(); return }
    const outside = (e: Event) => { if (!root.current?.contains(e.target as Node)) close() }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
      window.removeEventListener('blur', close)
    }
  }, [toolsOpen, hasPicker, crew])

  const toggle = () => {
    if (crew) { picker.close(); return }
    if (first) setMinimized(expanded ? key : undefined)
    else setToolsOpen(!expanded)
  }
  const choose = (action: () => void) => {
    trigger.current?.focus({ preventScroll: true })
    setToolsOpen(false)
    picker.close()
    action()
  }
  const pager = multiple && <div className="fm-island-pager">
    <Button variant="ghost" aria-label="上一项" onClick={() => step(-1)}><UiIcon icon={SemIcons.chevronLeft} size="sm" /></Button>
    <Button variant="ghost" aria-label="下一项" onClick={() => step(1)}>
      <span>{current ? shown + 1 : shownRecent + 1}/{current ? items.length : recent.length}</span><UiIcon icon={SemIcons.chevronRight} size="sm" />
    </Button>
  </div>
  const newInMain = !project && onNewProject
  const auxiliary = newInMain ? onOpenSearch : onNewProject
  const activateSatellite = () => {
    if (crew) {
      if (moreMembers) nextCrewPage(root.current)
      else { trigger.current?.focus({ preventScroll: true }); picker.close() }
    } else if (next) step(1)
    else if (auxiliary) choose(auxiliary)
  }

  return (
    <div ref={root} className="fm-agent-bar-shell fm-island-anchor" {...picker.delivery}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setHovering(true) }}
      onPointerLeave={() => setHovering(false)}
      onFocus={e => setFocused(e.target.matches(':focus-visible'))}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
      onKeyDown={e => {
        if (e.key === 'Enter' && e.shiftKey && !crew && memberProject && e.target === trigger.current) {
          e.preventDefault()
          e.stopPropagation()
          picker.open()
        } else if (crew && !e.altKey && !e.metaKey && !e.ctrlKey && ['ArrowRight', 'ArrowLeft', 'Home', 'End', 'Enter'].includes(e.key)) {
          const faces = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[data-member]'))
          const from = faces.findIndex(face => face.getAttribute('aria-pressed') === 'true')
          if (e.key === 'Enter' && (e.target as HTMLElement).closest('.fm-island-satellite')) return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Enter') faces[from]?.click()
          else {
            const next = e.key === 'Home' ? 0 : e.key === 'End' ? faces.length - 1 : (from + (e.key === 'ArrowRight' ? 1 : -1) + faces.length) % faces.length
            faces[next]?.focus({ preventScroll: true })
          }
        } else if (e.key === 'Escape' && expanded) {
          e.stopPropagation()
          e.preventDefault()
          trigger.current?.focus({ preventScroll: true })
          toggle()
        } else if (!e.altKey && !e.metaKey && !e.ctrlKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
          e.preventDefault()
          e.stopPropagation()
          const delta = e.key === 'ArrowRight' ? 1 : -1
          if (!expanded) toggle()
          else if (multiple && (first || e.target !== trigger.current)) step(delta)
          else {
            const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')).filter(b => b.offsetWidth)
            const from = buttons.indexOf(e.target as HTMLButtonElement)
            buttons[(from + delta + buttons.length) % buttons.length]?.focus({ preventScroll: true })
          }
        }
      }}>
      <div className="fm-island" data-state={current?.status ?? 'idle'} data-expanded={expanded} data-reduced={reduced}
        data-split={split} data-preview={!!delta} data-direction={delta || direction}
        data-crew={!!crew} data-dropping={picker.dropping}>
        <motion.div className="fm-island-core" initial={false} transition={reduced ? { duration: 0 } : spring}
          animate={{ width: expanded ? width : diameter }}>
          <Button ref={trigger} type="button" variant="ghost" className="fm-island-trigger"
            aria-label={crew ? '退出成员选择，' + crew.name : (expanded ? '收起' : '展开') + summary} aria-controls={lineId} aria-expanded={expanded}
            aria-keyshortcuts={memberProject && !crew ? 'Shift+Enter' : undefined}
            aria-description={crew ? '方向键选择成员，回车确认，Esc 返回' : memberProject ? '长按横滑或 Shift + Enter 点名，拖入或粘贴文稿可预填草稿' : undefined}
            disabled={blocked} {...picker.press} onClick={toggle}>
            {!expanded && first && !blocked && <ActivityRing items={items} index={index} />}
            <EyeTracker size={28} shape="Ball" eyes="Slant" eyeScale={1.69} follow={28} bounce={24} within="#app" interactive={false} />
          </Button>
          <div className="fm-island-line" data-multiple={multiple} id={lineId} ref={line} inert={!expanded}>
            {crew ? <IslandCrew project={crew} excerpt={picker.crew?.excerpt}
              dragging={picker.dropping} dragMember={picker.dragMember} onOverflow={setMoreMembers} onSelect={target => {
                const text = picker.takeExcerpt()
                choose(() => onOpenMember?.(target, text))
              }} /> : current ? <>
              <Button variant="ghost" className="fm-island-link" disabled={!name || !onOpenActivity}
                {...events} aria-label={actionFor(current) + '，' + summary} onClick={() => choose(() => onOpenActivity?.(current))}>
                <motion.span key={current.id} className="fm-island-content" data-person={!!person(current)} style={{ x }}>
                  {faceFor(current) && <MemberPortrait {...faceFor(current)!} size={24} />}
                  {person(current) && <strong className="fm-island-person">{person(current)}</strong>}
                  <span className="fm-island-project">{name ?? '创作任务'}</span>
                  <span key={stageLabel(current)} className="fm-island-stage" data-executing={isStageExecuting(current)}>{stageLabel(current)}</span>
                  {expanded && current.status === 'running' && !!current.startedAt && <Elapsed key={current.startedAt} start={current.startedAt} />}
                  <span className="fm-island-signal"><Signal item={current} /></span>
                </motion.span>
              </Button>
              {memberProject && <CrewButton project={memberProject} onOpen={() => picker.open()} />}
              {current.status !== 'running' && <HintTooltip label="仅隐藏这条动态" side="bottom">
                <Button variant="ghost" className="fm-island-dismiss" aria-label={'隐藏动态 ' + (name ?? '创作任务')} onClick={() => {
                  trigger.current?.focus({ preventScroll: true })
                  dismiss(current.id)
                }}><UiIcon icon={SemIcons.close} size="sm" /></Button>
              </HintTooltip>}
              {pager}
            </> : <>
              {visibleProject && <Button variant="ghost" className="fm-island-link fm-island-recent" {...events}
                aria-label={'继续创作 ' + visibleProject.name} onClick={() => choose(() => onOpenActivity({ projectId: visibleProject.id }))}>
                <motion.span className="fm-island-content" style={{ x }}>
                  <span key={visibleProject.id} className="fm-island-project">{visibleProject.name}</span><span>继续创作</span><UiIcon icon={SemIcons.forward} size="sm" />
                </motion.span>
              </Button>}
              {pager}
              {memberProject && <CrewButton project={memberProject} onOpen={() => picker.open()} />}
              {newInMain ? <Button variant="ghost" aria-label="新建项目" className="fm-island-new" onClick={() => choose(newInMain)}>
                <UiIcon icon={SemIcons.plus} size="sm" /><span>新建项目</span>
              </Button> : <Button variant="ghost" aria-label="全局搜索" className="fm-island-search" onClick={() => choose(onOpenSearch)}><UiIcon icon={SemIcons.search} size="sm" /></Button>}
            </>}
          </div>
        </motion.div>
        <IslandSatellite open={split} reduced={reduced}
          label={crew ? crewAction : next ? '切换到下一项' : newInMain ? '全局搜索' : '新建项目'}
          description={!crew && next ? [person(next), projectName(projects, next), stageLabel(next)].filter(Boolean).join('，') : undefined}
          onPreview={!crew && next ? peek => setPreviewId(peek ? next.id : undefined) : undefined}
          onActivate={activateSatellite}>
          {crew && picker.paging && <svg className="fm-island-ring" viewBox="0 0 30 30" aria-hidden="true">
            <motion.circle cx="15" cy="15" r="13.3" strokeWidth="2" data-state="running" initial={{ pathLength: reduced ? 1 : 0 }}
              animate={{ pathLength: 1 }} transition={{ duration: crewPageDelay / 1000, ease: 'linear' }} />
          </svg>}
          {crew ? <UiIcon icon={moreMembers ? SemIcons.chevronRight : SemIcons.undo} size="md" /> : next ? <span key={next.id} className="fm-island-signal" data-state={next.status}>
            {delta ? <UiIcon icon={SemIcons.swap} size="md" /> : faceFor(next) ? <MemberPortrait {...faceFor(next)!} size={24} /> : <Signal item={next} secondary />}
          </span> : <UiIcon icon={newInMain ? SemIcons.search : SemIcons.plus} size="md" />}
        </IslandSatellite>
      </div>
      <span className="sr-only" role="status" aria-atomic="true">{current || crew ? summary : toolsOpen && visibleProject?.name}</span>
    </div>
  )
}
