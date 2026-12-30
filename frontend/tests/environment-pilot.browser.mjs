/** Run against a fresh isolated Java server configured with support/codex-environment-protocol.mjs. */
import { chromium } from 'playwright'
import { mkdir, mkdtemp, rm, writeFile, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const { UI_BASE: ui, PILOT_API: api, UI_THEME, UI_SHOTS } = process.env
for (const url of [ui, api]) assert.equal(new URL(url).hostname, '127.0.0.1')
assert.equal(process.env.PILOT_ISOLATED, '1', '请先启动隔离测试后端')
const output = UI_SHOTS ?? await mkdtemp(join(tmpdir(), 'environment-shots-'))
await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const preview = createServer((_, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html;charset=utf-8' })
  res.end('<main><h1>FengMotion</h1><button>查看新功能</button></main>')
})
await new Promise(resolve => preview.listen(0, '127.0.0.1', resolve))
const jsonHeaders = { 'content-type': 'application/json' }
async function project(name) {
  const response = await fetch(api + '/projects', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ name }) })
  assert.equal(response.status, 201)
  return (await response.json()).id
}

async function run(theme) {
  const page = await browser.newPage({ viewport: { width: theme === 'tactile' ? 900 : 1440, height: 900 },
    reducedMotion: theme === 'tactile' ? 'reduce' : 'no-preference' })
  const errors = []
  const name = 'FengMotion ' + theme
  const workspace = await mkdtemp(join(tmpdir(), 'environment-fixture-'))
  const source = join(workspace, 'FengMotion')
  await mkdir(source)
  await writeFile(join(source, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }))
  await writeFile(join(source, 'App.tsx'), 'export function App() {}')
  await writeFile(join(source, 'old.txt'), 'old')
  const id = await project('新版功能展示 · ' + theme)
  const environments = api + '/projects/' + id + '/environments'
  const projectItems = async () => (await (await fetch(environments)).json()).items
  const click = label => page.getByRole('button', { name: label, exact: true }).last().click()
  const visit = async (view, projectId = id) => {
    await page.goto(ui + '/?view=' + view + '&project=' + projectId)
    await page.waitForSelector('.fm-titlebar')
  }
  const privateData = text => text.includes(workspace) || text.includes('environment-fixture-') || text.includes('normalizedPath')
  const shot = async step => {
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.ok(!privateData(await page.locator('body').innerText()))
    // Wait for the island's JS spring as well as CSS before recording its natural width.
    if (/stale|auto|island|welcome/.test(step)) await page.waitForTimeout(700)
    await page.screenshot({ path: join(output, theme + '-' + step + '.png'), animations: 'disabled' })
    console.log(theme, step)
  }
  page.setDefaultTimeout(18000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('response', async response => {
    if (response.status() >= 400) errors.push(new URL(response.url()).pathname + ' ' + response.status())
    if (/environment-sources|environments|bot-sessions|bot-tasks/.test(response.url()) && response.headers()['content-type']?.includes('json')) {
      const body = await response.text().catch(() => '')
      if (privateData(body)) errors.push('接口来源泄漏')
    }
  })
  await page.addInitScript(({ theme, api }) => {
    if (!localStorage.getItem('fengmotion:settings'))
      localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, followSystemTheme: false, reduceMotion: theme === 'tactile' }))
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: api, mode: 'http' }))
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'fixture-environment' }))
  }, { theme, api })
  const controller = new AbortController()
  // Subscribe independently to assert both active and persisted SSE envelopes are scrubbed.
  const feed = (async () => {
    const response = await fetch(api + '/bot-sessions/stream?projectId=' + id, { signal: controller.signal })
    assert.equal(response.status, 200)
    const decoder = new TextDecoder()
    let tail = ''
    for await (const data of response.body) {
      tail = (tail + decoder.decode(data, { stream: true })).slice(-160000)
      if (privateData(tail)) { errors.push('SSE 来源泄漏'); break }
    }
  })().catch(error => { if (!controller.signal.aborted) errors.push(error.message) })
  try {
    await visit('assets')
    await click('环境')
    await click('新增环境源')
    const input = page.locator('.env-editor input[placeholder*="粘贴本机路径"]')
    assert.equal(await input.evaluate(el => el.type), 'text')
    await input.fill(source)
    await click('探测目录')
    await page.getByLabel('名称', { exact: true }).fill(name)
    await page.getByLabel('默认预览地址').fill('http://127.0.0.1:' + preview.address().port)
    await click('授权并入库')
    const card = page.locator('.env-grid article').filter({ hasText: name })
    await card.waitFor()
    await page.getByText('已保存到环境源库', { exact: true }).waitFor({ state: 'hidden' })
    await shot('01-library')

    await visit('bots')
    await page.getByRole('heading', { name: '你好，我是全局 Bot' }).waitFor()
    await page.locator('.fm-island[data-presence="escaped"]').waitFor()
    await shot('00-welcome')
    const send = async (text, scout = false) => {
      await page.getByLabel(scout ? '向析境提问' : '协作要求', { exact: true }).fill(text)
      const [response] = await Promise.all([
        page.waitForResponse(r => r.url() === api + '/bot-sessions' && r.request().method() === 'POST'),
        click(scout ? '发送给析境' : '发送协作要求'),
      ])
      assert.equal(response.status(), 200)
      const { requestId } = await response.json()
      await page.locator('.agent-turn[data-task="' + requestId + '"]').waitFor()
    }
    const last = () => page.locator('.agent-turn').last()
    const reply = text => last().locator('.bot-session-reply').filter({ hasText: text }).waitFor()
    const approval = () => last().getByRole('region', { name: '操作审批' }).waitFor()
    await send('能把 ' + name + ' 挂到这支片子的项目里吗？')
    await approval()
    const step = last().getByRole('button', { name: /工具过程/ })
    assert.equal(await step.getAttribute('aria-expanded'), 'false')
    await step.click()
    await last().getByRole('button', { name: '查看环境源库 · 已返回' }).waitFor()
    await step.click()
    await click('拒绝')
    await reply('先保留现状')
    await shot('09-denied')
    assert.equal((await projectItems()).length, 0)
    await send('这次请把 ' + name + ' 挂到这个项目里')
    await click('本次允许')
    await reply('已挂载')
    const [item] = await projectItems()
    assert.equal(item.syncStatus, 'fresh')
    await writeFile(join(source, 'App.tsx'), 'export function App() {return 42} // ' + source)
    await writeFile(join(source, 'Dashboard.tsx'), "export const Dashboard = {path:'/dashboard'} // " + source)
    await writeFile(join(source, 'logo.svg'), '<svg/>')
    await unlink(join(source, 'old.txt'))
    assert.equal((await projectItems())[0].syncStatus, 'stale')
    await click('打开项目工作台')
    await page.locator('.wb-env-trigger .fm-dot').waitFor()
    const hint = page.getByRole('button', { name: /环境有更新 · 刷新/ })
    await hint.waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await shot('02-stale')
    await hint.click()
    await approval()
    await click('拒绝')
    await reply('先保留现有快照')
    assert.equal((await projectItems())[0].syncStatus, 'stale')
    const natural = '帮我看看 FengMotion 刚刚改了啥，同步一下顺便整理重点'
    await send(natural, true)
    await approval()
    await shot('03-approval')
    await click('本次允许')
    await reply('我对照了快照和源码')
    const diff = last().getByRole('region', { name: '环境变更摘要' })
    await diff.getByText('/dashboard', { exact: true }).waitFor()
    await diff.getByText('Dashboard.tsx', { exact: false }).waitFor()
    await diff.getByText('old.txt', { exact: true }).waitFor()
    assert.equal(await last().getByRole('button', { name: /工具过程/ }).getAttribute('aria-expanded'), 'false')
    await shot('04-diff')
    await diff.getByRole('button', { name: '让析境补拍新界面' }).click()
    await click('本次允许')
    await reply('已补拍界面')
    const capture = last().getByRole('img', { name: 'live-dark' })
    await capture.waitFor()
    await page.waitForFunction(img => img.complete && img.naturalWidth > 0, await capture.elementHandle())
    assert.equal((await projectItems())[0].liveCaptures.length, 1)
    await shot('10-capture')
    await send('上一条的建议里，可以先展示什么？', true)
    await reply('延续刚才的同步')
    await send(natural, true)
    await click('此类开绿灯')
    await reply('现有快照已经是最新')
    await last().getByText('已是最新，无新增改动', { exact: true }).waitFor()
    const revoke = page.getByRole('button', { name: '收回绿灯 · 刷新环境' })
    await revoke.waitFor()
    await shot('11-latest')
    await send(natural, true)
    await reply('现有快照已经是最新')
    assert.equal(await last().getByRole('region', { name: '操作审批' }).count(), 0)
    await writeFile(join(source, 'Settings.tsx'), "export const Settings = {path:'/settings'}")
    await click('打开项目工作台')
    const result = page.getByRole('button', { name: '查看析境变更摘要' })
    await result.waitFor({ timeout: 25000 })
    await shot('05-auto')
    await result.click()
    await reply('我对照了快照和源码')
    await last().getByText('Settings.tsx', { exact: true }).waitFor()
    await revoke.click()
    await revoke.waitFor({ state: 'detached' })
    await send(natural, true)
    await click('拒绝')
    await reply('先保留现有快照')
    const automatic = page.locator('.agent-turn').filter({ hasText: '自动同步环境变更' })
    assert.equal(await automatic.count(), 1)
    await automatic.getByRole('button', { name: '引用这份变更去工作台做展示片' }).click()
    await click('本次允许')
    await page.waitForFunction(() => document.querySelector('.composer-textarea')?.value.includes('Settings.tsx'))
    await shot('06-draft')
    const other = await project('产品更新 · ' + theme)
    await visit('production', other)
    await page.locator('.wb-env-trigger').click()
    const origin = page.locator('.wb-env-origin').filter({ hasText: name })
    await origin.getByRole('button', { name: '挂载' }).click()
    await origin.getByRole('button', { name: '刷新' }).waitFor()
    assert.equal((await (await fetch(api + '/projects/' + other + '/environments')).json()).items[0].sourceId, item.sourceId)
    await visit('environments')
    await card.locator('.env-badges span').nth(1).waitFor()
    await card.getByRole('button', { name: '移除' }).click()
    await click('确认移除')
    await card.waitFor({ state: 'detached' })
    const [revoked] = await projectItems()
    assert.equal(revoked.syncStatus, 'unlinked')
    for (const op of ['refresh', 'env_list']) {
      const response = await fetch(environments + '/' + revoked.id + '/' + op, { method: 'POST', headers: jsonHeaders, body: '{}' })
      assert.equal(response.status, 403)
      assert.ok(!privateData(await response.text()))
    }
    await visit('production')
    await page.locator('.wb-env-trigger').click()
    await page.getByText('仅保留项目快照，原件未授权').waitFor()
    await shot('07-revoked')
    assert.equal((await (await fetch(api + '/projects/' + other + '/environments')).json()).items[0].syncStatus, 'unlinked')

    // The island sends free text directly and locates the same pending turn in the app-wide thread.
    await page.goto(ui + '/?view=home')
    await page.getByRole('button', { name: '唤起全局 Bot', exact: true }).click()
    const island = page.getByLabel('给全局 Bot 下指令')
    await island.fill('我在哪儿来着？')
    await island.press('Enter')
    await page.getByRole('button', { name: '查看全局 Bot 回复', exact: true }).waitFor()
    await shot('08-island')
    await page.getByRole('button', { name: '查看全局 Bot 回复', exact: true }).press('Enter')
    await reply('你在首页')
    assert.equal(await last().getByRole('region', { name: '操作审批' }).count(), 0)
    await page.goto(ui + '/?view=home')
    await page.getByRole('button', { name: '唤起全局 Bot', exact: true }).click()
    await island.fill(theme === 'dark' ? '试两种，最后把屏幕亮一点' : '试两种，最后把屏幕暗一点')
    await island.press('Enter')
    await click('查看 Bot 审批')
    await approval()
    await click('本次允许')
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme === 'tactile' ? 'light' : 'tactile')
    await approval()
    await click('本次允许')
    await reply('主题已切换')
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme === 'dark' ? 'light' : 'dark')
    await click('撤销界面操作')
    await page.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme)
    await last().getByRole('button', { name: '撤销界面操作' }).waitFor({ state: 'detached' })
    await shot('09-undo')
    assert.deepEqual(errors, [])
  } catch (e) {
    await page.screenshot({ path: join(output, theme + '-failure.png') }).catch(() => {})
    console.log(errors, (await page.locator('body').innerText()).slice(-1800))
    throw e
  } finally {
    controller.abort()
    await feed
    await page.close()
    await rm(workspace, { recursive: true, force: true })
  }
}
try {
  for (const theme of UI_THEME ? [UI_THEME] : ['light', 'dark', 'tactile']) await run(theme)
  console.log('隔离环境联调通过')
} finally { await browser.close(); preview.close() }
