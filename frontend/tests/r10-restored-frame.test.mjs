import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

let server, restore, evaluate, captureWorktreeFrame
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: mkdtempSync(join(tmpdir(), 'fm-r10-frame-')), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ restoredFrameCapture: restore } = await server.ssrLoadModule('/src/features/workbench/model/restoredFrameCapture.ts'))
  ;({ evaluateExecutableLocalTarget: evaluate } = await server.ssrLoadModule('/src/features/workbench/services/workbenchTargetEvaluator.ts'))
  ;({ captureWorktreeFrame } = await server.ssrLoadModule('/src/api/sourceRender.ts'))
})
after(async () => { await server?.close() })

function fixture() {
  const visual = { id: 'scene:4', revision: 4, origin: 'scene' }
  const target = { id: 'frame:4:1500', kind: 'preview', role: 'target', source: { projectId: 'p1', visualId: visual.id, revision: 4 }, timeSeconds: 1.5, bbox: { x: .25, y: .25, w: .5, h: .5 } }
  const capture = { kind: 'region', source: 'film', atMs: 1500, frameWidth: 1080, frameHeight: 1920, region: { x: 270, y: 480, width: 540, height: 960 } }
  const snapshot = { pinned: true, versionConfirmed: true, versionSeries: 'scene', version: 4, scope: 'selection', previewImage: 'data:image/jpeg;base64,AA==', references: [{ ...target, capture }] }
  return { visual, target, capture, snapshot }
}

test('刷新后的成片框选恢复同一张图与像素范围，评估仍为局部修改', () => {
  const { visual, target, capture, snapshot } = fixture()
  const result = evaluate([target], visual, null, 18, null, { projectId: 'p1', snapshot })
  assert.equal(result.status, 'valid_frame')
  assert.deepEqual(result.capture, { ...capture, image: snapshot.previewImage })
  assert.equal(result.image, snapshot.previewImage)
})

test('跨项目、视频、版本、像素不匹配或缺失截图不能恢复', () => {
  const { visual, target, snapshot } = fixture()
  assert.equal(restore(snapshot, target, 'p2', visual), null)
  assert.equal(restore(snapshot, target, 'p1', { ...visual, id: 'scene:5' }), null)
  assert.equal(restore(snapshot, target, 'p1', { ...visual, revision: 5 }), null)
  assert.equal(restore(snapshot, { ...target, bbox: { ...target.bbox, x: .3 } }, 'p1', visual), null)
  assert.equal(restore({ ...snapshot, previewImage: null }, target, 'p1', visual), null)
  assert.equal(restore({ ...snapshot, versionConfirmed: false }, target, 'p1', visual), null)
})

test('实时工作稿同版本也不盲目恢复，保留重新选帧提示', () => {
  const { visual, target, snapshot } = fixture()
  snapshot.references[0].capture.source = 'live'
  const result = evaluate([target], visual, null, 18, null, { projectId: 'p1', snapshot })
  assert.equal(result.status, 'unsupported_target')
  assert.match(result.reason, /重新选择/)
})

test('原生工作稿取帧使用版本/源码身份并再次核对，没有写入制作任务', async () => {
  const calls = []
  const state = { projectId: 'p1', version: 4, sourceHash: 'current-source', operationBusy: false }
  const shot = { projectId: 'p1', baseVersion: 4, sourceHash: 'current-source', frame: 45, width: 1080, height: 1920, fps: 30, dataUrl: 'data:image/png;base64,AA==' }
  const http = { get: async path => { calls.push(path); return state }, post: async (path, body) => { calls.push([path, body]); return shot } }
  assert.deepEqual(await captureWorktreeFrame(http, 'p1', 45), shot)
  assert.deepEqual(calls, ['/projects/p1/source/state', ['/projects/p1/source/frame', { baseVersion: 4, sourceHash: 'current-source', frame: 45 }], '/projects/p1/source/state'])
})

test('取帧期间改稿或后端返回其他项目的帧，拒绝挂为当前引用', async () => {
  const state = { projectId: 'p1', version: 4, sourceHash: 'before', operationBusy: false }
  const shot = { projectId: 'p1', baseVersion: 4, sourceHash: 'before', frame: 45, width: 1080, height: 1920, fps: 30, dataUrl: 'data:image/png;base64,AA==' }
  let reads = 0
  await assert.rejects(captureWorktreeFrame({ get: async () => ++reads === 1 ? state : { ...state, sourceHash: 'after' }, post: async () => shot }, 'p1', 45), /工作稿已变化/)
  await assert.rejects(captureWorktreeFrame({ get: async () => state, post: async () => ({ ...shot, projectId: 'p2' }) }, 'p1', 45), /不一致/)
})
