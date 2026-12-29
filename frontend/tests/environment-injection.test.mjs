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
