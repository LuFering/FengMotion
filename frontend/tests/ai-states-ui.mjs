/**
 * 本地替身回归。先构建界面，用 Playwright Chromium 运行 node tests/ai-states-ui.mjs。
 * 所有请求都在浏览器内拦截。这里验证状态呈现和请求边界，不运行模型、不连真实 API。
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const browser = await chromium.launch()
const errors = []
const now = new Date().toISOString()
const project = { id: 'isolated', name: '沿海路线 · 声音校对', stage: 'done', duration: 5, counts: {storyboardSegments: 0, compositions: 1}, updatedAt: now, durationMs: 5000, rootPath: 'projects/isolated' }
const session = { projectId: project.id, id: 'narration', title: '旁白与字幕', createdAt: now, updatedAt: now, messageCount: 2 }
const engine = { id: 'deepseek', name: 'DeepSeek', status: 'available', kind: 'sdk' }
const models = [{ id: 'deepseek-chat', label: '本地测试模型', isDefault: true }]
const messages = ['请按旁白节奏铺开前两个镜头。', '开场保留海浪声，再切入公路远景。'].map((text, i) => ({
  id: i ? 'answer' : 'prompt', role: i ? 'assistant' : 'user', text, content: text,
  createdAt: now, sessionId: session.id, projectId: project.id,
}))
const job = {
  projectId: project.id, sessionId: session.id, requestId: 'first-job', userMessageId: 'prompt',
  state: 'edited', phase: 'completed', createdAt: now,
  result: { state: 'edited', reply: messages[1].text, assistantMessageId: 'answer', resources: [{
    kind: 'upload', id: 'audio', label: '旁白.wav', usage: 'audio',
    speech: { status: 'capability_unavailable', reason: '本地转写模型正在下载', source: 'asr' },
  }] },
}

async function fixture({ view = 'home', width = 1360, height = 830, theme = 'light', override, script, savedText, selection, defaults, harness } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(8000)
  const posts = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(value => localStorage.setItem('fengmotion:settings', JSON.stringify(value)), { theme, reduceMotion: true, ...defaults })
  if (selection) await page.addInitScript(value => {
    if (!localStorage.getItem('fengmotion:engine-selection')) localStorage.setItem('fengmotion:engine-selection', JSON.stringify(value))
  }, selection)
  else if (harness) await page.addInitScript(id => localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: id })), harness)
  if (savedText) await page.addInitScript(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify({ text: value, attachments: [], updatedAt: Date.now() }))
  }, { key: 'fengmotion:session-draft:v1:' + project.id + ':' + session.id, value: savedText })
  await page.route('**/*', async route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/')) {
      const path = url.pathname.slice(4)
      if (req.method() === 'POST') posts.push(path)
      const reply = json => route.fulfill({ json })
      if (override && await override({ path, route, req, reply })) return
      if (path === '/projects') return reply({ items: [project] })
      if (path === '/projects/' + project.id) return reply(project)
      if (path.endsWith('/chat-sessions')) return reply({ items: [session] })
      if (path.endsWith('/messages')) return reply({ items: messages })
      if (path.endsWith('/' + session.id)) return reply(session)
      if (path.endsWith('/creation-jobs')) return reply([job])
      if (path.endsWith('/versions')) return reply({ items: [] })
      if (path === '/harnesses') return reply({ items: [engine] })
      if (path.endsWith('/models')) return reply({ items: models })
      if (path === '/capabilities') return reply({ agent: { status: 'available' } })
      if (path.endsWith('/source/state')) return reply({ projectId: project.id, version: 1, sourceHash: 'test-hash', status: 'edited' })
      if (path.endsWith('/scene')) return reply({ projectId: project.id, initialized: true, version: 1, film: { width: 1920, height: 1080 } })
      if (path.endsWith('/timeline/tracks')) return reply({ source: 'fixture', sourceHash: 'test-hash', tracks: [] })
      if (path === '/local-documents' || path === '/asset-folders') return reply([])
      return reply({ items: [] })
    }
    if (url.origin !== origin) return route.abort()
    if (script && url.pathname.endsWith('/composer-engine.js') && await script(route)) return
    const file = resolve(root, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
    if (!file.startsWith(root + sep)) return route.abort()
    try { await route.fulfill({ path: file }) } catch { await route.abort() }
  })
  await page.clock.install()
  await page.goto(origin + '/?view=' + view + (view === 'production' ? '&project=' + project.id : ''))
  await page.evaluate(() => document.fonts.ready)
  return { page, posts }
}

