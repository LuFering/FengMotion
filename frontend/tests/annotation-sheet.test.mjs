import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))
const SAMPLE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA=='
const SAMPLE_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII='

let server
let mod

before(async () => {
  server = await createServer({
    root,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  mod = await server.ssrLoadModule('/src/features/workbench/model/annotationSheet.ts')
})

after(async () => {
  await server?.close()
})

function makeFrame(overrides = {}) {
  return {
    index: 1,
    image: SAMPLE_JPEG,
    frameWidth: 1920,
    frameHeight: 1080,
    region: { x: 480, y: 270, width: 480, height: 270 },
    ...overrides,
  }
}

function makeLayoutItem(overrides = {}) {
  return {
    index: 1,
    frameWidth: 1920,
    frameHeight: 1080,
    naturalWidth: 1600,
    naturalHeight: 900,
    region: { x: 480, y: 270, width: 480, height: 270 },
    ...overrides,
  }
}

function rectsOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  )
}

function withFakeBrowser(options, fn) {
  const prevDocument = globalThis.document
  const prevImage = globalThis.Image
  const createdCanvases = []

  class FakeImage {
    constructor() {
      this.naturalWidth = 0
      this.naturalHeight = 0
      this.width = 0
      this.height = 0
      this.onload = null
      this.onerror = null
      this._src = ''
    }
    set src(value) {
      this._src = value
      const spec = options.decode?.(value)
      queueMicrotask(() => {
        if (!spec || spec.error) {
          this.onerror?.(new Error('decode failed'))
          return
        }
        this.naturalWidth = spec.width
        this.naturalHeight = spec.height
        this.width = spec.width
        this.height = spec.height
        if (spec.decodeReject) {
          this.decode = () => Promise.reject(new Error('bad scan'))
        } else if (spec.withDecode) {
          this.decode = () => Promise.resolve()
        }
        this.onload?.()
      })
    }
    get src() {
      return this._src
    }
  }

  const fakeDocument = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`unexpected tag: ${tag}`)
      const ops = []
      const ctx = options.nullContext
        ? null
        : {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 1,
            lineJoin: 'miter',
            font: '',
            textBaseline: 'alphabetic',
            textAlign: 'start',
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'low',
            save() { ops.push({ op: 'save' }) },
            restore() { ops.push({ op: 'restore' }) },
            beginPath() { ops.push({ op: 'beginPath' }) },
            closePath() { ops.push({ op: 'closePath' }) },
            moveTo(x, y) { ops.push({ op: 'moveTo', x, y }) },
            lineTo(x, y) { ops.push({ op: 'lineTo', x, y }) },
            arcTo(x1, y1, x2, y2, r) { ops.push({ op: 'arcTo', x1, y1, x2, y2, r }) },
            rect(x, y, width, height) { ops.push({ op: 'rect', x, y, width, height }) },
            clip() { ops.push({ op: 'clip' }) },
            fill() { ops.push({ op: 'fill', fillStyle: this.fillStyle }) },
            fillRect(x, y, width, height) {
              ops.push({ op: 'fillRect', x, y, width, height, fillStyle: this.fillStyle })
            },
            strokeRect(x, y, width, height) {
              ops.push({
                op: 'strokeRect',
                x,
                y,
                width,
                height,
                strokeStyle: this.strokeStyle,
                lineWidth: this.lineWidth,
              })
            },
            fillText(text, x, y) {
              ops.push({ op: 'fillText', text, x, y, fillStyle: this.fillStyle, font: this.font })
            },
            measureText(text) {
              return { width: text.length * 9 }
            },
            drawImage(source, x, y, width, height) {
              ops.push({ op: 'drawImage', source, x, y, width, height })
            },
          }

      const canvas = {
        width: 0,
        height: 0,
        ops,
        getContext(kind) {
          return kind === '2d' ? ctx : null
        },
        toDataURL(type, quality) {
          if (options.toDataURL) {
            return options.toDataURL({ canvas, type, quality })
          }
          return `${SAMPLE_JPEG}`
        },
      }
      createdCanvases.push(canvas)
      return canvas
    },
  }

  globalThis.document = options.noDocument ? undefined : fakeDocument
  globalThis.Image = options.noImage ? undefined : FakeImage

  return Promise.resolve()
    .then(() => fn(createdCanvases))
    .finally(() => {
      globalThis.document = prevDocument
      globalThis.Image = prevImage
    })
}

