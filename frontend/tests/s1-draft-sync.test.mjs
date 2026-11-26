import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 草稿存储会写 localStorage，测试里用内存版代替 */
const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)) },
  removeItem: (k) => { mem.delete(k) },
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size },
}

let server
let sync
let store

before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  sync = await server.ssrLoadModule('/src/features/chat/model/draft/draftSync.ts')
  store = await server.ssrLoadModule('/src/features/chat/model/draft/draftStore.ts')
})

after(async () => { await server?.close() })

const att = (name, fileId) => ({ name, size: 8, kind: 'image', fileId, uploadId: `u-${name}` })
const target = (projectId, sessionId) => ({ key: store.draftKey(projectId, sessionId), projectId, sessionId })
const stored = (p, s) => () => store.getSessionDraft(p, s).attachments
/** 模拟对话输入框的回写：附件只写回它自己所属的草稿 */
const writeBack = (box) => { if (box.key) store.setSessionDraft(box.projectId, box.sessionId, { attachments: box.list }) }
const persisted = (p, s) => JSON.parse(localStorage.getItem(`fengmotion:session-draft:v1:${store.draftKey(p, s)}`) ?? 'null')

test('draftForKey：键先变、草稿还没到时，按新键当场读取，不返回上一会话的草稿', () => {
  store.setSessionDraft('pa', 'sa', { text: 'A 的文字', attachments: [att('a.png', 'f-a')] })
  const heldA = { key: store.draftKey('pa', 'sa'), draft: store.getSessionDraft('pa', 'sa') }
  const keyB = store.draftKey('pb', 'sb')
  const shown = sync.draftForKey(heldA, keyB, () => store.getSessionDraft('pb', 'sb'))
  assert.equal(shown.text, '')
  assert.deepEqual(shown.attachments, [])
  /* 键一致时原样用持有的草稿 */
  assert.equal(sync.draftForKey(heldA, heldA.key, () => { throw new Error('不该读') }), heldA.draft)
})

test('P0 复现时序：A 挂附件 → 切 B（不输入）→ 切回 A，零串台、A 不被空数组覆盖', () => {
  const A = target('p-a', 's-a1')
  const B = target('p-b', 's-b1')
  /* A 挂了一个已上传的附件 */
  let box = { ...A, list: [att('a.png', 'f-1')] }
  writeBack(box)
  assert.deepEqual(persisted('p-a', 's-a1').attachments.map((x) => x.fileId), ['f-1'])

  /* 切到 B 的第一帧：键已是 B，界面状态还拿着 A 的列表 */
  box = sync.resolveAttachmentBox(box, B, stored('p-b', 's-b1'))
  assert.equal(box.key, B.key)
  assert.deepEqual(box.list, [], 'B 不得显示 A 的附件')
  writeBack(box)
  assert.deepEqual(store.getSessionDraft('p-b', 's-b1').attachments, [])
  assert.deepEqual(store.getSessionDraft('p-a', 's-a1').attachments.map((x) => x.fileId), ['f-1'], '切走不得改动 A')

  /* 切回 A 的第一帧：键已是 A，界面状态还拿着 B 的空列表 */
  box = sync.resolveAttachmentBox(box, A, stored('p-a', 's-a1'))
  assert.deepEqual(box.list.map((x) => x.fileId), ['f-1'], '切回 A 附件仍在')
  writeBack(box)
  assert.deepEqual(persisted('p-a', 's-a1').attachments.map((x) => x.fileId), ['f-1'], 'A 的持久化草稿不得被写成空数组')
  assert.equal(persisted('p-b', 's-b1'), null, 'B 没有任何草稿内容，不应留下持久化记录')
})

test('两会话各有文字与附件，来回切换多次互不串台', () => {
  const A = target('p-a2', 's-a2')
  const B = target('p-b2', 's-b2')
  store.setSessionDraft('p-a2', 's-a2', { text: 'A 草稿', attachments: [att('a.png', 'fa')] })
  store.setSessionDraft('p-b2', 's-b2', { text: 'B 草稿', attachments: [att('b.png', 'fb')] })
  let box = { ...A, list: store.getSessionDraft('p-a2', 's-a2').attachments }
  for (let i = 0; i < 4; i++) {
    const to = i % 2 === 0 ? B : A
    box = sync.resolveAttachmentBox(box, to, stored(to.projectId, to.sessionId))
    writeBack(box)
    assert.deepEqual(box.list.map((x) => x.fileId), [to === A ? 'fa' : 'fb'])
  }
  assert.deepEqual(store.getSessionDraft('p-a2', 's-a2').attachments.map((x) => x.fileId), ['fa'])
  assert.deepEqual(store.getSessionDraft('p-b2', 's-b2').attachments.map((x) => x.fileId), ['fb'])
  assert.equal(store.getSessionDraft('p-a2', 's-a2').text, 'A 草稿')
  assert.equal(store.getSessionDraft('p-b2', 's-b2').text, 'B 草稿')
})

test('同键重跑（StrictMode 重挂载）原样保留，首页交接的附件不被存储里的旧值冲掉', () => {
  const T = target('p-h', 's-h')
  const handed = { ...T, list: [{ name: 'home.png', size: 8, kind: 'image', uploadId: 'u-home', uploading: true }] }
  const again = sync.resolveAttachmentBox(handed, T, () => { throw new Error('同键不该读存储') })
  assert.equal(again, handed)
})

test('项目刚解析出来（__global__:s → p:s）是同一会话：交接附件跟到正式键上', () => {
  const early = target(null, 's-new')
  const resolved = target('p-new', 's-new')
  assert.equal(sync.isProjectResolution(early.key, resolved.key), true)
  const box = sync.resolveAttachmentBox({ ...early, list: [att('home.png', undefined)] }, resolved, stored('p-new', 's-new'))
  assert.equal(box.key, resolved.key)
  assert.deepEqual(box.list.map((x) => x.name), ['home.png'])
  /* 换了会话（session 不同）或从正式键退回都不算 */
  assert.equal(sync.isProjectResolution(early.key, store.draftKey('p-new', 's-other')), false)
  assert.equal(sync.isProjectResolution(resolved.key, early.key), false)
  assert.equal(sync.isProjectResolution(store.draftKey(null, null), store.draftKey('p', null)), false)
})

test('归属判断：上传结果回来时只认发起上传的那份草稿', () => {
  const a = store.draftKey('p-a', 's-a1')
  assert.equal(sync.sameAttachmentOwner(a, a), true)
  assert.equal(sync.sameAttachmentOwner(a, store.draftKey('p-b', 's-b1')), false)
  assert.equal(sync.sameAttachmentOwner(store.draftKey(null, 's-a1'), a), true)
})

test('applyListUpdate 支持值与更新函数两种写法', () => {
  assert.deepEqual(sync.applyListUpdate([1], [0]), [1])
  assert.deepEqual(sync.applyListUpdate((prev) => [...prev, 2], [1]), [1, 2])
})
