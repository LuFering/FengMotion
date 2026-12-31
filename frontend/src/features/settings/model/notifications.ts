import type { TaskLocation } from '@/shared/lib/desktopBridge'
import { loadSettings } from './settings-model'

const delivered = new Set<string>()

export function nativeTaskAlerts() {
  return typeof window !== 'undefined' && !!window.fengmotion?.notify
}

export function notifyTask(project: string, id: string, kind: 'ready' | 'rendered' | 'attention' | 'failed', target?: TaskLocation) {
  const notify = typeof window !== 'undefined' && window.fengmotion?.notify
  const key = [project, id, kind].join(':')
  if (!notify || delivered.has(key)) return false
  if (delivered.size >= 256) delivered.delete(delivered.values().next().value!)
  delivered.add(key)
  void (target ? notify(project, kind, target) : notify(project, kind)).catch(() => {})
  return true
}

/** 同一成片可能同时从任务轮询和工作台广播到达。聚焦时消费事件，失焦后不补发。 */
export function notifyCompletion(id: string, body: string): boolean {
  if (nativeTaskAlerts() || delivered.has(id)) return false
  if (delivered.size >= 256) delivered.delete(delivered.values().next().value!)
  delivered.add(id)
  if (typeof document === 'undefined' || document.hasFocus() || !loadSettings().notifyOnComplete
    || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
  try {
    const alert = new Notification('FengMotion', { body, silent: !loadSettings().notificationSound })
    alert.onclick = () => { window.focus(); alert.close() }
    return true
  } catch { return false }
}

export function notifyRender(project: string, version: number) {
  if (nativeTaskAlerts()) return notifyTask(project, 'render-' + version, 'rendered', { version })
  return notifyCompletion(`render:${project}:${version}`, `成片 v${version} 已渲染完成`)
}

export function notifyTurn(project: string, request: string, result: {
  state?: string; version?: number | null; artifactPath?: string | null; agentMs?: number
}, target?: TaskLocation) {
  if (result.state === 'rendered' && result.artifactPath && result.version != null) {
    return notifyRender(project, result.version)
  }
  if (nativeTaskAlerts()) {
    if (result.state === 'edited') return notifyTask(project, request, 'ready', target)
    if (result.state === 'awaiting_info') return notifyTask(project, request, 'attention', target)
    if (result.state === 'failed' || result.state === 'interrupted') return notifyTask(project, request, 'failed', target)
    return false
  }
  if ((result.state === 'edited' || result.state === 'awaiting_info') && (result.agentMs ?? 0) >= 60_000) {
    return notifyCompletion(`turn:${project}:${request}`, result.state === 'edited' ? '本轮创作已结束' : '本轮创作需要你的回复')
  }
  return false
}
