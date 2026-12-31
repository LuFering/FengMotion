import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

const vite = await startViteForModules()
after(() => vite.close())
const load = name => vite.ssrLoadModule('/src/features/bots/agents/' + name + '.ts')
const { actions, validate } = await load('actions')
const { preferences, deferred } = await load('catalog')
const { applyEffect, disabledTools, rememberUndo, undoTurn } = await load('sessionEffects')
const { ActionRegistry, authorizeLocal } = await load('registry')

const projects = [{ id: 'a', name: '春日' }, { id: 'b', name: '山海' }]
const studio = { view: 'production', projectId: 'a', projects, theme: 'light', followSystemTheme: false }
const track = { domain: 'studio', actor: 'specialist', projectId: 'a', title: '字幕断行', target: '主字幕' }
const harness = { ...track, actor: 'harness' }
const create = { kind: 'create', name: '晨曦' }
const theme = { kind: 'theme', theme: 'dark' }
const policy = { kind: 'policy', domain: 'studio', policy: 'allow' }
const update = { kind: 'settings', updates: true }

// 每个测试独立实例。适配器在页面、项目或外观变化时回传新的不可变作用域。
function setup(scope = studio, storage = {}, overrides = {}, calls = []) {
  const attach = patch => {
    adapter.scope = { ...adapter.scope, ...patch }
    gate.attach({ ...adapter })
  }
  const adapter = {
    scope,
    navigate(view, projectId, domain) {
      calls.push(['navigate', view, projectId, domain])
      attach({ view, projectId })
    },
    theme(theme, followSystemTheme) {
      calls.push(['theme', theme, followSystemTheme])
      attach({ theme, followSystemTheme })
    },
    settings(updates) { calls.push(['settings', updates]) },
    openBotSettings(target) { calls.push(['botSettings', target]) },
    async create(name) { calls.push(['create', name]); return name },
    async compose(id, text, send) { calls.push(['compose', id, text, send]); return '已交给工作台' },
    ...overrides,
  }
  const local = {
    getItem: key => storage[key] ?? null,
    setItem: (key, value) => { storage[key] = value },
  }
  const gate = new ActionRegistry({ ...adapter }, local)
  return { gate, calls, attach, storage, adapter, reload: () => setup(adapter.scope, storage, overrides, calls).gate }
}

function ticket(gate) {
  const active = gate.read().active
  assert.equal(active?.phase, 'approval')
  return active
}
function decide(gate, choice = 'once') {
  gate.decide(ticket(gate).id, choice)
}

test('只校验应用效果，重型后端动作和宿主机原语没有执行入口', () => {
  const { gate, calls } = setup()
  for (const item of deferred) {
    assert.equal(item.available, false)
    assert.equal(typeof item.execute, 'undefined')
  }
  for (const kind of ['shell', 'system.proxy', 'app.update.install', 'filesystem.read', 'constructor', ...deferred.map(item => item.kind)]) {
    assert.throws(() => validate({ kind }))
  }
  assert.equal(gate.read().active, undefined)
  assert.deepEqual(calls, [])
})

test('旧全局策略默认不授予绿灯，只读检查可直通，写操作需审批，Harness 尚无调度权限', () => {
  const prefs = preferences()
  assert.deepEqual(prefs.global, { browse: 'ask', theme: 'ask', create: 'ask', draft: 'ask', start: 'ask' })
  for (const item of Object.values(prefs.specialists)) {
    assert.equal(item.policy, 'ask')
    assert.equal(item.harness, false)
    assert.deepEqual(item.projects, [])
    assert.deepEqual(item.greenProjects, [])
  }
  assert.equal(authorizeLocal(track, studio, prefs), 'ask')
  assert.equal(authorizeLocal({ ...track, readOnly: true }, studio, prefs), 'allow')
  assert.equal(authorizeLocal(harness, studio, prefs), 'deny')
})

