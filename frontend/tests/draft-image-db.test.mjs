// 工作台草稿大截图持久化：独立 IndexedDB、一稿一行、FIFO 串行（含清空）、
// 事务完成才 resolve、失败只 reject 自己且不阻塞后续、刷新后恢复。
// 浏览器能力用本机 Playwright Chromium 真实执行；未安装时跳过。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const ORIGIN = 'http://127.0.0.1:18729'

let playwrightChromium = null
let skipReason = ''
try {
  const require = createRequire(import.meta.url)
  let playwright
  try {
    playwright = require('playwright')
  } catch {
    playwright = require('playwright-core')
  }
  playwrightChromium = playwright.chromium
} catch (error) {
  skipReason = `本机未加载 playwright 模块，跳过草稿截图 IndexedDB 测试：${String(error).slice(0, 120)}`
}

let browser = null
if (!skipReason) {
  try {
    browser = await playwrightChromium.launch({ headless: true })
  } catch (error) {
    skipReason = `无法启动本机 Chromium：${String(error).slice(0, 120)}`
  }
}

let server
let page
let moduleUrl = ''

before(async () => {
  if (skipReason) return
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  const transformed = await server.transformRequest('/src/features/chat/model/draft/draftImageDb.ts')
  if (!transformed?.code) throw new Error('无法转换 draftImageDb.ts')
  moduleUrl = 'data:text/javascript;base64,' + Buffer.from(transformed.code).toString('base64')
  page = await browser.newPage()
  // 提供真实的 http 源，IndexedDB 在 about:blank 下不可用；不访问本机服务。
  await page.route('**/*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: '<!doctype html><meta charset="utf-8"><title>draft-image-db</title>',
    }),
  )
  await page.goto(ORIGIN)
})

after(async () => {
  await page?.close().catch(() => {})
  await browser?.close().catch(() => {})
  await server?.close().catch(() => {})
})

function dbTest(name, fn) {
  test(name, async (t) => {
    if (skipReason) {
      t.skip(skipReason)
      return
    }
    await fn(t)
  })
}

dbTest('一稿一行：写入、覆盖、按键读取，缺失返回 null，不占 localStorage', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
    await db.writeDraftImages('p1:s1', {
      token: 't1',
      images: { 'frame-1': 'data:image/png;base64,AAAA', 'frame-2': 'data:image/png;base64,BBBB' },
    })
    const first = await db.readDraftImages('p1:s1')
    await db.writeDraftImages('p1:s2', {
      token: 't2',
      images: { 'frame-9': 'data:image/jpeg;base64,CCCC' },
    })
    await db.writeDraftImages('p1:s1', {
      token: 't3',
      images: { 'frame-2': 'data:image/jpeg;base64,DDDD' },
    })
    return {
      first,
      missing: await db.readDraftImages('p1:none'),
      overwritten: await db.readDraftImages('p1:s1'),
      other: await db.readDraftImages('p1:s2'),
      localStorageEntries: localStorage.length,
    }
  }, moduleUrl)

  assert.deepEqual(result.first, {
    token: 't1',
    images: { 'frame-1': 'data:image/png;base64,AAAA', 'frame-2': 'data:image/png;base64,BBBB' },
  })
  assert.equal(result.missing, null)
  assert.deepEqual(result.overwritten, {
    token: 't3',
    images: { 'frame-2': 'data:image/jpeg;base64,DDDD' },
  })
  assert.deepEqual(result.other, {
    token: 't2',
    images: { 'frame-9': 'data:image/jpeg;base64,CCCC' },
  })
  assert.equal(result.localStorageEntries, 0)
})

dbTest('删除只移除指定草稿，清空移除全部草稿截图，重复删除不报错', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
    await db.writeDraftImages('a', { token: 'ta', images: { x: '1' } })
    await db.writeDraftImages('b', { token: 'tb', images: { y: '2' } })
    await db.deleteDraftImages('a')
    await db.deleteDraftImages('missing')
    const afterDelete = { a: await db.readDraftImages('a'), b: await db.readDraftImages('b') }
    await db.clearDraftImages()
    const afterClear = { a: await db.readDraftImages('a'), b: await db.readDraftImages('b') }
    return { afterDelete, afterClear }
  }, moduleUrl)

  assert.deepEqual(result.afterDelete, {
    a: null,
    b: { token: 'tb', images: { y: '2' } },
  })
  assert.deepEqual(result.afterClear, { a: null, b: null })
})

dbTest('项目清理按图片库键删除，保留其他项目和清理之后的新截图', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
    const save = key => db.writeDraftImages(key, { token: key, images: { a: 'jpeg' } })
    const keys = ['p:1', 'p:2', 'p:other:1', 'p2:1', 'p:later']
    await Promise.all([
      ...keys.slice(0, 4).map(save),
      db.clearDraftImages(key => key.slice(0, key.lastIndexOf(':')) === 'p'),
      save('p:later'),
    ])
    return Promise.all(keys.map(async key => (await db.readDraftImages(key))?.token ?? null))
  }, moduleUrl)
  assert.deepEqual(result, [null, null, 'p:other:1', 'p2:1', 'p:later'])
})

