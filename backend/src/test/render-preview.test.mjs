import assert from 'node:assert/strict'
import { test } from 'node:test'
import { longProxyConcurrency, renderQuality } from '../../remotion/render-shared.mjs'

const composition = { width: 1920, height: 1080, fps: 30 }

test('preview uses half-resolution x264 and at most about half a second between keyframes', () => {
  for (const name of ['preview', 'background']) {
    for (const [fps, gopSize] of [[1, 1], [24, 12], [25, 13], [29.97, 15], [60, 30]]) {
      const options = renderQuality(name).mediaOptions({ ...composition, fps })
      assert.equal(options.scale, 0.5)
      assert.equal(options.x264Preset, 'veryfast')
      assert.equal(options.gopSize, gopSize)
      assert.equal(options.muted, undefined)
      assert.equal(options.everyNthFrame, undefined)
    }
    // Scaling an even 1082px source to 541px would make h264 change the composition.
    assert.equal(renderQuality(name).mediaOptions({ ...composition, height: 1082 }).scale, undefined)
  }
})

test('only background work caps pages, video decode and x264 threads', () => {
  const options = renderQuality('background').mediaOptions(composition)
  assert.equal(options.concurrency, 1)
  assert.equal(options.offthreadVideoThreads, 1)
  for (const type of ['pre-stitcher', 'stitcher']) {
    const args = ['-i', 'frames', '-c:a', 'copy', '-c:v', 'libx264', '-g', '15', 'out.mp4']
    assert.deepEqual(options.ffmpegOverride({ type, args }),
      [...args.slice(0, -1), '-threads:v', '1', 'out.mp4'])
  }
  const args = ['-i', 'encoded', '-i', 'audio', '-c:a', 'copy', '-c:v', 'copy', 'out.mp4']
  assert.deepEqual(options.ffmpegOverride({ type: 'stitcher', args }), args)
  assert.deepEqual(renderQuality('preview').mediaOptions(composition), {
    scale: 0.5, crf: 28, jpegQuality: 70, x264Preset: 'veryfast', gopSize: 15,
  })
})

test('formal renders do not opt in to preview overrides', () => {
  for (const name of [undefined, null, '', 'final']) {
    assert.deepEqual(renderQuality(name).mediaOptions(composition), {})
  }
  for (const name of ['draft', 'constructor']) assert.throws(() => renderQuality(name), /invalid_quality/)
})

test('only background films over sixty seconds use the smaller fast profile', () => {
  const options = (name, durationInFrames) => renderQuality(name).mediaOptions({ ...composition, durationInFrames })
  assert.equal(options('background', 1800).scale, 0.5)
  assert.equal(options('background', 1801).scale, 1 / 3)
  assert.equal(options('background', 7500).x264Preset, 'ultrafast')
  assert.equal(options('preview', 7500).scale, 0.5)
  assert.deepEqual(options('final', 7500), {})
})

test('long background renders preserve CPU headroom, memory and explicit page limits', () => {
  const pages = (cores, gib, configured = '') => longProxyConcurrency({ cores, available: gib * 1024 ** 3, configured })
  assert.equal(pages(1, 24), 1)
  assert.equal(pages(3, 24), 2)
  assert.equal(pages(4, 24), 3)
  assert.equal(pages(16, 5), 1)
  assert.equal(pages(16, 7), 2)
  assert.equal(pages(16, 24, '1'), 1)
  assert.equal(pages(16, 24, '4'), 3)
  assert.equal(renderQuality('background').mediaOptions({ ...composition, durationInFrames: 1800 }).concurrency, 1)
})
