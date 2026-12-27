import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* J1-4：视图 / 项目 / 会话同步到地址栏，刷新回原处。 */

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/app/appLocation.ts')
})
after(async () => { await server?.close() })

test('locationFor：首页不带上下文；对话/工作台带会话；其余只带项目', () => {
  assert.deepEqual(m.locationFor({ view: 'home', project: 'p', session: 's' }), { view: 'home', project: null, session: null })
  assert.deepEqual(m.locationFor({ view: 'conversation', project: 'p', session: 's' }), { view: 'conversation', project: 'p', session: 's' })
  assert.deepEqual(m.locationFor({ view: 'production', project: 'p', session: 's' }), { view: 'production', project: 'p', session: 's' })
  assert.deepEqual(m.locationFor({ view: 'assets', project: 'p', session: 's' }), { view: 'assets', project: 'p', session: null })
})

test('buildAppSearch：三个键在前、空值不写，工作台自有参数原样保留', () => {
  assert.equal(m.buildAppSearch({ view: 'conversation', project: 'p1', session: 's1' }, ''), '?view=conversation&project=p1&session=s1')
  assert.equal(m.buildAppSearch({ view: 'home', project: null, session: null }, '?view=production&project=old&artifact=a9'), '?view=home&artifact=a9')
  assert.equal(m.buildAppSearch({ view: 'production', project: 'p', session: null }, '?panel=edit&session=x'), '?view=production&project=p&panel=edit')
})

test('readAppLocation：没有 view 视为无地址；空值归 null；与 build 往返一致', () => {
  assert.equal(m.readAppLocation(''), null)
  assert.equal(m.readAppLocation('?artifact=a'), null)
  assert.deepEqual(m.readAppLocation('?view=assets&project='), { view: 'assets', project: null, session: null })
  const loc = { view: 'conversation', project: 'p', session: 's' }
  assert.deepEqual(m.readAppLocation(m.buildAppSearch(loc, '?edit=1')), loc)
})

test('historyModeFor：首次替换；换视图记历史；同视图换项目/会话替换；没变不动', () => {
  const a = { view: 'conversation', project: 'p', session: 's' }
  assert.equal(m.historyModeFor(null, a), 'replace')
  assert.equal(m.historyModeFor(a, { ...a, view: 'production' }), 'push')
  assert.equal(m.historyModeFor(a, { ...a, session: 's2' }), 'replace')
  assert.equal(m.historyModeFor(a, { ...a, project: 'p2' }), 'replace')
  assert.equal(m.historyModeFor(a, { ...a }), 'none')
})

test('结构：App 不再在首屏后清掉 view/project/session，并监听 popstate 走离开守卫', () => {
  const app = readFileSync(new URL('../src/app/App.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(app, /q\.delete\('view'\); q\.delete\('project'\); q\.delete\('session'\)/)
  assert.match(app, /historyModeFor\(lastLocation\.current, next\)/)
  assert.match(app, /addEventListener\('popstate', onPop\)/)
  assert.match(app, /navigation\.hasUnsaved\(\)/)
})

test('资源库返回按实际入口，列表保留项目焦点但不选择草稿，三库互切不覆盖来路', () => {
  assert.deepEqual(m.creationOrigin('home', 'p', 's'), { view: 'home', project: null, session: null })
  assert.deepEqual(m.creationOrigin('conversation', 'p', 's'), { view: 'conversation', project: 'p', session: null })
  assert.equal(m.creationReturnLabel('conversation', '样片'), '返回我的创作')
  for (const view of ['assets', 'reference', 'knowledge', 'bots', 'methods']) assert.equal(m.creationOrigin(view, 'p', 's'), null)
  for (const view of ['render', 'production']) {
    assert.deepEqual(m.creationOrigin(view, 'p', 's'), { view, project: 'p', session: 's' })
    assert.equal(m.creationOrigin(view, null, 's').session, null)
  }
  assert.equal(m.creationReturnLabel('production', '样片'), '回工作台 · 样片')
  assert.equal(m.creationReturnLabel('render', '样片'), '回成片交付 · 样片')
  assert.equal(m.creationReturnLabel('home', '样片'), '返回首页')
})
