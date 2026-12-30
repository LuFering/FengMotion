import { Button } from '@/shared/ui/button'
import { toast } from '@/shared/lib/toast'
import { studioHttpApi } from '@/api'
import { environmentImageUrl } from '@/api/projectEnvironments'
import type { Fact } from '../agents/sessionEffects'
import { useAgents } from '../agents/context'
import '../styles/environment-delivery.css'

const categories = [
  ['addedFiles', '新增文件'], ['modifiedFiles', '修改文件'], ['removedFiles', '删除文件'],
  ['addedRoutes', '新增路由'], ['addedComponents', '新增组件'], ['addedAssets', '新增资产'],
] as const

export function EnvironmentDelivery({ task, projectId, global = false }: { task: Fact; projectId: string; global?: boolean }) {
  const { sessions, scope } = useAgents()
  const diff = task.refreshDiff
  const { envId } = task
  if (task.authority !== 'fact' || !envId) return null
  const actor = global ? 'global' : 'environment'
  const shots = task.liveCaptures
  if (!diff || diff.authority !== 'fact') return <section className="env-delivery" aria-label="环境事实">
    <header><strong>{task.environmentName}</strong><span>{shots?.length ? '实拍依据' : '环境事实'}</span></header>
    {task.summary && <small>{task.summary}</small>}
    {task.manifestPath && <small>{task.manifestPath}</small>}
    {shots?.map(shot => <figure key={shot.id}>
      <img src={environmentImageUrl(studioHttpApi().http, projectId, envId, shot.id)} alt={shot.label} loading="lazy" />
      <figcaption>{shot.label} · {shot.width} × {shot.height}</figcaption>
    </figure>)}
  </section>
  const rows = categories.filter(([key]) => diff[key].count)
  const disabled = sessions.busy(actor) || scope.projectId !== projectId
  const capture = () => sessions.send(actor, '请补拍「' + task.environmentName + '」这次变更涉及的界面。', { env: envId }).catch(e => toast(e.message))
  const draft = () => {
    const details = rows.map(([key, name]) => name + ' ' + diff[key].count + ' · ' + diff[key].samples.join('、'))
    const text = ['请根据「' + task.environmentName + '」的环境变更制作展示片，先核对最新事实与实拍。',
      task.manifestPath, '同步时间 ' + diff.syncedAt, ...details].join('\n')
    void sessions.send(actor, '请把以下材料引用进工作台草稿，暂不发送。\n' + text, { env: envId }).catch(e => toast(e.message))
  }
  return <section className="env-delivery" aria-label="环境变更摘要">
    <header><strong>{task.environmentName}</strong><span>快照对比 · {new Date(diff.syncedAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span></header>
    {diff.hasChanges && <dl>{rows.map(([key, label]) => <div key={key}>
      <dt>{label}<b>{diff[key].count}</b></dt>
      <dd>{diff[key].samples.join('、')}{diff[key].samples.length < diff[key].count && '…'}</dd>
    </div>)}</dl>}
    {!diff.hasChanges && <p>已是最新，无新增改动</p>}
    <footer>
      {task.liveUrl ? <Button variant="outline" size="sm" disabled={disabled} onClick={capture}>让析境补拍新界面</Button>
        : <small>设置本机预览地址后可补拍</small>}
      {diff.hasChanges && <Button variant="ghost" size="sm" disabled={disabled} onClick={draft}>引用这份变更去工作台做展示片</Button>}
    </footer>
  </section>
}
