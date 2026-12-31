import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

/* N-FE-A / RC11：失败文案按真实原因区分；同一错误不重复显示；用户界面不展示 token 用量 */
const root = fileURLToPath(new URL('..', import.meta.url))
let server, turn
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  turn = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('Agent 回合超时不说成「无法启动」，换算成分钟', () => {
  const f = turn.describeFailure('无法启动创作 agent：等待 Agent 完成超时（1200 秒）')
  assert.equal(f.kind, 'timeout')
  assert.equal(f.text, '这一轮做了 20 分钟还没完成，已自动停下')
  assert.ok(!f.text.includes('无法启动'))
  assert.equal(f.raw, '无法启动创作 agent：等待 Agent 完成超时（1200 秒）', '原文保留给悬停提示')
})

test('各类原因分开说', () => {
  const cases = [
    ['无法启动创作 agent：Cannot run program "dsh"', 'start', '创作 Agent 没能启动，这一轮没有开始'],
    ['无法启动创作 agent：等待 JSON-RPC 响应超时（id=3）', 'start', '创作 Agent 没有响应，这一轮没能开始'],
    ['创作 agent 执行失败：未知原因', 'agent', '创作 Agent 中途出错，这一轮没有做完'],
    ['渲染失败：Remotion exited 1', 'render', '渲染成片时出错了，这一轮没有出片'],
    ['渲染超时', 'timeout', '渲染成片太久没完成，已自动停下'],
    ['模型返回超时', 'timeout', '这一轮做了太久还没完成，已自动停下'],
    ['已停止制作', 'stopped', '你停止了这一轮'],
    ['后台重启，这次制作中断了，本轮没有出片；工作稿已保留，可以点「重新出片」再来一次。', 'shutdown', '后台重启，这一轮中断了'],
    ['奇怪的错误', 'other', '奇怪的错误'],
  ]
  for (const [raw, kind, text] of cases) {
    const f = turn.describeFailure(raw)
    assert.equal(f.kind, kind, raw)
    assert.equal(f.text, text, raw)
    assert.ok(f.retryLabel.length > 0)
  }
  assert.equal(turn.describeFailure('').text, '这一轮没有完成')
})

