/** 首页工具栏和首次发送到工作台。仅拦截本地构建中的请求，不调用真实引擎。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const origin = 'http://127.0.0.1:5173'
const now = new Date().toISOString()
const text = '做一条 15 秒的海岸短片，开场保留海浪声。'
const project = { id: 'coast', name: '海岸短片', stage: 'draft', durationMs: 0, updatedAt: now,
  counts: { storyboardSegments: 0, compositions: 0 }, rootPath: 'projects/coast' }
const other = { ...project, id: 'trip', name: '旅行素材与剪辑项目', rootPath: 'projects/trip' }
const session = { id: 'first', projectId: project.id, title: project.name, createdAt: now, updatedAt: now, messageCount: 0 }
const errors = []

// 只检查水平溢出无法发现模型与发送按钮被整体推到下一行。
async function checkToolbar(page, width) {
  const layout = await page.locator('.hf-toolbar').evaluate(bar => {
    const rect = selector => bar.querySelector(selector).getBoundingClientRect()
    const buttons = ['.hf-ibtn', '.hf-workdir-chip', '.fm-skill-picker', '.wc-model-trigger', '.hf-send'].map(rect)
    const model = bar.querySelector('.hf-send-group .wc-model-name')
    return {
      centers: buttons.map(b => b.y + b.height / 2),
      overflow: bar.scrollWidth > bar.clientWidth + 1,
      modelFits: model.clientWidth > 0 && model.scrollWidth <= model.clientWidth + 1,
      leftInset: buttons[3].left - buttons[0].left,
      rightInset: buttons[4].right - buttons[2].right,
    }
  })
  const { centers, overflow, modelFits, leftInset, rightInset } = layout
  const aligned = row => Math.max(...row) - Math.min(...row) <= 1
  assert.ok(!overflow && modelFits, `${width}px 下型号应可见，工具栏不应溢出`)
  if (width >= 500) {
    assert.ok(aligned(centers), `${width}px 桌面五个按钮应保持同一行`)
  } else {
    assert.ok(aligned(centers.slice(0, 3)) && aligned(centers.slice(3)) && centers[3] > centers[0])
    assert.ok(Math.abs(leftInset) <= 1 && Math.abs(rightInset) <= 1, '窄窗两行的左右边缘应对齐')
  }
}

async function scenario(theme, width, { reduce = false, fail = false, attachmentsOnly = false, leave = false, interrupt = false, replyTime } = {}) {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 620 : 860 },
    reducedMotion: reduce ? 'reduce' : 'no-preference', serviceWorkers: 'block' })
  if (replyTime) await page.clock.install()
  page.setDefaultTimeout(15_000)
  page.on('pageerror', e => errors.push(e.message))
  const posts = []
  const prompts = []
  let created = false
  let started = false
  const hold = Promise.withResolvers()
  const job = Promise.withResolvers()
  const message = Promise.withResolvers()
  const shot = async name => {
    if (!output) return
    await page.evaluate(() => Promise.allSettled(document.getAnimations().filter(a =>
      a.effect?.getTiming().iterations === 1 && a.effect?.getTiming().duration < 300
    ).map(a => a.finished)))
    await page.screenshot({ path: resolve(output, theme + '-' + width + '-' + name + '.png') })
  }
  await page.addInitScript(theme => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: false }))
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'test' }))
  }, theme)
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    const reply = json => route.fulfill({ json })
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4)
      const post = req.method() === 'POST'
      if (post) posts.push(path)
      if (post && path.endsWith('/messages')) {
        prompts.push(req.postDataJSON().text)
        if (replyTime === 'delayed') await message.promise
      }
      if (path === '/projects' && post) {
        await hold.promise
        if (fail) return route.fulfill({ status: 503, json: { message: '创建失败' } })
        created = true
        return reply(project)
      }
      if (path === '/projects') return reply({ items: created ? [project, other] : [other] })
      if (path === '/projects/coast') return reply(project)
      if (path === '/projects/trip') return reply(other)
      if (path.endsWith('/chat-sessions')) {
        if (post) { started = true; return reply(session) }
        return reply({ items: started && path.includes('/coast/') ? [session] : [] })
      }
      if (path.endsWith('/first')) return reply(session)
      if (path.endsWith('/messages')) return reply(post
        ? { ...req.postDataJSON(), id: 'm1', sessionId: session.id, role: 'user', createdAt: now } : { items: [] })
      if (path.endsWith('/creation-jobs')) {
        if (post) await job.promise
        return reply([])
      }
      if (path === '/uploads') return reply({ fileId: 'f1', name: 'notes.txt', size: 4, kind: 'file', mimeType: 'text/plain' })
      if (path === '/skills') return reply([{ id: 'travel', name: '旅行剪辑', enabled: true }])
      if (path === '/harnesses') return reply({ items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available' }] })
      if (path.endsWith('/models')) return reply({ items: [{ id: 'test', label: '本地测试模型', isDefault: true }] })
      if (path === '/capabilities') return reply({ agent: { status: 'available' }, uploads: true })
      if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: false, version: 0 })
      if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 0, status: 'empty' })
      if (path.endsWith('/timeline/tracks')) return reply({ tracks: [] })
      if (path === '/local-documents' || path === '/asset-folders') return reply([])
      return reply({ items: [] })
    }
    const file = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (url.origin !== origin || !file.startsWith(dist + sep)) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  try {
    await page.goto(origin + '/?view=home')
    await page.locator('.hf-send-group .wc-model-name').filter({ hasText: '本地测试模型' }).waitFor()
    const add = page.getByRole('button', { name: '添加附件' })
    const send = page.locator('.hf-send')
    const draft = page.locator('.hf-ta textarea')
    const picker = page.locator('.hf-workdir-chip')
    const skill = page.locator('.hf-toolbar .fm-skill-picker')
    assert.ok(await send.isDisabled())
    await skill.waitFor()
    await page.evaluate(() => document.fonts.ready)
    await checkToolbar(page, width)
    for (const label of [picker.locator('span'), skill.locator('.fm-menubtn-value')]) {
      assert.ok(await label.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        `${width}px 下的「${await label.textContent()}」应完整显示`)
    }
    if (leave) {
      await draft.fill(text)
      await send.click()
      await page.locator('.hf-send[data-busy]').waitFor()
      await page.locator('a[href="#conversation"]').click()
      await page.locator('#pane-conversation').waitFor()
      await page.locator('a[href="#home"]').click()
      await draft.fill('另一个草稿')
      const prepared = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/chat-sessions'))
      hold.resolve()
      await (await prepared).finished()
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      assert.equal(await draft.inputValue(), '另一个草稿')
      assert.equal(await page.locator('.hf-transfer').count(), 0)
      assert.deepEqual(prompts, [])
      console.log(theme, width, '等待会话时离开首页，保留新草稿')
      return
    }
    await shot('empty')
    await add.press('ArrowDown')
    await page.locator('[role=menuitem]:focus').filter({ hasText: '图片' }).waitFor()
    const choose = attachmentsOnly ? page.waitForEvent('filechooser') : null
    await page.keyboard.press('End')
    await page.locator('[role=menuitem]:focus').filter({ hasText: '文件' }).waitFor()
    await shot('files')
    if (choose) {
      await page.getByRole('menuitem', { name: '文件' }).press('Enter')
      await (await choose).setFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('test') })
      await page.locator('.hf-chip').waitFor()
    } else {
      await page.keyboard.press('Escape')
      await page.locator('.hf-ibtn:focus').waitFor()
      await draft.fill(text)
    }
    await picker.click()
    await page.getByRole('menuitemradio', { name: /旅行素材/ }).click()
    await skill.click()
    await page.getByRole('menuitemradio', { name: '旅行剪辑' }).click()
    await page.locator('.hf-toolbar .fm-skill-picker[data-on]').waitFor()
    await page.getByRole('menuitemradio', { name: '旅行剪辑' }).waitFor({ state: 'detached' })
    await shot('selected')
    await checkToolbar(page, width)
    await picker.click()
    await page.getByRole('menuitemradio', { name: '发送时新建项目' }).click()
    await page.locator('.hf-workdir-chip:not([data-on])').waitFor()
    await page.evaluate(interrupt => {
      window.landings = []
      new MutationObserver(changes => {
        for (const c of changes) {
          if (c.type === 'attributes' && c.target.classList.contains('hf-transfer')) {
            window.landings.push(c.target.dataset.to)
          } else if ([...c.addedNodes].some(n => n.classList?.contains('hf-transfer'))) {
            window.landings.push('start')
            if (interrupt) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          }
        }
      }).observe(document.body, { childList: true, subtree: true, attributeFilter: ['data-to'] })
    }, interrupt)
    if (reduce) await draft.press('Enter')
    else await send.evaluate(button => { button.click(); button.click() })
    await page.locator('.hf-send[data-busy]').waitFor()
    assert.ok(await send.isDisabled())
    assert.equal(await page.locator('.hf-transfer').count(), 0, '项目创建前不出现交接动画')
    await shot('busy')
    // 只控制分支测试的浏览器时钟，真实请求与渲染继续进行。避免机器负载决定消息与超时的顺序。
    if (replyTime) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1500))
    hold.resolve()
    if (replyTime) {
      const target = page.locator(replyTime === 'delayed' ? '.wb-compose-box' : '.wb-user-turn .cm-user')
      for (let frame = 0; frame < 100 && !await target.count(); frame++) {
        await page.clock.runFor(16)
        await page.waitForTimeout(60)
      }
      assert.ok(await target.count(), '目标对话区应在推进时钟时挂载')
      await page.clock.runFor(replyTime === 'delayed' ? 1200 : 300)
      await page.clock.resume()
      message.resolve()
    }
    if (fail) {
      await page.locator('.hf-entry-error').waitFor()
      assert.equal(await draft.inputValue(), text)
      assert.ok(await send.isEnabled())
      assert.deepEqual(posts, ['/projects'])
      await shot('error')
    } else {
      await page.locator('.fw-panel[data-session-id=first]').waitFor()
      if (!attachmentsOnly) {
        await page.locator('.wb-user-turn .cm-user').filter({ hasText: text }).waitFor()
      }
      await page.locator('.hf-transfer').waitFor({ state: 'detached' })
      assert.equal(posts.filter(p => p === '/projects').length, 1)
      assert.equal(posts.filter(p => p.endsWith('/chat-sessions')).length, 1)
      assert.equal(posts.filter(p => p.endsWith('/messages')).length, attachmentsOnly ? 0 : 1)
      assert.deepEqual(prompts, attachmentsOnly ? [] : [text])
      if (attachmentsOnly) assert.ok(posts.includes('/uploads'))
      await shot('workbench')
    }
    const steps = await page.evaluate(() => window.landings)
    assert.deepEqual(steps, fail || reduce ? [] : interrupt ? ['start'] : ['start', attachmentsOnly || replyTime === 'delayed' ? 'composer' : 'message'])
    console.log(theme, width, steps, posts)
  } catch (e) {
    console.error('页面状态', posts, await page.evaluate(() => [window.landings, document.body.innerText.slice(0, 750)]))
    await shot('failure')
    throw e
  } finally {
    hold.resolve()
    message.resolve()
    await page.close()
    job.resolve()
  }
}

try {
  await scenario('light', 1440, { replyTime: 'fast' })
  await scenario('dark', 1200, { replyTime: 'delayed' })
  await scenario('dark', 390, { reduce: true })
  await scenario('tactile', 1280, { attachmentsOnly: true })
  await scenario('light', 320, { fail: true })
  await scenario('dark', 1360, { leave: true })
  await scenario('light', 1280, { interrupt: true })
  assert.deepEqual(errors, [])
  console.log('首页工具栏与工作台发送交接回归通过。仅使用本地替身。')
} finally {
  await browser.close()
}
