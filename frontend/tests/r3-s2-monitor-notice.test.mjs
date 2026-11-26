import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R3-S2：监看器 notice 只显示一处，且任何状态下都有一处显示。 */
let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/model/monitorNotice.ts')
})
after(async () => { await server?.close() })

test('有画面且非实时：只用画面浮条', () => {
  assert.equal(m.monitorNoticePlacement(true, false), 'inline')
})

test('无画面 / 实时画面：只用底部状态条', () => {
  assert.equal(m.monitorNoticePlacement(false, false), 'bar')
  assert.equal(m.monitorNoticePlacement(true, true), 'bar')
  assert.equal(m.monitorNoticePlacement(false, true), 'bar')
})

test('四种组合都恰好落在一处', () => {
  for (const a of [true, false]) for (const b of [true, false]) {
    assert.ok(['inline', 'bar'].includes(m.monitorNoticePlacement(a, b)))
  }
})
