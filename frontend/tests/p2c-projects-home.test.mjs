/* 我的创作：光影年鉴（时间汇总 + 24h 片场生物钟 + 接触印相）与按需项目目录单测。 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, m, ProjectsHome, chronicle, localTime, scenes, breeze, React, renderToString
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/project/model/projectList.ts')
  ;({ ProjectsHome } = await server.ssrLoadModule('/src/features/project/ProjectsHome.tsx'))
  chronicle = await server.ssrLoadModule('/src/features/project/model/studioChronicle.ts')
  localTime = await server.ssrLoadModule('/src/features/project/model/localTimePhase.ts')
  scenes = await server.ssrLoadModule('/src/features/project/model/windowScene.ts')
  ;({ breeze } = await server.ssrLoadModule('/src/features/project/components/windowLight.ts'))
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
  project('b', { name: '城市夜景', tagline: '航拍合集', stage: 'editing', duration: 94, updatedAt: '2026-12-10T08:00:00Z' }),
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

/* ── 光影年鉴数据模型（热力光场、24h 片场生物钟、焦点选择） ────── */

test('时间汇总：真实任务聚合 16 周热力格、出片定稿标记与 24h 片场生物钟', () => {
  const now = new Date(2026, 11, 21, 22, 30, 0)
  const makeLocalIso = (dayOffset, hour) => new Date(2026, 11, 21 + dayOffset, hour, 15, 0).toISOString()
  const snaps = {
    a: {
      version: 2,
      job: null,
      size: { width: 1920, height: 1080 },
      events: [
        { createdAt: makeLocalIso(-1, 22), state: 'rendered' },
        { createdAt: makeLocalIso(-2, 23), state: 'edited' },
      ],
    },
    b: {
      version: 3,
      job: null,
      size: { width: 1080, height: 1920 },
      events: [
        { createdAt: makeLocalIso(0, 21), state: 'edited' },
        { createdAt: makeLocalIso(-1, 22), state: 'edited' },
        { createdAt: 'not-a-date', state: 'edited' },
      ],
    },
  }
  const summary = chronicle.buildChronicleSummary(P, snaps, 30, now)
  assert.equal(summary.weeks.length, 16)
  assert.equal(summary.weeks[0].length, 7)
  assert.equal(summary.totalRuns, 4, '忽略非法日期')
  assert.equal(summary.activeDays, 3)
  assert.equal(summary.activeProjectCount, 2)
  assert.equal(summary.totalDurationSeconds, 124)
  assert.equal(summary.totalFrames, 3720)
  assert.equal(summary.aspects.widescreen, 1)
  assert.equal(summary.aspects.portrait, 1)
  assert.equal(summary.circadian.enoughData, true)
  assert.equal(summary.circadian.personaTitle, '深夜剪辑型')
  const yesterday = summary.weeks.flat().find((c) => c.key === '2026-12-20')
  assert.ok(yesterday)
  assert.equal(yesterday.level, 4, '有 rendered 出片时升为 4 级定稿菱形')
  assert.equal(yesterday.renderedCount, 1)
  assert.equal(yesterday.projects.length, 2)
})

test('片场生物钟：样本不足 3 轮时安静降级，不编造导演画像', () => {
  const hours = Array.from({ length: 24 }, () => 0)
  hours[22] = 2
  const profile = chronicle.buildCircadianProfile(hours)
  assert.equal(profile.enoughData, false)
  assert.equal(profile.personaTitle, '节律形成中')
})

test('背景时段：按设备本地时钟划分晨间、白昼、黄昏与夜间', () => {
  const localDate = (hour, minute = 0) => new Date(2026, 5, 21, hour, minute)
  assert.equal(localTime.getLocalTimePhase(localDate(4, 59)), 'night')
  assert.equal(localTime.getLocalTimePhase(localDate(5)), 'dawn')
  assert.equal(localTime.getLocalTimePhase(localDate(7, 59)), 'dawn')
  assert.equal(localTime.getLocalTimePhase(localDate(8)), 'day')
  assert.equal(localTime.getLocalTimePhase(localDate(16, 29)), 'day')
  assert.equal(localTime.getLocalTimePhase(localDate(16, 30)), 'dusk')
  assert.equal(localTime.getLocalTimePhase(localDate(19, 59)), 'dusk')
  assert.equal(localTime.getLocalTimePhase(localDate(20)), 'night')
  assert.equal(localTime.getLocalTimePhase(new Date(Number.NaN)), 'night')
})

