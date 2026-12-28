import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R2-A：「回到上一版」的目标与可用性（与版本面板同一条 canRestore 判定）。 */
let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/model/stepBackVersion.ts')
})
after(async () => { await server?.close() })

const v = (version, film = { kind: 'demo' }) => ({ version, film })

test('两版：目标是当前之下最近的一版', () => {
  assert.deepEqual(m.stepBackTarget([v(2), v(1)], 2), { ok: true, target: 1, current: 2 })
})

test('只有一版：禁用并说明', () => {
  const r = m.stepBackTarget([v(1)], 1)
  assert.equal(r.ok, false)
  assert.match(r.reason, /只有一版/)
})

test('没有版本 / 读取失败 / 任务进行中 / 恢复中都禁用', () => {
  assert.equal(m.stepBackTarget([], null).ok, false)
  assert.match(m.stepBackTarget([v(2), v(1)], 2, { loadError: 'x' }).reason, /读取失败/)
  assert.match(m.stepBackTarget([v(2), v(1)], 2, { busy: true }).reason, /任务进行中/)
  assert.match(m.stepBackTarget([v(2), v(1)], 2, { restoring: 1 }).reason, /正在恢复/)
})

test('工程渲染快照缺 sourceSnapshot：不能恢复（与版本面板一致）', () => {
  const r = m.stepBackTarget([v(2), v(1, { kind: 'project-render' })], 2)
  assert.equal(r.ok, false)
  assert.match(r.reason, /v1 缺少工程快照/)
  assert.equal(m.versionRestorable({ film: { kind: 'project-render', sourceSnapshot: 's' } }), true)
})

test('当前版本不是最大号时按当前版本往下找；未知当前版本时取最大号', () => {
  assert.deepEqual(m.stepBackTarget([v(4), v(3), v(2), v(1)], 3), { ok: true, target: 2, current: 3 })
  assert.deepEqual(m.stepBackTarget([v(1), v(3), v(2)], null), { ok: true, target: 2, current: 3 })
})
