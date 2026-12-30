/** Run against a production build. All HTTP and SSE responses are local fixtures. */
import assert from 'node:assert/strict'
import { browser, errors, fixture, capture } from './workbench-fixture.mjs'

const modes = ['plan', 'approval_required', 'auto_accept_edits', 'auto', 'full_access']
const ids = { projectId: 'coast', sessionId: 'wave', requestId: 'turn' }
const command = 'node scripts/check.mjs --scene opener --frames 24,48,72 --output previews/morning.png'
const files = ['src/Opening.tsx', 'src/components/Tide.tsx', 'film.config.json']
const now = new Date().toISOString()
const cards = [
  { kind: 'command', title: '执行命令', summary: command, command, paths: [] },
  { kind: 'file_change', title: '修改文件', summary: '调整片头与潮汐字幕', paths: files },
  { kind: 'tool', title: '工具调用', summary: '读取项目外的素材', paths: ['../footage/shore.mp4'] },
].map((item, i) => ({ ...item, ...ids, toolName: item.title, approvalId: 'a' + i, createdAt: now }))

async function check(theme, width) {
  let running = false, interactive = true, fail = true
  let pending = [...cards]
  const decisions = []
  const page = await fixture(theme, true, async ({ request, route, reply, path }) => {
    const snapshot = { text: '', requestId: 'turn', pendingApprovals: pending, awaitingApproval: !!pending.length }
    if (path === '/harnesses') await reply({ items: [{ id: 'codex', name: 'Codex', kind: 'headless', status: 'available',
      capabilities: { readOnlyPlan: true, interactiveApproval: interactive, permissionModes: interactive ? modes : ['plan', 'full_access'] } }] })
    else if (path === '/creation-approvals') await reply(running && pending.length ? [{ ...ids, approvalId: pending[0].approvalId }] : [])
    else if (path.endsWith('/creation-jobs')) await reply(running ? [{ ...ids, userMessageId: 'morning', state: 'running', phase: 'working', selection: { harness: 'codex', permissionMode: 'approval_required' }, createdAt: now }] : [])
    else if (path.endsWith('/creation-progress')) await reply(snapshot)
    else if (path.endsWith('/creation-progress/stream')) await route.fulfill({ contentType: 'text/event-stream',
      body: 'id: turn:2\nevent: snapshot\ndata: ' + JSON.stringify({ type: 'snapshot', requestId: 'turn', snapshot }) + '\n\n' })
    else if (path.includes('/approvals/')) {
      assert.equal(request.method(), 'POST')
      if (fail) { fail = false; await route.fulfill({ status: 503, json: { error: { message: '模拟断线' } } }); return true }
      const id = path.split('/').at(-1)
      assert.equal(path, '/projects/coast/creation-jobs/turn/approvals/' + id)
      pending = pending.filter(item => item.approvalId !== id)
      decisions.push(request.postDataJSON())
      await new Promise(resolve => setTimeout(resolve, 160))
      await route.fulfill({ status: 204 })
    } else return false
    return true
  })
  const key = theme + '-' + width
  page.setDefaultTimeout(7500)
  const shot = async name => { await page.waitForTimeout(220); await capture(page, key + '-' + name) }
  const menu = page.locator('.wc-permission')
  const open = async () => {
    if (width < 961) await page.locator('.wb-console-toggle').click()
    await menu.waitFor()
  }
  try {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForTimeout(320)
    await open()
    for (const value of modes) {
      await menu.click()
      const list = page.locator('.wc-permissions')
      await list.waitFor()
      assert.equal(await list.getByRole('menuitem').count(), 5)
      assert.ok(await list.evaluate(el => [...el.querySelectorAll('[role=menuitem]')].every(row =>
        row.querySelector('svg') && row.scrollWidth <= row.clientWidth + 1)))
      if (value === 'plan') await shot('modes')
      await list.locator('[data-mode="' + value + '"]').click()
      await list.waitFor({ state: 'detached' })
      assert.equal(await menu.getAttribute('data-mode'), value)
    }
    interactive = false
    await page.reload()
    await open()
    await menu.click()
    await page.locator('.wc-permissions').waitFor()
    assert.equal(await page.locator('.wc-permissions [role=menuitem][data-disabled]').count(), 3)
    await shot('disabled')
    interactive = true
    running = true
    await page.goto(new URL('/?view=home', page.url()).href)
    const island = page.locator('.fm-island-link').filter({ hasText: '等待审批' })
    await island.waitFor()
    await shot('island')
    await island.click()
    const card = page.locator('.approval-card')
    await card.first().waitFor()
    await page.locator('[data-round-id="approval:a0"]:focus').waitFor()
    await menu.click()
    await page.getByText('当前任务结束后可切换权限', { exact: true }).first().waitFor()
    assert.equal(await page.locator('.wc-permissions [data-disabled]').count(), 5)
    await page.keyboard.press('Escape')
    const first = card.first()
    await first.locator('summary').click()
    assert.equal(await first.locator('pre').textContent(), command)
    await first.scrollIntoViewIfNeeded()
    await shot('command')
    await first.getByText('允许本次').click()
    await first.getByRole('alert').waitFor()
    await shot('retry')
    await first.getByText('允许本次').click()
    assert.equal(await first.locator('button:disabled').count(), 3)
    await page.getByText(/执行命令 · 已允许本次/).waitFor()
    await first.locator('summary').click()
    assert.equal(await first.locator('pre').textContent(), files.join('\n'))
    await first.scrollIntoViewIfNeeded()
    await shot('files')
    await first.getByText('本轮同类允许').click()
    await page.getByText(/修改文件 · 本轮同类已允许/).waitFor()
    await first.getByRole('textbox').fill('请改用项目素材')
    await first.getByText('拒绝', { exact: true }).click()
    await page.getByText(/工具调用 · 已拒绝/).waitFor()
    await island.waitFor({ state: 'hidden' })
    assert.deepEqual(decisions, [{ decision: 'allow_once' }, { decision: 'allow_session' }, { decision: 'deny', reason: '请改用项目素材' }])
    await shot('done')
    console.log(key, 'passed')
  } catch (error) {
    await shot('failure')
    console.error(errors, (await page.locator('body').innerText()).slice(-420))
    throw error
  } finally { await page.close() }
}
try {
  for (const theme of process.env.UI_THEME ? [process.env.UI_THEME] : ['light', 'dark', 'tactile']) for (const width of [1440, 900]) await check(theme, width)
  assert.deepEqual(errors, [])
} finally { await browser.close() }
