import { workflowGraphProblems } from '../services/workflowGraph'
import { reviewProgress } from './editorNodes'
import type { WfGraph } from './workflowTemplates'

/** 来源技能的 next → previous 是接入说明的步骤顺序，不能拿自由创作的输入端口去校验。 */
function skillProblems({ nodes, edges }: WfGraph, revision: number) {
  if (!nodes.length) return [{ message: '这份接入说明没有制作步骤。' }]
  const issues: { message: string; nodeId?: string }[] = []
  const ids = new Set<string>()
  for (const [i, step] of nodes.entries()) {
    if (step.type !== 'skill-step' || !step.params.stepId || step.id !== 'skill-step:' + step.params.stepId || ids.has(step.id)) {
      issues.push({ message: '第 ' + (i + 1) + ' 步标识缺失或重复，请核对接入说明。' })
    } else if (step.params.integrationRevision !== revision) {
      issues.push({ message: '第 ' + (i + 1) + ' 步与接入说明版本不符。' })
    } else if (!String(step.params.instruction ?? '').trim()) {
      issues.push({ nodeId: step.id, message: '第 ' + (i + 1) + ' 步缺少执行说明。' })
    }
    ids.add(step.id)
    if (i > 0 && !edges.some(e => e.source === nodes[i - 1].id && e.target === step.id &&
      e.sourcePort === 'next' && e.targetPort === 'previous')) {
      issues.push({ message: '第 ' + i + ' 步与下一步的顺序连接缺失。' })
    }
  }
  if (edges.length > nodes.length - 1) issues.push({ message: '步骤之间有额外连线，请核对接入说明。' })
  return issues
}

export function workflowReview(graph: WfGraph, revision?: number) {
  const problems = revision ? skillProblems(graph, revision) : workflowGraphProblems(graph.nodes, graph.edges)
  const checks = graph.nodes.filter(n => n.type === 'review' && !n.hidden).map(node => {
    const { allQuestions, doneCount } = reviewProgress(node.params)
    return { nodeId: node.id, message: '审片清单已勾选 ' + doneCount + ' / ' + allQuestions.length + ' 项' }
  })
  return { problems, checks }
}
