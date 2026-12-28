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
  m = await server.ssrLoadModule('/src/features/workbench/model/annotationPlacement.ts')
})
after(async () => {
  await server?.close()
})

const VIEWPORT = { width: 1440, height: 900 }
const STAGE = { left: 64, top: 56, right: 940, bottom: 560 }
const BAR = { width: 320, height: 44 }

function overlaps(pos, size, anchor) {
  const xOverlap = Math.min(pos.left + size.width, anchor.right) - Math.max(pos.left, anchor.left)
  const yOverlap = Math.min(pos.top + size.height, anchor.bottom) - Math.max(pos.top, anchor.top)
  return xOverlap > 0 && yOverlap > 0
}

test('默认位于选中目标正下方并保留 12px 间距', () => {
  const anchor = { left: 300, top: 200, right: 500, bottom: 260 }
  const pos = m.placeAnnotationBar(anchor, BAR, VIEWPORT, STAGE)
  assert.deepEqual(pos, { left: 240, top: 272, side: 'below' })
  assert.equal(overlaps(pos, BAR, anchor), false)
})

test('下方放不下舞台时优先翻到目标上方，避免跨入底部时间线', () => {
  const anchor = { left: 320, top: 480, right: 520, bottom: 540 }
  const pos = m.placeAnnotationBar(anchor, BAR, VIEWPORT, STAGE)
  assert.deepEqual(pos, { left: 260, top: 424, side: 'above' })
  assert.ok(pos.top >= STAGE.top && pos.top + BAR.height <= STAGE.bottom)
  assert.equal(overlaps(pos, BAR, anchor), false)
})

test('贴近舞台左右边缘时限制在舞台内，不跨到右侧对话区且尊重视口 10px 边距', () => {
  const nearRight = { left: 860, top: 200, right: 930, bottom: 260 }
  const rightPos = m.placeAnnotationBar(nearRight, BAR, VIEWPORT, STAGE)
  assert.equal(rightPos.left, STAGE.right - BAR.width)
  assert.ok(rightPos.left + BAR.width <= STAGE.right)
  assert.equal(rightPos.side, 'below')

  const flushLeftStage = { left: 0, top: 0, right: 940, bottom: 560 }
  const nearLeft = { left: 4, top: 200, right: 40, bottom: 260 }
  const leftPos = m.placeAnnotationBar(nearLeft, BAR, VIEWPORT, flushLeftStage)
  assert.equal(leftPos.left, 10)
  assert.equal(leftPos.top, 272)
  assert.equal(leftPos.side, 'below')
})

test('舞台宽度或高度不足时按轴退回视口内并保留 10px 边距', () => {
  const narrowStage = { left: 40, top: 60, right: 300, bottom: 500 }
  const anchorInNarrow = { left: 90, top: 200, right: 190, bottom: 250 }
  const posNarrow = m.placeAnnotationBar(anchorInNarrow, BAR, { width: 1000, height: 700 }, narrowStage)
  assert.equal(posNarrow.left, 10)
  assert.ok(posNarrow.left + BAR.width <= 1000 - 10)
  assert.equal(posNarrow.top, 262)
  assert.ok(posNarrow.top + BAR.height <= narrowStage.bottom)

  const shortStage = { left: 64, top: 60, right: 940, bottom: 96 }
  const anchorInShort = { left: 300, top: 64, right: 500, bottom: 92 }
  const posShort = m.placeAnnotationBar(anchorInShort, BAR, VIEWPORT, shortStage)
  assert.equal(posShort.left, 240)
  assert.equal(posShort.top, 104)
  assert.equal(posShort.side, 'below')
  assert.equal(overlaps(posShort, BAR, anchorInShort), false)
})

test('未传舞台或舞台无效时在视口内按 10px 边距定位并自动上下翻转', () => {
  const bottomAnchor = { left: 400, top: 720, right: 500, bottom: 770 }
  const posNoStage = m.placeAnnotationBar(bottomAnchor, BAR, { width: 1200, height: 800 })
  assert.deepEqual(posNoStage, { left: 290, top: 664, side: 'above' })

  const posZeroStage = m.placeAnnotationBar(
    { left: 1120, top: 200, right: 1180, bottom: 240 },
    BAR,
    { width: 1200, height: 800 },
    { left: 0, top: 0, right: 0, bottom: 0 },
  )
  assert.equal(posZeroStage.left, 1200 - 10 - BAR.width)
  assert.equal(posZeroStage.top, 252)
  assert.equal(posZeroStage.side, 'below')
})

