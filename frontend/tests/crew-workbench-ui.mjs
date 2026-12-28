/** 用实际构建和隔离的任务流检查工作台协作卡。 */
import assert from 'node:assert/strict'
import { browser, fixture, errors, capture } from './workbench-fixture.mjs'

const members = [
  ['subtitle', '小字', 'subtitle.reflow.v1'], ['review', '白白', 'render.repair.v1'], ['visual', '小帧', 'asset.repair.v1'],
  ['script', '小羽', 'script.outline.v1'], ['polish', '阿墨', 'copy.polish.v1'],
].map(([role, name, capability]) => ({ botId: role, name, role, capability }))
const task = { ...members[0], botName: '小字', taskId: 'crew-test', projectId: 'coast', sessionId: 'wave', userMessageId: 'morning',
  requestId: 'request', updatedAt: new Date().toISOString(), state: 'awaiting_info', field: 'track', choices: ['captions/main.json', 'captions/en.srt'],
  summary: '画面引用了多条字幕轨，要调整哪一条？' }
const initial = { items: [task], roster: { members, bindings: [] } }
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const requests = []
    const adopted = { ...task, taskId: 'answer', previousTaskId: task.taskId, state: 'applied', sourceHash: 'before', afterHash: 'after' }
    const page = await fixture(theme, true, async ({ path, reply, request }) => {
      if (path.endsWith('/workflow/film')) { await reply({ ready: true }); return true }
      if (!path.includes('/bot-tasks')) return false
      if (request.method() === 'POST') requests.push(request.postDataJSON())
      await reply(path.endsWith('/answer/apply') ? adopted : request.method() === 'POST' ? task : initial)
      return true
    })
    await page.addInitScript(snapshot => {
      const http = window.fetch
      window.fetch = (url, opts) => {
        if (!String(url.url || url).endsWith('/bot-tasks/stream')) return http(url, opts)
        const stream = new ReadableStream({ start(controller) {
          window.publishCrew = data => controller.enqueue(new TextEncoder().encode('event: bot_task.snapshot\ndata: ' + JSON.stringify(data) + '\n\n'))
          window.publishCrew(snapshot)
          opts?.signal?.addEventListener('abort', () => controller.close())
        } })
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
      }
    }, initial)
    await page.reload()
    const menu = page.locator('.bt-project-trigger')
    await menu.waitFor()
    const message = page.locator('.open-workbench-messages .bt-crew-card').first()
    await message.waitFor({ timeout: 25000 })
    await message.getByText('在 Bot 页查看').click()
    const record = page.locator('[data-task-id="crew-test"]')
    await record.getByText('captions/main.json').waitFor()
    await record.getByText('回到工作台').click()
    await message.waitFor()
    await menu.click()
    const panel = page.locator('.bt-project-menu')
    await panel.getByText('captions/main.json').click()
    await page.waitForFunction(() => !document.querySelector('.bt-project-menu .bt-crew-actions button:disabled'))
    assert.equal(requests.at(-1)?.answer, 'captions/main.json')
    assert.equal(requests.at(-1)?.previousTaskId, task.taskId)
    await page.evaluate(s => window.publishCrew(s), { ...initial, items: [{ ...task, taskId: 'answer', previousTaskId: task.taskId, state: 'delivered', summary: '已调整两条字幕，保留原文与时间码。',
      diff: [{ time: 1.2, before: '清晨的海风吹过', after: '清晨的海风\n吹过' }], sourceHash: 'before', changedFiles: ['src/Title.tsx'], frames: [0, 90, 180] }] })
    await panel.getByText('对照断行').click()
    await page.waitForTimeout(320)
    await capture(page, theme + '-crew')
    await page.keyboard.press("Escape")
    await panel.waitFor({ state: "hidden" })
    await page.setViewportSize({ width: 820, height: 720 })
    await page.waitForTimeout(750)
    if (!await panel.isVisible()) await menu.click()
    await panel.waitFor()
    await page.waitForTimeout(420)
    assert(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await capture(page, theme + '-narrow')
    const applied = page.waitForResponse(response => response.url().endsWith('/bot-tasks/answer/apply'))
    await panel.getByRole('button', { name: '采用到工作稿' }).click()
    await applied
    assert.deepEqual(requests.at(-1), { sourceHash: 'before' })
    const refreshed = page.waitForRequest(req => req.url().includes('/projects/coast/source/state'), { timeout: 12000 })
    await page.evaluate(s => window.publishCrew(s), { ...initial, items: [adopted] })
    await refreshed
    await panel.getByText('已应用到工作稿').waitFor()
    await page.evaluate(s => window.publishCrew(s), { ...initial, items: [] })
    await panel.getByText('还没有手动分配的任务').waitFor()
    await capture(page, theme + '-empty')
    await panel.getByText('审片与委托').click()
    await page.getByRole('button', { name: '委托白白', exact: true }).click()
    await page.getByText(/已委托白白/).waitFor()
    assert.equal(requests.at(-1)?.botId, 'review')
    await capture(page, theme + '-assign')
    await page.keyboard.press("Escape")
    if (!await panel.isVisible()) await menu.click()
    await page.evaluate(s => window.publishCrew(s), { ...initial, items: [{ ...task, state: "failed", summary: "试渲未能完整出帧，请检查工程文件。" }] })
    await panel.getByText(/试渲未能完整出帧/).waitFor()
    await capture(page, theme + "-error")
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('三主题、窄窗、追问、采用刷新、状态推送、委托和空态已通过')
} finally { await browser.close() }