/* ── 1. 输入校验与失败抛错 ── */

test('空输入、非数组与超过 8 张均抛出简明中文错误', async () => {
  await assert.rejects(() => mod.buildAnnotationSheet([]), /至少需要 1 张/)
  await assert.rejects(() => mod.buildAnnotationSheet(null), /至少需要 1 张/)
  await assert.rejects(() => mod.buildAnnotationSheet(undefined), /至少需要 1 张/)

  const nine = Array.from({ length: 9 }, (_, i) => makeFrame({ index: (i % 8) + 1 }))
  await assert.rejects(() => mod.buildAnnotationSheet(nine), /最多支持拼合 8 张/)
})

test('非法序号、重复序号与非法图片格式均拒绝且不吞错', async () => {
  for (const badIndex of [0, -1, 9, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1']) {
    await assert.rejects(
      () => mod.buildAnnotationSheet([makeFrame({ index: badIndex })]),
      /批注序号须为 1–8 的整数/,
    )
  }

  await assert.rejects(
    () => mod.buildAnnotationSheet([makeFrame({ index: 2 }), makeFrame({ index: 5 }), makeFrame({ index: 2 })]),
    /重复的批注序号 \[2\]/,
  )

  for (const badImage of [
    '',
    '   ',
    'https://example.com/frame.jpg',
    'data:image/webp;base64,UklGRh4AAABXRUJQVlA4',
    'data:image/svg+xml;base64,PHN2Zy8+',
    'data:image/jpeg;base64,',
    'data:image/png;base64,   ',
    'data:image/jpeg;base64,***not-base64***',
  ]) {
    await assert.rejects(
      () => mod.buildAnnotationSheet([makeFrame({ index: 3, image: badImage })]),
      /批注 \[3\] 缺少有效的 JPEG\/PNG 截图/,
    )
  }
})

test('非法原帧尺寸、无效区域与越界区域均抛出简明中文错误', async () => {
  for (const badSize of [
    { frameWidth: 0, frameHeight: 1080 },
    { frameWidth: 1920, frameHeight: -10 },
    { frameWidth: Number.NaN, frameHeight: 1080 },
    { frameWidth: 1920, frameHeight: Number.POSITIVE_INFINITY },
  ]) {
    await assert.rejects(
      () => mod.buildAnnotationSheet([makeFrame({ index: 4, ...badSize })]),
      /批注 \[4\] 的原帧尺寸无效/,
    )
  }

  for (const badRegion of [
    null,
    { x: 0, y: 0, width: 0, height: 100 },
    { x: 0, y: 0, width: 100, height: -5 },
    { x: Number.NaN, y: 0, width: 100, height: 100 },
  ]) {
    await assert.rejects(
      () => mod.buildAnnotationSheet([makeFrame({ index: 6, region: badRegion })]),
      /批注 \[6\] 的框选区域无效/,
    )
  }

  for (const outOfBounds of [
    { x: -1, y: 0, width: 100, height: 100 },
    { x: 0, y: -0.5, width: 100, height: 100 },
    { x: 1850, y: 0, width: 100, height: 100 },
    { x: 0, y: 1000, width: 100, height: 100 },
    { x: 0, y: 0, width: 1921, height: 1080 },
  ]) {
    await assert.rejects(
      () => mod.buildAnnotationSheet([makeFrame({ index: 7, region: outOfBounds })]),
      /批注 \[7\] 的框选区域超出原帧范围/,
    )
  }
})

test('解码失败、无画布环境、导出失败与体积超限均抛中文错误', async () => {
  await withFakeBrowser({ noDocument: true }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /不支持画布拼图/)
  })

  await withFakeBrowser({ noImage: true }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /不支持图片解码/)
  })

  await withFakeBrowser({ decode: () => ({ error: true }) }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame({ index: 5 })]), /批注 \[5\] 的截图解码失败/)
  })

  await withFakeBrowser({ decode: () => ({ width: 0, height: 0 }) }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame({ index: 2 })]), /批注 \[2\] 的截图解码失败/)
  })

  await withFakeBrowser({ decode: () => ({ width: 640, height: 360, decodeReject: true }) }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame({ index: 8 })]), /批注 \[8\] 的截图解码失败/)
  })

  await withFakeBrowser({ nullContext: true, decode: () => ({ width: 640, height: 360 }) }, async () => {
    await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /无法创建拼图画布上下文/)
  })

  await withFakeBrowser(
    {
      decode: () => ({ width: 640, height: 360 }),
      toDataURL: () => 'data:,',
    },
    async () => {
      await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /拼图导出 JPEG 失败/)
    },
  )

  await withFakeBrowser(
    {
      decode: () => ({ width: 640, height: 360 }),
      toDataURL: () => SAMPLE_PNG,
    },
    async () => {
      await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /拼图导出 JPEG 失败/)
    },
  )

  await withFakeBrowser(
    {
      decode: () => ({ width: 1600, height: 900 }),
      toDataURL: () => `data:image/jpeg;base64,${'A'.repeat(5_000_000)}`,
    },
    async () => {
      await assert.rejects(() => mod.buildAnnotationSheet([makeFrame()]), /拼图体积超出上限/)
    },
  )
})

