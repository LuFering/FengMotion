import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

const vite = await startViteForModules()
after(() => vite.close())
const load = name => vite.ssrLoadModule('/src/features/bots/agents/' + name + '.ts')
const { actions, risks, validate } = await load('actions')
const { preferences, deferred } = await load('catalog')
const { parseCommand } = await load('commands')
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
  return { gate, calls, attach, storage, reload: () => setup(adapter.scope, storage, overrides, calls).gate }
}

function ticket(gate) {
  const active = gate.read().active
  assert.equal(active?.phase, 'approval')
  return active
}
function decide(gate, choice = 'once') {
  gate.decide(ticket(gate).id, choice)
}

test('应用操作以唯一 ID 注册，重型后端动作和宿主机原语没有执行入口', () => {
  const ids = Object.values(actions).map(action => action.actionId)
  assert.equal(new Set(ids).size, ids.length)
  for (const action of Object.values(actions)) {
    assert.match(action.actionId, /^(?:(app|project|workbench|subbot)\.[a-z]+\.[a-z]+|environment\.(attach|refresh|capture))$/)
    assert.equal(action.domain, action.actionId.split('.')[0])
    assert.ok(Object.hasOwn(risks, action.riskTier))
    assert.equal(typeof action.scopeCheck, 'function')
  }
  const { gate, calls } = setup()
  for (const item of deferred) {
    assert.equal(item.available, false)
    assert.equal(typeof item.execute, 'undefined')
  }
  for (const kind of ['shell', 'system.proxy', 'app.update.install', 'filesystem.read', 'constructor', ...deferred.map(item => item.kind)]) {
    assert.throws(() => gate.dispatch({ kind }))
  }
  assert.equal(gate.read().active, undefined)
  assert.deepEqual(calls, [])
})

test('默认只放行浏览和只读检查，写操作需审批，Harness 尚无调度权限', () => {
  const prefs = preferences()
  assert.deepEqual(prefs.global, { browse: 'allow', theme: 'ask', create: 'ask', draft: 'ask', start: 'ask', assign: 'ask' })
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
    { kind: 'navigate', view: 'community' }, { kind: 'open', projectId: 'absent' }, { kind: 'assign', domain: 'studio', projectId: 'a', assigned: 'false' },
    { kind: 'start', projectId: 'a', text: ' ' }, { kind: 'draft', text: '预填' }, { ...create, name: '文'.repeat(81) },
    ...['.', '..', ' .. ', 'a/b', 'a\\b', 'a\nb', 'file:///outside'].flatMap(name => [{ ...create, name }, { kind: 'open', projectId: name }]),
  ]
  for (const command of invalid) assert.throws(() => gate.dispatch(command), JSON.stringify(command))
  assert.equal(validate({ kind: 'draft', projectId: 'a', text: '保留 16/9 和 4/3 两种比例' }), actions.draft)
  assert.equal(gate.read().active, undefined)
  assert.deepEqual(calls, [])
})

