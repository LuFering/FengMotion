// 显式在线验收。新回合只允许空的本地隔离库。--resume-film 仅接回证据中已受理的项目。
// FENGMOTION_API_BASE=.../api node tests/harness-live.browser.mjs --live codex gpt-6.3-astra medium
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const [, , flag, ...cases] = process.argv
const resume = flag === '--resume-film'
const film = flag === '--live-film' || resume
assert((film || flag === '--live') && cases.length && cases.length % 3 === 0, '用法：--live、--live-film 或 --resume-film <引擎 ID> <模型 ID> <强度>，可重复三元组')
const { origin: backend, hostname, protocol, pathname } = new URL(process.env.FENGMOTION_API_BASE)
assert(protocol === 'http:' && hostname === '127.0.0.1' && pathname === '/api', '请指定本机隔离后端的 /api 地址')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
assert(existsSync(join(dist, 'index.html')), '请先执行 npm run build')
const brands = new Map([['dsh-sdk', 'DeepSeek Harness'], ['codex', 'Codex'], ['claude', 'Claude Code'], ['opencode', 'OpenCode']])
const labels = new Map([['low', '低'], ['medium', '中'], ['high', '高'], ['xhigh', '极高'], ['max', '最高'], ['ultra', '超强'], ['persistent', '持续']])
const shots = process.env.UI_SHOTS
if (film) {
  assert(shots, '出片验收请指定 UI_SHOTS 证据目录')
  for (let i = 0; i < cases.length; i += 3) {
    assert(brands.has(cases[i]))
    assert.equal(existsSync(join(shots, cases[i] + '-evidence.json')), resume,
      resume ? '接回时请指定原始证据目录' : '请使用新的出片证据目录')
  }
  assert.equal(new Set(cases.filter((_, i) => i % 3 === 0)).size, cases.length / 3, '每个引擎仅创建一个出片项目')
}
if (shots) mkdirSync(shots, { recursive: true })

async function api(path) {
  const response = await fetch(backend + '/api' + path, { signal: AbortSignal.timeout(70000), redirect: 'error' })
  assert(response.ok, path + ' HTTP ' + response.status)
  return response.json()
}

const projects = (await api('/projects')).items
if (!resume) assert.equal(projects.length, 0, '请使用新建的空隔离库，防止向日常项目写入测试数据')
const engines = resume ? [] : (await api('/harnesses')).items
const { chromium } = createRequire(import.meta.url)('playwright')
const browser = await chromium.launch()

// 主文档需经真实回环连接加载。用 route.fulfill 合成页面时，Chromium 会拦下跨端口的本机预览 iframe。
async function serveBuild() {
  const { preview } = await import('vite')
  return preview({
    configFile: false, root: dist, build: { outDir: dist }, logLevel: 'error',
    preview: {
      host: '127.0.0.1', port: 0, cors: false,
      proxy: {
        '/api/': {
          target: backend, changeOrigin: true, headers: { origin: backend },
          bypass(req) {
            if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host) return false
          },
        },
      },
    },
  })
}

async function checkCatalog({ harness, model, reasoningEffort }) {
  const descriptor = engines.find(item => item.id === harness)
  assert.equal(descriptor?.status, 'available', harness + ' ' + (descriptor?.reasonCode || '未就绪'))
  assert(!descriptor.stale)
  const models = (await api('/harnesses/' + harness + '/models')).items
  const entry = models.find(item => item.id === model)
  assert(entry, harness + ' 目录中没有所选模型')
  if (entry.reasoningEfforts) assert(entry.reasoningEfforts.includes(reasoningEffort), '目录不支持该强度')
  return models.length
}

