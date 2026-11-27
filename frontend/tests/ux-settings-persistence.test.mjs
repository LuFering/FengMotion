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
