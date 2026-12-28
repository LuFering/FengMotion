import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { act, createElement, StrictMode, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'

const root = path.resolve(import.meta.dirname, '..')
const bundle = await build({
  absWorkingDir: root,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  write: false,
  define: { 'import.meta': '{}' },
  alias: { '@': path.join(root, 'src') },
  external: ['react'],
  stdin: {
    resolveDir: root,
    contents: `
      export { createStudioApiClient, installStudioHttpApi } from '@/api'
      export { startPreviewRender, cancelPreviewRender } from '@/api/previewRender'
      export { observeSignals } from '@/shared/lib/islandSignals'
      export { signalActivity, receiveSignal, emptyFeed } from '@/app/islandFeed'
      export { usePreviewRender } from '@/features/workbench/hooks/stage/usePreviewRender'
    `,
  },
})
const mod = { exports: {} }
new Function('require', 'module', 'exports', bundle.outputFiles[0].text)(createRequire(import.meta.url), mod, mod.exports)
const { createStudioApiClient, installStudioHttpApi, startPreviewRender, cancelPreviewRender, usePreviewRender } = mod.exports

const projectId = 'p1'
const sourceHash = 'files=1;sha256=' + 'a'.repeat(64)
const baseUrl = 'http://localhost/api'
const pathPrefix = '/projects/p1/preview-render'
const args = { projectId, currentSourceHash: sourceHash, enabled: true, liveMode: true, invalidationBusy: false, draftDirty: true, filmUrl: null }
const idle = { projectId, sourceHash, state: 'idle' }
const rendering = { ...idle, state: 'rendering', progressPercent: 12 }
const ready = { ...idle, state: 'ready', videoPath: pathPrefix + '/video/0123456789abcdef.mp4', durationSeconds: 8.5, width: 1280, height: 720, fps: 30 }

// 组件不输出 DOM。提供根节点的事件接口，在 Node 里运行真实的 StrictMode、effect 清理与重挂载。
async function mount(t, replies, overrides = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  globalThis.window = Object.assign(new EventTarget(), { HTMLIFrameElement: class {} })
  const container = createRoot({
    nodeType: 1, tagName: 'DIV', addEventListener() {},
    ownerDocument: { addEventListener() {}, defaultView: window },
  })
  const calls = []
  const api = createStudioApiClient({
    config: { baseUrl, timeoutMs: 0 },
    deps: { fetchImpl: async (href, { method, signal, keepalive }) => {
      const url = new URL(href)
      calls.push({ method, keepalive, path: url.pathname, query: Object.fromEntries(url.searchParams), signal })
      if (method === 'DELETE') return Response.json({ ...idle, state: 'cancelled' })
      const reply = await replies.shift()
      return reply instanceof Response ? reply : Response.json(reply)
    } },
  })
  installStudioHttpApi(api)
  let control
  function Probe(props) {
    const value = usePreviewRender(props)
    useLayoutEffect(() => { control = value })
    return null
  }
  let props = { ...args, ...overrides }
  const update = async changes => {
    props = { ...props, ...changes }
    await act(async () => container.render(createElement(StrictMode, null, createElement(Probe, props))))
  }
  const unmount = () => act(async () => container.unmount())
  t.after(async () => {
    await unmount()
    installStudioHttpApi(null)
    delete globalThis.IS_REACT_ACT_ENVIRONMENT
    delete globalThis.window
  })
  await update({})
  return {
    get current() { return control },
    get methods() { return calls.map(call => call.method) },
    calls, http: api.http, update, unmount,
    tick: ms => act(async () => t.mock.timers.tick(ms)),
    trigger: () => act(async () => control.trigger()),
  }
}

test('工作稿与正式成片一致时立即提供播放源，关闭和重启都没有后台请求', async t => {
  const filmUrl = '/film/latest.mp4'
  const view = await mount(t, [], { draftDirty: false, filmUrl })
  assert.equal(view.current.video.url, filmUrl)
  assert.equal(view.current.video.sourceHash, sourceHash)
  assert.equal(view.current.disabled, false)
  await view.tick(3000)
  await view.trigger()
  assert.equal(view.current.disabled, true)
  assert.equal(view.current.video, null)
  await view.trigger()
  assert.equal(view.current.video.url, filmUrl)
  await view.update({ invalidationBusy: true })
  assert.equal(view.current.video, null)
  await view.tick(3000)
  assert.deepEqual(view.calls, [])
})

test('无源码、空工作稿、禁用、忙态和离开实时模式不请求，切换指纹重新防抖', async t => {
  const view = await mount(t, [{ ...ready, sourceHash: 'opaque' }], { currentSourceHash: null })
  for (const change of [
    { currentSourceHash: null }, { currentSourceHash: ' ' }, { currentSourceHash: 'files=0;sha256=empty' },
    { enabled: false }, { liveMode: false }, { invalidationBusy: true },
  ]) {
    await view.update({ ...args, ...change })
    await view.tick(3000)
    assert.equal(view.current.video, null)
  }
  await view.update({ ...args, draftDirty: null, filmUrl: '/old.mp4' })
  await view.tick(1600)
  await view.update({ currentSourceHash: 'opaque' })
  await view.tick(1699)
  assert.deepEqual(view.calls, [])
  await view.tick(1)
  assert.equal(view.current.video.url, baseUrl + ready.videoPath)
  await view.update({ currentSourceHash: null })
  assert.equal(view.current.video, null)
  assert.deepEqual(view.methods, ['GET'])
})

test('缓存未命中才提交后台请求，轮询到 ready 后停止，返回真实元数据', async t => {
  const view = await mount(t, [idle, rendering, { ...rendering, progressPercent: 62 }, ready], { draftDirty: false })
  await view.tick(1700)
  assert.deepEqual(view.methods, ['GET', 'POST'])
  assert.equal(view.current.rendering, true)
  assert.equal(view.current.progressPercent, 12)
  const [inspect, start] = view.calls
  assert.equal(inspect.path, '/api' + pathPrefix)
  assert.deepEqual(inspect.query, {})
  assert.ok(start.query.requestId)
  assert.deepEqual(start.query, { background: 'true', sourceHash, requestId: start.query.requestId })
  await view.tick(700)
  assert.equal(view.current.progressPercent, 62)
  await view.tick(700)
  assert.equal(view.current.rendering, false)
  assert.equal(view.current.progressPercent, null)
  assert.deepEqual(view.current.video, {
    projectId, sourceHash, url: baseUrl + ready.videoPath,
    durationSeconds: 8.5, width: 1280, height: 720, fps: 30,
  })
  await view.tick(3000)
  await view.unmount()
  assert.deepEqual(view.methods, ['GET', 'POST', 'GET', 'GET'])
})

test('首次查询命中他人已启动的渲染时只轮询，退出不取消', async t => {
  const view = await mount(t, [rendering, rendering])
  await view.tick(1700)
  await view.tick(700)
  assert.equal(view.current.rendering, true)
  await view.trigger()
  await view.tick(3000)
  assert.equal(view.current.rendering, false)
  assert.deepEqual(view.methods, ['GET', 'GET'])
})

test('首次查询迟到时不提交，重新进入同项目同稿也不沿用旧结果', async t => {
  const late = Promise.withResolvers()
  const view = await mount(t, [late.promise, ready])
  await view.tick(1700)
  await view.update({ projectId: 'p2' })
  assert.ok(view.calls[0].signal.aborted)
  await view.update({ projectId })
  await act(async () => late.resolve(idle))
  assert.deepEqual(view.methods, ['GET'])
  await view.tick(1700)
  assert.ok(view.current.video)
  await view.update({ enabled: false })
  await view.update({ enabled: true })
  assert.equal(view.current.video, null)
})

test('关闭时取消尚未响应的 POST，重启分配新请求 ID，不接纳同稿旧响应', async t => {
  const late = Promise.withResolvers()
  const view = await mount(t, [idle, late.promise, idle, rendering])
  await view.tick(1700)
  await view.trigger()
  assert.deepEqual(view.methods, ['GET', 'POST', 'DELETE'])
  const [, first, cancel] = view.calls
  assert.ok(first.signal.aborted)
  assert.deepEqual(cancel.query, { background: 'true', requestId: first.query.requestId })
  assert.equal(cancel.signal.aborted, false)
  await view.trigger()
  await view.tick(1700)
  assert.notEqual(view.calls[4].query.requestId, first.query.requestId)
  await act(async () => late.resolve(ready))
  assert.equal(view.current.video, null)
  assert.equal(view.current.rendering, true)
  await view.unmount()
  assert.deepEqual(view.methods, ['GET', 'POST', 'DELETE', 'GET', 'POST', 'DELETE'])
  assert.equal(view.calls[5].query.requestId, view.calls[4].query.requestId)
})

for (const change of [
  { projectId: 'p2' }, { currentSourceHash: 'other' }, { enabled: false }, { invalidationBusy: true },
  { liveMode: false }, { draftDirty: false, filmUrl: '/film.mp4' },
]) {
  test(`轮询中 ${JSON.stringify(change)} 立即撤销原任务，恢复后隔离迟到响应`, async t => {
    const late = Promise.withResolvers()
    const view = await mount(t, [idle, rendering, late.promise, ready])
    await view.tick(1700)
    await view.tick(700)
    await view.update(change)
    assert.equal(view.current.rendering, false)
    assert.deepEqual(view.methods, ['GET', 'POST', 'GET', 'DELETE'])
    assert.ok(view.calls[2].signal.aborted)
    assert.equal(view.calls[3].path, '/api' + pathPrefix)
    assert.equal(view.calls[3].query.requestId, view.calls[1].query.requestId)
    await view.update(args)
    await act(async () => late.resolve(ready))
    assert.equal(view.current.video, null)
    assert.equal(view.current.failed, false)
    await view.tick(1700)
    assert.equal(view.current.video.url, baseUrl + ready.videoPath)
  })
}

test('缓存、提交和轮询逐次核对项目与指纹，异常后仅点击重试才会重新提交', async t => {
  const view = await mount(t, [
    { ...ready, projectId: 'p2' }, idle, { ...ready, sourceHash: 'other' },
    idle, rendering, { ...ready, sourceHash: null },
    idle, Response.json({ message: 'busy' }, { status: 409 }),
    { ...idle, state: 'failed' }, ready,
  ])
  for (let attempt = 0; attempt < 4; attempt++) {
    await view.tick(1700)
    await view.tick(700)
    assert.equal(view.current.failed, true)
    assert.equal(view.current.video, null)
    const count = view.calls.length
    await view.tick(10_000)
    assert.equal(view.calls.length, count)
    await view.trigger()
    assert.equal(view.current.failed, false)
    assert.equal(view.current.disabled, false)
  }
  await view.tick(1700)
  assert.equal(view.current.video.url, baseUrl + ready.videoPath)
})

test('轮询请求失败后撤销后台任务，不再轮询，点击重试可复用后来生成的缓存', async t => {
  const view = await mount(t, [idle, rendering, Response.json({}, { status: 500 }), ready])
  await view.tick(1700)
  await view.tick(700)
  assert.equal(view.current.failed, true)
  assert.equal(view.current.rendering, false)
  await view.tick(3000)
  assert.deepEqual(view.methods, ['GET', 'POST', 'GET', 'DELETE'])
  assert.equal(view.calls[3].query.requestId, view.calls[1].query.requestId)
  await view.trigger()
  await view.tick(1700)
  assert.equal(view.current.video.url, baseUrl + ready.videoPath)
  assert.deepEqual(view.methods, ['GET', 'POST', 'GET', 'DELETE', 'GET'])
})

test('不带后台参数时手动启动和取消仍使用原始接口', async t => {
  const view = await mount(t, [rendering], { enabled: false })
  await startPreviewRender(view.http, 'manual 1')
  await cancelPreviewRender(view.http, 'manual 1')
  assert.deepEqual(view.methods, ['POST', 'DELETE'])
  for (const call of view.calls) {
    assert.equal(call.path, '/api/projects/manual%201/preview-render')
    assert.deepEqual(call.query, {})
  }
})

test('页面离开时在卸载前撤销本轮预热，从往返缓存恢复后重新核对', async t => {
  const view = await mount(t, [idle, rendering, ready])
  await view.tick(1700)
  await act(async () => window.dispatchEvent(new Event('pagehide')))
  assert.deepEqual(view.methods, ['GET', 'POST', 'DELETE'])
  assert.equal(view.calls.at(-1).keepalive, true)
  assert.equal(view.calls.at(-1).query.requestId, view.calls[1].query.requestId)
  await view.tick(3000)
  assert.equal(view.calls.length, 3)
  await act(async () => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })))
  await view.tick(1700)
  assert.ok(view.current.video)
})

