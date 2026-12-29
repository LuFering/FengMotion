import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'

let server
let mod

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  mod = await server.ssrLoadModule('/src/api/projectEnvironments.ts')
})

after(async () => {
  await server?.close()
})

test('projectEnvironments: 类型标签、体积格式化与重点路径解析', () => {
  assert.equal(mod.environmentKindLabel('product-ui'), '产品界面')
  assert.equal(mod.environmentKindLabel('figma'), 'Figma 设计')
  assert.equal(mod.environmentKindLabel('blender'), 'Blender 3D')
  assert.equal(mod.environmentKindLabel('codebase'), '代码库')
  assert.equal(mod.environmentKindLabel('unknown'), '自定义')

  assert.equal(mod.formatEnvironmentBytes(0), '0 B')
  assert.equal(mod.formatEnvironmentBytes(512), '512 B')
  assert.equal(mod.formatEnvironmentBytes(2048), '2.0 KB')
  assert.equal(mod.formatEnvironmentBytes(1024 * 1024 * 1.5), '1.50 MB')

  assert.deepEqual(
    mod.parseIncludePaths('frontend/src/styles, frontend/src/features/workbench；\nsrc/App.tsx; '),
    ['frontend/src/styles', 'frontend/src/features/workbench', 'src/App.tsx'],
  )
})

test('projectEnvironments: HTTP 方法、路径编码与载荷契约', async () => {
  const calls = []
  const http = {
    get: async (url) => { calls.push({ m: 'GET', url }); return { items: [] } },
    post: async (url, body) => { calls.push({ m: 'POST', url, body }); return { ok: true } },
    data: async (method, url) => { calls.push({ m: method, url }); return undefined },
  }

  await mod.listProjectEnvironments(http, 'p/1')
  await mod.probeProjectEnvironment(http, 'p/1', { sourcePath: 'demo', kind: 'auto' })
  await mod.injectProjectEnvironment(http, 'p/1', { sourcePath: 'demo', kind: 'product-ui', name: 'Demo UI' })
  await mod.refreshProjectEnvironment(http, 'p/1', 'ui-123')
  await mod.captureProjectEnvironmentLive(http, 'p/1', 'ui-123', { url: 'http://127.0.0.1:5173', theme: 'dark', label: '首页' })
  await mod.removeProjectEnvironment(http, 'p/1', 'ui-123')

  assert.deepEqual(calls, [
    { m: 'GET', url: '/projects/p%2F1/environments' },
    { m: 'POST', url: '/projects/p%2F1/environments/probe', body: { sourcePath: 'demo', kind: 'auto' } },
    { m: 'POST', url: '/projects/p%2F1/environments', body: { sourcePath: 'demo', kind: 'product-ui', name: 'Demo UI' } },
    { m: 'POST', url: '/projects/p%2F1/environments/ui-123/refresh', body: {} },
    { m: 'POST', url: '/projects/p%2F1/environments/ui-123/capture', body: { url: 'http://127.0.0.1:5173', theme: 'dark', label: '首页' } },
    { m: 'DELETE', url: '/projects/p%2F1/environments/ui-123' },
  ])
})

test('声明式连拍表单限制张数、步数、等待与选择器，查询按项目和环境编码', async () => {
  const { planError, stepFor } = await server.ssrLoadModule('/src/features/bots/model/scout.ts')
  const shot = stepFor('capture')
  const steps = [shot, { action: 'click', selector: '#open' }, stepFor('theme'), stepFor('wait'), shot]
  assert.equal(planError(steps), '')
  for (const invalid of [[], [stepFor('hover'), shot], [{ action: 'wait', ms: -2 }, shot], Array(9).fill(shot),
    [...Array(12).fill(stepFor('wait')), shot]]) assert.ok(planError(invalid))
  const http = { post: (path, args) => ({ path, args }) }
  const base = '/projects/p%2F1/environments/ui-1/'
  assert.deepEqual(await mod.captureProjectEnvironmentLive(http, 'p/1', 'ui-1', { steps }), { path: base + 'capture', args: { steps } })
  for (const key of ['env_list', 'env_read', 'env_search']) {
    assert.equal((await mod.queryEnvironment(http, 'p/1', 'ui-1', key, {})).path, base + key)
  }
})

