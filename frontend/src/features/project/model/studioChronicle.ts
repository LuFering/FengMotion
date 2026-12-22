import type { CreationJob } from '@/features/creation/services/creationClient'
import type { ProjectSummary } from './projects'
import { formatClock } from '@/shared/lib/time'

export type ChronicleRange = 90 | 30 | 7

export type ChronicleJobEvent = Pick<CreationJob, 'createdAt' | 'state'>

export interface ChronicleSnapshot {
  version: number | null
  job: CreationJob | null
  events: ChronicleJobEvent[]
  partial?: boolean
  error?: string
  poster?: string
  size?: { width: number; height: number }
}

export interface DayProjectEntry {
  project: ProjectSummary
  count: number
  rendered: boolean
}

export interface HeatmapCell {
  key: string
  date: Date
  dayLabel: string
  inRange: boolean
  isFuture: boolean
  isToday: boolean
  count: number
  renderedCount: number
  level: 0 | 1 | 2 | 3 | 4
  projects: DayProjectEntry[]
}

export interface CircadianProfile {
  hours: number[]
  maxCount: number
  totalEvents: number
  enoughData: boolean
  peakWindow: string
  peakShare: number
  personaTitle: string
  personaHint: string
}

export interface AspectBreakdown {
  widescreen: number
  portrait: number
  square: number
  unknown: number
}

export interface ChronicleSummary {
  range: ChronicleRange
  activeDays: number
  totalRuns: number
  activeProjectCount: number
  renderedProjectCount: number
  editingProjectCount: number
  draftProjectCount: number
  totalDurationSeconds: number
  totalFrames: number
  weeks: HeatmapCell[][]
  monthMarks: { col: number; label: string }[]
  circadian: CircadianProfile
  aspects: AspectBreakdown
  poeticLine: string
  scaleFootnote: string
  partialHistory: boolean
}

const WEEKDAY_NAMES = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const
const HEATMAP_WEEKS = 16
const MAX_JOB_PAGE = 200

export function localDayStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function localDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** 从完整 CreationJob 列表中只抽取时间汇总所需的最小字段，并剔除非法时间。 */
export function extractJobEvents(jobs: CreationJob[]): ChronicleJobEvent[] {
  return jobs
    .filter((j) => Number.isFinite(Date.parse(j.createdAt)))
    .map(({ createdAt, state }) => ({ createdAt, state }))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
}

const isActiveJobState = (state: string | undefined) =>
  state === 'running' || state === 'accepted' || state === 'cancelling'

const isAttentionJobState = (state: string | undefined) =>
  state === 'awaiting_info' || state === 'failed' || state === 'interrupted'

/** 挑选「手头这部」焦点作品：应用当前打开项目 > 活跃/待处理项目 > 最近有制作记录的未完成项目 > 最近更新项目。 */
export function pickFocusProject(
  projects: ProjectSummary[],
  snapshots: Record<string, ChronicleSnapshot | undefined>,
  currentProjectId?: string | null,
): ProjectSummary | null {
  if (!projects.length) return null
  if (currentProjectId) {
    const exact = projects.find((p) => p.id === currentProjectId)
    if (exact) return exact
  }
  const active = projects.find((p) => isActiveJobState(snapshots[p.id]?.job?.state))
  if (active) return active

  const attention = projects.find((p) => isAttentionJobState(snapshots[p.id]?.job?.state))
  if (attention) return attention

  let latestUnfinished: ProjectSummary | null = null
  let latestEventAt = -Infinity
  for (const p of projects) {
    if (p.stage === 'done') continue
    const newest = snapshots[p.id]?.events[0]
    if (!newest) continue
    const t = Date.parse(newest.createdAt)
    if (Number.isFinite(t) && t > latestEventAt) {
      latestEventAt = t
      latestUnfinished = p
    }
  }
  if (latestUnfinished) return latestUnfinished

  return [...projects].sort((a, b) => {
    const ta = Date.parse(a.updatedAt)
    const tb = Date.parse(b.updatedAt)
    const na = Number.isNaN(ta) ? -Infinity : ta
    const nb = Number.isNaN(tb) ? -Infinity : tb
    return nb - na || a.name.localeCompare(b.name, 'zh-CN', { numeric: true })
  })[0] ?? null
}

