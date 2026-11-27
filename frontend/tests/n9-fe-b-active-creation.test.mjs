import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* N-FE-B：工作台的运行计时与制作中主预览都取后端创作任务（startedAt / progressFrame） */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useActiveCreation.ts')
})
after(async () => { await server?.close() })

const frame = { pass: 2, frame: 'f.jpg', updatedAt: '2026-11-27T01:00:30Z', etag: 'e1' }
const job = (over) => ({ requestId: 'r1', userMessageId: 'u1', state: 'running', createdAt: '2026-11-27T01:00:00Z', startedAt: '2026-11-27T01:00:05Z', progressFrame: frame, result: null, error: null, ...over })

test('没有运行中的任务返回 null', () => {
  assert.equal(m.activeCreationOf('p1', [job({ state: 'rendered' })]), null)
  assert.equal(m.activeCreationOf('p1', []), null)
})

test('计时起点用后端 startedAt，帧地址带 etag', () => {
  const a = m.activeCreationOf('p1', [job({})])
  assert.equal(a.runStartedAt, Date.parse('2026-11-27T01:00:05Z'))
  assert.equal(a.frame.pass, 2)
  assert.match(a.frameUrl, /\/projects\/p1\/creation-jobs\/r1\/progress-frame\?v=e1$/)
})

test('取最近创建的运行中任务', () => {
  const a = m.activeCreationOf('p1', [job({ requestId: 'old' }), job({ requestId: 'new', createdAt: '2026-11-27T02:00:00Z' }), job({ requestId: 'done', state: 'rendered', createdAt: '2026-11-27T03:00:00Z' })])
  assert.equal(a.requestId, 'new')
})

test('排队中：不计时、不出帧', () => {
  const a = m.activeCreationOf('p1', [job({ queued: true })])
  assert.equal(a.queued, true)
  assert.equal(a.runStartedAt, null)
  assert.equal(a.frame, null)
  assert.equal(a.frameUrl, null)
})

test('旧后端没有 startedAt：退回创建时间；缺 etag 的帧不用', () => {
  const a = m.activeCreationOf('p1', [job({ startedAt: null, progressFrame: { ...frame, etag: '' } })])
  assert.equal(a.runStartedAt, Date.parse('2026-11-27T01:00:00Z'))
  assert.equal(a.frameUrl, null)
})