async function capture(page, name) {
  if (output) await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled' })
}

const emptyFailure = route => route.fulfill({ status: 503, json: { code: 'internal_error', message: '' } })
const desktop = { theme: 'light', width: 1360, height: 830 }
const narrow = { theme: 'dark', width: 390, height: 628 }
const tactile = { theme: 'tactile', width: 1280, height: 800 }
const text = '把这段海浪声放在开场，留两秒再切入旁白。'
const retry = page => page.getByRole('button', { name: '重新检测执行引擎' })
const draft = page => page.getByRole('textbox', { name: '描述你想做的视频' })
const start = async page => {
  await draft(page).fill(text)
  await draft(page).press('Enter')
  await page.locator('.hf-entry-queued').waitFor()
}
async function layout(page, selector) {
  const overflow = await page.locator(selector).evaluateAll(nodes => nodes
    .filter(n => n.offsetWidth && n.scrollWidth > n.clientWidth + 2).map(n => n.className))
  assert.deepEqual(overflow, [])
}

async function homeStates(size) {
  const gate = Promise.withResolvers()
  let attempts = 0
  const { page, posts } = await fixture({ ...size, override: async ({ path, route }) => {
    if (path !== '/harnesses' || ++attempts > 1) return
    await gate.promise
    await emptyFailure(route)
    return true
  } })
  await start(page)
  await capture(page, 'waiting-' + size.theme)
  await layout(page, '.hf-page, .hf-entry-queued, .hf-composer')
  gate.resolve()
  await retry(page).waitFor()
  assert.equal(await page.locator('.hf-entry-error').count(), 0)
  assert.match(await page.locator('.hf-entry-blocked').innerText(), /草稿已保留/)
  await capture(page, 'offline-' + size.theme)
  await layout(page, '.hf-page, .hf-entry-blocked, .hf-composer')
  await retry(page).click()
  await page.locator('.hf-harness-model').filter({ hasText: models[0].label }).waitFor()
  assert.equal(await draft(page).inputValue(), text)
  assert.equal(await page.locator('.hf-entry-blocked').count(), 0)
  assert.equal(attempts, 2)
  assert.deepEqual(posts, [])
  await page.close()
}

async function cancelBeforeSend() {
  const gate = Promise.withResolvers()
  const { page, posts } = await fixture({ override: async ({ path }) => {
    if (path === '/harnesses') await gate.promise
  } })
  await start(page)
  await page.getByRole('button', { name: '取消自动发送' }).click()
  assert.equal(await draft(page).inputValue(), text)
  assert.ok(await draft(page).evaluate(node => document.activeElement === node))
  await start(page)
  await draft(page).press('Escape')
  await page.locator('.hf-entry-queued').waitFor({ state: 'detached' })
  await start(page)
  await draft(page).fill('等检测时改写的草稿')
  await page.locator('.hf-entry-queued').waitFor({ state: 'detached' })
  gate.resolve()
  await page.locator('.hf-harness-model').filter({ hasText: models[0].label }).waitFor()
  assert.equal(await draft(page).inputValue(), '等检测时改写的草稿')
  assert.deepEqual(posts, [], '迟到的成功响应不能复活已取消的发送')
  await page.close()
}

async function waitTimeout() {
  const gate = Promise.withResolvers()
  let calls = 0
  const { page, posts } = await fixture({ override: async ({ path, reply }) => {
    if (path !== '/harnesses' || ++calls > 1) return
    await gate.promise
    await reply({ items: [] })
    return true
  } })
  await start(page)
  // 浏览器时钟推进到真实 HTTP 请求超时。重试后放行先前的迟到结果，不得覆盖当前引擎。
  await page.clock.fastForward(66_000)
  await page.getByText(/引擎检测超时/).waitFor()
  await capture(page, 'probe-timeout')
  await retry(page).click()
  const selected = page.locator('.hf-harness-model').filter({ hasText: models[0].label })
  await selected.waitFor()
  gate.resolve()
  await page.clock.fastForward(1000)
  assert.equal(await selected.count(), 1)
  assert.equal(await draft(page).inputValue(), text)
  assert.deepEqual(posts, [])
  await page.close()
}

