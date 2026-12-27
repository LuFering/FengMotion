import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

/*
 * 对话里工具调用的分组（toolDisplay）。
 * 守的是两件事：执行顺序不被打乱（只合并相邻的同名调用），
 * 以及组与步骤的 id 稳定（新调用到达时已有的行不重建、不重新生长）。
 */

let server
let td, processSummary
before(async () => {
  server = await startViteForModules()
  ;({ processSummary } = await server.ssrLoadModule('/src/features/chat/model/processSummary.ts'))
  td = await server.ssrLoadModule('/src/features/chat/components/toolDisplay.tsx')
})
after(async () => { await server?.close() })

const call = (callId, name, extra = {}) => ({ callId, name, arguments: JSON.stringify({ command: `echo ${callId}` }), done: true, ...extra })

test('只合并相邻的同名调用，不把后面的命令挪到前面', () => {
  const tasks = td.toolCallsToTasks([call('a', 'bash'), call('b', 'bash'), call('c', 'read'), call('d', 'bash')], false)
  assert.deepEqual(tasks.map((t) => t.title), ['bash · 2 次', 'read · 1 次', 'bash · 1 次'])
  assert.deepEqual(tasks.map((t) => t.steps.length), [2, 1, 1])
})

test('组 id 取首个调用，新调用到达时组 id 与已有步骤 id 都不变', () => {
  const before = td.toolCallsToTasks([call('a', 'bash')], true)
  const afterArrive = td.toolCallsToTasks([call('a', 'bash'), call('b', 'bash', { done: false })], true)
  assert.equal(afterArrive[0].id, before[0].id)
  assert.equal(afterArrive[0].steps[0].id, before[0].steps[0].id)
  assert.equal(afterArrive[0].steps[1].id, 'b')
})

test('运行中：没收到结果的那一步扫光，组标题带上它的命令说明', () => {
  const [task] = td.toolCallsToTasks([call('a', 'bash'), call('b', 'bash', { done: false })], true)
  assert.deepEqual(task.steps.map((s) => s.running), [false, true])
  assert.match(task.runningTitle, /^正在执行 bash · /)
  const [settled] = td.toolCallsToTasks([call('a', 'bash'), call('b', 'bash')], false)
  assert.equal(settled.runningTitle, undefined)
})

test('推进单元数与分组口径一致：每组 1 个标题单元加每步 1 个', () => {
  const calls = [call('a', 'bash'), call('b', 'read'), call('c', 'bash')]
  assert.equal(td.toolCallsRevealed(calls), 3 + 3)
})

test('失败的调用用失败标记代替文件标签', () => {
  const [task] = td.toolCallsToTasks([call('a', 'bash', { isError: true })], false)
  assert.deepEqual(task.steps[0].chips, [{ label: '失败', tone: 'error' }])
  assert.match(task.title, /1 失败/)
})

test('工作台只为成功派遣显示小字，步骤使用真实状态且不展示内部参数', () => {
  const list = call('a', 'fm_bot_list', { arguments: '{}' })
  const dispatch = call('b', 'fm_bot_dispatch', { arguments: '{"taskId":"private-id","state":"queued"}' })
  const result = call('c', 'fm_bot_result', { arguments: '{"taskId":"private-id","state":"delivered"}' })
  for (const executedTools of [[list], [{ ...dispatch, done: false }], [{ ...dispatch, isError: true }]]) {
    assert.equal(processSummary({ executedTools }).botTask, undefined)
  }
  const executedTools = [list, dispatch, result]
  assert.equal(processSummary({ executedTools }).botTask, '小字 · 字幕检查')
  const tasks = td.toolCallsToTasks(executedTools, false)
  assert.match(tasks[1].title, /委托小字检查字幕/)
  assert.equal(tasks[1].steps[0].label, '排队中')
  assert.equal(tasks[2].steps[0].label, '已交付')
  assert.doesNotMatch(JSON.stringify(tasks), /private-id|fm_bot_/)
  assert.equal(td.describeCall({ ...result, arguments: '{"state":"cancelled"}' }, false).object, '已停止')
  assert.equal(td.describeCall({ ...result, arguments: 'private-id' }, false).object, '')
})

test('三类派遣用同一任务的实际状态，交付、应用与失败可区分', () => {
  const step = (name, capability, state, taskId = 'internal') => call(state, 'fm_bot_' + name,
    { arguments: JSON.stringify({ capability, taskId, state }), isError: state === 'failed' })
  for (const [capability, label] of [['subtitle.reflow.v1', '小字 · 字幕语义断行'],
    ['asset.repair.v1', '小帧 · 素材缺件修复'], ['render.repair.v1', '白白 · 试渲与入口修复']]) {
    const calls = [step('dispatch', capability, 'queued'), step('result', capability, 'delivered')]
    const summary = executedTools => processSummary({ executedTools }).botTask
    assert.equal(summary(calls), label + ' · 已交付')
    assert.equal(summary([calls[0], ...calls]), label + ' · 已交付')
    assert.equal(summary([...calls, step('dispatch', capability, 'running', 'other')]), label + ' · 已交付 等 2 项')
    assert.equal(summary([...calls, step('apply', capability, 'applied', 'other')]), label + ' · 已交付')
    assert.equal(summary([...calls, step('status', capability, 'failed')]), label + ' · 执行失败')
    calls.push(step('apply', capability, 'applied'))
    assert.equal(summary(calls), label + ' · 已应用到工作稿')
    assert.doesNotMatch(JSON.stringify(td.toolCallsToTasks(calls, false)), /internal|fm_bot_|taskId/)
  }
})

test('交替搜索和本地调用保持到达顺序，同名命令不跨搜索合并', () => {
  const calls = ['bash', 'read', 'web_search', 'websearch', 'bash'].map((name, i) => call(String(i), name))
  const traces = td.groupToolTraces(calls)
  assert.deepEqual(traces.map(t => [t.search, t.calls.map(c => c.callId)]),
    [[false, ['0', '1']], [true, ['2', '3']], [false, ['4']]])
})

test('单路径只显示文件标签，失败时保留文件路径；折叠摘要只显示当前动作', () => {
  const path = 'src/scenes/IntroTitle.tsx'
  const change = call('modify', 'fileChange', { arguments: JSON.stringify({ path }), done: false })
  assert.equal(td.activeToolAction([change]), '修改文件')
  assert.equal(td.activeToolAction([{ ...change, done: true }]), undefined)
  assert.equal(td.activeToolAction([call('unknown', 'unknown', { done: false })]), undefined)
  const [task] = td.toolCallsToTasks([change], true)
  assert.equal(task.action, '修改文件')
  assert.equal(task.steps[0].label, '')
  assert.equal(task.steps[0].chips[0].title, path)
  const [failed] = td.toolCallsToTasks([{ ...change, done: true, isError: true }], false)
  assert.equal(failed.steps[0].label, path)
  assert.equal(failed.steps[0].chips[0].label, '失败')
})
