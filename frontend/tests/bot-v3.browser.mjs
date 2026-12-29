/**
 * 在 frontend/ 完成 npm run build 后运行 node tests/bot-v3.browser.mjs [--out <目录>]。
 * 默认从 dist 读取，不启动服务器。--url 可改用本地前端服务，后端仍全部隔离。
 * 单组调试可设 UI_THEME=light UI_WIDTH=1440。
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { browser, errors } from './workbench-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const { values } = parseArgs({ options: { out: { type: 'string' }, url: { type: 'string' } } })
const base = values.url || process.env.UI_BASE
const output = resolve(values.out || process.env.UI_SHOTS || join(tmpdir(), 'fm-bot-v3-' + Date.now()))
const labels = { light: '浅色', dark: '深色', tactile: '纸感' }
const themes = process.env.UI_THEME ? [process.env.UI_THEME] : Object.keys(labels)
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]

/** 检查主岛的中心、机器人在岛内的纵向落点、两侧留白及各交互层的可见宽度。 */
async function geometry(page, label) {
  const failures = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect()
    const bar = rect('.fm-titlebar')
    const island = rect('.fm-island')
    const bot = rect('.fm-island-trigger')
    const issues = []
    if (Math.abs(island.x + island.width / 2 - innerWidth / 2) > 1) issues.push('灵动岛偏离窗口中线')
    if (Math.abs(bot.y + bot.height / 2 - bar.y - bar.height / 2) > 1) issues.push('机器人未垂直居中')
    if (island.left - rect('.fm-tb-leading').right < 4 || rect('.fm-tb-trailing').left - island.right < 4) issues.push('顶栏控件相撞')
    if (document.documentElement.scrollWidth > innerWidth + 1) issues.push('页面横向溢出')
    for (const el of document.querySelectorAll('.set-bots, .set-bots .set-group, .bt-presets, .agent-space, .fm-island-command, .agent-approval, .bt-crew-panel, .library-agent-panel')) {
      const { left, right } = el.getBoundingClientRect()
      if (left < -1 || right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) issues.push(el.className + ' 横向溢出')
    }
    const card = document.querySelector('.agent-approval')
    if (card) {
      const c = card.getBoundingClientRect()
      const composer = document.querySelector('.open-workbench-conversation:not([data-collapsed]) .fw-compose')
      if (innerWidth - c.right > 56 || c.top < bar.bottom || c.bottom > innerHeight) issues.push('审批未进入右下通知区')
      if (composer && composer.getBoundingClientRect().top < c.bottom) issues.push('审批卡挡住了导演输入框')
    }
    if (Math.abs(rect('.fm-shell-body').top - bar.bottom) > 1) issues.push('顶栏下方多占一行')
    const command = document.querySelector('.fm-island-command')
    const preview = document.querySelector('iframe[src*="5188"]')
    if (command && preview) {
      const r = command.getBoundingClientRect()
      const p = preview.getBoundingClientRect()
      const x = Math.max(0, Math.min(r.right, p.right) - Math.max(r.left, p.left))
      const y = Math.max(0, Math.min(r.bottom, p.bottom) - Math.max(r.top, p.top))
      if (x * y > 0) issues.push('指令覆盖预览')
    }
    return issues
  })
  assert.deepEqual(failures, [], label + ' ' + failures.join('、'))
}

