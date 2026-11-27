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

test('设置保存明确返回成功或失败，不能把存储失败当作已保存', () => {
  const saved = new Map()
  globalThis.localStorage = { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) }
  const changed = { ...model.DEFAULT_SETTINGS, theme: 'tactile' }
  assert.equal(model.saveSettings(changed), true)
  assert.equal(model.loadSettings().theme, 'tactile')
  globalThis.localStorage.setItem = () => { throw new Error('Quota exceeded') }
  assert.equal(model.saveSettings({ ...changed, theme: 'light' }), false)
  assert.equal(model.loadSettings().theme, 'tactile')
})

test('备份第二项写入失败时恢复第一项，保留原设置和模型偏好', () => {
  const old = JSON.stringify({ ...model.DEFAULT_SETTINGS, theme: 'dark' })
  const saved = new Map([['fengmotion:settings', old], ['fengmotion:model-prefs', '{"old":true}']])
  globalThis.localStorage = {
    getItem: key => saved.get(key) ?? null,
    removeItem: key => saved.delete(key),
    setItem: (key, value) => {
      if (key === 'fengmotion:model-prefs') throw new Error('Quota exceeded')
      saved.set(key, value)
    },
  }
  assert.throws(() => model.applyBackup({ settings: { ...model.DEFAULT_SETTINGS, theme: 'light' }, modelPrefs: { next: true } }), /原设置已保留/)
  assert.equal(saved.get('fengmotion:settings'), old)
  assert.equal(saved.get('fengmotion:model-prefs'), '{"old":true}')
})
