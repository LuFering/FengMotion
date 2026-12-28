// UI_SHOTS=... node tests/ai-states-ui.mjs --harness-gallery
// 相同数据、交互位置和视口，所有响应由 ai-states-ui 的本地替身提供。
import assert from 'node:assert/strict'

const engines = [
  ['dsh-sdk', 'DeepSeek Harness', 'sdk', ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-pro'], ['low', 'medium', 'high', 'max']],
  ['codex', 'Codex', 'headless', ['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra', 'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna'], ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']],
  ['claude', 'Claude Code', 'headless', ['sonnet', 'haiku'], ['low', 'medium', 'high']],
  ['opencode', 'OpenCode', 'acp', ['newapi-cn/glm-5.4', 'example/provider-name-with-a-long-namespace-and-model-name'], ['low', 'medium', 'high', 'default']],
]
const selection = { harness: 'codex', model: 'gpt-6.3-astra', reasoningEffort: 'high' }
const override = async ({ path, reply }) => {
  if (path === '/harnesses') {
    await reply({ items: engines.map(([id, name, kind]) => ({ id, name, kind, status: 'available', capabilities: { readOnlyPlan: kind !== 'acp' } })) })
  } else {
    const match = path.match(/^\/harnesses\/([^/]+)\/(models|options)$/)
    if (!match) return
    const [, , kind, models, efforts] = engines.find(([id]) => id === match[1])
    await reply({ items: models.map((id, i) => ({ id, isDefault: i === 0, label: id.replace(/^gpt/, 'GPT'),
      reasoningEfforts: kind === 'acp' && match[2] === 'models' ? undefined : efforts })) })
  }
  return true
}

async function openPicker(page, view, size) {
  if (view === 'home') {
    await page.locator('.hf-harness-model').waitFor()
    await page.locator('.hf-harness').click()
    await page.getByRole('option', { name: /Codex/ }).click()
  } else if (view === 'settings') {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.locator('.set-nav-item').filter({ hasText: 'AI 与模型' }).click()
    await page.locator('.set-hcard .set-agent-pick:not(:disabled)').nth(3).waitFor()
  } else {
    if (size === 'narrow') await page.getByRole('button', { name: '显示控制台' }).click()
    await page.locator('.fm-hp-trigger--square').waitFor({ timeout: 30000 })
    await page.locator('.fm-hp-trigger--square').click()
  }
}

export async function harnessGallery({ fixture, capture, layout }) {
  for (const theme of ['dark', 'light', 'tactile']) {
    for (const [size, width, height] of [['wide', 1360, 860], ['narrow', 390, 720]]) {
      for (const view of ['home', 'settings', 'workbench']) {
        const name = [view, theme, size].join('-')
        const { page, posts } = await fixture({ view: view === 'workbench' ? 'production' : 'home', theme, width, height, override, selection, defaults: selection })
        try {
          const panel = page.locator({ home: '.hf-harness-pop', settings: '.set-engine-group', workbench: '.fm-hp-pop' }[view])
          await openPicker(page, view, size)
          const high = panel.getByRole('radio', { name: '高', exact: true, checked: true })
          await high.waitFor()
          await page.clock.fastForward(800)
          await page.evaluate(() => document.fonts.ready)
          await capture(page, name)
          assert.equal(await panel.getByRole('radio').count(), 8)
          await layout(page, '.fm-efforts, .fm-efforts button, .set-hcard, .fm-hp-pop, .hf-hp-modelwrap[data-open]')
          const model = panel.locator(view === 'settings' ? '.set-hcard[data-on] .set-agent-pick' : '[role="option"][aria-selected="true"]').last()
          for (const node of [model, high, panel.getByRole('radio').last()]) {
            assert.ok(await node.evaluate(el => {
              const box = el.getBoundingClientRect()
              return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && box.top >= 0 && el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
            }), name + ' 模型与强度需同屏且可点击')
          }
          if (view === 'settings' && size === 'narrow') {
            await layout(page, '.set-nav')
          }
          if (view === 'workbench') {
            await panel.getByText('8 个模型 · 可滚动').waitFor()
            assert.equal(await panel.locator('.fm-hp-model-copy small').count(), 0)
            const search = panel.getByRole('textbox')
            await search.fill('long-namespace')
            await search.press('ArrowDown')
            await page.keyboard.press('Enter')
            await panel.getByRole('radio', { name: '默认', checked: true }).waitFor()
            await panel.getByRole('radio', { name: '默认' }).press('ArrowLeft')
            assert.equal(await panel.getByRole('radio', { name: '高', checked: true }).count(), 1)
            await layout(page, '.fm-hp-effort, .fm-hp-model-copy, .fm-hp-effort-model')
            if (size === 'narrow') await capture(page, 'long-' + theme)
          }
          assert.deepEqual(posts.filter(path => !path.endsWith('/options')), [])
          console.log('PASS', name)
        } finally { await page.close() }
      }
    }
  }

  // 保存的档位已失效，含模型不再声明任何强度的场景。
  for (const view of ['home', 'settings', 'workbench']) {
    const saved = { ...selection, reasoningEffort: 'retired' }
    const { page, posts } = await fixture({
      view: view === 'workbench' ? 'production' : 'home', theme: 'dark', width: 390, height: 720,
      selection: saved, defaults: saved,
      override: ctx => override({ ...ctx, reply: data => {
        if (view === 'home' && ctx.path.endsWith('/codex/models')) data.items[0].reasoningEfforts = []
        return ctx.reply(data)
      } }),
    })
    try {
      const draft = '恢复默认思考强度后保留我的草稿'
      if (view === 'home') {
        const composer = page.locator('.hf-composer textarea')
        await composer.fill(draft)
        await page.locator('.hf-harness[data-off]').waitFor()
        assert(await page.locator('button.hf-send').isDisabled())
        await composer.press('Enter')
        assert.equal(await composer.inputValue(), draft)
      }
      await openPicker(page, view, 'narrow')
      const restore = page.getByRole('button', { name: '恢复默认强度' })
      await restore.waitFor()
      await page.clock.fastForward(800)
      assert.equal(await page.locator('.fm-efforts [aria-checked=true]').count(), 0)
      await layout(page, '.fm-effort-warning, .fm-efforts')
      if (view === 'home') {
        const trigger = page.locator('.hf-harness[data-off]')
        assert.match(await trigger.innerText(), /强度失效/)
        await layout(page, '.hf-harness-summary > span:last-child')
      }
      if (view === 'workbench') {
        const trigger = page.locator('.fm-hp-trigger--square[data-off]')
        assert.match(await trigger.getAttribute('aria-label'), /强度失效/)
      }
      await capture(page, 'retired-' + view)
      await restore.click()
      await restore.waitFor({ state: 'hidden' })
      const current = await page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
      assert.deepEqual(current, { harness: saved.harness, model: saved.model })
      if (view === 'home') {
        assert.equal(await page.locator('.hf-composer textarea').inputValue(), draft)
        assert(await page.locator('button.hf-send').isEnabled())
        assert.deepEqual(posts.filter(path => !path.endsWith('/options')), [])
      }
      console.log('PASS retired', view)
    } finally { await page.close() }
  }
}