test('命令参数拒绝越界路径、额外字段、伪造主体与类型错误，合法文本保留原义', () => {
  const { gate, calls } = setup()
  const invalid = [
    null, {}, { ...theme, actor: 'harness' }, { ...theme, theme: 'constructor' }, { ...create, path: 'media' },
    Object.assign(Object.create({ kind: 'theme' }), { theme: 'dark', path: 'extra' }),
    { ...policy, privileged: true }, { ...policy, policy: 'auto' }, { ...update, updates: 1 }, { kind: 'visit', domain: 'app' },
    { kind: 'navigate', view: 'community' }, { kind: 'assign', domain: 'studio', projectId: 'a', assigned: 'false' },
    { kind: 'start', projectId: 'a', text: ' ' }, { kind: 'draft', text: '预填' }, { ...create, name: '文'.repeat(81) },
    ...['.', '..', ' .. ', 'a/b', 'a\\b', 'a\nb', 'file:///outside'].flatMap(name => [{ ...create, name }, { kind: 'open', projectId: name }]),
  ]
  for (const command of invalid) assert.throws(() => validate(command), JSON.stringify(command))
  assert.equal(validate({ kind: 'draft', projectId: 'a', text: '保留 16/9 和 4/3 两种比例' }), actions.draft)
  assert.equal(gate.read().active, undefined)
  assert.deepEqual(calls, [])
})

test('授权随项目、会话、视图或策略变化失效，批准时重新核验对象存在性', async () => {
  for (const change of [{ view: 'bots' }, { projectId: 'b' }, { sessionId: 'new' }, { projects: [projects[1]] }, 'disable']) {
    const { gate, attach } = setup()
    let runs = 0
    const request = gate.perform(track, () => ++runs)
    const id = ticket(gate).id
    if (change === 'disable') gate.configure('studio', { policy: 'deny' })
    else attach(change)
    gate.decide(id, 'green')
    await assert.rejects(request)
    assert.equal(gate.read().active, undefined)
    assert.equal(gate.read().history[0].outcome, 'rejected')
    assert.equal(runs, 0)
    assert.deepEqual(gate.read().specialists.studio.greenProjects, [])
  }
})

test('轨道绿灯只作用于当前项目，移除后重新指派不恢复旧绿灯', async () => {
  const { gate, reload } = setup()
  const first = gate.perform(track, () => '首轮')
  decide(gate, 'green')
  assert.equal(await first, '首轮')
  const next = reload()
  const prefs = next.read()
  assert.deepEqual(prefs.specialists.studio.projects, ['a'])
  assert.deepEqual(prefs.specialists.studio.greenProjects, ['a'])
  assert.equal(prefs.specialists.studio.policy, 'ask')
  assert.equal(await next.perform(track, () => '同项目'), '同项目')
  assert.equal(authorizeLocal({ ...track, domain: 'environment' }, studio, prefs), 'ask')
  assert.equal(authorizeLocal(harness, studio, prefs), 'deny')
  next.configure('studio', { projects: ['a', 'b'], harness: true })
  assert.equal(authorizeLocal(harness, studio, next.read()), 'allow')
  assert.equal(authorizeLocal({ ...harness, projectId: 'b' }, { ...studio, projectId: 'b' }, next.read()), 'ask')
  next.configure('studio', { projects: ['b'] })
  next.configure('studio', { projects: ['a', 'b'] })
  assert.equal(authorizeLocal(harness, studio, next.read()), 'ask')
})

