/** 起稿、项目画面规格持久化与只读讨论浏览器回归。拦截全部写请求，不触发真实制作。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()
const origin = process.env.UI_URL || 'http://127.0.0.1:5173'
const output = process.env.UI_SHOTS
const now = new Date().toISOString()
let etagSeq = 1
const project = {
  id: 'brief', name: '工作台起稿回归', tagline: '', stage: 'idea', genomeId: null,
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
  coverUrl: null, rootPath: 'projects/brief', createdAt: now, updatedAt: now, durationMs: 0,
  targetDurationMs: 12000, etag: 'etag-1',
  settings: { width: 1920, height: 1080, fps: 29.97, targetDurationMs: 12000, genomeId: null },
}
const session = { id: 'brief-session', projectId: project.id, createdAt: now, updatedAt: now, messageCount: 0, title: '创作' }
const messages = []
const jobs = []
const specPatches = []
const writes = []
const errors = []
let bound = false
let fail = false
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(15000)
const shot = async name => {
  if (!output) return
  await mkdir(output, { recursive: true })
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, name + '.png') })
}
try {
  if (process.env.UI_DIST) {
    const root = resolve(process.env.UI_DIST)
    await page.addInitScript(baseUrl => {
      localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl }))
    }, origin + '/api')
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      const file = resolve(root, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
      if (url.origin !== origin || !file.startsWith(root + sep)) return route.abort()
      try { await route.fulfill({ path: file }) } catch { await route.abort() }
    })
  }
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    const send = json => route.fulfill({ json })
    const post = req.method() === 'POST'
    const patch = req.method() === 'PATCH'
    if (req.method() !== 'GET' && !path.startsWith('/api/local-documents/')) writes.push(`${req.method()} ${path}`)
    if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
    if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
    if (path.endsWith('/models')) return send({ items: [{ id: 'local', label: '本地模型', isDefault: true }] })
    if (path.endsWith('/workflow-binding')) return send(null)
    if (path === '/api/projects') return send({ items: [project] })
    if (path === '/api/projects/brief') {
      if (patch) {
        const ifMatch = req.headers()['if-match']
        assert.equal(ifMatch, project.etag)
        const body = req.postDataJSON()
        specPatches.push(body)
        etagSeq += 1
        project.etag = `etag-${etagSeq}`
        project.settings = {
          ...project.settings,
          width: body.width ?? 1920,
          height: body.height ?? 1080,
          fps: body.fps ?? 30,
          targetDurationMs: body.targetDurationMs ?? 0,
        }
        project.targetDurationMs = body.targetDurationMs ?? undefined
        return send(project)
      }
      return send(project)
    }
    if (path.endsWith('/chat-sessions')) {
      if (post) { bound = true; return send(session) }
      return send({ items: bound ? [session] : [] })
    }
    if (path.endsWith('/messages')) {
      if (!post) return send({ items: messages })
      if (fail) return route.fulfill({ status: 400, json: { error: { code: 'validation_error', message: '测试会话写入失败' } } })
      const message = { ...req.postDataJSON(), role: 'user', id: 'user-' + messages.length, sessionId: session.id, createdAt: new Date().toISOString() }
      messages.push(message)
      return send(message)
    }
    if (path.endsWith('/creation-jobs')) {
      if (!post) return send(jobs)
      const body = req.postDataJSON()
      const reply = body.outputMode === 'ask'
        ? '建议开场用清晨暖光空镜引入，随后切入拉花特写。'
        : '已按项目画面规格开始构建工作稿。'
      const job = {
        ...body, projectId: project.id, state: 'awaiting_info', phase: 'done', createdAt: new Date().toISOString(),
        result: { state: 'awaiting_info', reply }, error: null,
      }
      jobs.push(job)
      messages.push({ id: 'ai-' + jobs.length, role: 'assistant', text: reply, render: { state: 'asked' }, sessionId: session.id, createdAt: new Date().toISOString() })
      return send(job)
    }
    if (path.endsWith('/scene')) return send({ projectId: project.id, initialized: false, version: 0 })
    if (path.endsWith('/source/state')) return send({ projectId: project.id, version: 0, dirty: false, sourceHash: 'files=0;sha256=empty', status: 'unrendered' })
    if (path.endsWith('/tracks')) return send({ tracks: [] })
    if (path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
    if (path.endsWith('/workflow')) return send({ initialized: false, toolAvailable: true })
    if (path.endsWith('/workflow/film')) return send({ ready: false })
    if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
    return send({ items: [] })
  })
  await page.addInitScript(() => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: 'light' }))
  })
  const btn = name => page.getByRole('button', { name, exact: true })
  const field = page.locator('textarea:visible').first()
  await page.goto(origin + '/?view=production&project=brief', { waitUntil: 'networkidle', timeout: 60000 })

  if (output) {
    await btn('用示例').waitFor({ timeout: 45000 })
    for (const theme of ['dark', 'tactile', 'light']) {
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      await shot('brief-' + theme)
      await page.setViewportSize({ width: 900, height: 740 })
      await shot('brief-narrow-' + theme)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.setViewportSize({ width: 1440, height: 900 })
    }
  }

  // 分镜方案入口已移除
  assert.equal(await btn('先看分镜方案').count(), 0)
  await btn('用示例').click()
  assert.match(await field.inputValue(), /咖啡店/)

  // 手写文案后调整画面规格：直接保存到项目，不污染输入框
  await field.fill('清晨，街角的咖啡店开门了。')
  await page.getByRole('button', { name: /竖屏/ }).click()
  await page.getByText('已保存').waitFor()
  await shot('spec-saved-light')
  assert.equal(specPatches.length, 1)
  assert.equal(specPatches[0].width, 1080)
  assert.equal(specPatches[0].height, 1920)
  assert.equal(specPatches[0].fps, 29.97)
  assert.equal(specPatches[0].targetDurationMs, 12000)
  assert.equal(await field.inputValue(), '清晨，街角的咖啡店开门了。')
  await btn('画面规格').click()
  assert.equal(await btn('加入制作要求').count(), 0)
  await btn('完成').click()

  // 刷新后项目规格与草稿均保持干净恢复
  await page.reload({ waitUntil: 'networkidle', timeout: 60000 })
  await page.getByText('9:16 · 1080 × 1920 · 29.97 fps · 12 秒').waitFor()
  assert.equal(await field.inputValue(), '清晨，街角的咖啡店开门了。')
  await shot('clean-after-reload-light')

  // 「规划（只读）」发消息不注入任何模板前缀，也没有「按此方案制作」按钮
  await btn('引用与清空').click()
  await page.getByRole('menuitem', { name: /规划（只读）/ }).click()
  await btn('执行权限：规划（只读）').waitFor()
  assert.equal(await field.inputValue(), '清晨，街角的咖啡店开门了。')
  await field.press('Enter')
  await page.getByText('建议开场用清晨暖光空镜引入').waitFor()
  assert.equal(await btn('按此方案制作').count(), 0)
  assert.equal(messages[0].mode, 'ask')
  assert.equal(messages[0].text, '清晨，街角的咖啡店开门了。')
  assert.equal(jobs.length, 1)
  assert.equal(jobs[0].outputMode, 'ask')
  assert.equal(jobs[0].permissionMode, 'plan')
  assert.equal(jobs[0].intent, '清晨，街角的咖啡店开门了。')
  await shot('ask-clean-light')

  // 切回制作发送自然语言：走 draft，不自动出片
  await btn('执行权限：规划（只读）').click()
  await page.getByRole('menuitem', { name: /完全访问/ }).click()
  await field.fill('按清晨咖啡店主题做一个 12 秒竖屏开场。')
  await field.press('Enter')
  await page.waitForFunction(() => document.querySelectorAll('.wb-user-turn').length >= 2)
  await page.waitForTimeout(800)
  assert.equal(jobs.length, 2)
  assert.equal(jobs[1].outputMode, 'draft')
  assert.equal(jobs[1].permissionMode, 'full_access')
  assert.equal(jobs[1].intent, '按清晨咖啡店主题做一个 12 秒竖屏开场。')
  assert.ok(!writes.some(entry => entry.endsWith('/render-jobs')))

  // 写入失败时保留草稿
  fail = true
  await btn('引用与清空').click()
  await page.getByRole('menuitem', { name: /规划（只读）/ }).click()
  await field.fill('这段节奏如何？')
  await field.press('Enter')
  await page.getByText(/提问发送失败/).first().waitFor()
  assert.equal(await field.inputValue(), '这段节奏如何？')
  assert.equal(jobs.length, 2)

  assert.deepEqual(errors, [])
  console.log('工作台项目规格持久化、纯净对话、只读讨论与失败恢复已通过')
} catch (error) {
  await shot('test-error').catch(() => {})
  throw error
} finally {
  await browser.close()
}