test('成片卡失败态用白话原因与对应重试按钮；jobToTurn 结论形状不变', () => {
  const card = src('features/chat/components/RenderCard.tsx')
  assert.match(card, /describeFailure\(outcome\.reason, outcome\.errorCode, outcome\.draftKept\)/)
  assert.match(card, /\{failure\.retryLabel\}/)
  assert.match(card, /data-failure=\{failure\.kind\}/)
  assert.match(card, /className="rc rc-inline" data-kind="failed"/)
  assert.doesNotMatch(card, /这一轮没有出片：/)
  assert.match(card, /if \(failure\.kind === 'stopped'\) return null/, '主动停止不在消息下方再挂提示行')
  const aiBlock = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.doesNotMatch(aiBlock, /cm-stopped-turn|<span>你停止了这一轮<\/span>/, '主动停止不在消息下方重复渲染停止文案')
  const composer = src('features/workbench/components/rightpanel/WorkbenchComposer.tsx')
  assert.match(composer, /showRetry = !canStop && !draft\.trim\(\) && Boolean\(props\.canRetry && props\.onRetry\)/)
  assert.match(composer, /canStop \? SemIcons\.pause : showRetry \? SemIcons\.play : SemIcons\.arrowUp/, '按播放器语义：运行中双竖线，已暂停三角继续')
  assert.match(composer, /data-running=\{canStop \? 'true' : undefined\}/, '运行态标记供白底黑图标样式使用')
  const composerCss = src('features/workbench/components/rightpanel/workbench-composer.css')
  assert.match(composerCss, /\.wc-send\[data-running='true'\][\s\S]*background:\s*#ffffff[\s\S]*color:\s*#000000/, '运行态按钮为白底黑图标')
  const rightPanel = src('features/workbench/components/RightPanel.tsx')
  assert.doesNotMatch(rightPanel, /<ComposeErrorBar\b/, '输入框下方不再渲染错误横条')
  const submit = src('features/workbench/services/submitFilmCorrection.ts')
  assert.doesNotMatch(submit, /'工作台创作修改'/, '未选局部目标时不再硬挂泛化标签')
  const thread = src('features/workbench/components/rightpanel/RightPanelThread.tsx')
  assert.match(thread, /function isGenericTargetReference/)
  assert.match(thread, /GENERIC_TARGET_LABELS = new Set\(\['', '工作台创作修改', '整片工程修改'\]\)/)
  const job = { requestId: 'r', sessionId: 's', userMessageId: 'u', phase: 'failed', state: 'failed', error: '渲染超时', createdAt: '2026-11-27T00:00:00Z' }
  /* 旧后端没有 errorCode / draftKept：结论形状不变，界面退回按原文判定 */
  assert.deepEqual(turn.jobToTurn(job).outcome, { kind: 'failed', reason: '渲染超时' })
  assert.deepEqual(turn.jobToTurn({ ...job, errorCode: 'agent_timeout', draftKept: true }).outcome,
    { kind: 'failed', reason: '渲染超时', errorCode: 'agent_timeout', draftKept: true })
})

test('独立对话页发送管线 sendToServerSteps 已随收敛工作台移除', () => {
  assert.doesNotMatch(src('app/App.tsx'), /features\/chat\/Conversation/)
})

test('对话气泡操作条不展示 token 用量', () => {
  const block = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.ok(!/usageBadge|tok<\/span>|用量 \{/.test(block))
  assert.ok(!src('features/chat/styles/components/ai-turn.css').includes('cv3-usage-badge'))
})

/* 第九轮集成：后端给了 errorCode / draftKept（N-SK-FLOW RC7）时按码说，不再猜原文 */
test('errorCode 优先：agent_timeout 即使原文像「无法启动」也说成超时', () => {
  const f = turn.describeFailure('这一轮制作做了 20 分钟还没做完，已经停下。', 'agent_timeout', false)
  assert.equal(f.kind, 'timeout')
  assert.match(f.text, /20 分钟/)
  assert.equal(f.retryLabel, '用同样的要求重试')
})

test('draftKept=true：按钮改「继续这一轮」，并说明已做的部分保留', () => {
  const f = turn.describeFailure('这一轮制作做了 20 分钟还没做完，已经停下。', 'agent_timeout', true)
  assert.equal(f.retryLabel, '继续这一轮')
  assert.match(f.text, /保留在工作稿里/)
})

test('errorCode 各值与旧数据兼容', () => {
  assert.equal(turn.describeFailure('x', 'agent_start_failed').kind, 'start')
  assert.equal(turn.describeFailure('x', 'agent_failed').kind, 'agent')
  assert.equal(turn.describeFailure('x', 'render_check_failed').kind, 'render')
  /* 没有错误码时照旧按原文 */
  assert.equal(turn.describeFailure('无法启动创作 agent：等待 Agent 完成超时（1200 秒）', null).kind, 'timeout')
  assert.equal(turn.describeFailure('x', 'unknown_code').kind, 'other')
})

test('任务带 errorCode / draftKept 时结论把它们带到成片卡', () => {
  const card = src('features/chat/components/RenderCard.tsx')
  assert.match(card, /describeFailure\(outcome\.reason, outcome\.errorCode, outcome\.draftKept\)/)
  const model = src('features/chat/model/creationTurn.ts')
  assert.match(model, /job\.errorCode \? \{ errorCode: job\.errorCode \}/)
})

test('停止 / 后台重启：后端没确认 draftKept 时不承诺改动保留', () => {
  for (const [raw, code] of [['已停止制作', 'cancelled'], ['后台重启', 'shutdown'], ['已停止制作', null]]) {
    assert.ok(!turn.describeFailure(raw, code).text.includes('保留'), `${raw}/${code}`)
    assert.match(turn.describeFailure(raw, code, true).text, /保留在工作稿里/, `${raw}/${code}`)
  }
})

/* S1：对话页历史与工作台左栏共用这一条判定 */
test('shippedInVersion：取这一轮之后紧接着的一版；确知没出过为 null；版本读不到、时间不明、先遇到回退都不下结论', () => {
  const edited = { outcome: { kind: 'edited' }, repliedAt: Date.parse('2026-11-27T10:00:00Z') }
  const v = (revision, at, restored, artifactPath = `v${revision}.mp4`) => ({ revision, createdAt: `2026-11-27T${at}:00Z`, restored, artifactPath })
  assert.equal(turn.shippedInVersion(edited, [v(2, '09:00'), v(4, '12:00'), v(3, '11:00')]).revision, 3)
  assert.equal(turn.shippedInVersion(edited, [v(2, '09:00')]), null)
  assert.equal(turn.shippedInVersion(edited, null), undefined)
  assert.equal(turn.shippedInVersion(edited, [v(3, '11:00', true), v(4, '12:00')]), undefined)
  /* 紧接的那一版没有成片文件：不算出片，也不越过它去关联 v4 */
  assert.equal(turn.shippedInVersion(edited, [v(2, '09:00'), v(3, '11:00', false, null), v(4, '12:00')]), undefined)
  /* 时间不明的版本：排在确定更早的版本之前不影响；紧接在这一轮之后就不下结论 */
  assert.equal(turn.shippedInVersion(edited, [{ revision: 1 }, v(2, '09:00'), v(3, '11:00')]).revision, 3)
  assert.equal(turn.shippedInVersion(edited, [v(2, '09:00'), { revision: 3 }, v(4, '12:00')]), undefined)
  /* 只到秒的版本时间与回复落在同一秒：分不清先后 */
  assert.equal(turn.shippedInVersion({ ...edited, repliedAt: Date.parse('2026-11-27T10:00:00.400Z') }, [{ revision: 3, createdAt: '2026-11-27T10:00:00Z' }]), undefined)
  assert.equal(turn.shippedInVersion({ ...edited, outcome: { kind: 'failed', reason: 'x' } }, [v(3, '11:00')]), null)
})

test('413 优先给压缩入口，保稿只依据 draftKept', () => {
  for (const kept of [true, false]) {
    const failure = turn.describeFailure('413', 'payload_too_large', kept)
    assert.equal(failure.retryLabel, '压缩上下文并继续')
    assert.match(failure.text, /图片或上下文体积超出了通道限制/)
    assert.equal(failure.text.includes('工作稿'), kept)
  }
})
