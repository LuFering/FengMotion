#!/usr/bin/env node
/**
 * 技能步骤画布 · 真实 React hook 的异步交错测试（进 `node --test` 的常规集合）。
 *
 * 为什么不是单元测试：要验证的东西几乎全是「真实组件 + 真实 hook 在真实浏览器里的时序」——
 * 双击闸门、丢回执后不换身份、切项目时迟到响应、串行轮询。纯函数测不到。
 *
 * 通过 Vite 在内存中构建夹具，Playwright 仅加载拦截返回的页面和资源，不开启端口。
 * 挂载真实 SourceSkillWorkflowEditor 与 useSourceSkillWorkflow，仅替换 fetch 模拟台账。
 */
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const origin = 'http://127.0.0.1:5197'
const entry = 'tests/source-skill-workflow.harness.html'
const URL_BASE = origin + '/' + entry
const fixture = new Map()
let browser
let skipReason = ''
try {
  const { chromium } = createRequire(import.meta.url)('playwright')
  browser = await chromium.launch({ headless: true })
} catch (error) {
  skipReason = '没有可用的 Playwright Chromium，跳过浏览器测试。' + String(error).slice(0, 120)
}

before(async () => {
  if (skipReason) return
  const { build } = await import('vite')
  const bundle = await build({
    root,
    publicDir: false,
    logLevel: 'warn',
    build: { write: false, rolldownOptions: { input: root + entry } },
  })
  for (const file of bundle.output) {
    const contentType = file.type === 'chunk' ? 'text/javascript'
      : file.fileName.endsWith('.css') ? 'text/css'
        : file.fileName.endsWith('.html') ? 'text/html' : 'application/octet-stream'
    fixture.set('/' + file.fileName, { contentType, body: file.type === 'chunk' ? file.code : Buffer.from(file.source) })
  }
})

after(async () => { await browser?.close() })

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 打开一个干净的页面；ledger 由测试给出 */
async function open(opts = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    const file = url.origin === origin ? fixture.get(url.pathname) : null
    return file ? route.fulfill(file) : route.abort()
  })
  /* 先设好台账再挂载：GET 一回来就是本场景的状态 */
  if (opts.ledger) {
    await page.addInitScript((seed) => { localStorage.setItem('ssw-seed', JSON.stringify(seed)) }, opts.ledger)
  }
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify({ harness: 'codex', model: 'm-1', reasoningEffort: 'high' }))
  })
  page.on('console', (message) => { if (message.type() === 'error') console.error('[page]', message.text().slice(0, 300)) })
  page.__errors = errors
  await page.goto(URL_BASE, { waitUntil: 'networkidle' })
  assert.deepEqual(errors, [])
  await page.waitForFunction(() => !!window.__ssw && !!document.querySelector('.ssw-card'), null, { timeout: 3000 })
  await page.locator('.ssw-card').first().click()
  await sleep(200)
  if (!opts.keepLog) await page.evaluate(() => { window.__ssw.log.length = 0 })
  return page
}

const hookCall = (page, method, ...args) => page.evaluate(({ method, args }) => window.__hook[method](...args), { method, args })
const hookView = (page) => page.evaluate(() => window.__hook.view)
const log = (page) => page.evaluate(() => window.__ssw.log.map(({ method, path, body }) => ({ method, path, body })))
const stored = (page) => page.evaluate(() => JSON.parse(sessionStorage.getItem('fengmotion:source-skill-request:v1') ?? '{}'))

