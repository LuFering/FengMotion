import { statusOf } from '@/shared/lib/status'
import type { Activity } from '@/app/islandActivity'
import { STAGE_LABEL, type ProjectSummary } from './projects'

export type ProjectLiveTone = 'idle' | 'running' | 'waiting' | 'failed' | 'dirty' | 'done' | 'preview'

export interface ResolvedProjectStatus {
  /** 中文简短状态标签（用于侧栏「最近创作」、项目列表与快速搜索） */
  label: string
  /** 视觉语义色调，驱动圆点颜色与运行呼吸态 */
  tone: ProjectLiveTone
  /** 用于「最近创作」排序与相对时间显示的真实活动时间（ISO） */
  activityAt: string
  /** 是否正被实时活动流覆盖（例如灵动岛同源的运行中/待确认/失败状态） */
  live: boolean
}

function parseMs(iso: string | null | undefined): number {
  if (!iso) return 0
  const n = Date.parse(iso)
  return Number.isFinite(n) ? n : 0
}

function latestIso(...values: Array<string | null | undefined>): string {
  let best = ''
  let bestMs = -1
  for (const value of values) {
    if (!value) continue
    const ms = parseMs(value)
    if (ms > bestMs) {
      bestMs = ms
      best = value
    }
  }
  return best
}

function liveActivityForProject(projectId: string, activities: readonly Activity[] | undefined): Activity | null {
  if (!activities?.length) return null
  const matched = activities.filter((item) => item.projectId === projectId && !item.mock)
  if (!matched.length) return null
  const running = matched.find((item) => item.status === 'running')
  if (running) return running
  const waiting = matched.find((item) => item.status === 'waiting')
  if (waiting) return waiting
  const failed = matched.find((item) => item.status === 'failed')
  if (failed) return failed
  return null
}

/**
 * 项目真实状态的单一前端真相源。
 * 优先级：
 *   1. 全站实时活动流（与顶栏灵动岛同源：running / waiting / failed）
 *   2. 后端派生的 `project.workState`（creating / rendering / awaiting_info / failed / draft_dirty / rendered / preview_ready / idle）
 *   3. 无 `workState` 时的兜底推断（planned / 已有成片 / 初始空项目 / 人工 stage）
 */
export function resolveProjectStatus(
  project: ProjectSummary,
  liveActivities?: readonly Activity[],
): ResolvedProjectStatus {
  const work = project.workState
  const baseAt = latestIso(work?.lastActivityAt, project.updatedAt) || project.updatedAt

  const live = liveActivityForProject(project.id, liveActivities)
  if (live) {
    const liveAt = live.startedAt ? new Date(live.startedAt).toISOString() : baseAt
    const activityAt = latestIso(liveAt, baseAt) || baseAt
    if (live.status === 'running') {
      const isRender = live.source === 'render' || /出片|渲染/.test(live.stage)
      return {
        label: isRender ? '正在出片' : '正在制作',
        tone: 'running',
        activityAt,
        live: true,
      }
    }
    if (live.status === 'waiting') {
      return { label: '待确认', tone: 'waiting', activityAt, live: true }
    }
    if (live.status === 'failed') {
      return { label: '需处理', tone: 'failed', activityAt, live: true }
    }
  }

  if (work) {
    switch (work.state) {
      case 'rendering':
        return { label: '正在出片', tone: 'running', activityAt: baseAt, live: false }
      case 'creating':
        return { label: '正在制作', tone: 'running', activityAt: baseAt, live: false }
      case 'awaiting_info':
        return { label: '待确认', tone: 'waiting', activityAt: baseAt, live: false }
      case 'failed':
        return { label: '需处理', tone: 'failed', activityAt: baseAt, live: false }
      case 'draft_dirty':
        return { label: '待重新出片', tone: 'dirty', activityAt: baseAt, live: false }
      case 'rendered':
        return {
          label: work.latestRenderVersion > 0 ? `已出片 v${work.latestRenderVersion}` : '已出片',
          tone: 'done',
          activityAt: baseAt,
          live: false,
        }
      case 'preview_ready':
        return { label: '可预览', tone: 'preview', activityAt: baseAt, live: false }
      case 'idle':
        return { label: statusOf('idle').label, tone: 'idle', activityAt: baseAt, live: false }
    }
  }

  if (project.planned) {
    return { label: '仅本次会话', tone: 'idle', activityAt: baseAt, live: false }
  }
  if (project.duration > 0) {
    return { label: '已出片', tone: 'done', activityAt: baseAt, live: false }
  }
  if (project.stage === 'idea') {
    return { label: statusOf('idle').label, tone: 'idle', activityAt: baseAt, live: false }
  }
  return {
    label: STAGE_LABEL[project.stage] ?? '状态未确认',
    tone: project.stage === 'done' ? 'done' : project.stage === 'rendering' ? 'running' : 'idle',
    activityAt: baseAt,
    live: false,
  }
}

/** 按真实活动时间降序排列最近项目（不改入参）。 */
export function sortProjectsByActivity(
  projects: readonly ProjectSummary[],
  liveActivities?: readonly Activity[],
): ProjectSummary[] {
  return [...projects].sort((a, b) => {
    const sa = resolveProjectStatus(a, liveActivities)
    const sb = resolveProjectStatus(b, liveActivities)
    if (sa.live && sa.tone === 'running' && !(sb.live && sb.tone === 'running')) return -1
    if (sb.live && sb.tone === 'running' && !(sa.live && sa.tone === 'running')) return 1
    return parseMs(sb.activityAt) - parseMs(sa.activityAt)
  })
}
