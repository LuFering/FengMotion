import type { Specialist } from '../agents/catalog'
import type { CrewDispatch, CrewRole, ProjectBotTask, Roster, TrackBinding } from './projectTasks'
import { knownProjectTask, roleTitle } from './projectTasks'

export function delegationMember(roster: Roster | undefined, botId: string) {
  const member = botId === 'environment' ? roster?.environment : roster?.members.find(m => m.botId === botId)
  if (!member || member.botId !== botId || (member.role === 'environment') !== (botId === 'environment')) {
    throw new Error('项目名册已变化，请重新选择专员。')
  }
  return member
}

/** 只给实际读取文本的能力附加要求。环境点名要靠原文匹配来源和操作，不能让偏好改变目标。 */
export function delegationText(role: CrewRole | 'environment', input: CrewDispatch, instruction: string, mention = false) {
  const text = input.text
  if (!text?.trim()) return text
  const supportsText = role === 'script' || role === 'polish' || (role === 'subtitle' && mention)
    || (role === 'environment' && (input.scout?.mode === 'advisory' || (input.scout?.mode === 'capture' && !input.scout.steps)))
  const result = supportsText && instruction.trim() ? text + '\n\n项目内补充要求\n' + instruction.trim() : text
  if (result.length > 8000) throw new Error('原稿和专员补充要求合计不能超过 8000 字，请缩短后再试。')
  return result
}

export function delegationTitle(roster: Roster | undefined, input: CrewDispatch) {
  const member = delegationMember(roster, input.botId)
  const action = input.scout ? { index: '整理事实索引', capture: '抓拍授权界面', advisory: '核对授权环境' }[input.scout.mode]
    : input.previousTaskId ? '续答' : roleTitle(member.role)
  return member.name + ' · ' + action
}

export function bindingLabel(mode: TrackBinding['mode']) {
  return { auto: '试渲通过后自动合入字幕', advisory: '只提建议', review: '由你确认采用' }[mode]
}

/** 和授权环境抓拍接口保持相同的回环地址边界，审批中不展示路径、查询或锚点。 */
export function captureOrigin(address: string) {
  const url = URL.parse(address)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || address.length > 1024) {
    throw new Error('请使用不含登录凭证的本机回环地址。')
  }
  return url.origin
}

export function checkBinding(expected?: TrackBinding, current?: TrackBinding) {
  if (expected?.trackId !== current?.trackId || expected?.botId !== current?.botId || expected?.mode !== current?.mode ||
    expected?.track !== current?.track || expected?.maxChars !== current?.maxChars) {
    throw new Error('轨道连接已改变，请核对新的委托规则。')
  }
}

export function verifyDelegation(task: ProjectBotTask, projectId: string, input: CrewDispatch) {
  if (!task?.taskId || !task.requestId || !task.sessionId || !knownProjectTask(task)
    || task.projectId !== projectId || task.botId !== input.botId
    || (input.trackId && input.trackId !== task.trackId)
    || (input.scout && input.scout.envId !== task.envId)
    || (input.previousTaskId && input.previousTaskId !== task.previousTaskId)) {
    throw new Error('未收到对应项目与对象的委托回执，请重新核对。')
  }
  return task
}

/** 只收紧专员权限。锁定、只读、绑定冲突不可通过绿灯放大。 */
export function delegationCeiling({ binding, botId, locked, apply, harness, permission }: {
  binding?: TrackBinding; botId: string; locked?: boolean; apply?: boolean; harness?: boolean
  permission?: import('@/api/harnesses').PermissionMode
}): 'ask' | 'deny' | undefined {
  if (locked || (harness && permission === 'plan')) return 'deny'
  if (binding && binding.botId !== botId) return harness || apply ? 'deny' : 'ask'
  if (apply) return binding?.mode === 'advisory' ? 'deny' : 'ask'
  if (binding && binding.mode !== 'auto') return 'ask'
  // 环境点名由服务端根据原话确定是否抓拍，审批前不能把它当成普通问答自动放行。
  if (harness && botId === 'environment') return 'ask'
  if (harness && permission !== 'full_access' && permission !== 'auto') return 'ask'
}

export function harnessBlocked(specialist: Specialist, projectId?: string) {
  if (specialist.policy === 'deny') return '已禁用'
  if (!projectId || !specialist.projects.includes(projectId)) return '未指派到本项目'
  return specialist.harness ? '' : '未允许 Harness 调用'
}
