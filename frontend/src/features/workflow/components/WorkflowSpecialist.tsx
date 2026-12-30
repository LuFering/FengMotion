import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Progress } from '@/shared/ui/progress'
import { InspectionAction, LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { NODE_ICONS } from '../model/editorNodes'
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
    const state = problems.length ? problems.length + ' 处待处理' : skillRevision ? '顺序正常' : '连线正常'
    const summary = [graph.nodes.length + ' 个节点', graph.edges.length + ' 条连线', state].join(' · ')
    const visible = graph.nodes.filter(n => !n.hidden)
    const labels = visible.map(n => defForNode(n)?.label)
    const names = new Map(visible.map((n, i) => {
      const name = labels[i]
      return [n.id, name && labels.indexOf(name) !== labels.lastIndexOf(name) ? name + ' · 节点 ' + (i + 1) : name]
    }))
    const unique = names.size === visible.length
    const locate = (id: string, relation = '', note?: string) => {
      const label = names.get(id)
      const node = visible.find(n => n.id === id)
      if (!node || !label || !onLocate || !unique) return null
      return <InspectionAction key={id} ids={[id]} className={relation ? undefined : 'library-agent-node'}
        label={'定位' + relation + '「' + label + '」'} target={target + ' · ' + label}
        meta={note} detail="在画布中查看该节点，不运行或保存。" run={() => onLocate(id)}>
        <UiIcon icon={SemIcons[NODE_ICONS[node.type] ?? 'workflow']} size="sm" /><span>{label}</span>
      </InspectionAction>
    }
    const output = [...problems, ...checks].map((item: WorkflowProblem | (typeof checks)[number], index) => {
      const { nodeId, message } = item
      const missingInput = 'missingInput' in item ? item.missingInput : undefined
      const source = nodeId && locate(nodeId)
      const near = nodeId && source ? workflowNeighbors(graph, nodeId, missingInput) : []
      const neighbors = (down: boolean) => {
        const list = near.filter(n => (n.relation === '下游') === down)
        const nodes = [...new Set(list.map(n => n.nodeId))].map(id => {
          const group = list.filter(n => n.nodeId === id)
          return locate(id, group[0].relation, group.map(n => n.note).join(' · '))
        }).filter(Boolean)
        if (!nodes.length) return null
        const link = missingInput ? <small>未连接</small> : <UiIcon icon={SemIcons.forward} size="sm" />
        return <>
          {down && link}<div className="library-agent-near">{nodes}</div>{!down && link}
        </>
      }
      return <div className="library-agent-chain" key={index}>
        {source && <div className="library-agent-path">{neighbors(false)}{source}{neighbors(true)}</div>}
        {'doneCount' in item ? <small><UiIcon icon={SemIcons.checkSquare} size="sm" />审片清单
          {item.total > 0 && <Progress value={100 * item.doneCount / item.total} aria-label={message} />}
          {item.doneCount} / {item.total}
        </small> : <small><UiIcon icon={SemIcons.warning} size="sm" />{message}
          {missingInput && source && !near.length && ' · 无匹配上游'}</small>}
      </div>
    })
    return { summary, output: output.length ? output : undefined }
  }} />
}
