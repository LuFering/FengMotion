import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

/* 2B-1：顶栏版本去重、导出互斥（#25）与诚实下载文案、STATUS_ICONS 接线 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m, React, renderToString, status
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useWorkbenchExport.tsx')
  status = await server.ssrLoadModule('/src/features/workbench/model/monitorStatus.ts')
  React = await import('react')
  ;({ renderToString } = await import('react-dom/server'))
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')
const topbarPath = 'features/workbench/components/WorkbenchTopBar.tsx'

/* ── exportFileName ─────────────────────────────────────────── */

test('导出文件名：项目名-v版本号.扩展名，非法字符剔除，空名退回 FengMotion', () => {
  assert.equal(m.exportFileName('耳机宣传', 3, '/api/projects/p/renders/project-1795-e3db.mp4'), '耳机宣传-v3.mp4')
  assert.equal(m.exportFileName('a/b:c*?"<>|  d', 1), 'abc d-v1.mp4')
  assert.equal(m.exportFileName('   ', 2), 'FengMotion-v2.mp4')
  assert.equal(m.exportFileName(null, 2), 'FengMotion-v2.mp4')
  assert.equal(m.exportFileName('片', 4, '/x/out.webm?v=1'), '片-v4.webm')
  assert.equal(m.exportFileName('片', 4, '/x/out'), '片-v4.mp4')
})

/* ── downloadDeliverable ─────────────────────────────────────── */

const VISUAL = { id: 'v2', file: '/renders/v2.mp4', name: 'v2.mp4', revision: 2 }
const withFetch = async (response, run) => {
  const real = globalThis.fetch
  let calls = 0
  globalThis.fetch = () => { calls += 1; return Promise.resolve(response()) }
  try { return await run(() => calls) } finally { globalThis.fetch = real }
}

test('没有可下载地址：如实说无法导出，不发起请求', async () => {
  const out = await withFetch(() => { throw new Error('不应请求') }, async () => m.downloadDeliverable({ ...VISUAL, file: '' }))
  assert.equal(out.ok, false)
  assert.match(out.message, /没有可下载的地址/)
})

test('HTTP 错误：报出状态码', async () => {
  const out = await withFetch(() => new Response(null, { status: 404 }), async (calls) => {
    const r = await m.downloadDeliverable(VISUAL)
    assert.equal(calls(), 1)
    return r
  })
  assert.equal(out.ok, false)
  assert.match(out.message, /导出失败：v2 的整片无法读取（HTTP 404）/)
})

test('返回的不是视频：拒绝下载', async () => {
  const out = await withFetch(() => new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }), () => m.downloadDeliverable(VISUAL))
  assert.equal(out.ok, false)
  assert.match(out.message, /返回的不是视频（text[/]html/)
})

test('空文件：拒绝下载', async () => {
  const out = await withFetch(() => new Response('', { headers: { 'content-type': 'video/mp4' } }), () => m.downloadDeliverable(VISUAL))
  assert.equal(out.ok, false)
  assert.match(out.message, /是空文件/)
})

test('取字节过程抛错：转成一句可读的失败说明', async () => {
  const out = await withFetch(() => Promise.reject(new Error('connection reset')), () => m.downloadDeliverable(VISUAL))
  assert.equal(out.ok, false)
  assert.match(out.message, /导出失败：无法读取 v2 的整片（connection reset）/)
})

/* 浏览器侧的最小桩：只记录「发起了下载」，不真的落盘 */
const withBrowserStubs = async (run) => {
  const g = globalThis
  const hadCreate = typeof URL.createObjectURL === 'function'
  const realCreate = URL.createObjectURL, realRevoke = URL.revokeObjectURL, realTimeout = g.setTimeout
  const seen = { clicks: 0, downloads: [], revoked: [], timers: [] }
  g.document = {
    createElement: () => ({ click() { seen.clicks += 1 }, remove() {} }),
    body: { append() {} },
  }
  URL.createObjectURL = (blob) => { seen.blobs = blob.size; return 'blob:mock' }
  URL.revokeObjectURL = (url) => { seen.revoked.push(url) }
  g.setTimeout = (fn, ms) => { seen.timers.push({ fn, ms }); return 0 }
  try { return await run(seen) } finally {
    delete g.document
    if (hadCreate) { URL.createObjectURL = realCreate; URL.revokeObjectURL = realRevoke } else { delete URL.createObjectURL; delete URL.revokeObjectURL }
    g.setTimeout = realTimeout
  }
}

