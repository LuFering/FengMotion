import { canDelegate, DOMAINS, pages, THEME, type Command, type Scope } from './catalog'

type Check = (value: unknown) => boolean
const keyOf = (values: object): Check => v => typeof v === 'string' && Object.hasOwn(values, v)
const text = (limit: number): Check => v => typeof v === 'string' && v.trim().length > 0 && v.length <= limit
const flag: Check = v => typeof v === 'boolean'
const domain = keyOf(DOMAINS)
const projectId: Check = v => typeof v === 'string' && text(256)(v) && !/[\\/]/.test(v) && !/\p{Cc}/u.test(v) && !['.', '..'].includes(v.trim())
const creation = { projectId, text: text(8000) }
type ScopeCheck = (command: Command, scope: Scope) => boolean
const exists = (scope: Scope, id?: string) => !!id && scope.projects.some(project => project.id === id)
const knownProject: ScopeCheck = (cmd, scope) => 'projectId' in cmd && exists(scope, cmd.projectId)
const currentProject: ScopeCheck = (cmd, scope) => 'projectId' in cmd && cmd.projectId === scope.projectId && exists(scope, cmd.projectId)
const pageScope: ScopeCheck = (cmd, scope) => {
  if (cmd.kind === 'navigate') return !['production', 'render'].includes(cmd.view) || exists(scope, scope.projectId)
  return cmd.kind === 'visit' && (!canDelegate(cmd.domain) || exists(scope, scope.projectId))
}
function define(inputSchema: Record<string, Check>, scopeCheck: ScopeCheck = () => true) {
  return { inputSchema, scopeCheck }
}

// Structural checks only. Authorization and impact tiers belong to the server.
export const actions = {
  theme: define({ theme: keyOf(THEME) }),
  navigate: define({ view: v => pages.some(page => page === v) }, pageScope),
  botSettings: define({ domain: value => value === 'global' || domain(value) }),
  settings: define({ updates: flag }),
  open: define({ projectId }, knownProject),
  create: define({ name: v => text(80)(v) && projectId(v) }),
  draft: define(creation, currentProject),
  start: define(creation, currentProject),
  visit: define({ domain }, pageScope),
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
