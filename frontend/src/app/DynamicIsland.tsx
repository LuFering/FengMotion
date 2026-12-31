import { createPortal } from 'react-dom'
import { RobotArrivalAvatar } from '@/features/robot/RobotArrivalAvatar'
import { useRobotDock } from '@/features/robot/useRobotDock'
import { useRobotIdle } from '@/features/robot/useRobotIdle'
import { RobotIdleStage } from '@/features/robot/RobotIdleStage'
import { HomeRescue } from '@/features/robot/HomeRescue'
import { HeroSignal } from './HeroSignal'
import { RobotEscapeSign } from './RobotEscapeSign'
import { RobotFlight } from './RobotFlight'
import { faces } from '@/features/robot/robotMood'
import { useRobotFeedback } from './useRobotFeedback'
import { useRobotPresence } from './useRobotPresence'
import './styles/robot-idle.css'
import { IslandCommand } from '@/features/bots/agents/IslandCommand'
import { useAgents } from '@/features/bots/agents/context'
import { Elapsed, IslandRail } from './IslandRail'
import { useEffect, useEffectEvent, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { motion } from 'motion/react'
import { toast } from '@/shared/lib/toast'
import { MemberFace, MemberPortrait } from '@/features/bots/components/BotParts'
import type { MemberTarget } from '@/features/bots/model/members'
import { CrewButton, IslandCrew } from './IslandCrew'
import { crewPageDelay, nextCrewPage, useIslandCrew } from './useIslandCrew'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { islandFace } from './islandFace'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import type { ProjectSummary } from '@/features/project/model/projects'
import { activityPriority, isStageExecuting, type Activity, type IslandTarget } from './islandActivity'
import { IslandSatellite } from './IslandSatellite'
import { useIslandSwipe } from './useIslandSwipe'
import { islandDelivery, islandTrack } from './islandFeed'
import type { IslandFeed } from './useIslandActivities'
import { IslandPlayback } from './IslandPlayback'
import { useIslandPlayback } from '@/shared/hooks/usePreviewPlayback'
import { IslandDrop } from './IslandDrop'

export interface DynamicIslandProps {
  feed: IslandFeed
  inspector?: Ref<(id: string) => void>
  projects: ProjectSummary[]
  recent?: ProjectSummary[]
  blocked?: boolean
  memberProjectId?: string | null
  onOpenMember?: (target: MemberTarget, excerpt?: string) => void
  onOpenSearch: () => void
  onNewProject?: () => void
  onOpenActivity?: (target: IslandTarget) => void
}

function Signal({ item, secondary = false }: { item: Activity; secondary?: boolean }) {
  if (item.status === 'running' && item.startedAt) {
    return <span className="fm-island-eq" aria-hidden="true"><i /><i /><i /><i /><i /></span>
  }
  const icon = item.approvalId ? SemIcons.shield : item.status === 'failed' ? SemIcons.error : item.status === 'unknown' ? SemIcons.help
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

const faceFor = (item: Activity) => item.delegate?.face ?? item.face
const person = (item: Activity) => item.delegate?.name ?? item.botName

const spring = { type: 'spring', stiffness: 510, damping: 40, mass: 0.82 } as const
const diameter = 30

function projectName(projects: ProjectSummary[], item: Activity) {
  return projects.find(p => p.id === item.projectId)?.name
}

function stageLabel(item: Activity) {
  return (item.mock ? '演示 · ' : '') + (islandDelivery(item.task) ?? item.delegation ?? item.stage)
}

function actionFor(item: Activity) {
  if (item.destination === 'update') return '查看更新详情'
  if (item.approvalId) return '去审批'
  if (item.registryId) return '查看委托'
  if (item.botId) return '看对话'
  if (item.workflowId) return '看工作流'
  if (item.status === 'waiting') return '去补充'
  if (item.status === 'done') return '看结果'
  return item.status === 'running' ? '看进度' : '去查看'
}

export function DynamicIsland({ feed, inspector, projects, recent = [], blocked, memberProjectId, onOpenMember, onOpenSearch, onNewProject, onOpenActivity }: DynamicIslandProps) {
  const agent = useAgents()
  const feedback = useRobotFeedback(agent.history)
  const pending = agent.sessions.pending
  const islandTurn = agent.sessions.islandTurn
  const mood = agent.active?.phase ?? (pending ? 'approval' : agent.open ? 'listening'
    : islandTurn?.state === 'running' ? 'running' : feedback?.mood ?? 'idle')
  const [files, setFiles] = useState(false)
  const [details, setDetails] = useState<boolean | string>(false)
  const inspected = typeof details === 'string' ? feed.all.find(item => item.id === details) : undefined
  const [toolsOpen, setToolsOpen] = useState(false)
  const [minimized, setMinimized] = useState<string>()
  const [selection, setSelection] = useState<{ priority: number; id: string }>()
  const [direction, setDirection] = useState(1)
  const [recentId, setRecentId] = useState<string>()
  const [previewId, setPreviewId] = useState<string>()
  const [hovering, setHovering] = useState(false)
  const [focused, setFocused] = useState(false)
  const [moreMembers, setMoreMembers] = useState(false)
  const { items, dismiss, setReading } = feed
  const playback = useIslandPlayback()
  const reading = !blocked && (!!details || (!minimized && (hovering || focused)))
  useEffect(() => setReading(reading), [reading, setReading])
  const first = items[0]
  const ambient = feed.all.filter(i => i.ambient)
  const background = ambient.find(i => i.status === 'running')
  const flash = ambient.find(i => i.status === 'done' || i.status === 'failed')
  const player = items.length ? null : playback
  const key = first ? first.id + first.status : player ? 'player:' + player.projectId : undefined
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
  if (details && (blocked || crew || picker.dropping || agent.open || agent.active || (typeof details === 'string' && !inspected))) setDetails(false)
  useImperativeHandle(inspector, () => id => {
    if (blocked || files || agent.active || !feed.all.some(item => item.id === id)) return
    if (agent.open) agent.toggle()
    picker.close()
    trigger.current?.focus({ preventScroll: true })
    setDetails(id)
  })
  const flashOnly = items.length || player || crew || details || files || toolsOpen ? undefined : flash
  const command = !blocked && !files && !crew && (agent.open || !!agent.active)
  const hint = agent.scope.view === 'production' && agent.environmentHint?.project === agent.scope.projectId &&
    !command && !crew && !details && !files && !player && !toolsOpen && !items.some(item => item.approvalId)
    ? agent.environmentHint : undefined
  const scout = hint && agent.previews.find(bot => bot.templateId === 'environment')
  const host = agent.chatHost?.dataset
  const inline = host && (pending?.projectId ?? undefined) === host.project &&
    (pending?.actor === 'environment' ? host.registry === 'environment' : !host.member)
  const canShowTurn = !blocked && !command && !files && !details && !crew && !player
  const approvalHint = canShowTurn && !inline ? pending : undefined
  const replyHint = canShowTurn && !hint && !pending && !items.some(item => item.approvalId) && agent.scope.view !== 'bots' ? islandTurn : undefined
  const replyLabel = replyHint?.state === 'running' ? '全局 Bot 正在处理' :
    replyHint?.state === 'done' ? '查看全局 Bot 回复' : '本轮未完成 · 查看详情'
  const normal = !approvalHint && !replyHint && !hint && !files && !details && !flashOnly && !command
  const expanded = !blocked && (!normal || !!crew || (key ? minimized !== key : toolsOpen))
  const multiple = normal && !player && !crew && (first ? !!next : !!project && recent.length > 1)
  // 当前项目的搭档已在左侧并排显示，同组委托只保留主岛翻页。
  const inRoster = (item?: Activity) => !!item?.projectId && item.projectId === agent.scope.projectId && !!(item.task || item.botId)
  const split = normal && expanded && (!player || !!crew) && (!!crew || (first
    ? !!next && !(inRoster(items[index]) && inRoster(next)) : !!onNewProject))
  const peeking = normal && !crew && !!next && previewId === next.id && expanded
  const reduced = useReducedMotion()
  const lineId = useId()
  const [width, setWidth] = useState(diameter)
  if (toolsOpen && (first || blocked || player)) setToolsOpen(false)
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
  const current = inspected ?? items[shown]
  const signal = command ? (agent.active?.phase === 'approval' ? 'waiting' : agent.active ? 'running' : 'idle') : current?.status ?? 'idle'
  const whisper = !inRoster(current) && current?.status === 'running' && (flash?.source === 'health' || flash?.source === 'proxy')
    && (!flash.projectId || flash.projectId === current.projectId) ? flash.stage : undefined
  const shownRecent = (recentIndex + preview + recent.length) % Math.max(1, recent.length)
  const visibleProject = onOpenActivity && recent[shownRecent]
  const name = current && (projectName(projects, current) ?? ({
    system: '软件更新', skill: '技能导入', media: '资源库', health: '引擎状态',
  } as Partial<Record<Activity['source'], string>>)[current.source])
  const subject = inRoster(current) ? islandTrack(current.task) : whisper ?? name ?? '创作任务'
  const summary = crew ? '项目成员，' + crew.name : current ? [name ?? '创作任务', person(current), current.task?.track, stageLabel(current), items.length > 1 && (shown + 1) + '/' + items.length].filter(Boolean).join('，') : '创作助手'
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
    if (!toolsOpen && !hasPicker && !details) return
    const close = () => { setDetails(false); setToolsOpen(false); closePicker() }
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
  }, [toolsOpen, hasPicker, crew, details])

  const closeDetails = () => {
    setDetails(false)
    trigger.current?.focus({ preventScroll: true })
  }
  const toggle = () => {
    if (files) return
    if (details) { closeDetails(); return }
    if (flashOnly) { dismiss(flashOnly.id); setToolsOpen(true); return }
    if (crew) { picker.close(); return }
    if (key) setMinimized(expanded ? key : undefined)
    else setToolsOpen(!expanded)
  }
  const choose = (action: () => void) => {
    trigger.current?.focus({ preventScroll: true })
    setDetails(false)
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

  const showDetails = () => {
    trigger.current?.focus({ preventScroll: true })
    setDetails(true)
  }
  const detailsButton = <Button variant="ghost" className="fm-island-details" aria-label="任务操作与最近动态" onClick={showDetails}>
    <UiIcon icon={current ? SemIcons.more : SemIcons.history} size="sm" />
  </Button>
  const slot = useRobotDock()
  const hero = slot?.kind === 'hero' ? slot : null
  const watching = hero?.rescue === 'wipe' || hero?.rescue === 'notice'
  const dock = slot?.kind === 'hero' ? null : slot
  const presence = useRobotPresence({ reduced, destination: slot?.kind ?? null })
  const home = !hero && presence.phase === 'present'
  const arrived = presence.phase === 'escaped'
  const [engaged, engage] = useState(false)
  const resting = !hero && !blocked && !expanded && !current && !player && !background && mood === 'idle'
  const peek = home && resting && !reduced && (hovering || focused)
  const idle = useRobotIdle({
    scope: hero ? 'home' : dock ? 'bot' : 'island', reduced,
    hovering: !hero && hovering, focused: !hero && focused,
    eligible: !engaged && (hero ? hero.rescue === 'resident' && !blocked : resting
      && (home || (arrived && dock?.kind === 'welcome' && dock.column === undefined && !dock.invalid))),
  })
  const expression = hero?.rescue === 'notice' ? 'wake' : hero?.rescue === 'wipe' ? 'curious'
    : !home ? presence.expression : mood !== 'idle' ? faces[mood]
    : picker.dropping ? 'wake' : crew || files ? 'peek'
    : signal === 'failed' ? 'furrow' : signal === 'waiting' || signal === 'unknown' ? 'skeptical'
    : signal === 'done' ? 'happy' : signal === 'cancelled' ? 'squint'
    : signal === 'running' || player?.playing ? 'focused' : player ? 'curious'
    : peek && !idle.waking ? 'peek' : idle.expression
  const localMood = dock?.invalid ? 'confused' : dock?.column !== undefined || agent.open ? 'listening' : 'idle'
  return <>
    <div ref={root} className="fm-agent-bar-shell fm-island-anchor" {...(!command ? picker.delivery : {})}
      onPointerEnter={e => { if (e.pointerType === 'mouse') setHovering(true) }}
      onPointerLeave={() => setHovering(false)}
      onFocus={e => setFocused(e.target.matches(':focus-visible'))}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false) }}
      onContextMenu={e => {
        if (crew || blocked || files || command) return
        e.preventDefault()
        if (details) closeDetails()
        else showDetails()
      }}
      onKeyDown={e => {
        if (files || command) return
        if (e.key === 'Enter' && e.altKey && !crew && !blocked) {
          e.preventDefault()
          e.stopPropagation()
          if (details) closeDetails()
          else showDetails()
        } else if (e.key === 'Enter' && e.shiftKey && !crew && memberProject && e.target === trigger.current) {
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
        } else if (e.key === 'Escape' && details) {
          e.preventDefault(); e.stopPropagation(); closeDetails()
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
      <div className="fm-island" data-state={signal} data-working={command ? signal === 'running' : current && isStageExecuting(current)} data-expanded={expanded} data-reduced={reduced}
        data-split={split} data-preview={!!delta} data-direction={delta || direction}
        data-details={!!details} data-files={files} data-crew={!!crew} data-dropping={picker.dropping}
        data-hero={hero?.rescue} data-presence={presence.phase} data-peek={peek && !idle.waking} data-idle-act={home ? idle.act ?? undefined : undefined} data-idle-wake={home && idle.waking}>
        <motion.div className="fm-island-core" initial={false} transition={reduced ? { duration: 0 } : spring}
          animate={{ width: expanded ? width : diameter }}>
          <HintTooltip label={approvalHint || agent.active?.phase === 'approval' ? '定位审批卡' : agent.open ? '收起全局 Bot' : '唤起全局 Bot'} meta={command ? undefined : '右键查看实况'} kbd={[/Mac/.test(navigator.platform) ? '⌘' : 'Ctrl', 'J']} side="bottom">
          <Button ref={trigger} data-mood={mood} type="button" variant="ghost" className="fm-island-trigger"
            aria-label={files ? '取消投递' : details ? '返回创作动态' : approvalHint || agent.active?.phase === 'approval' ? '定位审批卡' : crew ? '退出成员选择，' + crew.name : (agent.open ? '收起全局 Bot' : '唤起全局 Bot')} aria-controls={lineId} aria-expanded={expanded}
            aria-keyshortcuts={memberProject && !crew ? 'Shift+Enter Alt+Enter' : 'Alt+Enter'}
            aria-description={crew ? '方向键选择成员，回车确认，Esc 返回' : memberProject ? '长按横滑或 Shift + Enter 点名，拖入或粘贴文稿可预填草稿' : undefined}
            disabled={blocked} {...(!files && !command ? picker.press : {})} onClick={() => { if (crew || details || files) toggle(); else if (approvalHint) agent.sessions.openTurn(approvalHint); else agent.toggle() }}>
            {!expanded && first && !blocked && <ActivityRing items={items} index={index} />}
            {background && <svg className="fm-island-ring fm-island-progress" viewBox="0 0 30 30" aria-hidden="true" data-busy={background.progress == null}>
              <circle cx="15" cy="15" r={expanded || !first ? 13.6 : 11} pathLength="100" strokeWidth="1.7" data-state="running"
                strokeDasharray={(background.progress == null ? 24 : background.progress * 100) + ' 100'} />
            </svg>}
            {(!hero || watching) && <span className="fm-robot-body" aria-hidden="true">
              <EyeTracker {...islandFace} eyes={mood === 'approval' ? 'Squares' : mood === 'listening' ? 'Dots' : 'Slant'}
                expression={expression} gazeTarget={hero?.mark ?? (home ? idle.gazeTarget : presence.gazeTarget)}
                eyeHeight={mood === 'running' ? .56 : mood === 'listening' ? 1.16 : 1} within="#app" />
            </span>}
            {hero ? <HeroSignal phase={hero.rescue} /> : <RobotEscapeSign phase={presence.phase} reduced={reduced} />}
          </Button>
          </HintTooltip>
          <div className="fm-island-line" data-multiple={multiple} data-bot={command ? mood : undefined} id={lineId} ref={line} inert={!expanded}>
            {!blocked && !command && <IslandDrop onActive={setFiles} onStart={() => setDetails(false)} root={root} project={memberProject} onOpenMember={onOpenMember} onOpenActivity={onOpenActivity} />}
            {files ? null : command ? <IslandCommand key={agent.requested?.draft} /> : details ? <IslandRail key={inspected?.id} feed={feed} projects={projects} current={inspected ?? items[index]} playback={!!playback}
              open={target => choose(() => onOpenActivity?.(target))} close={closeDetails} />
              : approvalHint ? <Button variant="ghost" className="fm-island-link" onClick={() => agent.sessions.openTurn(approvalHint)}>
                <UiIcon icon={SemIcons.shield} size="sm" /><span className="fm-island-stage">查看 Bot 审批</span>
              </Button>
              : replyHint ? <Button variant="ghost" className="fm-island-link" aria-label={replyLabel} onClick={() => agent.sessions.openTurn(replyHint)}>
                <span className="fm-island-stage" role="status">{replyLabel}</span>
              </Button>
              : hint ? <Button variant="ghost" className="fm-island-link" aria-label={hint.taskId ? '查看析境变更摘要' : hint.name + ' 环境有更新 · 刷新'}
                onClick={() => {
                  agent.announceEnvironment(undefined)
                  if (hint.taskId) agent.sessions.openTurn({ actor: 'environment', projectId: hint.project, requestId: hint.taskId })
                  else void agent.sessions.send('environment', '刷新「' + hint.name + '」环境，看看这次改了什么', { env: hint.envId })
                    .then(({ requestId }) => agent.sessions.openTurn({ actor: 'environment', projectId: hint.project, requestId })).catch(e => toast(e.message))
                }}>
                {scout && <MemberFace bot={scout} size={24} />}
                {!hint.taskId && <span className="fm-island-project">{hint.name}</span>}
                <span className="fm-island-stage" role="status">{hint.taskId
                  ? hint.changes ? '析境已同步 · ' + hint.changes + ' 处文件变化' : '析境已核对 · 当前最新'
                  : '环境有更新 · 刷新'}</span>
              </Button>
              : flashOnly ? <Button variant="ghost" className="fm-island-link" onClick={showDetails}>
                <Signal item={flashOnly} /><span className="fm-island-stage" role="status">{flashOnly.stage}</span>
              </Button> : crew ? <IslandCrew project={crew} excerpt={picker.crew?.excerpt}
              dragging={picker.dropping} dragMember={picker.dragMember} onOverflow={setMoreMembers} onSelect={target => {
                const text = picker.takeExcerpt()
                choose(() => onOpenMember?.(target, text))
              }} /> : current ? <>
              <Button variant="ghost" className="fm-island-link"
                {...events} aria-label={actionFor(current) + '，' + summary}
                onClick={() => current.projectId || current.destination ? choose(() => onOpenActivity?.(current)) : showDetails()}>
                <motion.span key={current.id} className="fm-island-content" data-person={!!person(current)} style={{ x }}>
                  {!inRoster(current) && faceFor(current) && <MemberPortrait {...faceFor(current)!} size={24} />}
                  {person(current) && <strong className="fm-island-person">{person(current)}</strong>}
                  {subject && <span className="fm-island-project" role={whisper ? 'status' : undefined}>{subject}</span>}
                  <span key={stageLabel(current)} className="fm-island-stage" data-executing={isStageExecuting(current)}>{stageLabel(current)}</span>
                  {expanded && current.status === 'running' && !!current.startedAt && <Elapsed key={current.startedAt} start={current.startedAt} />}
                  <span className="fm-island-signal"><Signal item={current} /></span>
                </motion.span>
              </Button>
              {detailsButton}
              {memberProject && <CrewButton project={memberProject} onOpen={() => picker.open()} />}
              {!current.approvalId && current.status !== 'running' && <HintTooltip label="仅隐藏这条动态" side="bottom">
                <Button variant="ghost" className="fm-island-dismiss" aria-label={'隐藏动态 ' + (name ?? '创作任务')} onClick={() => {
                  trigger.current?.focus({ preventScroll: true })
                  dismiss(current.id)
                }}><UiIcon icon={SemIcons.close} size="sm" /></Button>
              </HintTooltip>}
              {pager}
            </> : player ? <IslandPlayback onDetails={showDetails} onReturn={projectId => choose(() => onOpenActivity?.({ projectId }))} /> : <>
              {visibleProject && <Button variant="ghost" className="fm-island-link fm-island-recent" {...events}
                aria-label={'继续创作 ' + visibleProject.name} onClick={() => choose(() => onOpenActivity({ projectId: visibleProject.id }))}>
                <motion.span className="fm-island-content" style={{ x }}>
                  <span key={visibleProject.id} className="fm-island-project">{visibleProject.name}</span><span>继续创作</span><UiIcon icon={SemIcons.forward} size="sm" />
                </motion.span>
              </Button>}
              {pager}
              {(!!feed.history.length || !!ambient.length) && detailsButton}
              {memberProject && <CrewButton project={memberProject} onOpen={() => picker.open()} />}
              {newInMain ? <Button variant="ghost" aria-label="新建创作" className="fm-island-new" onClick={() => choose(newInMain)}>
                <UiIcon icon={SemIcons.plus} size="sm" /><span>新建创作</span>
              </Button> : <Button variant="ghost" aria-label="全局搜索" className="fm-island-search" onClick={() => choose(onOpenSearch)}><UiIcon icon={SemIcons.search} size="sm" /></Button>}
            </>}
          </div>
        </motion.div>
        <IslandSatellite open={split} reduced={reduced}
          label={crew ? crewAction : next ? '切换到下一项' : newInMain ? '全局搜索' : '新建创作'}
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
      <RobotIdleStage act={home ? idle.act : null} waking={home && idle.waking}
        presence={presence.phase} reduced={reduced} />
      <span className="sr-only" role="status" aria-atomic="true">{command ? agent.active?.step : details ? null : current || crew ? summary : toolsOpen && visibleProject?.name}</span>
    </div>
    {hero && <HomeRescue dock={hero} source={trigger} idle={idle} reduced={reduced} onEngage={engage}
      label={agent.open ? '收起全局 Bot' : '唤起全局 Bot'} disabled={!!blocked || files || !!crew} onSummon={agent.toggle} />}
    {dock && arrived && createPortal(<RobotArrivalAvatar kind={dock.kind} idle={idle} reduced={reduced} onEngage={engage}
      mood={localMood} column={dock.column} />, dock.node)}
    {dock?.kind === 'welcome' && presence.phase === 'escaping' && !reduced && <>
      <RobotFlight source={trigger} target={dock.node} />
      {createPortal(<span className="fm-robot-landing" aria-hidden="true" />, dock.node)}
    </>}
  </>
}
