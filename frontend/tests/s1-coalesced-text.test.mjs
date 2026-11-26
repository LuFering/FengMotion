import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/*
 * useCoalescedText 回归：开发模式 StrictMode 会把 effect 卸载再重挂，
 * 旧实现清理时没复位定时器守卫，重挂后再也不排定时器，流式回复停在第一段。
 *
 * 测试环境没有 DOM 渲染库，这里用一个极简 hook 运行时替换 `react`
 * （只实现 useState / useRef / useEffect，按 React 语义比较依赖、先清理后执行），
 * 并模拟 StrictMode 挂载时的「执行 → 全部清理 → 再执行」。
 */
const FAKE_REACT = `
let current = null
function runEffects(list) {
  for (const h of list) if (h.cleanup) { h.cleanup(); h.cleanup = undefined }
  for (const h of list) { const c = h.create(); h.cleanup = typeof c === 'function' ? c : undefined }
}
export function __mount(fn, props, opts = {}) {
  const inst = { hooks: [], props, out: undefined, rendering: false, dirty: false, alive: true, renders: 0, pending: [] }
  const render = () => {
    if (!inst.alive) throw new Error('setState after unmount')
    inst.rendering = true
    inst.pending = []
    do { inst.dirty = false; current = inst; inst.i = 0; inst.renders++; inst.out = fn(inst.props) } while (inst.dirty)
    current = null
    inst.rendering = false
    runEffects(inst.pending)
  }
  inst.render = render
  render()
  const effects = () => inst.hooks.filter((h) => h.kind === 'effect')
  const strictRemount = () => {
    for (const h of effects()) if (h.cleanup) { h.cleanup(); h.cleanup = undefined }
    for (const h of effects()) { const c = h.create(); h.cleanup = typeof c === 'function' ? c : undefined }
  }
  if (opts.strict) strictRemount()
  return {
    get value() { return inst.out },
    get renders() { return inst.renders },
    update(p) { inst.props = p; render() },
    strictRemount,
    unmount() { for (const h of effects()) if (h.cleanup) { h.cleanup(); h.cleanup = undefined } inst.alive = false },
  }
}
function slot(init) { const inst = current; const i = inst.i++; return inst.hooks[i] ??= init() }
export function useState(init) {
  const inst = current
  const h = slot(() => ({ kind: 'state', value: typeof init === 'function' ? init() : init }))
  h.set ??= (v) => {
    const next = typeof v === 'function' ? v(h.value) : v
    if (Object.is(next, h.value)) return
    h.value = next
    if (inst.rendering) inst.dirty = true
    else inst.render()
  }
  return [h.value, h.set]
}
export function useRef(init) { return slot(() => ({ kind: 'ref', ref: { current: init } })).ref }
export function useEffect(create, deps) {
  const inst = current
  const h = slot(() => ({ kind: 'effect' }))
  const changed = !h.deps || !deps || deps.length !== h.deps.length || deps.some((d, k) => !Object.is(d, h.deps[k]))
  if (changed) { h.create = create; h.deps = deps; inst.pending.push(h) }
}
export default { useState, useRef, useEffect }
`

const fakeReact = {
  name: 's1-fake-react',
  enforce: 'pre',
  resolveId(id) { return id === 'react' ? '\0s1-fake-react' : null },
  load(id) { return id === '\0s1-fake-react' ? FAKE_REACT : null },
}

let server, React, useCoalescedText
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
    plugins: [fakeReact], optimizeDeps: { noDiscovery: true, include: [] },
    /* SSR 默认把 node_modules 依赖外置给 Node 直接加载，会绕过上面的替换插件 */
    ssr: { noExternal: ['react'] },
  })
  React = await server.ssrLoadModule('react')
  useCoalescedText = (await server.ssrLoadModule('/src/features/chat/hooks/reply/useCoalescedText.ts')).useCoalescedText
})
after(async () => { await server?.close() })

const mount = (props, opts) => React.__mount(({ text, live }) => useCoalescedText(text, live), props, opts)

test('throttles: deltas within 50ms land together, no update before the window ends', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = mount({ text: '第 1 段', live: true })
  h.update({ text: '第 1 段第 2 段', live: true })
  assert.equal(h.value, '第 1 段')
  t.mock.timers.tick(20)
  h.update({ text: '第 1 段第 2 段第 3 段', live: true })
  assert.equal(h.value, '第 1 段')
  t.mock.timers.tick(30)
  assert.equal(h.value, '第 1 段第 2 段第 3 段')
  h.unmount()
})

test('keeps advancing while deltas never stop (throttle, not debounce)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let text = 'a'
  const h = mount({ text, live: true })
  const seen = []
  for (let k = 0; k < 30; k++) {
    text += 'x'
    h.update({ text, live: true })
    t.mock.timers.tick(10)
    seen.push(h.value.length)
  }
  /* 300ms 持续输出：至少前进 5 拍，且每拍都追到当时的最新文字附近 */
  assert.ok(new Set(seen).size >= 5, `only ${new Set(seen).size} distinct lengths: ${seen}`)
  assert.ok(seen.at(-1) >= text.length - 5)
  h.unmount()
})

test('StrictMode mount (effects run, cleaned up, run again) still advances', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = mount({ text: '第 1 段', live: true }, { strict: true })
  let text = '第 1 段'
  for (let i = 2; i <= 6; i++) {
    text += `第 ${i} 段`
    h.update({ text, live: true })
    t.mock.timers.tick(60)
    assert.equal(h.value, text, `stuck at round ${i}`)
  }
  h.unmount()
})

test('remount while a timer is pending re-arms it instead of leaving a stale guard', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = mount({ text: 'a', live: true })
  h.update({ text: 'ab', live: true })
  t.mock.timers.tick(20)
  h.strictRemount()
  t.mock.timers.tick(60)
  assert.equal(h.value, 'ab')
  h.update({ text: 'abc', live: true })
  t.mock.timers.tick(60)
  assert.equal(h.value, 'abc')
  h.unmount()
})

test('not live or text replaced shorter: returns latest text immediately', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = mount({ text: 'abc', live: true })
  h.update({ text: 'abcdef', live: true })
  assert.equal(h.value, 'abc')
  h.update({ text: 'xy', live: true })
  assert.equal(h.value, 'xy')
  h.update({ text: 'xyz-final', live: false })
  assert.equal(h.value, 'xyz-final')
  h.unmount()
})

test('unmount cancels the pending timer (no update after unmount)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = mount({ text: 'a', live: true })
  h.update({ text: 'ab', live: true })
  h.unmount()
  assert.doesNotThrow(() => t.mock.timers.tick(200))
})