/* ── 2. 布局、等比、不遮目标与紧凑性 ── */

test('1–8 张横屏、竖屏、方屏与混排均满足最长边 ≤ 1600、等比完整、图外栏不重叠', () => {
  const suites = [
    ['16:9 横屏', () => ({ frameWidth: 1920, frameHeight: 1080, naturalWidth: 1600, naturalHeight: 900 })],
    ['9:16 竖屏', () => ({ frameWidth: 1080, frameHeight: 1920, naturalWidth: 900, naturalHeight: 1600 })],
    ['1:1 方屏', () => ({ frameWidth: 1080, frameHeight: 1080, naturalWidth: 1080, naturalHeight: 1080 })],
    [
      '横竖混排',
      (i) =>
        i % 2 === 0
          ? { frameWidth: 1920, frameHeight: 1080, naturalWidth: 1600, naturalHeight: 900 }
          : { frameWidth: 1080, frameHeight: 1920, naturalWidth: 900, naturalHeight: 1600 },
    ],
  ]

  for (const [label, specOf] of suites) {
    for (let count = 1; count <= 8; count++) {
      const items = Array.from({ length: count }, (_, i) => {
        const spec = specOf(i)
        return makeLayoutItem({
          index: i + 1,
          ...spec,
          region: {
            x: Math.round(spec.frameWidth * 0.2),
            y: Math.round(spec.frameHeight * 0.25),
            width: Math.round(spec.frameWidth * 0.35),
            height: Math.round(spec.frameHeight * 0.3),
          },
        })
      })

      const layout = mod.planAnnotationSheetLayout(items)
      assert.ok(layout.width > 0 && layout.width <= 1600, `${label} N=${count} width=${layout.width}`)
      assert.ok(layout.height > 0 && layout.height <= 1600, `${label} N=${count} height=${layout.height}`)
      assert.equal(layout.tiles.length, count)

      for (let i = 0; i < layout.tiles.length; i++) {
        const tile = layout.tiles[i]
        const item = items[i]
        assert.equal(tile.index, item.index)

        // 图外栏严格位于画面外上方，绝不覆盖画面
        assert.ok(tile.headerRect.y + tile.headerRect.height <= tile.imageRect.y)
        assert.equal(rectsOverlap(tile.headerRect, tile.imageRect), false)

        // 等比展示（允许 1px 取整误差）
        const expectedAr = item.frameWidth / item.frameHeight
        const actualAr = tile.imageRect.width / tile.imageRect.height
        assert.ok(
          Math.abs(actualAr - expectedAr) / expectedAr < 0.015,
          `${label} N=${count} tile ${i}: expected AR ${expectedAr}, got ${actualAr}`,
        )

        // 描边整体位于本帧画面边界内，不越界到图外栏或邻格
        const half = tile.outerLineWidth / 2
        assert.ok(tile.strokeRect.x - half >= tile.imageRect.x - 0.01)
        assert.ok(tile.strokeRect.y - half >= tile.imageRect.y - 0.01)
        assert.ok(tile.strokeRect.x + tile.strokeRect.width + half <= tile.imageRect.x + tile.imageRect.width + 0.01)
        assert.ok(tile.strokeRect.y + tile.strokeRect.height + half <= tile.imageRect.y + tile.imageRect.height + 0.01)

        // 内部选区描边向外扩张，不遮目标内部
        assert.ok(tile.strokeRect.x + half <= tile.regionRect.x + 0.01)
        assert.ok(tile.strokeRect.y + half <= tile.regionRect.y + 0.01)
        assert.ok(tile.strokeRect.x + tile.strokeRect.width - half >= tile.regionRect.x + tile.regionRect.width - 0.01)
        assert.ok(tile.strokeRect.y + tile.strokeRect.height - half >= tile.regionRect.y + tile.regionRect.height - 0.01)

        // 卡片之间互不重叠且都在拼图画布内
        assert.ok(tile.cardRect.x >= 0 && tile.cardRect.y >= 0)
        assert.ok(tile.cardRect.x + tile.cardRect.width <= layout.width)
        assert.ok(tile.cardRect.y + tile.cardRect.height <= layout.height)
        for (let j = i + 1; j < layout.tiles.length; j++) {
          assert.equal(rectsOverlap(tile.cardRect, layout.tiles[j].cardRect), false)
        }
      }
    }
  }
})

