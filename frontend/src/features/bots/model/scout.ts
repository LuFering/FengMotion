import type { CaptureStep, EnvironmentFacts, EnvironmentLiveCapture } from '@/api/projectEnvironments'
import type { ProjectBotTask } from './projectTasks'
import type { ComposerDraft } from './team'

/** 旧版仅保存项目提问，保留在默认环境。新引用随环境隔离，切换搭档时仍可恢复。 */
export function scoutText(draft: ComposerDraft | undefined, envId: string, firstId?: string) {
  return draft?.values[envId] ?? (envId === firstId ? draft?.text ?? '' : '')
}

export function updateScoutDraft(draft: ComposerDraft | undefined, envId: string, firstId: string | undefined, value: string): ComposerDraft {
  const values = { ...draft?.values }
  if (draft?.text && firstId) values[firstId] ??= draft.text
  if (value) values[envId] = value
  else delete values[envId]
  return { text: '', values }
}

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

type CaptureState = NonNullable<EnvironmentFacts['interactions']>['states'][number]
type Control = CaptureState['controls'][number]

/** 只有事实索引中明确的 from 才代表前一状态。相邻两张可能是独立抓拍。 */
export function captureEvidence(envId: string, captures: EnvironmentLiveCapture[], id: string, facts?: EnvironmentFacts) {
  const shot = captures.find(c => c.id === id) ?? captures.at(-1)
  const map = facts?.interactions
  const states = map?.authority === 'fact' && map.envId === envId ? map.states : []
  const lookup = (capture?: EnvironmentLiveCapture) => capture && states.find(s =>
    s.id === capture.id && s.domPath === capture.domPath && s.imageStaticPath === capture.imageStaticPath)
  const state = lookup(shot)
  const previous = state?.from && state.from !== shot?.id ? captures.find(c => c.id === state.from) : undefined
  const prior = lookup(previous)
  const steps = state?.actions.map(a => {
    const action = actions.find(s => s.value === a.action)?.label ?? a.action
    const theme = themes.find(s => s.value === a.theme)?.label ?? a.theme
    return [action, a.name || theme || (a.ms != null ? a.ms + ' ms' : '')].filter(Boolean).join(' ')
  }) ?? []
  return { shot, state, from: prior ? previous : undefined, prior, steps }
}

/** 抓拍坐标属于当时的 CSS 视口。只显示真实相交范围，不把画外控件吸附到边缘。 */
export function visibleControls({ width, height }: EnvironmentLiveCapture, controls: Control[]) {
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height)) return []
  return controls.flatMap(control => {
    const { x, y, w, h } = control.rect
    if (![x, y, w, h].every(Number.isFinite)) return []
    const left = Math.max(0, x) / width, right = Math.min(width, x + w) / width
    const top = Math.max(0, y) / height, bottom = Math.min(height, y + h) / height
    if (left >= right || top >= bottom) return []
    return [{ ...control, left, top, right, bottom }]
  })
}

export function pickedControl(items: ReturnType<typeof visibleControls>, x: number, y: number) {
  let best = -1, area = Infinity
  items.forEach(({ left, top, right, bottom }, i) => {
    const size = (right - left) * (bottom - top)
    if (x >= left && x < right && y >= top && y < bottom && size < area) {
      best = i
      area = size
    }
  })
  return best
}

/** 预览和选中分离。没有已选元素时向前从末项开始，向后从首项开始。 */
export function nextControl(index: number, count: number, reverse: boolean) {
  if (!count) return -1
  if (index < 0 || index >= count) return reverse ? count - 1 : 0
  return (index + (reverse ? -1 : 1) + count) % count
}
