/* 我的创作项目目录，含筛选、排序、状态记忆与服务端渲染。 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, m, React, renderToString
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/project/ProjectsHome.tsx')
  React = await import('react')
  ;({ renderToString } = await import('react-dom/server'))
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const tsx = src('features/project/ProjectsHome.tsx')
const css = src('features/project/styles/projects-home.css')

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)) },
    dump: () => Object.fromEntries(data),
  }
}

const project = (id, extra = {}) => ({
  id, name: id, tagline: '', stage: 'draft', duration: 0, cover: '', updatedAt: '2026-12-01T00:00:00Z', ...extra,
})
const P = [
  project('a', { name: '耳机宣传', tagline: '降噪耳机 30 秒广告', stage: 'done', duration: 30 }),
  project('b', { name: '城市夜景', tagline: '航拍合集', updatedAt: '2026-12-10T08:00:00Z' }),
  project('c', { name: 'Spring Launch', tagline: '英文片名草稿', updatedAt: '2026-12-12T08:00:00Z' }),
]
const STATES = { a: { version: 2 }, b: { version: 3 } }

/* ── 筛选 ───────────────────────────────────────────────────── */

test('筛选：draft / rendered 以「有版本或已完成」为界，all 全放行', () => {
  assert.deepEqual(m.filterProjects(P, { q: '', filter: 'all' }).map((p) => p.id), ['a', 'b', 'c'])
  assert.deepEqual(m.filterProjects(P, { q: '', filter: 'rendered' }, STATES).map((p) => p.id), ['a', 'b'], 'a 完成、b 有 v3')
  assert.deepEqual(m.filterProjects(P, { q: '', filter: 'draft' }, STATES).map((p) => p.id), ['c'], '无版本且未完成 → 草稿')
  assert.deepEqual(m.filterProjects(P, { q: '', filter: 'rendered' }).map((p) => p.id), ['a'], '状态未读取到时只认 stage=done')
})

test('筛选：搜索匹配名称或简介，忽略大小写与首尾空格，并与阶段筛选叠加', () => {
  assert.deepEqual(m.filterProjects(P, { q: '  SPRING ' }).map((p) => p.id), ['c'])
  assert.deepEqual(m.filterProjects(P, { q: '航拍' }).map((p) => p.id), ['b'], '简介可搜')
  assert.deepEqual(m.filterProjects(P, { q: '', filter: 'rendered' }, STATES).map((p) => p.id), ['a', 'b'])
  assert.deepEqual(m.filterProjects(P, { q: '耳机', filter: 'draft' }, STATES), [], '词与筛选叠加后为空')
})

/* ── 排序 ───────────────────────────────────────────────────── */

test('排序：最近更新 = updatedAt 倒序；名称排序 = 中文 locale 升序；均不改入参', () => {
  const snapshot = JSON.stringify(P)
  assert.deepEqual(m.sortProjects(P, 'updated').map((p) => p.id), ['c', 'b', 'a'])
  assert.deepEqual(m.sortProjects(P, 'name').map((p) => p.id), ['b', 'a', 'c'])
  assert.deepEqual(m.sortProjects(P, 'name').map((p) => p.id).sort(), ['a', 'b', 'c'], '名称排序不丢项')
  assert.equal(JSON.stringify(P), snapshot, 'sortProjects 返回新数组')
})

test('排序：名称相同的按更新时间保持稳定；非法日期排在最后', () => {
  const list = [
    project('x', { name: '同名', updatedAt: '2026-12-01T00:00:00Z' }),
    project('y', { name: '同名', updatedAt: '2026-12-05T00:00:00Z' }),
    project('z', { name: '坏日期', updatedAt: 'not-a-date' }),
  ]
  assert.deepEqual(m.sortProjects(list, 'updated').map((p) => p.id), ['y', 'x', 'z'])
  assert.deepEqual(m.sortProjects(list, 'name').map((p) => p.id).sort(), ['x', 'y', 'z'], '三种名称排序都给出完整列表')
})

