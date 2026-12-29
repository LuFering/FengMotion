import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

const vite = await startViteForModules()
after(() => vite.close())
const { dialogueEntries, prepareMessage, storyboardTiming } = await vite.ssrLoadModule('/src/features/bots/model/dialogue.ts')
const { botThreadMessage, storedBotReply } = await vite.ssrLoadModule('/src/features/bots/model/conversation.ts')
const { creationThreadMessage } = await vite.ssrLoadModule('/src/features/chat/model/threadItems.ts')
const { splitAssistantTurn } = await vite.ssrLoadModule('/src/features/chat/model/assistantTurn.ts')
const run = {
  id: 'item', projectId: 'sea', botId: 'local', startedAt: '2026-12-30T10:00:00Z', state: 'completed', reply: '先听见海浪。',
}
const task = {
  taskId: 'item', projectId: 'sea', botId: 'script', sessionId: 'from-studio',
  startedAt: Date.parse('2026-12-30T09:55:00Z'), updatedAt: '2026-12-30T10:05:00Z',
}
const thread = (runs, tasks = []) => dialogueEntries('sea', 'local', 'script', runs, tasks)

test('同一搭档的委托和工程任务按开始时间交错，更新时间与相同编号都不会改变定位', () => {
  const entries = thread([run], [task, { ...task, taskId: 'last', startedAt: undefined }])
  assert.deepEqual(entries.map(e => e.key), ['task:item', 'run:item', 'task:last'])
  assert.equal(entries[0].task.sessionId, 'from-studio')
  assert.equal(entries[1].run, run)
})

test('项目、成员副本及工程名册分开匹配，不把其他对话的内容或申请带进来', () => {
  const entries = thread([{ ...run, projectId: 'wood' }, { ...run, botId: 'script' }],
    [{ ...task, projectId: 'wood' }, { ...task, botId: 'member-local' }])
  assert.deepEqual(entries, [])
  assert.ok(prepareMessage('修改', entries, run.id).error)
})

test('引用只认选中那一轮的完整成稿，切换到新回答、同号工程任务或失败信息均不能静默替换', () => {
  const next = { ...run, id: 'other', reply: '先看见海鸟。' }
  const message = prepareMessage('慢一点', thread([run, next], [task]), run.id)
  assert.equal(message.message, '慢一点\n\n引用稿件\n先听见海浪。')
  assert.equal(message.error, '')
  for (const state of ['failed', 'running', 'cancelled', 'awaiting_info', 'unknown']) {
    assert.ok(prepareMessage('慢一点', thread([{ ...run, state }], [task]), run.id).error)
  }
  assert.equal(prepareMessage('慢一点', thread([run])).message, '慢一点')
  assert.ok(prepareMessage('慢一点', thread([{ ...run, reply: '风'.repeat(16000) }]), run.id).error)
})

test('按稿件逐镜预演只接受每镜都有明确秒数的脚本，缺失或模糊时长不补猜', () => {
  const timing = (...times) => storyboardTiming(times.map(duration => ({ duration })))
  assert.deepEqual(timing('0.5 s', '3秒', '4 秒'), {
    spans: [{ start: 0, end: 0.5 }, { start: 0.5, end: 3.5 }, { start: 3.5, end: 7.5 }], total: 7.5,
  })
  assert.equal(timing(), null)
  for (const time of ['大约 4 秒', '3～5 秒', '0秒', '', '6', '-1s']) assert.equal(timing('3 秒', time), null)
})

const row = { ...run, sessionId: 'dawn', userMessageId: 'brief' }
const active = { requestId: row.id, userMessageId: row.userMessageId, running: true, startedAt: 1000 }
const live = {
  requestId: row.id, text: '先读稿。再看声音。', diagnostics: [{ kind: 'retry' }],
  reasoningSegments: [{ text: '核对片头', textOffset: 4, order: 1 }],
  toolCalls: [{ name: 'read_file', callId: 't1', order: 2, textOffset: 4 },
    { name: 'read_file', callId: 't2', order: 3, textOffset: 4 }],
}

test('工作台和 Bot 共用增量消息，正文、思考段及调用保持原顺序和对象身份', () => {
  const reply = botThreadMessage(row, active, live)
  assert.deepEqual(reply, creationThreadMessage(active, live, row.projectId, row.sessionId))
  assert.equal(reply.executedTools[0], live.toolCalls[0])
  assert.equal(reply.diagnostics, live.diagnostics)
  const parts = splitAssistantTurn(reply.text, reply.executedTools, reply.thinkingSegments)
  assert.deepEqual(parts.map(p => p.kind), ['text', 'reasoning', 'tools', 'text'])
  assert.deepEqual(parts[2].calls.map(c => c.callId), ['t1', 't2'])
  const foreign = botThreadMessage(row, active, { ...live, requestId: 'other' })
  assert.equal(foreign.text, '')
  assert.equal(foreign.executedTools, undefined)
  assert.equal(foreign.thinkingSegments, undefined)
})

test('成稿替换过程文字后，旧调用位置不能切碎正文，保留回看和停止时的原有段落', () => {
  const reply = botThreadMessage(row, { ...active, running: false }, live)
  assert.equal(reply.text, row.reply)
  const blocks = splitAssistantTurn(reply.text, reply.executedTools, reply.thinkingSegments)
  assert.deepEqual(blocks.map(p => p.kind), ['reasoning', 'tools', 'text'])
  assert.equal(blocks.at(-1).text, row.reply)
  assert.equal(live.toolCalls[0].textOffset, 4)
  const stopped = botThreadMessage({ ...row, state: 'cancelled' }, null, live)
  assert.equal(stopped.stopped, true)
  assert.equal(stopped.text, live.text)
  assert.equal(stopped.executedTools, live.toolCalls)
  assert.equal(botThreadMessage(row, null, { ...live, requestId: 'older' }).executedTools, undefined)
})

test('回看核对会话、用户消息、原始请求，旧版无请求号的多次重试不能靠相同文本猜测', () => {
  const message = { id: 'answer', role: 'assistant', taskId: row.userMessageId, sessionId: row.sessionId,
    text: row.reply, createdAt: row.startedAt, render: { state: 'skipped', requestId: row.id },
    toolCalls: live.toolCalls, deliverables: [{ path: 'drafts/开场.md' }] }
  const other = [{ ...message, sessionId: 'wave' }, { ...message, taskId: 'later' },
    { ...message, render: { state: 'skipped', requestId: 'older' } }, { ...message, role: 'system' }]
  assert.equal(storedBotReply(row, other), undefined)
  const read = storedBotReply(row, [...other, message])
  assert.equal(read.executedTools, message.toolCalls)
  assert.deepEqual(read.deliverables, message.deliverables)
  const legacy = { ...message, render: undefined }
  assert.equal(storedBotReply(row, [legacy]).id, message.id)
  assert.equal(storedBotReply(row, [legacy, legacy]), undefined)
  assert.equal(storedBotReply(row, [{ ...legacy, text: '另一次回复' }]), undefined)
})
