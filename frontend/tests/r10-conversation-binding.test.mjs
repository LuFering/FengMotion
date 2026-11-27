import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, binding, plan, cache
before(async () => {
  cache = mkdtempSync(join(tmpdir(), 'fm-r10-conversation-'))
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: cache,
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  binding = await server.ssrLoadModule('/src/features/project/model/conversationBinding.ts')
  plan = await server.ssrLoadModule('/src/features/chat/model/sendPlan.ts')
})
after(async () => { await server?.close(); if (cache) rmSync(cache, { recursive: true, force: true }) })

const sessions = [{ id: 'old', projectId: 'p1' }, { id: 'new', projectId: 'p2' }, { id: 'local', projectId: null }]
const resolve = (pid, sid) => binding.resolveConversationBinding(pid, sid, sessions)

test('新项目路由不能使用旧会话，列表未读到也不能降级成可发送的本页会话', () => {
  for (const current of [resolve('p2', 'old'), resolve('p2', 'not-loaded')]) {
    assert.equal(current.thread, null)
    assert.match(binding.conversationSendBlock(current), /正在切换项目对话/)
  }
  assert.equal(resolve('p2', 'old').status, 'mismatch')
  assert.equal(resolve('p2', 'not-loaded').status, 'loading')
})

test('同源会话可发送；已切走的输入框回调即使原会话有效也不得发送', () => {
  const old = resolve('p1', 'old'), current = resolve('p2', 'new')
  assert.equal(binding.conversationSendBlock(current), null)
  assert.match(binding.conversationSendBlock(current, old), /发送目标已切换/)
  assert.equal(current.thread.id, 'new')
})

test('无项目、无对话与未保存对话各自独立；未分组会话只匹配空项目路由', () => {
  assert.equal(resolve('p2', null).status, 'empty')
  assert.match(binding.conversationSendBlock(resolve('p2', null)), /当前项目新建或选择对话/)
  assert.equal(resolve(null, 'local').status, 'ready')
  assert.equal(resolve('p2', 'local').status, 'mismatch')
  const noProject = plan.resolveSendPlan({ targetSnapshot: null, hasProject: false, hasSession: false })
  const noSession = plan.resolveSendPlan({ targetSnapshot: null, hasProject: true, hasSession: false, isServerSession: false })
  const unsaved = plan.resolveSendPlan({ targetSnapshot: null, hasProject: true, hasSession: true, isServerSession: false })
  assert.equal(noProject.reason, 'missing_project')
  assert.equal(noSession.reason, 'missing_session')
  assert.equal(unsaved.reason, 'unsaved_session')
  assert.match(plan.describeSendPlan(noSession).label, /创建或选择对话/)
  assert.doesNotMatch(plan.describeSendPlan(noSession).label, /关联项目|保存会话/)
})