describe('技能步骤画布 · 真实 hook 异步交错', { skip: skipReason || false }, () => {
  test('连点两次只发一次 run；请求体带当前引擎选择与 expectedRevision', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.evaluate(() => { window.__ssw.behavior.runDelayMs = 150 })
    /* 同一帧连续两次（busy 的 React 状态此时还没刷新，必须靠 ref 闸门） */
    await page.evaluate(() => { window.__hook.act('start', 's1', '做一支 30 秒竖屏短片'); window.__hook.act('start', 's1', '做一支 30 秒竖屏短片') })
    await sleep(400)
    const runs = (await log(page)).filter((entry) => entry.path.endsWith('/run'))
    assert.equal(runs.length, 1, `只允许一次 run，实际 ${runs.length}`)
    assert.equal(runs[0].body.expectedRevision, 5)
    assert.equal(runs[0].body.integrationRevision, 2)
    assert.equal(runs[0].body.harness, 'codex')
    assert.equal(runs[0].body.model, 'm-1')
    assert.equal(runs[0].body.instruction, '做一支 30 秒竖屏短片')
    assert.match(runs[0].body.requestId, /^[0-9a-f-]{36}$/)
    const view = await hookView(page)
    assert.equal(view.steps[0].status, 'running')
    await page.close()
  })

  test('首步必须有需求；后续步骤留空用默认指令', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await hookCall(page, 'act', 'start', 's1', '   ')
    await sleep(100)
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0, '首步空需求不发 run')
    assert.match(await page.evaluate(() => window.__hook.notice?.text ?? ''), /请先说明制作需求，或上传参考素材/)

    const completed = await page.evaluate(() => { const steps = window.__ssw.ledger.steps.map((s) => (s.id === 's1' ? { ...s, status: 'completed' } : s)); window.__ssw.ledger.steps = steps; return steps[0].status })
    await hookCall(page, 'refresh')
    await sleep(150)
    /* 先确认 hook 看到的新状态（已完成的 s1），否则 act 会因为「按顺序来」被挡下 */
    assert.match(completed, /completed/)
    await page.waitForFunction(() => window.__hook.view.steps[0]?.status === 'completed')
    await hookCall(page, 'act', 'start', 's2')
    await sleep(200)
    const runs = (await log(page)).filter((entry) => entry.path.endsWith('/run'))
    assert.equal(runs.length, 1)
    assert.equal(runs[0].body.instruction, '继续下一步', '后续步骤不必每步手写')
    await page.close()
  })

  test('前序步骤全部手动跳过时，首次制作仍需要真实需求', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'completed', skippedReason: '无参考片' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await hookCall(page, 'act', 'start', 's2', '')
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0)
    await hookCall(page, 'act', 'start', 's2', '海上月升')
    const runs = (await log(page)).filter((entry) => entry.path.endsWith('/run'))
    assert.deepEqual(runs.map((entry) => entry.body.instruction), ['海上月升'])
    await page.close()
  })

  test('丢回执：按同一 requestId 接回，不换 UUID；重试沿用保存的 payload', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    /* 第一次 run：服务已受理，回执丢掉 */
    await page.evaluate(() => { window.__ssw.behavior.dropRunReceipt = 1 })
    const running = hookCall(page, 'act', 'start', 's1', '做一个音乐视频')
    await sleep(300)
    const runs1 = (await log(page)).filter((entry) => entry.path.endsWith('/run'))
    assert.equal(runs1.length, 1)
    const firstId = runs1[0].body.requestId
    /* 丢回执后：界面给出「结果未知、按原请求接回」的提示，并最终用同一身份接回 */
    assert.match(await page.evaluate(() => window.__hook.notice?.text ?? ''), /还没确认|已按原请求接回|没有重发/)
    await running
    await sleep(200)
    const view = await hookView(page)
    assert.equal(view.steps[0].requestId, firstId, '接回后状态就是原来那条运行')
    // 接回已受理的任务后，用户再点开始也不能产生第二次 run。
    await hookCall(page, 'act', 'start', 's1', '改一点')
    const runs2 = (await log(page)).filter(entry => entry.path.endsWith('/run'))
    assert.equal(runs2.length, 1)
    assert.equal(Object.keys(await stored(page)).length, 0, '明确接回后清除待确认身份')
    await page.close()
  })

  test('前置未完成不许跳步', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await hookCall(page, 'act', 'start', 's3', '跳过前面的')
    await sleep(150)
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0)
    assert.match(await page.evaluate(() => window.__hook.notice?.text ?? ''), /前一步还没完成/)
    await page.close()
  })

  test('运行中刷新只 GET（不发 run）；轮询串行不覆盖新结果', async () => {
    const page = await open({
      ledger: { activeRequestId: 'r-1', steps: [{ id: 's1', status: 'running', requestId: 'r-1' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.evaluate(() => { window.__ssw.log.length = 0 })
    await sleep(4000)
    const entries = await log(page)
    assert.ok(entries.length >= 1)
    assert.ok(entries.every((entry) => entry.method === 'GET'), '运行中只有 GET')
    await page.close()
  })

  test('切项目：迟到的旧响应不写进新项目；请求身份不删除', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.evaluate(() => {
      window.__ssw.other = { projectId: 'p2', workflowId: 'wf1', skillId: 'skill1', integrationRevision: 2, revision: 9, activeRequestId: null, canRender: false, steps: [{ id: 's1', title: 't', instruction: 'i', sourceRef: 's', checkpoint: false, outputs: [], status: 'pending', requestId: null, artifacts: [], message: null }] }
    })
    /* 先给 p2 建一条未确认身份，模拟「结果未知」 */
    await page.evaluate(() => {
      sessionStorage.setItem('fengmotion:source-skill-request:v1', JSON.stringify({
        'p2|wf1|skill1|2|s1|run': { requestId: '11111111-1111-4111-8111-111111111111', projectId: 'p2', workflowId: 'wf1', skillId: 'skill1', integrationRevision: 2, stepId: 's1', action: 'run', instruction: 'x', expectedRevision: 7, engine: {}, createdAt: 'now' },
      }))
    })
    /* p1 的 GET 故意慢：切走之后才回来 */
    await page.evaluate(() => { window.__ssw.behavior.holdNextRead = true })
    const first = hookCall(page, 'refresh')
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseRead)
    await page.evaluate(() => window.__setProject('p2'))
    await page.waitForFunction(() => window.__hook.view.identity?.projectId === 'p2')
    await page.evaluate(() => window.__ssw.behavior.releaseRead())
    await first
    const view = await hookView(page)
    assert.equal(view.identity?.projectId, 'p2', '显示的是新项目')
    const saved = await stored(page)
    assert.ok(saved['p2|wf1|skill1|2|s1|run'], '切项目不删除未确认的请求身份')
    await page.close()
  })

  test('同一项目两次手动刷新，较早的读取晚到不能覆盖新版本', async () => {
    const page = await open()
    await page.evaluate(() => { window.__ssw.behavior.holdNextRead = true })
    const first = hookCall(page, 'refresh')
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseRead)
    await page.evaluate(() => { window.__ssw.ledger.revision = 11 })
    await hookCall(page, 'refresh')
    await page.waitForFunction(() => window.__hook.view.revision === 11)
    await page.evaluate(() => window.__ssw.behavior.releaseRead())
    await first
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal((await hookView(page)).revision, 11)
    await page.close()
  })

  test('切项目后迟到的 run 不丢原请求身份、不清空新项目意见、不让新项目继续忙碌', async () => {
    const page = await open()
    await page.evaluate(() => {
      window.__ssw.other = { ...window.__ssw.ledger, projectId: 'p2', revision: 9 }
      window.__ssw.behavior.holdNextRun = true
      sessionStorage.setItem('fengmotion:source-skill-draft:p2:wf1:skill1:2:s1', '另一个项目的意见')
    })
    const first = hookCall(page, 'act', 'start', 's1', '一封寄往冬天的信')
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseRun)
    await page.evaluate(() => window.__setProject('p2'))
    await page.waitForFunction(() => window.__hook.view.identity?.projectId === 'p2')
    await page.evaluate(() => window.__ssw.behavior.releaseRun())
    await first
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.ok((await stored(page))['p1|wf1|skill1|2|s1|run'])
    assert.equal(await page.evaluate(() => window.__hook.draft), '另一个项目的意见')
    assert.equal(await page.evaluate(() => window.__hook.busy), null)
    await page.close()
  })

  test('空文案失败后读取到 404，原错误清除且不会自动提交', async () => {
    const page = await open()
    await page.evaluate(() => { window.__ssw.behavior.getStatus = 503 })
    await hookCall(page, 'refresh')
    await page.waitForFunction(() => window.__hook.view.error !== null && !window.__hook.loading)
    const failure = (await hookView(page)).error
    assert.ok(failure?.trim())
    await page.evaluate(() => { window.__ssw.behavior.getStatus = 404 })
    await hookCall(page, 'refresh')
    await page.waitForFunction(() => !window.__hook.loading && !window.__hook.view.connected)
    assert.notEqual((await hookView(page)).error, failure)
    assert.ok((await log(page)).every(item => item.method === 'GET'))
    await page.close()
  })

  test('提交后的新意见与新增附件保留，原请求只能清理已发送的输入', async () => {
    const page = await open()
    await page.evaluate(() => {
      window.__ssw.behavior.holdNextRun = true
      window.__hook.setDraft('雨夜漫游')
      window.__hook.addReferences([{ id: 'ref-1', role: 'context', label: '雨', kind: 'upload', fileId: 'f-1' }])
    })
    await page.waitForFunction(() => window.__hook.references.length === 1 && window.__hook.draft === '雨夜漫游')
    const first = hookCall(page, 'act', 'start', 's1', '雨夜漫游')
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseRun)
    await page.evaluate(() => {
      window.__hook.setDraft('加一点镜头光晕')
      window.__hook.addReferences([{ id: 'ref-2', role: 'context', label: '灯', kind: 'upload', fileId: 'f-2' }])
      window.__ssw.behavior.releaseRun()
    })
    await first
    await page.waitForFunction(() => !window.__hook.busy)
    assert.equal(await page.evaluate(() => window.__hook.draft), '加一点镜头光晕')
    assert.equal(await page.evaluate(() => sessionStorage.getItem('fengmotion:source-skill-draft:p1:wf1:skill1:2:s1')), '加一点镜头光晕')
    assert.deepEqual(await page.evaluate(() => window.__hook.references.map(item => item.id)), ['ref-2'])
    await page.close()
  })

  test('提交成功后清理已发送的会话草稿，刷新不会误恢复', async () => {
    const page = await open()
    await hookCall(page, 'setDraft', '四季轮转')
    await page.waitForFunction(() => window.__hook.draft === '四季轮转')
    await hookCall(page, 'act', 'start', 's1', '四季轮转')
    await page.waitForFunction(() => !window.__hook.busy && !window.__hook.draft)
    assert.equal(await page.evaluate(() => sessionStorage.getItem('fengmotion:source-skill-draft:p1:wf1:skill1:2:s1')), null)
    await page.close()
  })

  test('修改工作流名称时按 Escape 取消，组合输入期间不会提交', async () => {
    const page = await open()
    const name = page.getByRole('textbox', { name: '工作流名称' })
    const original = await name.inputValue()
    await name.fill('未确认的名称')
    await name.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    assert.equal(await name.evaluate(input => input === document.activeElement), true)
    await name.press('Escape')
    assert.equal(await name.inputValue(), original)
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    assert.equal(await name.inputValue(), original)
    assert.ok((await log(page)).every(item => item.method === 'GET'))
    await page.close()
  })

  test('取消：GET 一直失败时不能说「已停止」；明确终态才说', async () => {
    const page = await open({
      ledger: { activeRequestId: 'r-1', steps: [{ id: 's1', status: 'running', requestId: 'r-1' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.evaluate(() => { window.__ssw.behavior.getFailures = 100 })
    const running = page.evaluate(() => window.__hook.cancelRunning())
    await sleep(300)
    assert.doesNotMatch(await page.evaluate(() => window.__hook.notice?.text ?? ''), /已停止制作/)
    await page.evaluate(() => { window.__ssw.behavior.getFailures = 0; Object.assign(window.__ssw.ledger, { activeRequestId: null, steps: window.__ssw.ledger.steps.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled' } : s)) }) })
    await running
    await sleep(2600)
    assert.match(await page.evaluate(() => window.__hook.notice?.text ?? ''), /已停止制作/)
    await page.close()
  })

  test('项目绑定保存后才读取步骤，不需手动刷新', async () => {
    const page = await open({ ledger: { binding: null }, keepLog: true })
    const reads = async () => (await log(page)).filter((entry) => entry.path.endsWith('/skill-workflow'))
    assert.equal((await reads()).length, 0)
    await page.evaluate(() => window.__bind())
    await page.waitForFunction(() => document.querySelector('.ssw-draft textarea') && !document.querySelector('.ssw-hint[data-warn]'))
    assert.equal((await reads()).length, 1)
    assert.equal(await page.getByRole('button', { name: '开始这一步' }).isEnabled(), true)
    await page.close()
  })

  test('来源不可用 / 接入版本不一致：不启用开始', async () => {
    const page = await open({
      ledger: { binding: { available: false, unavailableReason: '源技能已停用' }, steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.locator('.ssw-card').first().click()
    await sleep(400)
    const start = page.getByRole('button', { name: '开始这一步' })
    assert.ok(await start.count() > 0, '按钮仍在，只是禁用并说明原因')
    assert.ok(await start.isDisabled())
    assert.match(await page.locator('.ssw-hint[data-warn]').first().innerText(), /源技能不可用|重新应用/)
    await page.close()
  })

  test('读取还没回来时不能开始（不拿 revision 0 发 expectedRevision）', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    /* 让下一次 GET 一直失败：hook 处于「还没拿到记录」 */
    await page.evaluate(() => { window.__ssw.behavior.getFailures = 1000; window.__ssw.log.length = 0 })
    /* 重新挂载，模拟首屏 GET 未回来 */
    await page.evaluate(() => window.__setProject('p9'))
    await sleep(150)
    await hookCall(page, 'act', 'start', 's1', '现在就开始')
    await sleep(150)
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0, '未连接时绝不发 run')
    await page.close()
  })

  test('画布可读：默认按 3 列折行，卡片文字不被缩成针尖；有适配/当前步骤控件', async () => {
    const page = await open({ ledger: { steps: Array.from({ length: 15 }, (_, i) => ({ id: `s${i + 1}`, status: 'pending' })) } })
    await sleep(600)
    assert.equal(await page.locator('.ssw-card').count(), 15, '15 步就是 15 张卡')
    const fontPx = await page.locator('.ssw-card-title').first().evaluate((el) => {
      const node = el.getBoundingClientRect()
      return { width: node.width, size: parseFloat(getComputedStyle(el).fontSize) }
    })
    assert.ok(fontPx.size >= 12 && fontPx.width > 100, `卡片文字应可读，实际 ${JSON.stringify(fontPx)}`)
    await page.getByRole('button', { name: '适配' }).click()
    assert.equal(await page.getByRole('button', { name: /当前步骤/ }).count(), 1)
    await page.getByRole('button', { name: '定位当前步骤', exact: true }).click()
    await sleep(300)
    /* 没有出片条件时不出现工作台按钮 */
    assert.equal(await page.getByRole('button', { name: '去工作台出片' }).count(), 0)
    await page.close()
  })

  test('无成果先看要求，窄窗单列给详情留位，只有详情提交', async () => {
    const page = await open({})
    assert.equal(await page.getByRole('tab', { name: '步骤要求' }).getAttribute('aria-selected'), 'true')
    assert.equal(await page.locator('.ssw-card-window').count(), 0)
    assert.equal(await page.getByText('开始这一步', { exact: true }).count(), 1)
    assert.equal(await page.getByText('填写需求', { exact: true }).count(), 1)
    for (const theme of ['light', 'dark', 'tactile']) {
      await page.evaluate(theme => document.documentElement.dataset.theme = theme, theme)
      for (const width of [1440, 760]) {
        await page.setViewportSize({ width, height: width === 760 ? 720 : 900 })
        await sleep(420)
        if (process.env.UI_SHOTS) await page.screenshot({ path: process.env.UI_SHOTS + '/steps-' + width + '-' + theme + '.png' })
        const { cards, panel } = await page.evaluate(() => ({
          cards: [...document.querySelectorAll('.ssw-card')].map(el => el.getBoundingClientRect().toJSON()),
          panel: document.querySelector('.ssw-panel').getBoundingClientRect().left,
        }))
        assert.ok(cards.every(card => card.left >= 0 && card.right <= panel + 1), JSON.stringify({ width, cards, panel }))
        if (width === 760) assert.ok(cards.every(card => Math.abs(card.x - cards[0].x) < 1))
      }
    }
    assert.equal((await log(page)).filter(entry => entry.path.endsWith('/run')).length, 0)
    await page.close()
  })

  test('草稿与附件按步骤隔离；切换步骤与刷新保留未发内容', async () => {
    const page = await open({
      ledger: {
        steps: [
          { id: 's1', status: 'completed', artifacts: [{ path: 'out/plan.json', sha256: 'a'.repeat(64), sizeBytes: 12 }] },
          { id: 's2', status: 'pending' },
          { id: 's3', status: 'pending' },
        ],
      },
    })
    const draft = page.locator('.ssw-draft textarea')
    await draft.fill('第一步未发送的重做要求')
    await page.locator('.ssw-card').nth(1).click()
    await sleep(120)
    assert.equal(await draft.inputValue(), '', '第二步不继承第一步的草稿')
    await draft.fill('第二步补充要求')
    await page.locator('.ssw-card').first().click()
    await sleep(120)
    assert.equal(await draft.inputValue(), '第一步未发送的重做要求', '切回第一步保留原草稿')

    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!document.querySelector('.ssw-card'))
    await page.locator('.ssw-card').first().click()
    await page.waitForFunction(() => !!document.querySelector('.ssw-draft textarea'))
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '第一步未发送的重做要求', '刷新后保留未发送要求')
    await page.locator('.ssw-card').nth(1).click()
    await sleep(120)
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '第二步补充要求', '刷新后第二步草稿也不串步')
    await page.close()
  })

  test('迟到上传只回填出发步骤，不串到后来切换的步骤', async () => {
    const page = await open({
      ledger: {
        steps: [
          { id: 's1', status: 'completed', artifacts: [{ path: 'out/plan.json', sha256: 'a'.repeat(64), sizeBytes: 12 }] },
          { id: 's2', status: 'pending' },
          { id: 's3', status: 'pending' },
        ],
      },
    })
    await page.evaluate(() => { window.__ssw.behavior.holdNextUpload = true })
    await page.locator('.ssw-actions input[type=file]').setInputFiles({
      name: 'voice.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('audio'),
    })
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseUpload)
    await page.locator('.ssw-card').nth(1).click()
    await sleep(120)
    assert.equal(await page.locator('.ssw-upload-chip').count(), 0)
    await page.evaluate(() => window.__ssw.behavior.releaseUpload?.())
    await page.waitForFunction(() => {
      const raw = sessionStorage.getItem('fengmotion:source-skill-references:p1:wf1:skill1:2:s1')
      return !!raw && raw.includes('voice.mp3')
    })
    assert.equal(await page.locator('.ssw-upload-chip').count(), 0, '迟到附件不回填当前查看的第二步')
    await page.locator('.ssw-card').first().click()
    await page.waitForFunction(() => document.querySelectorAll('.ssw-upload-chip').length === 1)
    assert.match(await page.locator('.ssw-upload-chip').innerText(), /voice\.mp3/)
    await page.close()
  })

  test('409 明确拒绝保留草稿与附件，刷新后仍可继续', async () => {
    const page = await open({
      ledger: { steps: [{ id: 's1', status: 'pending' }, { id: 's2', status: 'pending' }, { id: 's3', status: 'pending' }] },
    })
    await page.evaluate(() => { window.__ssw.behavior.runStatus = 409 })
    await page.locator('.ssw-draft textarea').fill('被 409 挡住的要求')
    await page.locator('.ssw-actions input[type=file]').setInputFiles({
      name: 'brief.md', mimeType: 'text/markdown', buffer: Buffer.from('# brief'),
    })
    await page.waitForFunction(() => document.querySelectorAll('.ssw-upload-chip').length === 1)
    await page.getByRole('button', { name: '开始这一步' }).click()
    await page.waitForFunction(() => /已经变化/.test(document.querySelector('.ssw-alert')?.textContent ?? ''))
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '被 409 挡住的要求')
    assert.match(await page.locator('.ssw-upload-chip').innerText(), /brief\.md/)

    await page.reload({ waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!document.querySelector('.ssw-card'))
    await page.locator('.ssw-card').first().click()
    await page.waitForFunction(() => !!document.querySelector('.ssw-draft textarea'))
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '被 409 挡住的要求')
    await page.waitForFunction(() => document.querySelectorAll('.ssw-upload-chip').length === 1)
    assert.match(await page.locator('.ssw-upload-chip').innerText(), /brief\.md/)
    await page.close()
  })

  test('提交期间切步骤：只清理已发出步骤的内容，新步骤草稿与附件保留', async () => {
    const page = await open({
      ledger: {
        steps: [
          { id: 's1', status: 'completed', artifacts: [{ path: 'out/plan.json', sha256: 'a'.repeat(64), sizeBytes: 12 }] },
          { id: 's2', status: 'pending' },
          { id: 's3', status: 'pending' },
        ],
      },
    })
    const draft = page.locator('.ssw-draft textarea')
    await draft.fill('第一步将发出')
    await page.locator('.ssw-actions input[type=file]').setInputFiles({
      name: 'voice.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('audio'),
    })
    await page.waitForFunction(() => document.querySelectorAll('.ssw-upload-chip').length === 1)
    await page.locator('.ssw-card').nth(1).click()
    await sleep(120)
    await draft.fill('第二步未发出要求')
    await page.locator('.ssw-actions input[type=file]').setInputFiles({
      name: 'notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# notes'),
    })
    await page.waitForFunction(() => document.querySelectorAll('.ssw-upload-chip').length === 1)
    await page.locator('.ssw-card').first().click()
    await sleep(120)
    await page.evaluate(() => { window.__ssw.behavior.holdNextRun = true })
    await page.getByRole('button', { name: '确认重做' }).click()
    await page.waitForFunction(() => !!window.__ssw.behavior.releaseRun)
    await page.locator('.ssw-card').nth(1).click()
    await sleep(120)
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '第二步未发出要求')
    await page.evaluate(() => window.__ssw.behavior.releaseRun?.())
    await page.waitForFunction(() => {
      const s1Draft = sessionStorage.getItem('fengmotion:source-skill-draft:p1:wf1:skill1:2:s1')
      const s1Refs = sessionStorage.getItem('fengmotion:source-skill-references:p1:wf1:skill1:2:s1')
      const s2Draft = sessionStorage.getItem('fengmotion:source-skill-draft:p1:wf1:skill1:2:s2')
      const s2Refs = sessionStorage.getItem('fengmotion:source-skill-references:p1:wf1:skill1:2:s2')
      return !s1Draft && !s1Refs && s2Draft === '第二步未发出要求' && !!s2Refs && s2Refs.includes('notes.md')
    })
    assert.equal(await page.locator('.ssw-draft textarea').inputValue(), '第二步未发出要求')
    assert.match(await page.locator('.ssw-upload-chip').innerText(), /notes\.md/)
    await page.close()
  })

  test('顶部只定位当前步骤；重做前列出后续步骤与会失效的成果', async () => {
    const page = await open({
      ledger: {
        steps: [
          { id: 's1', status: 'completed', artifacts: [{ path: 'out/plan.json', sha256: 'a'.repeat(64), sizeBytes: 12 }] },
          { id: 's2', status: 'completed', artifacts: [{ path: 'out/shot.png', sha256: 'b'.repeat(64), sizeBytes: 34 }] },
          { id: 's3', status: 'pending' },
        ],
      },
    })
    assert.equal(await page.getByRole('button', { name: /开始制作|继续流程/ }).count(), 0)
    const topLocate = page.getByRole('button', { name: '定位当前步骤' })
    assert.equal(await topLocate.count(), 1)
    await topLocate.click()
    await sleep(120)
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0, '顶部按钮只定位不提交')
    assert.match(await page.locator('.ssw-panel-num').innerText(), /第 3 \/ 3 步/)

    await page.locator('.ssw-card').first().click()
    await sleep(120)
    const impact = page.locator('.ssw-rerun-impact')
    assert.match(await impact.innerText(), /第 2 步/)
    assert.match(await impact.innerText(), /shot\.png/, '重做前列出将失效的成果')
    assert.equal(await page.getByRole('button', { name: '确认重做' }).count(), 0)
    await page.getByRole('button', { name: '重做这一步' }).click()
    assert.equal(await page.getByRole('button', { name: '确认重做' }).count(), 1)
    assert.equal((await log(page)).filter((entry) => entry.path.endsWith('/run')).length, 0, '确认前不提交')

    await page.locator('.ssw-draft textarea').fill('重新做第一步')
    await page.getByRole('button', { name: '确认重做' }).click()
    await page.waitForFunction(() => window.__ssw.log.some((entry) => entry.path.endsWith('/run')))
    const runs = (await log(page)).filter((entry) => entry.path.endsWith('/run'))
    assert.equal(runs.length, 1)
    assert.equal(runs[0].body.stepId, 's1')
    assert.equal(runs[0].body.instruction, '重新做第一步')
    await page.close()
  })

  test('canRender 后「去工作台出片」只走 onOpenWorkbench，不显示审看操作', async () => {
    const page = await open({
      ledger: { canRender: true, steps: [{ id: 's1', status: 'completed' }, { id: 's2', status: 'completed' }, { id: 's3', status: 'completed' }] },
    })
    await page.getByRole('button', { name: '去工作台出片' }).click()
    assert.equal(await page.evaluate(() => window.__workbench), 1)
    await page.locator('.ssw-card').nth(1).click()
    assert.equal(await page.getByText(/提出修改|确认并继续|确认这一步|确认点/).count(), 0)
    assert.equal((await log(page)).filter(entry => /\/(confirm|run)$/.test(entry.path)).length, 0)
    await page.close()
  })
})