test('完整背景按本地时段切换，固定背景不受时钟与季节影响', () => {
  const date = (month, hour, minute = 0) => new Date(2026, month - 1, 20, hour, minute)
  const cases = [
    [date(12, 4, 59), 'moon'], [date(12, 5), 'mist'], [date(12, 8), 'snow'],
    [date(1, 10, 59), 'snow'], [date(2, 11), 'leaves'], [date(3, 8), 'leaves'],
    [date(6, 16, 29), 'leaves'], [date(6, 16, 30), 'rain'], [date(6, 20), 'moon'],
  ]
  for (const [now, scene] of cases) {
    assert.equal(scenes.resolveScene('auto', now), scene)
    for (const fixed of Object.keys(scenes.SCENES)) assert.equal(scenes.resolveScene(fixed, now), fixed)
  }
})

test('同一景色的投影、雾气、街灯和月光随本地日照变化', () => {
  const light = hour => localTime.getWindowLight(new Date(2026, 4, 8, hour))
  const morning = light(7)
  const noon = light(12)
  const evening = light(18)
  const night = light(23)
  assert.ok(morning.direction < noon.direction && noon.direction < evening.direction)
  assert.ok(noon.stretch < morning.stretch && noon.stretch < evening.stretch)
  assert.ok(morning.fog > noon.fog && evening.twilight > noon.twilight)
  assert.ok(noon.lamps < evening.lamps && evening.lamps < night.lamps)
  assert.equal(noon.moon, 0)
  assert.equal(night.moon, 1)
  assert.ok(light(21).direction > light(0).direction && light(0).direction > light(4).direction)
})

test('逐分钟检查固定景色的光照曲线，时段交接和午夜都连续', () => {
  let prior = localTime.getWindowLight(new Date(2026, 4, 8, 0))
  for (let minute = 1; minute <= 1440; minute++) {
    const next = localTime.getWindowLight(new Date(2026, 4, 8, 0, minute))
    for (const [key, value] of Object.entries(next)) {
      assert.ok(Math.abs(value - prior[key]) < 0.015, key + ' at ' + minute)
    }
    prior = next
  }
  assert.deepEqual(prior, localTime.getWindowLight(new Date(2026, 4, 8, 0)))
})

test('只保存单个景色标识，旧组合或无效数据回落到自动模式', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const store = memoryStorage()
  Object.defineProperty(globalThis, 'localStorage', { value: store, configurable: true })
  try {
    assert.equal(scenes.loadScene(), 'auto')
    scenes.saveScene('leaves')
    assert.equal(scenes.loadScene(), 'leaves')
    const [key] = Object.keys(store.dump())
    for (const bad of ['toString', '{"place":"woods","weather":"rain"}', 'missing']) {
      store.setItem(key, bad)
      assert.equal(scenes.loadScene(), 'auto')
    }
    for (const fixed of ['bamboo', 'water', 'blossom', 'moon']) {
      scenes.saveScene(fixed)
      const html = render()
      assert.match(html, new RegExp(`data-scene="${fixed}"`))
      assert.ok(html.includes(`data-time-phase="${localTime.getLocalTimePhase()}"`))
    }
    scenes.saveScene('auto')
    assert.equal(scenes.loadScene(), 'auto')
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  }
})

test('全部 24 小时均纳入生物钟，凌晨与午前的创作记录不会误判为全天均衡', () => {
  for (let hour = 0; hour < 24; hour++) {
    const hours = Array(24).fill(0)
    hours[hour] = 4
    assert.equal(chronicle.buildCircadianProfile(hours).peakShare, 100)
  }
})

test('画幅标注使用实际像素比例，未知尺寸不虚报方形', () => {
  assert.equal(chronicle.formatAspectLabel({ width: 2048, height: 1536 }), '4:3')
  assert.equal(chronicle.formatAspectLabel({ width: 1080, height: 1350 }), '4:5')
  assert.equal(chronicle.formatAspectLabel({ width: 1080, height: 1920 }), '9:16')
  assert.equal(chronicle.formatAspectLabel({ width: NaN, height: 1080 }), '')
  assert.equal(chronicle.classifyAspect({ width: 1200, height: 1199 }), 'widescreen')
})

test('热力图月份与周列对齐，月末的短列不挤走下月标签', () => {
  for (let day = 0; day < 366; day++) {
    const summary = chronicle.buildChronicleSummary([], {}, 90, new Date(2026, 0, 1 + day))
    for (const { col, label } of summary.monthMarks) {
      assert.equal(Number.parseInt(label, 10), summary.weeks[col][0].date.getMonth() + 1)
      if (col > 0) assert.notEqual(summary.weeks[col - 1][0].date.getMonth(), summary.weeks[col][0].date.getMonth())
    }
  }
})