test('Harness 仅限当前项目授权专员，调用受角色、界面和对象上限共同约束', async () => {
  const { gate, attach } = setup()
  const allow = { projects: ['a', 'b'], policy: 'allow', harness: true }
  for (const domain of ['studio', 'environment', 'assets', 'workflow', 'reference']) gate.configure(domain, allow)
  const prefs = gate.read()
  assert.equal(authorizeLocal(harness, studio, prefs), 'allow')
  assert.equal(authorizeLocal({ ...harness, domain: 'environment' }, studio, prefs), 'allow')
  assert.equal(authorizeLocal({ ...harness, readOnly: true, ceiling: 'ask' }, studio, prefs), 'ask')
  for (const domain of ['app', 'constructor', 'assets', 'workflow', 'reference']) {
    assert.equal(authorizeLocal({ ...harness, domain }, studio, prefs), 'deny', domain)
  }
  let runs = 0
  const execute = () => ++runs
  for (const patch of [{ actor: 'global' }, { domain: 'invalid' }, { domain: 'constructor' }, { projectId: undefined },
    { projectId: 'b' }, { ceiling: 'deny' }, { ceiling: 'allow' }, { readOnly: 'false' }]) {
    await assert.rejects(gate.perform({ ...harness, ...patch }, execute))
    assert.equal(gate.read().active, undefined)
  }
  attach({ view: 'bots' })
  await assert.rejects(gate.perform(harness, execute))
  assert.equal(runs, 0)
  attach({ view: 'production' })
  const constrained = gate.perform({ ...harness, ceiling: 'ask' }, execute)
  assert.ok(!ticket(gate).green)
  decide(gate, 'green')
  await Promise.resolve()
  assert.equal(runs, 0)
  decide(gate)
  assert.equal(await constrained, 1)
  gate.configure('studio', { policy: 'deny' })
  await assert.rejects(gate.perform({ ...harness, readOnly: true }, execute))
  assert.equal(runs, 1)
})

test('素材、参考片与流程专员不跨域，撤销本地操作不重复调用，禁用连只读也拦截', async () => {
  for (const [domain, view] of [['assets', 'assets'], ['reference', 'reference'], ['workflow', 'methods']]) {
    const { gate, attach, reload } = setup({ ...studio, view })
    const request = { actor: 'specialist', domain, title: '定位', target: '选中项' }
    let value = 0
    const execute = () => ++value
    assert.equal(await gate.perform({ ...request, readOnly: true }, () => value), 0)
    const action = gate.perform({ ...request, undo: () => { value-- } }, execute)
    const id = ticket(gate).id
    decide(gate, 'green')
    assert.equal(await action, 1)
    assert.equal(reload().canUndo(id), false)
    gate.undo(id)
    assert.equal(value, 0)
    assert.throws(() => gate.undo(id))
    assert.equal(await gate.perform(request, execute), 1)
    await assert.rejects(gate.perform({ ...request, projectId: 'b' }, execute))
    await assert.rejects(gate.perform({ ...request, actor: 'harness', projectId: 'a' }, execute))
    attach({ view: 'production' })
    await assert.rejects(gate.perform(request, execute))
    attach({ view })
    gate.configure(domain, { policy: 'deny' })
    await assert.rejects(gate.perform({ ...request, readOnly: true }, execute))
    assert.equal(value, 1)
  }
})

test('无效策略和损坏的持久记录不会让写操作静默放行', async () => {
  const safe = preferences({ global: { create: 'unknown' }, specialists: {
    assets: { policy: 'unknown', projects: ['a', null, 'a'], greenProjects: ['b'], harness: true },
  } })
  assert.equal(safe.global.create, 'ask')
  assert.deepEqual(safe.specialists.assets, { policy: 'ask', projects: ['a'], greenProjects: [], harness: false, instruction: '' })
  const { gate, storage, reload } = setup()
  assert.throws(() => gate.setPolicy('create', 'unknown'))
  assert.throws(() => gate.setPolicy('unknown', 'allow'))
  assert.equal(gate.read().global.create, 'ask')
  gate.setPolicy('theme', 'deny')
  storage[Object.keys(storage)[0]] = '{'
  const clean = reload()
  assert.ok(clean.read().issue)
  assert.equal(clean.read().global.theme, 'ask')
  const pending = clean.perform(track, () => assert.fail())
  decide(clean, 'reject')
  await assert.rejects(pending)
})

test('本地委托不能顺带开放 Harness，旧撤销也不能恢复扩大后的权限', async () => {
  const { gate } = setup()
  gate.configure('studio', { projects: ['a'] })
  gate.configure('studio', { projects: [] })
  const removal = gate.read().history[0].id
  assert.equal(gate.canUndo(removal), false)
  gate.configure('studio', { harness: true })
  assert.throws(() => gate.undo(removal))
  const task = gate.perform(track, () => '仅一次')
  assert.ok(!ticket(gate).green)
  decide(gate)
  assert.equal(await task, '仅一次')
  assert.deepEqual(gate.read().specialists.studio.projects, [])
  assert.equal(authorizeLocal(harness, studio, gate.read()), 'deny')
})