test('主任务抢占后自动退让，待项目空闲再核对当前稿', async t => {
  const busy = Response.json({ code: 'project_busy', message: '制作中' }, { status: 409 })
  let rechecks = 0
  const view = await mount(t, [idle, rendering, { ...idle, state: 'cancelled' }, idle, busy, ready],
    { refreshWorktree: async () => { rechecks++ } })
  await view.tick(1700)
  await view.tick(700)
  assert.equal(view.current.failed, false)
  assert.equal(view.current.rendering, false)
  assert.equal(rechecks, 1)
  await view.tick(1700)
  assert.equal(view.current.failed, false)
  assert.equal(rechecks, 2)
  await view.tick(1700)
  assert.ok(view.current.video)
})

test('解码失败清除就绪标志，只有本轮播放源的错误可以生效', async t => {
  const view = await mount(t, [ready, ready])
  await view.tick(1700)
  const old = view.current.mediaError
  await act(async () => old())
  assert.equal(view.current.video, null)
  assert.equal(view.current.failed, true)
  await view.trigger()
  await view.tick(1700)
  await act(async () => old())
  assert.ok(view.current.video)
  assert.equal(view.current.failed, false)
})

for (const result of [ready, { ...idle, state: 'failed' }]) {
  test('预渲染进度只更新灵动岛外环，终态轻提示保留 2.5 秒：' + result.state, async t => {
    const view = await mount(t, [idle, rendering, result])
    const { observeSignals, signalActivity, receiveSignal, emptyFeed } = mod.exports
    let feed = emptyFeed
    t.after(observeSignals(signal => {
      feed = receiveSignal(feed, signalActivity(signal, []), 1000)
    }))
    await view.tick(1700)
    assert.equal(feed.items.length, 1)
    assert.equal(feed.items[0].source, 'proxy')
    assert.equal(feed.items[0].ambient, true)
    assert.equal(feed.items[0].progress, 0.12)
    await view.tick(700)
    assert.equal(feed.items.length, 1)
    const item = feed.items[0]
    assert.equal(item.ambient, true)
    assert.equal(item.status, result === ready ? 'done' : 'failed')
    assert.equal(item.stage, result === ready ? '流畅代理已就绪' : '流畅代理暂时不可用')
    assert.equal(item.expires, 3500)
  })
}
