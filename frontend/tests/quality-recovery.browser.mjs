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
      if (path.endsWith('/messages')) {
        if (request.method() === 'POST') {
          actions.push('message')
          await reply({ ...messages[0], ...request.postDataJSON(), id: 'again' })
        } else await reply({ items: messages })
      } else if (path.endsWith('/creation-jobs')) {
        if (request.method() === 'POST') {
          actions.push('resume')
          await reply({ ...job, ...request.postDataJSON() })
        } else await reply([reconnecting ? { ...job, state: 'running', error: null, errorCode: null } : job])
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
      await capture(page, theme + '-retry')
      reconnecting = false
      await page.getByRole('link', { name: /^我的创作/ }).first().click()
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
      await page.evaluate(id => window.openFromNotification(id), projectId)
      await recovery.waitFor()
      await page.close()
    } catch (error) {
      console.log(await page.locator('body').innerText(), actions, errors)
      await capture(page, theme + '-failed')
      throw error
    }
  }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