test('缩小后的源图不无谓放大，且按原像素坐标准确映射区域；极端长宽比仍保持 ≤ 1600', () => {
  // 源图已缩小到 400×225，但 frameWidth×frameHeight 仍是 1920×1080
  const downscaled = mod.planAnnotationSheetLayout([
    makeLayoutItem({
      index: 4,
      frameWidth: 1920,
      frameHeight: 1080,
      naturalWidth: 400,
      naturalHeight: 225,
      region: { x: 960, y: 540, width: 480, height: 270 },
    }),
  ])
  assert.ok(downscaled.width <= 440 && downscaled.height <= 300, `期望紧凑尺寸，实得 ${downscaled.width}×${downscaled.height}`)
  const t = downscaled.tiles[0]
  assert.equal(t.imageRect.width, 400)
  assert.equal(t.imageRect.height, 225)
  // 原像素 [960..1440, 540..810] 在 1920×1080 中占 [50%..75%, 50%..75%]
  assert.equal(Math.round(t.regionRect.x - t.imageRect.x), 200)
  assert.equal(Math.round(t.regionRect.y - t.imageRect.y), 113)
  assert.equal(Math.round(t.regionRect.width), 100)
  assert.equal(Math.round(t.regionRect.height), 56)

  // 极端宽屏与极端竖条
  for (const extreme of [
    { frameWidth: 4000, frameHeight: 100, naturalWidth: 1600, naturalHeight: 40, region: { x: 0, y: 0, width: 4000, height: 100 } },
    { frameWidth: 100, frameHeight: 4000, naturalWidth: 40, naturalHeight: 1600, region: { x: 0, y: 0, width: 100, height: 4000 } },
    { frameWidth: 4000, frameHeight: 1, naturalWidth: 1600, naturalHeight: 1, region: { x: 100, y: 0, width: 200, height: 1 } },
  ]) {
    const layout = mod.planAnnotationSheetLayout([makeLayoutItem({ index: 2, ...extreme })])
    assert.ok(layout.width <= 1600 && layout.height <= 1600)
    assert.ok(layout.tiles[0].headerRect.width >= 72)
  }
})

test('贴边选区与整帧选区的描边不漂移内侧边界且四边完整落在画面内', () => {
  const imageRect = { x: 12, y: 40, width: 800, height: 450 }
  // 贴左边缘但右侧在画面内部：右侧外扩不应因左侧夹紧而被错误右推
  const leftPinned = mod.computeRegionStrokeRect(
    imageRect,
    { x: 12, y: 140, width: 200, height: 100 },
    6,
  )
  assert.equal(leftPinned.x, 15)
  assert.equal(leftPinned.x + leftPinned.width, 12 + 200 + 3)

  // 整帧选区：四边外沿正好贴合 imageRect 边缘
  const full = mod.computeRegionStrokeRect(imageRect, imageRect, 6)
  assert.deepEqual(full, { x: 15, y: 43, width: 794, height: 444 })
})

/* ── 3. 模拟画布生成与降质量/缩边兜底 ── */

