import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let toDeliverable, pendingBatch, fmtRange

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ toDeliverable, pendingBatch, fmtRange } = await server.ssrLoadModule('/src/features/assets/model/pendingDelivery.ts'))
})
after(async () => { await server?.close() })

/*
 * 待发送 → 对话 的条目构造。
 *
 * 这里守的是一条真实的崩溃：原实现发送时读 `r.asset!.name`，
 * 而参考片与特效的 asset 恒为 null —— 用户在参考片库里点「添加到对话」
 * 必然抛错，等于这两个库的东西永远送不进创作。
 */

test('参考片段投递时带上视频、时间范围与借鉴内容，且不依赖 asset', () => {
  const d = toDeliverable({
    assetId: 'seg_1',
    kind: 'ref',
    purpose: 'reference',
    note: '借鉴节奏',
    missing: false,
    thumb: null,
    asset: null,
    ref: {
      segmentId: 'seg_1',
      videoId: 'ref_a',
      title: '沙漠公路 · 片段 2',
      start: 6,
      end: 10,
      brief: '缓慢推进',
      params: {},
    },
  })

  assert.equal(d.name, '沙漠公路 · 片段 2', '名称来自参考卡而不是 asset')
  assert.equal(d.source, 'ref')
  assert.equal(d.refVideoId, 'ref_a')
  assert.equal(d.refStart, 6)
  assert.equal(d.refEnd, 10)
  assert.equal(d.refWants, '缓慢推进')
  assert.equal(d.kind, 'video')
})

test('特效投递时带技法 ID，不伪造版本号', () => {
  const d = toDeliverable({
    assetId: 'fx-dolly-zoom',
    kind: 'fx',
    purpose: 'reference',
    missing: false,
    thumb: null,
    asset: null,
    fx: {
      fxId: 'fx-dolly-zoom',
      name: '多莉变焦',
      intent: '制造眩晕感',
      categoryLabel: '运镜',
      execLabel: '可直接执行',
      complexity: 3,
      impl: 'ai',
    },
  })

  assert.equal(d.name, '多莉变焦')
  assert.equal(d.source, 'fx')
  assert.equal(d.fxId, 'fx-dolly-zoom')
  assert.equal(d.kind, 'technique')
  // 卡片里没有 version 字段，就不编一个出来 —— 留空表示「未记录」。
  assert.equal(d.fxVersion, undefined)
})

test('素材投递保留媒体类型与用途', () => {
  const d = toDeliverable({
    assetId: 'asset_1',
    kind: 'asset',
    purpose: 'visual',
    note: '开场用',
    missing: false,
    thumb: null,
    asset: { id: 'asset_1', name: 'logo.png', mediaType: 'image' },
  })

  assert.equal(d.name, 'logo.png')
  assert.equal(d.kind, 'image')
  assert.equal(d.source, 'asset')
  assert.equal(d.purpose, 'visual')
})

test('asset 缺失时也不崩，用 ID 兜底而不是抛错', () => {
  const d = toDeliverable({
    assetId: 'asset_x',
    kind: 'asset',
    purpose: 'unspecified',
    missing: false,
    thumb: null,
    asset: null,
  })

  // 关键：不抛异常。名称退化成 ID，至少还能发出去并看出是哪一条。
  assert.equal(d.name, 'asset_x')
  assert.equal(d.source, 'asset')
})


test('待发送清单排除失效和停用素材，分批只添加所选项且保留清单顺序', () => {
  const entries = Array.from({ length: 9 }, (_, i) => ({ assetId: String(i), missing: i === 2, blocked: i === 5 ? '已停用' : null }))
  assert.equal(pendingBatch(entries, null).overLimit, false)
  const batch = pendingBatch(entries, null, { limit: 6, existing: [] })
  assert.equal(batch.available.length, 7)
  assert.equal(batch.overLimit, true)
  const selected = pendingBatch(entries, new Set(['6', '2', '5', '1', 'unknown']))
  assert.deepEqual(selected.chosen.map((entry) => entry.assetId), ['1', '6'])
  assert.equal(selected.overLimit, false)
  assert.equal(pendingBatch(entries, new Set()).chosen.length, 0)
  assert.equal(entries.length, 9)
})

test('待发送的参考时间保留有效毫秒和跨分钟进位', () => {
  assert.equal(fmtRange(4.2, 9.819), '00:04.2 – 00:09.819')
  assert.equal(fmtRange(59.9999, 66), '01:00 – 01:06')
})


test('投递按目标草稿剩余空间分批，跳过重复项且直接引用不受草稿上限影响', () => {
  const entries = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(assetId => ({ assetId }))
  const capacity = { limit: 6, existing: ['c', 'e', undefined, undefined, 'x'] }
  const batch = pendingBatch(entries, null, capacity)
  assert.equal(batch.overLimit, true)
  assert.deepEqual(batch.fitting.map(item => item.assetId), ['a', 'c', 'e'])
  assert.equal(pendingBatch(entries, new Set(['c', 'd', 'e']), capacity).overLimit, false)
  assert.equal(pendingBatch(entries, new Set(['c', 'd', 'e', 'f']), capacity).overLimit, true)
  assert.equal(pendingBatch(entries, null).fitting.length, 7)
  assert.equal(pendingBatch(entries, null, { limit: 1, existing: [undefined] }).fitting.length, 0)
})

test('缩减超量选择不捡回取消的条目，重复资源不占新附件位', () => {
  const entries = ['a', 'b', 'c', 'd'].map(assetId => ({ assetId }))
  const capacity = { limit: 3, existing: ['c', undefined] }
  const batch = pendingBatch(entries, new Set(['b', 'c', 'd']), capacity)
  assert.equal(batch.free, 1)
  assert.equal(batch.newCount, 2)
  assert.equal(batch.overLimit, true)
  assert.deepEqual(batch.fitting.map(item => item.assetId), ['b', 'c'])
  const full = pendingBatch(entries, new Set(['c']), { limit: 1, existing: ['c'] })
  assert.equal(full.free, 0)
  assert.equal(full.newCount, 0)
  assert.equal(full.overLimit, false)
  const live = pendingBatch(entries, null)
  assert.equal(live.free, null)
  assert.equal(live.newCount, 4)
})
