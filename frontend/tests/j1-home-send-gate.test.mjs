import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* J1-3：首页引擎探测中点「开始」不误拒 —— 先排队，探测有结论再发或取消。 */

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/home/model/homeSendGate.ts')
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('三态：已接入直接发；检测中排队；其余拦下', () => {
  assert.equal(m.homeSendGate('available'), 'send')
  assert.equal(m.homeSendGate('checking'), 'queue')
  for (const s of ['not_connected', 'misconfigured', 'unknown']) assert.equal(m.homeSendGate(s), 'blocked', s)
})

test('排队中的发送：仍在检测就等；接入就发；不可用就取消并给原因', () => {
  assert.deepEqual(m.queuedSendOutcome('checking'), { kind: 'wait' })
  assert.deepEqual(m.queuedSendOutcome('available'), { kind: 'send' })
  assert.deepEqual(m.queuedSendOutcome('not_connected'), { kind: 'cancel', reason: '未接入' })
  assert.deepEqual(m.queuedSendOutcome('misconfigured'), { kind: 'cancel', reason: '配置有误' })
  assert.deepEqual(m.queuedSendOutcome('unknown'), { kind: 'cancel', reason: '接入状态未知' })
})

test('结构：首页 notReady 不再把检测中算作未接入；发送键检测中可点、排队时显示正在检查引擎', () => {
  const home = src('features/home/Home.tsx')
  assert.doesNotMatch(home, /notReady = harnessState\.state !== 'available'/)
  assert.match(home, /homeSendGate\(harnessState\.state\) === 'blocked'/)
  assert.match(home, /queuedSendOutcome\(harnessState\.state\)/)
  const composer = src('features/home/components/HomeComposer.tsx')
  assert.match(composer, /正在检查引擎…检查完成后自动发送/)
  assert.match(composer, /disabled=\{starting \|\| queuedSend \|\| notReady/)
})

test('J1-6：创作请求只带后端目录里确有的模型（目录未装载时不带，避免 deepseek-chat 被拒）', () => {
  const model = src('features/chat/hooks/composer/useComposerModel.tsx')
  assert.match(model, /const requestModel = backendModels\.some\(\(m\) => m\.id === effectiveModel\) \? effectiveModel : undefined/)
  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.match(rp, /const requestModel = backendModels\.some\(\(m\) => m\.id === effectiveModel\) \? effectiveModel : undefined/)
  assert.doesNotMatch(src('app/App.tsx'), /features\/chat\/Conversation/)
})
