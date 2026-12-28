import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

/* H3：排队如实 + 过程画面 —— creationTurn 对 queued / startedAt / progressFrame 的折算与文案 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, turn
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  turn = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const base = { requestId: 'r1', sessionId: 's1', userMessageId: 'u1', phase: 'accepted', result: null, error: null, createdAt: '2026-11-26T10:00:00Z' }
const frame = { pass: 2, frame: 'frame-00075.png', updatedAt: '2026-11-26T10:05:00Z', etag: '"2-frame-00075-1-2"' }

test('排队：accepted + queued=true → 运行中但排队，不计时、不带画面，前面人数照搬', () => {
  const t = turn.jobToTurn({ ...base, state: 'accepted', queued: true, queueAhead: 2, startedAt: null, progressFrame: frame })
  assert.equal(t.running, true)
  assert.equal(t.queued, true)
  assert.equal(t.queueAhead, 2)
  assert.equal(t.runStartedAt, null, '排队时制作计时不走')
  assert.equal(t.frame, null, '排队时不显示过程画面')
  assert.equal(turn.creationRunLabel(t), '排队中 · 前面还有 2 个')
  assert.equal(turn.creationRunLabel({ ...t, queueAhead: 0 }), '排队中 · 下一个就是你')
  assert.equal(turn.creationRunLabel({ ...t, queueAhead: null }), '排队中')
  assert.match(turn.creationRunHint(t, Date.now()), /自动开始/)
})

test('旧后端 state=queued 也按排队折算', () => {
  const t = turn.jobToTurn({ ...base, state: 'queued' })
  assert.equal(t.running, true)
  assert.equal(t.queued, true)
  assert.equal(t.queueAhead, null)
})

test('开跑后：计时从 startedAt 起，带画面元信息；旧后端没有 startedAt 退回创建时间', () => {
  const t = turn.jobToTurn({ ...base, state: 'running', phase: 'checking', queued: false, startedAt: '2026-11-26T10:02:00Z', progressFrame: frame })
  assert.equal(t.queued, false)
  assert.equal(t.runStartedAt, Date.parse('2026-11-26T10:02:00Z'))
  assert.deepEqual(t.frame, frame)
  assert.equal(turn.creationRunLabel(t), '正在截帧检查画面')
  const legacy = turn.jobToTurn({ ...base, state: 'running', phase: 'editing' })
  assert.equal(legacy.queued, false)
  assert.equal(legacy.runStartedAt, Date.parse(base.createdAt))
  assert.equal(legacy.frame, null)
})

test('cancelling 不算排队；结束后不带排队与画面', () => {
  assert.equal(turn.jobToTurn({ ...base, state: 'cancelling', queued: true }).queued, false)
  const done = turn.jobToTurn({ ...base, state: 'failed', error: '模型返回超时', queued: null, progressFrame: frame })
  assert.equal(done.running, false)
  assert.equal(done.queued, false)
  assert.equal(done.frame, null)
  assert.equal(done.runStartedAt, null)
  assert.deepEqual(done.outcome, { kind: 'failed', reason: '模型返回超时' }, '失败如实显示原因')
})

test('超过 10 分钟给一句温和提示，之前不说话', () => {
  const start = Date.parse('2026-11-26T10:00:00Z')
  const t = { queued: false, runStartedAt: start }
  assert.equal(turn.creationRunHint(t, start + 9 * 60_000), null)
  /* N-FE-A：不再报固定的「10–20 分钟」（片长差很多、后端没有渲染进度），只说实话；渲染阶段单独说明 */
  const hint = turn.creationRunHint(t, start + 10 * 60_000)
  assert.match(hint, /做得比较久.*先去做别的/)
  assert.ok(!/10–20 分钟/.test(hint))
  assert.match(turn.creationRunHint({ ...t, phase: 'rendering' }, start + 10 * 60_000), /逐帧渲染.*先去做别的/)
})

test('计时起点：排队不计时；渲染阶段从阶段起点算；其余从开跑算', () => {
  const run = Date.parse('2026-11-26T10:00:00Z')
  const phase = run + 5 * 60_000
  assert.equal(turn.creationTimerStart({ queued: true, phase: 'analyzing', runStartedAt: run, phaseStartedAt: phase }), null)
  assert.equal(turn.creationTimerStart({ queued: false, phase: 'rendering', runStartedAt: run, phaseStartedAt: phase }), phase)
  assert.equal(turn.creationTimerStart({ queued: false, phase: 'rendering', runStartedAt: run, phaseStartedAt: null }), run)
  assert.equal(turn.creationTimerStart({ queued: false, phase: 'analyzing', runStartedAt: run, phaseStartedAt: phase }), run)
})

test('画面说明：第 N 轮检查 · 相对时间', () => {
  const at = Date.parse(frame.updatedAt)
  assert.equal(turn.progressFrameCaption(frame, at + 20_000), '第 2 轮检查 · 刚刚')
  assert.equal(turn.progressFrameCaption(frame, at + 3 * 60_000), '第 2 轮检查 · 3 分钟前')
})

test('界面接线：运行中回合挂过程区，排队按钮是「取消排队」，左栏用 compact，图片地址带 etag', () => {
  const block = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.match(block, /<CreationRunPanel /)
  assert.match(block, /取消排队/)
  assert.match(block, /startedAt=\{creationTimerStart\(turn\)\}/)
  assert.match(src('features/workbench/components/rightpanel/RightPanelThread.tsx'), /runVariant="compact"/)
  const panel = src('features/chat/components/CreationRunPanel.tsx')
  assert.match(panel, /progress-frame\?v=\$\{encodeURIComponent\(frame\.etag\)\}/)
  assert.match(src('features/workbench/components/rightpanel/RightPanelThread.tsx'), /<EyeTracker /, '眼睛机器人头像保留')
})