test('指令只匹配应用内动作，重名项目、未知目标及缺少上下文均不执行', () => {
  const rows = [
    ['请帮我切换到深色模式。', theme], ['主题改为触感', { kind: 'theme', theme: 'tactile' }],
    ['切换主题为深色', theme], ['将主题切换为 dark', theme], ['请把主题设置为深色主题', theme],
    ['切换到 light', { kind: 'theme', theme: 'light' }], ['打开偏好设置', { kind: 'settings', updates: false }],
    ['检查更新', update], ['打开素材库', { kind: 'navigate', view: 'assets' }], ['前往工作台', { kind: 'navigate', view: 'production' }],
    ['进入 Bot 空间', { kind: 'navigate', view: 'bots' }], ['创建一个视频项目「晨曦」', create],
    ['切换到项目 山海', { kind: 'open', projectId: 'b' }], ['打开项目 b', { kind: 'open', projectId: 'b' }],
    ['预填创作：保留海浪声', { kind: 'draft', projectId: 'a', text: '保留海浪声' }],
    ['预填：保留“潮声”。', { kind: 'draft', projectId: 'a', text: '保留“潮声”。' }],
    ['请帮我发起创作：对白：\n起风了！', { kind: 'start', projectId: 'a', text: '对白：\n起风了！' }],
    ['发起创作 片头\n保留潮声', { kind: 'start', projectId: 'a', text: '片头\n保留潮声' }],
    ['打开素材整理专员', { kind: 'visit', domain: 'assets' }], ['轨道编排开绿灯', policy],
    ['指派轨道编排到项目 山海', { kind: 'assign', domain: 'studio', assigned: true, projectId: 'b' }],
    ['移除环境勘景', { kind: 'assign', domain: 'environment', assigned: false, projectId: 'a' }],
  ]
  for (const [text, command] of rows) assert.deepEqual(parseCommand(text, studio), command, text)
  assert.equal(typeof parseCommand('预填：', studio), 'string')
  const ambiguous = { ...studio, projects: [...projects, { id: 'c', name: '山海' }], projectId: undefined }
  for (const text of ['打开项目 山海', '打开项目 未知', '新建项目', '发起创作 短片', '指派轨道编排',
    '打开 file:///outside', '打开 https://example.invalid', '打开系统设置', '运行 Shell', '修改系统代理', '安装更新']) {
    assert.equal(typeof parseCommand(text, ambiguous), 'string', text)
  }
})

for (const [command, key, tier] of [
  [update, 'browse', 'L0_READ'], [theme, 'theme', 'L1_UI_REVERSIBLE'],
  [create, 'create', 'L2_WORKSPACE_WRITE'], [policy, 'assign', 'L3_PRIVILEGED_OR_DESTRUCTIVE'],
]) {
  test(tier + ' 遵守禁用、审批和绿灯策略，授权变更始终逐次确认', async () => {
    assert.equal(validate(command).riskTier, tier)
    for (const mode of ['deny', 'ask', 'allow']) {
      const { gate, calls } = setup()
      gate.setPolicy(key, mode)
      const result = gate.dispatch(command)
      const privileged = command.kind === 'policy'
      if (mode === 'deny') {
        assert.equal(gate.read().active, undefined)
        await assert.rejects(result)
        assert.equal(gate.read().history[0].outcome, 'rejected')
        assert.equal(gate.read().specialists.studio.policy, 'ask')
        assert.deepEqual(calls, [])
        continue
      }
      if (mode === 'ask' || privileged) {
        assert.equal(ticket(gate).risk, risks[tier])
        assert.deepEqual(calls, [])
        if (privileged) {
          assert.ok(!ticket(gate).green)
          decide(gate, 'green')
          await Promise.resolve()
          assert.equal(gate.read().specialists.studio.policy, 'ask')
        }
        decide(gate)
      } else assert.equal(gate.read().active?.phase, 'running')
      await result
      assert.equal(gate.read().history[0].outcome, 'success')
      if (privileged) assert.equal(gate.read().specialists.studio.policy, 'allow')
      else assert.equal(calls.length, 1)
    }
  })
}

test('审批按请求 ID 只消费一次，拒绝、旧卡、未知决定都不能放行', async () => {
  const { gate, calls } = setup()
  const first = gate.dispatch(create)
  const id = ticket(gate).id
  gate.decide(id, 'reject')
  gate.decide(id, 'green')
  await assert.rejects(first)
  assert.equal(gate.read().global.create, 'ask')
  const second = gate.dispatch(create)
  const nextId = ticket(gate).id
  assert.notEqual(nextId, id)
  gate.decide(id, 'once')
  gate.decide(nextId, 'invalid')
  await Promise.resolve()
  assert.deepEqual(calls, [])
  assert.equal(ticket(gate).id, nextId)
  gate.decide(nextId, 'once')
  gate.decide(nextId, 'green')
  await second
  assert.deepEqual(calls, [['create', '晨曦']])
  assert.equal(gate.read().global.create, 'ask')
  assert.deepEqual(gate.read().history.map(item => item.outcome), ['success', 'rejected'])
})

