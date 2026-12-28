import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const rows = new Map()
const reads = new Map()
let writes = 0
let server, store, cache, persistence
const dir = '/src/features/chat/model/draft/'
const image = letter => 'data:image/jpeg;base64,' + letter.repeat(9500)
const images = { a: image('A'), b: image('B') }

before(async () => {
  globalThis.localStorage = Object.create({
    getItem(key) { return this[key] ?? null },
    setItem(key, value) { this[key] = String(value) },
    removeItem(key) { delete this[key] },
  })
  // 将读取停在事务返回前，让测试精确控制用户操作与旧截图返回的顺序。
  globalThis.indexedDB = {
    read(key) {
      const row = structuredClone(rows.get(key))
      return new Promise(resolve => reads.set(key, () => resolve(row)))
    },
    async write(key, row) { writes++; rows.set(key, structuredClone(row)) },
    async remove(key) { rows.delete(key) },
    async clear(matches, skipKey) {
      for (const key of rows.keys()) if ((!matches || matches(key)) && key !== skipKey) rows.delete(key)
    },
  }
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'silent',
    plugins: [{
      name: 'delayed-draft-image-db', enforce: 'pre',
      resolveId(id) { if (id.endsWith('/draftImageDb')) return '\0test:draft-images' },
      load(id) {
        if (id !== '\0test:draft-images') return
        return 'export const {read:readDraftImages, write:writeDraftImages, remove:deleteDraftImages, clear:clearDraftImages} = globalThis.indexedDB'
      },
    }],
  })
  store = await server.ssrLoadModule(dir + 'draftStore.ts')
  persistence = await server.ssrLoadModule(dir + 'draftPersistence.ts')
  cache = await server.ssrLoadModule(dir + 'draftImages.ts')
})
after(async () => {
  await server?.close()
  delete globalThis.localStorage
  delete globalThis.indexedDB
})

function save(sid, project = 'p', frames = images) {
  const key = store.draftKey(project, sid)
  const region = id => ({
    id, capture: { kind: 'region', source: 'film', atMs: 500 }, timeSeconds: 0.5,
    bbox: { x: id === 'a' ? 0 : 0.5, y: 0, w: 0.5, h: 1 },
    source: { projectId: project, visualId: 'film', revision: 2 },
  })
  const targetSnapshot = {
    timelineNotes: { entries: [region('a'), { id: 'range' }, region('b')], sourceHash: 'hash' },
    noteImages: frames, previewImage: frames.b, version: 2,
  }
  persistence.persistDraft(key, {
    text: '原文', targetSnapshot, attachments: [], pendingSubmission: { idempotencyKey: 'retry', targetSnapshot },
  })
  return { key, storage: persistence.STORAGE_PREFIX + key, targetSnapshot }
}

async function finish(key) {
  reads.get(key)()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(cache.isRestoringDraftImages(key), false)
}

test('大图单独保存，恢复不覆盖新正文或附件、不推进版本，发送失败可复用截图', async () => {
  const sid = 'restore'
  const { key, storage } = save(sid)
  const saved = JSON.parse(localStorage[storage])
  assert.ok(saved.imageToken)
  assert.doesNotMatch(localStorage[storage], /data:image/)
  assert.equal(saved.pendingSubmission.idempotencyKey, 'retry')
  const count = writes
  assert.equal(store.getSessionDraft('p', sid).targetSnapshot.noteImages, undefined)
  assert.ok(cache.isRestoringDraftImages(key))
  store.flushSessionDraftText('p', sid, '新文')
  store.setSessionDraft('p', sid, { attachments: [{ fileId: 'file1', name: '图' }] })
  const versions = store.currentFieldVersions('p', sid)
  await finish(key)
  const draft = store.getSessionDraft('p', sid)
  assert.equal(draft.text, '新文')
  assert.equal(draft.attachments[0].fileId, 'file1')
  assert.deepEqual(draft.targetSnapshot.noteImages, images)
  assert.equal(draft.targetSnapshot.previewImage, images.b)
  assert.deepEqual(store.currentFieldVersions('p', sid), versions)
  assert.ok(store.clearDraftForAutoSendIfUnedited('p', sid, { text: '新文', textVersion: versions.text }, { keepTargetSnapshot: true }))
  assert.ok(store.restoreDraftTextIfUnedited('p', sid, '新文', store.currentFieldVersions('p', sid).text))
  assert.equal(JSON.parse(localStorage[storage]).imageToken, saved.imageToken)
  assert.equal(writes, count)
  assert.deepEqual(rows.get(key).images, images)
})

