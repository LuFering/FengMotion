import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R4-A：线程条目编排 —— 创作回合运行中占位与最终回复同 key（原地过渡、不追加第二条）。 */

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/chat/model/threadItems.ts')
})
after(async () => { await server?.close() })

const u = (id, text = 'q') => ({ id, role: 'user', text })
const a = (id, taskId, text = 'ans') => ({ id, role: 'ai', text, taskId })
const running = { userMessageId: 'u1', requestId: 'r1', running: true, phase: 'analyzing', startedAt: 1, reply: null, outcome: null }
const done = { ...running, running: false, phase: null, reply: '做好了', outcome: { kind: 'rendered', version: 1, artifactPath: 'renders/a.mp4' } }
const synth = (turn, user) => ({ id: `turn-${user.id}`, role: 'ai', text: turn.reply ?? '', taskId: user.id, streaming: turn.running })
const keys = (items) => items.map((i) => `${i.kind}:${i.key}${i.synthetic ? '*' : ''}`)

test('普通对话：一问一答，AI 条目用回合 key', () => {
  const items = m.buildThreadItems([u('u1'), a('a1', 'u1')], () => null, synth)
  assert.deepEqual(keys(items), ['user:u1', 'ai:turn:u1'])
  assert.equal(items[1].turn, null)
})

test('创作运行中：没有 AI 消息时合成一条运行中条目', () => {
  const items = m.buildThreadItems([u('u1')], (id) => (id === 'u1' ? running : null), synth)
  assert.deepEqual(keys(items), ['user:u1', 'ai:turn:u1*'])
  assert.equal(items[1].m.streaming, true)
})

test('完成后真实回复接替：key 不变，且不出现第二条', () => {
  const before = m.buildThreadItems([u('u1')], () => running, synth)
  const afterDone = m.buildThreadItems([u('u1'), a('srv-1', 'u1', '做好了')], () => done, synth)
  assert.equal(before[1].key, afterDone[1].key)
  assert.equal(afterDone.filter((i) => i.kind === 'ai').length, 1)
  assert.equal(afterDone[1].synthetic, false)
  assert.equal(afterDone[1].turn.outcome.kind, 'rendered')
})

test('任务已完成但回复还没读回：用任务里的回复占位，不闪空', () => {
  const items = m.buildThreadItems([u('u1')], () => done, synth)
  assert.equal(items[1].synthetic, true)
  assert.equal(items[1].m.text, '做好了')
})

test('多轮：各轮各自归属；同轮第二条回复按自身 id', () => {
  const items = m.buildThreadItems([u('u1'), a('a1', 'u1'), a('a1b', 'u1'), u('u2'), a('a2', 'u2')], () => null, synth)
  assert.deepEqual(keys(items), ['user:u1', 'ai:turn:u1', 'ai:a1b', 'user:u2', 'ai:turn:u2'])
})

test('只提问的创作轮（无回复无结论）不合成空条目', () => {
  const idle = { ...running, running: false, phase: null }
  assert.deepEqual(keys(m.buildThreadItems([u('u1')], () => idle, synth)), ['user:u1'])
})

test('失败后重试同一条用户消息：旧失败回复保留为历史（turn=null），新运行条目追加在下方', () => {
  const retryRunning = { ...running, requestId: 'r2' }
  const items = m.buildThreadItems([u('u1'), a('fail-1', 'u1', '半截输出')], (id) => (id === 'u1' ? retryRunning : null), synth)
  assert.deepEqual(keys(items), ['user:u1', 'ai:turn:u1', 'ai:turn:u1:run:r2*'])
  assert.equal(items[1].turn, null)
  assert.equal(items[2].turn.requestId, 'r2')
  assert.equal(items[2].m.streaming, true)
})

test('重试成功后同轮存在旧失败与新成功两条回复：最新回合仅挂在最后一条回复上', () => {
  const retryDone = { ...done, requestId: 'r2' }
  const items = m.buildThreadItems([u('u1'), a('fail-1', 'u1', '半截输出'), a('ok-2', 'u1', '做好了')], (id) => (id === 'u1' ? retryDone : null), synth)
  assert.deepEqual(keys(items), ['user:u1', 'ai:turn:u1', 'ai:ok-2'])
  assert.equal(items[1].turn, null)
  assert.equal(items[2].turn.requestId, 'r2')
})