/** 根据项目画幅或尺寸归类横屏 / 竖屏 / 方形。 */
export function classifyAspect(size?: { width: number; height: number }): keyof AspectBreakdown {
  if (!size || size.width <= 0 || size.height <= 0) return 'unknown'
  const ratio = size.width / size.height
  if (ratio > 1.15) return 'widescreen'
  if (ratio < 0.87) return 'portrait'
  return 'square'
}

export function formatAspectLabel(size?: { width: number; height: number }): string {
  const kind = classifyAspect(size)
  if (kind === 'widescreen') return '16:9'
  if (kind === 'portrait') return '9:16'
  if (kind === 'square') return '1:1'
  return ''
}

/** 24 小时片场生物钟：严格按本地自然小时统计真实制作记录，样本不足时不造假波形。 */
export function buildCircadianProfile(hours: number[]): CircadianProfile {
  const totalEvents = hours.reduce((acc, n) => acc + n, 0)
  const maxCount = hours.reduce((m, n) => (n > m ? n : m), 0)
  if (totalEvents < 3 || maxCount === 0) {
    return {
      hours,
      maxCount,
      totalEvents,
      enoughData: false,
      peakWindow: '',
      peakShare: 0,
      personaTitle: '节律形成中',
      personaHint: '累计 3 轮以上制作记录后，自动绘出你的片场生物钟',
    }
  }

  const slots = [
    { name: '深夜剪辑型', window: '21:00–02:00', indices: [21, 22, 23, 0, 1] },
    { name: '晨光创作型', window: '06:00–11:00', indices: [6, 7, 8, 9, 10] },
    { name: '午后打磨型', window: '12:00–17:00', indices: [12, 13, 14, 15, 16] },
    { name: '暮色片场型', window: '17:00–21:00', indices: [17, 18, 19, 20] },
  ]
  let best = slots[0]
  let bestCount = -1
  for (const slot of slots) {
    const sum = slot.indices.reduce((acc, h) => acc + (hours[h] ?? 0), 0)
    if (sum > bestCount) {
      bestCount = sum
      best = slot
    }
  }
  const peakShare = Math.round((bestCount / totalEvents) * 100)
  if (peakShare < 34) {
    return {
      hours,
      maxCount,
      totalEvents,
      enoughData: true,
      peakWindow: '全天均衡',
      peakShare,
      personaTitle: '全天候片场型',
      personaHint: '灵感分布均匀，各个时段都有稳定推进',
    }
  }
  return {
    hours,
    maxCount,
    totalEvents,
    enoughData: true,
    peakWindow: best.window,
    peakShare,
    personaTitle: best.name,
    personaHint: `${best.window} 占 ${peakShare}%`,
  }
}

export function buildDateStamp(now: Date): string {
  return `${now.getFullYear()} · ${String(now.getMonth() + 1).padStart(2, '0')} · ${String(now.getDate()).padStart(2, '0')} · ${WEEKDAY_NAMES[now.getDay()]}`
}

export function buildGreetingTitle(now: Date): string {
  const hour = now.getHours()
  if (hour < 6 || hour >= 18) return '晚上好，继续雕琢你的光影'
  if (hour < 12) return '早上好，新的一场创作开始了'
  return '下午好，看看手头的片子'
}

