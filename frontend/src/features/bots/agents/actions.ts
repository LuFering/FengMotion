import { canDelegate, DOMAINS, policies, THEME, type Command, type Scope } from './catalog'
import { pages } from './commands'

type Check = (value: unknown) => boolean
const keyOf = (values: object): Check => v => typeof v === 'string' && Object.hasOwn(values, v)
const text = (limit: number): Check => v => typeof v === 'string' && v.trim().length > 0 && v.length <= limit
const flag: Check = v => typeof v === 'boolean'
const domain = keyOf(DOMAINS)
const projectId: Check = v => typeof v === 'string' && text(256)(v) && !/[\\/]/.test(v) && !/\p{Cc}/u.test(v) && !['.', '..'].includes(v.trim())
const creation = { projectId, text: text(20_000) }
export const risks = {
  L0_READ: '只读', L1_UI_REVERSIBLE: '低风险', L2_WORKSPACE_WRITE: '项目变更', L3_PRIVILEGED_OR_DESTRUCTIVE: '授权变更',
} as const
export type Tier = keyof typeof risks

type ScopeCheck = (command: Command, scope: Scope) => boolean
const exists = (scope: Scope, id?: string) => !!id && scope.projects.some(project => project.id === id)
const knownProject: ScopeCheck = (cmd, scope) => 'projectId' in cmd && exists(scope, cmd.projectId)
const currentProject: ScopeCheck = (cmd, scope) => 'projectId' in cmd && cmd.projectId === scope.projectId && exists(scope, cmd.projectId)
const pageScope: ScopeCheck = (cmd, scope) => {
  if (cmd.kind === 'navigate') return !['production', 'render'].includes(cmd.view) || exists(scope, scope.projectId)
  return cmd.kind === 'visit' && (!canDelegate(cmd.domain) || exists(scope, scope.projectId))
}
function define(actionId: string, riskTier: Tier, inputSchema: Record<string, Check>, reversible = false, scopeCheck: ScopeCheck = () => true) {
  return { actionId, domain: actionId.split('.')[0], inputSchema, riskTier, reversible, scopeCheck }
}
const environment = { projectId, query: (v: unknown) => typeof v === 'string' && (v === '' || (text(120)(v) && projectId(v))) }
export const actions = {
  'environment.attach': define('environment.attach', 'L2_WORKSPACE_WRITE', environment, false, currentProject),
  'environment.refresh': define('environment.refresh', 'L2_WORKSPACE_WRITE', environment, false, currentProject),
  'environment.capture': define('environment.capture', 'L2_WORKSPACE_WRITE', environment, false, currentProject),
  theme: define('app.theme.set', 'L1_UI_REVERSIBLE', { theme: keyOf(THEME) }, true),
  navigate: define('app.page.navigate', 'L1_UI_REVERSIBLE', { view: v => pages.some(page => page === v) }, true, pageScope),
  botSettings: define('app.settings.bots', 'L0_READ', { domain: value => value === 'global' || domain(value) }),
  settings: define('app.settings.open', 'L0_READ', { updates: flag }),
  open: define('project.workspace.open', 'L1_UI_REVERSIBLE', { projectId }, true, knownProject),
  create: define('project.workspace.create', 'L2_WORKSPACE_WRITE', { name: v => text(80)(v) && projectId(v) }),
  draft: define('workbench.harness.prefill', 'L2_WORKSPACE_WRITE', creation, false, currentProject),
  start: define('workbench.harness.dispatch', 'L2_WORKSPACE_WRITE', creation, false, currentProject),
  assign: define('subbot.project.assign', 'L2_WORKSPACE_WRITE', { domain, projectId, assigned: flag }, true, knownProject),
  inspect: define('subbot.status.read', 'L0_READ', { domain }),
  visit: define('subbot.workspace.open', 'L1_UI_REVERSIBLE', { domain }, true, pageScope),
  policy: define('subbot.policy.request', 'L3_PRIVILEGED_OR_DESTRUCTIVE', { domain, policy: keyOf(policies) }),
} satisfies Record<Command['kind'], ReturnType<typeof define>>

/** Reject invalid and excess properties even if a future caller bypasses TypeScript. */
export function validate(command: Command) {
  if (!command || !Object.hasOwn(command, 'kind') || typeof command.kind !== 'string' || !Object.hasOwn(actions, command.kind)) {
    throw new Error('未注册的应用操作。')
  }
  const action = actions[command.kind]
  const fields = Object.entries(action.inputSchema)
  if (Object.keys(command).length !== fields.length + 1 || fields.some(([key, check]) => !Object.hasOwn(command, key) || !check(Reflect.get(command, key)))) {
    throw new Error('指令参数不符合应用内操作范围。')
  }
  return action
}