test('读图期间同一位置重新截帧，旧图迟到也不能替换新图，删除后只留选中区域', async () => {
  const sid = 'replace'
  const { key, targetSnapshot } = save(sid)
  store.getSessionDraft('p', sid)
  const next = { ...targetSnapshot, noteImages: { ...images, b: image('C') }, previewImage: image('C') }
  store.setSessionDraft('p', sid, { targetSnapshot: next })
  await finish(key)
  assert.equal(store.getSessionDraft('p', sid).targetSnapshot.previewImage, image('C'))
  store.setSessionDraft('p', sid, { targetSnapshot: {
    ...next, timelineNotes: { ...next.timelineNotes, entries: next.timelineNotes.entries.slice(1) },
  } })
  assert.deepEqual(rows.get(key).images, { b: image('C') })
  store.setSessionDraft('p', sid, { targetSnapshot: null })
  assert.equal(rows.has(key), false)
})

test('缺图、来源或位置变化、旧会话记录均不回填', async () => {
  for (const sid of ['missing', 'hash', 'bbox', 'session', 'token']) {
    const { key, storage } = save(sid)
    const draft = JSON.parse(localStorage[storage])
    if (sid === 'missing') rows.delete(key)
    if (sid === 'hash') draft.targetSnapshot.timelineNotes.sourceHash = 'other'
    if (sid === 'bbox') draft.targetSnapshot.timelineNotes.entries[0].bbox.x = 0.2
    if (sid === 'session') rows.set(key, rows.get(save('other').key))
    if (sid === 'token') draft.imageToken = 'old'
    localStorage.setItem(storage, JSON.stringify(draft))
    store.getSessionDraft('p', sid)
    await finish(key)
    const restored = store.getSessionDraft('p', sid)
    assert.equal(restored.text, '原文')
    assert.equal(restored.targetSnapshot.noteImages, undefined)
  }
})

test('原有小图内联草稿与禁用 IndexedDB 时的纯文字、目标恢复', () => {
  const small = { a: image('A').slice(0, 100), b: image('B').slice(0, 100) }
  const { key } = save('small', 'p', small)
  assert.equal(rows.has(key), false)
  assert.deepEqual(store.getSessionDraft('p', 'small').targetSnapshot.noteImages, small)
  const db = globalThis.indexedDB
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('blocked') } })
    save('blocked')
    const draft = store.getSessionDraft('p', 'blocked')
    assert.equal(draft.text, '原文')
    assert.equal(draft.targetSnapshot.timelineNotes.entries.length, 3)
    assert.equal(draft.targetSnapshot.noteImages, undefined)
  } finally {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: db })
  }
})

test('清空会话、按项目清理和设置全清均作废未完成的读图，项目名前缀不串用', async () => {
  const a = save('discard', 'proj'), b = save('stay', 'proj:other'), c = save('remove', 'proj')
  const orphan = save('orphan', 'proj')
  localStorage.removeItem(orphan.storage)
  store.getSessionDraft('proj', 'discard')
  store.getSessionDraft('proj:other', 'stay')
  store.getSessionDraft('proj', 'remove')
  store.clearSessionDraft('proj', 'discard')
  await finish(a.key)
  assert.equal(rows.has(a.key), false)
  assert.equal(store.getSessionDraft('proj', 'discard').targetSnapshot, null)
  assert.equal(await store.clearCachedDrafts('proj'), 1)
  assert.equal(rows.has(orphan.key), false)
  await finish(c.key)
  assert.equal(rows.has(c.key), false)
  assert.ok(rows.has(b.key))
  assert.ok(localStorage[b.storage])
  await store.clearCachedDrafts()
  await finish(b.key)
  assert.equal(store.getSessionDraft('proj:other', 'stay').targetSnapshot, null)
  assert.equal(rows.size, 0)
  assert.equal(Object.keys(localStorage).length, 0)
})

