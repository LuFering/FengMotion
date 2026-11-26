import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R2-D：对话 / 首页的时序与边界回归。全部纯函数或 SSR 渲染，不发任何网络请求。 */

const mem = new Map()
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)) },
  removeItem: (k) => { mem.delete(k) },
  key: (i) => [...mem.keys()][i] ?? null,
  get length() { return mem.size },
}

/* 记录被回收的 object URL（Node 自带 URL.revokeObjectURL，这里替换成记录器） */
const revoked = []
URL.revokeObjectURL = (url) => { revoked.push(url) }

let server, sync, store, ime, entry, meta, attachView, React, ReactDOMServer

before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  sync = await server.ssrLoadModule('/src/features/chat/model/draft/draftSync.ts')
  store = await server.ssrLoadModule('/src/features/chat/model/draft/draftStore.ts')
  ime = await server.ssrLoadModule('/src/features/chat/model/imeEnter.ts')
  entry = await server.ssrLoadModule('/src/features/creation/services/creationEntry.ts')
  meta = await server.ssrLoadModule('/src/features/chat/hooks/sessions/useSessionMeta.ts')
  attachView = await server.ssrLoadModule('/src/features/chat/components/ComposerAttachments.tsx')
  /* react 是 CJS 包：与 assistant-turn.test.mjs 一致，用原生 import，不经 vite 转换 */
  React = await import('react')
  ReactDOMServer = await import('react-dom/server')
})
after(async () => { await server?.close() })

/* ── 草稿：会话切换时序（键先变、草稿后到） ── */

test('键先变、草稿后到：按新键当场读取，不沿用上一会话的草稿', () => {
  store.setSessionDraft('p', 'a', { text: 'A 的草稿' })
  store.setSessionDraft('p', 'b', { text: 'B 的草稿' })
  const held = { key: store.draftKey('p', 'a'), draft: store.getSessionDraft('p', 'a') }
  const shown = sync.draftForKey(held, store.draftKey('p', 'b'), () => store.getSessionDraft('p', 'b'))
  assert.equal(shown.text, 'B 的草稿')
  /* 旧会话那份不被新会话的值覆盖 */
  assert.equal(store.getSessionDraft('p', 'a').text, 'A 的草稿')
})

test('切换那一帧附件不串台：新键读存储，旧键的列表留在旧草稿里', () => {
  const a1 = { name: 'a.png', size: 1, kind: 'image', uploadId: 'ua' }
  store.setSessionDraft('p', 'c', { attachments: [a1] })
  store.setSessionDraft('p', 'd', { attachments: [] })
  const held = { key: store.draftKey('p', 'c'), projectId: 'p', sessionId: 'c', list: [a1] }
  const target = { key: store.draftKey('p', 'd'), projectId: 'p', sessionId: 'd' }
  const box = sync.resolveAttachmentBox(held, target, () => store.getSessionDraft('p', 'd').attachments)
  assert.deepEqual(box.list, [])
  assert.equal(box.key, target.key)
  assert.equal(store.getSessionDraft('p', 'c').attachments.length, 1)
})

test('草稿后到（同键）时原样保留持有值，不被存储里的旧值冲掉', () => {
  const held = { key: store.draftKey('p', 'e'), projectId: 'p', sessionId: 'e', list: [{ name: 'x', size: 1, kind: 'file' }] }
  const box = sync.resolveAttachmentBox(held, { key: held.key, projectId: 'p', sessionId: 'e' }, () => [])
  assert.equal(box, held)
})

/* ── 首页 / 空态入口：连点只创建一次 ── */

test('prepareCreationEntry 包成单飞后连点只建一个项目、一条会话', async () => {
  let projects = 0, sessions = 0
  let resolveProject
  const deps = {
    createProject: () => { projects += 1; return new Promise((r) => { resolveProject = () => r({ id: 'p1' }) }) },
    createSession: async ({ projectId }) => { sessions += 1; return { session: { id: 's1', projectId, origin: 'server' }, error: null } },
  }
  const start = entry.singleFlightEntry(() => entry.prepareCreationEntry({ projectId: null, title: '需求' }, deps))
  const first = start()
  const second = start()
  assert.equal(first, second)
  resolveProject()
  const [r1, r2] = await Promise.all([first, second])
  assert.deepEqual(r1, { projectId: 'p1', sessionId: 's1' })
  assert.deepEqual(r2, r1)
  assert.equal(projects, 1)
  assert.equal(sessions, 1)
})