test('收回绿灯的审计可追溯到项目、专员和全局类别，不允许手工伪造项目绿灯', async () => {
  const { gate, reload } = setup()
  const task = gate.perform(track, () => true)
  decide(gate, 'green')
  await task
  gate.configure('studio', { greenProjects: [] })
  const history = reload().read().history
  assert.equal(history[0].actor, '你')
  assert.match(history[0].target, /轨道编排.*春日/)
  assert.match(history[0].title, /收回项目绿灯/)
  assert.equal(authorizeLocal(track, studio, reload().read()), 'ask')
  assert.throws(() => gate.configure('studio', { greenProjects: ['a'] }))
  assert.throws(() => gate.configure('studio', { policy: 'unknown' }))
  gate.configure('studio', { policy: 'allow' })
  gate.configure('studio', { policy: 'deny' })
  assert.match(gate.read().history[0].title, /收回绿灯.*禁用/)
  gate.setPolicy('browse', 'deny')
  assert.match(gate.read().history[0].title, /禁用对话工具/)
  assert.match(gate.read().history[0].target, /页面与设置/)
})

test('工作流可委托已存在的绑定项目，不能借此让 Harness 离开工作台', () => {
  const { gate } = setup()
  gate.configure('studio', { projects: ['a', 'b'], harness: true, policy: 'allow' })
  const scope = { ...studio, view: 'methods' }
  const check = patch => authorizeLocal({ ...track, projectId: 'b', ...patch }, scope, gate.read())
  assert.equal(check({}), 'allow')
  assert.equal(check({ actor: 'harness' }), 'deny')
  assert.equal(check({ domain: 'environment' }), 'deny')
  assert.equal(check({ projectId: 'unknown' }), 'deny')
})

test('原有本机授权可直接在设置中读取，修改备注与调用范围不抹掉项目绿灯', () => {
  const initial = preferences()
  initial.specialists.studio = { policy: 'ask', instruction: '先审片', projects: ['a'], greenProjects: ['a'], harness: false }
  initial.global.theme = 'allow'
  const { gate, reload } = setup(studio, { 'fengmotion:agent-access:v1': JSON.stringify(initial) })
  assert.deepEqual(gate.read().specialists.studio, initial.specialists.studio)
  gate.configure('studio', { instruction: '保留原声' })
  gate.configure('studio', { harness: true })
  const restored = reload().read()
  assert.deepEqual(restored.specialists.studio, { ...initial.specialists.studio, instruction: '保留原声', harness: true })
  assert.equal(restored.global.theme, 'ask')
  assert.equal(restored.history.length, 2)
  assert.equal(JSON.stringify(restored.history).includes('保留原声'), false)
})

test('审批所在的成员对话不授予项目权限，也不会改变子 Bot 的禁用策略', async () => {
  const { gate, storage } = setup({ ...studio, view: 'bots' })
  const local = { ...track, memberId: 'local-member-1' }
  let count = 0
  const work = gate.perform(local, () => count++)
  assert.equal(ticket(gate).memberId, local.memberId)
  decide(gate, 'reject')
  await assert.rejects(work)
  gate.configure('studio', { policy: 'deny' })
  await assert.rejects(gate.perform(local, () => count++))
  assert.equal(count, 0)
  assert.ok(!JSON.stringify(storage).includes(local.memberId))
})

const turn = { state: 'running', actor: 'global', projectId: 'a' }
const effect = (toolName, args, kind = 'client_effect') => ({ toolName, kind, detail: JSON.stringify(args) })