test('模拟画布验证：非连续序号 [2, 5, 8] 标在图外栏，原图与双层描边正确绘制，超长自动降质缩边', async () => {
  await withFakeBrowser(
    {
      decode: () => ({ width: 800, height: 450, withDecode: true }),
      toDataURL: ({ canvas, type, quality }) => {
        assert.equal(type, 'image/jpeg')
        // 首次高质量模拟超大体积，迫使先降质量；长边 > 1280 时仍偏大，迫使缩边后再成功
        if (Math.max(canvas.width, canvas.height) > 1280 || quality > 0.7) {
          return `data:image/jpeg;base64,${'X'.repeat(5_000_000)}`
        }
        return SAMPLE_JPEG
      },
    },
    async (canvases) => {
      const frames = [
        makeFrame({ index: 2, image: SAMPLE_JPEG, region: { x: 100, y: 100, width: 300, height: 200 } }),
        makeFrame({ index: 5, image: SAMPLE_PNG, region: { x: 600, y: 300, width: 400, height: 250 } }),
        makeFrame({ index: 8, image: SAMPLE_JPEG, region: { x: 1200, y: 500, width: 500, height: 300 } }),
      ]
      const result = await mod.buildAnnotationSheet(frames)
      assert.ok(result.startsWith('data:image/jpeg;base64,'))
      assert.ok(result.length < 5_000_000)

      // 至少绘制过一次且最后一张画布尺寸 ≤ 1280（已触发缩边兜底）
      const last = canvases[canvases.length - 1]
      assert.ok(last.width <= 1280 && last.height <= 1280)

      // 校验 [2]、[5]、[8] 文字均在各自图外栏（y 小于对应 drawImage 的 y）
      const texts = last.ops.filter((o) => o.op === 'fillText')
      const draws = last.ops.filter((o) => o.op === 'drawImage')
      assert.deepEqual(texts.map((t) => t.text), ['[2]', '[5]', '[8]'])
      assert.equal(draws.length, 3)
      for (let i = 0; i < 3; i++) {
        assert.ok(texts[i].y < draws[i].y, `序号 ${texts[i].text} 应位于图外栏上方`)
      }

      // 每帧目标区域绘制了高对比双层描边（深色外框 + 亮黄内框）
      const outerStrokes = last.ops.filter((o) => o.op === 'strokeRect' && o.strokeStyle === '#0B0D12')
      const innerStrokes = last.ops.filter((o) => o.op === 'strokeRect' && o.strokeStyle === '#FFE033')
      assert.equal(outerStrokes.length, 3)
      assert.equal(innerStrokes.length, 3)
      for (let i = 0; i < 3; i++) {
        assert.ok(outerStrokes[i].lineWidth > innerStrokes[i].lineWidth)
      }
    },
  )
})

/* ── 4. 真实浏览器 Playwright 像素级查验（有本机 Playwright 时自动运行） ── */

let playwrightChromium = null
let playwrightSkipReason = ''
try {
  const req = createRequire(import.meta.url)
  let pw
  try {
    pw = req('playwright')
  } catch {
    pw = req('playwright-core')
  }
  playwrightChromium = pw.chromium
} catch (error) {
  playwrightSkipReason = `本机未加载 playwright 模块，跳过真实浏览器像素查验：${String(error).slice(0, 120)}`
}