test('queryProjects：先筛选后排序，一次得到可见列表', () => {
  assert.deepEqual(m.queryProjects(P, { q: '', filter: 'all', sort: 'name', scrollTop: 0 }).map((p) => p.id), m.sortProjects(P, 'name').map((p) => p.id))
  assert.deepEqual(m.queryProjects(P, { q: '', filter: 'draft', sort: 'updated', scrollTop: 0 }, STATES).map((p) => p.id), ['c'])
})

/* ── 持久化往返 ───────────────────────────────────────────────── */

test('视图模式：默认画廊；写入列表后读回列表；坏值回落画廊', () => {
  assert.equal(m.loadViewMode(memoryStorage()), 'gallery', '无记录 → 画廊')
  const store = memoryStorage()
  m.saveViewMode('list', store)
  assert.deepEqual(Object.keys(store.dump()), [m.PROJECTS_VIEW_KEY], '落在 localStorage 约定键')
  assert.equal(m.loadViewMode(store), 'list')
  m.saveViewMode('gallery', store)
  assert.equal(m.loadViewMode(store), 'gallery')
  assert.equal(m.normalizeView('sideways'), 'gallery')
})

test('列表状态：q / filter / sort / scrollTop 往返保真；坏字段逐项回落默认', () => {
  const store = memoryStorage()
  assert.deepEqual(m.loadListState(store), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
  const state = { q: '夜景', filter: 'rendered', sort: 'name', scrollTop: 418.6 }
  m.saveListState(state, store)
  assert.deepEqual(m.loadListState(store), { ...state, scrollTop: 419 }, '滚动位置取整')
  assert.deepEqual(m.normalizeListState({ q: 1, filter: 'nope', sort: true, scrollTop: -3 }), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
  assert.deepEqual(m.normalizeListState('junk'), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
  assert.deepEqual(m.normalizeListState(null), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
})

test('列表状态：存储被禁用（抛错）时读为默认、写不抛', () => {
  const broken = { getItem() { throw new Error('denied') }, setItem() { throw new Error('quota') } }
  assert.doesNotThrow(() => m.saveListState({ q: 'x', filter: 'all', sort: 'name', scrollTop: 9 }, broken))
  assert.doesNotThrow(() => m.saveViewMode('list', broken))
  assert.deepEqual(m.loadListState(broken), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
  assert.equal(m.loadViewMode(broken), 'gallery')
  const dirty = { getItem: () => '{not json', setItem() {} }
  assert.deepEqual(m.loadListState(dirty), { q: '', filter: 'all', sort: 'updated', scrollTop: 0 })
})

/* ── 源码契约（必须保留 / 工作台一致性） ───────────────────────── */

test('契约：CreationGate 同步互斥与失败提示保留，页头与空态共用同一创建入口', () => {
  assert.match(tsx, /new CreationGate\(\)/)
  assert.match(tsx, /creationGate\.tryAcquire\(\)/)
  assert.match(tsx, /creationGate\.release\(\)/)
  assert.match(tsx, /role="alert"/, '创建失败仍有横幅反馈')
  assert.equal((tsx.match(/onCreate\(\)/g) || []).length, 1, '只有 handleCreate 一处发起创建')
  assert.match(tsx, /清空筛选/)
  assert.match(tsx, /setFilter\('all'\)/)
})

const render = (props = {}) => renderToString(React.createElement(m.ProjectsHome, {
  projects: P, loading: false, error: null, onRefresh() {}, onCreate: async () => ({}), onOpen() {}, ...props,
}))

function assertButtons(html) {
  let depth = 0
  for (const tag of html.matchAll(/<(\/?)button\b/g)) {
    depth += tag[1] ? -1 : 1
    assert.ok(depth === 0 || depth === 1, '按钮必须独立且闭合')
  }
  assert.equal(depth, 0)
}

test('目录只列一次每个项目，按钮直达工作台，默认画廊并保留全部工具', () => {
  const html = render()
  assertButtons(html)
  assert.match(html, /<h1>我的创作<\/h1>/)
  assert.match(html, /data-view="gallery"/)
  for (const p of P) assert.equal(html.split(`aria-label="打开项目：${p.name}（进入工作台）"`).length, 2)
  for (const label of ['项目排序：最近更新', '项目展示方式', '画廊视图', '列表视图', '搜索项目', '刷新项目']) {
    assert.ok(html.includes(`aria-label="${label}"`), label)
  }
  assert.ok(html.includes('aria-label="筛选项目：全部项目"'))
  assert.ok(html.includes('aria-keyshortcuts="/"'))
  const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'))
  for (const item of ['筛选项目', '搜索项目', '刷新项目', '项目排序', '列表视图', '画廊视图', '新建项目']) {
    assert.ok(header.includes(item), item)
  }
  assert.doesNotMatch(html, /片目概览|已出片|更多操作：/)
  assert.equal((html.match(/新建项目/g) || []).length, 1)
})

test('管理按钮独立于项目打开按钮，嵌入态仍可管理全部项目', () => {
  const html = render({ embedded: true, onRename: async () => {}, onArchive: async () => {}, onPurge: async () => {} })
  assertButtons(html)
  assert.match(html, /<h1>全部项目<\/h1>/)
  for (const p of P) assert.equal(html.split(`aria-label="更多操作：${p.name}"`).length, 2)
})

test('真实封面优先，无图用项目色片夹，零时长不显示，时长进位正确', () => {
  const html = render({ projects: [{ ...P[0], cover: '/actual.webp', duration: 59.999 }, ...P.slice(1)] })
  assert.equal((html.match(/<img /g) || []).length, 1)
  assert.match(html, /src="\/actual.webp"/)
  const cards = html.split('<li class="pj-item"').slice(1)
  assert.equal(cards.length, 3)
  for (const card of cards) {
    if (card.includes('/actual.webp')) {
      assert.doesNotMatch(card, /pj-folder/)
    } else {
      assert.match(card, /class="pj-thumb fm-project-tone" data-tone="[0-5]"/)
      assert.match(card, /class="pj-folder" aria-hidden="true"/)
      assert.match(card, /pj-slate/)
      assert.match(card, /pj-glass/)
    }
  }
  assert.equal((html.match(/class="pj-duration"/g) || []).length, 1)
  assert.match(html, /class="pj-duration">1:00</)
})

test('空目录只有一个新建入口', () => {
  const empty = render({ projects: [] })
  assert.match(empty, /还没有项目/)
  assert.equal(empty.split('>新建项目<').length, 2)
  assert.doesNotMatch(empty, /清空筛选|搜索项目/)
})

test('首次加载与读取错误可区分，刷新失败仍可打开原项目', () => {
  const loading = render({ projects: [], loading: true })
  assert.match(loading, /aria-label="正在读取项目"/)
  assert.doesNotMatch(loading, /还没有项目|没有匹配/)
  const error = render({ projects: [], error: '读取失败' })
  assert.match(error, /role="alert".*读取失败.*重试读取/)
  assert.doesNotMatch(error, /还没有项目|没有匹配/)
  assert.match(render({ error: '读取失败' }), /打开项目：耳机宣传/)
})

test('状态用统一图标和文字，颜色取自主题，目录按内容宽度适配', () => {
  assert.match(render(), /读取中…/)
  assert.ok(tsx.includes('STATUS_ICONS[STATUS_ICON_KEY[status.tone]]'))
  assert.ok(css.includes('var(--acc-fg,'))
  assert.ok(css.includes('@container catalogue'))
  assert.doesNotMatch(css, /#[0-9a-f]{6}\b/i)
})