test('主题撤销恢复跟随系统，避免覆盖后续改动，绿灯只复用于同类', async () => {
  const { gate, calls, attach, reload } = setup({ ...studio, followSystemTheme: true })
  const switched = gate.dispatch(theme)
  const id = ticket(gate).id
  assert.equal(ticket(gate).reversible, true)
  decide(gate, 'green')
  await switched
  assert.deepEqual(calls, [['theme', 'dark', false]])
  assert.ok(gate.canUndo(id))
  attach({ theme: 'tactile' })
  assert.throws(() => gate.undo(id))
  attach({ theme: 'dark' })
  gate.undo(id)
  assert.deepEqual(calls.at(-1), ['theme', 'light', true])
  assert.equal(gate.read().history[0].outcome, 'undone')
  assert.throws(() => gate.undo(id))
  const next = reload()
  assert.equal(next.read().global.theme, 'allow')
  assert.equal(next.read().global.create, 'ask')
  await next.dispatch({ kind: 'theme', theme: 'tactile' })
  assert.deepEqual(calls.at(-1), ['theme', 'tactile', false])
  next.undo(next.read().history[0].id)
  assert.deepEqual(calls.at(-1), ['theme', 'light', true])
})

test('跨界面导航、切换项目和专员定位可回原处，离开目标后旧撤销无效', async () => {
  const { gate, calls, attach } = setup()
  for (const [command, target] of [
    [{ kind: 'navigate', view: 'reference' }, ['reference', undefined, undefined]],
    [{ kind: 'visit', domain: 'workflow' }, ['methods', undefined, 'workflow']],
    [{ kind: 'open', projectId: 'b' }, ['production', 'b', undefined]],
  ]) {
    await gate.dispatch(command)
    assert.deepEqual(calls.at(-1), ['navigate', ...target])
    gate.undo(gate.read().history[0].id)
    assert.deepEqual(calls.at(-1), ['navigate', 'production', 'a', undefined])
  }
  await gate.dispatch({ kind: 'open', projectId: 'b' })
  attach({ projectId: 'a' })
  assert.throws(() => gate.undo(gate.read().history[0].id))
  await gate.dispatch(update)
  assert.deepEqual(calls.at(-1), ['settings', true])
})

test('预填与发起制作独立授权。审批后仍使用原请求，历史不持久化草稿、异常详情或回调', async () => {
  const { gate, calls, reload, storage } = setup()
  const text = '不应写入流水的创作要求'
  const cmd = { kind: 'draft', text, projectId: 'a' }
  const draft = gate.dispatch(cmd)
  cmd.projectId = 'b'
  cmd.text = '后续更改'
  decide(gate, 'green')
  await draft
  const start = gate.dispatch({ kind: 'start', projectId: 'a', text })
  const id = ticket(gate).id
  assert.equal(reload().read().active, undefined)
  decide(gate)
  await start
  assert.deepEqual(calls, [['compose', 'a', text, false], ['compose', 'a', text, true]])
  const failed = gate.perform(track, () => { throw new Error('仅当前窗口展示的异常') })
  decide(gate)
  await assert.rejects(failed, /当前窗口/)
  assert.equal(gate.read().history[0].outcome, 'failed')
  assert.equal(gate.read().active, undefined)
  assert.doesNotMatch(JSON.stringify(storage), /不应写入|仅当前窗口/)
  assert.equal(reload().canUndo(id), false)
})

test('等待与执行互斥，旧卡和延迟到达的进度不能接管新请求', async () => {
  let finish, previousStep
  const { gate } = setup(studio, {}, { create(name, step) {
    step('正在创建会话')
    previousStep = step
    return new Promise(resolve => { finish = () => resolve(name) })
  } })
  const creating = gate.dispatch(create)
  const id = ticket(gate).id
  await assert.rejects(gate.dispatch(update))
  decide(gate)
  await Promise.resolve()
  assert.equal(gate.read().active.phase, 'running')
  assert.equal(gate.read().active.step, '正在创建会话')
  gate.decide(id, 'reject')
  await assert.rejects(gate.dispatch(theme))
  assert.throws(() => gate.undo(id))
  finish()
  assert.equal(await creating, '晨曦')
  assert.equal(gate.read().history.length, 1)
  assert.equal(gate.read().active, undefined)
  previousStep('晚到的进度')
  assert.equal(gate.read().active, undefined)
  const next = gate.dispatch(theme)
  const nextId = ticket(gate).id
  previousStep('旧任务的最后一步')
  assert.equal(ticket(gate).id, nextId)
  decide(gate, 'reject')
  await assert.rejects(next)
})

