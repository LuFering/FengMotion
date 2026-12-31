/**
 * 工作台第四轮联调回归（时间线、版本列表与未出片恢复提醒、双版本对比、版本下载与项目要求抽屉）。
 * 全部拦截写请求与长任务，使用仓库内真实轻量 MP4 驱动播放器与下载校验。
 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const origin = process.env.UI_URL || 'http://127.0.0.1:5173'
const output = process.env.UI_SHOTS || '/tmp/fm-wb-round4'
await mkdir(output, { recursive: true })

const videoV1 = await readFile(resolve('public/fx-style-previews/ascii-crt.mp4'))
const videoV2 = await readFile(resolve('public/fx-style-previews/swiss-motion.mp4'))

const now = new Date().toISOString()
const project = {
  id: 'r4', name: '第四轮联调项目', tagline: '', stage: 'editing', genomeId: null,
  counts: { scenes: 2, doneScenes: 0, storyboardSegments: 0, compositions: 1, timelineClips: 2 },
  coverUrl: null, rootPath: '/tmp/r4', createdAt: now, updatedAt: now, durationMs: 6000,
  targetDurationMs: 6000, etag: 'etag-r4',
  settings: { width: 1280, height: 720, fps: 30, targetDurationMs: 6000, genomeId: null },
}
const session = { id: 'r4-sess', projectId: 'r4', createdAt: now, updatedAt: now, messageCount: 2, title: '第四轮联调' }

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(15000)

let v2Poster, versionsOffline = false
const posterReads = []
let renderReads = 0
let renderWrites = 0
let previewUrl = null
let filmOffline = true
let currentVersion = 2
let dirtyWorktree = true
let restoreCalls = []
const versionsData = [
  {
    version: 2,
    createdAt: '2026-12-24T10:10:00Z',
    prompt: '加强瑞士排版动效与暖色过渡',
    editSummary: '加强瑞士排版动效',
    artifactPath: 'renders/v2.mp4',
    source: 'create',
    film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'snap-2', output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } },
  },
  {
    version: 1,
    createdAt: '2026-12-24T09:30:00Z',
    prompt: '初版极客终端风格开场',
    editSummary: '初版终端风格',
    artifactPath: 'renders/v1.mp4',
    source: 'create',
    film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'snap-1', output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } },
  },
]

try {
  await page.addInitScript(() => {
    window.fengmotion = { onOpenProject(handler) {
      window.openFromNotification = handler
      return () => { delete window.openFromNotification }
    } }
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: 'light' }))
    // 模拟媒体先于工作台挂载完成加载，时间线仍应从当前视频恢复时长。
    for (const event of ['loadedmetadata', 'loadeddata']) {
      document.addEventListener(event, e => {
        if (e.target instanceof HTMLVideoElement && e.target.matches('.fw-stage-media')) e.stopImmediatePropagation()
      }, true)
    }
  })
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const req = route.request()
    const urlObj = new URL(req.url())
    const path = urlObj.pathname
    const send = json => route.fulfill({ json })

    if (path.endsWith('/render-jobs') && req.method() === 'POST') renderWrites++
    if (path.endsWith('/render-jobs/resuming')) {
      renderReads++
      return send({ projectId: 'r4', requestId: 'resuming', state: 'running', progressPercent: 63, createdAt: now })
    }
    if (path === '/api/projects') return send({ items: [project] })
    if (path === '/api/projects/r4') return send(project)
    if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
    if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
    if (path.endsWith('/chat-sessions')) return send({ items: [session] })
    if (path.endsWith('/messages')) {
      return send({
        items: [
          { id: 'u-1', role: 'user', text: '做一支 6 秒几何动效开场', sessionId: 'r4-sess', createdAt: '2026-12-24T09:30:00Z' },
          { id: 'a-1', role: 'assistant', text: '已生成 v2 成片，包含瑞士风格主标题与转场。', taskId: 'u-1', render: { state: 'rendered', version: 2, artifactPath: 'renders/v2.mp4' }, sessionId: 'r4-sess', createdAt: '2026-12-24T10:10:00Z' },
        ],
      })
    }
    if (path.endsWith('/poster')) {
      posterReads.push(Number(urlObj.searchParams.get('version')))
      if (urlObj.searchParams.get('version') === '2' && v2Poster) {
        return route.fulfill({ contentType: 'image/webp', body: v2Poster })
      }
      return route.fulfill({ status: 404, body: '' })
    }
    if (path.endsWith('/artifacts/content')) {
      const p = urlObj.searchParams.get('path') || ''
      if (p === 'prompt.original.md') {
        return route.fulfill({ status: 200, contentType: 'text/markdown; charset=utf-8', body: '做一支 6 秒几何动效开场，突出节奏感与现代排版。' })
      }
      if (p === 'corrections.md') {
        return route.fulfill({
          status: 200,
          contentType: 'text/markdown; charset=utf-8',
          body: '## 2026-12-24T10:05:00Z\n<!-- fengmotion-request:req-1 -->\n用户原话：把主标题配色改成暖琥珀色调，转场更利落。\n',
        })
      }
      if (filmOffline && p.includes('v2.mp4') && req.resourceType() === 'media') {
        return route.fulfill({ contentType: 'video/mp4', body: Buffer.from('truncated') })
      }
      const body = p.includes('v1.mp4') ? videoV1 : videoV2
      return route.fulfill({ status: 200, contentType: 'video/mp4', body })
    }
    if (path.endsWith('/scene/versions/1/restore') && req.method() === 'POST') {
      const body = req.postDataJSON() ?? {}
      restoreCalls.push(body)
      currentVersion = 3
      dirtyWorktree = false
      const restored = {
        version: 3, fromVersion: 1, createdAt: now, prompt: '初版极客终端风格开场',
        editSummary: '恢复自 v1', artifactPath: 'renders/v1.mp4', source: 'restore',
        film: versionsData[1].film,
      }
      versionsData.unshift(restored)
      return send(restored)
    }
    if (path.endsWith('/scene/versions')) {
      if (versionsOffline) return route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
      return send({ items: versionsData })
    }
    if (path.endsWith('/scene')) {
      return send({
        projectId: 'r4', initialized: true, version: currentVersion,
        film: currentVersion === 2 ? versionsData[0].film : versionsData[0].film,
        artifactPath: currentVersion === 2 ? 'renders/v2.mp4' : 'renders/v1.mp4',
      })
    }
    if (path.endsWith('/source/state')) {
      return send({
        projectId: 'r4', version: currentVersion, dirty: dirtyWorktree,
        sourceHash: 'files=3;sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        renderedSourceHash: dirtyWorktree
          ? 'files=3;sha256=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
          : 'files=3;sha256=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        status: dirtyWorktree ? 'dirty' : 'clean',
      })
    }
    if (path.includes('/live-preview')) {
      if (previewUrl) return send({ projectId: 'r4', status: 'ready', url: previewUrl })
      return route.fulfill({ status: 500, json: { error: { code: 'internal_error', message: '本地预览端口占用（模拟回看成片）' } } })
    }
    if (path.endsWith('/timeline')) {
      return send({
        schemaVersion: 2,
        fps: 30,
        durationSeconds: 6,
        sourceHash: 'files=3;sha256=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        detail: 'sequences',
        tracks: [
          {
            id: 't-scene', name: '场景层 1', category: 'scene',
            clips: [
              { id: 'c1', name: '主标题入场', kind: 'shape', start: 0, duration: 3 },
              { id: 'c2', name: '品牌收尾', kind: 'shape', start: 3, duration: 3 },
            ],
          },
        ],
      })
    }
    if (path.endsWith('/workflow')) {
      return send({
        initialized: true, toolAvailable: true,
        originalPrompt: '做一支 6 秒几何动效开场，突出节奏感与现代排版。',
        corrections: [
          { requestId: 'req-1', text: '把主标题配色改成暖琥珀色调，转场更利落。', at: '2026-12-24T10:05:00Z' },
        ],
      })
    }
    if (path.endsWith('/workflow/film')) return send({ ready: true })
    if (path.endsWith('/workflow/preview-image-capability')) {
      return send({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
    }
    if (path.endsWith('/tracks')) return send({ tracks: [] })
    if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
    if (path.endsWith('/creation-jobs') || path.endsWith('/skill-films') || path.endsWith('/render-jobs') || path.endsWith('/local-documents')) return send([])
    return send({ items: [] })
  })

  await page.goto(`${origin}/?view=production&project=r4&session=r4-sess`, { waitUntil: 'networkidle', timeout: 60000 })

  // 1. 有成片 v2 且工作稿有未出片改动 + 实时预览失败 → 顶栏单行不堆叠、不再弹右下角全局通知；改为画面内下沿状态条（圆点+文字+「重启预览」）
  const liveBar = page.locator('.fw-live-fallback')
  await liveBar.getByText('实时预览启动失败').waitFor({ timeout: 45000 })
  await liveBar.getByText(/当前回看 成片 v2（未包含最新工作稿改动）/).waitFor()
  await liveBar.getByRole('button', { name: '重启预览', exact: true }).waitFor()
  // 同版视频报错后换了元素，重试时播放状态、音量与整片循环都应跟随新视频。
  const retryMedia = page.getByRole('button', { name: '重新加载预览', exact: true })
  await retryMedia.waitFor()
  filmOffline = false
  await retryMedia.click()
  await page.locator('.wb-tl[data-preview="film"][aria-disabled="false"]').waitFor()
  const control = name => page.getByRole('button', { name, exact: true })
  await control('播放').click()
  await control('暂停').click()
  await control('播放').waitFor()
  await control('静音').click()
  await control('取消静音').click()
  await control('静音').waitFor()
  const film = page.locator('.fw-stage-media').first()
  const repeat = control('循环整片')
  const beforeLoop = await repeat.getAttribute('aria-pressed')
  assert.equal(await film.evaluate(el => String(el.loop)), beforeLoop)
  await repeat.click()
  assert.notEqual(await film.evaluate(el => String(el.loop)), beforeLoop)
  await repeat.click()
  await page.getByRole('separator', { name: '调整时间线高度' }).waitFor()
  assert.equal(await page.locator('.fm-toast[data-placement="bottom-right"]').count(), 0, '实时预览失败改由画面内状态条呈现，不再走右下角全局通知')
  assert.equal(await page.locator('.fw-mon-visual .fw-live-issue').count(), 0, '实时预览失败回看成片时不应在画面区插内联报错条')
  assert.equal(await page.locator('.wb-topbar-facts').count(), 0, '顶栏不应再堆叠第二行状态文本')

  // 预览进程可用但找不到合成时，回看成片不能遮掉故障与修复入口。同址重载也必须停用旧播放器。
  previewUrl = 'http://127.0.0.1:44419/'
  await page.route(previewUrl, route => route.fulfill({ contentType: 'text/html', body: '<main>preview</main>' }))
  await control('重启预览').click()
  const preview = page.frameLocator('iframe.fw-live-frame').locator('main')
  const emit = event => preview.evaluate((_, data) => parent.postMessage({ fm: 'live', ...data }, '*'), event)
  const missing = { type: 'no-composition', available: ['Intro', 'Outro'] }
  const issue = page.locator('.fw-mon-visual .fw-live-issue')
  const standby = page.locator('.fw-stage-live[data-standby]')
  await emit(missing)
  await issue.getByText(/找不到要预览的画面.*Intro、Outro/).waitFor()
  await issue.getByRole('button', { name: '交给 AI 修复' }).waitFor()
  await standby.waitFor({ state: 'attached' })
  await emit({ type: 'reloading' })
  await emit({ type: 'ready', composition: { id: 'Main', width: 1280, height: 720, fps: 30, durationInFrames: 180 }, frame: 0 })
  await page.locator('.fw-stage-live:not([data-standby])').waitFor()
  await issue.waitFor({ state: 'detached' })
  await emit({ type: 'reloading' })
  await emit(missing)
  await standby.waitFor({ state: 'attached' })
  await issue.getByRole('button', { name: '交给 AI 修复' }).waitFor()
  await page.locator('.wb-tl[data-preview="film"][aria-disabled="false"]').waitFor()
  await page.screenshot({ path: resolve(output, 'missing-composition.png') })
  previewUrl = null
  await emit({ type: 'disconnected' })
  await liveBar.waitFor()

  // v2 的测试封面从当前视频取帧。v1 模拟抽帧失败，仍可勾选、下载、回看和恢复。
  await page.waitForFunction(() => document.querySelector('video.fw-stage-media')?.readyState >= 2)
  v2Poster = Buffer.from(await page.locator('video.fw-stage-media').evaluate(video => {
    const canvas = document.createElement('canvas')
    canvas.width = 320
    canvas.height = 180
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp').split(',')[1]
  }), 'base64')
  // 较早的出片通知仍须定位原版本，即使项目已经生成了更新的版本。
  await page.evaluate(() => window.openFromNotification('r4', { version: 1 }))
  await page.locator('.wb-version-row[data-flash]').getByRole('button', { name: 'v1 更多操作' }).waitFor()
  await page.getByText('2 个版本').waitFor()
  const poster = page.getByRole('button', { name: /^v2 加强/ }).locator('img')
  await poster.evaluate(img => img.decode())
  assert.equal(new URL(await poster.getAttribute('src'), origin).searchParams.get('version'), '2')
  await page.getByRole('button', { name: /^v1 初版/ }).locator('img').waitFor({ state: 'detached' })
  await page.waitForTimeout(250)
  await page.screenshot({ path: resolve(output, 'versions-dirty-restore.png') })
  await page.getByRole('button', { name: 'v1 更多操作' }).click()
  await page.evaluate(() => {
    window.fengmotion.saveFilm = async (url, name) => {
      window.savedUrl = url
      return { state: 'saved', bytes: 2000000, name, receipt: 'proof' }
    }
    window.fengmotion.revealFilm = async receipt => { window.revealed = receipt; return true }
  })
  await page.getByRole('menuitem', { name: '下载 v1' }).click()
  await page.getByRole('button', { name: '在文件夹中显示' }).click()
  assert.equal(await page.evaluate(() => window.revealed), 'proof')
  assert.match(decodeURIComponent(await page.evaluate(() => window.savedUrl)), /renders\/v1.mp4/)
  await page.evaluate(() => { delete window.fengmotion.saveFilm; delete window.fengmotion.revealFilm })
  await page.getByRole('button', { name: 'v1 更多操作' }).click()
  await page.getByRole('menuitem', { name: '恢复工程到此版本 (v1)' }).click()
  await page.getByRole('heading', { name: '恢复到 v1？' }).waitFor()
  await page.getByText('当前工作稿有未出片的改动').waitFor()
  await page.getByRole('button', { name: '取消', exact: true }).click()

  // 2. 双版本对比视图（v1 vs v2 真实视频 + 精炼引用按钮 + 自定义播放进度条）
  await page.getByRole('button', { name: '勾选对比 v1' }).click()
  await page.getByRole('button', { name: '勾选对比 v2' }).click()
  await page.getByRole('button', { name: '对比 v1 与 v2' }).waitFor()
  await page.screenshot({ path: resolve(output, 'versions-selected.png') })
  await page.getByRole('button', { name: '对比 v1 与 v2' }).click()
  await page.getByRole('heading', { name: /v1.*↔.*v2/ }).waitFor()
  await page.getByRole('button', { name: /引用基准画面 v1 / }).waitFor()
  await page.getByRole('button', { name: /引用对比画面 v2 / }).waitFor()
  await page.getByRole('slider', { name: '同步对比时间' }).waitFor()
  assert.equal(await page.locator('.wb-preview-compare input[type="range"]').count(), 0, '对比视图不应再使用原生 range 输入条')
  await page.waitForTimeout(500)
  await page.getByRole('button', { name: '查看差异' }).click()
  await page.getByRole('button', { name: '最大变化' }).click()
  await page.getByRole('button', { name: '切换对比试听' }).click()
  assert.equal(await page.locator('.wb-compare-media video').evaluateAll(nodes => nodes.filter(v => !v.muted).length), 1)
  await page.screenshot({ path: resolve(output, 'version-compare.png') })
  await page.getByRole('button', { name: '退出对比' }).click()

  // 3. 查看历史版本 v1 → 查看历史版时顶栏仅提供「下载 v1」并走中上方全局 toast；点击「恢复至此版」弹出打磨后的确认弹窗
  await page.getByRole('button', { name: /v1 初版极客终端风格开场/ }).click()
  await page.getByRole('tab', { name: '对话' }).click()
  await page.getByText(/正在查看历史 v1/).waitFor()
  assert.equal(await page.locator('.wb-topbar-primary-btn').count(), 0)
  await page.getByRole('button', { name: '下载 v1', exact: true }).click()
  await page.locator('.fm-toast[data-placement="top-center"]').getByText(/已发起下载「第四轮联调项目-v1\.mp4」/).waitFor()

  await page.getByRole('button', { name: '恢复至此版', exact: true }).click()
  await page.getByRole('heading', { name: '恢复到 v1？' }).waitFor()
  await page.getByText('当前工作稿有未出片的改动').waitFor()
  assert.equal(await page.locator('.wb-stepback .fm-notice').count(), 0, '恢复弹窗内不再嵌套 NoticeBanner 卡片框')
  await page.waitForTimeout(300)
  await page.screenshot({ path: resolve(output, 'historical-restore-dialog.png') })

  // 确认恢复 → 携带 expectedVersion=2，成功生成 v3 并弹出全局提示，工作稿干净后顶栏切换为「下载 v3」
  await page.getByRole('button', { name: '确认恢复到 v1', exact: true }).click()
  await page.locator('.fm-toast[data-placement="top-center"]').getByText(/已恢复到 v1/).waitFor()
  await page.getByRole('button', { name: '下载 v3' }).waitFor()
  assert.equal(restoreCalls.length, 1)
  assert.equal(restoreCalls[0].expectedVersion, 2)

  // 4. 项目要求居中悬浮弹窗（只读原文卡片 / 修改记录 / 本机保留项 + 居中完整在视口内）
  await page.getByRole('button', { name: '第四轮联调项目', exact: true }).click()
  await page.getByRole('menuitem', { name: '项目要求' }).click()
  await page.getByRole('heading', { name: '项目要求' }).waitFor()
  await page.getByText('只读 · 项目文件').waitFor()
  await page.getByText('做一支 6 秒几何动效开场，突出节奏感与现代排版。').waitFor()
  await page.getByText('把主标题配色改成暖琥珀色调，转场更利落。').waitFor()
  await page.getByLabel('本机保留项').fill('保持高对比度深底与无衬线标题')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.locator('.fm-toast[data-placement="top-center"]').getByText(/本机保留项已保存/).waitFor()
  await page.waitForTimeout(300)
  const dialogBounds = await page.evaluate(() => {
    const dialog = document.querySelector('.wb-brief-dialog')
    const closeBtn = dialog?.querySelector('[data-slot="dialog-close"]')
    const r = dialog?.getBoundingClientRect()
    return {
      vw: window.innerWidth,
      left: r?.left ?? 0,
      right: r?.right ?? 0,
      centerDelta: r ? Math.abs((r.left + r.right) / 2 - window.innerWidth / 2) : 999,
      closeRight: closeBtn?.getBoundingClientRect().right ?? 0,
    }
  })
  assert.ok(dialogBounds.left > 0 && dialogBounds.right < dialogBounds.vw, `项目要求弹窗超出视口：${JSON.stringify(dialogBounds)}`)
  assert.ok(dialogBounds.centerDelta <= 4, `项目要求弹窗未居中：${JSON.stringify(dialogBounds)}`)
  assert.ok(dialogBounds.closeRight < dialogBounds.right, `弹窗关闭按钮位置异常：${JSON.stringify(dialogBounds)}`)
  await page.screenshot({ path: resolve(output, 'project-brief-dialog.png') })

  // 接回出片不重发，也不能借用上一轮修改的消息时间和阶段。
  await page.evaluate(() => sessionStorage.setItem('fm-source-render:r4', JSON.stringify({
    requestId: 'resuming', baseVersion: 2, sourceHash: 'old', prompt: '',
  })))
  // Vite 重载全部模块的时间与作业轮询无关。等进度首次可见，再确认持续读取同一作业。
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 45_000 })
  await page.locator('.fw-mon-status-text').filter({ hasText: '正在出片 63%' }).waitFor({ timeout: 45_000 })
  await page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/render-jobs/resuming'))
  await page.getByRole('button', { name: '正在出片 63%' }).waitFor()
  await page.screenshot({ path: resolve(output, 'render-progress.png') })
  // 窄窗会收起控制台。版本和切换键不能重叠，状态应完整显示或整体收起。
  await page.setViewportSize({ width: 860, height: 760 })
  for (const theme of ['light', 'dark', 'tactile']) {
    if (theme !== 'light') await page.getByRole('button', { name: /^切换主题/ }).click()
    await page.locator(`html[data-theme="${theme}"]`).waitFor()
    await page.locator('.fw-mon-status-text').filter({ hasText: '正在出片 63%' }).waitFor()
    await page.getByRole('button', { name: '停止', exact: true }).first().waitFor()
    const stop = await page.locator('.fw-mon-status-stop').boundingBox()
    const feedback = await page.locator('.fm-toast[data-placement="top-center"]').first().boundingBox({ timeout: 200 }).catch(() => null)
    assert.ok(stop && (!feedback || stop.y + stop.height <= feedback.y || feedback.y + feedback.height <= stop.y), theme)
    const version = await page.locator('.wb-topbar-version-pill').boundingBox()
    const toggle = await page.locator('.wb-topbar-center').boundingBox()
    assert.ok(version && toggle && version.x + version.width <= toggle.x, theme)
    const note = page.locator('.wb-topbar-note')
    if (await note.isVisible()) {
      const rect = await note.boundingBox()
      assert.ok(rect && rect.x + rect.width <= toggle.x, theme)
      assert.ok(await note.locator('span').last().evaluate(e => e.clientWidth >= e.scrollWidth), theme)
    }
    await page.mouse.move(64, 36)
    await page.screenshot({ path: resolve(output, `render-progress-narrow-${theme}.png`), animations: 'disabled' })
  }
  assert.ok(renderReads >= 2)
  assert.equal(renderWrites, 0)
  assert.equal(await page.locator('.cv3-live-status').filter({ hasText: '正在执行修改' }).count(), 0)

  // 版本列表失败后重读。长列表只为可见成片请求封面，未出片项不请求。
  await page.evaluate(() => sessionStorage.clear())
  versionsOffline = true
  const previous = versionsData[0]
  for (let version = 4; version <= 24; version++) {
    versionsData.unshift({
      ...previous, version, source: 'create', fromVersion: null,
      prompt: version === 24 ? '剪辑节奏' + 'A'.repeat(90) : '调整片尾字幕的时间',
      artifactPath: version === 23 ? null : 'renders/v1.mp4',
    })
  }
  currentVersion = 24
  await page.setViewportSize({ width: 1000, height: 720 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.getByRole('tab', { name: '版本' }).click()
  const history = page.getByRole('tabpanel', { name: '版本' })
  await history.getByText('版本历史读取失败').waitFor()
  await page.screenshot({ path: resolve(output, 'versions-error.png') })
  versionsOffline = false
  posterReads.length = 0
  const posterRequested = version => page.waitForRequest(req => {
    const url = new URL(req.url())
    return url.pathname.endsWith('/poster') && url.searchParams.get('version') === String(version)
  })
  await Promise.all([posterRequested(22), history.getByRole('button', { name: '重试' }).click()])
  await history.getByText('24 个版本').waitFor()
  await history.getByText('暂无成片').waitFor()
  assert.ok(!(await history.evaluate(el => el.scrollWidth > el.clientWidth + 1)), '窄栏内版本操作不能溢出')
  await page.screenshot({ path: resolve(output, 'versions-narrow.png') })
  assert.ok(!posterReads.includes(23) && !posterReads.includes(1))
  await Promise.all([posterRequested(1), history.getByRole('button', { name: /^v1 初版/ }).scrollIntoViewIfNeeded()])
  assert.ok(!posterReads.includes(23))
  assert.equal(renderWrites, 0)

  assert.deepEqual(errors, [], `Round 4 page errors: ${errors.join('; ')}`)
  console.log('工作台第四轮联调（成片回看提示/版本对比/未出片恢复保护/版本下载/项目要求抽屉）全部通过')
} finally {
  await browser.close()
}