test('Playwright 真实 Chromium：生成 JPEG 拼图、核验像素/不遮目标/非连续序号与解码失败', { skip: playwrightSkipReason || false }, async (t) => {
  let browser
  try {
    browser = await playwrightChromium.launch({ headless: true })
  } catch (error) {
    t.skip(`无法启动本机 Chromium：${String(error).slice(0, 120)}`)
    return
  }

  try {
    // 在空白页直接加载测试模块，避免启动应用、开发服务器或访问本机项目。
    const transformed = await server.transformRequest('/src/features/workbench/model/annotationSheet.ts')
    const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(transformed.code).toString('base64')
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const report = await page.evaluate(async url => {
      const sheetMod = await import(url)

      function makeSourceDataUrl(width, height, mime, bgColor, box, boxColor) {
        const c = document.createElement('canvas')
        c.width = width
        c.height = height
        const ctx = c.getContext('2d')
        ctx.fillStyle = bgColor
        ctx.fillRect(0, 0, width, height)
        if (box) {
          ctx.fillStyle = boxColor
          ctx.fillRect(box.x, box.y, box.width, box.height)
        }
        return c.toDataURL(mime, 0.92)
      }

      async function inspectSheet(dataUrl) {
        const img = new Image()
        await new Promise((resolve, reject) => {
          img.onload = resolve
          img.onerror = reject
          img.src = dataUrl
        })
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        const ctx = c.getContext('2d')
        ctx.drawImage(img, 0, 0)
        return { width: img.naturalWidth, height: img.naturalHeight, ctx }
      }

      // 场景 A：单帧缩小源图（原帧 1920×1080，源图 960×540），目标内填充纯蓝 #1E88E5，核验描边在外侧、目标中心未被遮挡、图外栏有高对比亮黄徽标
      const srcA = makeSourceDataUrl(
        960,
        540,
        'image/jpeg',
        '#F5F7FA',
        { x: 240, y: 135, width: 240, height: 135 },
        '#1E88E5',
      )
      const frameA = {
        index: 5,
        image: srcA,
        frameWidth: 1920,
        frameHeight: 1080,
        region: { x: 480, y: 270, width: 480, height: 270 },
      }
      const layoutA = sheetMod.planAnnotationSheetLayout([
        { ...frameA, naturalWidth: 960, naturalHeight: 540 },
      ])
      const sheetAUrl = await sheetMod.buildAnnotationSheet([frameA])
      const decodedA = await inspectSheet(sheetAUrl)
      const tileA = layoutA.tiles[0]

      // 检查目标中心像素仍是蓝色（未被描边或序号遮挡）
      const cx = Math.round(tileA.regionRect.x + tileA.regionRect.width / 2)
      const cy = Math.round(tileA.regionRect.y + tileA.regionRect.height / 2)
      const centerPixel = Array.from(decodedA.ctx.getImageData(cx, cy, 1, 1).data)

      // 检查选区上边缘外侧描边像素呈现高对比亮黄（高 R、高 G、低 B）
      const sx = Math.round(tileA.strokeRect.x + tileA.strokeRect.width / 2)
      const sy = Math.round(tileA.strokeRect.y)
      const strokePixel = Array.from(decodedA.ctx.getImageData(sx, sy, 1, 1).data)

      // 检查图外栏内存在亮黄 [5] 徽标像素
      const headerData = decodedA.ctx.getImageData(
        tileA.headerRect.x,
        tileA.headerRect.y,
        tileA.headerRect.width,
        tileA.headerRect.height,
      ).data
      let yellowBadgePixels = 0
      let darkTextPixelsInBadgeArea = 0
      for (let py = 0; py < tileA.headerRect.height; py++) {
        for (let px = 0; px < Math.min(60, tileA.headerRect.width); px++) {
          const idx = (py * tileA.headerRect.width + px) * 4
          const r = headerData[idx]
          const g = headerData[idx + 1]
          const b = headerData[idx + 2]
          if (r > 200 && g > 180 && b < 100) yellowBadgePixels++
          if (px >= 10 && px <= 46 && py >= 6 && py <= 22 && r < 60 && g < 60 && b < 60) {
            darkTextPixelsInBadgeArea++
          }
        }
      }

      // 场景 B：JPEG + PNG 混合、横竖方混排、非连续序号 [2, 5, 8]
      const framesB = [
        {
          index: 2,
          image: makeSourceDataUrl(800, 450, 'image/jpeg', '#202632', { x: 100, y: 100, width: 200, height: 120 }, '#4CAF50'),
          frameWidth: 1920,
          frameHeight: 1080,
          region: { x: 240, y: 240, width: 480, height: 288 },
        },
        {
          index: 5,
          image: makeSourceDataUrl(450, 800, 'image/png', '#FFFFFF', { x: 80, y: 200, width: 280, height: 300 }, '#E91E63'),
          frameWidth: 1080,
          frameHeight: 1920,
          region: { x: 192, y: 480, width: 672, height: 720 },
        },
        {
          index: 8,
          image: makeSourceDataUrl(600, 600, 'image/png', '#111111', { x: 0, y: 0, width: 200, height: 200 }, '#FF9800'),
          frameWidth: 1200,
          frameHeight: 1200,
          region: { x: 0, y: 0, width: 400, height: 400 },
        },
      ]
      const sheetBUrl = await sheetMod.buildAnnotationSheet(framesB)
      const decodedB = await inspectSheet(sheetBUrl)

      // 场景 C：满额 8 张 16:9 原帧
      const framesC = Array.from({ length: 8 }, (_, i) => ({
        index: i + 1,
        image: makeSourceDataUrl(
          1600,
          900,
          i % 2 === 0 ? 'image/jpeg' : 'image/png',
          i % 2 === 0 ? '#181C24' : '#F0F2F5',
          { x: 200 + i * 80, y: 180 + i * 40, width: 320, height: 220 },
          '#29B6F6',
        ),
        frameWidth: 1920,
        frameHeight: 1080,
        region: { x: Math.round((200 + i * 80) * 1.2), y: Math.round((180 + i * 40) * 1.2), width: 384, height: 264 },
      }))
      const sheetCUrl = await sheetMod.buildAnnotationSheet(framesC)
      const decodedC = await inspectSheet(sheetCUrl)

      // 场景 D：损坏的 PNG/JPEG data URL 在真实浏览器解码失败抛中文错
      let corruptError = ''
      try {
        await sheetMod.buildAnnotationSheet([
          {
            index: 3,
            image: 'data:image/png;base64,notreallyvalidpngbytes1234',
            frameWidth: 1920,
            frameHeight: 1080,
            region: { x: 0, y: 0, width: 100, height: 100 },
          },
        ])
      } catch (err) {
        corruptError = err instanceof Error ? err.message : String(err)
      }

      return {
        a: {
          prefixOk: sheetAUrl.startsWith('data:image/jpeg;base64,'),
          length: sheetAUrl.length,
          width: decodedA.width,
          height: decodedA.height,
          centerPixel,
          strokePixel,
          yellowBadgePixels,
          darkTextPixelsInBadgeArea,
        },
        b: {
          prefixOk: sheetBUrl.startsWith('data:image/jpeg;base64,'),
          length: sheetBUrl.length,
          width: decodedB.width,
          height: decodedB.height,
        },
        c: {
          prefixOk: sheetCUrl.startsWith('data:image/jpeg;base64,'),
          length: sheetCUrl.length,
          width: decodedC.width,
          height: decodedC.height,
        },
        corruptError,
      }
    }, moduleUrl)

    // 校验场景 A
    assert.equal(report.a.prefixOk, true)
    assert.ok(report.a.length < 5_000_000)
    assert.ok(report.a.width <= 1600 && report.a.height <= 1600)
    // 蓝色目标中心（#1E88E5）保持蓝色，未被遮挡
    assert.ok(report.a.centerPixel[2] > 170 && report.a.centerPixel[0] < 90, `目标中心颜色异常: ${report.a.centerPixel}`)
    // 外侧描边呈现亮黄色（#FFE033）
    assert.ok(report.a.strokePixel[0] > 180 && report.a.strokePixel[1] > 160 && report.a.strokePixel[2] < 120, `描边颜色异常: ${report.a.strokePixel}`)
    // 图外栏中有明显的亮黄徽标和深色 [5] 文字像素
    assert.ok(report.a.yellowBadgePixels > 250, `图外栏徽标像素不足: ${report.a.yellowBadgePixels}`)
    assert.ok(report.a.darkTextPixelsInBadgeArea > 20, `图外栏文字像素不足: ${report.a.darkTextPixelsInBadgeArea}`)

    // 校验场景 B（混排 JPEG/PNG、非连续序号）
    assert.equal(report.b.prefixOk, true)
    assert.ok(report.b.length < 5_000_000)
    assert.ok(report.b.width <= 1600 && report.b.height <= 1600)

    // 校验场景 C（满额 8 张）
    assert.equal(report.c.prefixOk, true)
    assert.ok(report.c.length < 5_000_000)
    assert.ok(report.c.width <= 1600 && report.c.height <= 1600)

    // 校验场景 D（解码失败抛中文错误）
    assert.match(report.corruptError, /批注 \[3\] 的截图解码失败/)

    await page.close()
  } finally {
    await browser?.close()
  }
})
