/** 在 frontend 构建后运行 node tests/bot-presence.browser.mjs。只读 dist，任务快照由隔离 SSE 提供。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browser, errors, project } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const output = process.env.UI_SHOTS || join(tmpdir(), 'fm-presence-' + Date.now())
const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900, 720]

async function geometry(page) {
  const issues = await page.evaluate(() => {
    const problems = []
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const bar = rect('.fm-titlebar')
    const group = rect('.fm-tb-partners')
    const island = rect('.fm-island')
    if (group.left < rect('.fm-tb-leading').right + 4 || group.right + 4 > island.left ||
      island.right + 4 > rect('.fm-tb-trailing').left) problems.push('顶栏控件相撞')
    if (Math.abs(island.left + island.width / 2 - innerWidth / 2) > 1 ||
      Math.abs(group.top + group.height / 2 - bar.top - bar.height / 2) > 1) problems.push('顶栏未对齐')
    if (document.documentElement.scrollWidth > innerWidth + 1 || bar.bottom !== rect('.fm-shell-body').top) {
      problems.push('横向溢出或多占一行')
    }
    let previous = 0
    for (const el of document.querySelectorAll('.agent-live-bot')) {
      const face = el.getBoundingClientRect()
      if (!face.width) continue
      const center = document.elementFromPoint(face.left + face.width / 2, face.top + face.height / 2)
      if (!el.contains(center)) problems.push('头像被其他控件遮挡')
      const mark = el.querySelector('.agent-live-badge')?.getBoundingClientRect()
      if (face.left < previous - 1 || face.left < group.left || face.right > group.right + 1) problems.push('头像重叠或溢出')
      if (!mark || mark.width < 7 || mark.top < bar.top || mark.bottom > bar.bottom ||
        mark.left + mark.width / 2 <= face.left + face.width / 2 ||
        mark.top + mark.height / 2 <= face.top + face.height / 2) problems.push('角标未落在头像右下角')
      previous = face.right
    }
    return problems
  })
  assert.deepEqual(issues, [])
}

async function check(theme, width) {
  const { page, release, writes, emitTasks } = await openStudio(theme)
  page.setDefaultTimeout(15000)
  const key = theme + '-' + width + '-'
  const bar = page.locator('.fm-titlebar')
  const visible = bar.locator('.agent-live-bot:visible')
  const badge = (owner, mark) => bar.locator(`.agent-live-bot[data-owner="${owner}"][data-mark="${mark}"]:visible`)
  const rail = bar.locator('.fm-island-rail')
  const shot = async (name, keepHover = false) => {
    if (!keepHover) await page.mouse.move(2, 2)
    await page.waitForTimeout(450)
    await page.screenshot({ path: join(output, key + name + '.png') })
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    await geometry(page)
  }
  const base = { projectId: project.id, sessionId: 'wave', startedAt: Date.now(), updatedAt: new Date().toISOString() }
  const copy = { ...base, taskId: 'voice', requestId: 'r1', botId: 'polish', botName: '阿墨', capability: 'copy.polish.v1',
    state: 'running', track: '口播', phase: '正在润色旁白', summary: '精简开场旁白' }
  const ask = { ...base, taskId: 'captions', requestId: 'r2', botId: 'subtitle', botName: '小字', capability: 'subtitle.reflow.v1',
    state: 'awaiting_info', track: '主字幕', field: 'maxChars', choices: ['12', '16'],
    question: '每行最多几个字？', summary: '请确认主字幕的每行字数' }
  const patch = { ...base, taskId: 'image', requestId: 'r3', botId: 'visual', botName: '小帧', capability: 'asset.repair.v1',
    state: 'delivered', sourceHash: 'draft', track: '主画面', summary: '已找到替代素材' }
  const queue = { ...base, taskId: 'check', requestId: 'r4', botId: 'review', botName: '白白', capability: 'render.repair.v1',
    state: 'queued', summary: '等待试渲审片' }
  const other = { ...ask, taskId: 'title', requestId: 'r5', trackId: 'item1', track: '片头标题', state: 'running',
    summary: '处理片头标题', phase: '正在断行', choices: undefined, question: undefined }
  try {
    await page.setViewportSize({ width, height: 900 })
    if (width === 720) {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await bar.locator('.fm-island[data-reduced=true]').waitFor()
    }
    await page.locator('.wb-tl-group[data-cat="text"]').first().waitFor()
    await page.mouse.click(93, 20)
    assert.equal(await visible.count(), 0, '待机不显示活动角标')
    await shot('idle')
    await emitTasks([copy, { ...ask, projectId: 'other' }, patch], [patch.taskId])
    await badge('polish', 'working').waitFor()
    await shot('single')
    assert.equal(await visible.count(), 1, '忽略其他项目和已断开任务')
    await emitTasks([copy, queue])
    await badge('review', 'queued').waitFor()
    const group = page.locator('.wb-tl-group[data-cat="text"]').first()
    const expand = group.getByRole('button', { name: '展开文字', exact: true })
    if (await expand.isVisible()) await expand.click()
    ask.trackId = await group.locator('.wb-tl-group-label [data-crew-track]').getAttribute('data-crew-track')
    const linked = group.locator('[data-partner-preview=true]')
    const tasks = [other, queue, copy, ask, patch]
    await emitTasks(tasks)
    await emitTasks(tasks)
    await badge('subtitle', 'question').waitFor()
    await badge('visual', 'review').waitFor()
    await shot('parallel')
    await badge('subtitle', 'question').hover()
    await linked.waitFor()
    assert.equal(await linked.locator('[data-crew-track]').getAttribute('data-crew-track'), ask.trackId)
    await page.mouse.move(2, 2)
    await linked.waitFor({ state: 'hidden' })
    await page.locator('.bt-project-trigger').click()
    const panel = page.locator('.bt-project-menu')
    const summary = panel.locator('.bt-delivery-row > button').filter({ hasText: ask.question })
    await summary.hover()
    await linked.waitFor()
    assert.equal(await panel.locator('.bt-delivery-row > section').count(), 0)
    await shot('list', true)
    const box = await panel.boundingBox()
    const play = await page.locator('.fw-transport-play').boundingBox()
    assert.ok(box.x > play.x + play.width && box.x + box.width <= width, '项目任务应避开画面中轴与播放键')
    await summary.click()
    await panel.getByRole('button', { name: '每行 12 字', exact: true }).waitFor()
    assert.equal(await panel.locator('.bt-delivery-row > section').count(), 1)
    await summary.click()
    await panel.getByRole('button', { name: '编排选项' }).click()
    await panel.getByText(/Harness ·/).waitFor()
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await linked.waitFor({ state: 'hidden' })
    const owners = await visible.evaluateAll(nodes => nodes.map(n => n.dataset.owner))
    assert.equal(owners.length, new Set(owners).size, '同一成员的并行任务只占一个头像')
    assert.equal(owners.length, width === 1440 ? 3 : 2)
    assert.equal((await bar.locator('.agent-live-more:visible').innerText()).trim(), '+' + (4 - owners.length))
    await bar.locator('.agent-contact-trigger').click()
    const menu = page.locator('.agent-contact-pop')
    await menu.waitFor()
    for (const name of ['小字', '小帧', '阿墨', '白白']) assert.ok((await menu.innerText()).includes(name))
    await shot('contacts')
    const before = page.url()
    await menu.locator('.agent-contact-inspect').filter({ hasText: '排队中' }).click()
    await menu.waitFor({ state: 'hidden' })
    await rail.locator('.fm-live-info').filter({ hasText: '白白' }).waitFor()
    assert.equal(page.url(), before)
    await page.keyboard.press('Escape')
    await rail.waitFor({ state: 'hidden' })
    await badge('visual', 'review').press('Enter')
    await rail.getByRole('button', { name: '采用到工作稿' }).waitFor()
    assert.equal(page.url(), before, '打开实况不能离开工作台')
    await page.keyboard.press('Escape')
    await rail.waitFor({ state: 'hidden' })
    await badge('subtitle', 'question').click()
    await rail.getByRole('button', { name: '每行 12 字' }).waitFor()
    assert.equal(page.url(), before)
    await rail.locator('.fm-live-info').hover()
    await linked.waitFor()
    await shot('message', true)
    assert.ok(await rail.locator('.fm-live-track').evaluate(el => el.scrollWidth <= el.clientWidth + 1), '不能挤掉右侧选项')
    const message = rail.locator('.fm-live-info span')
    assert.ok(await message.evaluate(el => el.scrollWidth <= el.clientWidth + 1), '短问题应完整显示')
    assert.equal(await page.evaluate(id => window.botTaskStreams.get(id).connections, project.id), 1)
    await rail.locator('.fm-live-info').click()
    await page.locator('.agent-space .bt-crew-card').filter({ hasText: ask.summary }).waitFor()
    assert.equal(await page.locator('.agent-space .agent-contact-title').innerText(), '小字')
    await badge('subtitle', 'question').waitFor()
    assert.ok(!writes.some(path => path.includes('/bot-tasks')), '查看实况与回到原委托不提交操作')
    await page.getByRole('button', { name: '打开项目工作台' }).click()
    await page.locator('.wb-tl-group[data-cat="text"]').first().waitFor()
    await badge('subtitle', 'question').waitFor()
    const complete = { ...copy, state: 'reviewed', summary: '旁白已精简' }
    await emitTasks([complete, { ...queue, state: 'failed' }, { ...other, state: 'cancelled' }])
    await badge('polish', 'done').waitFor()
    await badge('review', 'failed').waitFor()
    assert.equal(await visible.count(), 2)
    await shot('results')
    if (width === 720) await badge('polish', 'done').waitFor({ state: 'hidden', timeout: 10000 })
    await emitTasks([])
    await visible.first().waitFor({ state: 'hidden' })
    if (theme === 'light' && width === 720) {
      // 原项目的运行仍在主岛。翻到它时必须看得见项目名，角标只跟随新项目。
      await emitTasks([{ ...copy, taskId: 'still-active', requestId: 'continued' }])
      await badge('polish', 'working').waitFor()
      await page.keyboard.press('Control+j')
      const command = page.getByLabel('给全局 Bot 下指令', { exact: true })
      await command.fill('新建项目 春日')
      await command.press('Enter')
      release()
      await page.getByRole('button', { name: '本次允许', exact: true }).click()
      await page.waitForURL(url => url.searchParams.get('project') === 'spring')
      await visible.first().waitFor({ state: 'hidden' })
      await emitTasks([{ ...ask, projectId: 'spring', sessionId: 'flower' }], [], 'spring')
      await badge('subtitle', 'question').click()
      await rail.getByRole('button', { name: '每行 12 字' }).waitFor()
      await page.keyboard.press('ArrowRight')
      await rail.locator('.fm-live-info b').filter({ hasText: project.name }).waitFor()
      assert.equal(await visible.count(), 1)
      assert.ok(!writes.some(path => path.includes('/bot-tasks')))
      await geometry(page)
    }
    assert.deepEqual(errors, [])
    console.log(theme, width, '已通过')
  } catch (error) {
    await page.screenshot({ path: join(output, key + 'failure.png') }).catch(() => {})
    console.error(key, await bar.innerText(), errors)
    throw error
  } finally {
    release()
    await page.close()
  }
}

try {
  await mkdir(output, { recursive: true })
  console.log('截图目录', output)
  for (const theme of themes) for (const width of widths) await check(theme, width)
} finally {
  await browser.close()
}
