/**
 * 步骤画布的纯布局（与组件分开，定向测试可直接 import，不牵动 React Flow 组件文件）。
 *
 * - 卡片按原顺序落到网格里（窄窗 1 列 / 常规 3 列），避免 10+ 张排成横向长龙；
 * - 用户拖过的位置优先（`sourceStepPositions`），没拖过的新步骤按网格补位；
 * - 精确计算每个节点实际被连线使用的端口，隐藏未连接的孤立端口；
 * - 连线只有 i → i+1，表示原顺序，不可删、不可重连。
 */
import { MarkerType, type Edge, type Node } from '@xyflow/react'
import type { SourceStepView } from '@/features/workflow/model/sourceSkillWorkflow'

export function columnsForWidth(width: number): number {
  if (width <= 760) return 1
  return 3
}

export const SOURCE_STEP_COL_GAP = 336
export const SOURCE_STEP_ROW_GAP = 256
export const stepRowGap = (columns: number) => columns === 1 ? 216 : SOURCE_STEP_ROW_GAP

export interface SourceStepPortMask {
  in: boolean
  out: boolean
  top: boolean
  bottom: boolean
}

/** 卡片数据里与位置无关的部分：选中回调由组件在绘制时注入，避免保存进节点后被丢 */
export interface SourceStepNodeData {
  runningElsewhere: boolean
  selected: boolean
  onSelect: (stepId: string) => void
  projectId?: string | null
}

/** 根据顺序位置与每行列数，精确推导该节点哪些端口有连线接入/接出。 */
export function sourceStepPorts(index: number, total: number, columns: number): SourceStepPortMask {
  const cols = Math.max(1, columns)
  const hasPrev = index > 0
  const hasNext = index < total - 1
  const prevTurn = hasPrev && index % cols === 0
  const nextTurn = hasNext && (index + 1) % cols === 0
  return {
    in: hasPrev && !prevTurn,
    top: hasPrev && prevTurn,
    out: hasNext && !nextTurn,
    bottom: hasNext && nextTurn,
  }
}

export function layoutSourceSteps(
  steps: SourceStepView[],
  positions: Record<string, { x: number; y: number }> | undefined,
  columns: number,
  nodeData?: SourceStepNodeData,
): Node[] {
  const total = steps.length
  return steps.map((view, index) => {
    const saved = positions?.[view.id]
    const row = Math.floor(index / columns)
    const reverse = row % 2 === 1
    const col = reverse ? columns - 1 - index % columns : index % columns
    return {
      id: `skill-step:${view.id}`,
      type: 'skill-step',
      position: saved ?? { x: col * SOURCE_STEP_COL_GAP, y: row * stepRowGap(columns) },
      data: { view, reverse, ports: sourceStepPorts(index, total, columns), ...nodeData },
      draggable: true,
      connectable: false,
      deletable: false,
      selectable: true,
    }
  })
}

export function orderedSourceEdges(steps: Array<Pick<SourceStepView, 'id'> & { status?: SourceStepView['status'] }>, columns = 3): Edge[] {
  return steps.slice(1).map((view, index) => {
    const prev = steps[index]
    const completed = prev.status === 'completed'
    const activeFlow = completed && (view.status === 'running' || view.status === 'needs_input')
    const stroke = activeFlow
      ? 'var(--acc)'
      : completed
        ? 'var(--ok)'
        : 'var(--wf-step-edge, var(--tx3))'
    return {
      id: `skill-order:${prev.id}->${view.id}`,
      source: `skill-step:${prev.id}`,
      target: `skill-step:${view.id}`,
      sourceHandle: (index + 1) % columns === 0 ? 'bottom' : 'out',
      targetHandle: (index + 1) % columns === 0 ? 'top' : 'in',
      deletable: false,
      selectable: false,
      focusable: false,
      reconnectable: false,
      animated: activeFlow,
      type: 'smoothstep',
      markerEnd: { type: MarkerType.ArrowClosed, width: 11, height: 11, color: stroke },
      style: {
        stroke,
        strokeWidth: completed || activeFlow ? 1.85 : 1.35,
      },
    }
  })
}

/** 只有真正的「原顺序」边：用于测试判断没有自由连线 */
export function isOrderedSourceEdge(edge: Pick<Edge, 'source' | 'target'>, steps: Array<Pick<SourceStepView, 'id'>>): boolean {
  const pairs = new Set(steps.slice(1).map((view, index) => `skill-step:${steps[index].id}->skill-step:${view.id}`))
  return pairs.has(`${edge.source}->${edge.target}`)
}