async function demoOnly() {
  const { page, posts } = await fixture({ override: async ({ path, reply }) => {
    if (path !== '/capabilities') return
    await reply({ agent: { status: 'demo' } })
    return true
  } })
  await page.getByText(/当前仅供演示/).waitFor()
  await draft(page).fill(text)
  await draft(page).press('Enter')
  assert.ok(await page.locator('.hf-send').isDisabled())
  assert.deepEqual(posts, [])
  await capture(page, 'demo')
  await page.close()
}

async function harnessSelection(size) {
  const refreshes = []
  const modelId = 'test-provider/glm-5.4'
  const capabilities = { streaming: 'token', cancel: 'graceful', tools: true, resume: true, reasoning: true, readOnlyPlan: false }
  const openCode = { id: 'opencode', name: 'OpenCode', kind: 'acp', status: 'available', capabilities, checkedAt: now }
  const codex = { id: 'codex', name: 'Codex', kind: 'headless', status: 'misconfigured', capabilities, reasonCode: 'auth_required' }
  const { page } = await fixture({ ...size, selection: { harness: 'opencode', model: modelId }, override: async ({ path, req, reply }) => {
    if (path === '/harnesses') {
      const params = new URL(req.url()).searchParams
      if (params.has('refresh')) refreshes.push(params.get('harnessId'))
      await reply({ items: [engine, openCode, codex], cachedAt: now })
    } else if (path === '/harnesses/deepseek/models') {
      await reply({ items: [{ ...models[0], reasoningEfforts: ['low', 'max'] }] })
    } else if (path === '/harnesses/opencode/models') {
      await reply({ items: ['test-provider/other', modelId].map(id => ({ id, label: id })) })
    } else if (path === '/harnesses/opencode/options') {
      const { model } = req.postDataJSON()
      await reply({ items: [{ id: model, label: model, reasoningEfforts: ['low', 'high', 'default'] }] })
    } else return
    return true
  } })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.set-nav-item').filter({ hasText: 'AI 与模型' }).click()
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
  const effort = page.locator('[aria-label="默认思考强度"]')
  // 当前引擎与设置默认值不同。只改默认强度时必须同时切回该默认引擎和模型。
  assert.equal((await read()).harness, 'opencode')
  await effort.getByText('最高', { exact: true }).click()
  assert.deepEqual(await read(), { harness: 'dsh-sdk', model: models[0].id, reasoningEffort: 'max' })
  const card = page.locator('.set-hcard').filter({ hasText: 'OpenCode' }).first()
  await card.locator('.set-agent-pick').click()
  await page.locator('.set-pick-item').filter({ hasText: modelId }).click()
  await effort.getByText('高', { exact: true }).click()
  assert.equal(await effort.getByText('中', { exact: true }).count(), 0)
  assert.deepEqual(await read(), { harness: 'opencode', model: modelId, reasoningEffort: 'high' })
  await capture(page, 'harness-' + size.theme)
  const refreshed = page.waitForResponse(r => r.url().includes('/harnesses?refresh=true'))
  await card.getByRole('button', { name: '重新检测 OpenCode' }).click()
  await refreshed
  assert.deepEqual(refreshes, ['opencode'])
  await page.locator('.set-agent-more-head').click()
  await page.getByText('需登录', { exact: true }).waitFor()
  await capture(page, 'auth-' + size.theme)
  await page.reload()
  await page.locator('.hf-harness-model').filter({ hasText: 'glm-5.4' }).waitFor()
  assert.equal((await read()).reasoningEffort, 'high')
  await page.close()
}

async function modelCheck(size) {
  const gate = Promise.withResolvers()
  let attempts = 0
  let failList = false
  const { page } = await fixture({ ...size, override: async ({ path, route }) => {
    if (path.endsWith('/models') && ++attempts === 1) {
      await gate.promise
      await emptyFailure(route)
      return true
    }
    if (path === '/harnesses' && failList) {
      await emptyFailure(route)
      return true
    }
  } })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('.set-nav-item').filter({ hasText: 'AI 与模型' }).click()
  await page.locator('.set-agent-pick').filter({ hasText: '正在读取模型' }).waitFor()
  gate.resolve()
  const retryModel = page.locator('.set-hcard-stale').getByRole('button', { name: '重试' })
  await retryModel.waitFor()
  await capture(page, 'models-' + size.theme)
  await retryModel.click()
  await page.locator('.set-agent-pick:not(:disabled)').waitFor()
  assert.equal(attempts, 2)
  failList = true
  await page.getByRole('button', { name: '重新检测全部', exact: true }).click()
  await page.getByText('正在显示上次检测结果', { exact: true }).waitFor()
  assert.equal(await page.getByText('已重新检测本机引擎').count(), 0)
  await capture(page, 'stale-' + size.theme)
  await page.keyboard.press('Escape')
  await page.locator('.set-nav-item').first().waitFor({ state: 'hidden' })
  await page.close()
}

