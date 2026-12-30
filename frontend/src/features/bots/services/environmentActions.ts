import { studioHttpApi } from '@/api'
import { listProjectEnvironments, listSources } from '@/api/projectEnvironments'
import type { Adapter, EnvironmentCommand, EnvironmentTarget, EnvironmentTask } from '../agents/catalog'
import { projectTaskActive } from '../model/projectTasks'
import { watchProjectTasks } from './projectTaskStream'
import { projectPath } from './projectTasks'

export function matchEnvironment<T extends { id: string; name: string }>(items: T[], query: string) {
  const key = query.toLowerCase().trim()
  const exact = items.filter(item => item.id === query || item.name.toLowerCase() === key)
  const matches = exact.length ? exact : items.filter(item => item.name.toLowerCase().includes(key))
  if (matches.length !== 1) throw new Error(matches.length ? '匹配到多个来源，请写明完整名称。' : '未找到对应环境，请核对名称和授权状态。')
  return matches[0]
}

async function resolve(cmd: EnvironmentCommand): Promise<EnvironmentTarget> {
  const http = studioHttpApi().http
  if (cmd.kind === 'environment.attach') {
    const { items } = await listSources(http)
    const item = matchEnvironment(items.map(source => ({ ...source, id: source.sourceId })), cmd.query)
    if (!item.available) throw new Error('来源不可用，请检查授权目录。')
    if (item.attachedProjectIds.includes(cmd.projectId)) throw new Error('已挂载到当前项目，可直接刷新环境。')
    return { id: item.id, name: item.name, displaySource: item.displaySource, revision: item.updatedAt }
  }
  const item = matchEnvironment((await listProjectEnvironments(http, cmd.projectId)).items, cmd.query)
  if (item.syncStatus === 'source_missing' || item.syncStatus === 'unlinked')
    throw new Error(item.staleReason || '请重新授权来源。')
  if (cmd.kind === 'environment.capture' && !item.liveUrl) throw new Error('请先在项目环境中设置本机预览地址。')
  return { id: item.id, name: item.name, displaySource: item.displaySource, revision: JSON.stringify([item.syncedAt, item.liveUrl]) }
}

export const environmentAdapter: Omit<NonNullable<Adapter['environment']>, 'open'> = {
  resolve,
  async execute(cmd, target, text, progress, stillValid) {
    const current = await resolve(cmd)
    if (!stillValid()) throw new Error('项目或权限已变化，请重新委托。')
    if (current.name !== target.name || current.id !== target.id || current.revision !== target.revision) throw new Error('审批期间环境发生变化，请重新核对。')
    const project = cmd.projectId
    const scout = cmd.kind === 'environment.attach' ? { mode: 'attach', sourceId: target.id }
      : cmd.kind === 'environment.refresh' ? { mode: 'refresh', envId: target.id }
        : { mode: 'capture', envId: target.id, steps: [{ action: 'capture', label: '最新界面' }] }
    const first = await studioHttpApi().http.post<EnvironmentTask>(projectPath(project), {
      key: crypto.randomUUID(), botId: 'environment', text, scout,
    })
    if (!first.taskId || first.projectId !== project || first.botId !== 'environment' || first.capability !== 'env.scout.v1'
      || (scout.envId && first.envId !== scout.envId) || (scout.sourceId && first.upstreamInput?.sourceId !== scout.sourceId))
      throw new Error('项目或环境不匹配，请核对任务。')
    if (!projectTaskActive(first)) return first
    progress(first)
    return new Promise<EnvironmentTask>((done, fail) => {
      const timer = window.setTimeout(() => { stop(); fail(new Error('尚未收到任务终态，请到析境对话查看。')) }, 90_000)
      const stop = watchProjectTasks(project, snapshot => {
        const task = snapshot.items.find(t => t.taskId === first.taskId && t.requestId === first.requestId
          && t.projectId === project && t.botId === first.botId && t.capability === first.capability)
        if (!task) return
        if (projectTaskActive(task)) progress(task)
        else { window.clearTimeout(timer); queueMicrotask(() => stop()); done(task) }
      })
    })
  },
}
