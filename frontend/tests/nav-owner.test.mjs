import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, navOwnerOf, NAV
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ navOwnerOf, NAV } = await server.ssrLoadModule('/src/shared/navigation/views.ts'))
})
after(async () => { await server?.close() })

test('工作台与发布与验收归「我的创作」高亮', () => {
  assert.equal(navOwnerOf('production'), 'conversation')
  assert.equal(navOwnerOf('render'), 'conversation')
})

test('三个库归「资源库」', () => {
  for (const v of ['assets', 'reference', 'knowledge']) assert.equal(navOwnerOf(v), '__library')
})

test('一级导航项高亮自己', () => {
  for (const v of ['home', 'conversation', 'methods', 'bots']) assert.equal(navOwnerOf(v), v)
})

test('Bot 按钮位于工作流与资源库之间', () => {
  const ids = NAV.map((n) => n.id)
  const methodsIdx = ids.indexOf('methods')
  const botsIdx = ids.indexOf('bots')
  const libraryIdx = ids.indexOf('__library')
  assert.ok(methodsIdx >= 0 && botsIdx === methodsIdx + 1 && libraryIdx === botsIdx + 1)
})

test('每个视图都有归属，不会出现进页后侧栏一项都不亮', () => {
  const ids = ['home', 'production', 'assets', 'render', 'knowledge', 'reference', 'methods', 'bots', 'conversation', 'community']
  const navIds = new Set(NAV.map((n) => n.id))
  for (const v of ids) {
    const owner = navOwnerOf(v)
    assert.ok(owner !== null && navIds.has(owner), `${v} 没有对应的导航项`)
  }
})