test('成功：只说「已发起下载」，带文件名、版本与大小，不声称已保存', async () => {
  const blob = new Blob([new Uint8Array(5 * 1024 * 1024)], { type: 'video/mp4' })
  const out = await withFetch(() => new Response(blob, { headers: { 'content-type': 'video/mp4' } }), () =>
    withBrowserStubs(async (seen) => {
      const r = await m.downloadDeliverable(VISUAL, '耳机宣传-v2.mp4')
      assert.equal(seen.clicks, 1)
      assert.deepEqual(seen.timers.map((t) => t.ms), [10_000])
      return r
    }))
  assert.equal(out.ok, true)
  assert.match(out.message, /^已发起下载「耳机宣传-v2\.mp4」（v2 · 5\.0 MB），默认进入浏览器的下载文件夹/)
  assert.doesNotMatch(out.message, /已导出|已保存|已获取/)
})

test('成功但没给文件名：同样只说「已发起下载」', async () => {
  const out = await withFetch(() => new Response(new Blob([new Uint8Array(1024)], { type: 'video/mp4' })), () =>
    withBrowserStubs(() => m.downloadDeliverable(VISUAL)))
  assert.equal(out.ok, true)
  assert.match(out.message, /^已发起下载 v2 的整片（v2 · 0\.0 MB），/)
})

/* ── 导出互斥（#25）──────────────────────────────────────────── */

function mountHook() {
  let hook
  const notices = [], exporting = []
  function Probe() {
    hook = m.useWorkbenchExport({
      constraints: {}, deliverableLead: VISUAL, exporting: false, focusFeedback() {}, openReview() {},
      setConstraints() {}, setExporting: (v) => exporting.push(v),
      setNotice: (v) => notices.push(v), setWorkbenchDraftText() {},
      stageDeliverable: true, viewedPreview: VISUAL, projectName: '测试片',
    })
    return null
  }
  renderToString(React.createElement(Probe))
  return { hook, notices, exporting }
}

test('连点两下：第一次还在取字节时，第二次不会重复发起下载', async () => {
  let calls = 0, release
  const real = globalThis.fetch
  globalThis.fetch = () => { calls += 1; return new Promise((resolve) => { release = () => resolve(new Response(null, { status: 503 })) }) }
  try {
    const { hook, exporting } = mountHook()
    const first = hook.exportDeliverable()
    const second = hook.exportDeliverable()
    assert.equal(calls, 1, '第二次点击不得再发请求')
    assert.deepEqual(exporting, [true])
    release()
    await Promise.all([first, second])
    assert.equal(calls, 1)
    assert.deepEqual(exporting, [true, false], '结束后必须解锁')
    /* 解锁之后可以再次导出 */
    globalThis.fetch = () => { calls += 1; return Promise.resolve(new Response(null, { status: 503 })) }
    await hook.exportDeliverable()
    assert.equal(calls, 2)
  } finally { globalThis.fetch = real }
})

test('取字节失败后也解锁，下一次导出照常发起', async () => {
  const real = globalThis.fetch
  let calls = 0
  globalThis.fetch = () => { calls += 1; return calls === 1 ? Promise.reject(new Error('boom')) : Promise.resolve(new Response(null, { status: 500 })) }
  try {
    const { hook, notices } = mountHook()
    await hook.exportDeliverable()
    assert.match(notices[0], /导出失败：无法读取/)
    await hook.exportDeliverable()
    assert.equal(calls, 2)
  } finally { globalThis.fetch = real }
})

test('没有整片可导出：提示且不进入导出中', async () => {
  let hook
  function Probe() {
    hook = m.useWorkbenchExport({
      constraints: {}, deliverableLead: null, exporting: false, focusFeedback() {}, openReview() {},
      setConstraints() {}, setExporting: () => { throw new Error('不应置为导出中') },
      setNotice: () => {}, setWorkbenchDraftText() {}, stageDeliverable: false, viewedPreview: null, projectName: 'p',
    })
    return null
  }
  renderToString(React.createElement(Probe))
  await hook.exportDeliverable()
})

/* ── 源码契约：顶栏去重、出片措辞、导出中禁用 ───────────────── */

