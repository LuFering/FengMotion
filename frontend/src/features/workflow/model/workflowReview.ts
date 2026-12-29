import { workflowGraphProblems, type WorkflowProblem } from '../services/workflowGraph'
import { reviewProgress } from './editorNodes'
import { defForNode, type WfGraph } from './workflowTemplates'

/** 来源技能的 next → previous 是接入说明的步骤顺序，不能拿自由创作的输入端口去校验。 */
function skillProblems({ nodes, edges }: WfGraph, revision: number) {
  if (!nodes.length) return [{ message: '这份接入说明没有制作步骤。' }]
  const issues: WorkflowProblem[] = []
  const ids = new Set<string>()
  for (const [i, step] of nodes.entries()) {
    if (step.type !== 'skill-step' || !step.params.stepId || step.id !== 'skill-step:' + step.params.stepId || ids.has(step.id)) {
      issues.push({ message: '第 ' + (i + 1) + ' 步标识缺失或重复，请核对接入说明。' })
    } else if (step.params.integrationRevision !== revision) {
      issues.push({ nodeId: step.id, message: '第 ' + (i + 1) + ' 步与接入说明版本不符。' })
    } else if (!String(step.params.instruction ?? '').trim()) {
      issues.push({ nodeId: step.id, message: '第 ' + (i + 1) + ' 步缺少执行说明。' })
    }
    ids.add(step.id)
    if (i > 0 && !edges.some(e => e.source === nodes[i - 1].id && e.target === step.id &&
      e.sourcePort === 'next' && e.targetPort === 'previous')) {
      issues.push({ nodeId: step.id, message: '第 ' + i + ' 步与下一步的顺序连接缺失。' })
    }
  }
  if (edges.length > nodes.length - 1) issues.push({ message: '步骤之间有额外连线，请核对接入说明。' })
  return issues
}

export function workflowReview(graph: WfGraph, revision?: number) {
  const problems = revision ? skillProblems(graph, revision) : workflowGraphProblems(graph.nodes, graph.edges)
  const checks = graph.nodes.filter(n => n.type === 'review' && !n.hidden).map(node => {
    const { allQuestions, doneCount } = reviewProgress(node.params)
    return { nodeId: node.id, doneCount, total: allQuestions.length, message: '审片清单已勾选 ' + doneCount + ' / ' + allQuestions.length + ' 项' }
  })
  return { problems, checks }
}

/** 缺输入时只列出端口类型匹配且不会形成回路的可见上游，其余情况展示真实连线。 */
export function workflowNeighbors({ nodes, edges }: WfGraph, id: string, missingInput?: string) {
  const visible = nodes.filter(n => !n.hidden)
  const defs = new Map(visible.map(n => [n.id, defForNode(n)]))
  const target = defs.get(id)
  if (!target || defs.size !== visible.length) return []
  if (missingInput) {
    const port = target.inputs.find(p => p.id === missingInput)
    if (!port || edges.some(e => e.target === id && e.targetPort === port.id)) return []
    const downstream = new Set([id])
    for (const node of downstream) {
      for (const edge of edges) if (edge.source === node) downstream.add(edge.target)
    }
    return visible.flatMap(n => {
      const out = defs.get(n.id)?.outputs.find(p => p.type === port.type)
      return !out || downstream.has(n.id) ? [] : [{
        nodeId: n.id, relation: '候选上游', note: (out.label === port.label ? '可提供' + out.label : out.label + ' → ' + port.label) + ' · 未连接',
      }]
    })
  }
  return edges.flatMap(edge => {
    if (edge.source !== id && edge.target !== id) return []
    const source = defs.get(edge.source), dest = defs.get(edge.target)
    if (!source || !dest) return []
    const next = edge.source === id
    const out = source.outputs.find(p => p.id === edge.sourcePort)
    const input = dest.inputs.find(p => p.id === edge.targetPort)
    return [{
      nodeId: next ? edge.target : edge.source, relation: next ? '下游' : '上游',
      note: source.type === 'skill-step' ? '按接入说明排序'
        : out && out.label === input?.label ? (next ? '接收' : '提供') + out.label
        : [out?.label || '输出失效', input?.label || '输入失效'].join(' → '),
    }]
  })
}
