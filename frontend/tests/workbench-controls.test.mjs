import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

let server, parsePlaybackTime, removeDraftReferences, draftAttachmentToReference, TargetSummaryPill
before(async () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ parsePlaybackTime } = await server.ssrLoadModule('/src/features/workbench/model/timeRange.ts'))
  ;({ removeDraftReferences, draftAttachmentToReference } = await server.ssrLoadModule('/src/features/workbench/model/draftReferences.ts'))
  ;({ TargetSummaryPill } = await server.ssrLoadModule('/src/features/chat/components/TargetSummaryPill.tsx'))
})
after(async () => server?.close())

test('精确定位接受秒、分秒、时分秒和全角冒号，允许到达结尾', () => {
  for (const [text, seconds] of [['0', 0], [' 3.25 ', 3.25], ['1：02.5', 62.5], ['1:01:05.00', 3665], ['61:05', 3665]]) {
    assert.equal(parsePlaybackTime(text, 3665), seconds)
  }
})

test('错位小数、无效分秒、未知时长及超出成片的输入不会触发跳转', () => {
  for (const text of ['', '-1', '1:60', '1:60:10', '00.5:03', '1::3', '1:2:3:4', 'Infinity', '1e2', '9999']) {
    assert.equal(parsePlaybackTime(text, 4000), null, text)
  }
  for (const duration of [0, -1, NaN, Infinity, 3.2]) assert.equal(parsePlaybackTime('3.21', duration), null)
})

const frame = { id: 'frame', role: 'target', kind: 'preview', timeSeconds: 3.5 }
const snapshot = { version: 2, versionSeries: 'scene', versionConfirmed: true, scope: 'selection', bbox: [0,0,1,1], previewImage: 'data:image/jpeg;base64,AA==', pinned: true, references: [frame] }

test('清空参考素材同步删除四类草稿附件，保留目标、快照、待上传项', () => {
  const pending = { name: 'pending', uploading: true }
  const items = [{ assetId: 'a' }, { source: 'fx', fxId: 'f', fxVersion: '2' }, { source: 'ref', refVideoId: 'v', refStart: 1, refEnd: 5 }, { fileId: 'x' }]
  const refs = items.map(draftAttachmentToReference)
  const draft = { attachments: [...items, pending], targetSnapshot: { ...snapshot, references: [frame, ...refs] } }
  const next = removeDraftReferences(draft, new Set(refs.map(ref => ref.id)))
  assert.deepEqual(next.attachments, [pending])
  assert.deepEqual(next.targetSnapshot, snapshot)
  assert.equal(draft.attachments.length, 5)
  assert.deepEqual(removeDraftReferences(draft, new Set(['missing'])), {})
})

test('单帧引用使用固化的版本和时间，范围引用保持区间语义', () => {
  const render = targetSnapshot => renderToStaticMarkup(createElement(TargetSummaryPill, { targetSnapshot, version: 8 }))
  const html = render(snapshot)
  assert.match(html, /0:03[.]5/)
  assert.match(html, /v2/)
  assert.match(html, /tp-frame-preview/)
  assert.doesNotMatch(html, /v8/)
  const range = render({ ...snapshot, rangeSpan: { start: 1, end: 3 } })
  assert.doesNotMatch(range, /tp-frame-preview|0:03[.]5/)
})
