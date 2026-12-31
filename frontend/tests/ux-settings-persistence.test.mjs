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
    startup: 'last',
    autoExpandThinking: true,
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
  assert.equal(loaded.startup, 'last')
  assert.equal(loaded.autoExpandThinking, true)
  assert.equal('timelineDensity' in loaded, false)
  assert.equal(loaded.sendKey, 'mod-enter')
  assert.equal(loaded.followUpBehavior, 'steer')
  assert.equal('aspectRatio' in loaded, false)
  assert.equal('targetDuration' in loaded, false)
  assert.equal('fps' in loaded, false)
  assert.equal('resolution' in loaded, false)
  assert.equal('previewMuted' in loaded, false)
  assert.equal('directorPrompt' in loaded, false)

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
  assert.equal('aspectRatio' in loaded, false)
  assert.equal('targetDuration' in loaded, false)
  assert.equal('fps' in loaded, false)
  assert.equal('resolution' in loaded, false)
  assert.equal(loaded.reasoningEffort, 'high')
  assert.equal('startView' in loaded, false)
  assert.equal('wallpaper' in loaded, false)
  assert.equal(model.normalizeSettings({ theme: 'invalid' }).theme, model.DEFAULT_SETTINGS.theme)
})

test('全局偏好导出与预览解析只读取不覆写，且校验非法文件与版本号', () => {
  const saved = new Map([['fengmotion:settings', '{"theme":"dark"}']])
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }

  const bundle = model.exportSettingsBundle({
    ...model.DEFAULT_SETTINGS,
    theme: 'tactile',
    aspectRatio: '9:16',
    fps: 24,
    apiKey: 'excluded',
    directorPrompt: '电影感叙事',
  })
  const parsed = model.readSettingsBundle(JSON.stringify(bundle))
  assert.equal(parsed.theme, 'tactile')
  assert.equal('apiKey' in bundle.settings, false)
  assert.equal('aspectRatio' in parsed, false)
  assert.equal('fps' in parsed, false)
  assert.equal('directorPrompt' in parsed, false)
  assert.equal(model.loadSettings().theme, 'dark')

  assert.throws(() => model.readSettingsBundle('not-json'), /不是合法的 JSON/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, app: 'other' })), /不是 FengMotion/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, version: 0 })), /版本无效/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, version: 99 })), /高于当前应用/)
  assert.throws(() => model.readSettingsBundle(JSON.stringify({ ...bundle, settings: [] })), /没有设置内容/)
})

test('只在失焦时发送一次真实完成事件，短回合与失败跳过', async (t) => {
  const { notifyRender, notifyTurn } = await server.ssrLoadModule('/src/features/settings/model/notifications.ts')
  const sent = []
  let focused = true
  globalThis.document = { hasFocus: () => focused }
  globalThis.Notification = class {
    static permission = 'granted'
    constructor(_, opts) { sent.push(opts) }
  }
  t.after(() => { delete globalThis.document; delete globalThis.Notification })
  const saved = new Map()
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) }
  model.saveSettings({ ...model.DEFAULT_SETTINGS, notifyOnComplete: true, notificationSound: false })
  assert.equal(notifyRender('p', 1), false)
  focused = false
  assert.equal(notifyRender('p', 1), false)
  assert.equal(notifyRender('p', 2), true)
  assert.equal(notifyTurn('p', 'r1', { state: 'rendered', version: 2, artifactPath: 'film.mp4' }), false)
  assert.equal(notifyTurn('p', 'r2', { state: 'edited', agentMs: 59999 }), false)
  assert.equal(notifyTurn('p', 'r3', { state: 'edited', agentMs: 60000 }), true)
  assert.equal(notifyTurn('p', 'r4', { state: 'failed', agentMs: 120000 }), false)
  model.saveSettings(model.DEFAULT_SETTINGS)
  assert.equal(notifyRender('p', 3), false)
  assert.equal(sent.length, 2)
  assert.ok(sent.every(o => o.silent))
})

test('工作台记忆独立于偏好导入与恢复，损坏值安全回退', async () => {
  const { playbackValue, rememberPlayback } = await server.ssrLoadModule('/src/features/workbench/model/playbackPreferences.ts')
  const saved = new Map()
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) }
  for (const key of ['mute', 'selection', 'repeat', 'dense']) rememberPlayback(key, true)
  rememberPlayback('clock', 'frames')
  model.saveSettings(model.DEFAULT_SETTINGS)
  for (const key of ['mute', 'selection', 'repeat', 'dense']) assert.equal(playbackValue(key), true)
  assert.equal(playbackValue('clock'), 'frames')
  rememberPlayback('clock', 'bogus')
  assert.equal(playbackValue('clock'), 'timecode')
})

test('桌面桥按任务去重，审批和中断分别提醒，浏览器不发原生 IPC', async t => {
  const alerts = await server.ssrLoadModule('/src/features/settings/model/notifications.ts')
  assert.equal(alerts.notifyTask('p', 'q', 'attention'), false)
  const calls = []
  globalThis.window = { fengmotion: { notify: async (...args) => calls.push(args) } }
  t.after(() => { delete globalThis.window })
  for (const state of ['edited', 'edited', 'awaiting_info', 'failed', 'cancelled']) {
    alerts.notifyTurn('project', 'request', { state })
  }
  alerts.notifyRender('project', 7)
  alerts.notifyRender('project', 7)
  assert.deepEqual(calls, [['project', 'ready'], ['project', 'attention'], ['project', 'failed'], ['project', 'rendered', { version: 7 }]])
})
