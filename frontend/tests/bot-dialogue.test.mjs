import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

const vite = await startViteForModules()
after(() => vite.close())
const { dialogueEntries, prepareMessage, storyboardTiming } = await vite.ssrLoadModule('/src/features/bots/model/dialogue.ts')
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
