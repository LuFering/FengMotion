import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, m
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  m = await server.ssrLoadModule('/src/features/workbench/model/timelineAnnotationAnchor.ts')
})
after(async () => {
  await server?.close()
})

const VIEWPORT = { left: 120, top: 560, right: 920, bottom: 780 }

test('完全落在时间线视口内时原样返回可见矩形', () => {
  const target = { left: 260, top: 610, right: 480, bottom: 650 }
  assert.deepEqual(m.visibleTimelineAnchor(target, VIEWPORT), target)
})

test('横向长片段超出左、右或同时超出两侧视口时裁切到可见区间', () => {
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: -400, top: 600, right: 340, bottom: 640 }, VIEWPORT),
    { left: 120, top: 600, right: 340, bottom: 640 },
  )
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: 740, top: 600, right: 1600, bottom: 640 }, VIEWPORT),
    { left: 740, top: 600, right: 920, bottom: 640 },
  )
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: -240, top: 600, right: 1800, bottom: 640 }, VIEWPORT),
    { left: 120, top: 600, right: 920, bottom: 640 },
  )
})

test('轨道上下滚动裁切及横纵同时裁切时返回准确交集', () => {
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: 260, top: 540, right: 480, bottom: 584 }, VIEWPORT),
    { left: 260, top: 560, right: 480, bottom: 584 },
  )
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: 260, top: 756, right: 480, bottom: 804 }, VIEWPORT),
    { left: 260, top: 756, right: 480, bottom: 780 },
  )
  assert.deepEqual(
    m.visibleTimelineAnchor({ left: 60, top: 540, right: 1020, bottom: 820 }, VIEWPORT),
    VIEWPORT,
  )
})

test('完全滚出时间线视口四个方向时返回 null', () => {
  assert.equal(m.visibleTimelineAnchor({ left: -200, top: 600, right: 100, bottom: 640 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 940, top: 600, right: 1200, bottom: 640 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 260, top: 480, right: 480, bottom: 540 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 260, top: 800, right: 480, bottom: 840 }, VIEWPORT), null)
})

test('仅贴边相接、零宽高或反向矩形导致可见面积为零时返回 null', () => {
  assert.equal(m.visibleTimelineAnchor({ left: 40, top: 600, right: 120, bottom: 640 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 920, top: 600, right: 1000, bottom: 640 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 260, top: 520, right: 480, bottom: 560 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 260, top: 780, right: 480, bottom: 820 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 300, top: 600, right: 300, bottom: 640 }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ left: 260, top: 620, right: 480, bottom: 620 }, VIEWPORT), null)
  assert.equal(
    m.visibleTimelineAnchor({ left: 260, top: 600, right: 480, bottom: 640 }, { ...VIEWPORT, right: VIEWPORT.left }),
    null,
  )
  assert.equal(m.visibleTimelineAnchor({ left: 480, top: 600, right: 260, bottom: 640 }, VIEWPORT), null)
})

test('目标或视口存在 NaN、Infinity 或 -Infinity 时返回 null', () => {
  const valid = { left: 260, top: 600, right: 480, bottom: 640 }
  assert.equal(m.visibleTimelineAnchor({ ...valid, left: Number.NaN }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ ...valid, right: Number.POSITIVE_INFINITY }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor({ ...valid, top: Number.NEGATIVE_INFINITY }, VIEWPORT), null)
  assert.equal(m.visibleTimelineAnchor(valid, { ...VIEWPORT, bottom: Number.NaN }), null)
  assert.equal(m.visibleTimelineAnchor(valid, { ...VIEWPORT, right: Number.POSITIVE_INFINITY }), null)
})
