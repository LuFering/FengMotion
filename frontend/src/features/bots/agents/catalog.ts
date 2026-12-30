import type { ViewId } from '@/shared/navigation/views'

export const DOMAINS = {
  studio: { name: '轨道编排', home: '制作工作台', view: 'production', icon: 'scissors', job: '委托轨道、校对字幕与审片' },
  environment: { name: '环境勘景', home: '项目环境', view: 'bots', icon: 'scan', job: '核对授权资料与实拍来源' },
  assets: { name: '素材整理', home: '我的素材', view: 'assets', icon: 'image', job: '筛出待复核或缺标签的素材' },
  reference: { name: '参考拉片', home: '参考片库', view: 'reference', icon: 'reference', job: '盘点时长，定位标注缺口' },
  workflow: { name: '流程检查', home: '工作流', view: 'methods', icon: 'workflow', job: '核对节点连接与检查点' },
} as const
export type Domain = keyof typeof DOMAINS
export type BotSettingsTarget = { domain: 'global' | Domain; memberId?: string }
export const domains = Object.keys(DOMAINS) as Domain[]
export const THEME = { light: '浅色', dark: '深色', tactile: '纸感' }
export type Theme = keyof typeof THEME
export type Page = Exclude<ViewId, 'community'>
export type Project = { id: string; name: string }
export type Scope = { view: ViewId; projectId?: string; sessionId?: string | null; projects: Project[]; theme: Theme; followSystemTheme: boolean }
export type Policy = 'allow' | 'ask' | 'deny'
export const policies = { allow: '绿灯', ask: '审批', deny: '禁用' } as const
export const policyOptions = (Object.keys(policies) as Policy[]).map(value => ({ value, label: policies[value] }))
export const classes = {
  browse: '页面与设置', theme: '切换主题', create: '新建项目', draft: '预填创作', start: '发起制作', assign: '指派专员',
} as const
export type Category = keyof typeof classes
export type Specialist = { policy: Policy; projects: string[]; greenProjects: string[]; harness: boolean; instruction: string }
export const environmentActions = {
  'environment.attach': '挂载环境', 'environment.refresh': '刷新环境', 'environment.capture': '补拍界面',
} as const
export type EnvironmentAction = keyof typeof environmentActions
export type EnvironmentCommand = { kind: EnvironmentAction; projectId: string; query: string }
export type EnvironmentTarget = { id: string; name: string; displaySource: string; revision: string }
export type EnvironmentTask = import('../model/projectTasks').ProjectBotTask
export type EnvironmentGrant = { projectId: string; action: EnvironmentAction }
export type Preferences = { environmentGrants: EnvironmentGrant[]; global: Record<Category, Policy>; specialists: Record<Domain, Specialist> }
export type LocalRequest = {
  actor: 'specialist' | 'harness'; domain: Domain; projectId?: string
  /** 本机成员与工程名册使用不同的身份，仅用来定位实况与审批，不参与授权。 */
  memberId?: string; registryId?: string; delegation?: boolean; entryKey?: string
  ceiling?: 'ask' | 'deny'; undo?: () => void
  title: string; target: string; detail?: string; readOnly?: boolean
}

export type Command =
  | EnvironmentCommand
  | { kind: 'theme'; theme: Theme }
  | { kind: 'navigate'; view: Page }
  | { kind: 'settings'; updates: boolean }
  | { kind: 'botSettings'; domain: BotSettingsTarget['domain'] }
  | { kind: 'open'; projectId: string }
  | { kind: 'create'; name: string }
  | { kind: 'draft' | 'start'; projectId: string; text: string }
  | { kind: 'assign'; domain: Domain; projectId: string; assigned: boolean }
  | { kind: 'visit' | 'inspect'; domain: Domain }
  | { kind: 'policy'; domain: Domain; policy: Policy }

// No endpoint, command line, URL or generic property setter is accepted by the command parser.
export interface Adapter {
  scope: Scope
  environment?: {
    resolve: (cmd: EnvironmentCommand) => Promise<EnvironmentTarget>
    execute: (cmd: EnvironmentCommand, target: EnvironmentTarget, prompt: string, progress: (task: EnvironmentTask) => void, stillValid: () => boolean) => Promise<EnvironmentTask>
    open: (project: string, task: string) => void
  }
  theme: (theme: Theme, follow: boolean) => void
  navigate: (view: Page, projectId?: string, focus?: Domain) => void
  settings: (updates: boolean) => void
  openBotSettings: (target: BotSettingsTarget) => void
  create: (name: string, step: (text: string) => void) => Promise<string>
  compose: (projectId: string, text: string, send: boolean, step: (text: string) => void) => Promise<string>
}
export type DeferredAction =
  | { kind: 'assets.writeBatch'; assetIds: string[]; tags: string[] }
  | { kind: 'workflow.patch'; workflowId: string; revision: number; changes: { nodeId: string; instruction: string }[] }
  | { kind: 'specialist.tool'; domain: Domain; projectId: string; taskId: string }
type DeferredResult = {
  'assets.writeBatch': { changedAssetIds: string[]; undoId: string }
  'workflow.patch': { workflowId: string; revision: number; undoId: string }
  'specialist.tool': { projectId: string; taskId: string }
}
// Only a registered, available adapter can execute. Each kind keeps its own request and receipt types.
type BackendCapability<A extends DeferredAction> = {
  readonly kind: A['kind']
  readonly phase: 2 | 3
} & ({ readonly available: false } | {
  readonly available: true
  scopeCheck: (input: A, scope: Scope) => boolean
  execute: (input: A, scope: Scope, signal: AbortSignal) => Promise<DeferredResult[A['kind']]>
})
export type BackendAdapter = {
  [K in DeferredAction['kind']]: BackendCapability<Extract<DeferredAction, { kind: K }>>
}[DeferredAction['kind']]
export const deferred: readonly BackendAdapter[] = [
  { kind: 'assets.writeBatch', available: false, phase: 2 },
  { kind: 'workflow.patch', available: false, phase: 2 },
  { kind: 'specialist.tool', available: false, phase: 3 },
]

export function canDelegate(domain: Domain) {
  return domain === 'studio' || domain === 'environment'
}

export function preferences(input?: Partial<Preferences>): Preferences {
  const global: Preferences['global'] = { browse: 'allow', theme: 'ask', create: 'ask', draft: 'ask', start: 'ask', assign: 'ask' }
  const valid = (value?: Policy) => value === 'allow' || value === 'ask' || value === 'deny'
  for (const key of Object.keys(global) as Category[]) {
    const value = input?.global?.[key]
    if (valid(value)) global[key] = value
  }
  const specialists = {} as Preferences['specialists']
  for (const domain of domains) {
    const s = input?.specialists?.[domain]
    specialists[domain] = {
      policy: valid(s?.policy) ? s.policy : 'ask',
      projects: Array.isArray(s?.projects) ? [...new Set(s.projects.filter(id => typeof id === 'string' && id))] : [],
      greenProjects: Array.isArray(s?.greenProjects) ? s.greenProjects.filter(id => typeof id === 'string' && Array.isArray(s.projects) && s.projects.includes(id)) : [],
      harness: canDelegate(domain) && s?.harness === true,
      instruction: typeof s?.instruction === 'string' ? s.instruction.slice(0, 2000) : '',
    }
  }
  const environmentGrants = Array.isArray(input?.environmentGrants) ? input.environmentGrants.filter(g =>
    g && typeof g.projectId === 'string' && Object.hasOwn(environmentActions, g.action)) : []
  return { global, specialists, environmentGrants }
}
