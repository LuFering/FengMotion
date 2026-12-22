import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, createAssetsResource, api, readLibraryPage, legacyPage, mergeAssetPage
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ createAssetsResource } = await server.ssrLoadModule('/src/api/assets.ts'))
  api = (await server.ssrLoadModule('/src/api/index.ts')).studioHttpApi().assets
  ;({ readLibraryPage } = await server.ssrLoadModule('/src/features/assets/services/assetApiService.ts'))
  ;({ legacyPage } = await server.ssrLoadModule('/src/features/assets/model/assetPaging.ts'))
  ;({ mergeAssetPage } = await server.ssrLoadModule('/src/features/assets/hooks/useAssetLoad.ts'))
})
after(() => server.close())
const q = { scope: 'all', term: '', type: 'all', order: 'recent', page: 1 }
const record = id => ({ id, mediaType: 'doc', name: '文档 ' + id, createdAt: '2026-12-23T00:00:00Z', tags: [], refs: [] })
const mediaCounts = { video: 0, image: 0, audio: 0, font: 0, doc: 1 }

test('分页客户端校验页码、总数、媒体分面和不完整列表，失败不能降级为空库', async () => {
  const signal = new AbortController().signal
  const valid = { items: [record('one')], page: 1, total: 1, libraryTotal: 25001, mediaCounts }
  let data = valid
  const client = createAssetsResource({ get: async (path, options) => {
    assert.equal(options.signal, signal)
    assert.equal(path, '/assets')
    assert.equal(options.query.view, 'library')
    return data
  } })
  assert.equal((await client.browse(q, 80, signal)).libraryTotal, 25001)
  for (const patch of [{ items: [] }, { mediaCounts: null }, { mediaCounts: { ...mediaCounts, video: -1 } },
    { page: 2 }, { page: 1.5 }, { total: 2 }, { libraryTotal: 0 }, { libraryTotal: undefined }]) {
    data = { ...valid, ...patch }
    await assert.rejects(client.browse(q, 80, signal), /不完整/)
  }
  data = { items: valid.items, total: 1, nextCursor: null }
  assert.deepEqual(await client.browse(q, 80, signal), data)
})

test('旧服务超过 100 页也能到末项，重复游标、重复空页不能陷入循环，中断后不继续', async () => {
  const controller = new AbortController()
  const { signal } = controller
  api.browse = async () => ({ items: [record('1')], nextCursor: 'second' })
  let calls = 0
  api.list = async (_, options) => {
    assert.equal(options.signal, signal)
    calls++
    return { items: [record(String(calls + 1))], nextCursor: calls === 102 ? null : 'next-' + calls }
  }
  const page = await readLibraryPage({ ...q, page: 2 }, signal)
  assert.equal(page.total, 103)
  assert.equal(page.items.at(-1).id, '103')
  api.list = async () => ({ items: [record('2')], nextCursor: 'second' })
  await assert.rejects(readLibraryPage(q, signal), /没有前进/)
  api.list = async () => ({ items: [record('1')], nextCursor: 'different' })
  await assert.rejects(readLibraryPage(q, signal), /没有前进/)
  api.list = async () => { controller.abort(); return { items: [record('2')], nextCursor: 'third' } }
  await assert.rejects(readLibraryPage(q, signal), { name: 'AbortError' })
})

test('换页只保留勾选和详情，同 ID 使用最新数据，不泄露未选择的旧页条目', () => {
  const previous = ['one', 'two', 'three', 'four'].map(record)
  const next = [{ ...record('three'), name: '已更新' }, record('five')]
  const result = mergeAssetPage(next, previous, new Set(['one', 'three']), 'two')
  assert.deepEqual(result.map(item => item.id), ['three', 'five', 'one', 'two'])
  assert.equal(result[0].name, '已更新')
  assert.equal(mergeAssetPage(next, previous, new Set(), null), next)
})

test('兼容模式和服务端都先计算类型分面，再筛选和自然排序，搜索包含授权说明与标签', () => {
  const records = ['10', '2', '6'].map(id => ({ ...record(id), tags: ['★', '深夜'], licenseDetails: '仅内部_AB' }))
  records[2].mediaType = 'image'
  const query = { ...q, scope: 'favorites', order: 'name', term: '_ab', type: 'doc' }
  const page = legacyPage(records, query)
  assert.deepEqual(page.items.map(item => item.id), ['2', '10'])
  assert.equal(page.mediaCounts.image, 1)
  assert.equal(legacyPage(records, { ...query, term: '深夜' }).total, 2)
  assert.equal(legacyPage(records, { ...query, scope: 'tag:夜' }).total, 0)
})