test('单飞失败后放行重试（不会永久卡住）', async () => {
  let calls = 0
  const run = entry.singleFlightEntry(async () => { calls += 1; if (calls === 1) throw new Error('连接失败'); return 'ok' })
  await assert.rejects(run(), /连接失败/)
  assert.equal(await run(), 'ok')
  assert.equal(calls, 2)
})

/* ── IME 回车与 Shift+Enter ── */

const enter = (extra = {}) => ({ key: 'Enter', keyCode: 13, ...extra })

test('组字中、keyCode 229、组字刚结束的余波 Enter 都不发送', () => {
  assert.equal(ime.isSubmitEnter(enter({ isComposing: true }), false, null, 1000), false)
  assert.equal(ime.isSubmitEnter(enter(), true, null, 1000), false)
  assert.equal(ime.isSubmitEnter(enter({ keyCode: 229 }), false, null, 1000), false)
  assert.equal(ime.isSubmitEnter(enter(), false, 1000, 1000 + ime.IME_SETTLE_MS - 1), false)
})

test('组字结束超过时间窗后的 Enter 正常发送；Shift+Enter 永远是换行', () => {
  assert.equal(ime.isSubmitEnter(enter(), false, 1000, 1000 + ime.IME_SETTLE_MS + 1), true)
  assert.equal(ime.isSubmitEnter(enter({ shiftKey: true }), false, null, 1000), false)
  assert.equal(ime.isSubmitEnter(enter({ shiftKey: true }), false, 1000, 5000), false)
})

/* ── 会话标题：拒绝后端历史包装语 ── */

test('isWrappedPromptTitle 拒绝包装语（含前导空白），放行正常标题', () => {
  assert.equal(meta.isWrappedPromptTitle('以下是此会话历史，请继续'), true)
  assert.equal(meta.isWrappedPromptTitle('  以下是此会话历史…'), true)
  assert.equal(meta.isWrappedPromptTitle('雨夜街头开场'), false)
  assert.equal(meta.isWrappedPromptTitle('关于以下是此会话历史的讨论'), false)
  assert.equal(meta.isWrappedPromptTitle(''), false)
})

/* ── 附件预览：回收与降级 ── */

test('预览 URL：被移除且无其他草稿引用才回收，仍被引用的不回收', () => {
  revoked.length = 0
  const shared = 'blob:shared'
  const own = 'blob:own'
  store.setSessionDraft('q', 'x', { attachments: [{ name: '1.png', size: 1, kind: 'image', uploadId: 'u1', previewUrl: shared }, { name: '2.png', size: 1, kind: 'image', uploadId: 'u2', previewUrl: own }] })
  store.setSessionDraft('q', 'y', { attachments: [{ name: '1.png', size: 1, kind: 'image', uploadId: 'u1', previewUrl: shared }] })
  /* 发送成功后清掉 x 的附件：own 无人引用 → 回收；shared 仍在 y 里 → 保留 */
  store.setSessionDraft('q', 'x', { attachments: [] })
  assert.deepEqual(revoked, [own])
  store.clearSessionDraft('q', 'y')
  assert.deepEqual(revoked, [own, shared])
})

test('预览 URL：附件列表未变时不回收；非 blob 地址从不回收', () => {
  revoked.length = 0
  const keep = [{ name: 'k.png', size: 1, kind: 'image', uploadId: 'uk', previewUrl: 'blob:keep' }]
  store.setSessionDraft('q', 'z', { attachments: keep })
  store.setSessionDraft('q', 'z', { text: '只改文字' })
  store.releaseDroppedPreviewsForTest([{ name: 'r.png', size: 1, kind: 'image', previewUrl: 'https://example.invalid/r.png' }], [])
  assert.deepEqual(revoked, [])
})

const render = (items) => ReactDOMServer.renderToStaticMarkup(
  React.createElement(attachView.ComposerAttachments, { items, onRemove: () => {} }),
)

test('图片没有可用预览时降级为图标 + 文件名，不画裂图', () => {
  const html = render([{ name: '分镜草图.png', kind: 'image' }])
  assert.match(html, /cat-thumb-empty/)
  assert.match(html, /分镜草图/)
  assert.doesNotMatch(html, /<img/)
})

test('有预览时显示缩略图；上传失败时显示错误条而不是文件名占位', () => {
  assert.match(render([{ name: 'ok.png', kind: 'image', src: 'blob:ok' }]), /<img[^>]*class="cat-thumb"/)
  const failed = render([{ name: 'bad.png', kind: 'image', error: '网络中断' }])
  assert.match(failed, /role="alert"/)
  assert.doesNotMatch(failed, /cat-thumb-name/)
})
