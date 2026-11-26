import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* S3 审阅：意见只能绑定回当时那条画面；同号重算、来源缺失、同号多份、跨序列一律拒绝。 */
let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/hooks/review/reviewVisualMatch.ts')
})
after(async () => { await server?.close() })

const scene = (rev, path, createdAt) => ({ id: `scene:${rev}`, origin: 'scene', tier: 'final', tierLabel: `场景版本 v${rev}`, name: path, media: 'video', file: `http://h/api/projects/p/artifacts/content?path=${encodeURIComponent(path)}`, artifactPath: path, runId: '', artifactId: `scene-${rev}`, workflowId: '', revision: rev, createdAt, artifactKind: 'scene-version', stale: false })
const editor = (rev, sceneId, createdAt) => ({ ...scene(rev, `e-${sceneId}-${rev}.mp4`, createdAt), id: `editor:${sceneId}:${rev}`, origin: 'editor', artifactId: sceneId, artifactPath: undefined })
const v1 = scene(1, 'renders/v1.mp4', '2026-11-25T09:00:00Z')
const v2 = scene(2, 'renders/v2.mp4', '2026-11-25T09:30:00Z')

test('按 id 找到且文件与时间一致时绑定', () => {
  const r = m.matchReviewVisual([v2, v1], { visualId: 'scene:1', revision: 1, file: v1.file, recordedAt: '2026-11-25T09:35:00Z' })
  assert.equal(r.visual?.id, 'scene:1')
})

test('同号重算：id 相同但文件换了，拒绝', () => {
  const v2b = scene(2, 'renders/v2-recomputed.mp4', '2026-11-25T09:30:00Z')
  const r = m.matchReviewVisual([v2b, v1], { visualId: 'scene:2', revision: 2, file: v2.file, recordedAt: '2026-11-25T09:40:00Z' })
  assert.equal(r.failure, 'recomputed')
  assert.match(r.message, /重新生成/)
})

test('同号重算：只有版本号、画面晚于意见产生，拒绝', () => {
  const v2b = scene(2, 'renders/v2-recomputed.mp4', '2026-11-25T11:00:00Z')
  const r = m.matchReviewVisual([v2b, v1], { revision: 2, origin: 'scene', recordedAt: '2026-11-25T09:40:00Z' })
  assert.equal(r.failure, 'recomputed')
})

test('历史源产物缺失：如实说缺失，不退回按版本号找别的', () => {
  const r = m.matchReviewVisual([v2], { visualId: 'scene:1', revision: 1 })
  assert.equal(r.failure, 'missing')
  assert.equal(r.visual, null)
})

test('试片只记了版本号、没记场景文档：不同文档的同号试片不可区分，拒绝', () => {
  const r = m.matchReviewVisual([editor(2, 'docA', '2026-11-25T09:00:00Z'), editor(2, 'docB', '2026-11-25T09:00:00Z')], { revision: 2, origin: 'editor' })
  assert.equal(r.failure, 'no-identity')
})

test('试片记了场景文档：只在该文档序列内匹配', () => {
  const r = m.matchReviewVisual([editor(2, 'docA', '2026-11-25T09:00:00Z'), editor(2, 'docB', '2026-11-25T09:00:00Z')], { revision: 2, origin: 'editor', artifactId: 'docB', recordedAt: '2026-11-25T09:10:00Z' })
  assert.equal(r.visual?.artifactId, 'docB')
})

test('同号多份：不猜第一条', () => {
  const r = m.matchReviewVisual([scene(2, 'a.mp4', '2026-11-25T09:00:00Z'), { ...scene(2, 'b.mp4', '2026-11-25T09:00:00Z'), id: 'scene:2b' }], { revision: 2 })
  assert.equal(r.failure, 'ambiguous')
})

test('场景版本号不会串到工作流产物', () => {
  const wf = { ...scene(1, 'wf.mp4', '2026-11-25T09:00:00Z'), id: 'wf:1', origin: 'workflow', workflowId: 'w1' }
  const r = m.matchReviewVisual([wf], { revision: 1, origin: 'scene' })
  assert.equal(r.failure, 'missing')
})

test('opinionIdentity 从引用源补齐文件指纹', () => {
  const id = m.opinionIdentity({ createdAt: 't', baseVersion: 1, request: { references: [{ role: 'target', kind: 'preview', source: { visualId: 'scene:1', file: v1.file } }] } }, 'base')
  assert.equal(id.visualId, 'scene:1')
  assert.equal(m.fileFingerprint(id.file), 'renders/v1.mp4')
  assert.equal(m.opinionIdentity({ createdAt: 't', request: {} }, 'result'), null)
})
