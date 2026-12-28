import { loadSettings } from './settings-model'

const delivered = new Set<string>()

/** 同一成片可能同时从任务轮询和工作台广播到达。聚焦时消费事件，失焦后不补发。 */
export function notifyCompletion(id: string, body: string): boolean {
  if (delivered.has(id)) return false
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
  return notifyCompletion(`render:${project}:${version}`, `成片 v${version} 已渲染完成`)
}

export function notifyTurn(project: string, request: string, result: {
  state?: string; version?: number | null; artifactPath?: string | null; agentMs?: number
}) {
  if (result.state === 'rendered' && result.artifactPath && result.version != null) {
    return notifyRender(project, result.version)
  }
  if ((result.state === 'edited' || result.state === 'awaiting_info') && (result.agentMs ?? 0) >= 60_000) {
    return notifyCompletion(`turn:${project}:${request}`, result.state === 'edited' ? '本轮创作已结束' : '本轮创作需要你的回复')
  }
  return false
}
