import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 服务端历史换掉本地列表时，哪些本地回复留下（审计 1：完成后闪空、读回失败后消失）。 */
let server, merge, elsewhere
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  const mod = await server.ssrLoadModule('/src/features/chat/model/conversationRound.ts')
  merge = mod.mergeServerMessages
  elsewhere = mod.streamingElsewhere
})
after(async () => { await server?.close() })

const user = (id, at) => ({ id, role: 'user', text: 'q', at })
const ai = (id, at, extra = {}) => ({ id, role: 'ai', text: 'a', at, ...extra })
const ids = (list) => list.map((m) => m.id)

test('streaming reply not yet on server is kept', () => {
  const server = [user('u1', 1)]
  const local = [user('u1', 1), ai('local-ai', 2, { streaming: true })]
  assert.deepEqual(ids(merge(server, local)), ['u1', 'local-ai'])
})

test('finished, failed and stopped replies survive until the server has this round', () => {
  const server = [user('u0', 0), ai('a0', 0.5), user('u1', 1)]
  for (const extra of [{}, { failed: '回复流中断了。' }, { stopped: true }]) {
    const local = [user('u0', 0), ai('a0', 0.5), user('u1', 1), ai('local-ai', 2, extra)]
    assert.deepEqual(ids(merge(server, local)), ['u0', 'a0', 'u1', 'local-ai'])
  }
})

test('once the server has the reply, the local copy is dropped (no duplicate)', () => {
  const server = [user('u1', 1), ai('srv-ai', 2)]
  const local = [user('u1', 1), ai('local-ai', 2)]
  assert.deepEqual(ids(merge(server, local)), ['u1', 'srv-ai'])
})

test('a local message with the same id as a server one is not appended twice', () => {
  const server = [user('u1', 1), ai('a1', 2)]
  const local = [user('u1', 1), ai('a1', 2, { streaming: true })]
  assert.deepEqual(ids(merge(server, local)), ['u1', 'a1'])
})

test('older local replies before the last user message are not resurrected', () => {
  const server = [user('u1', 3)]
  const local = [ai('stale', 1), user('u1', 3)]
  assert.deepEqual(ids(merge(server, local)), ['u1'])
})

test('falls back to timestamps when the optimistic user message changed id', () => {
  const server = [user('srv-u1', 10)]
  const local = [ai('stale', 5), user('local-u1', 10), ai('local-ai', 11)]
  assert.deepEqual(ids(merge(server, local)), ['srv-u1', 'local-ai'])
})

/* 审计 3：切到 B 时，A 正在输出的回复要留在列表里，切回 A 才接得上 */
test('streamingElsewhere keeps only other sessions\' streaming replies', () => {
  const local = [
    ai('a-live', 1, { sessionId: 'A', streaming: true }),
    ai('a-done', 1, { sessionId: 'A' }),
    ai('b-live', 2, { sessionId: 'B', streaming: true }),
    ai('legacy-live', 3, { streaming: true }),
  ]
  assert.deepEqual(ids(elsewhere(local, 'B')), ['a-live'])
  assert.deepEqual(ids(elsewhere(local, null)), ['a-live', 'b-live'])
})

test('empty server list keeps only streaming replies', () => {
  const local = [ai('done', 1), ai('live', 2, { streaming: true })]
  assert.deepEqual(ids(merge([], local)), ['live'])
})