test('实拍关联只用本环境的事实与同源截图，不根据相邻次序推断上一步', async () => {
  const { captureEvidence } = await server.ssrLoadModule('/src/features/bots/model/scout.ts')
  const caps = ['a', 'b', 'c'].map(id => ({ id, domPath: id + '.json', imageStaticPath: id + '.png' }))
  const states = caps.map(c => ({ ...c, actions: [], controls: [] }))
  states[2].from = 'b'
  states[2].actions.push({ action: 'click', name: '展开' }, { action: 'theme', theme: 'dark' })
  const interactions = { envId: 'studio', authority: 'fact', states }
  const read = (id, change) => captureEvidence('studio', caps, id, { interactions: { ...interactions, ...change } })
  assert.equal(read('b').from, undefined)
  assert.equal(read('c').from, caps[1])
  assert.equal(read('').prior, states[1])
  assert.deepEqual(read('').steps, ['点击 展开', '主题 深色'])
  assert.equal(read('', { envId: 'other' }).state, undefined)
  assert.equal(read('', { authority: 'advisory' }).state, undefined)
  assert.equal(read('', { states: [{ ...states[2], domPath: 'changed' }] }).state, undefined)
  assert.equal(read('', { states: [{ ...states[2], from: 'missing' }] }).from, undefined)
  assert.equal(read('', { states: [states[2], { ...states[1], domPath: 'stale' }] }).from, undefined)
})

test('实拍元素在视口内精确命中，嵌套时优先小区域，画外和无效矩形不参与', async () => {
  const { visibleControls, pickedControl } = await server.ssrLoadModule('/src/features/bots/model/scout.ts')
  const controls = [[-50, 0, 200, 400], [20, 40, 30, 60], [110, 100, 20, 20], [5, 5, 0, 20], [5, NaN, 20, 20]]
    .map(([x, y, w, h]) => ({ rect: { x, y, w, h } }))
  const visible = visibleControls({ width: 100, height: 200 }, controls)
  assert.equal(visible.length, 2)
  assert.deepEqual(visible[0], { ...controls[0], left: 0, right: 1, top: 0, bottom: 1 })
  assert.equal(pickedControl(visible, 0.25, 0.3), 1)
  assert.equal(pickedControl(visible, 0.6, 0.3), 0)
  assert.equal(pickedControl(visible, 1, 0.3), -1)
  assert.deepEqual(visibleControls({ width: 0, height: 200 }, controls), [])
})

test('析境的实拍引用按环境保留，原有项目草稿留在默认环境，提交只清当前草稿', async () => {
  const { scoutText, updateScoutDraft } = await server.ssrLoadModule('/src/features/bots/model/scout.ts')
  const old = { values: {}, text: '原始提问' }
  assert.equal(scoutText(old, 'a', 'a'), '原始提问')
  assert.equal(scoutText(old, 'b', 'a'), '')
  const draft = updateScoutDraft(old, 'b', 'a', '引用另一张实拍')
  assert.equal(scoutText(draft, 'b', 'a'), '引用另一张实拍')
  assert.equal(scoutText(draft, 'a', 'b'), '原始提问')
  assert.deepEqual(updateScoutDraft(draft, 'b', 'a', ''), { values: { a: '原始提问' }, text: '' })
})

test('实拍键盘预览沿可见元素前后循环，空画面不伪造定位', async () => {
  const { nextControl } = await server.ssrLoadModule('/src/features/bots/model/scout.ts')
  assert.equal(nextControl(-1, 0, true), -1)
  assert.equal(nextControl(-1, 3, true), 2)
  assert.equal(nextControl(-1, 3, false), 0)
  assert.equal(nextControl(0, 3, true), 2)
  assert.equal(nextControl(2, 3, false), 0)
  assert.equal(nextControl(1, 3, false), 2)
})
