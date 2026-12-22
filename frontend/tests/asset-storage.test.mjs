import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, assets, assetStats, pendingLibraryAssets, ApiError
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  })
  const api = await server.ssrLoadModule('/src/api/index.ts')
  assets = api.studioHttpApi().assets
  ApiError = api.ApiError
  ;({ assetStats, pendingLibraryAssets } = await server.ssrLoadModule('/src/features/assets/services/assetApiService.ts'))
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

const record = id => ({ id, name: id + '.png', mediaType: 'image', availability: 'enabled', processingStatus: 'ready' })

test('待发送按 ID 去重，缺失与停用分开，不查全库或空清单', async () => {
  const controller = new AbortController()
  let requests = 0
  assets.batchGet = async (ids, { signal }) => {
    requests++
    assert.deepEqual(ids, ['late', 'deleted', 'disabled'])
    assert.equal(signal, controller.signal)
    return [record('late'), { ...record('disabled'), availability: 'disabled' }]
  }
  assert.deepEqual(await pendingLibraryAssets([], controller.signal), [])
  const items = await pendingLibraryAssets(['late', 'deleted', 'disabled', 'late'], controller.signal)
  assert.deepEqual(items.map(item => [item.id, item.availability]), [['late', 'enabled'], ['disabled', 'disabled']])
  assert.equal(requests, 1)
})

test('旧服务仅查询清单内的素材，只有明确的 404 才算缺失', async () => {
  const controller = new AbortController()
  const calls = []
  assets.batchGet = async () => { throw ApiError.fromResponse(405, {}, null) }
  assets.get = async (id, { signal }) => {
    calls.push(id)
    assert.equal(signal, controller.signal)
    if (id === 'gone') throw ApiError.fromResponse(404, {}, null)
    if (id === 'offline') throw ApiError.network()
    if (id === 'cancel') controller.abort()
    return record(id)
  }
  const result = await pendingLibraryAssets(['a', 'gone', 'b'], controller.signal)
  assert.deepEqual(result.map(item => item.id), ['a', 'b'])
  await assert.rejects(pendingLibraryAssets(['offline'], controller.signal), ApiError)
  await assert.rejects(pendingLibraryAssets(['cancel', 'later'], controller.signal), { name: 'AbortError' })
  assert.deepEqual(calls, ['a', 'gone', 'b', 'offline', 'cancel'])
})

test('批量读取失败、返回其他 ID、重复或未知状态都不能假装条目可用', async () => {
  const { signal } = new AbortController()
  assets.get = () => assert.fail('异常响应不能切到逐条查询')
  assets.batchGet = async () => { throw ApiError.fromResponse(503, {}, null) }
  await assert.rejects(pendingLibraryAssets(['a'], signal), { httpStatus: 503 })
  for (const items of [[record('b')], [record('a'), record('a')], [{ ...record('a'), processingStatus: 'new' }], [{ ...record('a'), availability: 'new' }]]) {
    assets.batchGet = async () => items
    await assert.rejects(pendingLibraryAssets(['a'], signal), ApiError)
  }
})
