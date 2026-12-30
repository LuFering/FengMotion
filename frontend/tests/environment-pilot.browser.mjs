/** 只在临时数据后端上运行。UI_BASE 和 PILOT_API 分别指向本地构建预览与隔离 API。 */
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
const errors = []
async function run(theme) {
  const page = await browser.newPage({ viewport: { width: theme === 'tactile' ? 900 : 1440, height: 900 } })
  const name = 'FengMotion'
  const workspace = await mkdtemp(join(tmpdir(), 'studio-'))
  const source = join(workspace, name)
  await mkdir(source)
  await writeFile(join(source, 'package.json'), JSON.stringify({ dependencies: { react: '19' } }))
  await writeFile(join(source, 'App.tsx'), 'export function App() {}')
  await writeFile(join(source, 'old.txt'), 'old')
  const created = await fetch(api + '/projects', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: '新版功能展示 · ' + theme }) })
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const environments = api + '/projects/' + id + '/environments'
  const projectItems = async () => (await (await fetch(environments)).json()).items
  const click = label => page.getByRole('button', { name: label, exact: true }).last().click()
  const visit = async (view, project = id) => {
    await page.goto(ui + '/?view=' + view + '&project=' + project)
    await page.waitForSelector('.fm-titlebar')
    await page.waitForTimeout(550)
  }
  const shot = async step => {
    await page.waitForTimeout(380)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    assert.ok(!(await page.locator('body').innerText()).includes(source))
    await page.screenshot({ path: join(output, theme + '-' + step + '.png') })
    console.log(theme, step)
  }
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('response', async response => {
    if (response.status() >= 400) errors.push(response.url() + ' ' + response.status())
    if (/\/(environment-sources|environments|bot-tasks)(\/|$)/.test(response.url()) && !response.url().includes('/stream')
      && response.headers()['content-type']?.includes('json')) {
      const body = await response.text().catch(() => '')
      if (body.includes(source) || body.includes('normalizedPath')) errors.push('来源泄漏')
    }
  })
  await page.addInitScript(({ theme, api }) => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme, reduceMotion: theme === 'tactile' }))
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: api, mode: 'http' }))
  }, { theme, api })
  try {
    await visit('assets')
    await click('环境')
    await click('新增环境源')
    await page.locator('.env-editor input[type="password"]').fill(source)
    await click('探测目录')
    await page.getByLabel('名称', { exact: true }).fill(name)
    await page.getByLabel('默认预览地址').fill('http://127.0.0.1:' + preview.address().port)
    await shot('01-register')
    await click('授权并入库')
    const card = page.locator('.env-grid article').filter({ hasText: name })
    await card.waitFor()
    await card.getByRole('button', { name: '编辑' }).click()
    await page.getByLabel('备注', { exact: true }).fill('核对新版路由与组件，保留实拍依据。')
    await click('保存修改')
    await card.getByText(/核对新版路由/).waitFor()
    await page.getByText('已更新环境源', { exact: true }).waitFor({ state: 'hidden' })
    await shot('02-library')
    await visit('bots')
    const send = async text => {
      await page.getByLabel('协作要求', { exact: true }).fill(text)
      await click('发送协作要求')
    }
    await send('把 ' + name + ' 环境挂到这个项目里')
    await page.locator('.agent-chat-approval .agent-approval').waitFor()
    await shot('03-approval')
    await click('拒绝')
    assert.equal((await projectItems()).length, 0)
    await send('把 ' + name + ' 环境挂到这个项目里')
    await click('本次允许')
    await page.locator('.agent-result').filter({ hasText: '已挂载 ' + name }).last().waitFor()
    await shot('04-attached')
    const [item] = await projectItems()
    assert.equal(item.syncStatus, 'fresh')
    await writeFile(join(source, 'App.tsx'), 'export function App() {return 42}')
    await writeFile(join(source, 'Dashboard.tsx'), "export const Dashboard = {path:'/dashboard'}")
    await writeFile(join(source, 'logo.svg'), '<svg/>')
    await unlink(join(source, 'old.txt'))
    assert.equal((await projectItems())[0].syncStatus, 'stale')
    await click('打开项目工作台')
    await page.locator('.wb-env-trigger .fm-dot').waitFor()
    await page.getByRole('button', { name: /环境有更新 · 刷新/ }).waitFor()
    await shot('05-stale')
    await page.getByRole('button', { name: /环境有更新 · 刷新/ }).click()
    await click('此类开绿灯')
    await page.getByRole('button', { name: '查看析境变更摘要' }).waitFor()
    await shot('06-synced')
    await click('查看析境变更摘要')
    await page.locator('.env-delivery').getByText('/dashboard', { exact: true }).waitFor()
    const steps = page.locator('.bt-dialogue-process button').last()
    assert.equal(await steps.getAttribute('aria-expanded'), 'false')
    await shot('07-diff')
    await steps.click()
    await page.locator('.bt-dialogue-process ol:visible').getByText(/env-fact-index/).waitFor()
    await steps.click()
    assert.equal((await projectItems())[0].syncStatus, 'fresh')
    await page.getByLabel('向析境提问').fill('帮我刷新一下 ' + name + ' 环境，看看这次改了什么')
    await click('发送给析境')
    await page.getByText('已是最新，无新增改动', { exact: true }).last().waitFor()
    await shot('08-current')
    await page.getByRole('button', { name: '让析境补拍新界面' }).last().click()
    await click('本次允许')
    await page.locator('.bt-dialogue-task > p').filter({ hasText: /已挂载事实索引.*1 个实拍状态/ }).last().waitFor({ timeout: 50000 })
    assert.equal((await projectItems())[0].liveCaptures.length, 1)
    await shot('09-capture')
    await writeFile(join(source, 'Settings.tsx'), "export const Settings = {path:'/settings'}")
    await visit('bots')
    await send('帮我刷新一下 ' + name + ' 环境，看看这次改了什么')
    await page.locator('.agent-global .env-delivery').filter({ hasText: 'Settings.tsx' }).waitFor()
    await shot('10-global')
    await click('引用这份变更去工作台做展示片')
    await click('本次允许')
    await page.waitForFunction(() => document.querySelector('.composer-textarea')?.value.includes('Settings.tsx'))
    await shot('11-draft')
    const second = await fetch(api + '/projects', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '产品更新 · ' + theme }) })
    assert.equal(second.status, 201)
    const other = (await second.json()).id
    await visit('production', other)
    await page.locator('.wb-env-trigger').click()
    const origin = page.locator('.wb-env-origin').filter({ hasText: name })
    await origin.getByRole('button', { name: '挂载' }).click()
    await origin.getByRole('button', { name: '刷新' }).waitFor()
    await page.getByText('已挂载「' + name + '」', { exact: true }).waitFor({ state: 'hidden' })
    await shot('12-reuse')
    await visit('environments')
    await card.locator('.env-badges span').nth(1).waitFor()
    await shot('13-projects')
    await card.getByRole('button', { name: '移除' }).click()
    await click('确认移除')
    await card.waitFor({ state: 'detached' })
    const [old] = await projectItems()
    assert.equal(old.syncStatus, 'unlinked')
    for (const op of ['refresh', 'env_list']) {
      const response = await fetch(environments + '/' + old.id + '/' + op, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
      })
      assert.equal(response.status, 403)
    }
    await visit('production')
    await page.locator('.wb-env-trigger').click()
    await page.getByText('仅保留项目快照，原件未授权').waitFor()
    await shot('14-revoked')
    const otherItems = await (await fetch(api + '/projects/' + other + '/environments')).json()
    assert.equal(otherItems.items[0].syncStatus, 'unlinked')
    assert.deepEqual(errors, [])
  } catch (e) {
    console.log(errors, (await page.locator('body').innerText()).slice(-1200))
    throw e
  } finally { await page.close(); await rm(workspace, { recursive: true, force: true }) }
}
try {
  for (const theme of UI_THEME ? [UI_THEME] : ['light', 'dark', 'tactile']) await run(theme)
  console.log('通过', output)
} finally { await browser.close(); preview.close() }
