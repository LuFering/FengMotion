import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, mod

before(async () => {
  // 故意不提供 requestAnimationFrame：接口不得依赖它（自动化预览里 rAF 不触发）
  assert.equal(typeof globalThis.requestAnimationFrame, 'undefined')
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  mod = await server.ssrLoadModule('/src/app/themeDebug.ts')
})
after(async () => { await server?.close() })

/** 最小 Document 替身：只实现 themeDebug 用到的部分 */
function fakeDocument(initial = 'dark') {
  const attrs = { 'data-theme': initial }
  const classes = new Set()
  const html = {
    getAttribute: (k) => attrs[k] ?? null,
    setAttribute: (k, v) => { attrs[k] = v },
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  }
  return {
    documentElement: html,
    defaultView: { getComputedStyle: () => ({ color: 'rgb(0, 0, 0)', backgroundColor: 'rgb(1, 1, 1)', borderColor: 'rgb(2, 2, 2)', colorScheme: 'dark' }) },
    querySelectorAll: () => [{}, {}],
  }
}

test('dark: 变体跟随 <html data-theme="dark">，不再只认 .dark class', () => {
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  const line = css.split('\n').find((l) => l.startsWith('@custom-variant dark'))
  assert.ok(line, '缺少 @custom-variant dark 定义')
  assert.match(line, /\[data-theme="dark"\] \*/, 'dark: 变体必须匹配 data-theme="dark" 的后代')
  assert.match(line, /\.dark \*/, '保留局部 .dark 子树（聊天输入框）')
})

test('set 走传入的 changeTheme，并等 data-theme 落地后才返回', async () => {
  const doc = fakeDocument('tactile')
  const calls = []
  // 模拟 React：下一拍才把 data-theme 写到 <html>
  const api = mod.createThemeDebugApi(doc, (t) => { calls.push(t); setTimeout(() => doc.documentElement.setAttribute('data-theme', t), 5) })
  assert.deepEqual(api.list(), ['dark', 'light', 'tactile'])
  assert.equal(await api.set('dark'), 'dark')
  assert.deepEqual(calls, ['dark'])
  assert.equal(api.get(), 'dark')
})

test('未知主题直接拒绝，不调用 changeTheme', async () => {
  const doc = fakeDocument()
  let called = false
  const api = mod.createThemeDebugApi(doc, () => { called = true })
  await assert.rejects(api.set('purple'), /未知主题/)
  assert.equal(called, false)
})

test('切换没生效时超时报错，而不是静默返回旧主题', async () => {
  const doc = fakeDocument('tactile')
  const api = mod.createThemeDebugApi(doc, () => { /* 故意不写 data-theme */ })
  await assert.rejects(api.set('light', { timeoutMs: 30 }), /未在 30ms 内切换到 light（当前 tactile）/)
})

test('audit 附带当前主题与 dark: 变体是否生效', () => {
  const api = mod.createThemeDebugApi(fakeDocument('dark'), () => {})
  const r = api.audit('button', 1)
  assert.equal(r.theme, 'dark')
  assert.equal(r.darkVariantActive, true)
  assert.equal(r.entries.length, 1)
  assert.equal(mod.createThemeDebugApi(fakeDocument('light'), () => {}).audit().darkVariantActive, false)
})