test('撤销单次指派保留其他项目，不改变专员策略或自动开启 Harness', async () => {
  const { gate, reload } = setup()
  const assign = { kind: 'assign', domain: 'studio', projectId: 'a', assigned: true }
  const first = gate.dispatch(assign)
  const id = ticket(gate).id
  assert.equal(ticket(gate).reversible, true)
  decide(gate)
  await first
  assert.throws(() => gate.dispatch(assign))
  const second = gate.dispatch({ ...assign, projectId: 'b' })
  decide(gate)
  await second
  gate.undo(id)
  const s = reload().read().specialists.studio
  assert.deepEqual(s.projects, ['b'])
  assert.equal(s.policy, 'ask')
  assert.equal(s.harness, false)
  assert.throws(() => gate.dispatch({ ...assign, projectId: 'gone' }))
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
  const { gate, calls, attach } = setup()
  const pending = gate.dispatch(theme)
  attach({ theme: 'tactile' })
  decide(gate, 'green')
  await assert.rejects(pending)
  assert.equal(gate.read().history[0].outcome, 'rejected')
  assert.equal(gate.read().global.theme, 'ask')
  assert.deepEqual(calls, [])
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
  gate.setPolicy('theme', 'allow')
  storage[Object.keys(storage)[0]] = '{'
  const clean = reload()
  assert.ok(clean.read().issue)
  assert.equal(clean.read().global.theme, 'ask')
  const pending = clean.dispatch(create)
  decide(clean, 'reject')
  await assert.rejects(pending)
})

test('同一项目更换导演会话，即使在点击批准后的同一轮事件内往返也不能消费旧授权', async () => {
  for (const timing of ['before', 'after']) {
    const { gate, attach, calls } = setup({ ...studio, sessionId: 'original' })
    const request = gate.dispatch({ kind: 'draft', projectId: 'a', text: '导演草稿' })
    const { id } = ticket(gate)
    if (timing === 'after') gate.decide(id, 'green')
    attach({ sessionId: 'other' })
    attach({ sessionId: 'original' })
    if (timing === 'before') gate.decide(id, 'green')
    await assert.rejects(request)
    assert.equal(gate.read().global.draft, 'ask')
    assert.equal(gate.read().history[0].outcome, 'rejected')
    assert.deepEqual(calls, [])
  }
})

test('全局动作在授予绿灯前重新核验目标，Harness 不接受跨项目预填与制作', async () => {
  for (const kind of ['draft', 'start']) {
    const { gate, calls, attach } = setup()
    const cmd = { kind, projectId: 'a', text: '工作要求' }
    await assert.rejects(gate.dispatch({ ...cmd, projectId: 'b' }))
    const request = gate.dispatch(cmd)
    attach({ projects: [projects[1]] })
    decide(gate, 'green')
    await assert.rejects(request)
    assert.equal(gate.read().global[kind], 'ask')
    assert.deepEqual(calls, [])
  }
  const { gate, calls, attach } = setup()
  gate.setPolicy('browse', 'ask')
  const open = gate.dispatch({ kind: 'open', projectId: 'b' })
  attach({ projects: [projects[0]] })
  decide(gate, 'green')
  await assert.rejects(open)
  assert.equal(gate.read().global.browse, 'ask')
  assert.deepEqual(calls, [])
})

