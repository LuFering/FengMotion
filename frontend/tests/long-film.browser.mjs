import assert from 'node:assert/strict'
import { browser, errors, fixture, capture } from './workbench-fixture.mjs'

try {
  for (const theme of ['dark', 'light', 'tactile']) {
    let calls = 0
    const page = await fixture(theme, false, ({ path, reply, request }) => {
      if (path !== '/retrieval/search') return false
      calls++
      if (new URL(request.url()).searchParams.get('q') === '改变风格') return reply({ status: 'SERVICE_FAILED', usable: false, hits: [], reason: '检索暂不可用' }).then(() => true)
      return reply({ status: 'SUCCESS_WITH_HITS', usable: true, hits: [
        { kind: 'technique', id: 'lemo-cel-anime-80s', text: '手绘动画' },
        { kind: 'technique', id: 'lemo-cel-anime-80s', text: '色彩' },
        { kind: 'capability', id: 'CinematicNoir', text: '明暗反差' },
      ] }).then(() => true)
    })
    const input = page.locator('.wc-text')
    await input.fill('深夜都市爱情 MV')
    assert.equal(calls, 0)
    await page.getByRole('button', { name: '查看风格参考' }).click()
    await page.getByRole('button', { name: '排除黑色电影' }).click()
    assert.match(await input.inputValue(), /本轮排除风格：\[capability:CinematicNoir\]/)
    assert.equal(await page.getByRole('button', { name: '排除80 年代赛璐璐' }).count(), 1)
    await capture(page, 'styles-' + theme)
    await page.getByRole('button', { name: '恢复黑色电影' }).click()
    assert.equal(await input.inputValue(), '深夜都市爱情 MV')
    await page.getByRole('button', { name: '排除黑色电影' }).click()
    await page.setViewportSize({ width: 900, height: 760 })
    await page.waitForTimeout(500)
    await page.getByRole('button', { name: '打开对话', exact: true }).click()
    await input.waitFor()
    assert.match(await input.inputValue(), /本轮排除风格：\[capability:CinematicNoir\]/)
    const read = page.getByRole('button', { name: '查看风格参考' })
    if (await read.isVisible()) await read.click()
    await page.getByRole('button', { name: '恢复黑色电影' }).waitFor()
    await capture(page, 'styles-narrow-' + theme)
    await input.fill('改变风格')
    await page.getByRole('button', { name: '查看风格参考' }).click()
    await page.getByText('检索暂不可用').waitFor()
    assert.equal(await input.inputValue(), '改变风格')
    await page.close()
  }
  const settings = await fixture('light')
  await settings.evaluate(() => {
    window.changes = []
    const prefs = { managed: true, detected: {}, binaries: {}, concurrency: 1, github: 'empty', dashscope: 'empty' }
    window.fengmotion = { desktopSettings: async (action, key, value) => {
      if (action === 'set') {
        window.changes.push([key, value])
        prefs[key] = value
      }
      return { ...prefs }
    } }
  })
  await settings.locator('.hm-rail-settings-btn').click()
  await settings.getByText('能力服务与渲染', { exact: true }).first().click()
  const pages = settings.locator('[aria-label="渲染并发上限"]')
  await pages.getByText('自动', { exact: true }).click()
  await pages.getByRole('radio', { name: '自动', checked: true }).waitFor()
  await pages.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))))
  await capture(settings, 'long-film-concurrency')
  await pages.getByText('1', { exact: true }).click()
  await pages.getByRole('radio', { name: '1', checked: true }).waitFor()
  assert.deepEqual(await settings.evaluate(() => window.changes), [['concurrency', 0], ['concurrency', 1]])
  await settings.close()
  assert.deepEqual(errors, [])
} finally { await browser.close() }
