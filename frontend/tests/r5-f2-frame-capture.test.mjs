import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, fc, time, first
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  fc = await server.ssrLoadModule('/src/features/workbench/model/frameCapture.ts')
  time = await server.ssrLoadModule('/src/shared/lib/time.ts')
  first = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useFirstContentFrame.ts')
})
after(async () => { await server?.close() })

test('visible media rect removes letterbox on both axes', () => {
  /* 16:9 画面放进 1000×800 容器：上下留黑 */
  const r = fc.visibleMediaRect({ left: 100, top: 50, width: 1000, height: 800 }, 1920, 1080)
  assert.equal(Math.round(r.width), 1000)
  assert.equal(Math.round(r.height), 563)
  assert.equal(Math.round(r.top), 50 + Math.round((800 - 562.5) / 2))
  /* 竖屏 9:16 放进横向容器：左右留黑 */
  const v = fc.visibleMediaRect({ left: 0, top: 0, width: 1600, height: 900 }, 1080, 1920)
  assert.equal(Math.round(v.width), 506)
  assert.equal(Math.round(v.left), Math.round((1600 - 506.25) / 2))
  assert.equal(fc.visibleMediaRect({ left: 0, top: 0, width: 0, height: 10 }, 1920, 1080), null)
})

test('drag between two screen points maps to video pixels (clamped, order-free)', () => {
  const visible = fc.visibleMediaRect({ left: 0, top: 0, width: 858, height: 482.625 }, 1920, 1080)
  /* 从右下往左上拖，终点拖出画面外 */
  const rect = fc.normRectBetween(visible, { x: 858 * 0.6, y: 482.625 * 0.7 }, { x: -50, y: 482.625 * 0.3 })
  assert.equal(rect.x, 0)
  const px = fc.toPixelRegion(rect, 1920, 1080)
  assert.deepEqual(px, { x: 0, y: 324, width: 1152, height: 432 })
  /* 与实测（成片模式拖 25%–60% × 30%–70%）一致 */
  assert.deepEqual(fc.toPixelRegion({ x: 0.25, y: 0.3, w: 0.35, h: 0.4 }, 1920, 1080), { x: 480, y: 324, width: 672, height: 432 })
  /* 贴边不越界，宽高至少 1 */
  assert.deepEqual(fc.toPixelRegion({ x: 0.9999, y: 0.9999, w: 0.5, h: 0.5 }, 1920, 1080), { x: 1919, y: 1079, width: 1, height: 1 })
  assert.equal(fc.regionTooSmall({ x: 0, y: 0, w: 0.005, h: 0.5 }), true)
  assert.equal(fc.pointInMedia(visible, 900, 10), false)
})

test('frame capture payload carries atMs, frame size and region (contract §12.4)', () => {
  const frame = fc.buildFrameCapture({ source: 'live', seconds: 2.5, frameWidth: 1920, frameHeight: 1080, image: 'data:image/jpeg;base64,AA==' })
  assert.deepEqual({ ...frame, image: undefined }, { kind: 'frame', atMs: 2500, frameWidth: 1920, frameHeight: 1080, source: 'live', image: undefined })
  assert.equal('region' in frame, false)
  const region = fc.buildFrameCapture({ source: 'film', seconds: 1.5004, frameWidth: 1920, frameHeight: 1080, image: 'x', rect: { x: 0.25, y: 0.3, w: 0.35, h: 0.4 } })
  assert.equal(region.kind, 'region')
  assert.equal(region.atMs, 1500)
  assert.deepEqual(region.region, { x: 480, y: 324, width: 672, height: 432 })
  assert.deepEqual(fc.scopeFromCapture(region), { kind: 'region', atMs: 1500, frameWidth: 1920, frameHeight: 1080, region: { x: 480, y: 324, width: 672, height: 432 } })
  assert.equal(fc.frameToAtMs(75, 30), 2500)
  /* 按目标 id 取回；只留最近 8 次 */
  fc.rememberFrameCapture('t-1', region)
  assert.equal(fc.frameCaptureFor('t-1'), region)
  for (let i = 0; i < 9; i++) fc.rememberFrameCapture(`n-${i}`, frame)
  assert.equal(fc.frameCaptureFor('t-1'), null)
  assert.equal(fc.frameCaptureFor(null), null)
})

test('first non-black frame: luma threshold and sampling schedule', () => {
  const black = new Uint8ClampedArray(32 * 18 * 4)
  assert.equal(fc.averageLuma(black), 0)
  const grey = new Uint8ClampedArray(8).fill(100)
  assert.equal(Math.round(fc.averageLuma(grey)), 100)
  assert.equal(fc.firstContentTime([{ t: 0, luma: 2 }, { t: 0.25, luma: 6 }, { t: 0.5, luma: 40 }]), 0.5)
  assert.equal(fc.firstContentTime([{ t: 0, luma: 1 }]), null)
  const times = first.sampleTimes(5.1)
  assert.deepEqual(times.slice(0, 4), [0, 0.25, 0.5, 1])
  assert.ok(times.every((t, i) => i === 0 || t > times[i - 1]))
  assert.ok(times.length <= 12 && times[times.length - 1] <= 2.55)
  assert.deepEqual(first.sampleTimes(0), [])
})

test('workbench time format is m:ss.s everywhere; existing formatters unchanged', () => {
  assert.equal(time.formatTenths(0), '0:00.0')
  assert.equal(time.formatTenths(0.471), '0:00.5')
  assert.equal(time.formatTenths(5.1), '0:05.1')
  assert.equal(time.formatTenths(59.96), '1:00.0')
  assert.equal(time.formatTenthsRange(0.471, 2.789), '0:00.5–0:02.8')
  /* 既有函数行为不变 */
  assert.equal(time.formatClock(5), '0:05')
  assert.equal(time.formatMediaTime(0.471), '00:00.471')
})
