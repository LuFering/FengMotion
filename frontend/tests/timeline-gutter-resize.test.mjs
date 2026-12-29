import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const HOOK_PATH = '/src/features/workbench/hooks/stage/useTimelineGutter.ts'
const KEY = 'fm-tl-gutter-width'

// Node 无 DOM。沿用 s1-coalesced-text 的虚拟 React，手动重渲染，实际调用 Hook 的事件处理器。
const hooks = `
let slots, index, effects
export function render(hook, hasBot, node) {
  if (node) { slots = []; effects = [] }
  index = 0
  const result = hook(hasBot)
  if (!node) return result
  result.containerRef.current = node
  const cleanup = effects.map(effect => effect())
  effects = null
  return () => cleanup.forEach(fn => fn?.())
}
export function useState(initial) {
  const i = index++
  if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
  return [slots[i], next => { slots[i] = next }]
}
export function useRef(current) { return useState({ current })[0] }
export function useLayoutEffect(fn) { effects?.push(fn) }
export function useCallback(fn) { return fn }
`
let server, mod, render
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] }, ssr: { noExternal: ['react'] },
    plugins: [{
      name: 'timeline-gutter-hooks', enforce: 'pre',
      resolveId: id => id === 'react' ? '\0gutter-hooks' : null,
      load: id => id === '\0gutter-hooks' ? hooks : null,
    }],
  })
  render = (await server.ssrLoadModule('react')).render
  mod = await server.ssrLoadModule(HOOK_PATH)
})
after(async () => { await server?.close() })

test('轨头 152–380px，优先留足 260px 轨道，最窄退让到 124px', () => {
  const { clampTimelineGutterWidth: clamp } = mod
  assert.deepEqual([mod.MIN_TIMELINE_GUTTER, mod.MAX_TIMELINE_GUTTER, mod.MIN_TIMELINE_LANE], [152, 380, 260])
  assert.equal(clamp(100, 900), 152)
  assert.equal(clamp(999, 900), 380)
  assert.equal(clamp(321.7, 900), 322)
  assert.equal(clamp(340, 520.9), 260)
  assert.equal(clamp(340, 412), 152)
  assert.equal(clamp(340, 400), 140)
  assert.equal(clamp(340, 384), 124)
  assert.equal(clamp(340, 300), 124)
})

