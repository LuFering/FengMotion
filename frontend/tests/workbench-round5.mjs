// 工作台回归：普通制作与技能项目都不发起审看请求，保留版本、记录和回到原对话。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp, readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const origin = process.env.UI_URL || 'http://127.0.0.1:5173'
const output = process.env.UI_SHOTS || await mkdtemp(resolve(tmpdir(), 'fm-wb-round5-'))
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
await mkdir(output, { recursive: true })

const videoV1 = await readFile(resolve('public/fx-style-previews/swiss-motion.mp4'))
const now = new Date().toISOString()
const makeProject = (id, name) => ({
  id, name, tagline: '', stage: 'editing', genomeId: null,
  counts: { scenes: 1, doneScenes: 0, storyboardSegments: 0, compositions: 1, timelineClips: 1 },
  coverUrl: null, rootPath: `projects/${id}`, createdAt: now, updatedAt: now, durationMs: 6000,
  targetDurationMs: 6000, etag: `etag-${id}`,
  settings: { width: 1280, height: 720, fps: 30, targetDurationMs: 6000, genomeId: null },
})

const browser = await chromium.launch()
const errors = []

async function openContext() {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  await ctx.addInitScript(() => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: 'light' }))
  })
  const page = await ctx.newPage()
  if (!process.env.UI_URL) await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const file = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.origin !== origin || !file.startsWith(dist + sep)) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(15000)
  return { ctx, page }
}

