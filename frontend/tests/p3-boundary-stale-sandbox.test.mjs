/**
 * Stage 3 回归：边界与异常态归一化、后台刷新旧数据保留、真实身份占位守卫与沙箱/消息源安全。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, fxMod, refMod, harnessMod, boundMod, liveMod, htmlMod, appMod, apiClient, apiErrors

before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  })
  fxMod = await server.ssrLoadModule('/src/features/fx/hooks/useFxPreviews.ts')
  refMod = await server.ssrLoadModule('/src/features/reference/hooks/useRefCatalogLoad.ts')
  harnessMod = await server.ssrLoadModule('/src/features/harness/hooks/useHarnesses.ts')
  boundMod = await server.ssrLoadModule('/src/features/workbench/hooks/session/useBoundSession.ts')
  liveMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  htmlMod = await server.ssrLoadModule('/src/features/scene-editor/model/sceneFile.ts')
  appMod = await server.ssrLoadModule('/src/app/navigationMessage.ts')
  apiClient = await server.ssrLoadModule('/src/api/index.ts')
  apiErrors = await server.ssrLoadModule('/src/api/errors.ts')
})

after(async () => {
  await server?.close()
})

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

/* ------------------------------------------------------------------ */
/* 1. HtmlScenePreview: 安全相对路径 & postMessage origin 守卫          */
/* ------------------------------------------------------------------ */

test('isSafeRelativeSceneFile：放行合法相对路径，拒绝穿越、绝对路径、反斜杠与任意 URL scheme', () => {
  const valid = [
    'scene.html',
    'scenes/intro.html',
    'film/compositions/s01_v2.html',
    'dir-a/sub_b/01.html',
  ]
  for (const p of valid) {
    assert.equal(htmlMod.isSafeRelativeSceneFile(p), true, `应放行合法相对路径: ${p}`)
  }

  const invalid = [
    '',
    '   ',
    null,
    undefined,
    '../secret',
    '../secret.html',
    'scenes/../../secret.html',
    '%2e%2e/secret.html',
    '/etc/passwd',
    '//evil.com/x.html',
    'a\\b.html',
    '\\windows\\system32',
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'http://evil.com/scene.html',
    'https://evil.com/scene.html',
    'blob:https://evil.com/123',
    ' scenes/intro.html',
    'scenes/intro.html\n',
  ]
  for (const p of invalid) {
    assert.equal(htmlMod.isSafeRelativeSceneFile(p), false, `应拒绝不安全路径: ${String(p)}`)
  }
})

test('HtmlScenePreview 源码契约：校验 event.origin 且非法路径显示明确中文错误不渲染 iframe', () => {
  const code = src('features/scene-editor/components/HtmlScenePreview.tsx')
  assert.match(code, /event\.origin !== window\.location\.origin/)
  assert.match(code, /源场景路径无效，已阻止加载。/)
  assert.match(code, /isSafeRelativeSceneFile\(sourceFile\)/)
})

/* ------------------------------------------------------------------ */
/* 2. App.tsx: postMessage 导航源收紧（拒绝 'null' 与跨源）              */
/* ------------------------------------------------------------------ */

test('isTrustedNavMessage：允许同源与自身窗口，拒绝 null 沙箱源与跨源', () => {
  assert.equal(appMod.isTrustedNavMessage('http://localhost:5173', 'http://localhost:5173', false), true, '严格同源放行')
  assert.equal(appMod.isTrustedNavMessage('null', 'http://localhost:5173', false), false, '沙箱 null 源必须拒绝')
  assert.equal(appMod.isTrustedNavMessage('null', 'null', false), false, '双方均为 null 源仍必须拒绝')
  assert.equal(appMod.isTrustedNavMessage('https://evil.example', 'http://localhost:5173', false), false, '跨源必须拒绝')
  assert.equal(appMod.isTrustedNavMessage('', 'http://localhost:5173', false), false, '空 origin 必须拒绝')
  assert.equal(appMod.isTrustedNavMessage('null', 'http://localhost:5173', true), true, '当前窗口自身发送放行')
})

test('App.tsx 源码契约：不再接受 e.origin === "null"，且保留 P1-C CreationGate 逻辑', () => {
  const code = src('app/App.tsx')
  assert.doesNotMatch(code, /e\.origin !== 'null'/)
  assert.match(code, /isTrustedNavMessage\(e\.origin, window\.location\.origin, e\.source === window\)/)
  assert.match(code, /CreationGate/)
  assert.match(code, /startBlankCreation/)
  assert.match(code, /locationRef/)
})

