/** 构建后运行 node tests/bot-review-handoff.browser.mjs，复用项目 SSE 与隔离工作台。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browser, errors, project } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const dir = process.env.UI_SHOTS || join(tmpdir(), 'fm-review-' + Date.now())
const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900, 720]

async function check(theme, width) {
  const { page, emitTasks, release } = await openStudio(theme, process.env.UI_BASE)
  page.setDefaultTimeout(25000)
  const shot = async (label, keepHover = false) => {
    if (!keepHover) await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(dir, `${theme}-${width}-${label}.png`) })
  }
  const base = { projectId: project.id, sessionId: 'crew-' + project.id, baseVersion: 1, sourceHash: 'draft', updatedAt: new Date().toISOString() }
  const track = 'captions/main.srt'
  const report = { ...base, botId: 'review', role: 'review', botName: '白白', taskId: 'report', requestId: 'initial',
    capability: 'render.repair.v1', summary: '2 处字幕超过行宽', state: 'unchanged', frames: [0, 12, 36],
    pins: [1, 2.5].map(time => ({ time, end: time + .6, label: '字幕超过两行或每行 16 字', kind: 'subtitle', track })) }
  const selection = { reviewTaskId: 'report', pinIndex: 0, atSeconds: 1, sourceHash: 'draft' }
  const running = { ...base, botId: 'subtitle', role: 'subtitle', botName: '小字', taskId: 'caption', requestId: 'dispatch',
    capability: 'subtitle.reflow.v1', selection, summary: '正在核对字幕', manual: true, state: 'running' }
  const candidate = { ...running, state: 'delivered', track, summary: '调整 2 条字幕，正文和时间码保持不变。', reflowed: 2,
    changedFiles: ['public/captions/reflow-caption.srt'], candidateHash: 'candidate',
    diff: [{ time: 1, before: '清晨六点，潮水把第一道光推到了岸边', after: '清晨六点，\n潮水把第一道光推到了岸边' },
      { time: 2.5, before: '我们沿着浪花的方向，找到了回家的路', after: '我们沿着浪花的方向，\n找到了回家的路' }] }
  const posts = []
  const panel = page.getByRole('region', { name: '审片协作' })
  const approval = page.locator('.agent-approval')
  const btn = (root, name) => root.getByRole('button', { name, exact: true })
  const pin = i => page.locator('[data-review-pin="' + i + '"]')
  const fit = async () => assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1
    && el.getBoundingClientRect().bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth + 1))
  try {
    await page.setViewportSize({ width, height: 900 })
    if (width === 720) await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.route('**/projects/coast/bot-tasks**', async route => {
      if (route.request().method() !== 'POST') return route.fallback()
      posts.push(route.request().postDataJSON())
      await route.fulfill({ json: route.request().url().endsWith('/apply') ? { ...candidate, state: 'applied' } : running })
    })
    await page.locator('.wb-tl-group[data-cat="text"]').first().waitFor()
    await emitTasks([report])
    await pin(0).click()
    await panel.waitFor()
    await fit()
    await shot('marker')
    const guide = page.locator('.wb-tl-review-guide').first()
    const next = btn(panel, '下一处标记')
    await next.hover()
    await guide.waitFor()
    assert.equal(await pin(1).getAttribute('data-preview'), 'true')
    assert.equal(await pin(0).getAttribute('aria-expanded'), 'true')
    await next.click()
    assert.equal(await pin(1).getAttribute('aria-expanded'), 'true')
    await btn(panel, '上一处标记').click()
    await page.mouse.move(1, 1)
    await guide.waitFor({ state: 'hidden' })
    const head = page.locator('.wb-tl-group[data-cat="text"] .wb-tl-group-label')
    const expand = btn(head, '展开文字')
    if (await expand.isVisible()) await expand.click()
    const trackId = await head.locator('[data-crew-track]').getAttribute('data-crew-track')
    await page.evaluate(({ id, trackId, track }) => {
      const stream = window.botTaskStreams.get(id)
      const binding = { trackId, botId: 'subtitle', track, mode: 'review', maxChars: 12 }
      stream.emit({ ...stream.latest, roster: { ...stream.latest.roster, bindings: [binding] } })
    }, { id: project.id, trackId, track })
    await panel.getByRole('button', { name: /查看轨道/ }).click()
    const connected = page.locator('.bt-crew-panel[data-state="open"]')
    await connected.waitFor()
    await connected.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    assert.equal(await connected.getByLabel('每行最多字数').inputValue(), '12')
    assert.equal(await btn(panel, '交给小字断行').count(), 0)
    await page.keyboard.press('Escape')
    await connected.waitFor({ state: 'hidden' })
    await emitTasks([report])
    await btn(panel, '交给小字断行').click()
    await approval.waitFor()
    assert.match(await approval.innerText(), /整轨.*main\.srt/)
    await shot('approval')
    await btn(approval, '拒绝').click()
    await panel.getByRole('alert').waitFor()
    assert.equal(posts.length, 0)
    await btn(panel, '交给小字断行').click()
    await approval.waitFor()
    await emitTasks([running, report])
    await btn(panel, '停止').waitFor()
    await btn(approval, '本次允许').click()
    await panel.getByText(/同一字幕已有委托/).waitFor()
    assert.equal(posts.length, 0)
    await emitTasks([report])
    await btn(panel, '交给小字断行').click()
    const dispatched = page.waitForResponse(r => r.url().endsWith('/bot-tasks') && r.request().method() === 'POST')
    await btn(approval, '本次允许').click()
    await dispatched
    await approval.waitFor({ state: 'hidden' })
    assert.equal(posts.length, 1)
    assert.deepEqual(posts[0].selection, selection)
    assert.equal(posts[0].trackId, undefined)
    assert.equal(posts[0].key, 'subtitle-report-0')
    await emitTasks([running, report])
    await btn(panel, '停止').waitFor()
    await emitTasks([{ ...running, state: 'awaiting_info', track, field: 'maxChars', question: '可以放宽每行字数吗？' }, report])
    await panel.getByText(/拆句后再审片/).waitFor()
    await btn(panel, '写进导演草稿').waitFor()
    await emitTasks([candidate, report])
    await btn(panel, '采用整轨候选').waitFor()
    const lines = panel.locator('.wb-review-lines')
    const tabs = panel.getByRole('tab')
    await tabs.last().hover()
    await guide.waitFor()
    assert.equal(await pin(1).getAttribute('data-preview'), 'true')
    assert.match(await lines.innerText(), /我们沿着浪花/)
    assert.equal(await pin(0).getAttribute('aria-expanded'), 'true')
    assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
    await shot('preview', true)
    await page.mouse.move(1, 1)
    await guide.waitFor({ state: 'hidden' })
    assert.match(await lines.innerText(), /清晨六点/)
    await pin(1).hover()
    await lines.getByText(/我们沿着浪花/).first().waitFor()
    await page.mouse.move(1, 1)
    assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
    await tabs.first().press('ArrowRight')
    assert.equal(await pin(1).getAttribute('aria-expanded'), 'true')
    assert.equal(await panel.getByRole('tab').last().getAttribute('aria-selected'), 'true')
    assert.match(await panel.innerText(), /我们沿着浪花的方向/)
    await fit()
    await lines.locator('[data-side=after] span').last().hover()
    assert.equal(await lines.locator('[data-linked]').count(), 2)
    await shot('comparison', true)
    assert.ok(await lines.evaluate(el => {
      const box = el.getBoundingClientRect()
      return [...document.querySelectorAll('[data-slot=tooltip-content]')].every(tip => {
        const { top, bottom, left, right } = tip.getBoundingClientRect()
        return bottom <= box.top || top >= box.bottom || right <= box.left || left >= box.right
      })
    }), '标记提示不能挡住正在核对的字幕')
    await page.mouse.move(1, 1)
    await lines.locator('[data-linked]').first().waitFor({ state: 'hidden' })
    const member = page.locator('.agent-live-bot[data-owner=subtitle]')
    await member.hover()
    await guide.waitFor()
    assert.equal(await pin(0).getAttribute('data-preview'), 'true')
    assert.equal(await pin(1).getAttribute('aria-expanded'), 'true')
    await page.mouse.move(1, 1)
    await guide.waitFor({ state: 'hidden' })
    await page.getByRole('tooltip').first().waitFor({ state: 'hidden' })
    await panel.getByRole('tab').last().press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(await pin(1).evaluate(button => button === document.activeElement))
    await pin(1).press('Enter')
    await btn(panel, '采用整轨候选').click()
    await approval.waitFor()
    assert.equal(await btn(approval, '此类开绿灯').count(), 0)
    await btn(approval, '拒绝').click()
    await panel.getByRole('alert').waitFor()
    assert.equal(posts.length, 1)
    await btn(panel, '采用整轨候选').click()
    await approval.waitFor()
    await emitTasks([{ ...candidate, candidateHash: 'replaced', summary: '候选已替换', reflowed: 3 }, report])
    await panel.getByText('3 处断行').waitFor()
    await btn(approval, '本次允许').click()
    await panel.getByText(/候选稿已变化/).waitFor()
    assert.equal(posts.length, 1)
    await btn(panel, '采用整轨候选').click()
    const applied = page.waitForResponse(r => r.url().endsWith('/apply') && r.request().method() === 'POST')
    await btn(approval, '本次允许').click()
    await applied
    await approval.waitFor({ state: 'hidden' })
    assert.deepEqual(posts[1], { sourceHash: 'draft' })
    await emitTasks([{ ...report, sourceHash: 'older' }])
    await panel.waitFor({ state: 'hidden' })
    assert.equal(await pin(0).count(), 0)
    assert.deepEqual(errors, [])
    console.log(theme, width, '已通过')
  } catch (e) {
    await shot('failure')
    console.error(await panel.allTextContents(), errors)
    throw e
  } finally {
    release()
    await page.close()
  }
}

try {
  await mkdir(dir, { recursive: true })
  for (const theme of themes) for (const width of widths) await check(theme, width)
} finally {
  await browser.close()
}
