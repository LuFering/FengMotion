import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, mergePendingDelivery, toastDuration
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ mergePendingDelivery } = await server.ssrLoadModule('/src/app/pendingDelivery.ts'))
  ;({ toastDuration } = await server.ssrLoadModule('/src/shared/lib/toast.ts'))
})
after(async () => { await server?.close() })

test('资源投递去重且保留参考范围、用途和技法身份', () => {
  const old = [{ name: '已有图', size: 10, kind: 'image', assetId: 'image-1' }]
  const ref = { assetId: 'ref-1', name: '参考', kind: 'video', source: 'ref', purpose: 'reference', refVideoId: 'video-1', refStart: 1.2, refEnd: 4.5, refWants: '只借鉴节奏' }
  const fx = { assetId: 'fx-1', name: '线框', kind: 'technique', source: 'fx', purpose: 'visual', fxId: 'wireframe' }
  const result = mergePendingDelivery(old, [{ ...old[0], purpose: 'visual' }, ref, fx, ref])
  assert.equal(result.ok, true)
  assert.equal(result.added, 2)
  assert.deepEqual(result.attachments, [...old, { ...ref, size: 0 }, { ...fx, size: 0 }])
  assert.equal(old.length, 1)
})

test('超过6项时整批拒绝，原草稿与待发送条目未改写', () => {
  const old = Array.from({ length: 5 }, (_, i) => ({ name: `图${i}`, size: 0, kind: 'image', assetId: String(i) }))
  const incoming = ['a', 'b'].map(assetId => ({ assetId, name: assetId, kind: 'image', purpose: 'visual' }))
  assert.equal(mergePendingDelivery(old, incoming).ok, false)
  assert.equal(old.length, 5)
  assert.equal(incoming.length, 2)
})

test('短通知、长通知与可撤销通知给予相应阅读时间，显式时长仍生效', () => {
  assert.equal(toastDuration({ id: 1, text: '已加入' }), 3200)
  assert.equal(toastDuration({ id: 2, text: '长'.repeat(70) }), 7700)
  assert.equal(toastDuration({ id: 3, text: '已移除', action: { label: '撤销', run() {} } }), 6000)
  assert.equal(toastDuration({ id: 4, text: '已加入', duration: 900 }), 900)
})