/* ------------------------------------------------------------------ */
/* 3. useFxPreviews: 畸形快照防御 & 后台刷新失败不清空快照                */
/* ------------------------------------------------------------------ */

test('useFxPreviews：batch 缺失或畸形时不抛 TypeError，items 缺失时归一化为空数组', () => {
  assert.equal(fxMod.isFxPreviewBusy(null), false)
  assert.equal(fxMod.isFxPreviewBusy(undefined), false)
  assert.equal(fxMod.isFxPreviewBusy({}), false, '空对象不崩')
  assert.equal(fxMod.isFxPreviewBusy({ queued: undefined, batch: undefined, current: null }), false, '缺少 batch 不崩')
  assert.equal(fxMod.isFxPreviewBusy({ queued: 2 }), true)
  assert.equal(fxMod.isFxPreviewBusy({ current: { project: 'p', path: 'a.tsx', state: 'rendering', file: null, percent: 50, position: null, error: null } }), true)
  assert.equal(fxMod.isFxPreviewBusy({ batch: { active: true } }), true)
  assert.equal(fxMod.isFxPreviewBusy({ batch: { active: false }, queued: 0, current: null }), false)

  assert.deepEqual(fxMod.normalizeFxPreviewItems(null), [])
  assert.deepEqual(fxMod.normalizeFxPreviewItems({ items: undefined }), [])
  assert.deepEqual(fxMod.normalizeFxPreviewItems({ items: 'bad' }), [])
  const sample = [{ project: 'p1', path: 'a.tsx', state: 'ready', file: 'f.mp4', percent: 100, position: null, error: null }]
  assert.deepEqual(fxMod.normalizeFxPreviewItems({ items: sample }), sample)

  // reconcileOptimisticPreviews：已出现在后端的 key 被移除，未出现且仍在 requested 中的保留
  const prevOpt = {
    'p1|a.tsx': { project: 'p1', path: 'a.tsx', state: 'queued', file: null, percent: null, position: 1, error: null },
    'p1|b.tsx': { project: 'p1', path: 'b.tsx', state: 'queued', file: null, percent: null, position: 2, error: null },
  }
  const nextOpt = fxMod.reconcileOptimisticPreviews(prevOpt, sample, new Set(['p1|a.tsx', 'p1|b.tsx']))
  assert.deepEqual(Object.keys(nextOpt), ['p1|b.tsx'])
})

test('useFxPreviews 源码契约：refresh 失败不把 snapshot 置空', () => {
  const code = src('features/fx/hooks/useFxPreviews.ts')
  assert.doesNotMatch(code, /setSnapshot\(null\)/)
  assert.doesNotMatch(code, /s\.batch\.active/)
  assert.match(code, /s\.batch\?\.active/)
})

/* ------------------------------------------------------------------ */
/* 4. useRefCatalogLoad: 响应归一化 & reload 失败保留旧数据              */
/* ------------------------------------------------------------------ */

test('useRefCatalogLoad：四项响应缺失/非数组时安全归一化，不抛异常', () => {
  const out = refMod.normalizeRefCatalogPayload(
    null,
    'not-an-array',
    { favorites: null, recent: undefined },
    [{ id: 'c1', name: '合集', note: '', segmentIds: null }],
  )
  assert.deepEqual(out.videos, [])
  assert.deepEqual(out.segments, [])
  assert.deepEqual(out.collections, [{ id: 'c1', name: '合集', note: '', segmentIds: [] }])
  assert.deepEqual(out.stored, { favorites: [], recent: [], memberships: { c1: [] } })

  const outAllNull = refMod.normalizeRefCatalogPayload(undefined, undefined, null, null)
  assert.deepEqual(outAllNull.videos, [])
  assert.deepEqual(outAllNull.segments, [])
  assert.deepEqual(outAllNull.collections, [])
  assert.deepEqual(outAllNull.stored, { favorites: [], recent: [], memberships: {} })
})

