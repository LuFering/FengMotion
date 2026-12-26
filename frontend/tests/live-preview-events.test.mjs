import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('../live-preview/preview-events.mjs', import.meta.url), 'utf8')

// 运行预览页真正加载的脚本。首轮编译失败时尚无 bundle，也没有 Player。
function preview(version) {
  const messages = []
  const lifecycle = []
  const timers = new Set()
  const window = new EventTarget()
  window.parent = { postMessage: (event) => messages.push(event) }
  window.location = { reload: () => lifecycle.push('reload') }
  window.addEventListener('fm-before-reload', () => lifecycle.push('save'))
  let stream
  class EventSource extends EventTarget {
    constructor(url) { super(); assert.equal(url, '/events'); stream = this }
    close() { lifecycle.push('close') }
  }
  runInNewContext(script, {
    window, document: { currentScript: { dataset: { version: String(version) } } }, Event, EventSource,
    setTimeout(fn, ms) { assert.equal(ms, 5000); timers.add(fn); return fn },
    clearTimeout(fn) { timers.delete(fn) },
  })
  return {
    messages, lifecycle, timers,
    send: (type, data) => stream.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) })),
    leave: () => window.dispatchEvent(new Event('pagehide')),
  }
}

test('没有 bundle 时也能报告首轮编译错误，首个有效构建触发刷新', () => {
  const p = preview(0)
  p.send('hello', { version: 0, error: '第一轮错误' })
  p.send('build-error', { message: '第二轮错误' })
  p.send('reload', { version: 0, reason: 'public' })
  assert.deepEqual(p.messages.map(m => [m.type, m.message]), [['build-error', '第一轮错误'], ['build-error', '第二轮错误']])
  assert.deepEqual(p.lifecycle, [])
  p.send('reload', { version: 1 })
  assert.equal(p.messages.at(-1).type, 'reloading')
  assert.deepEqual(p.lifecycle, ['close', 'save', 'reload'])
})

test('短暂连接波动不重建播放器，重连发现错过构建时保存画面位置再刷新', () => {
  const p = preview(1)
  p.send('error')
  p.send('hello', { version: 1, error: null })
  assert.equal(p.timers.size, 0)
  assert.deepEqual(p.lifecycle, [])
  p.send('error')
  p.send('hello', { version: 3, error: null })
  assert.equal(p.timers.size, 0)
  assert.deepEqual(p.lifecycle, ['close', 'save', 'reload'])
})

test('断线持续时仅报告一次，退出预览后取消计时', () => {
  const p = preview(2)
  p.send('error')
  p.send('error')
  assert.equal(p.timers.size, 1)
  for (const fn of p.timers) fn()
  assert.deepEqual(p.messages.map(m => m.type), ['disconnected'])
  assert.deepEqual(p.lifecycle, ['close'])
  const other = preview(2)
  other.send('error')
  other.leave()
  assert.equal(other.timers.size, 0)
  assert.deepEqual(other.messages, [])
})