function buildScaleFootnote(totalDurationSeconds: number, totalRuns: number, range: ChronicleRange, projectCount: number): string {
  if (totalDurationSeconds > 0) {
    const frames = Math.round(totalDurationSeconds * 30)
    const clock = formatClock(totalDurationSeconds)
    const frameStr = frames.toLocaleString('zh-CN')
    if (totalDurationSeconds < 60) {
      return `累计 ${clock} 成片时长，约合 ${frameStr} 帧画面 · 相当于一支精炼预告片`
    }
    if (totalDurationSeconds < 420) {
      const shorts = Math.max(1, Math.round((totalDurationSeconds / 180) * 10) / 10)
      return `累计 ${clock} 成片时长，约合 ${frameStr} 帧画面 · 约合 ${shorts} 支短片体量`
    }
    const mins = Math.round((totalDurationSeconds / 60) * 10) / 10
    return `累计 ${clock} 成片时长，约合 ${frameStr} 帧画面 · 已汇成 ${mins} 分钟独立作品集`
  }
  if (totalRuns > 0) {
    return `近 ${range} 天已留下 ${totalRuns} 轮创作迭代，定稿后将自动汇总成片帧数`
  }
  return `当前共 ${projectCount} 部作品，提交制作后这里会按天记录你的创作光场`
}

function buildPoeticLine(
  range: ChronicleRange,
  activeDays: number,
  totalRuns: number,
  activeProjectCount: number,
  totalDurationSeconds: number,
  projectCount: number,
): string {
  if (totalRuns > 0) {
    const durPart = totalDurationSeconds > 0 ? `，累计打磨出 ${formatClock(totalDurationSeconds)} 成片画面` : ''
    return `近 ${range} 天有 ${activeDays} 天在片场推进，跨越 ${activeProjectCount} 部作品完成 ${totalRuns} 轮迭代${durPart}。`
  }
  if (projectCount > 0) {
    return `近 ${range} 天暂未有新的制作提交，当前共收录 ${projectCount} 部作品，随时可以从手头这部继续。`
  }
  return '第一部作品，从一个念头开始。'
}

