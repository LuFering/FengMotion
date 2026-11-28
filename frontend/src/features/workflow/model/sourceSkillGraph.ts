/**
 * 步骤画布的纯布局（与组件分开，定向测试可直接 import，不牵动 React Flow 组件文件）。
 *
 * - 卡片按原顺序落到网格里（窄窗 1 列 / 常规 3 列），避免 10+ 张排成横向长龙；
 * - 用户拖过的位置优先（`sourceStepPositions`），没拖过的新步骤按网格补位；
 * - 连线只有 i → i+1，表示原顺序，不可删、不可重连。
 */
import type { Edge, Node } from '@xyflow/react'
import type { SourceStepView } from '@/features/workflow/model/sourceSkillWorkflow'

/**
 * 每行卡片数：窄窗 1、常规 3。
 * 不再用 5 列——5 列要塞进侧栏挤窄后的画布，只能整体缩到 7px 左右，13px 正文根本看不清。
 * 多出来的步骤向下折行即可。
 */
export function columnsForWidth(width: number): number {
  if (width < 760) return 1
  return 3
}

export const SOURCE_STEP_COL_GAP = 296
export const SOURCE_STEP_ROW_GAP = 196

/** 卡片数据里与位置无关的部分：选中回调由组件在绘制时注入，避免保存进节点后被丢 */
export interface SourceStepNodeData {
  runningElsewhere: boolean
  selected: boolean
  onSelect: (stepId: string) => void
}

export function layoutSourceSteps(
  steps: SourceStepView[],
  positions: Record<string, { x: number; y: number }> | undefined,
  columns: number,
  nodeData?: SourceStepNodeData,
): Node[] {
  return steps.map((view, index) => {
    const saved = positions?.[view.id]
    const col = index % columns
    const row = Math.floor(index / columns)
    return {
      id: `skill-step:${view.id}`,
      type: 'skill-step',
      position: saved ?? { x: col * SOURCE_STEP_COL_GAP, y: row * SOURCE_STEP_ROW_GAP },
      data: { view, ...nodeData },
      draggable: true,
      connectable: false,
      deletable: false,
      selectable: true,
    }
  })
}

export function orderedSourceEdges(steps: Array<Pick<SourceStepView, 'id'>>): Edge[] {
  return steps.slice(1).map((view, index) => ({
    id: `skill-order:${steps[index].id}->${view.id}`,
    source: `skill-step:${steps[index].id}`,
    target: `skill-step:${view.id}`,
    deletable: false,
    selectable: false,
    focusable: false,
    reconnectable: false,
    type: 'smoothstep',
    style: { stroke: 'var(--line2)', strokeWidth: 1.2 },
  }))
}

/** 只有真正的「原顺序」边：用于测试判断没有自由连线 */
export function isOrderedSourceEdge(edge: Pick<Edge, 'source' | 'target'>, steps: Array<Pick<SourceStepView, 'id'>>): boolean {
  const pairs = new Set(steps.slice(1).map((view, index) => `skill-step:${steps[index].id}->skill-step:${view.id}`))
  return pairs.has(`${edge.source}->${edge.target}`)
}