test('同一回合的主题和导航按执行逆序全部回退，其他回合保持独立', async () => {
  const { adapter, calls } = setup({ ...studio, followSystemTheme: true })
  let history = rememberUndo(new Map(), 'other', 'app_navigate', () => assert.fail())
  for (const request of [effect('app_set_theme', { theme: 'dark' }), effect('app_navigate', { view: 'assets' }),
    effect('app_set_theme', { theme: 'tactile' }), effect('app_navigate', { view: 'reference' })]) {
    const { undo } = await applyEffect(adapter, preferences(), turn, request)
    history = rememberUndo(history, 'one', request.toolName, undo)
  }
  assert.equal(undoTurn(history, 'one', undo => undo(adapter)), '')
  assert.deepEqual(calls.slice(4), [['navigate', 'assets', 'a', undefined], ['theme', 'dark', false],
    ['navigate', 'production', 'a', undefined], ['theme', 'light', true]])
  assert.equal(history.get('one').length, 4)
})

test('手动改回中间主题后，撤销不会越过冲突覆盖它，仍可恢复页面', async () => {
  const { adapter, attach, calls } = setup()
  let history = new Map()
  for (const request of [effect('app_set_theme', { theme: 'dark' }), effect('app_navigate', { view: 'assets' }),
    effect('app_set_theme', { theme: 'tactile' })]) {
    const { undo } = await applyEffect(adapter, preferences(), turn, request)
    history = rememberUndo(history, 'one', request.toolName, undo)
  }
  attach({ theme: 'dark' })
  assert.match(undoTurn(history, 'one', undo => undo(adapter)), /主题已再次变更/)
  assert.deepEqual(calls.slice(3), [['navigate', 'production', 'a', undefined]])
  assert.equal(adapter.scope.theme, 'dark')
})

test('撤销按最近发生效果的 25 个回合保留，同一回合追加不挤掉其他回合', () => {
  let history = new Map()
  for (let i = 0; i < 25; i++) history = rememberUndo(history, String(i), 'app_navigate', () => {})
  history = rememberUndo(history, '0', 'app_set_theme', () => {})
  assert.equal(history.size, 25)
  history = rememberUndo(history, '25', 'app_set_theme', () => {})
  assert.equal(history.size, 25)
  assert.equal(history.get('0').length, 2)
  assert.equal(history.has('1'), false)
})

test('只执行受支持的后端效果，拒绝工具、未知字段、审批票伪装和越界项目', async () => {
  const { adapter, calls } = setup()
  const prefs = preferences()
  for (const item of [effect('Shell', {}), effect('env_refresh', { envId: 'a' }),
    effect('app_navigate', { view: 'https://outside.invalid' }), effect('app_set_theme', { theme: 'dark', command: 'Shell' }),
    effect('app_set_theme', { theme: 'dark' }, 'L1'), effect('workbench_prefill_draft', { projectId: 'b', text: '越界' })]) {
    await assert.rejects(applyEffect(adapter, prefs, turn, item))
  }
  await assert.rejects(applyEffect(adapter, prefs, { ...turn, projectId: null }, effect('app_set_theme', { theme: 'dark' })))
  await assert.rejects(applyEffect(adapter, prefs, { ...turn, actor: 'environment' }, effect('app_set_theme', { theme: 'dark' })))
  assert.deepEqual(calls, [])
  await applyEffect(adapter, prefs, { ...turn, actor: 'environment' }, effect('workbench_prefill_draft', { projectId: 'a', text: '拍下新版设置' }))
  assert.deepEqual(calls, [['compose', 'a', '拍下新版设置', false]])
})

test('效果确认前复查禁用状态，可撤销主题而不覆盖后续改动', async () => {
  const { adapter, attach, calls } = setup({ ...studio, followSystemTheme: true })
  const prefs = preferences()
  prefs.global.theme = 'deny'
  assert.ok(disabledTools(prefs).includes('app_set_theme'))
  const request = effect('app_set_theme', { theme: 'dark' })
  await assert.rejects(applyEffect(adapter, prefs, turn, request))
  assert.equal(calls.length, 0)
  prefs.global.theme = 'ask'
  const result = await applyEffect(adapter, prefs, turn, request)
  assert.deepEqual(calls.at(-1), ['theme', 'dark', false])
  result.undo(adapter)
  assert.deepEqual(calls.at(-1), ['theme', 'light', true])
  const next = await applyEffect(adapter, prefs, turn, request)
  attach({ theme: 'tactile' })
  assert.throws(() => next.undo(adapter))
})

