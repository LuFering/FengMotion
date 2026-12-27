import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

let server, lazyView, LoadingState
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  })
  ;({ lazyView } = await server.ssrLoadModule('/src/shared/components/lazyView.tsx'))
  ;({ LoadingState } = await server.ssrLoadModule('/src/shared/components/fm/LoadingState.tsx'))
})
after(async () => { await server?.close() })
const settle = () => new Promise(resolve => setImmediate(resolve))

test('预取复用同一份在途请求，打开前不挂载页面，已就绪时跳过占位', async () => {
  const gate = Promise.withResolvers()
  let reads = 0, mounts = 0
  const Page = lazyView('目录', () => { reads++; return gate.promise }, '正在读取目录')
  Page.preload()
  Page.preload()
  assert.equal(reads, 1)
  gate.resolve(({ name }) => { mounts++; return createElement('b', null, name) })
  await settle()
  assert.equal(mounts, 0)
  assert.equal(renderToStaticMarkup(createElement(Page, { name: '我的创作' })), '<b>我的创作</b>')
  assert.equal(reads, 1)
})

test('预取失败不会锁死正式打开，重新进入时用新请求，加载框保留外层导航', async () => {
  let reads = 0
  const gate = Promise.withResolvers()
  const Page = lazyView('参考片库', () => ++reads === 1 ? Promise.reject(new Error('offline')) : gate.promise,
    '正在读取参考片库', ({ label }, content) => createElement('section', null, label, content))
  Page.preload()
  await settle()
  assert.match(renderToStaticMarkup(createElement(Page, { label: '返回项目' })), /返回项目.*正在读取参考片库/)
  assert.equal(reads, 2)
  gate.resolve(() => '影片目录')
  await settle()
  assert.equal(renderToStaticMarkup(createElement(Page)), '影片目录')
})

test('首屏加载和局部加载都提供可读的状态，骨架不可点击，也不虚构进度', () => {
  for (const variant of ['workspace', 'preview', 'settings', 'grid', 'list', 'list-row', 'inline']) {
    const html = renderToStaticMarkup(createElement(LoadingState, { variant, label: '正在读取项目' }))
    assert.equal(html.match(/role="status"/g)?.length, 1)
    assert.match(html, /aria-label="正在读取项目"/)
    assert.match(html, /aria-hidden="true"/)
    assert.doesNotMatch(html, /<button|progressbar|aria-valuenow|没有项目/)
    if (!['inline', 'list-row'].includes(variant)) assert.match(html, />正在读取项目</)
  }
})

test('工作台先后挂载的面板复用已有创作快照，新会话、主动刷新和重新打开仍会读取', async () => {
  const api = await server.ssrLoadModule('/src/api/index.ts')
  const store = await server.ssrLoadModule('/src/features/chat/services/creationTurnsStore.ts')
  const projectId = 'loading-panels'
  let reads = 0
  api.installStudioHttpApi({ http: { get: async () => { reads++; return [] } } })
  const subscriptions = []
  const subscribe = (session = null) => subscriptions.push(store.watchCreation(projectId, session, () => {}))
  const close = () => subscriptions.splice(0).forEach(unsubscribe => unsubscribe())
  try {
    subscribe()
    subscribe()
    await settle()
    assert.equal(store.creationSnapshot(projectId).loaded, true)
    subscribe()
    await settle()
    assert.equal(reads, 1)
    subscribe('new-session')
    await settle()
    assert.equal(reads, 2)
    store.refreshCreation(projectId)
    await settle()
    assert.equal(reads, 3)
    close()
    subscribe()
    await settle()
    assert.equal(reads, 4)
  } finally {
    close()
    api.installStudioHttpApi(null)
  }
})