async function workspace(size, override) {
  const ctx = await fixture({ ...size, view: 'production', override })
  if (size.width < 640) await ctx.page.getByRole('button', { name: '显示控制台' }).click()
  return ctx
}

async function selectionHistory(size) {
  const detail = 'DeepSeek · example/deepseek-v4.1-flash-1214 · max'
  const { page } = await workspace(size, async ({ path, reply }) => {
    if (!path.endsWith('/messages')) return
    await reply({ items: [messages[0], { ...messages[1], diagnostics: [{ kind: 'selection', detail }] }] })
    return true
  })
  const selection = page.locator('.cv3-diagnostic [data-kind="selection"]')
  await selection.waitFor()
  assert.equal(await selection.textContent(), detail)
  await layout(page, '.cv3-divider-text:has(.cv3-diagnostic), .cv3-diagnostic, .cv3-diagnostic [data-kind="selection"]')
  if (size.width < 640) {
    await page.locator('.lbx-addbtn').waitFor()
    assert.ok(await page.locator('.open-workbench-conversation').evaluate(panel => {
      const rect = panel.getBoundingClientRect()
      return panel.contains(document.elementFromPoint(rect.left + 12, rect.top + rect.height / 2))
    }), '窄窗导航栏不可挡住工作台对话')
  }
  await capture(page, 'selection-' + size.theme)
  await page.close()
}

async function speech(size) {
  const { page, posts } = await workspace(size)
  const summary = page.locator('.cv3-speech summary')
  await summary.waitFor()
  assert.match(await summary.innerText(), /转写时模型仍在下载/)
  await summary.press('Enter')
  const detail = page.locator('.cv3-speech[open]')
  assert.match(await detail.innerText(), /旁白.wav/)
  assert.match(await detail.innerText(), /\.srt/)
  await layout(page, '.cv3-speech, .cv3-ai-block')
  await capture(page, 'speech-' + size.theme)
  await summary.press('Space')
  assert.equal(await detail.count(), 0)
  assert.ok(!posts.some(p => /transcrib|asr|creation-jobs/.test(p)))
  await page.close()
}

async function queueCancel(size) {
  const gate = Promise.withResolvers()
  let attempts = 0
  let latest = { ...job, state: 'accepted', queued: true, queueAhead: 2, phase: 'queued', result: null }
  const { page } = await workspace(size, async ({ path, route, reply }) => {
    if (path.endsWith('/messages')) await reply({ items: messages.slice(0, 1) })
    else if (path.endsWith('/creation-jobs')) await reply([latest])
    else if (path.endsWith('/cancel')) {
      if (++attempts === 1) {
        await gate.promise
        await emptyFailure(route)
      } else {
        latest = { ...latest, state: 'cancelled', queued: false, phase: 'cancelled' }
        await reply(latest)
      }
    } else return
    return true
  })
  await page.getByRole('button', { name: '取消排队' }).click()
  const waiting = page.getByRole('button', { name: '正在取消' })
  await waiting.waitFor()
  assert.ok(await waiting.isDisabled())
  gate.resolve()
  const retryCancel = page.getByRole('button', { name: '重试取消' })
  await retryCancel.waitFor()
  assert.equal(await page.locator('.cv3-stop-queue [role=alert]').count(), 1)
  await layout(page, '.cv3-turn-run, .cv3-stop-queue, .cv3-ai-block')
  await capture(page, 'queue-' + size.theme)
  await retryCancel.click()
  await page.locator('[data-failure="stopped"]').first().waitFor()
  assert.equal(attempts, 2)
  await capture(page, 'cancelled-' + size.theme)
  await page.close()
}

async function composerDraft(size) {
  let calls = 0
  const { page } = await workspace({ ...size, savedText: text, script: async route => {
    calls++
    await route.abort()
    return true
  } })
  const input = page.locator('.wc-text')
  await input.waitFor()
  assert.equal(await input.inputValue(), text)
  assert.equal(calls, 0, '工作台输入框不依赖外部挂载脚本')
  await layout(page, '.wc-input, .wc-toolbar')
  await capture(page, 'input-' + size.theme)
  await input.fill('恢复后仍能继续编辑')
  await input.press('Tab')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('fengmotion:session-draft:v1:isolated:narration') || '{}').text === '恢复后仍能继续编辑')
  await page.close()
}