try {
  // ── 场景 1：普通源码项目 + 外部技能成片登记 + 记录页签失败任务回原对话 ──
  {
    const { ctx, page } = await openContext()
    const proj = makeProject('r5-plain', '第五轮源码项目')
    const sess = { id: 'r5-s1', projectId: 'r5-plain', createdAt: now, updatedAt: now, messageCount: 3, title: '第五轮普通项目' }
    let registeredPath = null

    await page.route((u) => u.pathname.startsWith('/api/'), async (route) => {
      const req = route.request()
      const urlObj = new URL(req.url())
      const path = urlObj.pathname
      const send = (json) => route.fulfill({ json })

      if (path === '/api/projects') return send({ items: [proj] })
      if (path === '/api/projects/r5-plain') return send(proj)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
      if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
      if (path.endsWith('/workflow-binding')) return send(null)
      if (path.endsWith('/chat-sessions')) return send({ items: [sess] })
      if (path.endsWith('/messages')) {
        return send({
          items: [
            { id: 'u-1', role: 'user', text: '做一支 6 秒几何动效开场', sessionId: 'r5-s1', createdAt: '2026-12-24T09:30:00Z' },
            { id: 'a-1', role: 'assistant', text: '已完成第一版成片。', taskId: 'u-1', render: { state: 'rendered', version: 1, artifactPath: 'renders/v1.mp4' }, sessionId: 'r5-s1', createdAt: '2026-12-24T09:35:00Z' },
            { id: 'u-2', role: 'user', text: '把片尾字幕放大一点并加上淡入节奏', sessionId: 'r5-s1', createdAt: '2026-12-24T10:15:00Z' },
          ],
        })
      }
      if (path.endsWith('/artifacts/content')) {
        const p = urlObj.searchParams.get('path') || ''
        if (p === 'prompt.original.md') return route.fulfill({ contentType: 'text/markdown; charset=utf-8', body: '做一支 6 秒几何动效开场' })
        if (p === 'corrections.md') {
          return route.fulfill({
            status: 200, contentType: 'text/markdown; charset=utf-8',
            body: '## 2026-12-24T10:15:00Z\n<!-- fengmotion-request:req-fail -->\n用户原话：把片尾字幕放大一点并加上淡入节奏\n',
          })
        }
        return route.fulfill({ status: 200, contentType: 'video/mp4', body: videoV1 })
      }
      if (path.endsWith('/scene/versions')) {
        return send({
          items: [{
            version: 1, createdAt: '2026-12-24T09:35:00Z', prompt: '做一支 6 秒几何动效开场',
            editSummary: '第一版成片', artifactPath: 'renders/v1.mp4', source: 'create',
            film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'snap-1', output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } },
          }],
        })
      }
      if (path.endsWith('/scene')) {
        return send({ projectId: 'r5-plain', initialized: true, version: 1, artifactPath: 'renders/v1.mp4', film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'snap-1' } })
      }
      if (path.endsWith('/creation-jobs')) {
        return send([
          { requestId: 'req-fail', projectId: 'r5-plain', sessionId: 'r5-s1', userMessageId: 'u-2', state: 'failed', phase: 'editing', error: '模型响应超时，请稍后重试', result: null, createdAt: '2026-12-24T10:15:00Z' },
          { requestId: 'req-ok', projectId: 'r5-plain', sessionId: 'r5-s1', userMessageId: 'u-1', state: 'rendered', phase: 'done', error: null, result: { version: 1, reply: '已完成第一版成片' }, createdAt: '2026-12-24T09:35:00Z' },
        ])
      }
      if (path.endsWith('/render-jobs')) return send([])
      if (path.endsWith('/skill-films') && req.method() === 'POST') {
        registeredPath = req.postDataJSON()?.path ?? null
        return send({ version: 2 })
      }
      if (path.endsWith('/skill-films')) {
        return send(registeredPath ? [] : [{ path: 'outputs/mv-r1.mp4', sizeBytes: 102400, modifiedAt: now }])
      }
      if (path.endsWith('/source/state')) return send({ projectId: 'r5-plain', version: 1, dirty: false, status: 'clean' })
      if (path.includes('/live-preview')) return route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
      if (path.endsWith('/workflow/film')) return send({ ready: true })
      if (path.endsWith('/workflow/preview-image-capability')) return send({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
      if (path.endsWith('/local-documents')) return send([])
      if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
      return send({ items: [] })
    })

    await page.goto(`${origin}/?view=production&project=r5-plain&session=r5-s1`, { waitUntil: 'networkidle', timeout: 60000 })
    // 1. 工作台仅显示普通监视器
    assert.equal(await page.locator('.wb-director-bar').count(), 0, '普通项目不应展示导演步骤条')

    // 2. 打开「更多」菜单：不应出现置灰的「在场景编辑器中编辑」，应按需露出「登记技能成片为版本」
    await page.getByRole('button', { name: '更多工作台操作' }).click()
    await page.getByRole('menuitem', { name: /登记技能成片为版本/ }).waitFor()
    assert.equal(await page.getByRole('menuitem', { name: /在场景编辑器中编辑/ }).count(), 0, '默认源码工程不应露出不可用的旧场景编辑器')
    assert.equal(await page.getByText(/步骤审看|分步审看/).count(), 0)
    await page.keyboard.press('Escape')

    // 工程版本来自当前项目。编排沿用版本面板的定位，不发起回退。
    await page.getByRole('tab', { name: '编排' }).click()
    await page.getByRole('tabpanel', { name: '编排' }).getByText('做一支 6 秒几何动效开场').waitFor()
    await page.getByRole('button', { name: '工程 v1', exact: true }).click()
    await page.getByRole('tab', { name: '版本', exact: true, selected: true }).waitFor()
    // 3. 切到「执行日志」：查看失败记录卡片 + 一键「回原对话」
    await page.getByRole('tab', { name: '执行日志' }).click()
    const failed = page.locator('.wb-rec-item[data-tone="failed"]').filter({ hasText: '把片尾字幕放大一点并加上淡入节奏' })
    await failed.getByText('这一轮做了太久还没完成，已自动停下').waitFor()
    await failed.getByRole('button', { name: '回原对话' }).waitFor()
    assert.equal(await page.locator('.wb-rec-detail').first().getAttribute('title'), '模型响应超时，请稍后重试')
    await page.locator('.wb-rec-title').filter({ hasText: '做一支 6 秒几何动效开场' }).waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: resolve(output, 'records-and-clean-workbench.png') })

    // 点失败记录的「回原对话」→ 自动切回对话页签并定位原用户消息
    await failed.getByRole('button', { name: '回原对话' }).click()
    await page.getByRole('tab', { name: '对话', selected: true }).waitFor()
    await page.getByText('把片尾字幕放大一点并加上淡入节奏').waitFor()

    await ctx.close()
  }

  // 即使旧服务仍能提供步骤数据，工作台也不探测、不激活该功能。
  {
    const { ctx, page } = await openContext()
    const proj = makeProject('r5-director', '第五轮多步技能项目')
    const sess = { id: 'r5-s2', projectId: 'r5-director', createdAt: now, updatedAt: now, messageCount: 1, title: 'MV 多步制作' }
    const requests = []
    await page.route((u) => u.pathname.startsWith('/api/'), async (route) => {
      const req = route.request()
      const urlObj = new URL(req.url())
      const path = urlObj.pathname
      const send = (json) => route.fulfill({ json })

      if (path === '/api/projects') return send({ items: [proj] })
      if (path === '/api/projects/r5-director') return send(proj)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
      if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
      if (path.endsWith('/workflow-binding')) return send(null)
      if (path.endsWith('/chat-sessions')) return send({ items: [sess] })
      if (path.endsWith('/messages')) return send({ items: [] })
      if (path.includes('/skill-workflow') || (req.method() === 'POST' && path.endsWith('/render-jobs'))) requests.push(path)
      if (path.endsWith('/scene')) return send({ projectId: 'r5-director', initialized: false, version: 0 })
      if (path.endsWith('/workflow/film')) return send({ ready: false })
      if (path.endsWith('/workflow/preview-image-capability')) return send({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
      if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
      if (path.endsWith('/creation-jobs') || path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
      return send({ items: [] })
    })

    await page.goto(`${origin}/?view=production&project=r5-director&session=r5-s2`, { waitUntil: 'networkidle', timeout: 60000 })

    await page.getByText('想做一支什么样的视频？').waitFor()
    const removed = /步骤审看|分步审看|待你拍板|提意见重做|满意，进入下一步/
    assert.equal(await page.getByText(removed).count(), 0)
    await page.screenshot({ path: resolve(output, 'workbench.png') })
    await page.getByRole('button', { name: '第五轮多步技能项目', exact: true }).click()
    await page.getByRole('menuitem', { name: '项目要求' }).waitFor()
    assert.equal(await page.getByText(removed).count(), 0)
    await page.screenshot({ path: resolve(output, 'workbench-menu.png') })
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 900, height: 720 })
    await page.waitForTimeout(300)
    assert.equal(await page.locator('.wb-director-bar, .wb-director-stage').count(), 0)
    await page.screenshot({ path: resolve(output, 'workbench-narrow.png') })
    assert.deepEqual(requests, [], '工作台不应探测审看状态或自动出片')

    await ctx.close()
  }

  assert.deepEqual(errors, [], `Round 5 page errors: ${errors.join('; ')}`)
  console.log('工作台第五轮联调（按需隐藏旧编辑器/外部成片登记/记录回原对话/无审看入口和请求）全部通过')
} finally {
  await browser.close()
}
