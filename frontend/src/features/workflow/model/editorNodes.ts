import type { SemIcons } from '@/shared/icons/UiIcon'
import { type Node } from '@xyflow/react'
import { QUALITY_QUESTIONS, type GateEval, type WorkflowRun, type WfNodeStatus } from '@/features/workflow/services/workflowService'
import type { NodeCapability } from '@/features/workflow/services/workflowCapabilities'

export const NODE_ICONS: Record<string, keyof typeof SemIcons> = {
  prompt: 'fileText', refs: 'image', capability: 'layers', create: 'creations', review: 'scan',
  delivery: 'fileVerified', 'skill-step': 'puzzle', station: 'bot', manual: 'checkSquare',
}

export type FmNodeData = {
  defType: string
  params: Record<string, unknown>
  status: WfNodeStatus | 'idle'
  gateEval?: GateEval | null
  laneSummary?: string
  onToggleLane?: () => void
  onQuickRun?: () => void
  preparation?: string
  executionLabel?: string
  renderMode?: 'real' | 'demo'
  renderFile?: string
  memberControl?: React.ReactNode
  monitor?: { url: string; label: string }
  reviewMatches?: boolean
  /** 这个节点在当前条件下怎么执行（services/workflowCapabilities.ts） */
  capability?: NodeCapability
}

export type FmNode = Node<FmNodeData, 'fm' | 'lane'>

export const ARTIFACT_STATUS_LABEL: Record<string, string> = {
  missing: '尚无产物',
  draft: '草稿',
  candidate: '待确认',
  confirmed: '已确认',
}

export function reviewProgress(params: Record<string, unknown>) {
  const checks = (params.checks as Record<string, boolean> | undefined) ?? {}
  const custom = Array.isArray(params.customChecklist) ? params.customChecklist.map(String).filter(Boolean) : []
  const allQuestions = Array.from(new Set([...custom, ...QUALITY_QUESTIONS]))
  const doneCount = allQuestions.filter((question) => checks[question] === true).length
  return { checks, allQuestions, doneCount }
}

export function creationModeLabel(mode: unknown) {
  if (mode === 'production') return '正式'
  if (mode === 'prototype') return '原型'
  if (mode === 'demo') return '演示'
  return mode == null || mode === 'sketch' ? '草稿' : ''
}

export function pfSummary(defType: string, p: Record<string, unknown>): string {
  switch (defType) {
    case 'prompt':
      return String(p.text ?? '').trim() ? `${String(p.text).trim().slice(0, 42)}…` : '尚未填写提示词'
    case 'refs': {
      const na = ((p.assetIds as string[] | undefined) ?? []).length
      const nr = ((p.refSegmentIds as string[] | undefined) ?? []).length
      return na + nr === 0 ? '未添加参考 · 可直接创作' : `${na} 项素材 · ${nr} 条参考`
    }
    case 'capability': {
      const n = ((p.techniqueIds as string[] | undefined) ?? []).length
      return n ? `${n} 项能力候选（只检索）` : '未选择能力'
    }
    case 'create':
      return '制作与渲染'
    case 'review': {
      const { checks, allQuestions, doneCount } = reviewProgress(p)
      if (checks.done && !checks.rework && p.reviewedVersion) return '已审片 · v' + String(p.reviewedVersion)
      if (checks.rework && !checks.done) return '需要修改 · 待返工'
      return `质量要求已确认 ${doneCount}/${allQuestions.length}`
    }
    case 'delivery':
      return String(p.notes ?? '').trim() ? String(p.notes).trim().slice(0, 42) : '等待审片通过后输出'
    default:
      return ''
  }
}

export const NODE_COPY: Record<string, { title: string; description: string }> = {
  prompt: { title: '创作需求', description: '写下目标、要求与必须保留的细节' },
  refs: { title: '素材与参考', description: '添加素材，确定参考的使用边界' },
  capability: { title: '创作能力', description: '选取适合当前画面的技法与组件' },
  create: { title: '制作与渲染', description: '配置制作方式与输出规格' },
  review: { title: '审片与修改', description: '查看结果，选择通过或记录修改要求' },
  delivery: { title: '交付', description: '审片通过最新一次渲染后输出成片' },
}

/* ── Inspector ───────────────────────────────────────────────────── */

export const RUN_STATUS_TXT: Record<string, string> = {
  pending: '待处理',
  running: '运行中',
  completed: '已完成',
  failed: '失败',
  skipped: '已跳过',
  awaiting_info: '等待补充',
  cancelled: '已取消',
}

export function workflowRunStatus(run: WorkflowRun) {
  if (run.status === 'awaiting_info' && Object.values(run.nodeIO ?? {}).some(io => io.outputs.status === 'awaiting_review')) {
    return '待审片交付'
  }
  return RUN_STATUS_TXT[run.status] ?? run.status
}

/** 方向键微移选中的节点（与 React Flow 原生键盘步进一致：5px，Shift 20px）。 */
export function nudgeSelectedNodes(nodes: FmNode[], key: string, shift = false): FmNode[] {
  const step = shift ? 20 : 5
  const dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0
  const dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0
  if (!dx && !dy) return nodes
  let changed = false
  const next = nodes.map((n) => {
    if (!n.selected) return n
    changed = true
    return { ...n, position: { x: n.position.x + dx, y: n.position.y + dy } }
  })
  return changed ? next : nodes
}

/** 折叠 / 展开一条泳道，并同步子节点显隐与泳道高度（纯函数，便于撤销与测试）。 */
export function toggleLaneInNodes(nodes: FmNode[], laneId: string): FmNode[] {
  const lane = nodes.find((n) => n.id === laneId)
  if (!lane) return nodes
  const collapsed = !lane.data.params.collapsed
  return nodes.map((n) => {
    if (n.id === laneId) {
      return {
        ...n,
        data: { ...n.data, params: { ...n.data.params, collapsed } },
        style: { ...n.style, height: collapsed ? 44 : 300 },
      }
    }
    if (n.parentId === laneId) return { ...n, hidden: collapsed }
    return n
  })
}