test('焦点选片：优先当前打开项目，其次活跃任务、最近制作未完成项，最后回落最近更新', () => {
  assert.equal(chronicle.pickFocusProject(P, {}, 'a')?.id, 'a')
  assert.equal(
    chronicle.pickFocusProject(P, { b: { version: 3, job: { state: 'running' }, events: [] } })?.id,
    'b',
  )
  assert.equal(chronicle.pickFocusProject(P, {})?.id, 'c', '无事件时回落最近更新')
})

/* ── 源码契约与双模式 SSR ─────────────────────────────────────── */

test('侧栏和项目页共用命名入口，确认时由 App 同步互斥', () => {
  const app = src('app/App.tsx')
  assert.match(app, /onNewProject=\{openNewProject\}/)
  assert.match(app, /onCreate=\{openNewProject\}/)
  assert.match(app, /creationGate\.tryAcquire\(\)/)
  assert.match(app, /creationGate\.release\(\)/)
  assert.match(tsx, /onClick=\{onCreate\}/)
  assert.match(tsx, /清空搜索/)
  assert.match(tsx, /重置筛选/)
  assert.match(tsx, /setFilter\('all'\)/)
})

const render = (props = {}) => renderToString(React.createElement(ProjectsHome, {
  projects: P, loading: false, error: null, onRefresh() {}, onCreate() {}, onOpen() {}, ...props,
}))

function assertButtons(html) {
  let depth = 0
  for (const tag of html.matchAll(/<(\/?)button\b/g)) {
    depth += tag[1] ? -1 : 1
    assert.ok(depth === 0 || depth === 1, '按钮必须独立且闭合')
  }
  assert.equal(depth, 0)
}

test('默认时光汇总模式：渲染光场热力图、24h 片场生物钟、手头这部、接触印相与近期脉络', () => {
  const html = render({ onRename: async () => {}, onArchive: async () => {}, onPurge: async () => {} })
  assertButtons(html)
  assert.match(html, /data-mode="chronicle"/)
  assert.match(html, /data-time-phase="(?:dawn|day|dusk|night)"/)
  assert.match(html, /data-local-time-zone="[^"]+"/)
  assert.equal((html.match(/<canvas class="pj-leaf-shadow"/g) ?? []).length, 1)
  assert.match(html, /aria-label="创作时间汇总"/)
  assert.match(html, /aria-label="近 16 周创作热力光场"/)
  assert.match(html, /aria-label="24 小时片场生物钟"/)
  assert.equal((html.match(/class="pj-cell"[^>]*tabindex="0"/gi) ?? []).length, 1)
  assert.match(html, /aria-label="手头作品"/)
  assert.match(html, /aria-label="近期定格接触印相"/)
  assert.match(html, /aria-label="近期创作脉络"/)
  assert.match(html, /目录管理 · (?:<!-- -->)?3/)
  assert.equal((html.match(/新建项目/g) || []).length, 1)
})

test('风动投影：枝条有相位差，帧间连续，固定时间可复现', () => {
  const frame = (time) => [1, 3, 5, 7].map(seed => breeze(time, seed))
  const origin = frame(0)
  assert.deepEqual(origin, frame(0))
  assert.equal(new Set(origin).size, 4)
  assert.notDeepEqual(origin, frame(0.7))
  for (const t of [0, 1, 10, 1e5]) {
    const sample = frame(t)
    const next = frame(t + 1 / 30)
    assert.ok(sample.every((value, i) => Math.abs(value) < 1.4 && Math.abs(next[i] - value) < 0.1))
  }
})

test('实时背景与问候共用本地时间，装饰不拦截操作，减弱动效时不启动绘制循环', () => {
  assert.match(render(), /class="pj-ambient-sticky" aria-hidden="true"/)
  assert.match(css, /\.pj-ambient-sticky\s*\{[^}]*pointer-events: none/)
  assert.match(tsx, /<ChronicleAmbientBackdrop now=\{now\}/)
  assert.match(tsx, /buildGreetingTitle\(now, projects\.length\)/)
  const backdrop = src('features/project/components/ChronicleAmbientBackdrop.tsx')
  assert.match(backdrop, /useReducedMotion\(\)/)
  assert.match(backdrop, /if \(!reduced\) frame = requestAnimationFrame/)
  assert.match(backdrop, /cancelAnimationFrame\(frame\)/)
  assert.doesNotMatch(css, /ink-lake\.webp|pj-silk/)
  assert.match(css, /:is\(\.pj-board, \.pj-focus\)[^}]*var\(--pj-glass\)/)
  assert.doesNotMatch(tsx, /pj-meteor|pj-starfield/)
  assert.doesNotMatch(tsx, /pj-lens-glow|pj-orbit-slow|pj-ambient-grid|pj-ribbon-pulse/)
  assert.match(render(), /aria-label="切换背景：/)
  assert.match(render(), /data-scene="(?:mist|leaves|bamboo|water|blossom|rain|snow|moon)"/)
  assert.doesNotMatch(render(), /data-weather=|data-place=/)
  assert.match(tsx, /window\.setInterval\(syncLocalTime, 60_000\)/)
  assert.match(tsx, /addEventListener\('visibilitychange', syncLocalTime\)/)
})