test('指派扩大 Harness 或绿灯权限时升为逐次审批，指派分类绿灯无法提权', async () => {
  const assign = { kind: 'assign', domain: 'studio', projectId: 'a', assigned: true }
  for (const setting of [{ harness: true }, { policy: 'allow' }, { harness: true, policy: 'allow' }]) {
    const { gate, reload } = setup()
    gate.setPolicy('assign', 'allow')
    gate.configure('studio', setting)
    const first = gate.dispatch(assign)
    assert.equal(ticket(gate).risk, risks.L3_PRIVILEGED_OR_DESTRUCTIVE)
    assert.ok(!ticket(gate).green)
    assert.match(ticket(gate).detail, setting.harness ? /Harness/ : /绿灯/)
    decide(gate, 'green')
    await Promise.resolve()
    assert.deepEqual(gate.read().specialists.studio.projects, [])
    decide(gate, 'reject')
    await assert.rejects(first)
    assert.equal(authorizeLocal(harness, studio, gate.read()), 'deny')
    const second = gate.dispatch(assign)
    decide(gate)
    await second
    assert.deepEqual(reload().read().specialists.studio.projects, ['a'])
    assert.equal(authorizeLocal(harness, studio, gate.read()), setting.harness ? setting.policy ?? 'ask' : 'deny')
    await gate.dispatch({ ...assign, assigned: false })
    assert.equal(gate.canUndo(gate.read().history[0].id), false)
    gate.setPolicy('assign', 'deny')
    await assert.rejects(gate.dispatch(assign))
    assert.deepEqual(reload().read().specialists.studio.projects, [])
  }
})