async function verify(origin, harness, model, reasoningEffort, index) {
  assert(brands.has(harness), '未知测试引擎')
  const selected = { harness, model, reasoningEffort }
  const previous = resume ? JSON.parse(readFileSync(join(shots, harness + '-evidence.json'), 'utf8')) : null
  if (resume) {
    assert.deepEqual(previous.selected, selected)
    assert(projects.some(p => previous.project === '/projects/' + p.id), '隔离库与原始证据不匹配')
  }
  const modelCount = resume ? null : await checkCatalog(selected)
  const page = await browser.newPage({ viewport: { width: 1360, height: 860 }, reducedMotion: 'reduce', serviceWorkers: 'block' })
  page.setDefaultTimeout(45000)
  const posts = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  const capture = async name => {
    if (shots) await page.screenshot({ path: join(shots, index + '-' + harness + '-' + name + '.png') })
  }
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
  try {
    const renderPosts = [], previews = new Set()
    await page.route('**/*', async route => {
      const req = route.request()
      const url = new URL(req.url())
      if (url.origin !== origin) return film && previews.has(url.origin) ? route.continue() : route.abort()
      if (url.pathname.startsWith('/api/')) {
        if (film && ['GET', 'POST'].includes(req.method()) && url.pathname.endsWith('/live-preview')) {
          const response = await route.fetch({ timeout: 90000, maxRedirects: 0 })
          if (response.ok()) {
            const status = await response.json()
            if (status.url) {
              const live = new URL(status.url)
              assert(live.hostname === '127.0.0.1' && live.protocol === 'http:' && live.port)
              previews.add(live.origin)
            }
          }
          return route.fulfill({ response })
        }
        if (req.method() === 'POST' && url.pathname.endsWith('/render-jobs')) {
          renderPosts.push(req.postDataJSON())
          if (!film || previous?.renderRequest || renderPosts.length > 1) return route.abort()
          if (resume && url.pathname !== '/api' + previous.project + '/render-jobs') return route.abort()
        }
        if (req.method() === 'POST' && url.pathname.endsWith('/creation-jobs')) {
          posts.push(req.postDataJSON())
          if (resume || posts.length > 1) return route.abort()
        }
      }
      return route.continue()
    })
    await page.addInitScript(checkFilm => {
      if (window !== top) return
      localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ mode: 'http', baseUrl: location.origin + '/api' }))
      if (!checkFilm) return
      window.previewEvidence = { frames: 0 }
      window.addEventListener('message', ({data, source, origin}) => {
        const iframe = document.querySelector('.fw-live-frame')
        if (data?.fm !== 'live' || source !== iframe?.contentWindow || origin !== new URL(iframe.src).origin) return
        if (data.type === 'ready') window.previewEvidence = {origin, meta:data.composition, frames:0, frame:data.frame}
        if (data.type === 'frame') { window.previewEvidence.frame = data.frame; window.previewEvidence.frames++ }
      })
    }, film)
    const runFilm = async () => {
      const { verifyFilm } = await import('./harness-film.mjs')
      const stage = await verifyFilm({
        selected, previous, page, api, read, capture, origin, backend, shots, posts, renderPosts, previews, errors,
        checkSelection,
      })
      console.log('PASS', stage, harness, model, reasoningEffort)
    }
    if (resume) return await runFilm()
    await page.goto(origin + '/?view=home', { waitUntil: 'domcontentloaded' })
    await page.locator('.hf-harness-seg:not([data-checking])').waitFor()
    await page.locator('.hf-harness').click()
    await page.getByRole('listbox', { name: '引擎', exact: true }).getByText(brands.get(harness), { exact: true }).click()
    const escapedId = await page.evaluate(id => CSS.escape(id), model)
    const row = page.locator('.hf-hp-model[data-model-id=' + escapedId + ']')
    await row.waitFor()
    if (await row.getAttribute('aria-selected') !== 'true') await row.click()
    const group = page.getByRole('radiogroup', { name: '思考强度' })
    const effort = group.getByRole('radio', { name: labels.get(reasoningEffort) ?? reasoningEffort, exact: true })
    const retry = page.locator('.hf-hp-drawer').getByRole('button', { name: '重试' })
    await effort.or(retry).waitFor()
    if (await retry.isVisible()) {
      console.warn('参数读取失败，仅重试一次参数查询', harness, model)
      await retry.click()
    }
    await effort.click()
    assert.deepEqual(await read(), selected)
    await capture('picker')
    await page.keyboard.press('Escape')
    await page.reload({ waitUntil: 'domcontentloaded' })
    if (film) return await runFilm()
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
    const actual = checkSelection(selected, replies[0])
    await page.getByText(marker, { exact: true }).first().waitFor()
    await capture('response')
    assert.equal(posts.length, 1)
    assert.deepEqual(errors, [])
    console.log('PASS', harness, modelCount, model, reasoningEffort, response.status(), job.state, marker, actual ?? '')
  } catch (error) {
    await capture('failure')
    throw error
  } finally {
    await page.close()
  }
}

function checkSelection({ harness, model, reasoningEffort }, reply) {
  const actual = reply.diagnostics?.find(d => d.kind === 'selection')?.detail
  if (harness === 'dsh-sdk' || harness === 'opencode') {
    const parts = actual?.split(' · ') ?? []
    assert.equal(parts.at(-1), reasoningEffort, '协议回读的强度不一致')
    const id = parts.at(-2)
    // DSH 目录是裸模型 ID，协议可带路由提供商前缀。OpenCode 目录已含提供商。
    assert(id === model || (harness === 'dsh-sdk' && id?.endsWith('/' + model)), '协议回读的模型不一致')
  }
  return actual
}

let ui
try {
  ui = await serveBuild()
  const origin = new URL(ui.resolvedUrls.local[0]).origin
  // 每项独立创建项目和浏览器上下文。失败保留现场，不重发已提交的请求。
  const failures = []
  for (let i = 0; i < cases.length; i += 3) {
    const args = cases.slice(i, i + 3)
    try {
      await verify(origin, ...args, i / 3 + 1)
    } catch (error) {
      console.error('FAIL', ...args, error.message)
      failures.push(error)
    }
  }
  if (failures.length) throw new AggregateError(failures, '有真实回合未通过')
} finally {
  await browser.close()
  await ui?.close()
}