test('嵌入态目录模式：按钮独立且完整保留搜索、筛选、排序与画廊/列表工具', () => {
  const html = render({ embedded: true, onRename: async () => {}, onArchive: async () => {}, onPurge: async () => {} })
  assertButtons(html)
  assert.match(html, /data-mode="directory"/)
  assert.doesNotMatch(html, /pj-ambient/)
  assert.match(html, /<h1>全部项目<\/h1>/)
  assert.match(html, /data-view="gallery"/)
  for (const p of P) {
    assert.equal(html.split(`aria-label="打开项目：${p.name}（进入工作台）"`).length, 2)
    assert.equal(html.split(`aria-label="更多操作：${p.name}"`).length, 2)
  }
  for (const label of ['项目排序：最近更新', '项目展示方式', '画廊视图', '列表视图', '搜索项目', '刷新项目']) {
    assert.ok(html.includes(`aria-label="${label}"`), label)
  }
  assert.ok(html.includes('aria-label="筛选项目：全部项目"'))
  assert.ok(html.includes('aria-keyshortcuts="/"'))
})

test('真实封面优先，无图用取景框片名板，零时长不显示，时长进位正确', () => {
  const html = render({ embedded: true, projects: [{ ...P[0], cover: '/actual.webp', duration: 59.999 }, ...P.slice(1)] })
  assert.equal((html.match(/<img /g) || []).length, 1)
  assert.match(html, /src="\/actual.webp"/)
  assert.match(html, /class="pj-vf"/)
  assert.match(html, /class="pj-duration">1:00</)
})

test('零项目只有一个建项入口，不展示空统计、虚假作品或目录筛选', () => {
  const empty = render({ projects: [] })
  assert.match(empty, /data-mode="chronicle"/)
  assert.match(empty, /开始你的第一部作品/)
  assert.match(empty, /进入工作台写下你的想法/)
  assert.doesNotMatch(empty, /创作时间汇总|创作光场|画幅与阶段/)
  assert.equal((empty.match(/新建项目/g) || []).length, 1)
  assert.doesNotMatch(empty, /还没有项目|没有匹配|重置筛选|搜索项目|手头作品|近期创作脉络|目录管理/)
  const embedded = render({ projects: [], embedded: true })
  assert.match(embedded, /新建的项目会显示在这里/)
  assert.doesNotMatch(embedded, /没有匹配|创作时间汇总/)
})

test('单部草稿只显示一次作品，概览按需打开，已有成片时保留双栏', () => {
  const draft = render({ projects: [project('only')] })
  assert.match(draft, /aria-label="手头作品"/)
  assert.match(draft, /class="pj-dashboard" data-panel="works"/)
  assert.doesNotMatch(draft, /近期创作脉络|data-split=/)
  assert.match(render(), /class="pj-dashboard" data-panel="works" data-split="true"/)
})

test('首次加载与读取错误可区分，刷新失败仍可打开原项目', () => {
  const loading = render({ projects: [], loading: true })
  assert.match(loading, /aria-label="正在读取项目"/)
  assert.doesNotMatch(loading, /还没有项目|没有匹配|创作时间汇总/)
  const error = render({ projects: [], error: '读取失败' })
  assert.match(error, /role="alert".*项目列表读取失败.*读取失败.*重试/)
  assert.doesNotMatch(error, /还没有项目|没有匹配|创作时间汇总/)
  const refreshFail = render({ error: '读取失败' })
  assert.match(refreshFail, /刷新项目失败/)
  assert.match(refreshFail, /耳机宣传/)
})

test('状态用统一图标和文字，颜色严格取自项目主题 token，零硬编码十六进制色值', () => {
  assert.match(render(), /读取中…/)
  assert.ok(tsx.includes('STATUS_ICONS[STATUS_ICON_KEY[status.tone]]'))
  assert.ok(css.includes('var(--acc-fg,'))
  assert.ok(css.includes('@container catalogue'))
  assert.doesNotMatch(css, /#[0-9a-f]{6}\b/i)
})