test('本地委托不能顺带开放 Harness，旧撤销也不能恢复扩大后的权限', async () => {
  const { gate } = setup()
  gate.setPolicy('assign', 'allow')
  gate.configure('studio', { projects: ['a'] })
  await gate.dispatch({ kind: 'assign', domain: 'studio', projectId: 'a', assigned: false })
  const removal = gate.read().history[0].id
  assert.ok(gate.canUndo(removal))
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
  gate.setPolicy('browse', 'ask')
  assert.match(gate.read().history[0].title, /收回绿灯.*审批/)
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

test('专员状态只读查询服从浏览策略，不授予项目权限', async () => {
  const { gate, calls } = setup()
  const command = parseCommand('查看轨道编排状态', studio)
  assert.deepEqual(command, { kind: 'inspect', domain: 'studio' })
  assert.match(await gate.dispatch(command), /未指派到本项目.*导演不可调用/)
  assert.equal(gate.read().history[0].basis, '只读')
  gate.setPolicy('browse', 'deny')
  await assert.rejects(gate.dispatch(command))
  assert.deepEqual(calls, [])
})

test('Bot 设置入口只读且遵循导航策略，指向专员不会改变项目、授权或指派', async () => {
  const { gate, calls } = setup()
  const general = parseCommand('打开 Bot 与权限', studio)
  assert.deepEqual(general, { kind: 'botSettings', domain: 'global' })
  assert.equal(validate(general).riskTier, 'L0_READ')
  await gate.dispatch(general)
  assert.deepEqual(calls.pop(), ['botSettings', { domain: 'global' }])
  const direct = parseCommand('打开环境勘景设置', studio)
  assert.deepEqual(direct, { kind: 'botSettings', domain: 'environment' })
  gate.setPolicy('browse', 'ask')
  const pending = gate.dispatch(direct)
  assert.equal(calls.length, 0)
  decide(gate)
  await pending
  assert.deepEqual(calls.pop(), ['botSettings', { domain: 'environment' }])
  assert.deepEqual(gate.read().specialists, preferences().specialists)
  gate.setPolicy('browse', 'deny')
  await assert.rejects(gate.dispatch(direct), /权限/)
  assert.throws(() => gate.dispatch({ ...direct, domain: 'constructor' }))
  assert.throws(() => gate.dispatch({ ...direct, policy: 'allow' }))
  assert.equal(calls.length, 0)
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
  assert.equal(restored.global.theme, 'allow')
  assert.equal(restored.history.length, 2)
  assert.equal(JSON.stringify(restored.history).includes('保留原声'), false)
})

test('Bot 页原话和审批、撤销共用同一条记录，重开窗口仅恢复审计摘要', async () => {
  const { gate, reload, storage } = setup({ ...studio, view: 'bots' })
  const text = '帮我把主题切换到深色'
  const work = gate.dispatch(theme, text)
  const { id, chat } = ticket(gate)
  assert.deepEqual(chat, { projectId: 'a', text })
  decide(gate)
  await work
  assert.equal(gate.read().history[0].id, id)
  assert.deepEqual(gate.read().history[0].chat, chat)
  gate.undo(id)
  assert.equal(gate.read().history[0].outcome, 'undone')
  assert.deepEqual(gate.read().history[0].chat, chat)
  assert.ok(!JSON.stringify(storage).includes(text))
  const item = reload().read().history[0]
  assert.equal(item.chat, undefined)
  assert.equal(item.outcome, 'undone')
})

test('切换项目后原审批失效，拒绝回执仍属于原对话，灵动岛与其他页面不混入对话', async () => {
  const { gate, calls, attach } = setup({ ...studio, view: 'bots' })
  const work = gate.dispatch({ kind: 'draft', text: '只给原项目', projectId: 'a' }, '未提交的要求')
  attach({ projectId: 'b' })
  await assert.rejects(work)
  assert.equal(calls.length, 0)
  const rejected = gate.read().history[0]
  assert.equal(rejected.outcome, 'rejected')
  assert.equal(rejected.chat.projectId, 'a')
  await gate.dispatch(update)
  assert.equal(gate.read().history[0].chat, undefined)
  attach({ view: 'production' })
  await gate.dispatch(update, '来自其他页面')
  assert.equal(gate.read().history[0].chat, undefined)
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

test('环境指令只接受当前项目、明确的动作和来源名称，歧义与路径不能派单', async () => {
  const attach = parseCommand('把 FengMotion 环境挂到这个项目里', studio)
  assert.deepEqual(attach, { kind: 'environment.attach', projectId: 'a', query: 'FengMotion' })
  assert.deepEqual(parseCommand('帮我刷新一下 FengMotion 环境，看看这次改了什么', studio), { ...attach, kind: 'environment.refresh' })
  assert.equal(parseCommand('让析境补拍新界面', studio).kind, 'environment.capture')
  assert.equal(typeof parseCommand('把 /private/sample 环境挂到这个项目里', studio), 'string')
  assert.throws(() => validate({ ...attach, sourcePath: 'folder' }))
  assert.throws(() => validate({ ...attach, query: '../other' }))
  const { matchEnvironment } = await vite.ssrLoadModule('/src/features/bots/services/environmentActions.ts')
  const items = [{ name: 'Demo A', id: 'a' }, { name: 'Demo B', id: 'b' }]
  assert.throws(() => matchEnvironment(items, 'Demo'))
  assert.throws(() => matchEnvironment(items, 'Missing'))
  assert.equal(matchEnvironment(items, 'demo a').id, 'a')
})

test('析境审批按项目与操作隔离，拒绝、策略变化和跨项目请求不会执行', async () => {
  const calls = []
  const environment = {
    resolve: async () => ({ id: 'env', name: 'Demo', displaySource: 'Demo' }),
    execute: async cmd => {
      calls.push(cmd)
      return { authority: 'fact', state: 'reviewed', summary: '已同步', taskId: 'real' }
    },
  }
  const { gate, attach, reload } = setup(studio, {}, { environment })
  const cmd = { kind: 'environment.refresh', projectId: 'a', query: 'Demo' }
  const send = async (gate, command, decision) => {
    const pending = gate.dispatch(command)
    await Promise.resolve()
    decide(gate, decision)
    return pending
  }
  await assert.rejects(gate.dispatch({ ...cmd, projectId: 'b' }))
  await assert.rejects(send(gate, cmd, 'reject'))
  assert.equal(calls.length, 0)
  await send(gate, cmd, 'once')
  await send(gate, cmd, 'green')
  await reload().dispatch(cmd)
  assert.equal(calls.length, 3)
  await assert.rejects(send(gate, { ...cmd, kind: 'environment.capture' }, 'reject'))
  gate.revokeEnvironment('a')
  const pending = gate.dispatch(cmd)
  await Promise.resolve()
  ticket(gate)
  attach({ projectId: 'b' })
  await assert.rejects(pending)
  gate.configure('environment', { policy: 'deny' })
  await assert.rejects(gate.dispatch({ ...cmd, projectId: 'b' }))
  assert.equal(calls.length, 3)
})
