import { VIEW_META } from '@/shared/navigation/views'
import {
  environmentActions, type EnvironmentCommand, type EnvironmentTask, canDelegate, classes, DOMAINS, policies, preferences, THEME,
  type Adapter, type Category, type Command, type Domain, type LocalRequest,
  type Policy, type Preferences, type Scope, type Specialist,
} from './catalog'
import { risks, validate } from './actions'
import { pages } from './commands'

type Decision = 'once' | 'green' | 'reject'
type Outcome = 'success' | 'rejected' | 'failed' | 'undone'
type Undo = () => void
// 原话仅随本窗口的动作流转，作用域来自提交时的真实项目。
type Dialogue = { task?: EnvironmentTask; chat?: { projectId?: string; text: string } }
type Description = Dialogue & {
  memberId?: string; registryId?: string; domain?: Domain; projectId?: string; delegation?: boolean; entryKey?: string
  actor: string; title: string; target: string; detail?: string
  risk: '只读' | '低风险' | '项目变更' | '授权变更'; reversible?: boolean
}
export type Receipt = Dialogue & Pick<Description, 'actor' | 'title' | 'target'> & {
  id: string; at: number; outcome: Outcome; message: string; basis: string
}
type Pending = Description & { id: string; phase: 'approval' | 'running'; step: string; green?: string }
type Snapshot = Preferences & { active?: Pending; history: Receipt[]; issue?: string }
type Operation<T> = {
  description: Description; authorize: () => Policy; green?: { label: string; apply: () => void }
  execute: (step: (label: string) => void) => Promise<T> | T
  task?: () => EnvironmentTask | undefined; result?: (value: T) => string; undo?: Undo; validUndo?: () => boolean
}

const storageKey = 'fengmotion:agent-access:v1'
const known = (scope: Scope, id?: string) => scope.projects.find(p => id && p.id === id)
export function authorizeLocal(req: LocalRequest, scope: Scope, prefs: Preferences): Policy {
  if (!Object.hasOwn(DOMAINS, req.domain) || !['specialist', 'harness'].includes(req.actor)) return 'deny'
  if ((req.ceiling !== undefined && req.ceiling !== 'ask') || (req.readOnly !== undefined && typeof req.readOnly !== 'boolean')) return 'deny'
  const s = prefs.specialists[req.domain]
  const project = known(scope, req.projectId)
  if (s.policy === 'deny' || (req.projectId !== undefined && !project)) return 'deny'
  if (canDelegate(req.domain)) {
    const places = req.domain === 'studio' ? ['production', 'bots', 'methods'] : ['production', 'bots']
    if (!places.includes(scope.view) || !project || (scope.view !== 'methods' && project.id !== scope.projectId)) return 'deny'
  } else if (scope.view !== DOMAINS[req.domain].view || project && scope.projectId !== project.id) return 'deny'
  if (req.actor === 'harness' && (!s.harness || !canDelegate(req.domain) || scope.view !== 'production'
    || !project || scope.projectId !== project.id || !s.projects.includes(project.id))) return 'deny'
  if (req.ceiling === 'ask') return 'ask'
  if (req.readOnly) return 'allow'
  if (project && !s.projects.includes(project.id)) return 'ask'
  return project && s.greenProjects.includes(project.id) ? 'allow' : s.policy
}

function storableReceipt({ id, at, actor, title, target, outcome, basis }: Receipt): Receipt {
  return { id, at, actor, title, target, outcome, basis, message: '' }
}

function load(storage?: Storage): Snapshot {
  const initial = { ...preferences(), history: [] }
  try {
    const raw = storage?.getItem(storageKey)
    if (!raw) return initial
    const parsed = JSON.parse(raw) as Snapshot
    const history = Array.isArray(parsed.history) ? parsed.history.filter(r => r && typeof r.at === 'number'
      && [r.id, r.actor, r.title, r.target, r.message, r.basis].every(field => typeof field === 'string')
      && ['success', 'failed', 'rejected', 'undone'].includes(r.outcome)).slice(0, 60).map(storableReceipt) : []
    return { ...preferences(parsed), history }
  } catch { return { ...initial, issue: '本机权限记录无法读取，已启用默认审批。' } }
}

