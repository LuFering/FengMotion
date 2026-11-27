import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* N-FE-B（RC4/RC5）：帧引用 / 时间段写给 Agent 的文本表达「改动位置」，不出现会被读成目标时长的数字 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, rb, tr
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  rb = await server.ssrLoadModule('/src/features/workbench/model/referenceBrief.ts')
  tr = await server.ssrLoadModule('/src/features/workbench/model/timeRange.ts')
})
after(async () => { await server?.close() })

const source = { visualId: 'scene:2', media: 'video' }
const frameRef = { id: 'preview:scene:2:live:20067', role: 'target', kind: 'preview', source, timeSeconds: 20.067, label: '场景 v2 · 实时画面 0:20.1（第 602 帧）' }

test('帧引用：白话「用户指着第 N 秒这一帧」，不带裸 id / 帧号', () => {
  const s = rb.previewReferenceSentence(frameRef)
  assert.equal(s, '用户指着第 20.07 秒 这一帧（画面：场景 v2）。这是被指的画面时间，不是目标时长。')
  assert.doesNotMatch(s, /20067|602|live:/)
})

test('时间段引用：写改动范围，不写时长', () => {
  const s = rb.previewReferenceSentence({ ...frameRef, id: 'x', timeSeconds: 0, endTimeSeconds: 20.067 })
  assert.match(s, /^改动范围：用户圈的是第 0\.00 秒 到第 20\.07 秒 之间的画面/)
  assert.doesNotMatch(s, /时长 20/)
})

test('说明段末尾补「片长不变」；没有画面引用时为空', () => {
  const brief = rb.previewReferencesBrief([frameRef, { id: 'a', role: 'context', kind: 'asset', assetId: 'a', label: '产品图' }])
  assert.equal(brief.split('\n').length, 2)
  assert.match(brief, /成片总时长保持不变/)
  assert.equal(rb.previewReferencesBrief([{ id: 'p', role: 'target', kind: 'project', projectId: 'p', label: 'x' }]), '')
})

test('timeSpanBrief 首行是「改动范围」，不再有「（时长 Z 秒）」', () => {
  const text = tr.timeSpanBrief({ start: 0, end: 20.067 }, '这段字幕再大一点')
  const first = text.split('\n')[0]
  assert.equal(first, '改动范围：第 0.000 秒 到 第 20.067 秒之间的画面（这是要改的位置，不是成片的目标时长；成片总时长保持不变，除非用户明确要求）。')
  assert.doesNotMatch(text, /（时长/)
  assert.doesNotMatch(text, /修改时间段/)
})