/** 汇总近 90 / 30 / 7 天的真实创作数据，输出帧格热力图、24h 生物钟、画幅与阶段构成。 */
export function buildChronicleSummary(
  projects: ProjectSummary[],
  snapshots: Record<string, ChronicleSnapshot | undefined>,
  range: ChronicleRange,
  now: Date = new Date(),
): ChronicleSummary {
  const today = localDayStart(now)
  const todayKey = localDayKey(today)
  const rangeStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (range - 1))

  // 以包含今天的周一作为最后一周起点，向前铺满 HEATMAP_WEEKS 周（共 112 天）
  const mondayOffset = (today.getDay() + 6) % 7 // Mon=0 .. Sun=6
  const lastWeekMonday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - mondayOffset)
  const gridStart = new Date(
    lastWeekMonday.getFullYear(),
    lastWeekMonday.getMonth(),
    lastWeekMonday.getDate() - (HEATMAP_WEEKS - 1) * 7,
  )

  const cellMap = new Map<string, HeatmapCell>()
  const weeks: HeatmapCell[][] = []
  const monthMarks: { col: number; label: string }[] = []
  let prevMonth = -1

  for (let col = 0; col < HEATMAP_WEEKS; col++) {
    const week: HeatmapCell[] = []
    for (let row = 0; row < 7; row++) {
      const date = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + col * 7 + row)
      const key = localDayKey(date)
      const isFuture = date.getTime() > today.getTime()
      const inRange = !isFuture && date.getTime() >= rangeStart.getTime()
      const cell: HeatmapCell = {
        key,
        date,
        dayLabel: `${date.getMonth() + 1} 月 ${date.getDate()} 日`,
        inRange,
        isFuture,
        isToday: key === todayKey,
        count: 0,
        renderedCount: 0,
        level: 0,
        projects: [],
      }
      cellMap.set(key, cell)
      week.push(cell)
    }
    const firstValid = week.find((c) => !c.isFuture) ?? week[0]
    const month = firstValid.date.getMonth()
    if (month !== prevMonth && (col === 0 || col - (monthMarks.at(-1)?.col ?? -99) >= 3)) {
      monthMarks.push({ col, label: `${month + 1} 月` })
      prevMonth = month
    }
    weeks.push(week)
  }

  // 聚合真实制作事件（用于热力图 + 时间窗统计 + 24h 生物钟）
  const rangeActiveDayKeys = new Set<string>()
  const rangeActiveProjects = new Set<string>()
  const hours = Array.from({ length: 24 }, () => 0)
  let totalRuns = 0
  let partialHistory = false

  for (const project of projects) {
    const snap = snapshots[project.id]
    if (!snap) continue
    if (snap.partial || snap.error || snap.events.length >= MAX_JOB_PAGE) partialHistory = true

    for (const ev of snap.events) {
      const parsed = Date.parse(ev.createdAt)
      if (!Number.isFinite(parsed) || parsed > now.getTime() + 60_000) continue
      const at = new Date(parsed)
      const key = localDayKey(at)
      const rendered = ev.state === 'rendered'

      // 填充热力格
      const cell = cellMap.get(key)
      if (cell && !cell.isFuture) {
        cell.count += 1
        if (rendered) cell.renderedCount += 1
        const existing = cell.projects.find((entry) => entry.project.id === project.id)
        if (existing) {
          existing.count += 1
          existing.rendered = existing.rendered || rendered
        } else {
          cell.projects.push({ project, count: 1, rendered })
        }
      }

      // 纳入当前时间窗（90 / 30 / 7 天）
      if (localDayStart(at).getTime() >= rangeStart.getTime()) {
        totalRuns += 1
        rangeActiveDayKeys.add(key)
        rangeActiveProjects.add(project.id)
        hours[at.getHours()] += 1
      }
    }
  }

  // 计算热力亮度阶梯（0 静默，1~3 迭代密度，4 当日存在真实渲染定稿）
  for (const cell of cellMap.values()) {
    if (cell.count <= 0) {
      cell.level = 0
    } else if (cell.renderedCount > 0) {
      cell.level = 4
    } else if (cell.count >= 4) {
      cell.level = 3
    } else if (cell.count >= 2) {
      cell.level = 2
    } else {
      cell.level = 1
    }
    cell.projects.sort((a, b) => Number(b.rendered) - Number(a.rendered) || b.count - a.count)
  }

  // 统计项目阶段、画幅与真实总时长
  let renderedProjectCount = 0
  let editingProjectCount = 0
  let draftProjectCount = 0
  let totalDurationSeconds = 0
  const aspects: AspectBreakdown = { widescreen: 0, portrait: 0, square: 0, unknown: 0 }

  for (const project of projects) {
    const snap = snapshots[project.id]
    if (project.stage === 'done') {
      renderedProjectCount += 1
    } else if (snap?.version || project.stage === 'editing' || project.stage === 'rendering') {
      editingProjectCount += 1
    } else {
      draftProjectCount += 1
    }
    if (Number.isFinite(project.duration) && project.duration > 0) {
      totalDurationSeconds += project.duration
    }
    aspects[classifyAspect(snap?.size)] += 1
  }

  const activeDays = rangeActiveDayKeys.size
  const totalFrames = Math.round(totalDurationSeconds * 30)
  const circadian = buildCircadianProfile(hours)

  return {
    range,
    activeDays,
    totalRuns,
    activeProjectCount: rangeActiveProjects.size,
    renderedProjectCount,
    editingProjectCount,
    draftProjectCount,
    totalDurationSeconds,
    totalFrames,
    weeks,
    monthMarks,
    circadian,
    aspects,
    poeticLine: buildPoeticLine(
      range,
      activeDays,
      totalRuns,
      rangeActiveProjects.size,
      totalDurationSeconds,
      projects.length,
    ),
    scaleFootnote: buildScaleFootnote(totalDurationSeconds, totalRuns, range, projects.length),
    partialHistory,
  }
}
