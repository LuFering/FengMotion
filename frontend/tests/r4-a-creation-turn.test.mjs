import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* R4-A：创作任务 → 对话回合的纯换算（运行态、出片结论、元信息、render 帧）。不发网络请求。 */

let server, m
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  m = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })

const job = (over = {}) => ({
  requestId: 'r1', sessionId: 's1', userMessageId: 'u1', state: 'running', phase: 'analyzing',
  result: null, error: null, createdAt: '2026-11-26T03:22:28.000Z', ...over,
})
const rendered = { state: 'rendered', reply: '做好了', artifactPath: 'renders/a.mp4', version: 1, width: 1920, height: 1080, fps: 30, durationInFrames: 150 }

test('运行中：带真实阶段与计时起点，没有出片结论', () => {
  const t = m.jobToTurn(job())
  assert.equal(t.running, true)
  assert.equal(t.phase, 'analyzing')
  assert.equal(t.startedAt, Date.parse('2026-11-26T03:22:28.000Z'))
  assert.equal(t.outcome, null)
  assert.equal(m.jobToTurn(job({ state: 'accepted', phase: '' })).running, true)
})

test('出片：rendered + version + artifactPath → 成片结论与元信息', () => {
  const t = m.jobToTurn(job({ state: 'rendered', phase: 'completed', result: rendered }))
  assert.equal(t.running, false)
  assert.equal(t.phase, null)
  assert.equal(t.reply, '做好了')
  assert.deepEqual(t.outcome, { kind: 'rendered', version: 1, artifactPath: 'renders/a.mp4', width: 1920, height: 1080, fps: 30, durationInFrames: 150 })
  assert.equal(m.renderMeta(t.outcome), 'v1 · 0:05 · 1920×1080')
})

test('报告出片却没有文件：如实算失败，不画空播放器', () => {
  const t = m.jobToTurn(job({ state: 'rendered', result: { ...rendered, artifactPath: null } }))
  assert.equal(t.outcome.kind, 'failed')
})

test('只改工作稿 / 失败 / 停止 / 只提问', () => {
  assert.deepEqual(m.jobToTurn(job({ state: 'edited', result: { state: 'edited', reply: 'x' } })).outcome, { kind: 'edited' })
  assert.deepEqual(m.jobToTurn(job({ state: 'failed', error: '渲染超时' })).outcome, { kind: 'failed', reason: '渲染超时' })
  assert.equal(m.jobToTurn(job({ state: 'cancelled' })).outcome.reason, '已停止制作')
  assert.equal(m.jobToTurn(job({ state: 'awaiting_info', result: { state: 'awaiting_info', reply: '要多长？' } })).outcome, null)
})

test('没有用户消息归属的任务不进对话', () => {
  assert.equal(m.jobToTurn(job({ userMessageId: null })), null)
})

test('按会话挑任务；同一条消息多次任务取最新', () => {
  const map = m.turnsForSession([
    job({ requestId: 'new', createdAt: '2026-11-26T04:00:00Z' }),
    job({ requestId: 'old', state: 'failed', createdAt: '2026-11-26T03:00:00Z' }),
    job({ requestId: 'other', sessionId: 's2', userMessageId: 'u9' }),
  ], 's1')
  assert.equal(map.size, 1)
  assert.equal(map.get('u1').requestId, 'new')
  assert.equal(m.turnsForSession([job()], null).size, 0)
})

test('render 帧：rendered / edited / failed 有结论，rendering / skipped 没有', () => {
  assert.deepEqual(m.outcomeFromRenderFrame({ state: 'rendered', version: 2, artifactPath: 'renders/b.mp4' }), { kind: 'rendered', version: 2, artifactPath: 'renders/b.mp4' })
  assert.deepEqual(m.outcomeFromRenderFrame({ state: 'edited' }), { kind: 'edited' })
  assert.equal(m.outcomeFromRenderFrame({ state: 'failed', message: '超时' }).reason, '超时')
  assert.equal(m.outcomeFromRenderFrame({ state: 'rendering' }), null)
  assert.equal(m.outcomeFromRenderFrame({ state: 'skipped' }), null)
})

test('元信息缺项不补 0；阶段文案只认真实阶段；回合 key 两处同源', () => {
  assert.equal(m.renderMeta({ version: 3 }), 'v3')
  assert.equal(m.renderMeta({ durationInFrames: 1830, fps: 30 }), '1:01')
  assert.equal(m.renderMeta({}), '')
  assert.equal(m.creationPhaseLabel('rendering'), '正在渲染视频')
  assert.equal(m.creationPhaseLabel('working'), '正在执行步骤与命令')
  assert.equal(m.creationPhaseLabel('editing'), '正在写画面')
  assert.equal(m.creationPhaseLabel('checking'), '正在截帧检查画面')
  assert.equal(m.creationPhaseLabel(null), '正在准备制作')
  assert.equal(m.turnKey('u1'), 'turn:u1')
  assert.deepEqual(
    m.creationLiveAgentPhase({ activeActivity: 'tool', activeToolName: 'bash', activeToolArgs: '{"command":"python3 check_env.py"}' }),
    { phase: 'tool', label: 'bash', arguments: '{"command":"python3 check_env.py"}' },
  )
  assert.deepEqual(m.creationLiveAgentPhase({ activeActivity: 'thinking' }), { phase: 'thinking' })
  assert.deepEqual(
    m.creationLiveAgentPhase({ activeActivity: 'diagnostic', activeDiagnosticKind: 'retry', activeDiagnosticDetail: 'falling back to HTTP' }),
    { phase: 'diagnostic', label: 'falling back to HTTP' },
  )
  assert.equal(m.creationLiveAgentPhase({ activeActivity: 'text' }), null)
})
