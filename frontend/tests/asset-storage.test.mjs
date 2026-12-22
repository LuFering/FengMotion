import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, assets, assetStats
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  })
  assets = (await server.ssrLoadModule('/src/api/index.ts')).studioHttpApi().assets
  ;({ assetStats } = await server.ssrLoadModule('/src/features/assets/services/assetApiService.ts'))
  assets.list = () => assert.fail('设置页不应加载素材明细')
})
after(async () => { await server?.close() })

test('设置页一次请求拿到记录数、共享原件数和大于 32 位的字节数', async () => {
  const controller = new AbortController()
  let requests = 0
  assets.facets = async ({ signal }) => {
    requests++
    assert.equal(signal, controller.signal)
    return { total: 25001, originalFiles: 20001, originalBytes: 20001 * 1048576 }
  }
  assert.deepEqual(await assetStats(controller.signal), { count: 25001, files: 20001, bytes: 20001 * 1048576 })
  assert.equal(requests, 1)
})

test('空库返回 0，旧服务未提供原文件数据时保留未知', async () => {
  assets.facets = async () => ({ total: 0, originalFiles: 0, originalBytes: 0 })
  assert.deepEqual(await assetStats(), { count: 0, files: 0, bytes: 0 })
  assets.facets = async () => ({ total: 15 })
  assert.deepEqual(await assetStats(), { count: 15, files: null, bytes: null })
})

test('不完整、范围矛盾或不安全的统计进入失败态，重试可恢复', async () => {
  for (const patch of [
    { total: -1 }, { total: 1.1 }, { originalBytes: undefined }, { originalBytes: null },
    { originalFiles: 0 }, { originalFiles: 2 }, { originalBytes: Number.MAX_SAFE_INTEGER + 1 },
    { total: 0, originalFiles: 0, originalBytes: 5 },
  ]) {
    assets.facets = async () => ({ total: 1, originalFiles: 1, originalBytes: 20, ...patch })
    await assert.rejects(assetStats(), /无效/)
  }
  assets.facets = async () => { throw new Error('暂时离线') }
  await assert.rejects(assetStats(), /暂时离线/)
  assets.facets = async () => ({ total: 1, originalFiles: 1, originalBytes: 20 })
  assert.deepEqual(await assetStats(), { count: 1, files: 1, bytes: 20 })
})
