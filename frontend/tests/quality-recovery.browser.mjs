/** 仅使用拦截的 HTTP 和桌面桥，覆盖三个主题。构建后用 UI_SHOTS 指定截图目录。 */
import assert from 'node:assert/strict'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

const projectId = project.id
const sessionId = 'wave'
const createdAt = new Date().toISOString()
const job = { projectId, sessionId, createdAt, userMessageId: 'user', requestId: 'turn',
  selection: { harness: 'codex', model: 'gpt-5.5' }, state: 'failed', phase: 'coding',
  errorCode: 'payload_too_large', draftKept: true, result: null, error: '413 Payload Too Large' }
const messages = [
  { id: 'user', role: 'user', text: '把片头字幕放慢一些，保留海浪声。' },
  { id: 'reply', role: 'assistant', taskId: 'user', text: '本轮制作中断。', status: 'failed' },
].map(item => ({ ...item, projectId, sessionId, createdAt }))
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    let cleared = false
    let reconnecting = false
    const actions = []
    let streamAttempts = 0
    const page = await fixture(theme, true, async ({ path, request, route, reply }) => {
      if (process.env.UI_STILL && path.endsWith('/progress-frame')) {
        await route.fulfill({ path: process.env.UI_STILL })
      } else if (process.env.UI_STILL && path === '/projects') {
        await reply({ items: [{ ...project, coverUrl: '/api/demo-cover' }] })
      } else if (process.env.UI_STILL && path === '/demo-cover') {
        await route.fulfill({ path: process.env.UI_STILL })
      } else if (path.endsWith('/artifacts/content')) {
        await route.fulfill({ status: 404 })
      } else if (path.endsWith('/chat-sessions') && request.method() === 'POST') {
        await reply({ id: 'resumed', projectId, title: '续做', createdAt, updatedAt: createdAt, messageCount: 0 })
      } else if (path.includes('/resumed/messages')) await reply({ items: [] })
      else if (path.endsWith('/messages')) {
        if (request.method() === 'POST') {
          actions.push('message')
          await reply({ ...messages[0], ...request.postDataJSON(), id: 'again' })
        } else await reply({ items: messages })
      } else if (path.endsWith('/creation-jobs')) {
        if (request.method() === 'POST') {
          actions.push('resume')
          await reply({ ...job, ...request.postDataJSON() })
        } else await reply([reconnecting ? { ...job, state: 'running', error: null, errorCode: null,
          progressFrame: process.env.UI_STILL ? { pass: 1, frame: 'frame-00110.jpg', updatedAt: createdAt, etag: 'f1' } : null } : job])
      } else if (path.endsWith('/bot-tasks/stream')) {
        streamAttempts++
        await route.fulfill({ status: 404, json: { error: { code: 'not_found', message: '项目不存在' } } })
      } else if (path.endsWith('/context-usage')) await reply({ hasSession: true, harness: 'codex', promptTokens: 100000, contextWindow: 200000 })
      else if (path.endsWith('/compact')) {
        actions.push('compact')
        await reply({ compacted: actions.length > 1, harness: 'codex', promptTokens: 20000, message: '压缩失败，请重试' })
      } else if (path.endsWith('/cache')) {
        if (request.method() === 'DELETE') cleared = true
        await reply({ reclaimableBytes: cleared ? 0 : 12582912, removedBytes: cleared ? 12582912 : 0 })
      } else if (path.endsWith('/creation-progress')) {
        await reply({ requestId: job.requestId, activeActivity: 'diagnostic', activeDiagnosticKind: 'retry', activeDiagnosticDetail: 'HTTP 502' })
      } else if (path.endsWith('/creation-progress/stream')) {
        await route.fulfill({ contentType: 'text/event-stream', body: '' })
      } else return false
      return true
    }, 'production', page => page.addInitScript(() => {
      let taskNotifications = true
      window.fengmotion = {
        notify: async () => false,
        onOpenProject: callback => {
          window.openFromNotification = callback
          return () => { delete window.openFromNotification }
        },
        desktopSettings: async (action, key, value) => {
          if (action === 'set' && key === 'taskNotifications') taskNotifications = value
          return { tray: false, taskNotifications, managed: false, binaries: {} }
        },
      }
    }))
    if (process.env.UI_NARROW) await page.setViewportSize({ width: 980, height: 740 })
    try {
      const recovery = page.locator('.rc-inline-btn').filter({ hasText: '压缩上下文并继续' })
      await recovery.waitFor()
      await page.waitForTimeout(1250)
      assert.equal(streamAttempts, 1)
      await capture(page, theme + '-recovery')
      await recovery.click()
      await page.getByText('压缩失败，请重试', { exact: true }).first().waitFor()
      assert.deepEqual(actions, ['compact'])
      await Promise.all([
        page.waitForResponse(response => response.url().includes('/creation-jobs') && response.request().method() === 'POST'),
        recovery.click(),
      ])
      assert.deepEqual(actions.slice(0, 2), ['compact', 'compact'])
      assert.equal(actions.filter(item => item === 'resume').length, 1)
      reconnecting = true
      await page.reload()
      await page.locator('.fw-mon-live-progress').getByText(/上游网络波动/).waitFor()
      await page.waitForTimeout(350)
      assert.doesNotMatch(await page.locator('body').innerText(), /上游 502 · 正在重试|进度流重连中/)
      if (process.env.UI_STILL) await page.locator('.wb-process-still img').evaluate(img => img.decode())
      await capture(page, theme + '-retry')
      reconnecting = false
      await page.getByRole('link', { name: /^我的创作/ }).first().click()
      if (process.env.UI_STILL) await page.locator('.pj-focus-thumb img').evaluate(img => img.decode())
      await page.waitForTimeout(300)
      await capture(page, theme + '-projects')
      await page.getByRole('button', { name: /更多操作：海岸/ }).first().click()
      await page.getByText(/可释放 12.0 MB/).waitFor()
      await page.waitForTimeout(350)
      await capture(page, theme + '-cache')
      await page.getByText('清理项目缓存').click()
      await page.getByText(/可释放 0 B/).waitFor()
      assert.ok(cleared)
      await capture(page, theme + '-empty')
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '设置', exact: true }).first().click()
      await page.getByText('通用', { exact: true }).first().click()
      const checkbox = page.getByRole('checkbox', { name: '创作任务提醒' })
      await checkbox.waitFor()
      assert.equal(await checkbox.isChecked(), true)
      await page.waitForTimeout(350)
      await capture(page, theme + '-notifications')
      await checkbox.click()
      await page.locator('[aria-label="创作任务提醒"][data-state="unchecked"]').waitFor()
      await page.evaluate(id => window.openFromNotification(id, { sessionId: 'wave', messageId: 'user' }), projectId)
      await recovery.waitFor()
      const beforeResume = actions.length
      await page.getByRole('button', { name: '在新会话续做' }).click()
      await page.locator('.fw-panel[data-session-id="resumed"]').waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('textarea,[contenteditable]')].some(el =>
        (el.value ?? el.textContent).includes('保留海浪声')))
      assert.equal(actions.length, beforeResume)
      await page.waitForTimeout(450)
      await capture(page, theme + '-resumed')
      await page.close()
    } catch (error) {
      console.log(await page.locator('body').innerText(), actions, errors)
      await capture(page, theme + '-failed')
      throw error
    }
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
