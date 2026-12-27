/**
 * 工作台第三轮联调回归（制作过程、插话转排队、待确认提问卡、实时预览启动失败与服务断开/引擎未就绪恢复）。
 * 全部拦截写请求与长任务，不产生真实模型调用或出片费用。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { deflateSync } from 'node:zlib'

const { chromium } = createRequire(import.meta.url)('playwright')
const origin = process.env.UI_URL || 'http://127.0.0.1:5173'
const output = process.env.UI_SHOTS || '/tmp/fm-wb-round3'
await mkdir(output, { recursive: true })

// 生成一张合法的 640×360 16:9 暖色调渐层过程样图 PNG（无外部依赖）
function makeSamplePng(width, height) {
  const crcTable = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    crcTable[i] = c >>> 0
  }
  const chunk = (type, data) => {
    const t = Buffer.from(type)
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
    const body = Buffer.concat([t, data])
    let crc = 0xffffffff
    for (const b of body) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8)
    const cbuf = Buffer.alloc(4); cbuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0)
    return Buffer.concat([len, body, cbuf])
  }
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) {
    const row = y * (width * 3 + 1)
    raw[row] = 0
    for (let x = 0; x < width; x++) {
      const p = row + 1 + x * 3
      const fx = x / width
      const fy = y / height
      raw[p] = Math.round(42 + fx * 155 + (1 - fy) * 30)
      raw[p + 1] = Math.round(32 + fx * 110 + (1 - fy) * 35)
      raw[p + 2] = Math.round(36 + (1 - fx) * 48 + fy * 16)
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
const SAMPLE_PNG = makeSamplePng(640, 360)

const now = new Date().toISOString()
const baseProject = {
  id: 'r3', name: '第三轮联调项目', tagline: '', stage: 'draft', genomeId: null,
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
  coverUrl: null, rootPath: '/tmp/r3', createdAt: now, updatedAt: now, durationMs: 0,
  targetDurationMs: 15000, etag: 'etag-r3',
  settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 15000, genomeId: null },
}
const baseSession = { id: 'r3-sess', projectId: 'r3', createdAt: now, updatedAt: now, messageCount: 2, title: '第三轮联调' }

const browser = await chromium.launch()

async function runScenario(name, setup, verify) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(15000)
  await page.addInitScript(() => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: 'light' }))
  })
  const state = await setup(page)
  await page.goto(`${origin}/?view=production&project=r3&session=r3-sess`, { waitUntil: 'networkidle', timeout: 60000 })
  await verify(page, state)
  await page.waitForTimeout(350)
  await page.screenshot({ path: resolve(output, `${name}.png`) })
  assert.deepEqual(errors, [], `scenario ${name} had page errors: ${errors.join('; ')}`)
  await page.close()
}

try {
  // 场景 1：制作中（运行状态行 + 过程画面 + 停止 + 插话未送达明确转为排队）
  await runScenario('running-progress', async (page) => {
    let steerCalls = 0
    let cancelCalls = 0
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const req = route.request()
      const path = new URL(req.url()).pathname
      const send = json => route.fulfill({ json })
      if (path === '/api/projects') return send({ items: [baseProject] })
      if (path === '/api/projects/r3') return send(baseProject)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
      if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
      if (path.endsWith('/chat-sessions')) return send({ items: [baseSession] })
      if (path.endsWith('/messages')) return send({ items: [{ id: 'u-1', role: 'user', text: '做一支 15 秒清晨咖啡馆短片', sessionId: 'r3-sess', createdAt: now }] })
      if (path.endsWith('/steer')) { steerCalls += 1; return send({ delivered: false }) }
      if (path.endsWith('/cancel')) { cancelCalls += 1; return send({ requestId: 'job-r3', state: 'cancelling', queued: false, createdAt: now, startedAt: now }) }
      if (path.includes('/progress-frame')) return route.fulfill({ status: 200, contentType: 'image/png', body: SAMPLE_PNG })
      if (path.endsWith('/creation-jobs')) {
        return send([{
          requestId: 'job-r3', projectId: 'r3', sessionId: 'r3-sess', userMessageId: 'u-1',
          state: 'running', phase: 'editing', queued: false, createdAt: now, startedAt: now,
          narration: '正在绘制第一幕暖光吧台镜头',
          progressFrame: { pass: 1, frame: 'hero.png', updatedAt: now, etag: 'pf-1', label: '首幕样图', key: 'root__hero.png' },
          progressFrames: [{ pass: 1, frame: 'hero.png', updatedAt: now, etag: 'pf-1', label: '首幕样图', key: 'root__hero.png' }],
        }])
      }
      if (path.endsWith('/workflow/creation')) return send({ state: 'running', requestId: 'job-r3', sessionId: 'r3-sess', userMessageId: 'u-1', updatedAt: now })
      if (path.endsWith('/workflow')) return send({ initialized: true, toolAvailable: true })
      if (path.endsWith('/workflow/film')) return send({ ready: false })
      if (path.endsWith('/scene')) return send({ projectId: 'r3', initialized: false, version: 0 })
      if (path.endsWith('/scene/versions')) return send([])
      if (path.endsWith('/source/state')) return send({ projectId: 'r3', version: 0, dirty: false, sourceHash: 'files=0;sha256=empty', status: 'unrendered' })
      if (path.endsWith('/tracks')) return send({ tracks: [] })
      if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
      if (path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
      return send({ items: [] })
    })
    return { getSteerCalls: () => steerCalls, getCancelCalls: () => cancelCalls }
  }, async (page, state) => {
    await page.getByText('最新 · 首幕样图').waitFor()
    await page.getByRole('button', { name: '停止', exact: true }).first().waitFor()
    const field = page.locator('textarea:visible').first()
    await field.fill('顺便把字幕调大一号')
    await page.getByRole('button', { name: '立即插话', exact: true }).click()
    await page.locator('.fm-toast[data-placement="top-center"]').getByText(/插话未直接送达，已转为排队发送/).waitFor()
    assert.equal(await page.locator('.fw-mon-notice').count(), 0)
    await page.locator('.cv3-queue-card').getByText('顺便把字幕调大一号').waitFor()
    assert.equal(state.getSteerCalls(), 1)
  })

  // 场景 2：AI 发起待确认提问卡 → 画面显示明确提问标题与「去回答」按钮，右侧渲染真实交互表单
  await runScenario('awaiting-question', async (page) => {
    const formJson = JSON.stringify({
      questions: [{ id: 'style', label: '希望哪种画面质感？', type: 'radio', options: ['胶片暖调', '极简清爽'] }],
    })
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const path = new URL(route.request().url()).pathname
      const send = json => route.fulfill({ json })
      if (path === '/api/projects') return send({ items: [baseProject] })
      if (path === '/api/projects/r3') return send(baseProject)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
      if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
      if (path.endsWith('/chat-sessions')) return send({ items: [baseSession] })
      if (path.endsWith('/messages')) {
        return send({
          items: [
            { id: 'u-1', role: 'user', text: '帮我做一个咖啡品牌开场', sessionId: 'r3-sess', createdAt: now },
            { id: 'a-1', role: 'assistant', text: `制作前先确认方向：\n<question-form id="q-style" title="确认画面质感与色调">${formJson}</question-form>`, taskId: 'u-1', sessionId: 'r3-sess', createdAt: now },
          ],
        })
      }
      if (path.endsWith('/creation-jobs')) return send([])
      if (path.endsWith('/workflow/creation')) return send({ state: 'awaiting_info', requestId: 'job-q', sessionId: 'r3-sess', userMessageId: 'u-1', updatedAt: now })
      if (path.endsWith('/workflow')) return send({ initialized: true, toolAvailable: true })
      if (path.endsWith('/workflow/film')) return send({ ready: false })
      if (path.endsWith('/scene')) return send({ projectId: 'r3', initialized: false, version: 0 })
      if (path.endsWith('/scene/versions')) return send([])
      if (path.endsWith('/source/state')) return send({ projectId: 'r3', version: 0, dirty: false, sourceHash: 'files=0;sha256=empty', status: 'unrendered' })
      if (path.endsWith('/tracks')) return send({ tracks: [] })
      if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
      if (path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
      return send({ items: [] })
    })
    return {}
  }, async (page) => {
    await page.getByRole('heading', { name: '确认画面质感与色调' }).waitFor()
    await page.locator('[data-question-form-interactive="true"]').waitFor()
    await page.getByRole('button', { name: '去回答', exact: true }).click()
    await page.getByRole('radio', { name: '胶片暖调' }).click()
    await page.waitForTimeout(250)
    assert.equal(await page.getByRole('button', { name: '回到最新' }).count(), 0, '未溢出滚动时不应显示回到最新')
  })

  // 场景 3：已有工作稿（无成片）但实时预览启动失败 → 显式恢复界面（「重启预览」+「直接生成成片」），不退回空项目
  await runScenario('live-preview-failed-no-film', async (page) => {
    let previewStarts = 0
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const path = new URL(route.request().url()).pathname
      const send = json => route.fulfill({ json })
      if (path === '/api/projects') return send({ items: [baseProject] })
      if (path === '/api/projects/r3') return send(baseProject)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
      if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
      if (path.endsWith('/chat-sessions')) return send({ items: [baseSession] })
      if (path.endsWith('/messages')) return send({ items: [{ id: 'u-1', role: 'user', text: '做一支开场片', sessionId: 'r3-sess', createdAt: now }] })
      if (path.includes('/live-preview')) {
        previewStarts += 1
        return route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: '预览端口启动失败（模拟）' } } })
      }
      if (path.endsWith('/workflow')) return send({ initialized: true, toolAvailable: true })
      if (path.endsWith('/workflow/film')) return send({ ready: true })
      if (path.endsWith('/scene')) return send({ projectId: 'r3', initialized: true, version: 0 })
      if (path.endsWith('/scene/versions')) return send([])
      if (path.endsWith('/source/state')) return send({ projectId: 'r3', version: 0, dirty: true, sourceHash: 'files=2;sha256=abcdef', status: 'dirty' })
      if (path.endsWith('/tracks')) return send({ tracks: [] })
      if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
      if (path.endsWith('/creation-jobs') || path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
      return send({ items: [] })
    })
    return { getPreviewStarts: () => previewStarts }
  }, async (page, state) => {
    await page.getByRole('heading', { name: '实时预览启动失败' }).waitFor()
    assert.equal(await page.getByText('等待首版画面').count(), 0)
    const before = state.getPreviewStarts()
    await page.getByRole('button', { name: '重启预览', exact: true }).click()
    await page.waitForTimeout(400)
    assert.ok(state.getPreviewStarts() > before, '点击重启预览应重新请求 live-preview')
    await page.getByRole('button', { name: '直接生成成片', exact: true }).waitFor()
  })

  // 场景 4：服务断开 / 读取失败 + 引擎未就绪 → 显式恢复与「前往设置」，绝不伪装成空项目
  await runScenario('offline-and-engine-recovery', async (page) => {
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const path = new URL(route.request().url()).pathname
      const send = json => route.fulfill({ json })
      if (path === '/api/projects') return send({ items: [baseProject] })
      if (path === '/api/projects/r3') return send(baseProject)
      if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'unavailable' }] })
      if (path.endsWith('/chat-sessions')) return send({ items: [baseSession] })
      if (path.endsWith('/messages')) return route.fulfill({ status: 503, json: { error: { code: 'agent_unavailable', message: '本机服务暂时不可用' } } })
      if (path.endsWith('/scene/versions')) return route.fulfill({ status: 503, json: { error: { code: 'internal_error', message: '版本历史服务不可用' } } })
      if (path.endsWith('/preview-image-capability')) return route.abort('connectionrefused')
      if (path.endsWith('/workflow')) return send({ initialized: false, toolAvailable: false })
      if (path.endsWith('/workflow/film')) return send({ ready: false })
      if (path.endsWith('/scene')) return send({ projectId: 'r3', initialized: false, version: 0 })
      if (path.endsWith('/source/state')) return send({ projectId: 'r3', version: 0, dirty: false, sourceHash: 'files=0;sha256=empty', status: 'unrendered' })
      if (path.endsWith('/tracks')) return send({ tracks: [] })
      if (path.endsWith('/capabilities')) return send({ agent: { available: false }, remotionEditor: { available: false } })
      if (path.endsWith('/creation-jobs') || path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
      return send({ items: [] })
    })
    return {}
  }, async (page) => {
    await page.getByRole('heading', { name: '连不上本地服务' }).waitFor()
    await page.getByRole('button', { name: '重新连接', exact: true }).waitFor()
    const engineToast = page.locator('.fm-toast[data-placement="bottom-right"]')
    await engineToast.getByText(/AI 引擎尚未就绪/).waitFor()
    await engineToast.getByRole('button', { name: '前往设置', exact: true }).waitFor()
    const composer = page.locator('.fw-compose')
    const checkClearance = async () => {
      const [notice, input] = await Promise.all([engineToast.boundingBox(), composer.boundingBox()])
      assert.ok(notice && input && notice.y >= 0 && notice.y + notice.height <= input.y - 4, '通知应在完整输入区上方留出空隙')
    }
    await checkClearance()
    await page.screenshot({ path: resolve(output, 'engine-wide.png') })
    await page.setViewportSize({ width: 860, height: 740 })
    await page.waitForTimeout(350)
    if (!await composer.isVisible()) await page.getByRole('button', { name: '显示控制台', exact: true }).click()
    await composer.waitFor()
    await page.waitForTimeout(250)
    await checkClearance()
    await page.screenshot({ path: resolve(output, 'engine-narrow.png') })
    await engineToast.getByRole('button', { name: '前往设置', exact: true }).click()
    await page.getByRole('dialog', { name: '设置', exact: true }).waitFor()
    await page.getByRole('button', { name: '关闭设置', exact: true }).click()
    await engineToast.waitFor({ state: 'hidden' })
    const tab = page.getByRole('tab', { name: '对话', exact: true })
    await tab.focus()
    await page.keyboard.press('Control+b')
    await page.getByRole('button', { name: '收起导航栏' }).waitFor()
    await page.locator('.hm-sheet-viewport[inert]').waitFor({ state: 'attached' })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '展开导航栏' }).waitFor()
    await tab.waitFor()
    assert.ok(await tab.evaluate(el => el === document.activeElement), '收起导航后焦点应回到下层控制台')
    assert.equal(await page.getByRole('tooltip', { name: '对话' }).count(), 0)
    assert.equal(await page.locator('.fw-compose').getByText(/AI 引擎尚未就绪/).count(), 0, '引擎未就绪通知不得塞进对话区')
    assert.equal(await page.getByText('等待首版画面').count(), 0)
    assert.equal(await page.getByText('工作稿将在这里预览').count(), 0)
  })

  console.log('工作台第三轮联调（过程/插话转排队/待确认提问卡/预览故障恢复/断连与引擎未就绪）全部通过')
} finally {
  await browser.close()
}