async function contextMenu(size) {
  const gate = Promise.withResolvers()
  const { page } = await workspace(size, async ({ path, reply }) => {
    if (!path.endsWith('/context-usage')) return
    await gate.promise
    await reply({ hasSession: true, harness: engine.id, promptTokens: 39762, cacheReadTokens: 13720, contextWindow: 128000 })
    return true
  })
  await page.locator('textarea.composer-textarea').waitFor()
  // 用量慢于输入框时也要更新上下文按钮，且不能挤压主操作栏。
  gate.resolve()
  const ring = page.getByRole('button', { name: '上下文占用 31%' })
  const panel = page.getByRole('dialog', { name: '上下文组成' })
  await ring.waitFor()
  const controls = await page.locator('.wc-input').evaluate(host => {
    return [host, host.querySelector('.wc-plus'), host.querySelector('.wc-model-trigger'),
      host.querySelector('.wc-send')].map(node => {
      const rect = node.getBoundingClientRect()
      return { start: rect.left, end: rect.right, height: rect.height, width: rect.width }
    })
  })
  for (const [index, box] of controls.entries()) {
    assert.ok(box.width >= 30 && box.height >= 30, JSON.stringify(controls))
    assert.ok(box.end <= controls[0].end + 1, JSON.stringify(controls))
    if (index > 1) assert.ok(box.start >= controls[index - 1].end, JSON.stringify(controls))
  }
  await ring.press('Enter')
  await panel.waitFor()
  assert.equal(await ring.getAttribute('aria-expanded'), 'true')
  const box = await panel.boundingBox()
  assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, JSON.stringify(box))
  await page.keyboard.press('Tab')
  assert.ok(await panel.evaluate(node => node.contains(document.activeElement)))
  await layout(page, '.wc-context, .wc-context .ctx')
  await capture(page, 'context-' + size.theme)
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.ok(await ring.evaluate(node => document.activeElement === node))
  assert.equal(await ring.getAttribute('aria-expanded'), 'false')
  // 仅点击或键盘打开可操作面板，悬停只显示统一的轻提示。
  await ring.hover()
  await page.clock.fastForward(800)
  assert.equal(await panel.count(), 0)
  await ring.click()
  await panel.waitFor()
  await page.mouse.click(15, 22)
  await panel.waitFor({ state: 'detached' })
  await page.close()
}

async function compactContext(size) {
  const gate = Promise.withResolvers()
  let attempts = 0
  let tokens = 39762
  const { page, posts } = await workspace({ ...size, harness: 'codex', savedText: text }, async ({ path, req, reply }) => {
    if (path === '/harnesses') await reply({ items: [{ id: 'codex', name: 'Codex', status: 'available', kind: 'native' }] })
    else if (path.endsWith('/context-usage')) {
      await reply({ hasSession: true, harness: 'codex', promptTokens: tokens, contextWindow: 128000, cacheReadTokens: 5100 })
    } else if (path.endsWith('/compact')) {
      assert.equal(req.postDataJSON().harness, 'codex')
      attempts++
      if (attempts === 1) {
        await gate.promise
        await reply({ compacted: false, harness: 'codex', message: '本次未能生成摘要。' })
      } else {
        tokens = 12600
        await reply({ compacted: true, harness: 'codex', promptTokens: tokens, contextWindow: 128000 })
      }
    } else return
    return true
  })
  const panel = page.getByRole('dialog', { name: '上下文组成' })
  const ring = page.getByRole('button', { name: '上下文占用 31%' })
  await ring.hover()
  await panel.waitFor()
  await ring.click()
  await page.mouse.move(5, 5)
  await page.clock.fastForward(500)
  assert.ok(await panel.isVisible())
  await panel.locator('.ctx-title').click()
  assert.ok(await panel.isVisible())
  await page.keyboard.press('Escape')
  await page.locator('.lbx-addbtn').click()
  await page.getByRole('menuitem', { name: /压缩上下文/ }).click()
  await panel.waitFor()
  assert.equal(attempts, 0)
  await capture(page, 'compact-ready-' + size.theme)
  await page.keyboard.press('Tab')
  const action = panel.getByRole('button', { name: '压缩上下文' })
  assert.ok(await action.evaluate(node => document.activeElement === node))
  await action.press('Enter')
  const pending = panel.getByRole('button', { name: '正在压缩…' })
  await pending.waitFor()
  assert.ok(await pending.isDisabled())
  await pending.press('Enter')
  assert.equal(await panel.evaluate(node => getComputedStyle(node.closest('.lbx-host')).opacity), '1')
  await page.clock.fastForward(3500)
  await page.waitForFunction(() => {
    const [minutes, seconds] = (document.querySelector('.ctx-elapsed')?.textContent || '').split(':').map(Number)
    return minutes * 60 + seconds >= 3
  })
  assert.equal(await page.locator('.fm-tooltip:visible').count(), 0)
  await capture(page, 'compact-busy-' + size.theme)
  await panel.getByRole('button', { name: '收起用量面板' }).click()
  await panel.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '正在压缩上下文' }).click()
  await pending.waitFor()
  gate.resolve()
  const retry = panel.getByRole('button', { name: '重试压缩' })
  await retry.waitFor()
  assert.equal(attempts, 1)
  assert.match(await panel.innerText(), /本次未能生成摘要/)
  await capture(page, 'compact-failed-' + size.theme)
  await retry.click()
  await panel.getByText(/释放 27,162/).waitFor()
  await page.getByRole('button', { name: '上下文占用 10%' }).waitFor()
  await panel.getByRole('button', { name: '再次压缩' }).waitFor()
  assert.equal(await page.locator('textarea.composer-textarea').inputValue(), text)
  assert.equal(posts.filter(path => path.endsWith('/narration/compact')).length, 2)
  await layout(page, '.lbx-ctxpop, .ctx-action, .ctx-detail')
  await capture(page, 'compact-done-' + size.theme)
  await page.close()
}

