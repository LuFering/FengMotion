import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/app/quickSearchModel.ts')
})
after(async () => { await server?.close() })

const project = (id, name, updatedAt, extra = {}) => ({
  id, name, tagline: '', stage: 'draft', duration: 0, doneClips: 0, totalClips: 0,
  segments: 0, compositions: 3, cover: '', path: '', updatedAt, ...extra,
})
const page = (id, label, hint = '主页面') => ({ id, label, hint, run() {} })

const projects = [
  project('a', '城市醒来之前', '2026-12-10T08:00:00'),
  project('b', '海岸慢旅行 · 预告片', '2026-12-17T08:00:00'),
  project('c', '城市观察 · 夜班', '2026-12-12T08:00:00'),
  project('d', '冬日咖啡馆新品短片', '2026-12-01T08:00:00'),
  project('e', '黄昏过后的十分钟', '2026-12-16T08:00:00'),
  project('f', '在工作室聊新书', '2026-11-20T08:00:00'),
]
const pages = [page('view:home', '首页'), page('view:conversation', '我的创作'), page('action:settings', '设置', '主题 / 引擎 / 渲染偏好')]

test('moveIndex：上下键在两组之间循环', () => {
  assert.equal(m.moveIndex(0, -1, 5), 4)
  assert.equal(m.moveIndex(4, 1, 5), 0)
  assert.equal(m.moveIndex(2, 1, 5), 3)
  assert.equal(m.moveIndex(0, 1, 0), 0)
})

test('isImeEnter：合成中、isComposing、keyCode 229 都不触发', () => {
  assert.equal(m.isImeEnter({}, true), true)
  assert.equal(m.isImeEnter({ isComposing: true }, false), true)
  assert.equal(m.isImeEnter({ keyCode: 229 }, false), true)
  assert.equal(m.isImeEnter({ keyCode: 13 }, false), false)
})

test('空查询：最近项目在前（上限 4，按更新时间降序），页面入口紧随其后', () => {
  const r = m.buildQuickResult(projects, pages, '')
  assert.deepEqual(r.projects.map((p) => p.id), ['b', 'e', 'c', 'a'])
  assert.equal(r.pages.length, pages.length)
  assert.deepEqual(r.flat.map((e) => e.kind), ['project', 'project', 'project', 'project', 'page', 'page', 'page'])
})

test('有查询：扁平序列项目在前、页面在后，Enter 对应 flat[active]', () => {
  const r = m.buildQuickResult(projects, pages, '城市')
  assert.deepEqual(r.projects.map((p) => p.id), ['c', 'a'])
  assert.equal(r.flat[0].project.id, 'c')
  assert.equal(r.flat[r.projects.length]?.kind ?? 'none', r.pages.length ? 'page' : 'none')
  const nav = m.buildQuickResult(projects, pages, '设置')
  assert.equal(nav.projects.length, 0)
  assert.equal(nav.flat[0].kind, 'page')
  assert.equal(nav.flat[0].page.id, 'action:settings')
})

test('多关键词按空白拆分且需全部命中；无结果时 flat 为空', () => {
  assert.deepEqual(m.buildQuickResult(projects, pages, '城市 夜班').projects.map((p) => p.id), ['c'])
  assert.equal(m.buildQuickResult(projects, pages, 'zzzz不存在').flat.length, 0)
})

test('formatProjectMeta：不把合成数当版本数，时长为 0 时不编造', () => {
  assert.equal(m.formatProjectMeta(project('x', 'n', '2026-12-17T08:00:00', { compositions: 5 })), '草稿')
  assert.equal(m.formatProjectMeta(project('x', 'n', '2026-12-17T08:00:00', { stage: 'done', duration: 48.43 })), '已出片 · 48.4 秒')
})

test('formatRecentTime：刚刚 / N 分钟前 / N 小时前 / 昨天 / M/D / 旧年带年份', () => {
  const now = new Date(2026, 11, 18, 12, 0, 0).getTime()
  const at = (...a) => new Date(...a).toISOString()
  assert.equal(m.formatRecentTime(at(2026, 11, 18, 11, 59, 30), now), '刚刚')
  assert.equal(m.formatRecentTime(at(2026, 11, 18, 11, 55, 0), now), '5 分钟前')
  assert.equal(m.formatRecentTime(at(2026, 11, 18, 9, 0, 0), now), '3 小时前')
  assert.equal(m.formatRecentTime(at(2026, 11, 17, 9, 0, 0), now), '昨天')
  assert.equal(m.formatRecentTime(at(2026, 10, 3, 9, 0, 0), now), '11/3')
  assert.equal(m.formatRecentTime(at(2025, 5, 9, 9, 0, 0), now), '2025/6/9')
  assert.equal(m.formatRecentTime(at(2026, 11, 18, 12, 30, 0), now), '刚刚')
  assert.equal(m.formatRecentTime('not-a-date', now), '')
})


test('全部范围保留页面入口，项目范围可找到默认上限以外的同名结果', () => {
  const many = Array.from({ length: 14 }, (_, i) => project(String(i), '夏天', new Date(i * 60000).toISOString()))
  const all = m.buildQuickResult(many, pages, '夏天')
  assert.equal(all.projectCount, 14)
  assert.equal(all.projects.length, 8)
  assert.equal(m.buildQuickResult(many, pages, '', 'all').pages.length, 3)
  const scoped = m.buildQuickResult(many, pages, '夏天', 'projects')
  assert.equal(scoped.flat.length, 14)
  assert.equal(scoped.flat.at(-1).project.id, '0')
  assert.equal(m.buildQuickResult(many, pages, '', 'projects').pages.length, 0)
  assert.equal(m.buildQuickResult(many, pages, '', 'pages').projects.length, 0)
  assert.equal(m.buildQuickResult(many, pages, '引擎', 'pages').flat[0].page.label, '设置')
})

test('简介命中：长摘要以命中位置为中心，同时保留状态；片名命中不重复简介', () => {
  const p = project('a', '流动的城市', '2026-10-10', { tagline: '这是一次关于街头的探索，在小巷里看午后光线落在玻璃窗上的雨滴' })
  const r = m.buildQuickResult([p], pages, '城市 雨滴  草稿 雨滴')
  assert.deepEqual(r.tokens, ['城市', '雨滴', '草稿'])
  assert.match(m.quickProjectDetail(r.projects[0], r.tokens), /^….{0,4}雨滴 · 草稿$/u)
  assert.equal(m.quickProjectDetail(p, ['城市']), '草稿')
  assert.equal(m.quickProjectDetail(p, []), '草稿')
})

test('逐字高亮：特殊字符按字面处理，重叠命中合并，非连续命中分段', () => {
  assert.deepEqual(m.matchSpans('ABCabc', ['ab', 'bc']), [[0, 6]])
  assert.deepEqual(m.matchSpans('[.*] 🎬 片头', ['.*', '片']), [[1, 3], [8, 9]])
  assert.deepEqual(m.matchSpans('无匹配', ['', 'a']), [])
})
