import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, ApiError, messagesErrorMessage
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ ApiError } = await server.ssrLoadModule('/src/api/errors.ts'))
  ;({ messagesErrorMessage } = await server.ssrLoadModule('/src/features/chat/model/sessionErrors.ts'))
})
after(async () => { await server?.close() })

test('历史读取的 503 不声称任务创建失败，保留可追踪的请求 ID', () => {
  const copy = messagesErrorMessage(new ApiError({ code: 'agent_unavailable', httpStatus: 503, message: 'upstream unavailable', requestId: 'read-history-1' }))
  assert.match(copy, /历史消息/)
  assert.match(copy, /重试/)
  assert.match(copy, /read-history-1/)
  assert.doesNotMatch(copy, /任务|创建|upstream/)
})

test('消息历史仍区分服务离线与会话不存在', () => {
  assert.match(messagesErrorMessage(new ApiError({ code: 'network_error', message: 'offline' })), /无法连接本地服务/)
  assert.match(messagesErrorMessage(new ApiError({ code: 'not_found', httpStatus: 404, message: 'missing' })), /可能已被删除/)
})
