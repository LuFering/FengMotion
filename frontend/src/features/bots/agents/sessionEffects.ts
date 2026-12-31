import { validate } from './actions'
import { DOMAINS, type Adapter, type Category, type Command, type Page, type Preferences, type Shortcut } from './catalog'
import type { ProjectBotTask } from '../model/projectTasks'

export type Actor = 'global' | 'environment'
export type Grant = { actor: Actor; tool: string }
export type Approval = { approvalId: string; toolName: string; kind: 'L1' | 'L2' | 'client_effect'; detail: string }
type Undo = (current: Adapter) => void
export type TurnUndos = Map<string, { tool: string; undo: Undo }[]>

export function rememberUndo(history: TurnUndos, id: string, tool: string, undo: Undo): TurnUndos {
  const next = new Map(history)
  next.delete(id)
  next.set(id, [...(history.get(id) ?? []), { tool, undo }])
  return new Map([...next].slice(-25))
}

export function undoTurn(history: TurnUndos, id: string, run: (undo: Undo) => void) {
  const conflicts = new Map<string, string>()
  // 用户改过某一类状态时，跳过更早的同类操作，其他独立操作仍可撤销。
  for (const { tool, undo } of history.get(id)?.toReversed() ?? []) {
    if (conflicts.has(tool)) continue
    try { run(undo) }
    catch (error) { conflicts.set(tool, error instanceof Error ? error.message : '无法撤销') }
  }
  return [...conflicts.values()].join('，')
}

export type Fact = Pick<ProjectBotTask, 'authority' | 'envId' | 'environmentName' | 'manifestPath' | 'liveUrl' | 'refreshDiff' | 'liveCaptures'>
  & { error?: string | null; summary?: string; applied?: boolean }
export type Turn = {
  requestId: string; actor: Actor; projectId?: string | null; state: 'running' | 'done' | 'failed' | 'stopped' | 'interrupted'
  directorSessionId?: string | null; text: string; createdAt: number; steps: { tool: string; result?: Fact }[]; automatic: boolean
  thinking?: boolean; approval?: Approval; reply?: string; error?: string
}
export const labels: Record<string, string> = {
  env_project_list: '核对项目环境', env_sources_list: '查看环境源库', env_list: '列出文件', env_read: '查阅源码', env_search: '检索原件',
  env_diff: '核对快照差异', env_attach: '挂载环境', env_refresh: '刷新环境', env_capture: '补拍界面',
  app_state: '查看当前页面', projects_list: '查看项目', app_navigate: '切换页面', app_settings: '打开设置',
  app_set_theme: '切换主题', project_open: '打开项目', project_create: '新建项目',
  workbench_prefill_draft: '追加到导演草稿', workbench_start_creation: '交给导演制作',
}
const categories: Record<string, Category> = {
  app_navigate: 'browse', app_set_theme: 'theme', app_settings: 'browse', project_open: 'browse',
  project_create: 'create', workbench_prefill_draft: 'draft', workbench_start_creation: 'start',
}

export function disabledTools(preferences: Preferences) {
  const result = Object.keys(categories).filter(tool => preferences.global[categories[tool]] === 'deny')
  if (preferences.specialists.environment.policy === 'deny') result.push('environment')
  return result
}

// Never dispatch arbitrary application commands from SSE. Re-check the current project after claiming the effect.
export async function applyEffect(adapter: Adapter, preferences: Preferences, turn: Turn, effect: Approval) {
  const tool = effect.toolName
  const { scope } = adapter
  if (effect.kind !== 'client_effect' || turn.state !== 'running' || (turn.projectId ?? undefined) !== scope.projectId ||
    (turn.actor !== 'global' && (turn.actor !== 'environment' || tool !== 'workbench_prefill_draft' || preferences.specialists.environment.policy === 'deny')) ||
    !Object.hasOwn(categories, tool) || disabledTools(preferences).includes(tool)) throw new Error('当前页面或权限已变化')
  const args = JSON.parse(effect.detail)
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.hasOwn(args, 'kind')) throw new Error('效果参数无效')
  const kinds: Record<string, string> = { app_navigate: 'navigate', app_settings: 'settings', app_set_theme: 'theme',
    project_open: 'open', project_create: 'create', workbench_prefill_draft: 'draft', workbench_start_creation: 'start' }
  const cmd: Command = { ...(tool === 'app_settings' ? { updates: false } : {}), ...args, kind: kinds[tool] }
  if ((cmd.kind === 'draft' || cmd.kind === 'start') && (turn.directorSessionId ?? null) !== (scope.sessionId ?? null))
    throw new Error('导演会话已切换')
  return performEffect(adapter, cmd)
}

export function applyShortcut(adapter: Adapter, cmd: Shortcut) {
  if (!['theme', 'navigate', 'settings', 'open', 'visit', 'botSettings', 'draft'].includes(cmd?.kind))
    throw new Error('未知的快捷操作')
  return performEffect(adapter, cmd)
}

async function performEffect(adapter: Adapter, cmd: Command) {
  const { scope } = adapter
  if (!validate(cmd).scopeCheck(cmd, scope)) throw new Error('目标项目已变化')
  const step = () => {}
  let summary = '已执行'
  let undo: Undo | undefined
  switch (cmd.kind) {
    case 'theme':
      adapter.theme(cmd.theme, false)
      summary = '已切换主题'
      undo = current => {
        if (current.scope.theme !== cmd.theme || current.scope.followSystemTheme) throw new Error('主题已再次变更')
        current.theme(scope.theme, scope.followSystemTheme)
      }
      break
    case 'navigate':
      adapter.navigate(cmd.view, scope.projectId)
      if (scope.view !== 'community') undo = current => {
        if (current.scope.view !== cmd.view || current.scope.projectId !== scope.projectId) throw new Error('页面或项目已变化')
        current.navigate(scope.view as Page, scope.projectId)
      }
      break
    case 'botSettings': adapter.openBotSettings({ domain: cmd.domain }); break
    case 'visit': adapter.navigate(DOMAINS[cmd.domain].view, scope.projectId, cmd.domain); break
    case 'settings': adapter.settings(cmd.updates); break
    case 'open': adapter.navigate('production', cmd.projectId); break
    case 'create': summary = await adapter.create(cmd.name, step); break
    case 'draft': case 'start': summary = await adapter.compose(cmd.projectId, cmd.text, cmd.kind === 'start', step); break
    default: throw new Error('未注册的应用效果')
  }
  return { summary, undo }
}
