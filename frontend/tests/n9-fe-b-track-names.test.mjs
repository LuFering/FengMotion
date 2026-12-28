import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* N-FE-B：时间轴片段代码名只在显示时换成人话，认不出就照原名 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, m
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/workbench/components/timeline/timelineDisplay.ts')
})
after(async () => { await server?.close() })

test('shot-N / scene_N → 镜头 N / 场景 N', () => {
  assert.equal(m.humanClipName('shot-1'), '镜头 1')
  assert.equal(m.humanClipName('Shot_07'), '镜头 7')
  assert.equal(m.humanClipName('scene-2'), '场景 2')
})

test('Backdrop / 音频文件 → 背景 / 配乐 / 配音 / 音效', () => {
  assert.equal(m.humanClipName('Backdrop'), '背景')
  assert.equal(m.humanClipName('score.wav'), '配乐')
  assert.equal(m.humanClipName('voiceover.mp3'), '配音')
  assert.equal(m.humanClipName('whoosh.wav'), '音效')
})

test('认不出的名字不猜', () => {
  assert.equal(m.humanClipName('HeroTitle'), null)
  assert.equal(m.humanClipName('product.wav'), null)
  assert.equal(m.displayClip({ name: 'HeroTitle' }).name, 'HeroTitle')
})

test('通用名「序列」仍按序号叫「场景 N」', () => {
  assert.equal(m.displayClip({ name: '序列' }, 3).name, '场景 3')
})
