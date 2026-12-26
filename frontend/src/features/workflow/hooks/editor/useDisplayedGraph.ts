import { approvedRender, connectedRender, reviewParamsForRender, workflowArtifactMedia } from '../../services/workflow/renderEvidence'
import { useMemo } from 'react'
import { defForNode, GATE_DEFS } from '@/features/workflow/model/workflowTemplates'
import { MarkerType, type Edge } from '@xyflow/react'
import type { FmNodeData, FmNode } from '@/features/workflow/model/editorNodes'
import { nodeCapability, type NodeCapability } from '@/features/workflow/services/workflowCapabilities'
import type { WorkflowRun, WorkflowDef } from '@/features/workflow/services/workflowService'

export interface UseDisplayedGraphArgs {
  activeStage: number | null
  edges: Edge[]
  lastRun: WorkflowRun | null
  nodes: FmNode[]
  runMatches: boolean
  running: boolean
  workflow: WorkflowDef | null
  onToggleLane: (id: string) => void
  onQuickRunNode?: (id: string) => void
  skillLabel?: string
}

/**
 * 工作流画布实际显示的节点与连线：Structured 聚焦某阶段时只显示该阶段，节点状态取正在跑或与当前版本匹配的上次运行，
 * 连线统一升级为光流数据线（带端口语义标签与运行脉冲），并补画从看片指回创作的「返工」提示线（不写入图）。
 */
export function useDisplayedGraph({
  activeStage,
  edges,
  lastRun,
  nodes,
  runMatches,
  running,
  workflow,
  onToggleLane,
  onQuickRunNode,
  skillLabel,
}: UseDisplayedGraphArgs) {
  const { displayedNodes, visibleEdges } = useMemo(() => {
    const structured = workflow?.path === 'structured'
    const lane = activeStage === null ? undefined : nodes.find((n) => n.type === 'lane' && Number(n.data.params.stage) === activeStage)
    const gate = activeStage === null ? undefined : Object.entries(GATE_DEFS).find(([, value]) => value.afterStage === activeStage)?.[0]
    const visible = structured && activeStage !== null
      ? nodes.filter((n) => n.id === lane?.id || n.parentId === lane?.id || (n.data.defType === 'gate' && n.data.params.gate === gate))
      : nodes
    const shown = !running && runMatches && lastRun ? visible.map(n => n.data.defType !== 'review' ? n : {
      ...n, data: { ...n.data, params: reviewParamsForRender(lastRun, n.id, n.data.params) },
    }) : visible
    const ids = new Set(shown.filter((n) => !n.hidden).map((n) => n.id))
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const baseEdges = edges.filter((e) => ids.has(e.source) && ids.has(e.target))
    const reviewNode = !structured ? shown.find((n) => n.data.defType === 'review' && ids.has(n.id)) : undefined
    const renderInput = baseEdges.find(e => e.target === reviewNode?.id && e.targetHandle === 'render')
    const createNode = renderInput ? byId.get(renderInput.source) : undefined
    if (reviewNode && createNode) {
      const checks = (reviewNode.data.params.checks as Record<string, unknown> | undefined) ?? {}
      const reworkActive = checks.rework === true && checks.done !== true
      // 循环不存进 edges（图保持无环）：画布仅绘出弧形「返工」提示箭头
      baseEdges.push({
        id: '__rework-hint__',
        source: reviewNode.id,
        target: createNode.id,
        type: 'rework',
        selectable: false,
        deletable: false,
        focusable: false,
        data: { active: reworkActive },
        markerEnd: { type: MarkerType.ArrowClosed, width: 13, height: 13, color: reworkActive ? 'var(--warn)' : 'color-mix(in srgb, var(--tx) 30%, transparent)' },
      })
    }
    const caps = new Map<string, NodeCapability>()
    const capOf = (type: string) => {
      let cap = caps.get(type)
      if (!cap) {
        cap = nodeCapability(type, { path: workflow?.path ?? 'prompt-first', projectId: workflow?.projectId })
        caps.set(type, cap)
      }
      return cap
    }
    const statusOf = (id: string) => running ? byId.get(id)?.data.status : runMatches ? lastRun?.nodeStatus[id] : undefined

    const styledEdges = baseEdges.map((e) => {
      if (e.id === '__rework-hint__') return e
      const color = typeof e.style?.stroke === 'string' ? e.style.stroke : undefined
      const src = byId.get(e.source)
      const def = src ? defForNode({ type: src.data.defType, params: src.data.params }, { includeLegacy: true }) : undefined
      const portLabel = def?.outputs.find((p) => p.id === e.sourceHandle)?.label
      const live = statusOf(e.target) === 'running' || statusOf(e.source) === 'running'
      const done = statusOf(e.source) === 'completed'
      return {
        ...e,
        type: 'signal',
        animated: live,
        data: { ...(typeof e.data === 'object' && e.data ? e.data : {}), portLabel, live, done },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 10,
          height: 10,
          color: live || e.selected ? (color ?? 'var(--acc)') : 'color-mix(in srgb, var(--tx) 30%, transparent)',
        },
      }
    })

    return {
      displayedNodes: shown.map((n) => {
        const status = running ? n.data.status : runMatches ? lastRun?.nodeStatus[n.id] ?? 'idle' : 'idle'
        const capability = n.type === 'lane' ? undefined : capOf(n.data.defType)
        const executionLabel = status === 'completed' ? (structured ? '已评估' : lastRun?.demo || !workflow?.projectId ? '已演示' : undefined) : undefined
        const quickActions = n.type === 'fm' ? {
          onQuickRun: structured && onQuickRunNode ? () => onQuickRunNode(n.id) : undefined,
        } : { onToggleLane: () => onToggleLane(n.id) }
        const data: FmNodeData = {
          ...n.data,
          ...quickActions,
          status: status as FmNodeData['status'],
          capability,
          executionLabel,
        }
        if (n.data.defType === 'review' && !running && runMatches && lastRun?.definition) {
          data.reviewMatches = approvedRender(connectedRender(lastRun, lastRun.definition, n.id), n.data.params)
        }
        if (n.data.defType !== 'create') return { ...n, data }
        const renderFile = !running && runMatches ? workflowArtifactMedia(lastRun?.artifacts.find((a) => a.nodeId === n.id && !a.demo), lastRun) ?? undefined : undefined
        const needsBrief = nodes.some(input => input.data.defType === 'prompt' && !String(input.data.params.text ?? '').trim()
          && edges.some(edge => edge.source === input.id && edge.target === n.id))
        const preparation = !workflow?.projectId ? '关联项目后可制作，未关联时仅演示'
          : running ? '制作进度见运行记录'
          : lastRun?.status === 'running' && runMatches ? '接回运行以查看进度'
          : needsBrief ? '先填写上游创作需求' : '按上游输入制作并渲染'
        data.preparation = skillLabel ? skillLabel + ' · ' + preparation : preparation
        return { ...n, data: { ...data, renderMode: workflow?.projectId ? 'real' as const : 'demo' as const, renderFile } }
      }),
      visibleEdges: styledEdges,
    }
  }, [nodes, edges, activeStage, workflow?.path, workflow?.projectId, lastRun, runMatches, running, onToggleLane, onQuickRunNode, skillLabel])
  return { displayedNodes, visibleEdges }
}
