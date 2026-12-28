// 真实 Chromium + 隔离 fetch 流。验证从工作台派单快照到操作请求，不访问项目、模型或更新服务。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const dir = mkdtempSync(join(tmpdir(), 'fm-live-'))
console.log('截图', dir)
const vite = await createServer({ cacheDir: join(tmpdir(), 'fengmotion-vite-island'), server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
await vite.listen()
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN' })
  const origin = new URL(vite.resolvedUrls.local[0]).origin
  const errors = []
  page.on('pageerror', e => { console.log(e.message); errors.push(e.message) })
  const project = { name: '海边的夏天', id: 'p', updatedAt: new Date().toISOString(), stage: 'draft', counts: {}, durationMs: 0 }
  await page.addInitScript(() => {
    window.downloads = 0
    window.fengmotion = {
      onUpdateStatus(handler) {
        window.reportUpdate = handler
        return () => { delete window.reportUpdate }
      },
      async downloadUpdate() {
        window.downloads++
        window.reportUpdate('正在下载更新 48%')
      },
    }
    window.connections = 0
    window.writes = []
    const request = window.fetch
    window.fetch = (input, options) => {
      const path = new URL(input.url ?? input, location.href).pathname
      if (!path.startsWith('/api/projects/p/bot-tasks')) return request(input, options)
      if (path.endsWith('/stream')) {
        window.connections++
        return Promise.resolve(new Response(new ReadableStream({ start(controller) {
          window.emitTasks = items => {
            window.snapshot = items
            const body = JSON.stringify({ items, roster: { members: [], bindings: [] } })
            controller.enqueue(new TextEncoder().encode('event: bot_task.snapshot\ndata: ' + body + '\n\n'))
          }
          window.emitTasks([])
        } }), { headers: { 'Content-Type': 'text/event-stream' } }))
      }
      const body = JSON.parse(options.body)
      window.writes.push({ path, body })
      const task = window.snapshot.find(t => path.includes('/' + t.taskId + '/'))
      return Promise.resolve(Response.json(task ?? {}))
    }
  })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (!url.pathname.startsWith('/api/')) return url.origin === origin ? route.continue() : route.abort()
    if (url.pathname === '/api/local-documents') return route.fulfill({ json: [] })
    if (url.pathname === '/api/projects') return route.fulfill({ json: { items: [project] } })
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 120000 })
  const island = page.locator('.fm-island')
  const trigger = island.locator('.fm-island-trigger')
  const rail = page.locator('.fm-island-rail')
  const shot = async label => {
    await page.waitForTimeout(450)
    const { width } = page.viewportSize()
    const clip = { x: Math.max(0, width / 2 - 260), y: 0, width: Math.min(520, width), height: 48 }
    await page.screenshot({ path: join(dir, label + '.png'), clip })
  }
  await island.locator('.fm-island-recent').waitFor({ state: 'attached', timeout: 120000 })
  await page.keyboard.press('Control+k')
  const search = page.locator('.hm-kcmd-dialog')
  await search.locator('input').fill('@小羽 写一段海边短片')
  await search.getByText('海边的夏天 · 预填草稿，确认后发送').waitFor()
  await page.keyboard.press('Escape')
  await search.waitFor({ state: 'hidden' })
  await page.keyboard.press('Control+k')
  await page.locator('.hm-kcmd-dialog input').fill('@析木 导入 https://github.com/team/guide')
  await page.getByText('预填 GitHub 技能导入地址').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.hm-kcmd-dialog').waitFor({ state: 'hidden' })
  await trigger.focus()
  await page.keyboard.press('Shift+Enter')
  await page.waitForFunction(() => window.emitTasks !== undefined)
  const task = { projectId: 'p', taskId: 'crew-a', sessionId: 'session', requestId: 'req', botName: '阿墨', botId: 'polish',
    capability: 'copy.polish.v1', state: 'running', startedAt: Date.now(), phase: '正在润色旁白', track: '旁白轨', summary: '核对语气与节奏' }
  const apply = { ...task, botName: '小帧', botId: 'visual', capability: 'asset.repair.v1', taskId: 'crew-b',
    state: 'delivered', sourceHash: 'original', track: '画面轨', summary: '已找到缺少的图片，等待你采用。' }
  const ask = { ...task, botName: '小字', botId: 'subtitle', capability: 'subtitle.reflow.v1', taskId: 'crew-c',
    state: 'awaiting_info', field: 'maxChars', choices: ['12','16'], question: '每行最多放几个字？', track: '字幕轨' }
  const emit = tasks => page.evaluate(tasks => window.emitTasks(tasks), tasks)
  await emit([task])
  await island.locator('[aria-label*="阿墨"][aria-label*="执行中"]').waitFor()
  await page.keyboard.press('Escape')
  await island.getByText('正在润色旁白').waitFor()
  const link = island.locator('.fm-island-link')
  await link.hover()
  const box = await link.boundingBox()
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + 54, { steps: 5 })
  await page.mouse.up()
  assert.equal(await rail.count(), 0, '下拉不触发实况')
  await trigger.press('ArrowDown')
  assert.equal(await rail.count(), 0)
  await emit([ask, apply, task])
  await page.locator('.fm-island[data-state=waiting] .fm-island-details').click()
  await rail.getByLabel('每行 12 字').waitFor()
  assert.equal(await page.evaluate(() => window.connections), 1)
  for (const theme of ['light','dark','tactile']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    for (const width of [760,900,1100,1280]) {
      await page.setViewportSize({ width, height: 740 })
      await shot(theme + '-' + width)
      assert.equal((await island.boundingBox()).height, 30)
      assert.equal((await rail.boundingBox()).y, (await island.boundingBox()).y)
      assert(await rail.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight === 30))
      assert.equal(await page.locator('.fm-live-card').count(), 0)
      assert(await rail.locator('.fm-live-track').evaluate(el => el.scrollWidth <= el.clientWidth), '问题和两个选项同屏')
      assert.equal(await page.locator('.fm-island-anchor').evaluate(el => getComputedStyle(el).webkitAppRegion), 'no-drag')
    }
  }
  await rail.getByLabel('每行 12 字').click()
  const next = rail.getByLabel('下一条实况')
  await next.click()
  await shot('apply')
  await rail.getByLabel('采用到工作稿').click()
  await next.click()
  await rail.getByText('停止', { exact: true }).click()
  const writes = await page.evaluate(() => window.writes)
  assert.equal(writes[0].body.previousTaskId, 'crew-c')
  assert.equal(writes[0].body.answer, '12')
  assert.equal(writes[1].path, '/api/projects/p/bot-tasks/crew-b/apply')
  assert.deepEqual(writes[1].body, { sourceHash: 'original' })
  assert.equal(writes[2].path, '/api/projects/p/bot-tasks/crew-a/cancel')
  await rail.getByLabel('上一条实况').click()
  await rail.getByText('忽略提醒').click()
  await emit([ask, apply, task])
  assert.equal(await rail.getByLabel('采用到工作稿').count(), 0)
  await emit([{ ...task, state: 'reviewed' }])
  await page.locator('.fm-island[data-state=done]').waitFor()
  await page.waitForTimeout(5600)
  assert.equal(await island.getAttribute('data-state'), 'done')
  await page.mouse.click(50, 530)
  await rail.waitFor({ state: 'hidden' })
  await page.locator('.fm-island[data-state=idle]').waitFor()
  await trigger.click()
  await island.locator('.fm-island-details').click()
  await rail.getByLabel(/查看委托.*已交付建议/).waitFor()
  await rail.locator('time').waitFor()
  await shot('history')
  await page.keyboard.press('Escape')
  if (await island.getAttribute('data-expanded') === 'true') await trigger.click()
  const signal = data => page.evaluate(async data => (await import('/src/shared/lib/islandSignals.ts')).publishSignal(data), data)
  await signal({ source: 'media', projectId: 'p', id: 'upload', stage: '上传素材', status: 'running', progress: .34 })
  await island.locator('.fm-island-progress').waitFor()
  assert.equal(await island.getAttribute('data-expanded'), 'false')
  await signal({ source: 'media', projectId: 'p', id: 'upload', stage: '上传完成', status: 'done' })
  await page.getByText('上传完成').waitFor()
  await page.mouse.move(100, 600)
  await page.getByText('上传完成').waitFor({ state: 'hidden', timeout: 7000 })
  await page.evaluate(() => window.reportUpdate('发现新版本 1.2.3，可在设置里选择更新'))
  await island.getByText(/发现新版本/).waitFor()
  assert.equal(await page.evaluate(() => window.downloads), 0)
  assert.equal(await page.locator('.fm-update-notice').count(), 0)
  await trigger.press('Alt+Enter')
  await rail.getByRole('button', { name: '下载更新' }).click()
  await rail.getByText('48%', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.downloads), 1)
  await page.keyboard.press('Escape')
  await rail.waitFor({ state: 'hidden' })
  await island.locator('.fm-island-progress circle[stroke-dasharray="48 100"]').waitFor()
  assert.equal(await island.getAttribute('data-expanded'), 'false')
  await page.evaluate(() => window.reportUpdate('新版本 1.2.3 已就绪，重启后生效'))
  await island.getByText(/重启后生效/).waitFor()
  await shot('update')
  assert.deepEqual(errors, [])
  console.log('30px 横向实况、投递快指、SSE 单连接、追问、采用、停止、忽略、悬停与历史、静默环、更新确认通过')
} finally {
  await browser.close()
  await vite.close()
}