test('本机注册表只收手动快捷操作，不能通过菜单授予绿灯、注册来源、发起制作或改变指派', async () => {
  const { gate, calls } = setup()
  assert.equal(gate.dispatch, undefined)
  assert.throws(() => gate.setPolicy('theme', 'allow'))
  for (const cmd of [create, policy, { kind: 'start', projectId: 'a', text: '立即制作' }, { kind: 'assign', domain: 'studio', projectId: 'a', assigned: true },
    { kind: 'env_attach', sourceId: 'fake' }, { ...theme, actor: 'global' }, { kind: 'botSettings', domain: 'constructor' }])
    await assert.rejects(gate.shortcut(cmd))
  assert.deepEqual(calls, [])
  const { undo } = await gate.shortcut(theme)
  undo()
  await gate.shortcut({ kind: 'botSettings', domain: 'studio' })
  assert.equal(gate.read().active, undefined)
  assert.deepEqual(calls, [['theme', 'dark', false], ['theme', 'light', false], ['botSettings', { domain: 'studio' }]])
})

test('后端授权后的导航可回到原处，离开目标后拒绝撤销，打开项目须复核存在性', async () => {
  const { adapter, attach, calls } = setup()
  const navigate = effect('app_navigate', { view: 'assets' })
  const { undo } = await applyEffect(adapter, preferences(), turn, navigate)
  undo(adapter)
  assert.equal(adapter.scope.view, 'production')
  const second = await applyEffect(adapter, preferences(), turn, navigate)
  attach({ view: 'reference' })
  assert.throws(() => second.undo(adapter))
  await applyEffect(adapter, preferences(), turn, effect('app_settings', { updates: true }))
  assert.deepEqual(calls.at(-1), ['settings', true])
  attach({ projects: [projects[0]] })
  await assert.rejects(applyEffect(adapter, preferences(), turn, effect('project_open', { projectId: 'b' })))
  await applyEffect(adapter, preferences(), turn, effect('project_create', { name: '晨曦' }))
  assert.deepEqual(calls.at(-1), ['create', '晨曦'])
})

test('预填和发起分别受控，原导演会话或项目已变就不投递，草稿不会进入本地审计', async () => {
  for (const [name, key, send] of [['workbench_prefill_draft', 'draft', false], ['workbench_start_creation', 'start', true]]) {
    const { adapter, attach, calls, storage, gate } = setup({ ...studio, sessionId: 'one' })
    const request = { ...turn, directorSessionId: 'one' }
    const body = { projectId: 'a', text: '展示片 16/9' }
    const command = effect(name, body)
    gate.setPolicy(key, 'deny')
    assert.deepEqual(disabledTools(gate.read()), [name])
    await assert.rejects(applyEffect(adapter, gate.read(), request, command))
    gate.setPolicy(key, 'ask')
    await assert.rejects(applyEffect(adapter, gate.read(), request, effect(name, { ...body, projectId: 'b' })))
    await assert.rejects(applyEffect(adapter, gate.read(), { ...request, state: 'done' }, command))
    attach({ sessionId: 'two' })
    await assert.rejects(applyEffect(adapter, gate.read(), request, command))
    attach({ sessionId: 'one' })
    await applyEffect(adapter, gate.read(), request, command)
    assert.deepEqual(calls, [['compose', 'a', body.text, send]])
    assert.ok(!JSON.stringify(storage).includes(body.text))
  }
})

test('非会话专员审批拒绝旧票、重复消费、并行操作和未知投票', async () => {
  const { gate } = setup()
  let runs = 0
  const run = () => gate.perform(track, () => ++runs)
  const first = run()
  const id = ticket(gate).id
  await assert.rejects(run())
  gate.decide(id, 'unknown')
  assert.equal(ticket(gate).id, id)
  decide(gate, 'reject')
  gate.decide(id, 'once')
  await assert.rejects(first)
  const next = run()
  gate.decide(id, 'green')
  assert.notEqual(ticket(gate).id, id)
  decide(gate)
  assert.equal(await next, 1)
  assert.deepEqual(gate.read().specialists.studio.greenProjects, [])
})
