// 在构建产物上运行。接口与轨道清单使用测试夹具，播放器读取仓库的 4 秒 MP4，不调用模型。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || 'dist')
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://localhost:5187'
const movie = await readFile('public/fx-style-previews/swiss-motion.mp4')
const sourceHash = 'files=3;sha256=' + 'a'.repeat(64)
const film = { kind: 'project-render', compositionId: 'Main', sourceHash, sourceSnapshot: 'snap-1',
  output: { width: 640, height: 360, fps: 12, durationInFrames: 48 } }
const artifactPath = 'renders/v1.mp4'
const now = '2026-12-27T10:00:00Z'
const clip = (id, name, kind, start, duration) => ({ id, name, kind, start, duration })
const tracks = [
  { id: 'scene', name: '场景 · 主序列', clips: [clip('a', '开篇', 'video', 0, 2), clip('b', '收尾', 'video', 2, 2)] },
  { id: 'heading', name: '主标题', clips: [clip('a', '标题入场', 'text', 0, 2), clip('b', '片尾标题', 'text', 2, 2)] },
  { id: 'type', name: '副标题', clips: [clip('a', '日期与编号', 'text', 0.5, 2.5)] },
  { id: 'shape', name: '几何图形', clips: [clip('a', '圆形转场', 'shape', 1, 1.5)] },
  { id: 'background', name: '背景', clips: [clip('a', '浅色底纹', 'shape', 0, 4)] },
]
const layers = [
  ...tracks.slice(0, 3),
  { id: 'geometry', name: '几何图形', clips: [clip('a', '圆形转场', 'shape', .25, 1.5), clip('b', '矩形阵列', 'shape', 2, 1.8)] },
  tracks[4],
  { id: 'footage', name: '视频素材', clips: [clip('a', '排版特写', 'video', 0.5, 2), clip('b', '尾帧', 'image', 3, 1)] },
  { id: 'score', name: '配乐', clips: [clip('a', 'score.wav', 'audio', 0, 4)] },
  { id: 'sfx', name: '音效', clips: [clip('a', '切入', 'audio', .25, .9), clip('b', '回响', 'audio', 1.75, 1.5), clip('c', '尾音', 'audio', 3.6, .35)] },
]
const browser = await chromium.launch()
const errors = []
const writes = []
async function open(mode, theme = 'dark', width = 1440, height = 900) {
  const page = await browser.newPage({ viewport: { width, height }, locale: 'zh-CN' })
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(30000)
  let failSave = mode === 'save-failure'
  const empty = mode === 'empty' || failSave
  const count = empty ? 0 : 1
  const project = { id: 'review', name: empty ? '未命名项目' : '瑞士排版 · 片头设计', tagline: '', stage: empty ? 'idea' : 'editing',
    counts: { scenes: count, doneScenes: count, storyboardSegments: 0, compositions: count, timelineClips: count },
    etag: 'v1', rootPath: 'projects/review', createdAt: now, updatedAt: now, durationMs: count * 4000,
    settings: { width: 1920, height: 1080, fps: 30, targetDurationMs: 0 } }
  const session = { id: 'first', projectId: project.id, createdAt: now, updatedAt: now, messageCount: count, title: '片头设计' }
  const version = { version: 1, createdAt: now, source: 'create', prompt: '做一段瑞士风格的动效片头', artifactPath, film }
  await page.addInitScript(({ theme, origin }) => {
    localStorage.setItem('fengmotion:settings', JSON.stringify({ theme }))
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: origin + '/api' }))
  }, { theme, origin })
  await page.route('**/*', async route => {
    const req = route.request()
    const { pathname: path, origin: host } = new URL(req.url())
    // 在单独的来源模拟实时预览帧事件与播放指令。只测试工作台一侧的协议。
    if (mode === 'live' && host === 'http://localhost:5188') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<script>
        const report = event => parent.postMessage({ fm: 'live', ...event }, '${origin}')
        const ready = () => {
          report({ type: 'ready', composition: {id: 'Main', width: 640, height: 360, fps: 12, durationInFrames: 48}, frame: 15 })
          report({ type: 'tracks', sequences: [{ id: 't', name: '实时标题', from: 0, duration: 36, type: 'Sequence', parent: null }] })
          report({ type: 'layers', items: [] })
        }
        let playing = false
        window.addEventListener('message', ({ data }) => {
          if (data.type === 'seek') report({ type: 'frame', frame: data.frame })
          if (['play', 'pause', 'toggle'].includes(data.type)) {
            playing = data.type === 'toggle' ? !playing : data.type === 'play'
            report({ type: 'playing', playing })
          }
        })
        window.advance = frame => report({ type: 'frame', frame })
        setTimeout(ready, 100)
      </script>` })
    }
    if (host !== origin) return route.abort()
    if (!path.startsWith('/api/')) {
      const file = resolve(dist, path.slice(1) || 'index.html')
      return file.startsWith(dist + sep) ? route.fulfill({ path: file }) : route.abort()
    }
    const send = json => route.fulfill({ json })
    if (req.method() !== 'GET') writes.push(req.method() + ' ' + path)
    if (path === '/api/bot-members') return send({ revision: 1, members: [] })
    if (path === '/api/bot-members/sync') return send({ revision: 2 })
    if (path === '/api/projects') return send({ items: [project] })
    if (path === '/api/projects/review') {
      if (req.method() === 'PATCH' && failSave) {
        failSave = false
        return route.fulfill({ status: 409, json: { message: '保存失败，请重试' } })
      }
      if (req.method() === 'PATCH') Object.assign(project.settings, req.postDataJSON())
      return send(project)
    }
    if (path === '/api/harnesses') return send({ items: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }] })
    if (path.endsWith('/models')) return send({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
    if (path.endsWith('/chat-sessions')) return send({ items: [session] })
    if (path.endsWith('/messages')) return send({ items: empty ? [] : [
      { id: 'u1', role: 'user', text: version.prompt, createdAt: now, sessionId: session.id },
    ] })
    if (path.endsWith('/scene')) return send({ projectId: project.id, initialized: !empty, version: count, ...(!empty && { film, artifactPath }) })
    if (path.endsWith('/scene/versions')) return send({ items: empty ? [] : [version] })
    if (mode === 'live' && path.endsWith('/live-preview')) return send({ url: 'http://localhost:5188/' })
    if (mode === 'live' && path.endsWith('/source/state')) return send({
      projectId: project.id, version: 1, dirty: true, status: 'dirty', sourceHash: 'new-source', artifactPath, operationBusy: false,
    })
    if (path.endsWith('/source/state')) return send({ projectId: project.id, version: count, dirty: false, status: empty ? 'unrendered' : 'clean' })
    if (path.endsWith('/artifacts/content')) {
      const start = Number(req.headers().range?.match(/^bytes=(\d+)-/)?.[1] ?? 0)
      return route.fulfill({ status: 206, contentType: 'video/mp4', body: movie.subarray(start),
        headers: { 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${movie.length - 1}/${movie.length}` } })
    }
    if (path.endsWith('/timeline')) return send({ schemaVersion: 2, fps: 12, durationSeconds: 4, artifactPath,
      sourceHash: mode === 'reference' ? 'mismatch' : sourceHash,
      detail: mode === 'whole' ? 'composition' : 'sequences',
      tracks: mode === 'whole' ? [tracks[4]] : mode === 'layers' ? layers : tracks })
    if (path.endsWith('/workflow')) return send({ initialized: !empty, toolAvailable: true })
    if (path.endsWith('/workflow/film')) return send({ ready: !empty })
    if (path.endsWith('/workflow/preview-image-capability')) return send({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
    if (path.endsWith('/capabilities')) return send({ agent: { available: true }, remotionEditor: { available: true } })
    if (/\/(creation-jobs|render-jobs|skill-films|local-documents|asset-folders|skill-packages)$/.test(path)) return send([])
    if (path.endsWith('/tracks')) return send({ tracks: [] })
    return send({ items: [] })
  })
  await page.goto(origin + '/?view=production&project=review&session=first', { waitUntil: 'networkidle' })
  const shot = async name => {
    if (!output) return
    await page.waitForTimeout(300)
    await page.screenshot({ path: resolve(output, name + '.png') })
  }
  const checkControls = async () => {
    const controls = page.locator('.fw-transport-ctrls')
    const side = page.locator('.fw-transport-side')
    const clock = page.locator('.fw-transport-position')
    const [a, b, c] = await Promise.all([clock, controls, side].map(item => item.boundingBox()))
    assert.ok(a.x + a.width <= b.x + 1 && b.x + b.width <= c.x + 1, JSON.stringify([a, b, c]))
    assert.ok(await page.locator('.wb-tl-tools').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  const button = name => page.getByRole('button', { name, exact: true })
  return { page, shot, button, checkControls }
}

try {
  {
    const { page, shot, button } = await open('empty')
    await button('描述想法').waitFor()
    await page.locator('textarea').first().waitFor()
    await shot('01-empty')
    await button('描述想法').click()
    await page.waitForFunction(() => document.activeElement?.shadowRoot?.activeElement?.matches('textarea') || document.activeElement.matches('textarea'))
    await button('竖屏 9:16').click()
    await page.getByText('已保存').waitFor()
    await shot('01-portrait')
    await button('画面规格').click()
    await shot('01-spec')
    await page.close()
  }
  {
    const { page, shot, button, checkControls } = await open('film')
    const media = page.locator('video.fw-stage-media')
    const at = async seconds => page.waitForFunction(seconds => {
      const video = document.querySelector('video.fw-stage-media')
      return video.paused && !video.seeking && Math.abs(video.currentTime - seconds) < 0.002
    }, seconds)
    await page.locator('.fw-live-fallback').waitFor()
    const recovery = await page.locator('.fw-live-fallback').boundingBox()
    const video = await media.boundingBox()
    assert.ok(recovery.y >= video.y + video.height - 1)
    await shot('00-recovery')
    await page.getByRole('radio', { name: '成片' }).click()
    await page.locator('button.fw-clock').click()
    await page.locator('input.fw-clock').fill('1.25')
    await page.locator('input.fw-clock').press('Enter')
    await page.mouse.move(1120, 405)
    await at(1.25)
    await checkControls()
    await shot('02-film')
    await button('此刻片段').click()
    const clips = page.getByRole('dialog', { name: '此刻片段' })
    await clips.waitFor()
    assert.equal(await clips.getByRole('button').count(), 5)
    await shot('02-at-time')
    const listRect = await clips.boundingBox()
    const filmRect = await media.boundingBox()
    assert.ok(listRect.y >= filmRect.y + filmRect.height - 1, '五条同帧片段可在画面下方查看')
    await clips.getByRole('button', { name: /日期与编号/ }).click()
    await at(1.25)
    await button('AI 修改').waitFor()
    await page.mouse.move(1120, 405)
    await page.waitForFunction(() => document.activeElement?.classList.contains('wb-tl'))
    await shot('03-clip')
    await page.keyboard.press('ArrowRight')
    await at(16 / 12)
    await page.keyboard.press('ArrowLeft')
    await at(1.25)
    await button('AI 修改').click()
    await page.getByRole('textbox', { name: '修改要求' }).fill('日期的字号小一些')
    await shot('03-note')
    await page.keyboard.press('Escape')
    await button('AI 修改').waitFor()
    await page.getByRole('separator', { name: '调整对话区宽度' }).press('End')
    await shot('04-split')
    await checkControls()
    await page.getByRole('separator', { name: '调整对话区宽度' }).press('Escape')
    const lane = await page.locator('.wb-tl-track').boundingBox()
    await page.mouse.move(lane.x + lane.width * 0.28, lane.y + 15)
    await page.mouse.down()
    await page.mouse.move(lane.x + lane.width * 0.68, lane.y + 15, { steps: 12 })
    await page.mouse.up()
    await page.mouse.move(1120, 405)
    await shot('05-range')
    const start = page.getByRole('slider', { name: '选区开始' })
    await at(Number(await start.getAttribute('aria-valuenow')))
    await button('选时间段').click()
    await page.getByRole('textbox', { name: '开始时间' }).fill('1.25')
    const end = page.getByRole('textbox', { name: '结束时间' })
    await end.fill('0.5')
    assert.equal(await button('选中这段').isDisabled(), true)
    await shot('06-invalid')
    await end.fill('2.5')
    await shot('06-edit')
    await button('选中这段').click()
    await at(1.25)
    await page.mouse.move(1120, 405)
    assert.equal(await page.locator('.wb-tl-focus-range').textContent(), '0:01.25–0:02.5')
    await shot('07-selected')
    // 试填新时间或试拖另一个范围再取消，原范围和画面都应保留。
    await button('选时间段').click()
    await button('用当前时间作为结束时间').click()
    assert.equal(await button('选中这段').isDisabled(), true)
    await page.keyboard.press('Escape')
    await end.waitFor({ state: 'hidden' })
    await page.mouse.move(lane.x + lane.width * 0.45, lane.y + 13)
    await page.mouse.down()
    await page.mouse.move(lane.x + lane.width * 0.75, lane.y + 13, { steps: 4 })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await at(1.25)
    assert.equal(await page.locator('.wb-tl-focus-range').textContent(), '0:01.25–0:02.5')
    await start.press('ArrowRight')
    await start.press('ArrowRight')
    await at(1.417)
    await start.press('ArrowLeft')
    await start.press('ArrowLeft')
    await at(1.25)
    await page.locator('.wb-tl-handle[data-edge="end"]').press('ArrowLeft')
    await at(28 / 12)
    await page.locator('.wb-tl-handle[data-edge="end"]').press('ArrowRight')
    await at(29 / 12)
    await button('更多选区操作').click()
    await page.getByRole('menuitem', { name: '跳到起点' }).click()
    await at(1.25)
    await button('更多选区操作').click()
    await page.getByRole('menuitem', { name: '跳到末帧' }).click()
    await at(29 / 12)
    await button('AI 修改').click()
    const note = page.getByRole('textbox', { name: '修改要求' })
    await note.fill('只调整这段节奏')
    await note.press('Enter')
    await page.getByRole('dialog', { name: '时间线批注' }).waitFor({ state: 'hidden' })
    await page.mouse.move(1120, 405)
    await page.locator('.tp-target-range').waitFor()
    assert.equal(await page.locator('.tp-target-range').textContent(), '0:01.25–0:02.5')
    assert.equal(await page.locator('textarea:visible').first().inputValue(), '只调整这段节奏')
    await shot('08-draft')
    for (const [theme, width] of [['light', 900], ['tactile', 1100]]) {
      await page.setViewportSize({ width, height: 740 })
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      if (width > 960) await page.getByRole('separator', { name: '调整对话区宽度' }).press('End')
      await button('选时间段').click()
      await page.getByRole('textbox', { name: '结束时间' }).waitFor()
      await shot('09-' + theme)
      await page.keyboard.press('Escape')
      await checkControls()
    }
    assert.ok(!writes.some(write => write.endsWith('/creation-jobs')))
    await page.close()
  }
  {
    const { page, shot, button } = await open('save-failure', 'light', 1100, 740)
    await page.getByRole('separator', { name: '调整对话区宽度' }).press('End')
    await button('竖屏 9:16').click()
    await button('保存失败，重试').waitFor()
    await shot('10-save-failure')
    await button('保存失败，重试').click()
    await page.getByText('已保存').waitFor()
    assert.equal(await button('竖屏 9:16').getAttribute('aria-pressed'), 'true')
    await page.close()
  }
  {
    const { page, shot, button } = await open('reference', 'light')
    await button('此刻片段').click()
    await page.getByText(/仅供定位 · /).waitFor()
    await shot('11-reference')
    await page.getByRole('dialog', { name: '此刻片段' }).getByRole('button', { name: /浅色底纹/ }).click()
    await page.locator('.wb-tl-ref-tag').waitFor()
    assert.equal(await button('AI 修改').count(), 0)
    await page.close()
  }
  {
    const { page, shot, button } = await open('whole', 'tactile')
    await button('选时间段').waitFor()
    await page.locator('.wb-tl-film-gutter-title', { hasText: '整片' }).waitFor()
    assert.equal(await button('此刻片段').count(), 0)
    await shot('12-whole')
    await page.close()
  }
  assert.ok(!writes.some(write => write.endsWith('/creation-jobs')))
  {
    const { page, shot, button, checkControls } = await open('layers', 'dark', 1440, 960)
    await page.getByRole('radio', { name: '成片' }).click()
    const rows = page.locator('.wb-tl-rows')
    await rows.locator('.wb-tl-sound-ribbon').first().waitFor()
    assert.equal(await rows.locator('.wb-tl-quote').count(), 6)
    assert.equal(await rows.locator('.wb-tl-shape-mark').count(), 2)
    assert.equal(await rows.locator('[data-cat="background"] .wb-tl-continuation').count(), 1)
    await rows.locator('.wb-tl-clip-strip canvas').first().waitFor()
    const framesPainted = () => page.waitForFunction(() => [...document.querySelectorAll('.wb-tl-clip-strip canvas, .wb-tl-filmstrip canvas')]
      .every(canvas => canvas.getContext('2d').getImageData(0, 0, 1, 1).data[3] > 0))
    await framesPainted()
    // 测试视频无声音，只有装饰性音纹。不能以混音冒充单轨波形。
    assert.equal(await page.locator('.wb-tl-audio-wave').count(), 0)
    const score = rows.locator('.wb-tl-clip[data-cat="audio"]').first()
    await page.mouse.move(1200, 380)
    await shot('13-layers')
    if (output) await page.locator('.wb-tl-workspace').screenshot({ path: resolve(output, '13-track-detail.png') })
    // 在工具行拖动，核对实际轨道槽与贯穿分隔线，随后恢复自动宽度。
    const gutter = page.getByRole('separator', { name: '调整轨道名称栏宽度' })
    const initial = Number(await gutter.getAttribute('aria-valuenow'))
    const box = await gutter.boundingBox()
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + 15)
    await page.mouse.down()
    await page.mouse.move(x + 320 - initial, box.y + 15, { steps: 8 })
    await page.mouse.up()
    assert.equal(await gutter.getAttribute('aria-valuenow'), '320')
    assert.equal(await page.evaluate(() => localStorage.getItem('fm-tl-gutter-width')), '320')
    assert.ok(await gutter.evaluate(el => {
      const rect = selector => document.querySelector(selector).getBoundingClientRect()
      const handle = el.getBoundingClientRect()
      const lane = rect('.wb-tl-track')
      return handle.top === rect('.wb-tl-tools').top && handle.bottom === rect('.wb-tl-workspace').bottom
        && handle.left + parseFloat(getComputedStyle(el, '::before').left) === lane.left - 9
        && lane.width >= 260 && [...document.querySelectorAll('.wb-tl-ruler, .wb-tl-rows-overlay, .wb-tl-lane, .wb-tl-search')]
          .every(node => node.getBoundingClientRect().left === lane.left)
    }))
    await checkControls()
    await shot('13-gutter')
    await gutter.dblclick()
    assert.equal(Number(await gutter.getAttribute('aria-valuenow')), initial)
    assert.equal(await page.evaluate(() => localStorage.getItem('fm-tl-gutter-width')), null)
    await button('收起音频').click()
    const density = rows.locator('.wb-tl-group[data-cat="audio"] .wb-tl-density')
    await density.waitFor()
    assert.equal(await density.locator('span').count(), 4)
    const search = page.getByRole('searchbox', { name: '在轨道上找元素' })
    await search.fill('尾音')
    await search.press('Enter')
    const last = rows.locator('.wb-tl-clip[aria-label^="尾音"]')
    await rows.locator('.wb-tl-clip[data-picked][aria-label^="尾音"]').waitFor()
    await search.press('Escape')
    const small = await last.boundingBox()
    assert.ok(small.width < 84)
    await last.dblclick()
    await page.waitForFunction(w => document.querySelector('.wb-tl-clip[aria-label^="尾音"]')?.getBoundingClientRect().width > 2 * w, small.width)
    assert.equal(await last.locator('.wb-tl-clip-name').isVisible(), true)
    assert.equal(await rows.locator('.wb-tl-clip[data-picked] .wb-tl-sound-ribbon').count(), 1)
    assert.equal(await page.locator('.wb-tl-film-seg-index').last().textContent(), '02')
    await page.mouse.move(1200, 380)
    await page.waitForFunction(() => {
      const selected = document.querySelector('.wb-tl-clip[data-picked]')
      return selected.getBoundingClientRect().bottom <= selected.closest('.wb-tl-scroller').getBoundingClientRect().bottom + 1
    })
    await framesPainted()
    await shot('13-zoom')
    await page.getByRole('slider', { name: '缩放比例' }).press('Home')
    await page.waitForFunction(w => document.querySelector('.wb-tl-clip[aria-label^="尾音"]')?.getBoundingClientRect().width === w, small.width)
    await score.click()
    await button('AI 修改').waitFor()
    assert.equal(await score.getAttribute('aria-pressed'), 'true')
    await page.mouse.move(1200, 380)
    await framesPainted()
    await shot('14-audio')
    await button('更多时间线工具').click()
    await button('紧凑轨道').click()
    await page.keyboard.press('Escape')
    await page.mouse.move(1200, 380)
    await page.locator('.wb-tl').focus()
    await shot('15-compact')
    for (const [theme, width] of [['light', 1360], ['tactile', 1100]]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      if (width === 1100) await page.getByRole('separator', { name: '调整对话区宽度' }).press('End')
      await checkControls()
      await shot('16-layers-' + theme)
      const version = await page.locator('.wb-topbar-version-pill').boundingBox()
      const toggle = await page.locator('.wb-topbar-center').boundingBox()
      assert.ok(version.x + version.width <= toggle.x)
    }
    await page.close()
  }
  {
    const { page, button } = await open('live')
    const clock = page.locator('button.fw-clock')
    const at = time => clock.filter({ hasText: time }).waitFor()
    await page.locator('.wb-tl-range-hint', { hasText: '拖动选择时间范围' }).waitFor()
    await at('00:01.25')
    await button('此刻片段').click()
    const clips = page.getByRole('dialog', { name: '此刻片段' })
    await clips.getByRole('button', { name: /实时标题/ }).click()
    await at('00:01.25')
    await button('选时间段').click()
    await page.getByRole('textbox', { name: '开始时间' }).fill('1')
    await page.getByRole('textbox', { name: '结束时间' }).fill('2')
    await button('选中这段').click()
    await at('00:01.00')
    await button('循环选区').click()
    await button('暂停').waitFor()
    const frame = page.frame({ url: 'http://localhost:5188/' })
    await frame.evaluate(() => window.advance(18))
    await at('00:01.50')
    await frame.evaluate(() => window.advance(24))
    await at('00:01.00')
    await button('停止循环').click()
    await frame.evaluate(() => window.advance(24))
    await at('00:02.00')
    await page.close()
  }
  {
    const { page, shot } = await open('film', 'light')
    const video = page.locator('video.fw-stage-media')
    await page.getByRole('radio', { name: '成片' }).click()
    // 夹具没有实时服务，先关闭优先展示的连接错误。
    const dismiss = page.locator('.fm-island-dismiss')
    if (await dismiss.isVisible()) await dismiss.click()
    await video.evaluate(async el => {
      el.playbackRate = 0.1
      el.currentTime = 1
      await el.play()
    })
    const island = page.locator('.fm-island-line .fm-island-playback')
    await page.locator('.fw-transport-ctrls [aria-label="暂停"]').waitFor()
    assert.equal(await island.count(), 0)
    await page.locator('button.nav-library').evaluate(el => el.click())
    await island.getByRole('button', { name: '暂停预览' }).click()
    await page.locator('.fm-island-trigger .eyt[data-expression="curious"]').waitFor()
    const paused = await video.evaluate(el => el.currentTime)
    assert.ok(paused >= 1)
    assert.ok(await page.locator('#pane-flow').evaluate(el => el.inert))
    await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space' })))
    assert.ok(await video.evaluate(el => el.paused))
    await shot('17-mini-paused')
    await island.getByRole('button', { name: '继续预览' }).click()
    await page.locator('.fm-island-trigger .eyt[data-expression="focused"]').waitFor()
    await page.waitForFunction(at => document.querySelector('video.fw-stage-media').currentTime > at, paused)
    await page.locator('.hm-rail-settings-btn').evaluate(el => el.click())
    const settings = page.getByRole('dialog', { name: '设置' })
    await settings.getByRole('button', { name: '暂停预览' }).click()
    const frame = await video.evaluate(el => el.currentTime)
    await shot('18-mini-settings')
    await settings.getByRole('button', { name: '回到当前帧' }).click()
    await video.waitFor()
    assert.equal(await video.evaluate(el => el.currentTime), frame)
    await video.evaluate(el => el.play())
    await page.locator('.fw-transport-ctrls [aria-label="暂停"]').waitFor()
    await page.locator('a[href="#methods"]').evaluate(el => el.click())
    await island.getByRole('button', { name: '暂停预览' }).waitFor()
    await page.evaluate(() => document.documentElement.dataset.theme = 'dark')
    await shot('20-mini-workflow')
    await video.evaluate(el => { el.playbackRate = 1; el.currentTime = el.duration - 0.1 })
    await page.locator('#pane-flow').waitFor({ state: 'detached' })
    assert.equal(await island.count(), 0)
    await page.close()
  }
  {
    const { page, shot } = await open('live', 'tactile', 900, 740)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.locator('button.fw-clock', { hasText: '00:01.25' }).waitFor()
    await page.locator('.fw-transport-ctrls [aria-label="播放"]').click()
    await page.locator('.fw-transport-ctrls [aria-label="暂停"]').waitFor()
    const preview = page.frame({ url: 'http://localhost:5188/' })
    await page.locator('a[href="#bots"]').evaluate(el => el.click())
    const island = page.locator('.fm-island-line .fm-island-playback')
    await preview.evaluate(() => window.advance(18))
    await island.getByText('0:01.5').waitFor()
    assert.equal(await island.locator('.fm-island-eq i').first().evaluate(el => getComputedStyle(el).animationName), 'none')
    await shot('19-mini-live')
    await island.locator('.fm-playback-name').click()
    const card = page.locator('.fm-island-rail')
    await card.getByRole('button', { name: '暂停预览' }).click()
    await island.getByRole('button', { name: '继续预览' }).waitFor()
    await shot('21-mini-rail')
    await card.getByRole('button', { name: '退出实况' }).click()
    await island.getByRole('button', { name: '回到当前帧' }).click()
    await page.locator('button.fw-clock', { hasText: '00:01.50' }).waitFor()
    assert.equal(preview.isDetached(), false)
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('工作台空项目、保存重试、同帧定位、选段回看、批注草稿、参考轨与整片、实时预览指令、跨页播控、八轨折叠与缩放、三主题和窄窗已通过')
} finally {
  await browser.close()
}
