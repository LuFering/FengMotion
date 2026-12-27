import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { transform } from 'esbuild'

async function load(module) {
  const source = await readFile(new URL('../src/features/workbench/' + module + '.ts', import.meta.url), 'utf8')
  const { code } = await transform(source, { loader: 'ts', format: 'esm' })
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))
}

test('预览时钟按播放器隔离，重复或非法位置不通知，回到实时按目标帧率夹在最后一帧内', async () => {
  const { createPlaybackClock, resumeLiveSeconds } = await load('model/playbackClock')
  const live = createPlaybackClock()
  const film = createPlaybackClock()
  const samples = []
  const stop = film.subscribe(() => samples.push(film.getTime()))
  for (const time of [0, 1.26, Infinity, -1, NaN, 1.26, 4]) film.setTime(time)
  stop()
  film.setTime(0)
  assert.deepEqual(samples, [1.26, 4])
  assert.equal(live.getTime(), 0)
  assert.equal(resumeLiveSeconds(samples[0], 60, 240), 76 / 60)
  assert.equal(resumeLiveSeconds(samples[1], 60, 240), 239 / 60)
})

test('同源缩略帧排队、去重、取消与空闲释放。取消不打断其他取帧者', async t => {
  const { decodeFrame } = await load('services/videoFrameDecoder')
  const seeks = []
  let created = 0
  let released = 0
  class Video extends EventTarget {
    duration = 10
    videoWidth = 640
    videoHeight = 360
    readyState = 2
    time = 0
    set src(_) { queueMicrotask(() => this.dispatchEvent(new Event('loadeddata'))) }
    get currentTime() { return this.time }
    set currentTime(t) {
      assert.ok(!this.seeking)
      this.seeking = true
      seeks.push(t)
      queueMicrotask(() => {
        this.time = t
        this.seeking = false
        this.dispatchEvent(new Event('seeked'))
      })
    }
    removeAttribute(name) { assert.equal(name, 'src') }
    load() { released++ }
  }
  const timers = new Map()
  globalThis.window = {
    setTimeout(callback, ms) { timers.set(callback, ms); return callback },
    clearTimeout(callback) { timers.delete(callback) },
  }
  globalThis.document = { createElement(tag) {
    if (tag === 'video') { created++; return new Video() }
    assert.equal(tag, 'canvas')
    return { getContext: () => ({drawImage() {}}) }
  } }
  t.after(() => { delete globalThis.document; delete globalThis.window })
  const stop = new AbortController()
  const items = [decodeFrame('film', 1), decodeFrame('film', 2, stop.signal), decodeFrame('film', 1), decodeFrame('film', 3)]
  stop.abort()
  const [first, aborted, same, last] = await Promise.allSettled(items)
  assert.equal(aborted.reason.name, 'AbortError')
  assert.equal(first.value.image, same.value.image)
  assert.equal(first.value.image.width, 320)
  assert.equal(last.value.duration, 10)
  assert.equal(created, 1)
  assert.deepEqual(seeks, [1, 3])
  assert.equal(timers.size, 1)
  for (const callback of timers.keys()) callback()
  assert.equal(released, 1)
})