/** A single outstanding ticket. Only executable closures owned by the mounted app enter this registry. */
export class ActionRegistry {
  private snapshot: Snapshot
  private listeners = new Set<() => void>()
  private undos = new Map<string, { revert: Undo; valid?: () => boolean }>()
  private settle?: (decision: Decision) => void
  private revision = 0
  private adapter: Adapter
  private storage?: Storage
  constructor(adapter: Adapter, storage?: Storage) {
    this.adapter = adapter
    this.storage = storage
    this.snapshot = load(storage)
  }
  read = () => this.snapshot
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  attach(adapter: Adapter) {
    const { scope } = this.adapter
    this.adapter = adapter
    if (scope.view !== adapter.scope.view || scope.projectId !== adapter.scope.projectId) {
      for (const item of this.snapshot.history) {
        if (item.actor !== '全局 Bot') this.undos.delete(item.id)
      }
    }
    if (scope.view !== adapter.scope.view || scope.projectId !== adapter.scope.projectId ||
      (scope.sessionId ?? null) !== (adapter.scope.sessionId ?? null)) this.invalidate()
  }
  private invalidate() {
    // A resolved ticket can still be waiting for its continuation on the microtask queue.
    this.revision++
    this.settle?.('reject')
  }
  private update(patch: Partial<Snapshot>, persist = false) {
    this.snapshot = { ...this.snapshot, ...patch }
    if (persist) {
      const { global, specialists, history, environmentGrants } = this.snapshot
      try {
        if (!this.storage) throw new Error()
        // Do not persist drafts, approval payloads, error bodies or executable callbacks.
        this.storage.setItem(storageKey, JSON.stringify({ global, specialists, environmentGrants, history: history.map(storableReceipt) }))
        this.snapshot.issue = undefined
      } catch { this.snapshot.issue = '无法保存到本机，变动仅在本次窗口有效。' }
    }
    this.listeners.forEach(fn => fn())
  }
  private record(receipt: Receipt) {
    const history = [receipt, ...this.snapshot.history].slice(0, 60)
    for (const key of this.undos.keys()) if (!history.some(item => item.id === key)) this.undos.delete(key)
    this.update({ history }, true)
  }
  private patchDomain(domain: Domain, changes: Partial<Specialist>) {
    const specialists = { ...this.snapshot.specialists, [domain]: { ...this.snapshot.specialists[domain], ...changes } }
    this.update({ specialists: preferences({ specialists }).specialists,
      ...(domain === 'environment' && (changes.policy || changes.projects) && { environmentGrants: [] }) }, true)
  }
  configure(domain: Domain, changes: Partial<Specialist>) {
    if (!Object.hasOwn(DOMAINS, domain) || ('policy' in changes && (!changes.policy || !Object.hasOwn(policies, changes.policy)))) {
      throw new Error('无效的专员或权限策略。')
    }
    const before = this.snapshot.specialists[domain]
    if (changes.greenProjects?.some(id => !before.greenProjects.includes(id))) throw new Error('项目绿灯需要单独审批。')
    this.invalidate()
    this.patchDomain(domain, changes.policy ? { ...changes, greenProjects: [] } : changes)
    const s = this.snapshot.specialists[domain]
    const revoked = before.greenProjects.filter(id => !s.greenProjects.includes(id))
    const title = changes.policy ? (before.policy === 'allow' && s.policy !== 'allow' ? '收回绿灯，改为' : '权限改为') + policies[s.policy]
      : changes.projects ? '调整项目指派' : changes.greenProjects ? '收回项目绿灯'
      : changes.harness != null ? (s.harness ? '允许' : '关闭') + ' Harness 调用' : '更新工作要求'
    const changed = [...before.projects.filter(id => !s.projects.includes(id)), ...s.projects.filter(id => !before.projects.includes(id))]
    const names = [...new Set([...revoked, ...changed])].map(id => known(this.adapter.scope, id)?.name ?? id)
    this.userRecord(title + (revoked.length && !changes.greenProjects ? '，收回项目绿灯' : ''), [DOMAINS[domain].name, ...names].join(' · '))
  }
  private userRecord(title: string, target: string) {
    this.record({ actor: '你', id: crypto.randomUUID(), at: Date.now(), outcome: 'success', basis: '手动调整', title, target, message: '' })
  }
  setPolicy(key: Category, value: Policy) {
    if (!Object.hasOwn(classes, key) || !Object.hasOwn(policies, value)) throw new Error('无效的权限策略。')
    const revoked = this.snapshot.global[key] === 'allow' && value !== 'allow'
    this.invalidate()
    this.update({ global: { ...this.snapshot.global, [key]: value } }, true)
    this.userRecord((revoked ? '收回绿灯，改为' : '权限改为') + policies[value], classes[key])
  }
  decide = (id: string, decision: Decision) => {
    const active = this.snapshot.active
    if (!['once', 'green', 'reject'].includes(decision) || active?.phase !== 'approval' || active.id !== id || (decision === 'green' && !active.green)) return
    this.settle?.(decision)
  }
  canUndo = (id: string) => {
    const entry = this.undos.get(id)
    return !!entry && (!entry.valid || entry.valid())
  }
  undo = (id: string) => {
    if (this.snapshot.active) throw new Error('请先处理当前操作。')
    const item = this.snapshot.history.find(entry => entry.id === id)
    const revert = this.undos.get(id)?.revert
    if (!item || !revert) throw new Error('这条操作已无法撤销。')
    revert()
    this.undos.delete(id)
    this.update({ history: this.snapshot.history.map(entry => entry.id === id
      ? { ...item, outcome: 'undone', message: '已撤销' } : entry) }, true)
  }
  private async run<T>(op: Operation<T>): Promise<T> {
    if (this.snapshot.active) throw new Error('还有一项操作正在处理，请稍后再试。')
    const id = crypto.randomUUID()
    const { actor, title, target, chat } = op.description
    const receipt = { actor, title, target, id, chat }
    let basis = ''
    let rejected = false
    try {
      const mode = op.authorize()
      if (mode !== 'allow' && mode !== 'ask') {
        rejected = true
        throw new Error('当前权限或项目范围不允许此操作，请核对项目指派或检查「设置 → Bot 与权限」。')
      }
      if (mode === 'ask') {
        const revision = this.revision
        const decision = await new Promise<Decision>(resolve => {
          this.settle = value => { this.settle = undefined; resolve(value) }
          this.update({ active: { ...op.description, id, phase: 'approval', green: op.green?.label, step: '等待审批' } })
        })
        if (decision === 'reject' || revision !== this.revision || op.authorize() !== 'ask') {
          rejected = true
          throw new Error('未获允许，操作已取消。')
        }
        basis = decision === 'green' ? '此类开绿灯' : '本次允许'
        if (decision === 'green') op.green?.apply()
      } else basis = op.description.risk === '只读' ? '只读' : '绿灯'
      const step = (label: string) => {
        const { active } = this.snapshot
        if (active?.id === id && active.phase === 'running') this.update({ active: { ...active, step: label } })
      }
      this.update({ active: { ...op.description, id, phase: 'running', step: '执行中' } })
      const value = await op.execute(step)
      if (op.undo) this.undos.set(id, { revert: op.undo, valid: op.validUndo })
      this.record({ ...receipt, task: op.task?.(), at: Date.now(), outcome: 'success', message: op.result?.(value) ?? '已完成', basis })
      return value
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '无法完成，请重试。'
      this.record({ ...receipt, task: op.task?.(), at: Date.now(), outcome: rejected ? 'rejected' : 'failed', message, basis })
      throw cause
    } finally {
      this.settle = undefined
      this.update({ active: undefined })
    }
  }
  perform = <T>(input: LocalRequest, execute: () => Promise<T> | T) => {
    const req = { ...input }
    const { domain, projectId, actor, title, target, detail, readOnly } = req
    const name = Object.hasOwn(DOMAINS, domain) ? DOMAINS[domain].name : '未知专员'
    const project = known(this.adapter.scope, projectId)
    const specialist = this.snapshot.specialists[domain]
    const newProject = project && !specialist?.projects?.includes(project.id)
    return this.run({
      description: { actor: actor === 'harness' ? 'Harness → ' + name : name, title, detail, memberId: req.memberId,
        domain, projectId, registryId: req.registryId, delegation: req.delegation, entryKey: req.entryKey, reversible: !!req.undo,
        target: project ? project.name + ' · ' + target : target, risk: readOnly ? '只读' : project ? '项目变更' : '低风险' },
      authorize: () => authorizeLocal(req, this.adapter.scope, this.snapshot),
      green: req.ceiling || (newProject && specialist?.harness) ? undefined : { label: name + (newProject ? ' · 同时指派到此项目' : project ? ' · 仅此项目' : ' · 本界面操作'),
        apply: () => this.patchDomain(domain, project ? {
          greenProjects: [...specialist.greenProjects, project.id],
          projects: newProject ? [...specialist.projects, project.id] : specialist.projects,
        } : { policy: 'allow' }) },
      execute, undo: req.undo,
    })
  }
  openEnvironment = (project: string, task: string) => {
    if (this.adapter.scope.projectId === project) this.adapter.environment?.open(project, task)
  }
  revokeEnvironment = (project: string) => {
    this.invalidate()
    this.update({ environmentGrants: this.snapshot.environmentGrants.filter(g => g.projectId !== project) }, true)
    this.userRecord('收回环境操作绿灯', known(this.adapter.scope, project)?.name ?? project)
  }
  async environment(command: EnvironmentCommand, prompt: string, specialist = false) {
    const cmd = { ...command }
    const action = validate(cmd)
    const { scope, environment } = this.adapter
    if (!environment || !Object.hasOwn(environmentActions, cmd.kind) || !action.scopeCheck(cmd, scope))
      throw new Error('请先选择当前项目。')
    const revision = this.revision
    const projectId = cmd.projectId
    if (this.snapshot.specialists.environment.policy === 'deny') throw new Error('析境已禁用，请先核对权限设置。')
    const target = await environment.resolve(cmd)
    if (revision !== this.revision) throw new Error('项目或权限已变化，请重新委托。')
    const title = environmentActions[cmd.kind]
    const match = (grant: Preferences['environmentGrants'][number]) => grant.projectId === projectId && grant.action === cmd.kind
    let task: EnvironmentTask | undefined
    const chat = !specialist && scope.view === 'bots' ? { projectId, text: prompt } : undefined
    return this.run({
      description: { actor: specialist ? '析境' : '全局 Bot → 析境', title, chat, projectId,
        domain: 'environment', registryId: 'environment', risk: risks[action.riskTier],
        target: known(scope, projectId)!.name + ' · ' + target.name + ' · ' + target.displaySource,
        detail: cmd.kind === 'environment.capture' ? '在已授权的本机预览地址实拍当前界面，保存截图和布局。'
          : '更新本项目的快照与事实索引，只读访问来源。' },
      authorize: () => {
        const spec = this.snapshot.specialists.environment
        if (!action.scopeCheck(cmd, this.adapter.scope) || spec.policy === 'deny') return 'deny'
        return this.snapshot.environmentGrants.some(match) || (spec.projects.includes(projectId) &&
          (spec.policy === 'allow' || spec.greenProjects.includes(projectId))) ? 'allow' : 'ask'
      },
      green: { label: '仅本项目 · ' + title, apply: () => this.update({
        environmentGrants: [...this.snapshot.environmentGrants.filter(g => !match(g)), { projectId, action: cmd.kind }],
      }, true) },
      execute: async step => {
        step('核对授权来源')
        task = await environment.execute(cmd, target, prompt, current => {
          task = current
          step(current.summary || title)
          if (this.snapshot.active) this.update({ active: { ...this.snapshot.active, task: current } })
        }, () => revision === this.revision && action.scopeCheck(cmd, this.adapter.scope))
        if (task.state !== 'reviewed' || task.authority !== 'fact') throw new Error(task.error || task.summary || '未能取得环境事实。')
        return task.summary
      },
      task: () => task, result: value => value,
    })
  }
  dispatch = (command: Command, prompt?: string, origin?: 'environment') => {
    const action = validate(command)
    const { scope } = this.adapter
    const resolve = (id?: string) => {
      const p = known(this.adapter.scope, id)
      if (!p) throw new Error('请先选择可用的项目。')
      return p
    }
    const cmd = { ...command }
    const chat = scope.view === 'bots' && prompt ? { projectId: scope.projectId, text: prompt } : undefined
    const global = (key: Category, description: Omit<Description, 'actor' | 'risk'>, execute: Operation<string>['execute'], undo?: Undo, validUndo?: () => boolean) => {
      const enlargesAccess = cmd.kind === 'assign' && cmd.assigned &&
        (this.snapshot.specialists[cmd.domain].harness || this.snapshot.specialists[cmd.domain].policy === 'allow')
      const tier = enlargesAccess ? 'L3_PRIVILEGED_OR_DESTRUCTIVE' : action.riskTier
      const privileged = tier === 'L3_PRIVILEGED_OR_DESTRUCTIVE'
      return this.run({ description: { actor: '全局 Bot', chat, ...description, risk: risks[tier], reversible: action.reversible && !!undo },
        authorize: () => {
          const policy = this.snapshot.global[key]
          const current = this.adapter.scope
          if (policy === 'deny' || !action.scopeCheck(cmd, current)) return 'deny'
          if (cmd.kind === 'theme' && (scope.theme !== current.theme || scope.followSystemTheme !== current.followSystemTheme)) return 'deny'
          return privileged ? 'ask' : policy
        },
        green: privileged ? undefined : { label: '全应用 · ' + classes[key], apply: () => this.update({ global: { ...this.snapshot.global, [key]: 'allow' } }, true) },
        execute, undo, validUndo, result: value => value })
    }
    switch (cmd.kind) {
      case 'environment.attach':
      case 'environment.refresh':
      case 'environment.capture':
        return this.environment(cmd, prompt || environmentActions[cmd.kind])
      case 'theme': {
        if (!Object.hasOwn(THEME, cmd.theme)) throw new Error('不支持的主题。')
        const before = scope.theme
        if (before === cmd.theme && !scope.followSystemTheme) throw new Error('已经是' + THEME[before] + '主题。')
        return global('theme', { title: '切换到' + THEME[cmd.theme] + '主题', target: '应用外观 · ' + THEME[before] + ' → ' + THEME[cmd.theme],
          detail: scope.followSystemTheme ? '将暂停跟随系统，撤销时恢复。' : '所有页面同步切换，项目内容保持不变。' }, () => {
          this.adapter.theme(cmd.theme, false)
          return '已切换'
        }, () => {
          if (this.adapter.scope.theme !== cmd.theme || this.adapter.scope.followSystemTheme) throw new Error('主题已再次变更，请先撤销较新的操作。')
          this.adapter.theme(before, scope.followSystemTheme)
        }, () => this.adapter.scope.theme === cmd.theme && !this.adapter.scope.followSystemTheme)
      }
      case 'botSettings':
        return global('browse', { title: '打开 Bot 设置', target: cmd.domain === 'global' ? 'Bot 与权限' : DOMAINS[cmd.domain].name },
          () => { this.adapter.openBotSettings({ domain: cmd.domain }); return '已打开' })
      case 'settings':
        return global('browse', { title: cmd.updates ? '打开更新入口' : '打开设置', target: cmd.updates ? '设置 · 关于' : '应用设置' },
          () => { this.adapter.settings(cmd.updates); return '已打开' })
      case 'create':
        if (!cmd.name.trim() || cmd.name.length > 80) throw new Error('请提供 1 至 80 字的项目名。')
        return global('create', { title: '新建项目', target: '我的创作 · ' + cmd.name, detail: '创建空白项目和工作台会话，不会启动制作。' },
          step => this.adapter.create(cmd.name.trim(), step))
      case 'draft':
      case 'start': {
        const send = cmd.kind === 'start'
        if (!cmd.text.trim()) throw new Error('请填写创作要求。')
        return global(cmd.kind, { ...(origin === 'environment' && { domain: origin, registryId: origin, projectId: cmd.projectId }), title: send ? '交给 Harness 发起制作' : '追加到导演草稿', target: resolve(cmd.projectId).name + ' · 制作工作台',
          detail: (send ? '使用新会话，工具执行仍需工作台审批。' : '保留已有草稿，不自动发送。') + '「' + cmd.text + '」' },
        step => this.adapter.compose(resolve(cmd.projectId).id, cmd.text, send, step))
      }
      case 'inspect': {
        const { domain } = cmd
        const { name, home } = DOMAINS[domain]
        return global('browse', { title: '查看' + name + '状态', target: home }, () => {
          const spec = this.snapshot.specialists[domain]
          const assigned = !!scope.projectId && spec.projects.includes(scope.projectId)
          const green = assigned && spec.greenProjects.includes(scope.projectId!) && spec.policy !== 'deny'
          const harness = canDelegate(domain) && (assigned && spec.harness && spec.policy !== 'deny' ? '导演可调用' : '导演不可调用')
          return [name, green ? '项目绿灯' : policies[spec.policy], scope.projectId && (assigned ? '本项目已指派' : '未指派到本项目'), harness].filter(Boolean).join(' · ')
        })
      }
      case 'visit':
      case 'navigate':
      case 'open': {
        const focus = cmd.kind === 'visit' ? cmd.domain : undefined
        const view = cmd.kind === 'navigate' ? cmd.view : focus ? DOMAINS[focus].view : 'production'
        if (!pages.includes(view)) throw new Error('该页面不可访问。')
        const projectId = cmd.kind === 'open' ? cmd.projectId : scope.projectId
        const project = view === 'production' || view === 'render' || focus === 'environment' ? resolve(projectId) : undefined
        const target = (project ? project.name + ' · ' : '') + VIEW_META[view].title
        const changed = view !== scope.view || (project && project.id !== scope.projectId)
        const undo = changed && scope.view !== 'community' ? () => {
          const here = this.adapter.scope
          if (here.view !== view || project && project.id !== here.projectId) throw new Error('已离开目标页面。')
          if (scope.view === 'community') return
          if (scope.projectId) resolve(scope.projectId)
          this.adapter.navigate(scope.view, scope.projectId)
        } : undefined
        return global('browse', { title: focus ? '打开' + DOMAINS[focus].name : '前往' + VIEW_META[view].title, target }, () => {
          if (project) resolve(project.id)
          this.adapter.navigate(view, project?.id, focus)
          return '已打开'
        }, undo, () => this.adapter.scope.view === view && (!project || project.id === this.adapter.scope.projectId))
      }
      case 'policy':
      case 'assign': {
        const { domain } = cmd
        const s = this.snapshot.specialists[domain]
        const name = DOMAINS[domain].name
        if (cmd.kind === 'policy') {
          if (!Object.hasOwn(policies, cmd.policy)) throw new Error('权限无效。')
          const revoke = s.policy === 'allow' && cmd.policy !== 'allow' || s.greenProjects.length > 0
          return global('assign', { title: name + (revoke ? '收回绿灯，改为' : '改为') + policies[cmd.policy], target: '子 Bot 权限',
            detail: '权限调整始终由你逐次确认。' },
          () => { this.patchDomain(domain, { policy: cmd.policy, greenProjects: [] }); return '权限已更新' })
        }
        const { projectId, assigned } = cmd
        if (s.projects.includes(projectId) === assigned) throw new Error(assigned ? '已指派到这个项目。' : '尚未指派到这个项目。')
        const change = (add: boolean) => {
          const ids = this.snapshot.specialists[domain].projects.filter(id => id !== projectId)
          this.patchDomain(domain, { projects: add ? [...ids, resolve(projectId).id] : ids })
        }
        const revoke = !assigned && s.greenProjects.includes(projectId)
        const detail = [s.harness && '同步改变此项目的 Harness 调用范围。', assigned && s.policy === 'allow' && '此项目将沿用专员绿灯。'].filter(Boolean).join('')
        // Revoked grants must be explicitly issued again, including after an assignment is removed.
        const undo = !assigned && (revoke || s.harness || s.policy === 'allow') ? undefined : () => {
          const current = this.snapshot.specialists[domain]
          if (current.projects.includes(projectId) !== assigned) throw new Error('指派已改变。')
          if (!assigned && (current.harness || current.policy === 'allow' || this.snapshot.global.assign === 'deny')) {
            throw new Error('权限已改变，请重新指派。')
          }
          change(!assigned)
        }
        return global('assign', { title: (assigned ? '指派' : '移除') + name + (revoke ? '，收回项目绿灯' : ''),
          target: '项目 · ' + resolve(projectId).name, detail: detail || '保留专员权限，不会自动启动任务。' },
        () => { change(assigned); return '指派已更新' }, undo)
      }
      default: throw new Error('未注册的应用操作。')
    }
  }
}