test('大选区占满舞台时优先退到视口内以避免遮挡选中目标', () => {
  const hugeInStage = { left: 80, top: 72, right: 920, bottom: 548 }
  const posBelow = m.placeAnnotationBar(hugeInStage, BAR, VIEWPORT, STAGE)
  assert.equal(posBelow.side, 'below')
  assert.equal(posBelow.top, hugeInStage.bottom + 12)
  assert.ok(posBelow.left >= STAGE.left && posBelow.left + BAR.width <= STAGE.right)
  assert.equal(overlaps(posBelow, BAR, hugeInStage), false)

  const tightBottomViewport = { width: 1440, height: 600 }
  const stageNearBottom = { left: 64, top: 84, right: 940, bottom: 580 }
  const hugeNearBottom = { left: 80, top: 96, right: 920, bottom: 572 }
  const posAbove = m.placeAnnotationBar(hugeNearBottom, BAR, tightBottomViewport, stageNearBottom)
  assert.equal(posAbove.side, 'above')
  assert.equal(posAbove.top, hugeNearBottom.top - 12 - BAR.height)
  assert.ok(posAbove.top >= 10)
  assert.equal(overlaps(posAbove, BAR, hugeNearBottom), false)
})

test('大选区在舞台内仍有紧贴不遮挡空位时优先留在舞台内', () => {
  const anchor = { left: 100, top: 76, right: 860, bottom: 510 }
  const pos = m.placeAnnotationBar(anchor, BAR, VIEWPORT, STAGE)
  assert.equal(pos.side, 'below')
  assert.equal(pos.top, STAGE.bottom - BAR.height)
  assert.ok(pos.top >= anchor.bottom)
  assert.equal(overlaps(pos, BAR, anchor), false)
})

test('铺满整个视区的超大选区无法完全避让时，保持在视口安全区内并尽量减少遮挡', () => {
  const smallVp = { width: 400, height: 200 }
  const bar = { width: 320, height: 48 }

  const bottomHeavy = { left: 40, top: 45, right: 360, bottom: 185 }
  const posTop = m.placeAnnotationBar(bottomHeavy, bar, smallVp)
  assert.equal(posTop.side, 'above')
  assert.equal(posTop.top, 10)

  const topHeavy = { left: 40, top: 15, right: 360, bottom: 155 }
  const posBottom = m.placeAnnotationBar(topHeavy, bar, smallVp)
  assert.equal(posBottom.side, 'below')
  assert.equal(posBottom.top, smallVp.height - 10 - bar.height)
})

test('点选目标（零宽高锚点）在舞台中央和角落都能安全定位', () => {
  const centerPoint = { left: 400, top: 300, right: 400, bottom: 300 }
  assert.deepEqual(m.placeAnnotationBar(centerPoint, BAR, VIEWPORT, STAGE), {
    left: 240,
    top: 312,
    side: 'below',
  })

  const bottomRightPoint = { left: 940, top: 560, right: 940, bottom: 560 }
  const cornerPos = m.placeAnnotationBar(bottomRightPoint, BAR, VIEWPORT, STAGE)
  assert.deepEqual(cornerPos, {
    left: 940 - BAR.width,
    top: 560 - 12 - BAR.height,
    side: 'above',
  })
})

test('极小窗口与反向/离屏锚点不会产生 NaN、负坐标或越界', () => {
  const tightVp = { width: 330, height: 54 }
  const tightPos = m.placeAnnotationBar({ left: 160, top: 20, right: 170, bottom: 30 }, BAR, tightVp)
  assert.ok(tightPos.left >= 0 && tightPos.left + BAR.width <= tightVp.width)
  assert.ok(tightPos.top >= 0 && tightPos.top + BAR.height <= tightVp.height)

  const tinyVp = { width: 240, height: 32 }
  const tinyPos = m.placeAnnotationBar({ left: 100, top: 10, right: 120, bottom: 20 }, BAR, tinyVp, {
    left: 10,
    top: 10,
    right: 200,
    bottom: 28,
  })
  assert.equal(tinyPos.left, 0)
  assert.equal(tinyPos.top, 0)
  assert.ok(Number.isFinite(tinyPos.left) && Number.isFinite(tinyPos.top))

  const invertedAnchor = { left: 500, top: 260, right: 300, bottom: 200 }
  assert.deepEqual(m.placeAnnotationBar(invertedAnchor, BAR, VIEWPORT, STAGE), {
    left: 240,
    top: 272,
    side: 'below',
  })

  const offBottom = m.placeAnnotationBar({ left: 300, top: 1000, right: 400, bottom: 1050 }, BAR, {
    width: 1000,
    height: 700,
  })
  assert.equal(offBottom.side, 'above')
  assert.equal(offBottom.top, 700 - 10 - BAR.height)
})
