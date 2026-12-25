// 显式在线验收。只对空的本地隔离服务运行，会创建测试项目并实际调用所选模型。
// FENGMOTION_API_BASE=.../api node tests/harness-live.browser.mjs --live codex gpt-6.3-astra medium
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const [, , flag, ...cases] = process.argv
assert(flag === '--live' && cases.length && cases.length % 3 === 0, '用法：--live <引擎 ID> <模型 ID> <强度>，可重复三元组')
const { origin, hostname, protocol, pathname } = new URL(process.env.FENGMOTION_API_BASE)
assert(protocol === 'http:' && hostname === '127.0.0.1' && pathname === '/api', '请指定本机隔离后端的 /api 地址')
const dist = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
assert(existsSync(join(dist, 'index.html')), '请先执行 npm run build')
const brands = new Map([['dsh-sdk', 'DeepSeek Harness'], ['codex', 'Codex'], ['claude', 'Claude Code'], ['opencode', 'OpenCode']])
const labels = new Map([['low', '低'], ['medium', '中'], ['high', '高'], ['xhigh', '极高'], ['max', '最高'], ['ultra', '超强'], ['persistent', '持续']])
const shots = process.env.UI_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

async function api(path) {
  const response = await fetch(origin + '/api' + path, { signal: AbortSignal.timeout(70000), redirect: 'error' })
  assert(response.ok, path + ' HTTP ' + response.status)
  return response.json()
}

assert.equal((await api('/projects')).items.length, 0, '请使用新建的空隔离库，防止向日常项目写入测试数据')
const engines = (await api('/harnesses')).items
const { chromium } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()

async function verify(harness, model, reasoningEffort, index) {
  assert(brands.has(harness), '未知测试引擎')
  const descriptor = engines.find(item => item.id === harness)
  assert.equal(descriptor?.status, 'available', harness + ' ' + (descriptor?.reasonCode || '未就绪'))
  assert(!descriptor.stale)
  const models = (await api('/harnesses/' + harness + '/models')).items
  const entry = models.find(item => item.id === model)
  assert(entry, harness + ' 目录中没有所选模型')
  if (entry.reasoningEfforts) assert(entry.reasoningEfforts.includes(reasoningEffort), '目录不支持该强度')
  const selected = { harness, model, reasoningEffort }
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(45000)
  const posts = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, index + '-' + harness + '-' + name + '.png') })
  }
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
  try {
    await page.route('**/*', route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return route.abort()
      if (url.pathname.startsWith('/api/')) {
        if (req.method() === 'POST' && url.pathname.endsWith('/creation-jobs')) posts.push(req.postDataJSON())
        return route.continue()
      }
      const file = join(dist, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname))
      return file.startsWith(dist + sep) && existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404 })
    })
    await page.addInitScript(() => localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ mode: 'http', baseUrl: location.origin + '/api' })))
    await page.goto(origin + '/?view=home', { waitUntil: 'domcontentloaded' })
    await page.locator('.hf-harness-seg:not([data-checking])').waitFor()
    await page.locator('.hf-harness').click()
    await page.getByRole('listbox', { name: '引擎', exact: true }).getByText(brands.get(harness), { exact: true }).click()
    const escapedId = await page.evaluate(id => CSS.escape(id), model)
    const row = page.locator('.hf-hp-model[data-model-id=' + escapedId + ']')
    await row.waitFor()
    if (await row.getAttribute('aria-selected') !== 'true') await row.click()
    const group = page.getByRole('radiogroup', { name: '思考强度' })
    await group.getByRole('radio', { name: labels.get(reasoningEffort) ?? reasoningEffort, exact: true }).click()
    assert.deepEqual(await read(), selected)
    await capture('picker')
    await page.keyboard.press('Escape')
    await page.reload({ waitUntil: 'domcontentloaded' })
    const marker = 'FMCHECK-' + randomBytes(4).toString('hex')
    await page.locator('.hf-composer textarea').fill('连通性检查，只需文字回复，不要制作影片、读写文件、调用工具、联网或委派。请仅回复 ' + marker)
    assert.deepEqual(await read(), selected)
    const [response] = await Promise.all([
      page.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname.endsWith('/creation-jobs'), { timeout: 75000 }),
      page.locator('button.hf-send').click(),
    ])
    assert.equal(response.status(), 202)
    assert.equal(posts.length, 1)
    const [post] = posts
    for (const [key, value] of Object.entries(selected)) assert.equal(post[key], value, key)
    const jobUrl = new URL(response.url()).pathname.slice('/api'.length) + '/' + encodeURIComponent(post.requestId)
    let job
    const deadline = Date.now() + 180000
    do {
      job = await api(jobUrl)
      if (!['running', 'queued', 'pending', 'accepted'].includes(job.state)) break
      await delay(1000)
    } while (Date.now() < deadline)
    assert.deepEqual(job.selection, selected)
    assert.equal(job.state, 'awaiting_info', '检查只应生成文字答复')
    assert.equal(job.result?.reply?.trim(), marker, '作业答复应为本轮标记')
    const history = await api('/chat-sessions/' + encodeURIComponent(post.sessionId) + '/messages')
    const replies = history.items.filter(m => m.role === 'assistant')
    assert.equal(replies.length, 1)
    assert.equal(replies[0].text.trim(), marker)
    const actual = replies[0].diagnostics?.find(d => d.kind === 'selection')?.detail
    if (harness === 'dsh-sdk' || harness === 'opencode') {
      assert(actual?.includes(model) && actual.endsWith(' · ' + reasoningEffort), '协议回读与请求不一致')
    }
    await page.getByText(marker, { exact: true }).first().waitFor()
    await capture('response')
    assert.equal(posts.length, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', harness, models.length, model, reasoningEffort, response.status(), job.state, marker, actual ?? '')
  } catch (error) {
    await capture('failure')
    throw error
  } finally {
    await page.close()
  }
}

try {
  // 每项独立创建项目和浏览器上下文。失败保留现场，不重发已提交的请求。
  const failures = []
  for (let i = 0; i < cases.length; i += 3) {
    const args = cases.slice(i, i + 3)
    try {
      await verify(...args, i / 3 + 1)
    } catch (error) {
      console.error('FAIL', ...args, error.message)
      failures.push(error)
    }
  }
  if (failures.length) throw new AggregateError(failures, '有真实回合未通过')
} finally {
  await browser.close()
}
