// 从 frontend 执行。只使用隔离项目和模拟请求，绝不下载外部技能或调用模型。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const dir = mkdtempSync(join(tmpdir(), 'fm-drop-'))
console.log('截图', dir)
const vite = await createServer({ cacheDir: join(tmpdir(), 'fm-vite-drop'), server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await vite.listen()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN' })
  const origin = new URL(vite.resolvedUrls.local[0]).origin
  const errors = []
  const requests = []
  const uploads = []
  let noProject = false
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  const project = { name: '茶园春日预告', id: 'project-test', updatedAt: new Date().toISOString(), stage: 'draft', counts: {}, durationMs: 0 }
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/')) return url.origin === origin ? route.continue() : route.abort()
    if (url.pathname === '/api/local-documents') return route.fulfill({ json: [] })
    if (url.pathname.startsWith('/api/local-documents/') && request.method() === 'PUT') {
      const { projectId, expectedRevision, data, deleted } = request.postDataJSON()
      const [, , , namespace, id] = url.pathname.split('/')
      return route.fulfill({ json: { namespace, id: decodeURIComponent(id), projectId, revision: expectedRevision + 1, data, deleted, updatedAt: new Date().toISOString() } })
    }
    if (url.pathname === '/api/projects') return route.fulfill({ json: { items: noProject ? [] : [project] } })
    if (url.pathname === '/api/assets/uploads') {
      uploads.push(request.postDataJSON().projectId)
      return uploads.length === 1
        ? route.fulfill({ json: { uploadId: 'upload-test', chunkSizeBytes: 4096, receivedBytes: 0 } })
        : route.fulfill({ status: 400, json: { message: '测试上传错误' } })
    }
    if (url.pathname === '/api/assets/uploads/upload-test/chunks/0') return route.fulfill({ json: {} })
    if (url.pathname === '/api/assets/uploads/upload-test/complete') return route.fulfill({ json: { asset: { id: 'image-test' } } })
    if (url.pathname === '/api/assets/image-test') return route.fulfill({ json: { id: 'image-test', projectId: project.id, name: 'sky.png', mediaType: 'image' } })
    if (request.method() === 'POST') requests.push(url.pathname)
    return route.fulfill({ status: 503, json: {} })
  })
  const trigger = page.locator('.fm-island-trigger')
  const start = async () => {
    await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 120000 })
    await trigger.waitFor({ timeout: 90000 })
    if (!noProject) await page.locator('.fm-island-recent').waitFor({ state: 'attached' })
    await page.evaluate(() => {
      window.windowDrops = 0
      window.addEventListener('drop', () => window.windowDrops++)
    })
  }
  const dispatch = (kind, event, selector = '.fm-island-trigger') => page.locator(selector).evaluate(async (element, { kind, event }) => {
    const data = new DataTransfer()
    if (kind === 'image') {
      const canvas = document.createElement('canvas')
      canvas.width = 64
      canvas.height = 32
      const context = canvas.getContext('2d')
      context.fillStyle = '#407090'
      context.fillRect(0, 0, 64, 32)
      const blob = await new Promise(resolve => canvas.toBlob(resolve))
      data.items.add(new File([blob], 'sky.png', { type: 'image/png' }))
    } else if (kind === 'subtitle') {
      data.items.add(new File(['WEBVTT\n\n00:01.000 --> 00:02.000\n茶园清晨'], 'test.vtt', { type: 'text/vtt' }))
    } else if (kind === 'uri') data.setData('text/uri-list', 'https://github.com/team/guide')
    else data.setData('text/plain', kind)
    const rect = element.getBoundingClientRect()
    const options = { bubbles: true, cancelable: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 }
    const e = event === 'paste' ? new ClipboardEvent(event, { ...options, clipboardData: data }) : new DragEvent(event, { ...options, dataTransfer: data })
    element.dispatchEvent(e)
    return e.defaultPrevented
  }, { kind, event })
  const shot = async label => {
    const width = page.viewportSize().width
    await page.screenshot({ path: join(dir, label + '.png'), clip: { x: width / 2 - 220, y: 0, width: 440, height: 46 } })
  }
  await start()
  // 真实 Chromium 拖动，确认 window 捕获监听不会抢走头像投递。
  await page.evaluate(() => {
    const source = document.createElement('div')
    source.id = 'delivery-source'
    source.draggable = true
    source.textContent = '测试文稿'
    source.ondragstart = event => event.dataTransfer.setData('text/plain', '茶园晨光')
    source.style.cssText = 'position:fixed;top:260px;left:600px;width:80px;z-index:999'
    document.body.append(source)
  })
  await page.locator('#delivery-source').hover()
  await page.mouse.down()
  await page.mouse.move(640, 20, { steps: 15 })
  await page.mouse.move(641, 20)
  await page.locator('.fm-crew-rail').waitFor()
  await page.waitForTimeout(450)
  const face = page.locator('[data-member]').first()
  const box = await face.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 })
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  assert.equal(await face.getAttribute('data-recipient'), 'true')
  await page.mouse.up()
  await page.locator('.bt-assignment').waitFor({ timeout: 12000 })
  assert.equal(await page.getByRole('textbox', { name: '主题', exact: true }).inputValue(), '茶园晨光')
  await start()
  const checkInline = async () => {
    await page.locator('.fm-island[data-files=true]').waitFor()
    await page.waitForTimeout(380)
    const bounds = await page.locator('.fm-island').evaluate(island => {
      const box = island.getBoundingClientRect()
      const line = island.querySelector('.fm-island-line')
      const controls = line.querySelectorAll('.fm-drop-hint, .fm-drop-tray, [data-drop-slot]')
      return {
        height: box.height, content: line.scrollHeight, inert: line.inert,
        within: controls.length > 0 && Array.from(controls).every(el => {
          const r = el.getBoundingClientRect()
          return r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right + 1
        }),
      }
    })
    assert.deepEqual(bounds, { height: 30, content: 30, inert: false, within: true })
  }
  await dispatch('image', 'paste')
  await checkInline()
  await trigger.click()
  await page.locator('.fm-drop-tray').waitFor({ state: 'detached' })
  await dispatch('image', 'dragenter', 'body')
  await checkInline()
  await shot('inline-hint')
  await dispatch('image', 'dragenter')
  await dispatch('image', 'dragover')
  const projectSlot = '[data-drop-slot=project]'
  await page.locator(projectSlot).waitFor()
  await dispatch('image', 'dragover', projectSlot)
  await page.locator(projectSlot + '[data-active=true]').waitFor()
  for (const theme of ['dark', 'light', 'tactile']) {
    await page.setViewportSize({ width: 720, height: 680 })
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await checkInline()
    await shot(theme)
  }
  assert.equal(await dispatch('image', 'drop', projectSlot), true)
  await page.locator('.fm-toast-text').filter({ hasText: '已导入 1 项素材到项目' }).waitFor()
  await dispatch('image', 'paste')
  await page.locator('[data-drop-slot=library]').click()
  await page.locator('.fm-toast-text').filter({ hasText: '失败 1 项' }).waitFor()
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(dir, 'upload-error.png'), clip: { x: 140, y: 0, width: 440, height: 154 } })
  assert.deepEqual(uploads, [project.id, null])
  assert.equal(await page.evaluate(() => window.windowDrops), 0)
  await start()
  await dispatch('image', 'drop')
  await page.locator('[data-drop-slot=visual]').click()
  await page.locator('.bt-assignment').waitFor()
  const draft = await page.getByRole('textbox', { name: '分镜或画面想法' }).inputValue()
  assert.match(draft, /64×32.*#407090/)
  await start()
  await dispatch('subtitle', 'dragover')
  await page.locator('.fm-drop-hint').waitFor()
  await checkInline()
  await shot('subtitle')
  await dispatch('subtitle', 'drop')
  await page.locator('.bt-assignment').waitFor()
  assert.equal(await page.getByRole('textbox', { name: '文稿', exact: true }).inputValue(), '茶园清晨')
  await start()
  await dispatch('普通文稿', 'paste')
  await page.locator('.fm-crew-count').waitFor()
  await page.keyboard.press('Escape')
  const url = 'https://github.com/team/notes/tree/main/docs'
  await dispatch(url, 'paste')
  const address = page.locator('.gi-dialog .gi-address input').first()
  await address.waitFor()
  assert.equal(await address.inputValue(), url)
  assert.equal(await dispatch('https://github.com/team/change', 'paste', '.gi-dialog .gi-address input'), false)
  noProject = true
  await start()
  await dispatch('image', 'drop')
  assert.equal(await page.locator(projectSlot).isDisabled(), true)
  assert.equal(await page.locator('[data-drop-slot=visual]').isDisabled(), true)
  await checkInline()
  await shot('no-project')
  await page.keyboard.press('Escape')
  await page.locator('.fm-drop-tray').waitFor({ state: 'detached' })
  assert.equal(await dispatch('uri', 'dragover'), true)
  await dispatch('uri', 'drop')
  await address.waitFor()
  assert.equal(await address.inputValue(), 'https://github.com/team/guide')
  assert.deepEqual(requests.filter(path => /creation|skills|packages/.test(path)), [])
  assert.deepEqual(errors, [])
  console.log('投递验证已通过')
} finally {
  await browser.close()
  await vite.close()
}
