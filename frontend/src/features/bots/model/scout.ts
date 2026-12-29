import type { CaptureStep } from '@/api/projectEnvironments'
import type { ProjectBotTask } from './projectTasks'

export const actions = [
  { value: 'capture', label: '抓拍' }, { value: 'click', label: '点击' }, { value: 'hover', label: '悬停' },
  { value: 'wait', label: '等待' }, { value: 'theme', label: '主题' },
]
export const themes = [{ value: 'dark', label: '深色' }, { value: 'light', label: '浅色' }, { value: 'tactile', label: '触感' }]
export function stepFor(action: string): CaptureStep {
  if (action === 'theme') return { action, theme: 'light' }
  if (action === 'click' || action === 'hover') return { action, selector: '' }
  if (action === 'wait') return { action, ms: 400 }
  return { action: 'capture', label: '' }
}
export function planError(steps: CaptureStep[]) {
  const count = steps.filter(s => s.action === 'capture').length
  if (steps.length > 12 || count > 8) return '最多 12 步、8 张截图'
  if (!count || steps.at(-1)?.action !== 'capture') return '最后一步请选择抓拍'
  for (const step of steps) {
    if ('selector' in step && (!step.selector.trim() || step.selector.length > 200)) return '请填写有效的 CSS 选择器'
    if (step.action === 'wait' && (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 3000)) return '等待时间为 0–3000 毫秒'
  }
  return ''
}
export const receiptLabel = (task: ProjectBotTask) => task.authority && ({
  fact: '事实', advisory: '建议', candidate_patch: '候选补丁',
})[task.authority]
export const scoutChange = (items: ProjectBotTask[]) => items.filter(t => t.botId === 'environment'
  && t.authority === 'fact' && t.state === 'reviewed').map(t => t.taskId).join(',')
