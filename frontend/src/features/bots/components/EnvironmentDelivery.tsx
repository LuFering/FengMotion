import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/lib/toast'
import type { ProjectBotTask } from '../model/projectTasks'
import { useAgents } from '../agents/context'
import '../styles/environment-delivery.css'

const categories = [
  ['addedFiles', '新增文件'], ['modifiedFiles', '修改文件'], ['removedFiles', '删除文件'],
  ['addedRoutes', '新增路由'], ['addedComponents', '新增组件'], ['addedAssets', '新增资产'],
] as const

export function EnvironmentDelivery({ task, global = false }: { task: ProjectBotTask; global?: boolean }) {
  const { active, registry, scope } = useAgents()
  const diff = task.refreshDiff
  const { envId, projectId } = task
  if (task.state !== 'reviewed' || task.authority !== 'fact' || !envId || !diff || diff.authority !== 'fact') return null
  const rows = categories.filter(([key]) => diff[key].count)
  const disabled = !!active || scope.projectId !== projectId
  const capture = () => registry.environment({ kind: 'environment.capture', projectId, query: envId },
    '让析境补拍新界面', !global).catch(e => toast(e.message))
  const draft = () => {
    const details = rows.map(([key, name]) => name + ' ' + diff[key].count + ' · ' + diff[key].samples.join('、'))
    const text = ['请根据「' + task.environmentName + '」的环境变更制作展示片，先核对最新事实与实拍。',
      task.manifestPath, '同步时间 ' + diff.syncedAt, ...details].join('\n')
    void registry.dispatch({ kind: 'draft', projectId, text }, global ? '引用这份变更去工作台做展示片' : undefined, !global ? 'environment' : undefined).catch(e => toast(e.message))
  }
  return <section className="env-delivery" aria-label="环境变更摘要">
    <header><strong>{task.environmentName}</strong><span>快照对比 · {new Date(diff.syncedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></header>
    {diff.hasChanges && <dl>{rows.map(([key, label]) => <div key={key}>
      <dt>{label}<b>{diff[key].count}</b></dt>
      <dd>{diff[key].samples.join('、')}{diff[key].samples.length < diff[key].count && '…'}</dd>
    </div>)}</dl>}
    <footer>
      {task.liveUrl ? <Button variant="outline" size="sm" disabled={disabled} onClick={capture}>让析境补拍新界面</Button>
        : <small>设置本机预览地址后可补拍</small>}
      {diff.hasChanges && <Button variant="ghost" size="sm" disabled={disabled} onClick={draft}>引用这份变更去工作台做展示片</Button>}
    </footer>
  </section>
}