test('顶栏来源说明不再重复版本号，只给增量信息', () => {
  const topbar = src(topbarPath)
  assert.doesNotMatch(topbar, /\$\{currentVersionLabel\} · /)
  assert.match(topbar, /sourceLive \? '实时画面 · 运行工程源码'/)
  assert.match(topbar, /'实时预览启动中' : '正在播放成片'/)
  assert.match(topbar, /'已渲染成片' : viewedPreview\.tierLabel/)
})

test('渲染状态和操作按钮优先使用实际出片进度，无样本时保留出片文案', () => {
  const topbar = src(topbarPath)
  assert.match(topbar, /draft\.rendering \? '出片中…' : hasVersion \? '生成新版' : '出片'/)
  assert.doesNotMatch(topbar, /draft\.busy \? '导出中…'/)
  assert.match(topbar, /text: draft\.renderLabel \?\? '正在出片…'/)
  assert.match(topbar, /aria-label=\{draft\.rendering \? draft\.renderLabel \?\? '正在出片…'/)
})

test('exporting 为可选属性（默认 false）：为 true 时下载按钮显示「导出中…」并禁用', () => {
  const topbar = src(topbarPath)
  assert.match(topbar, /exporting\?: boolean/)
  assert.match(topbar, /exporting = false/)
  assert.match(topbar, /const downloadText = exporting \? '导出中…' :/)
  assert.match(topbar, /disabled=\{exporting \|\| !canExport\}/)
})

/* ── STATUS_ICONS 接线与无障碍契约 ────────────────────────────── */

test('状态微标表与状态文字成对：运行 / 失败 / 等待分别对应 running / failed / waiting', () => {
  assert.deepEqual(status.MONITOR_STATUS_ICON, { running: 'running', failed: 'failed', awaiting: 'waiting' })
  assert.equal(status.taskStateIcon(null, true), 'idle')
  assert.equal(status.taskStateIcon({ state: '执行中' }, true), 'running')
  assert.equal(status.taskStateIcon({ state: '已完成' }, false), 'done')
  assert.equal(status.taskStateIcon({ state: '执行中', error: '超时' }, true), 'failed')
  assert.deepEqual(
    ['running', 'building', 'queued', 'awaiting_info', 'failed', 'completed', 'cancelled', 'mystery'].map(status.workflowRunStatusKey),
    ['running', 'running', 'waiting', 'waiting', 'failed', 'done', 'idle', 'idle'],
  )
})

test('状态组件都改用 STATUS_ICONS，并保留 role 与无障碍名称', () => {
  const monitorSrc = src('features/workbench/components/stage/MonitorStatusLine.tsx')
  const topbarSrc = src(topbarPath)
  const versionsSrc = src('features/workbench/components/SceneVersionPanel.tsx')
  const reviewSrc = src('features/workbench/components/WorkbenchReview.tsx')
  for (const text of [monitorSrc, topbarSrc, versionsSrc]) assert.match(text, /STATUS_ICONS[.[]/, '状态组件都要接入 STATUS_ICONS')
  assert.match(monitorSrc, /role=\{status\.kind === 'failed' \? 'alert' : 'status'\}/)
  assert.doesNotMatch(monitorSrc, /SemIcons\.loading/)
  assert.match(versionsSrc, /role="status"/)
  assert.match(versionsSrc, /role="alert"/)
  assert.doesNotMatch(reviewSrc, /WorkflowExecutionLog|工作流演示记录/, '演示工作流日志不应再渲染')
})

test('顶栏既有的无障碍名称与紧凑阈值保持不变', () => {
  const topbar = src(topbarPath)
  const tools = src('features/workbench/components/topbar/TopBarTools.tsx')
  for (const label of ['编辑台工具', '更多工作台操作', '画面工具']) assert.ok(topbar.includes(`aria-label="${label}"`) || tools.includes(`aria-label="${label}"`), label)
  for (const text of ["'引用当前帧'", '"保存当前帧 (PNG)"']) assert.ok(tools.includes(text), text)
  assert.doesNotMatch(tools, /框选区域/)
  assert.match(topbar, /const COMPACT_BELOW = 600/)
})

test('菜单复用全局设计 token（无 --portal-menu 平行色板）；画幅帧率用等宽数字', () => {
  const css = src('features/workbench/styles/workbench-topbar.css')
  assert.doesNotMatch(css, /--portal-menu-/)
  assert.match(css, /background-color: var\(--surf\)/)
  assert.match(css, /border-radius: var\(--fm-radius-card\)/)
  assert.match(css, /box-shadow: var\(--fm-shadow-float\)/)
  assert.doesNotMatch(css, /\d+px \d+px 0 #22231f/)
  assert.match(css, /\.wb-topbar-stage-spec \{[^}]*font-family: var\(--font-mono/)
  assert.match(css, /\.wb-topbar-stage-spec \{[^}]*font-variant-numeric: tabular-nums/)
  assert.match(css, /\.wb-topbar-sep \{[^}]*background: var\(--line\)/)
})

test('出片状态不重复出现在对话区，报错文案过滤进度行，失败弹窗居中上方对齐全站规范', () => {
  const detail = status.formatRenderErrorDetail([
    '渲染失败：stage bundle 6%',
    'stage bundle built',
    'progress 1% frames 70/3600 encoded 0',
    'node:internal/process/promises:324',
    'triggerUncaughtException(err, true /* fromPromise */);',
    '^',
    'Error: write EPIPE',
    'at WriteWrap.onWriteComplete (node:internal/stream_base_commons:51:19)',
    'Node.js v26.13.1',
  ].join('\n'))
  assert.match(detail, /^Error: write EPIPE/)
  assert.doesNotMatch(detail, /stage bundle|progress 1%|Node\.js v/)

  const threadSrc = src('features/workbench/components/rightpanel/RightPanelThread.tsx')
  assert.doesNotMatch(threadSrc, /draftRender\?\.rendering \? draftRender\.renderLabel/)
  assert.doesNotMatch(threadSrc, /startedAt=\{draftRender\?\.rendering \? renderStartedAt/)

  const consoleSrc = src('features/workbench/components/console/WorkbenchConsole.tsx')
  assert.match(consoleSrc, /realModifyBusy=\{realModifyBusy \|\| remoteCreationBusy\}/)

  const stageCss = src('features/workbench/styles/workbench/live-stage.css')
  assert.match(stageCss, /\.fw-mon-status \{[^}]*position: fixed;/)
  assert.match(stageCss, /\.fw-mon-status \{[^}]*top: 68px;/)
  assert.match(stageCss, /\.fw-mon-status \{[^}]*left: 50%;/)
  assert.match(stageCss, /\.fw-mon-status \{[^}]*transform: translateX\(-50%\);/)
})

test('桌面受管成片等待落盘，用户取消和写入失败不误报', async t => {
  const target = { ...VISUAL, file: 'http://127.0.0.1:1/api/projects/p/artifacts/content?path=renders/v2.mp4' }
  let state = 'cancelled'
  const previous = globalThis.window
  globalThis.window = { fengmotion: { saveFilm: async () => ({ state, name: 'v2 (1).mp4', bytes: 1048576, reason: '磁盘空间不足' }) } }
  t.after(() => { if (!previous) delete globalThis.window; else globalThis.window = previous })
  assert.match((await m.downloadDeliverable(target)).message, /已取消保存/)
  state = 'failed'
  assert.match((await m.downloadDeliverable(target)).message, /磁盘空间不足/)
  state = 'saved'
  assert.match((await m.downloadDeliverable(target)).message, /已保存「v2 \(1\).mp4」 · 1.0 MB/)
})

test('续做仅整理用户制作要求，采样差异与透明度无关', async () => {
  const { recoveryText } = await server.ssrLoadModule('/src/features/workbench/model/recoveryText.ts')
  const { meanDifference } = await server.ssrLoadModule('/src/features/workbench/model/visualSamples.ts')
  const text = recoveryText([{ role: 'user', text: '片头' }, { role: 'ai', text: '失败' },
    { role: 'user', mode: 'ask', text: '只读' }, { role: 'user', text: '保留文字' }], 'abc', 2)
  assert.match(text, /片头[\s\S]+保留文字[\s\S]+abc/)
  assert.doesNotMatch(text, /失败|只读/)
  assert.equal(meanDifference([0,0,0,255], [0,0,0,0]), 0)
  assert.equal(meanDifference([255,255,255,255], [0,0,0,255]), 1)
})
