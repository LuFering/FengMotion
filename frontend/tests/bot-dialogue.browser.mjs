/**
 * 构建后运行 node tests/bot-dialogue.browser.mjs。UI_DIST 指定构建目录，
 * UI_SHOTS 指定截图目录，可用 UI_THEME=light UI_WIDTH=720 单跑窄窗。
 * 沿用工作台的离线 API 与项目任务流，从顶栏切换成员，不写入 Bot 本地状态。
 */
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browser, errors, project } from './workbench-fixture.mjs'
import { brief, script, note, caption, candidate, dialogueApi } from './support/bot-dialogue-fixture.mjs'
import { openStudio } from './support/bot-v3-fixture.mjs'

const themes = process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']
const widths = process.env.UI_WIDTH ? [Number(process.env.UI_WIDTH)] : [1440, 900]
const dir = process.env.UI_SHOTS || join(tmpdir(), 'fm-dialogue-' + Date.now())
const button = (root, name) => root.getByRole('button', { name, exact: true })

async function check(theme, width) {
  const { page, emitTasks, release } = await openStudio(theme, process.env.UI_BASE)
  const space = page.locator('.agent-space')
  const chat = space.locator('.agent-dialogue')
  const input = space.getByLabel('项目任务', { exact: true })
  const tools = space.locator('.agent-composer .agent-tools')
  const model = space.locator('.wc-model-trigger')
  const approval = chat.locator('.agent-chat-approval .agent-approval')
  const member = async name => {
    await page.locator('.fm-titlebar .agent-contact-trigger').click()
    await page.locator('.agent-contact-pop button[aria-pressed]').filter({ hasText: name }).click()
    await input.waitFor()
  }
  const shot = async (label, keepHover = false) => {
    if (!keepHover) await page.mouse.move(1, 1)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(300)
    const issues = await space.evaluate(el => {
      const feed = el.querySelector('.agent-dialogue')
      const box = el.querySelector('.agent-composer')
      const failures = []
      if (document.documentElement.scrollWidth > innerWidth || [el, feed, box].some(n => n.scrollWidth > n.clientWidth + 1)) failures.push('横向溢出')
      if (feed.getBoundingClientRect().bottom > box.getBoundingClientRect().top + 1) failures.push('对话与输入框重叠')
      for (const element of el.querySelectorAll('.wc-model-trigger, .agent-go, .agent-approval footer button')) {
        const { left, top, right, bottom } = element.getBoundingClientRect()
        const hit = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
        // 禁用中的胶囊和发送键关闭了指针事件，命中其父容器也算可见。
        if (left < 0 || right > innerWidth || top < 0 || bottom > innerHeight ||
          !(element.contains(hit) || element.disabled && hit?.contains(element))) failures.push(element.outerHTML.slice(0, 90))
      }
      return failures
    })
    await page.screenshot({ path: join(dir, `${theme}-${width}-${label}.png`) })
    assert.deepEqual(issues, [], label)
    assert.equal(await model.count(), 1, '模型胶囊仅保留一个')
    assert.equal(await tools.locator('.agent-go').count(), 1, '发送和停止共用一个位置')
    assert.equal(await space.getByText('轨道编排 · 审批', { exact: true }).count(), 1, '输入框上方不再重复显示权限')
    const controls = [button(tools, '轨道方案'), tools.locator('.agent-policy'), model, tools.locator('.agent-go')]
    const boxes = await Promise.all(controls.map(control => control.boundingBox()))
    const center = box => box.y + box.height / 2
    assert.ok(boxes.every((box, i) => box && box.width > 0 && Math.abs(center(box) - center(boxes[0])) <= 2 &&
      (!i || boxes[i - 1].x + boxes[i - 1].width <= box.x)), '方案、权限、模型与发送或停止键应按顺序同排显示')
    assert.equal(await chat.locator('[data-run-id]').getByRole('button', { name: /^(停止|打开会话)$/ }).count(), 0)
  }
  try {
    await page.setViewportSize({ width, height: 900 })
    if (width === 720) await page.emulateMedia({ reducedMotion: 'reduce' })
    const { calls, progress } = await dialogueApi(page)
    await member('小羽')
    await model.click()
    const menu = page.locator('.wc-model-dialog')
    await menu.locator('[data-harness=codex]').click()
    await menu.locator('[data-model-id=storyboard]').click()
    await menu.waitFor({ state: 'hidden' })
    await model.filter({ hasText: '分镜测试模型' }).waitFor()
    await input.fill(brief)
    await shot('compose')
    await input.press('Enter')
    await approval.waitFor()
    await chat.getByText(brief, { exact: true }).waitFor()
    assert.ok(await button(approval, '此类开绿灯').isVisible())
    assert.ok(await model.isDisabled())
    assert.ok(await button(tools, '发送委托').isDisabled(), '委托尚未获批时不能停止或重复发送')
    assert.equal(await input.inputValue(), '')
    await shot('approval')
    assert.deepEqual(calls, { sessions: [], messages: [], jobs: [], notes: [], applied: [] }, '审批前不建会话、不写消息、不启动任务')
    await button(approval, '本次允许').click()
    await button(tools, '停止').waitFor()
    const phase = chat.locator('.cv3-live-status')
    await phase.filter({ hasText: '正在读需求' }).waitFor()
    progress('checking')
    await phase.filter({ hasText: '正在截帧检查画面' }).waitFor()
    assert.equal(await chat.locator('.tl-root, .cv3-process-toggle').count(), 0, '没有工具事件不生成过程树')
    assert.equal(calls.sessions.length, 1)
    assert.equal(calls.sessions[0].projectId, project.id)
    assert.equal(calls.messages.length, 1)
    assert.ok(calls.messages[0].text.includes(brief))
    assert.equal(calls.jobs.length, 1)
    assert.equal(calls.jobs[0].sessionId, 'opening')
    assert.equal(calls.jobs[0].userMessageId, 'opening-brief')
    assert.equal(calls.jobs[0].outputMode, 'ask')
    assert.equal(calls.jobs[0].model, 'storyboard')
    const adopt = button(chat, '采用到项目')
    assert.equal(await adopt.count(), 0)
    await shot('running')
    progress(null)
    await adopt.waitFor()
    assert.ok(await button(tools, '发送委托').isVisible(), '交付后恢复发送键')
    assert.equal(await chat.locator('[data-run-id]').count(), 1, '轮询应更新同一轮对话')
    assert.match(await chat.innerText(), /六点，海先醒了。/)
    const second = button(chat, '第 2 镜')
    await second.click()
    assert.equal(await second.getAttribute('aria-pressed'), 'true')
    assert.match(await chat.innerText(), /一双赤脚踩进浪里。/)
    await shot('delivery')
    await button(chat, '查看原文').click()
    assert.equal(await chat.getByRole('row').count(), 4)
    assert.match(await chat.innerText(), /两个镜头共用一段潮声/)
    await button(chat, '返回分镜').click()
    assert.equal(await second.getAttribute('aria-pressed'), 'true', '读原文后保留原来的镜头')
    await button(chat, '按时长预演').click()
    // 选一个视口跑完整定时切换，其他主题也检查预演可以随时暂停。
    if (theme === 'light' && width === 900) {
      await chat.getByRole('button', { name: '第 3 镜', pressed: true }).waitFor()
      assert.match(await chat.innerText(), /来跟夏天打个招呼。/)
    }
    await button(chat, '暂停预演').click()
    await button(chat, '按时长预演').waitFor()
    await second.click()
    await adopt.click()
    await approval.waitFor()
    assert.equal(await chat.locator('[data-run-id] .agent-approval').count(), 1)
    assert.equal(await button(approval, '此类开绿灯').count(), 0)
    await shot('adopt')
    // 缩短窗口使审批超出一屏，实际滚动对话，输入框保持在原位。
    await page.setViewportSize({ width, height: 600 })
    await chat.hover({ position: { x: 6, y: 18 } })
    const inputBox = await input.boundingBox()
    await page.mouse.wheel(0, -1000)
    await page.waitForFunction(() => document.querySelector('.agent-dialogue').scrollTop < 2)
    await page.mouse.wheel(0, 1000)
    await page.waitForFunction(() => {
      const el = document.querySelector('.agent-dialogue')
      return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    })
    assert.deepEqual(await input.boundingBox(), inputBox)
    await page.setViewportSize({ width, height: 900 })
    await button(approval, '拒绝').click()
    await approval.waitFor({ state: 'hidden' })
    await adopt.click({ trial: true })
    assert.equal(calls.notes.length, 0)
    assert.equal(await chat.locator('.agent-frames button').count(), 3, '拒绝写入后交付内容仍可查看')
    await adopt.click()
    await approval.waitFor()
    assert.equal(calls.notes.length, 0)
    await button(approval, '本次允许').click()
    await chat.getByText('已写入项目方案').waitFor()
    assert.equal(calls.notes.length, 1)
    assert.equal(calls.notes[0].baseSha256, 'original')
    assert.ok(calls.notes[0].content.startsWith(note) && calls.notes[0].content.includes(script))
    await shot('adopted')

    await button(chat, '继续修改').click()
    const change = '第二镜放慢一点，让浪花追上脚步。'
    const quote = space.locator('.agent-quote')
    await input.fill(change)
    assert.match(await quote.innerText(), /分镜脚本 · 3 镜/)
    await shot('quote')
    await input.press('Enter')
    await approval.waitFor()
    assert.match(await chat.locator('.agent-question').last().innerText(), /第二镜放慢一点/)
    assert.equal(await quote.count(), 0)
    await button(approval, '拒绝').click()
    await quote.waitFor()
    assert.equal(await input.inputValue(), change)
    assert.match(await quote.innerText(), /分镜脚本 · 3 镜/)
    assert.equal(calls.messages.length, 1, '拒绝后不发送引用或修改指令')
    assert.equal(calls.jobs.length, 1)
    await button(space, '移除引用').click()
    assert.equal(await quote.count(), 0)
    assert.equal(await input.inputValue(), change)
    await input.clear()

    await emitTasks([{ ...caption, state: 'running', phase: '正在核对字幕', partial: '清晨六点，' }])
    await member('小字')
    const task = chat.locator('[data-task-id=captions] .bt-crew-card')
    await task.getByText('正在核对字幕').waitFor()
    await task.getByText('清晨六点，').waitFor()
    assert.ok(await button(task, '停止').isVisible(), '独立工程任务在自己的卡片内停止')
    assert.ok(await button(tools, '发送委托').isVisible(), '独立工程任务不占用当前对话的发送键')
    assert.equal(await button(task, '采用到工作稿').count(), 0)
    await emitTasks([candidate])
    const diff = task.locator('.bt-compare')
    await diff.waitFor()
    assert.equal(await chat.locator('[data-task-id]').count(), 1, '快照更新同一条工作台委托')
    assert.match(await task.innerText(), /正文一致/)
    assert.match(await task.innerText(), /时间有序/)
    assert.match(await diff.innerText(), /清晨六点/)
    await diff.locator('[data-side=after] span').first().hover()
    assert.equal(await diff.locator('[data-linked=true]').count(), 2, '候选与原稿的对应片段联动')
    await shot('subtitle', true)
    await button(task, '下一句').click()
    assert.match(await diff.innerText(), /回家的路/)
    await button(task, '上一句').click()
    assert.match(await diff.innerText(), /清晨六点/)
    await button(task, '采用到工作稿').click()
    await approval.waitFor()
    assert.equal(await chat.locator('[data-task-id=captions] .agent-approval').count(), 1)
    assert.match(await approval.innerText(), /main\.srt/)
    assert.equal(await button(approval, '此类开绿灯').count(), 0)
    await shot('subtitle-approval')
    assert.equal(calls.applied.length, 0)
    const applied = page.waitForResponse(r => r.url().endsWith('/bot-tasks/captions/apply') && r.request().method() === 'POST')
    await button(approval, '本次允许').click()
    await applied
    await approval.waitFor({ state: 'hidden' })
    assert.deepEqual(calls.applied, [{ sourceHash: candidate.sourceHash }])
    await emitTasks([{ ...candidate, state: 'applied' }])
    await button(task, '采用到工作稿').waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
    console.log('已通过', theme, width)
  } catch (error) {
    console.error(theme, width, (await space.innerText({ timeout: 1000 }).catch(() => '')).slice(-800))
    throw error
  } finally {
    release()
    await page.close()
  }
}

try {
  for (const theme of themes) for (const width of widths) await check(theme, width)
  console.log('截图目录', dir)
} finally {
  await browser.close()
}
