import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
let vite, model
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('../../../..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  model = await vite.ssrLoadModule('/src/features/chat/services/botProgress.ts')
})
after(() => vite?.close())
const call = (name, taskId, state, rest = {}) => ({ name, done: true, arguments: JSON.stringify({ taskId, state, ...rest }) })
test('只转发小字工具的已派遣任务阶段和已取回报告', () => {
  assert.equal(model.subtitleProgress([call('fm_bot_status', 'hidden', 'running')]), undefined)
  assert.equal(model.subtitleProgress([call('fm_bot_dispatch', 'a', 'queued'), call('fm_bot_status', 'a', 'running')]), '核对字幕字数')
  assert.equal(model.subtitleProgress([call('fm_bot_dispatch', 'a', 'queued'), call('fm_bot_status', 'a', 'delivered')]), '报告已就绪')
  assert.equal(model.subtitleProgress([call('fm_bot_dispatch', 'a', 'queued'), call('fm_bot_result', 'a', 'delivered')]), '已取回报告')
})
test('排除失败调用、未完成帧、畸形字段和其它工具', () => {
  assert.equal(model.subtitleProgress([{ ...call('fm_bot_dispatch', 'a', 'running'), done: false }]), undefined)
  assert.equal(model.subtitleProgress([{ ...call('fm_bot_dispatch', 'a', 'running'), isError: true }]), undefined)
  assert.equal(model.subtitleProgress([call('fm_bot_dispatch', 'a', 'running', { error: 'secret' })]), undefined)
  assert.equal(model.subtitleProgress([call('other', 'a', 'running')]), undefined)
  assert.equal(model.subtitleProgress([{ name: 'fm_bot_dispatch', done: true, arguments: '{' }]), undefined)
})
test('不同会话结果没有越权匹配父任务', async () => {
  const island = await vite.ssrLoadModule('/src/app/islandActivity.ts')
  const parent = island.creationActivity({ projectId: 'p', requestId: 'parent', job: {
    projectId: 'p', requestId: 'parent', sessionId: 'session-a', userMessageId: 'message', state: 'running', phase: 'working', createdAt: new Date().toISOString(), result: null,
  } })
  const live = { ...parent, id: 'parent', sessionId: 'session-a', canDelegate: true }
  const one = island.applyBotProgress([live], { projectId: 'p', requestId: 'parent', sessionId: 'session-b', label: '核对字幕字数' })
  assert.equal(one[0].delegation, undefined)
  const two = island.applyBotProgress([live], { projectId: 'p', requestId: 'parent', sessionId: 'session-a', label: '报告已就绪' })
  assert.equal(two[0].delegation, '报告已就绪')
})