test('按项目清理时图片库不可用，仍会清理文字并告知调用方', async () => {
  const { storage } = save('delete', 'inaccessible')
  const db = globalThis.indexedDB
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('blocked') } })
    await assert.rejects(store.clearCachedDrafts('inaccessible'), /无法访问本机批注截图数据库/)
    assert.equal(localStorage[storage], undefined)
  } finally {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: db })
  }
})

test('设置全量清理遇到 IndexedDB 属性访问失败也会报告失败', async () => {
  const { storage } = save('all-inaccessible', 'any-project')
  const db = globalThis.indexedDB
  try {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw new Error('blocked') } })
    await assert.rejects(store.clearCachedDrafts(), /无法访问本机批注截图数据库/)
    assert.equal(localStorage[storage], undefined)
  } finally {
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: db })
  }
})

test('改选期间文字存储写满，旧截图也不能回填到新位置', async t => {
  const sid = 'quota'
  const { key, storage } = save(sid)
  const { targetSnapshot } = store.getSessionDraft('p', sid)
  const original = localStorage[storage]
  t.mock.method(console, 'warn', () => {})
  const blocked = t.mock.method(localStorage, 'setItem', () => { throw new Error('quota') })
  store.setSessionDraft('p', sid, { targetSnapshot: {
    ...targetSnapshot, timelineNotes: { ...targetSnapshot.timelineNotes, sourceHash: 'changed' },
  } })
  blocked.mock.restore()
  await finish(key)
  assert.equal(store.getSessionDraft('p', sid).targetSnapshot.noteImages, undefined)
  assert.equal(localStorage[storage], original)
})

test('设置清理遇到文字删除失败仍清空图片，且不会报告成功', async t => {
  const { storage } = save('failed-clear')
  const blocked = t.mock.method(localStorage, 'removeItem', () => { throw new Error('blocked') })
  await assert.rejects(store.clearCachedDrafts(), /无法清理/)
  blocked.mock.restore()
  assert.ok(localStorage[storage])
  assert.equal(rows.size, 0)
})

test('临时预览切换会保留工作稿批注，并撤下普通失效帧', async () => {
  const { key, storage } = save('live-late')
  const serializable = JSON.parse(localStorage[storage])
  assert.equal(serializable.targetSnapshot.noteImages, undefined)
  assert.equal(serializable.imageToken != null, true)
  assert.equal(rows.get(key).images.b, image('B'))
  assert.equal(serializable.targetSnapshot.timelineNotes.entries[2].capture.kind, 'region')

  const sourceModule = await server.ssrLoadModule('/src/features/workbench/model/draftReferences.ts')
  const ref = { id: 'frame', role: 'target', kind: 'preview', source: { projectId: 'p', visualId: 'worktree:p' } }
  assert.equal(sourceModule.isTransientPreviewTarget(ref, { timelineNotes: { entries: [ref] } }), false)
  assert.equal(sourceModule.isTransientPreviewTarget(ref, null), true)
})

test('成片信息晚到不会移除实时批注或片段，普通失效帧仍会撤下', async () => {
  const { isTransientPreviewTarget } = await server.ssrLoadModule('/src/features/workbench/model/draftReferences.ts')
  const ref = { id: 'frame', role: 'target', kind: 'preview', source: { projectId: 'p', visualId: 'worktree:p' } }
  assert.equal(isTransientPreviewTarget(ref, { timelineNotes: { entries: [ref] } }), false)
  assert.equal(isTransientPreviewTarget({ ...ref, id: 'clip:abc' }, null), false)
  assert.equal(isTransientPreviewTarget({ ...ref, role: 'context' }, null), false)
  assert.equal(isTransientPreviewTarget(ref, { references: [ref] }), true)
})
