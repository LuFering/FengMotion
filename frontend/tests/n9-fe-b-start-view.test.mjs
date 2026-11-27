import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* N-FE-B：地址 view 参数认别名，无效值不再静默回首页 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/app/appLocation.ts')
})
after(async () => { await server?.close() })

const KNOWN = new Set(['home', 'production', 'conversation', 'assets'])
const known = (v) => KNOWN.has(v)

test('合法值原样使用', () => {
  assert.deepEqual(m.resolveStartView('conversation', false, known, 'home'), { view: 'conversation', unknown: null })
})

test('workbench / studio 别名进工作台，大小写不敏感', () => {
  assert.equal(m.resolveStartView('workbench', true, known, 'home').view, 'production')
  assert.equal(m.resolveStartView('Workbench', false, known, 'home').view, 'production')
  assert.equal(m.resolveStartView('studio', false, known, 'home').unknown, null)
})

test('无效值带 project：进工作台并报告原值', () => {
  assert.deepEqual(m.resolveStartView('bogus', true, known, 'home'), { view: 'production', unknown: 'bogus' })
})

test('无效值不带 project：用默认视图', () => {
  assert.deepEqual(m.resolveStartView('bogus', false, known, 'assets'), { view: 'assets', unknown: 'bogus' })
})

test('没有 view 参数：用默认视图', () => {
  assert.deepEqual(m.resolveStartView(null, true, known, 'home'), { view: 'home', unknown: null })
})
