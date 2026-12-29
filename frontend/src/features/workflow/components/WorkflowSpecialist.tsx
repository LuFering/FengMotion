import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { displayWorkflowName } from '../services/workflowPresentation'
import { workflowReview } from '../model/workflowReview'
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
    const findings = [...problems, ...checks].map(item => {
      const node = graph.nodes.find(n => n.id === item.nodeId && !n.hidden)
      const label = node && defForNode(node)?.label
      return {
        label: item.message,
        action: node && label && onLocate ? {
          label: '定位', title: '定位「' + label + '」', detail: '在画布中查看该节点，不运行或保存。', run: () => onLocate(node.id),
        } : undefined,
      }
    })
    return { summary, findings }
  }} />
}
