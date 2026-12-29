import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { displayWorkflowName } from '../services/workflowPresentation'
import type { WorkflowProblem } from '../services/workflowGraph'
import { workflowNeighbors, workflowReview } from '../model/workflowReview'
import { defForNode, type WfGraph } from '../model/workflowTemplates'

interface Props {
  name: string
  scope: unknown
  read: () => WfGraph | null
  skillRevision?: number
  onLocate?: (nodeId: string) => void
}

export function WorkflowSpecialist({ name, scope, read, skillRevision, onLocate }: Props) {
  const target = displayWorkflowName(name)
  return <LibraryAgent domain="workflow" target={target} scope={[scope, skillRevision]} inspect={() => {
    const graph = read()
    if (!graph) throw new Error('流程已移除，请重新选择。')
    const { problems, checks } = workflowReview(graph, skillRevision)
    const state = problems.length ? problems.length + ' 处待处理' : skillRevision ? '步骤与顺序检查通过' : '输入与连线检查通过'
    const summary = [graph.nodes.length + ' 个节点', graph.edges.length + ' 条连线', state].join(' · ')
    const visible = graph.nodes.filter(n => !n.hidden)
    const labels = visible.map(n => defForNode(n)?.label)
    const names = new Map(visible.map((n, i) => {
      const name = labels[i]
      return [n.id, name && labels.indexOf(name) !== labels.lastIndexOf(name) ? name + ' · 节点 ' + (i + 1) : name]
    }))
    const locate = (id?: string, relation = '') => {
      const label = id && names.get(id)
      if (!id || !label || !onLocate || names.size !== visible.length) return
      return {
        label: '定位', title: '定位' + relation + '「' + label + '」', target: target + ' · ' + label,
        detail: '在画布中查看该节点，不运行或保存。', run: () => onLocate(id),
      }
    }
    const findings = [...problems, ...checks].map(({ nodeId, message, missingInput }: WorkflowProblem) => {
      const action = locate(nodeId)
      const objects = nodeId && action ? workflowNeighbors(graph, nodeId, missingInput).flatMap(({ nodeId: id, relation, note }, i) => {
        const jump = locate(id, relation)
        return jump ? [{ id: id + '-' + i, label: relation + ' · ' + names.get(id), note, action: jump }] : []
      }) : []
      const note = missingInput && action && !objects.length ? '没有可以直接连接的上游端口。' : undefined
      return { label: message, note, action, objects }
    })
    return { summary, findings }
  }} />
}