async function compactWithoutUsage() {
  let loaded = false
  const { page, posts } = await workspace({ ...narrow, harness: 'claude' }, async ({ path, route, reply }) => {
    if (path === '/harnesses') await reply({ items: [{ id: 'claude', name: 'Claude', status: 'available', kind: 'native' }] })
    else if (path.endsWith('/context-usage')) {
      if (!loaded) await emptyFailure(route)
      else await reply({ hasSession: true, harness: 'claude' })
    } else return
    return true
  })
  await page.locator('.lbx-ctxring').click()
  const panel = page.getByRole('dialog', { name: '上下文组成' })
  await panel.getByRole('button', { name: '重新加载' }).waitFor()
  loaded = true
  await panel.getByRole('button', { name: '重新加载' }).click()
  await panel.getByText(/保留聊天记录/).waitFor()
  assert.ok(await panel.getByRole('button', { name: '压缩上下文' }).isEnabled())
  assert.equal(await panel.locator('.ctx-bar, .ctx-percent').count(), 0)
  assert.ok(!posts.some(path => path.endsWith('/compact')))
  await capture(page, 'compact-empty')
  await page.close()
}

async function agentTimeout() {
  const { page } = await workspace(desktop, async ({ path, reply }) => {
    if (path.endsWith('/messages')) await reply({ items: messages.slice(0, 1) })
    else if (path.endsWith('/creation-jobs')) await reply([{ ...job, state: 'failed', result: null, error: '', errorCode: 'agent_timeout' }])
    else return
    return true
  })
  await page.locator('[data-failure="timeout"]').first().waitFor()
  assert.equal(await page.locator('.cv3-turn-run').count(), 0)
  await capture(page, 'agent-timeout')
  await page.close()
}

async function runStates() {
  for (const size of [desktop, narrow, tactile]) {
    for (const check of [homeStates, speech, modelCheck, harnessSelection, selectionHistory, queueCancel, contextMenu, composerDraft, compactContext]) {
      console.log(check.name, size.theme)
      await check(size)
    }
  }
  for (const check of [cancelBeforeSend, waitTimeout, demoOnly, agentTimeout, compactWithoutUsage]) {
    console.log(check.name)
    await check()
  }
  for (const [size, problem] of [[desktop, 'missing'], [narrow, 'empty'], [tactile, 'timeout']]) {
    console.log('composerRetry', size.theme, problem)
    await composerRetry(size, problem)
  }
}

try {
  if (process.argv.includes('--harness-gallery')) {
    const { harnessGallery } = await import('./harness-gallery.mjs')
    await harnessGallery({ fixture, capture, layout })
  } else await runStates()
  assert.deepEqual(errors, [])
  console.log('AI 与字幕界面状态回归通过。仅使用本地替身。')
} finally {
  await browser.close()
  if (errors.length) console.error('页面异常', errors)
}
