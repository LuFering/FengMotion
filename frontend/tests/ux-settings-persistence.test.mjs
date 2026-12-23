import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, model
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  model = await server.ssrLoadModule('/src/features/settings/model/settings-model.ts')
})
after(async () => { delete globalThis.localStorage; await server?.close() })

test('设置保存明确返回成功或失败，并通知订阅方', () => {
  const saved = new Map()
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
  let hits = 0
  const unsub = model.subscribeSettings(() => { hits += 1 })
  const changed = {
    ...model.DEFAULT_SETTINGS,
    theme: 'tactile',
    fontScale: 'large',
    timelineDensity: 'compact',
    sendKey: 'mod-enter',
    followUpBehavior: 'steer',
    aspectRatio: '9:16',
    targetDuration: 15,
    fps: 60,
    resolution: '4k',
    previewMuted: true,
    directorPrompt: '快节奏讲解风格',
  }
  assert.equal(model.saveSettings(changed), true)
  assert.equal(hits, 1)
  const loaded = model.loadSettings()
  assert.equal(loaded.theme, 'tactile')
  assert.equal(loaded.fontScale, 'large')
  assert.equal(loaded.timelineDensity, 'compact')
  assert.equal(loaded.sendKey, 'mod-enter')
  assert.equal(loaded.followUpBehavior, 'steer')
  assert.equal(loaded.aspectRatio, '9:16')
  assert.equal(loaded.targetDuration, 15)
  assert.equal(loaded.fps, 60)
  assert.equal(loaded.resolution, '4k')
  assert.equal(loaded.previewMuted, true)
  assert.equal(loaded.directorPrompt, '快节奏讲解风格')

  globalThis.localStorage.setItem = () => { throw new Error('Quota exceeded') }
  assert.equal(model.saveSettings({ ...changed, theme: 'light' }), false)
  assert.equal(hits, 1)
  assert.equal(model.loadSettings().theme, 'tactile')
  unsub()
})

test('归一化自动剔除废弃的历史壁纸与启动页字段，非法值安全回退默认', () => {
  const saved = new Map([
    ['fengmotion:settings', JSON.stringify({
      theme: 'dark',
      fontScale: 'invalid',
      sendKey: 'mod-enter',
      followUpBehavior: 'unknown',
      startView: 'conversation',
      wallpaper: 'aurora',
      wallpaperDim: 70,
      aspectRatio: '9:16',
      targetDuration: 999,
      fps: 120,
      resolution: '8k',
      reasoningEffort: ' high ',
    })],
  ])
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }

  const loaded = model.loadSettings()
  assert.equal(loaded.theme, 'dark')
  assert.equal(loaded.fontScale, model.DEFAULT_SETTINGS.fontScale)
  assert.equal(loaded.sendKey, 'mod-enter')
  assert.equal(loaded.followUpBehavior, model.DEFAULT_SETTINGS.followUpBehavior)
  assert.equal(loaded.aspectRatio, '9:16')
  assert.equal(loaded.targetDuration, model.DEFAULT_SETTINGS.targetDuration)
  assert.equal(loaded.fps, model.DEFAULT_SETTINGS.fps)
  assert.equal(loaded.resolution, model.DEFAULT_SETTINGS.resolution)
  assert.equal(loaded.reasoningEffort, 'high')
  assert.equal('startView' in loaded, false)
  assert.equal('wallpaper' in loaded, false)
  assert.equal(model.normalizeSettings({ theme: 'invalid' }).theme, model.DEFAULT_SETTINGS.theme)
})

test('创作预设导出与预览解析只读取不覆写，且校验非法文件与版本号', () => {
  const saved = new Map([['fengmotion:settings', '{"theme":"dark"}']])
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }

  const bundle = model.exportSettingsBundle({
    ...model.DEFAULT_SETTINGS,
    theme: 'tactile',
    aspectRatio: '9:16',
    fps: 24,
    directorPrompt: '电影感叙事',
  })
  const parsed = model.readSettingsBundle(JSON.stringify(bundle))
  assert.equal(parsed.theme, 'tactile')
  assert.equal(parsed.aspectRatio, '9:16')
  assert.equal(parsed.fps, 24)
  assert.equal(parsed.directorPrompt, '电影感叙事')
  assert.equal(model.loadSettings().theme, 'dark')

  assert.throws(() => model.readSettingsBundle('not-json'), /不是合法的 JSON/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, app: 'other' })), /不是 FengMotion/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, version: 0 })), /版本无效/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, version: 99 })), /高于当前应用/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, settings: [] })), /没有设置内容/)
})
