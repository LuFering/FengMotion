import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, mapping, display
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  mapping = await server.ssrLoadModule('/src/features/chat/model/sessionMapping.ts')
  display = await server.ssrLoadModule('/src/features/chat/components/toolDisplay.tsx')
})
after(async () => { await server?.close() })

const base = { id: 'm1', sessionId: 's1', role: 'assistant', text: '我先查一下上次渲染的状态。', createdAt: '2026-11-25T03:00:00Z' }

/* 停止的回复读回来仍标「已停止」，正文原样保留 */
test('stopped reply keeps its text and flag after reload', () => {
  const view = mapping.toViewMessage({ ...base, status: 'stopped' }, 's1')
  assert.equal(view.stopped, true)
  assert.equal(view.text, base.text)
  assert.equal(view.failed, undefined)
})

/* 诊断随历史读回挂到这条回复上；未知种类丢掉，没有诊断时不出现字段 */
test('diagnostics survive reload and unknown kinds are dropped', () => {
  const view = mapping.toViewMessage({ ...base, diagnostics: [
    { kind: 'compaction', detail: '压缩了 12 条' },
    { kind: 'max-tokens' },
    { kind: 'something-new' },
  ] }, 's1')
  assert.deepEqual(view.diagnostics, [{ kind: 'compaction', detail: '压缩了 12 条' }, { kind: 'max-tokens' }])
  assert.equal(mapping.toViewMessage(base, 's1').diagnostics, undefined)
  assert.equal(mapping.toViewMessage({ ...base, diagnostics: [{ kind: 'something-new' }] }, 's1').diagnostics, undefined)
})

/* 正常完成的回复没有停止标记 */
test('normal reply has no stopped flag', () => {
  assert.equal(mapping.toViewMessage(base, 's1').stopped, undefined)
})

/* 停止后，没收到结果的工具调用标「已停止」，已完成的不受影响，也不再显示为进行中 */
test('unfinished tool calls are labelled stopped', () => {
  const calls = [
    { callId: 'a', name: 'bash', arguments: '{"command":"ls"}', done: true },
    { callId: 'b', name: 'bash', arguments: '{"command":"node render.mjs"}' },
  ]
  const [task] = display.toolCallsToTasks(calls, false, true)
  assert.equal(task.runningTitle, undefined)
  assert.deepEqual(task.steps[1].chips, [{ label: '已停止' }])
  assert.notDeepEqual(task.steps[0].chips, [{ label: '已停止' }])
  assert.equal(task.steps[1].running, false)
})

/* 审计 5：失败或断线结束后，没收到结果的工具调用标「未完成」，不再像还在跑；流式中不提前标 */
test('unfinished tool calls are labelled incomplete after a failed turn', () => {
  const calls = [
    { callId: 'a', name: 'bash', arguments: '{"command":"ls"}', done: true },
    { callId: 'b', name: 'bash', arguments: '{"command":"node render.mjs"}' },
  ]
  const [task] = display.toolCallsToTasks(calls, false, false, true)
  assert.equal(task.runningTitle, undefined)
  assert.deepEqual(task.steps[1].chips, [{ label: '未完成', tone: 'error' }])
  assert.equal(task.steps[1].running, false)
  assert.notDeepEqual(task.steps[0].chips, [{ label: '未完成', tone: 'error' }])
  const [live] = display.toolCallsToTasks(calls, true, false, true)
  assert.notDeepEqual(live.steps[1].chips, [{ label: '未完成', tone: 'error' }])
})

test('ACP 参数回读、权限与续接提示保留在对应的历史回复', () => {
  const diagnostics = [
    { kind: 'selection', detail: 'OpenCode · provider/glm-5.4 · high' },
    { kind: 'permission', detail: '已拒绝权限请求' },
    { kind: 'session_reset', detail: '已重建会话' },
  ]
  assert.deepEqual(mapping.toViewMessage({ ...base, diagnostics }, 's1').diagnostics, diagnostics)
})