function mount(t, saved) {
  const storage = new Map([[KEY, saved]])
  const node = { clientWidth: 1032 }
  let resize, captured
  const globals = {
    window: new EventTarget(),
    localStorage: {
      getItem: key => storage.get(key) ?? null,
      removeItem: key => storage.delete(key),
      setItem: (key, value) => storage.set(key, value),
    },
    getComputedStyle: () => ({ paddingLeft: '16px', paddingRight: '16px' }),
    ResizeObserver: class {
      constructor(fn) { resize = width => fn([{ contentRect: { width } }]) }
      observe(element) { assert.equal(element, node) }
      disconnect() { resize = null }
    },
  }
  const restore = Object.entries(globals).map(([key, value]) => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    return () => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  const unmount = render(mod.useTimelineGutter, false, node)
  t.after(() => {
    unmount()
    restore.forEach(fn => fn())
    assert.equal(resize, null)
  })
  const state = (hasBot = false) => render(mod.useTimelineGutter, hasBot)
  const target = {
    focus() {},
    setPointerCapture(id) { captured = id },
    hasPointerCapture: id => captured === id,
    releasePointerCapture() { captured = undefined },
  }
  const pointer = (type, clientX, pointerId = 1) => state().separatorProps[type]({
    clientX, pointerId, button: 0, isPrimary: true, currentTarget: target, preventDefault() {},
  })
  const key = (key, shiftKey = false) => {
    let prevented = false, stopped = false
    state().separatorProps.onKeyDown({
      key, shiftKey, nativeEvent: {}, preventDefault() { prevented = true }, stopPropagation() { stopped = true },
    })
    assert.equal(prevented && stopped, key !== '/')
  }
  return { state, resize, pointer, key, saved: () => storage.get(KEY), captured: () => captured }
}

test('自动宽度基于内容盒，随 Bot 徽标和容器大小调整', t => {
  const { state, resize } = mount(t, 'invalid')
  assert.equal(state().width, 210)
  assert.equal(state(true).width, 220)
  resize(600)
  assert.equal(state().width, 192)
  assert.equal(state(true).width, 204)
  resize(1500)
  assert.equal(state().width, 224)
  assert.equal(state(true).width, 240)
})

test('读取偏好后只夹逼有效宽度，容器还原时保留原值', t => {
  const { state, resize, saved, key } = mount(t, '340')
  assert.equal(state().width, 340)
  resize(520)
  assert.equal(state().max, 260)
  assert.equal(state().width, 260)
  key('ArrowRight')
  resize(400)
  assert.equal(state().min, 140)
  assert.equal(state().max, 140)
  assert.equal(saved(), '340')
  resize(1000)
  assert.equal(state().width, 340)
})

test('指针捕获、松手保存、取消和丢失捕获回滚、双击恢复自动', t => {
  const { state, pointer, saved, captured } = mount(t)
  pointer('onPointerDown', 50)
  assert.equal(captured(), 1)
  pointer('onPointerMove', 150)
  assert.equal(state().resizing, true)
  assert.equal(state().width, 310)
  assert.equal(saved(), undefined)
  pointer('onPointerUp', 160, 2)
  assert.equal(state().resizing, true)
  pointer('onPointerUp', 160)
  pointer('onLostPointerCapture', 160)
  assert.equal(state().resizing, false)
  assert.equal(captured(), undefined)
  assert.equal(saved(), '320')
  for (const end of ['onPointerCancel', 'onLostPointerCapture']) {
    pointer('onPointerDown', 250)
    pointer('onPointerMove', 10)
    assert.equal(state().width, 152)
    pointer(end, 10)
    assert.equal(state().resizing, false)
    assert.equal(state().width, 320)
    assert.equal(saved(), '320')
  }
  state().separatorProps.onDoubleClick()
  assert.equal(saved(), undefined)
  assert.equal(state().width, 210)
})

test('方向键步长 12 / 36，保留搜索快捷键，Home、Escape 和工作台重置清除偏好', t => {
  const { state, key, saved, pointer } = mount(t)
  key('ArrowRight')
  assert.equal(saved(), '222')
  key('ArrowLeft')
  assert.equal(saved(), '210')
  key('ArrowLeft', true)
  assert.equal(saved(), '174')
  key('/')
  assert.equal(saved(), '174')
  key('Home')
  assert.equal(saved(), undefined)
  key('ArrowRight', true)
  assert.equal(saved(), '246')
  pointer('onPointerDown', 100)
  pointer('onPointerMove', 200)
  key('Escape')
  pointer('onPointerUp', 200)
  assert.equal(state().width, 210)
  assert.equal(saved(), undefined)
  key('ArrowRight')
  window.dispatchEvent(new Event('fm-reset-timeline'))
  assert.equal(saved(), undefined)
  assert.equal(state().width, 210)
})

test('轨头把手与整条时间线共享有效宽度，计数仅按轨头宽度收起', () => {
  const read = path => readFileSync(new URL('../src/features/workbench/' + path, import.meta.url), 'utf8')
  const timeline = read('components/WorkbenchTimeline.tsx')
  const grid = read('styles/workbench-timeline/grid-ruler.css')
  const groups = read('styles/workbench-timeline/groups.css')
  assert.match(timeline, /'--wb-tl-gutter': `\$\{gutter.width\}px`/)
  assert.match(timeline, /data-gutter-compact=\{gutter.width < 172/)
  assert.match(timeline, /data-resizing-gutter=\{gutter.resizing/)
  const handle = timeline.match(/<div\s+className="wb-tl-gutter-resizer"[^>]*\/>/)?.[0] ?? ''
  for (const attr of ['role="separator"', 'aria-orientation="vertical"', 'aria-label="调整轨道名称栏宽度"',
    'aria-valuemin={gutter.min}', 'aria-valuemax={gutter.max}', 'aria-valuenow={gutter.width}',
    'tabIndex={0}', '{...gutter.separatorProps}']) assert.ok(handle.includes(attr), attr)
  assert.match(grid, /\.wb-tl-gutter-resizer\s*\{[^}]*left: calc\(var\(--wb-tl-gutter\) - 9px\)/)
  assert.doesNotMatch(grid, /\.wb-tl-(sticky-head|rows)::before/)
  assert.match(groups, /\[data-gutter-compact\] \.wb-tl-head-count \{ display: none/)
  assert.doesNotMatch(groups, /@container \(width < 685px\)/)
})