test('useRefCatalogLoad 源码契约：catch 分支仅设置 catalogError，不清空已加载的目录', () => {
  const code = src('features/reference/hooks/useRefCatalogLoad.ts')
  const catchBlock = code.slice(code.indexOf('catch (error)'), code.indexOf('finally'))
  assert.match(catchBlock, /setCatalogError\(/)
  assert.doesNotMatch(catchBlock, /setVideos\(|setSegments\(|setCollections\(|setStored\(/)
})

/* ------------------------------------------------------------------ */
/* 5. useHarnesses: 后台/手动重探失败时保留上次成功缓存的引擎与模型        */
/* ------------------------------------------------------------------ */

test('useHarnesses：ready 后重探遇网络/5xx 失败，保留已缓存 harnesses 与 modelsByHarness 并给诚实说明', async () => {
  harnessMod.resetHarnessProbeCache()
  const dsh = { id: 'dsh-sdk', name: 'DeepSeek', status: 'available', note: null }
  const model = { id: 'deepseek-v4.1-flash', label: 'DeepSeek Flash', default: true }
  let failProbe = false

  apiClient.installStudioHttpApi({
    system: {
      capabilities: async () => {
        if (failProbe) throw new Error('网络超时')
        return { agent: { status: 'available' } }
      },
    },
    harnesses: {
      list: async () => {
        if (failProbe) throw new Error('502 Bad Gateway')
        return { items: [dsh], cachedAt: '2026-12-20T12:00:00Z' }
      },
      models: async () => {
        if (failProbe) throw new Error('502 Bad Gateway')
        return [model]
      },
    },
  })

  // 第一次探测成功
  await harnessMod.refreshHarnesses(true)
  const first = harnessMod.getHarnessProbeSnapshot()
  assert.equal(first.listState, 'ready')
  assert.equal(first.harnesses.length, 1)
  assert.equal(harnessMod.availabilityOf(first, 'deepseek').state, 'available')
  assert.equal(harnessMod.modelsOf(first, 'deepseek').models[0]?.id, 'deepseek-v4.1-flash')

  // 后续重探失败（5xx / 网络中断）：保留缓存清单与模型，不清空
  failProbe = true
  await harnessMod.refreshHarnesses(true)
  const afterFail = harnessMod.getHarnessProbeSnapshot()
  assert.equal(afterFail.listState, 'ready', '保留可用态而非退化清空')
  assert.equal(afterFail.harnesses.length, 1, '保留已探测引擎')
  assert.equal(afterFail.cachedAt, '2026-12-20T12:00:00Z', '保留上次检测时间')
  assert.equal(afterFail.stale, true)
  assert.equal(harnessMod.availabilityOf(afterFail, 'deepseek').state, 'unknown', '过期目录仅供查看，不允许据此发送')
  assert.deepEqual(harnessMod.modelsOf(afterFail, 'deepseek').models.map((m) => m.id), ['deepseek-v4.1-flash'])
  assert.match(afterFail.note ?? '', /502 Bad Gateway/)
  assert.match(afterFail.note ?? '', /上次检测结果/)
})

test('useHarnesses：首次探测失败（无历史 ready 缓存）或明确 not_implemented 仍如实进入失败/未实现态', () => {
  const err500 = new Error('Internal Server Error')
  const firstFail = harnessMod.mergeHarnessProbeResult({
    prevReady: null,
    currentModels: {},
    accessResult: { status: 'rejected', reason: err500 },
    listResult: { status: 'rejected', reason: err500 },
  })
  assert.equal(firstFail.probe.listState, 'failed')
  assert.deepEqual(firstFail.probe.harnesses, [])

  const notImpl = new apiErrors.ApiError({ status: 404, code: 'not_found', message: 'Not Found' })
  const prevReady = {
    access: 'available',
    harnesses: [{ id: 'dsh-sdk', name: 'DeepSeek', status: 'available' }],
    cachedAt: '2026-12-20T12:00:00Z',
    modelsByHarness: { 'dsh-sdk': [{ id: 'm1', label: 'M1' }] },
  }
  const notImplRes = harnessMod.mergeHarnessProbeResult({
    prevReady,
    currentModels: prevReady.modelsByHarness,
    accessResult: { status: 'fulfilled', value: { agent: { status: 'unavailable' } } },
    listResult: { status: 'rejected', reason: notImpl },
  })
  assert.equal(notImplRes.probe.listState, 'not_implemented')
  assert.deepEqual(notImplRes.probe.harnesses, [])
})

/* ------------------------------------------------------------------ */
/* 6. useBoundSession: 移除 PROJECTS[0] 静默回退，返回真实 ID 占位       */
/* ------------------------------------------------------------------ */

test('useBoundSession：找不到 projectId 时返回绑定到真实 ID 的未命名占位，不再回退到 PROJECTS[0]', () => {
  const realProjects = [{
    id: 'proj-a', name: '项目 A', tagline: '说明', stage: 'editing', duration: 12,
    doneClips: 1, totalClips: 3, segments: 2, compositions: 1, cover: '', path: '/a', updatedAt: '2026-12-20T00:00:00Z',
  }]

  const hit = boundMod.resolveBoundProject(realProjects, 'proj-a')
  assert.equal(hit.project.id, 'proj-a')
  assert.equal(hit.project.name, '项目 A')
  assert.equal(hit.catalog.length, 1)

  const missWithList = boundMod.resolveBoundProject(realProjects, 'proj-new-123')
  assert.equal(missWithList.project.id, 'proj-new-123', '占位必须绑定真实 projectId')
  assert.equal(missWithList.project.name, '未命名项目')
  assert.equal(missWithList.project.stage, 'draft')
  assert.equal(missWithList.catalog.length, 1)

  const missEmpty = boundMod.resolveBoundProject(undefined, 'proj-empty-999')
  assert.deepEqual(missEmpty.catalog, [], '空项目目录不得注入演示种子 PROJECTS')
  assert.equal(missEmpty.project.id, 'proj-empty-999')
  assert.notEqual(missEmpty.project.id, 'token')
  assert.equal(missEmpty.project.name, '未命名项目')
})

test('useBoundSession 源码契约：不再导入或回退到静态 PROJECTS 种子', () => {
  const code = src('features/workbench/hooks/session/useBoundSession.ts')
  assert.doesNotMatch(code, /import\s*\{[^}]*\bPROJECTS\b/)
  assert.doesNotMatch(code, /:\s*PROJECTS\b/)
  assert.doesNotMatch(code, /catalog\[0\]/)
})

/* ------------------------------------------------------------------ */
/* 7. useLivePreview: 心跳瞬时失败保活 & 卸载/切项目结算挂起截帧          */
/* ------------------------------------------------------------------ */

test('useLivePreview：已存活连接遇到单次心跳失败时保留 url，连续达阈值或 not_found 才清空', () => {
  const liveConn = { key: 'p1', url: 'http://127.0.0.1:4173', message: '' }

  // 首次启动失败（无存活 url）：立即进入失败态
  const initFail = liveMod.nextConnAfterHeartbeatFailure({
    prev: null, connKey: 'p1', consecutiveFailures: 1, isNotFound: false, message: '连接超时',
  })
  assert.equal(initFail.url, null)
  assert.equal(initFail.message, '连接超时')

  // 已存活后第 1 次心跳瞬时失败：保持原 url 不拆 iframe
  const blip1 = liveMod.nextConnAfterHeartbeatFailure({
    prev: liveConn, connKey: 'p1', consecutiveFailures: 1, isNotFound: false, message: '临时抖动',
  })
  assert.equal(blip1, liveConn)
  assert.equal(blip1.url, 'http://127.0.0.1:4173')

  // 连续第 2 次失败（达到阈值）：清空 url 并上报错误
  const blip2 = liveMod.nextConnAfterHeartbeatFailure({
    prev: liveConn, connKey: 'p1', consecutiveFailures: liveMod.HEARTBEAT_FAILURE_THRESHOLD, isNotFound: false, message: '服务已停止',
  })
  assert.equal(blip2.url, null)
  assert.equal(blip2.message, '服务已停止')

  // 遇到 not_found：即使第 1 次失败也立即清空
  const notFound = liveMod.nextConnAfterHeartbeatFailure({
    prev: liveConn, connKey: 'p1', consecutiveFailures: 1, isNotFound: true, message: '后端还不支持实时预览',
  })
  assert.equal(notFound.url, null)
  assert.equal(notFound.message, '后端还不支持实时预览')
})

test('useLivePreview：settlePendingCaptures 结算并清空所有挂起的截帧请求，调用方不会永久挂死', () => {
  const settled = []
  const pending = new Map([
    ['cap-1', (r) => settled.push(['cap-1', r])],
    ['cap-2', (r) => settled.push(['cap-2', r])],
  ])
  const count = liveMod.settlePendingCaptures(pending)
  assert.equal(count, 2)
  assert.equal(pending.size, 0)
  assert.deepEqual(settled, [
    ['cap-1', { ok: false, message: '实时预览已关闭', frame: 0 }],
    ['cap-2', { ok: false, message: '实时预览已关闭', frame: 0 }],
  ])
  // 再次调用幂等
  assert.equal(liveMod.settlePendingCaptures(pending), 0)
})