async function check(theme, width) {
  const { page, writes, release, projects } = await openStudio(theme, base)
  page.setDefaultTimeout(18000)
  const key = theme + '-' + width + '-'
  const trigger = page.locator('.fm-island-trigger')
  const command = page.locator('.fm-island-command')
  const approval = page.locator('.agent-approval')
  const input = command.getByLabel('给全局 Bot 下指令', { exact: true })
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const request = async text => {
    if (!await command.isVisible()) await trigger.click()
    await input.fill(text)
    await input.press('Enter')
  }
  const close = async () => {
    if (await command.isVisible()) await trigger.click()
    await command.waitFor({ state: 'hidden' })
  }
  const waitTheme = value => page.waitForFunction(value => document.documentElement.dataset.theme === value, value)
  const shot = async name => {
    await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    await page.screenshot({ path: join(output, key + name + '.png') })
    await geometry(page, key + name)
  }

  try {
    await page.setViewportSize({ width, height: 900 })
    const head = page.locator('.wb-tl-group[data-cat="text"] .wb-tl-group-label')
    await head.waitFor()
    await trigger.click()
    await input.waitFor()
    await shot('invoke')
    await close()
    const expand = button(head, '展开文字')
    if (await expand.isVisible()) await expand.click()
    await head.hover()
    await head.locator('[data-crew-track]').click()
    const panel = page.locator('.bt-crew-panel')
    await button(panel, '仅委托一次').waitFor()
    await shot('track')
    await button(panel, '仅委托一次').click()
    await approval.waitFor()
    assert.match(await approval.innerText(), /海岸线的清晨/)
    await button(approval, '拒绝').click()
    await approval.waitFor({ state: 'hidden' })
    await close()
    if (await panel.isVisible()) await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    assert.ok(!writes.some(path => path.includes('/bot-tasks')), '拒绝后不得写入任务或连接')

    // 用真实的项目请求做同步点，避免截到加载结束后重新拼装的执行画面。
    await request('新建项目 春日')
    for (const name of ['本次允许', '此类开绿灯', '拒绝']) await button(approval, name).waitFor()
    assert.match(await approval.innerText(), /春日/)
    await shot('approval')
    await button(approval, '稍后审批').click()
    await approval.waitFor({ state: 'hidden' })
    assert.ok(!writes.includes('/projects'), '折叠审批不能执行')
    await trigger.click()
    await approval.waitFor()
    await button(approval, '拒绝').click()
    await approval.waitFor({ state: 'hidden' })
    assert.ok(!writes.includes('/projects'), '拒绝后不应创建项目')
    await request('新建项目 春日')
    const [posted] = await Promise.all([
      page.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/api/projects'),
      button(approval, '本次允许').click(),
    ])
    assert.equal(posted.postDataJSON().name, '春日')
    await page.locator('.fm-island [data-phase=running]').waitFor()
    await shot('running')
    assert.equal(await page.getByText('未获允许，操作已取消。').count(), 0, '上次拒绝提示不能滞留在新执行上')
    release()
    await page.waitForURL(url => url.searchParams.get('project') === 'spring' && url.searchParams.get('view') === 'production')
    assert.equal(projects.at(-1).name, '春日')
    assert.equal(writes.filter(path => path === '/projects').length, 1)
    await close()

    // 先通过原生顶栏切去相邻主题，再要求机器人切回本组目标，确保截图文件名与实拍主题一致。
    await page.locator('.fm-tb-theme-btn').click()
    await page.waitForFunction(previous => document.documentElement.dataset.theme !== previous, theme)
    const previous = await page.locator('html').getAttribute('data-theme')
    await page.keyboard.press('Control+j')
    await input.waitFor()
    await request('切换到' + labels[theme])
    await button(approval, '此类开绿灯').click()
    await waitTheme(theme)
    const undo = button(page.locator('.fm-toast[data-placement="bottom-right"]'), '撤销')
    await undo.waitFor()
    await shot('undo')
    await undo.click()
    await waitTheme(previous)
    await request('切换到' + labels[theme])
    await waitTheme(theme)
    assert.equal(await approval.count(), 0, '同类操作应复用用户授权')

    for (const [domain, view, title, inspect] of [
      ['assets', 'assets', '素材库', '检查素材'],
      ['reference', 'reference', '参考片库', '检查标注'],
      ['workflow', 'methods', '工作流', '检查流程'],
    ]) {
      await request('打开' + title)
      await page.waitForURL(url => url.searchParams.get('view') === view)
      await close()
      const specialist = page.locator('[data-specialist="' + domain + '"]:visible')
      if (domain === 'assets') await page.locator('.mya-card').first().waitFor()
      await specialist.click()
      const library = page.locator('.library-agent-panel')
      await button(library, inspect).click()
      await button(library, '重新检查').waitFor()
      if (domain !== 'reference') await shot(domain)
      else await geometry(page, key + 'reference')
      if (domain === 'assets') {
        await library.getByRole('button', { name: /选出授权未知/ }).click()
        await approval.waitFor()
        assert.equal(await page.locator('.mya-card[data-picked]').count(), 0, '授权之前不应改变选区')
        await button(approval, '本次允许').click()
        await page.waitForFunction(() => document.querySelectorAll('.mya-card[data-picked]').length === 3)
        await close()
      } else await page.keyboard.press('Escape')
      await library.waitFor({ state: 'hidden' })
    }

    await request('打开 Bot')
    await page.locator('.agent-space').waitFor()
    await close()
    await shot('space')
    assert.equal(await page.locator('.fm-toast').count(), 0, '上一页过期的提示不应进入 Bot 空间')
    const space = page.locator('.agent-space')
    assert.equal(await space.locator('.fm-seg').count(), 0, '首屏只呈现协作，不常驻策略面板')
    const settings = page.getByRole('dialog', { name: '设置', exact: true })
    const access = settings.getByRole('region', { name: 'Bot 与权限' })
    const prompt = space.getByLabel('协作要求', { exact: true })
    await prompt.fill('保留我的要求')
    await request('新建项目 待核对')
    await approval.waitFor()
    await button(space, 'Bot 设置').click()
    await access.waitFor()
    await approval.waitFor({ state: 'hidden' })
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    await approval.waitFor()
    assert.match(await approval.innerText(), /待核对/, '查看设置及 Esc 应保留待审请求')
    await button(approval, '拒绝').click()
    await button(space, 'Bot 设置').click()
    await access.waitFor()
    assert.equal(await access.getByRole('tablist').count(), 6)
    const createPolicy = access.getByRole('tablist', { name: '新建项目权限' })
    const choose = async (group, name) => group.getByRole('tab', { name, exact: true }).click()
    await choose(createPolicy, '禁用')
    await shot('settings')
    await button(access, '素材整理设置').click()
    await access.getByLabel('检查备注').fill('核对授权范围')
    assert.equal(await access.getByRole('switch').count(), 0)
    await button(access, '全部 Bot').click()
    await button(access, '素材整理设置').click()
    assert.equal(await access.getByLabel('检查备注').inputValue(), '核对授权范围')
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    assert.equal(await prompt.inputValue(), '保留我的要求')
    await button(space, '轨道编排 · 制作工作台').click()
    await button(space, '指派给当前项目').click()
    await button(space, '取消指派').waitFor()
    const memberDraft = space.getByLabel('项目任务', { exact: true })
    await memberDraft.fill('保留这段委托草稿')
    assert.equal(await space.locator('.fm-seg, [role=switch], .wc-model-trigger').count(), 0)
    await button(space, '专员设置').click()
    const harness = access.getByLabel('允许 Harness 调用轨道编排')
    await harness.click()
    await access.getByLabel('职责与做法').fill('保留原有时间码。')
    await harness.focus()
    await shot('specialist')
    await access.locator('.wc-model-trigger').click()
    await page.locator('.wc-model-dialog').waitFor()
    await page.locator('.wc-model-dialog .wc-model-row').first().click({ trial: true })
    await page.keyboard.press('Escape')
    await page.locator('.wc-model-dialog').waitFor({ state: 'hidden' })
    await button(access, '编辑轨道方案').click()
    const presets = page.getByRole('dialog', { name: '默认轨道方案' })
    await presets.getByLabel('字幕每行字数').fill('19')
    await button(presets, '保存全局方案').click()
    await presets.getByText('已保存全局方案').waitFor()
    await page.keyboard.press('Escape')
    await presets.waitFor({ state: 'hidden' })
    assert.equal(await settings.isVisible(), true, '关闭内层不能关闭设置')
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'hidden' })
    assert.equal(await memberDraft.inputValue(), '保留这段委托草稿')
    await button(space, '轨道方案').click()
    const projectPlan = page.getByRole('dialog', { name: '轨道委托方案' })
    await projectPlan.getByText(/字幕每行最多 19 字/).waitFor()
    assert.equal(await button(projectPlan, '保存全局方案').count(), 0)
    await page.keyboard.press('Escape')
    await projectPlan.waitFor({ state: 'hidden' })
    await button(space, '专员设置').click()
    await harness.waitFor()
    assert.equal(await harness.getAttribute('aria-checked'), 'true')
    assert.equal(await access.getByLabel('职责与做法').inputValue(), '保留原有时间码。')
    await harness.click()
    await button(access, '全部 Bot').click()
    assert.equal(await createPolicy.getByRole('tab', { name: '禁用' }).getAttribute('aria-selected'), 'true')
    await choose(createPolicy, '审批')
    await button(settings, '关闭设置').click()
    await settings.waitFor({ state: 'hidden' })
    await button(space, '取消指派').waitFor()
    assert.equal(writes.filter(path => path === '/bot-members/presets').length, 1)
    await geometry(page, key + 'project')
    await button(space, '轨道编排 · 制作工作台').click()
    await button(space, '预填导演草稿').click()
    await prompt.fill('海风吹入画面。')
    await prompt.press('Enter')
    await approval.waitFor()
    assert.match(await approval.innerText(), /春日/)
    await button(approval, '本次允许').click()
    await page.waitForURL(url => url.searchParams.get('view') === 'production' && url.searchParams.get('project') === 'spring')
    await page.locator('.wc-text:visible').first().waitFor()
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.wc-text')).some(el => el.value === '海风吹入画面。'))
    assert.ok(!writes.some(path => path.endsWith('/messages')), '预填不能自动发送')
    await request('打开项目 海岸线的清晨 · 夏季旅行短片')
    await page.waitForURL(url => url.searchParams.get('project') === 'coast')
    const trackEntry = page.locator('.bt-project-trigger:visible').first()
    if (width === 1440) {
      await trackEntry.click()
      await button(page.locator('.bt-project-menu'), '管理专员权限').click()
      await harness.waitFor()
      assert.equal(await access.getByLabel('职责与做法').inputValue(), '保留原有时间码。')
      await button(settings, '关闭设置').click()
      assert.equal(new URL(page.url()).searchParams.get('project'), 'coast')
    }
    if (width === 900) {
      await page.setViewportSize({ width: 720, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.locator('.fm-island[data-reduced=true]').waitFor()
      await geometry(page, theme + '-720')
      await trigger.click()
      await input.waitFor()
      await geometry(page, theme + '-720-input')
      await request('新建项目 第二部')
      await approval.waitFor()
      await geometry(page, theme + '-720-approval')
      await button(approval, '拒绝').click()
      assert.equal(writes.filter(path => path === '/projects').length, 1, '本次允许不应推广到后续请求')
    }
    await request('打开 Bot 设置')
    await access.waitFor()
    const search = settings.getByLabel('查找设置分类')
    await search.fill('析木')
    await search.press('Enter')
    const feedback = access.getByLabel('析木解读偏好')
    await feedback.waitFor()
    assert.doesNotMatch(await feedback.inputValue(), /\{\{/)
    await geometry(page, key + 'architect')
    await button(settings, '关闭设置').click()
    await settings.waitFor({ state: 'hidden' })
    await request('查看轨道编排状态')
    await page.locator('.fm-toast[data-placement="top-center"]').filter({ hasText: '导演不可调用' }).waitFor()
    await request('检查更新')
    await page.locator('.set-about-hero').waitFor()
    await page.getByText('软件更新由桌面版在启动时检查。浏览器中仅显示当前版本。').waitFor()
    assert.deepEqual(errors, [])
    console.log(theme, width, '已通过')
  } catch (error) {
    await page.screenshot({ path: join(output, key + 'failure.png') }).catch(() => {})
    console.error(theme, width, page.url(), errors, (await page.locator('body').innerText()).slice(0, 800))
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