dbTest('项目范围清理与前序写入按 FIFO 排队', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
    const row = { token: 'old', images: { old: 'A' } }
    const beforeCleanup = db.writeDraftImages('deleted:session', row)
    const cleanup = db.clearDraftImages(key => key.slice(0, key.lastIndexOf(':')) === 'deleted')
    const afterCleanup = db.writeDraftImages('deleted:new', { token: 'new', images: { fresh: 'B' } })
    await Promise.all([beforeCleanup, cleanup, afterCleanup])
    return [await db.readDraftImages('deleted:session'), await db.readDraftImages('deleted:new')]
  }, moduleUrl)
  assert.deepEqual(result, [null, { token: 'new', images: { fresh: 'B' } }])
})

dbTest('同一页调用按调用顺序执行（含清空），读取看到前序写入', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    const timeout = (ms, label) =>
      new Promise((_, reject) => setTimeout(() => reject(new Error(`超时：${label}`)), ms))
    await db.clearDraftImages()

    await Promise.race([
      Promise.all([
        db.writeDraftImages('work:1', { token: 'old', images: { a: '1' } }),
        db.writeDraftImages('work:2', { token: 'old', images: { b: '2' } }),
        db.clearDraftImages(),
        db.writeDraftImages('work:3', { token: 'new', images: { c: '3' } }),
      ]),
      timeout(5000, '清空队列未完成'),
    ])
    const afterClear = await Promise.all([
      db.readDraftImages('work:1'),
      db.readDraftImages('work:2'),
      db.readDraftImages('work:3'),
    ])

    const order = []
    await Promise.race([
      Promise.all([
        db
          .writeDraftImages('seq', { token: '1', images: { v: '1' } })
          .then(() => order.push('w1')),
        db.readDraftImages('seq').then((r) => {
          order.push('r1:' + r?.token)
        }),
        db
          .writeDraftImages('seq', { token: '2', images: { v: '2' } })
          .then(() => order.push('w2')),
        db.readDraftImages('seq').then((r) => {
          order.push('r2:' + r?.token)
        }),
      ]),
      timeout(5000, '读写队列未完成'),
    ])

    return { afterClear, order }
  }, moduleUrl)

  assert.deepEqual(result.afterClear, [null, null, { token: 'new', images: { c: '3' } }])
  assert.deepEqual(result.order, ['w1', 'r1:1', 'w2', 'r2:2'])
})

dbTest('单次写入失败只 reject 该调用，后续写入、清空与读取照常完成', async () => {
  const result = await page.evaluate(async (url) => {
    const db = await import(url)
    const timeout = (ms, label) =>
      new Promise((_, reject) => setTimeout(() => reject(new Error(`超时：${label}`)), ms))
    await db.clearDraftImages()

    let failure = null
    const bad = db
      .writeDraftImages('bad', { token: 'x', images: { broken: () => 'x' } })
      .catch((error) => {
        failure = { name: error?.name ?? '', message: String(error?.message ?? error) }
      })

    const pending = [
      bad,
      db.writeDraftImages('good', { token: 'ok', images: { frame: 'AAAA' } }),
      db.clearDraftImages(),
      db.writeDraftImages('last', { token: 'z', images: { frame: 'BBBB' } }),
    ]
    await Promise.race([Promise.all(pending), timeout(5000, '失败后队列被阻塞')])

    return {
      failure,
      bad: await db.readDraftImages('bad'),
      good: await db.readDraftImages('good'),
      last: await db.readDraftImages('last'),
    }
  }, moduleUrl)

  assert.ok(result.failure, '不可克隆的记录必须让写入 reject')
  assert.equal(result.failure.name, 'DataCloneError')
  assert.equal(result.bad, null)
  assert.equal(result.good, null)
  assert.deepEqual(result.last, { token: 'z', images: { frame: 'BBBB' } })
})

dbTest('刷新后按草稿 key 恢复截图；清空后刷新仍为空', async () => {
  await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
    await db.writeDraftImages('p9:s9', {
      token: 'token-9',
      images: { 'note-1': 'data:image/png;base64,AAAA', 'note-2': 'data:image/png;base64,BBBB' },
    })
  }, moduleUrl)

  await page.reload()
  const restored = await page.evaluate(async (url) => {
    const db = await import(url)
    return db.readDraftImages('p9:s9')
  }, moduleUrl)
  assert.deepEqual(restored, {
    token: 'token-9',
    images: { 'note-1': 'data:image/png;base64,AAAA', 'note-2': 'data:image/png;base64,BBBB' },
  })

  await page.evaluate(async (url) => {
    const db = await import(url)
    await db.clearDraftImages()
  }, moduleUrl)
  await page.reload()
  const cleared = await page.evaluate(async (url) => {
    const db = await import(url)
    return db.readDraftImages('p9:s9')
  }, moduleUrl)
  assert.equal(cleared, null)
})
