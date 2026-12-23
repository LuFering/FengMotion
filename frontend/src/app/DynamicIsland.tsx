import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { UiIcon, SemIcons, STATUS_ICONS } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import type { ShellAgentActivity, ShellAgentStatus } from './AppTitleBar'

const ACTIVITY_STATUS = {
  running: { label: '执行中', icon: STATUS_ICONS.running },
  waiting: { label: '待补充', icon: STATUS_ICONS.waiting },
  failed: { label: '失败', icon: STATUS_ICONS.failed },
  completed: { label: '已完成', icon: STATUS_ICONS.done },
  cancelled: { label: '已取消', icon: STATUS_ICONS.idle },
} as const

function formatElapsed(startedAt: number | null, now: number): string {
  if (!startedAt || !Number.isFinite(startedAt)) return ''
  const sec = Math.max(0, Math.floor((now - startedAt) / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function formatActivityTime(startedAt: number | undefined): string {
  if (!startedAt || !Number.isFinite(startedAt)) return ''
  return new Date(startedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
}

export interface DynamicIslandProps {
  agentStatus: ShellAgentStatus
  onOpenSearch: () => void
  onNavigateHome?: () => void
  onJumpToProject?: (projectId: string) => void
}

const ORB_SIZE = 30
const COMPACT_HEIGHT = 30
const EXPANDED_MAX_W = 416
const FALLBACK_EXPANDED_H = 122

/**
 * 顶部中枢灵动岛（Apple Dynamic Island × EyeTracker）：
 * - 使用单一容器的显式 width / height / borderRadius 弹簧形变 + 固定宽内部揭示层，
 *   避免 FLIP scaleX/Y 压扁文本、避免 AnimatePresence mode="wait" 的先停顿再弹出，
 *   并彻底隔离 CSS transform transition，保证 60/120fps 顺滑收放。
 */
export function DynamicIsland({
  agentStatus,
  onOpenSearch,
  onNavigateHome,
  onJumpToProject,
}: DynamicIslandProps) {
  const [expanded, setExpanded] = useState(false)
  const [settledExpanded, setSettledExpanded] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [viewportW, setViewportW] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth))
  const [expandedH, setExpandedH] = useState(FALLBACK_EXPANDED_H)
  const [compactW, setCompactW] = useState(260)

  const shellRef = useRef<HTMLDivElement>(null)
  const expandedContentRef = useRef<HTMLDivElement>(null)
  const compactContentRef = useRef<HTMLDivElement>(null)

  const osReduced = useReducedMotion()
  const appReduced = typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduce'
  const reduced = Boolean(osReduced || appReduced)

  const isRunning = agentStatus.state === 'running'
  const isWaiting = agentStatus.state === 'waiting'
  const isFailed = agentStatus.state === 'failed'
  const isIdle = agentStatus.state === 'idle'
  const isOrb = isIdle && !expanded

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onResize = () => setViewportW(window.innerWidth)
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    if (!isRunning || !agentStatus.startedAt) return
    const tick = window.requestAnimationFrame(() => setNow(Date.now()))
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => {
      window.cancelAnimationFrame(tick)
      window.clearInterval(timer)
    }
  }, [isRunning, agentStatus.startedAt])

  /* 点外部或按 Esc 立即收起灵动岛 */
  useEffect(() => {
    if (!expanded) return
    const onPointerDown = (e: PointerEvent) => {
      if (shellRef.current && !shellRef.current.contains(e.target as Node)) {
        setSettledExpanded(false)
        setExpanded(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault()
        setSettledExpanded(false)
        setExpanded(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [expanded])

  /* 实测展开层真实高度（固定宽度下测量，动画期间零文本折行） */
  useLayoutEffect(() => {
    if (!expanded) return
    const el = expandedContentRef.current
    if (!el) return
    const measure = () => {
      const h = Math.ceil(el.getBoundingClientRect().height)
      if (h > 40) setExpandedH(h)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [expanded, agentStatus.items.length, agentStatus.state, agentStatus.headline, viewportW])

  /* 实测实时活动药丸的自然宽度 */
  useLayoutEffect(() => {
    if (expanded || isOrb) return
    const el = compactContentRef.current
    if (!el) return
    const measure = () => {
      const maxW = Math.max(160, Math.min(360, viewportW - 260))
      const w = Math.ceil(el.scrollWidth)
      if (w > 0) setCompactW(Math.min(maxW, Math.max(140, w)))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [expanded, isOrb, agentStatus.state, agentStatus.headline, agentStatus.projectName, agentStatus.runningCount, viewportW])

  const elapsed = isRunning ? formatElapsed(agentStatus.startedAt, now) : ''
  const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
  const expandedW = Math.max(260, Math.min(EXPANDED_MAX_W, viewportW - 24))

  const botShape = isRunning ? 'Hexagon' : isFailed || isWaiting ? 'Cube' : 'Ball'
  const botEyes = isFailed || isWaiting ? 'Dots' : 'Slant'

  /* Apple 灵动岛弹簧曲线：展开柔韧带微回弹，收起干脆利落不发粘 */
  const shellTransition = reduced
    ? { duration: 0.01 }
    : expanded
      ? { type: 'spring' as const, stiffness: 390, damping: 29, mass: 0.74 }
      : { type: 'spring' as const, stiffness: 460, damping: 35, mass: 0.72 }

  const activeHeadline = agentStatus.items[0]?.mock
    ? `演示 · ${agentStatus.headline}`
    : agentStatus.headline

  const openIsland = () => {
    setSettledExpanded(false)
    setExpanded(true)
  }

  const closeIsland = () => {
    setSettledExpanded(false)
    setExpanded(false)
  }

  const jumpProject = (projectId: string) => {
    closeIsland()
    onJumpToProject?.(projectId)
  }

  const targetWidth = expanded ? expandedW : isOrb ? ORB_SIZE : compactW
  const targetHeight = expanded ? expandedH : isOrb ? ORB_SIZE : COMPACT_HEIGHT
  const targetRadius = expanded ? 22 : 15

  return (
    <div
      ref={shellRef}
      className="fm-agent-bar-shell fm-island-anchor"
      data-state={agentStatus.state}
      data-expanded={expanded || undefined}
      data-orb={isOrb || undefined}
    >
      <motion.div
        className="fm-island"
        data-state={agentStatus.state}
        data-expanded={expanded || undefined}
        data-settled={settledExpanded || undefined}
        data-orb={isOrb || undefined}
        initial={false}
        animate={{
          width: targetWidth,
          height: targetHeight,
          borderRadius: targetRadius,
        }}
        whileHover={!expanded && !reduced ? { scale: isOrb ? 1.08 : 1.02 } : undefined}
        whileTap={!expanded && !reduced ? { scale: 0.96 } : undefined}
        transition={shellTransition}
        onAnimationComplete={() => {
          if (expanded) setSettledExpanded(true)
        }}
      >
        {isRunning && <span className="fm-island-glow" aria-hidden="true" />}

        <AnimatePresence initial={false}>
          {isOrb && (
            <motion.div
              key="orb"
              className="fm-island-layer fm-island-orb-wrap"
              initial={reduced ? false : { opacity: 0, scale: 0.72 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.72 }}
              transition={{ duration: reduced ? 0.01 : 0.14, ease: [0.22, 1, 0.36, 1] }}
            >
              <HintTooltip label="Agent 待机中" meta="点击展开" side="bottom" sideOffset={8}>
                <button
                  type="button"
                  className="fm-island-orb-trigger"
                  aria-expanded={false}
                  aria-label="Agent 待机中，点击展开灵动岛"
                  onClick={openIsland}
                >
                  <EyeTracker
                    size={22}
                    shape={botShape}
                    eyes={botEyes}
                    eyeScale={1.55}
                    follow={72}
                    bounce={36}
                    within="#app"
                    interactive={false}
                    className="fm-island-eyt"
                  />
                </button>
              </HintTooltip>
            </motion.div>
          )}

          {!expanded && !isOrb && (
            <motion.div
              key="compact"
              ref={compactContentRef}
              className="fm-island-layer fm-island-compact"
              initial={reduced ? false : { opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.94 }}
              transition={{ duration: reduced ? 0.01 : 0.14, ease: [0.22, 1, 0.36, 1] }}
            >
              <button
                type="button"
                className="fm-island-main-trigger"
                aria-expanded={false}
                aria-label={`展开灵动岛：${activeHeadline}`}
                onClick={openIsland}
              >
                <span className="fm-island-bot" data-state={agentStatus.state} aria-hidden="true">
                  <EyeTracker
                    size={20}
                    shape={botShape}
                    eyes={botEyes}
                    eyeScale={1.55}
                    follow={72}
                    bounce={36}
                    within="#app"
                    interactive={false}
                    className="fm-island-eyt"
                  />
                  <span className="fm-island-status-dot" data-state={agentStatus.state} />
                </span>

                <span className="fm-island-live-copy">
                  {agentStatus.projectName && (
                    <span className="fm-island-project">{agentStatus.projectName}</span>
                  )}
                  {agentStatus.projectName && <span className="fm-island-sep-dot" aria-hidden="true">·</span>}
                  <span className="fm-island-headline">{activeHeadline}</span>
                </span>

                {isRunning && (
                  <span className="fm-island-live-right">
                    {agentStatus.runningCount > 1 && (
                      <span className="fm-island-multi">+{agentStatus.runningCount - 1}</span>
                    )}
                    {elapsed && <span className="fm-island-elapsed">{elapsed}</span>}
                    <span className="fm-island-eq" aria-hidden="true">
                      <i /><i /><i /><i />
                    </span>
                  </span>
                )}

                {isWaiting && <span className="fm-island-pill-tag" data-tone="warn">待补充</span>}
                {isFailed && <span className="fm-island-pill-tag" data-tone="bad">需处理</span>}
              </button>
            </motion.div>
          )}

          {expanded && (
            <motion.div
              key="expanded"
              ref={expandedContentRef}
              className="fm-island-layer fm-island-expanded"
              style={{ width: expandedW }}
              role="region"
              aria-label="Agent 灵动岛控制台"
              initial={reduced ? false : { opacity: 0, y: -6, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.96 }}
              transition={reduced
                ? { duration: 0.01 }
                : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            >
              <div className="fm-island-exp-head">
                <div className="fm-island-exp-hero">
                  <span className="fm-island-exp-bot" data-state={agentStatus.state}>
                    <EyeTracker
                      size={36}
                      shape={botShape}
                      eyes={botEyes}
                      eyeScale={1.4}
                      follow={78}
                      bounce={40}
                      within="#app"
                      interactive
                      className="fm-island-eyt-lg"
                    />
                  </span>
                  <div className="fm-island-exp-title">
                    <div className="fm-island-exp-row">
                      <strong>
                        {isRunning
                          ? (agentStatus.projectName || '正在创作')
                          : isWaiting
                            ? '等待你的补充'
                            : isFailed
                              ? '制作任务需要处理'
                              : 'FengMotion Agent'}
                      </strong>
                      {isRunning && elapsed && <span className="fm-island-elapsed">{elapsed}</span>}
                    </div>
                    <p>
                      {isIdle
                        ? '随时待命 · 戳戳小机器人或按 Ctrl+K 快速跳转'
                        : activeHeadline}
                    </p>
                  </div>
                </div>

                <div className="fm-island-exp-tools">
                  {isRunning && (
                    <span className="fm-island-eq fm-island-eq-lg" aria-hidden="true">
                      <i /><i /><i /><i />
                    </span>
                  )}
                  <HintTooltip label="快速搜索" kbd={[isMac ? '⌘' : 'Ctrl', 'K']} side="bottom" sideOffset={8}>
                    <button
                      type="button"
                      className="fm-island-exp-icon"
                      aria-label="快速搜索"
                      onClick={() => {
                        closeIsland()
                        onOpenSearch()
                      }}
                    >
                      <UiIcon icon={SemIcons.search} size="xs" />
                    </button>
                  </HintTooltip>
                  <HintTooltip label="收起灵动岛" kbd="Esc" side="bottom" sideOffset={8}>
                    <button
                      type="button"
                      className="fm-island-exp-icon"
                      aria-label="收起灵动岛"
                      onClick={closeIsland}
                    >
                      <UiIcon icon={SemIcons.close} size="xs" />
                    </button>
                  </HintTooltip>
                </div>
              </div>

              <div className="fm-island-exp-body">
                {agentStatus.items.length === 0 ? (
                  <div className="fm-island-exp-idle-actions">
                    <button
                      type="button"
                      className="fm-island-quick-btn"
                      onClick={() => {
                        closeIsland()
                        onNavigateHome?.()
                      }}
                    >
                      <UiIcon icon={SemIcons.sparkles} size="xs" />
                      <span>开始新创作</span>
                    </button>
                    <button
                      type="button"
                      className="fm-island-quick-btn"
                      onClick={() => {
                        closeIsland()
                        onOpenSearch()
                      }}
                    >
                      <UiIcon icon={SemIcons.search} size="xs" />
                      <span>快速检索项目</span>
                      <kbd>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
                    </button>
                  </div>
                ) : (
                  <ul className="fm-island-act-list" aria-label="Agent 活动记录">
                    {agentStatus.items.map((item: ShellAgentActivity) => {
                      const st = ACTIVITY_STATUS[item.status]
                      const itemElapsed = item.status === 'running'
                        ? formatElapsed(item.startedAt ?? null, now)
                        : formatActivityTime(item.startedAt)
                      return (
                        <li key={item.id} className="fm-island-act-row" data-status={item.status}>
                          <span className="fm-island-act-ico" aria-hidden="true">
                            <UiIcon
                              icon={st.icon}
                              size="sm"
                              className={item.status === 'running' ? 'ico-spin' : undefined}
                            />
                          </span>
                          <div className="fm-island-act-copy">
                            <div className="fm-island-act-top">
                              <strong>{item.projectName}</strong>
                              <small>
                                <span>{st.label}</span>
                                {itemElapsed && <time>{itemElapsed}</time>}
                              </small>
                            </div>
                            <p>{item.mock && '演示 · '}{item.stageText}</p>
                            {item.detail && <span className="fm-island-act-detail">{item.detail}</span>}
                          </div>
                          {item.projectId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              type="button"
                              className="fm-island-act-jump"
                              onClick={() => jumpProject(item.projectId!)}
                            >
                              打开
                            </Button>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              {isRunning && (
                <div className="fm-island-progress-track" aria-hidden="true">
                  <span className="fm-island-progress-bar" />
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  )
}
