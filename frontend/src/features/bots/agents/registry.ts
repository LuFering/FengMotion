import {
  canDelegate, classes, DOMAINS, policies, preferences,
  type Adapter, type Category, type Domain, type LocalRequest,
  type Policy, type Preferences, type Scope, type Shortcut, type Specialist,
} from './catalog'
import { applyShortcut } from './sessionEffects'

type Decision = 'once' | 'green' | 'reject'
type Outcome = 'success' | 'rejected' | 'failed' | 'undone'
type Undo = () => void
type Description = {
  memberId?: string; registryId?: string; domain?: Domain; projectId?: string; delegation?: boolean; entryKey?: string
  actor: string; title: string; target: string; detail?: string
  risk: '只读' | '低风险' | '项目变更' | '授权变更'; reversible?: boolean
}
export type Receipt = Pick<Description, 'actor' | 'title' | 'target'> & {
  id: string; at: number; outcome: Outcome; message: string; basis: string
}
type Pending = Description & { id: string; phase: 'approval' | 'running'; step: string; green?: string }
type Snapshot = Preferences & { active?: Pending; history: Receipt[]; issue?: string }
type Operation<T> = {
  description: Description; authorize: () => Policy; green?: { label: string; apply: () => void }
  execute: () => Promise<T> | T; undo?: Undo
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

/** Local specialist actions only. Bot session turns and their approvals live on the server. */
export class ActionRegistry {
  private snapshot: Snapshot
  private listeners = new Set<() => void>()
  private undos = new Map<string, Undo>()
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
      this.undos.clear()
    }
    if (scope.view !== adapter.scope.view || scope.projectId !== adapter.scope.projectId ||
      (scope.sessionId ?? null) !== (adapter.scope.sessionId ?? null)) this.invalidate()
  }
  async shortcut(command: Shortcut) {
    const { summary, undo } = await applyShortcut(this.adapter, command)
    return { summary, undo: undo && (() => undo(this.adapter)) }
  }
  private invalidate() {
    // A resolved ticket can still be waiting for its continuation on the microtask queue.
    this.revision++
    this.settle?.('reject')
  }
  private update(patch: Partial<Snapshot>, persist = false) {
    this.snapshot = { ...this.snapshot, ...patch }
    if (persist) {
      const { global, specialists, history } = this.snapshot
      try {
        if (!this.storage) throw new Error()
        // Do not persist drafts, approval payloads, error bodies or executable callbacks.
        this.storage.setItem(storageKey, JSON.stringify({ global, specialists, history: history.map(storableReceipt) }))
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
    this.update({ specialists: preferences({ specialists }).specialists }, true)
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
    if (!Object.hasOwn(classes, key) || !['deny', 'ask'].includes(value)) throw new Error('无效的权限策略。')
    this.invalidate()
    this.update({ global: { ...this.snapshot.global, [key]: value } }, true)
    this.userRecord(value === 'deny' ? '禁用对话工具' : '启用对话工具', classes[key])
  }
  decide = (id: string, decision: Decision) => {
    const active = this.snapshot.active
    if (!['once', 'green', 'reject'].includes(decision) || active?.phase !== 'approval' || active.id !== id || (decision === 'green' && !active.green)) return
    this.settle?.(decision)
  }
  canUndo = (id: string) => this.undos.has(id)
  undo = (id: string) => {
    if (this.snapshot.active) throw new Error('请先处理当前操作。')
    const item = this.snapshot.history.find(entry => entry.id === id)
    const revert = this.undos.get(id)
    if (!item || !revert) throw new Error('这条操作已无法撤销。')
    revert()
    this.undos.delete(id)
    this.update({ history: this.snapshot.history.map(entry => entry.id === id
      ? { ...item, outcome: 'undone', message: '已撤销' } : entry) }, true)
  }
  private async run<T>(op: Operation<T>): Promise<T> {
    if (this.snapshot.active) throw new Error('还有一项操作正在处理，请稍后再试。')
    const id = crypto.randomUUID()
    const { actor, title, target } = op.description
    const receipt = { actor, title, target, id }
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
      this.update({ active: { ...op.description, id, phase: 'running', step: '执行中' } })
      const value = await op.execute()
      if (op.undo) this.undos.set(id, op.undo)
      this.record({ ...receipt, at: Date.now(), outcome: 'success', message: '已完成', basis })
      return value
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '无法完成，请重试。'
      this.record({ ...receipt, at: Date.now(), outcome: rejected ? 'rejected' : 'failed', message, basis })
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

}
