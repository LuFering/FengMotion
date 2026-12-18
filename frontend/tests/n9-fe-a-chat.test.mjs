import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 第九轮 N-FE-A：对话页可见性 —— 用户气泡里的提问卡答案 / 样帧选择显示成人话；回答提问卡后回到底部。 */

let server, qf, sketch
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  qf = await server.ssrLoadModule('/src/features/chat/model/questionForm.ts')
  sketch = await server.ssrLoadModule('/src/features/chat/model/sketchChoice.ts')
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

const form = {
  id: 'direction',
  questions: [
    { id: 'pace', label: '节奏想怎么调？' },
    { id: 'text', label: '画面上要出现文字吗？' },
    { id: 'note', label: '还有什么要补充的？（选填）' },
  ],
}

test('答案消息原文不变，解析回「问题 → 答案」列表；多行补充接回同一题；未答记为跳过', () => {
  const msg = qf.formatFormAnswers(form, { pace: '再紧一点', text: '', note: '风格要霓虹\n别太花: 简洁' })
  assert.ok(msg.startsWith('[form answers — direction]'), '发给后端的机器头必须保留')
  const items = qf.parseFormAnswers(msg)
  assert.deepEqual(items, [
    { label: '节奏想怎么调？', value: '再紧一点', skipped: false },
    { label: '画面上要出现文字吗？', value: '(跳过)', skipped: true },
    { label: '还有什么要补充的？（选填）', value: '风格要霓虹\n别太花: 简洁', skipped: false },
  ])
})

test('不是答案消息时返回 null，气泡照原文显示', () => {
  assert.equal(qf.parseFormAnswers('帮我做个视频'), null)
  assert.equal(qf.parseFormAnswers(''), null)
  assert.equal(qf.parseFormAnswers(null), null)
  assert.equal(qf.parseFormAnswers('[form answers — x]'), null, '一题都没有也照原文')
})

test('问题短写法去掉问号与句末括注', () => {
  assert.equal(qf.shortQuestionLabel('节奏想怎么调？'), '节奏想怎么调')
  assert.equal(qf.shortQuestionLabel('还有什么要补充的？（选填）'), '还有什么要补充的？'.replace('？', ''))
  assert.equal(qf.shortQuestionLabel('？'), '？', '去空了就保留原文')
})

test('样帧选择消息去掉机器头显示；其他消息返回 null', () => {
  const msg = sketch.sketchChoiceMessage('s2', '霓虹几何')
  assert.equal(sketch.chosenSketchId(msg), 's2', '机器头仍可认回')
  assert.equal(sketch.sketchChoiceDisplay(msg), '用「霓虹几何」这个方向')
  assert.equal(sketch.sketchChoiceDisplay('随便说一句'), null)
})

test('渲染阶段计时从后端 phaseStartedAt 起算；排队不计时；长时间提示不报固定分钟数', async () => {
  const ct = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
  const base = { requestId: 'r', sessionId: 's', userMessageId: 'u', result: null, error: null, createdAt: '2026-11-27T01:00:00Z', startedAt: '2026-11-27T01:00:10Z' }
  const rendering = ct.jobToTurn({ ...base, state: 'running', phase: 'rendering', phaseStartedAt: '2026-11-27T01:05:00Z' })
  assert.equal(ct.creationTimerStart(rendering), Date.parse('2026-11-27T01:05:00Z'), '渲染从渲染开始算')
  const analyzing = ct.jobToTurn({ ...base, state: 'running', phase: 'analyzing', phaseStartedAt: '2026-11-27T01:00:10Z' })
  assert.equal(ct.creationTimerStart(analyzing), Date.parse('2026-11-27T01:00:10Z'), '其余阶段从开跑算')
  const oldBackend = ct.jobToTurn({ ...base, state: 'running', phase: 'rendering' })
  assert.equal(ct.creationTimerStart(oldBackend), Date.parse('2026-11-27T01:00:10Z'), '旧后端没有字段退回开跑时间')
  const queued = ct.jobToTurn({ ...base, state: 'running', phase: 'rendering', queued: true, startedAt: null })
  assert.equal(ct.creationTimerStart(queued), null)
  const done = ct.jobToTurn({ ...base, state: 'rendered', phase: 'completed', phaseStartedAt: '2026-11-27T01:05:00Z', narration: '先读需求。' })
  assert.equal(done.phaseStartedAt, null, '结束后不再计时')
  assert.equal(done.narration, '先读需求。', '叙述随回合带出')
  const hint = ct.creationRunHint(rendering, Date.parse('2026-11-27T01:30:00Z'))
  assert.ok(hint && !/10–20/.test(hint), '不再写死 10–20 分钟')
})

test('一轮结束时清掉「接上旧的一轮」标记；消息里的发送入口发出后回到底部', () => {
  const s = src('features/chat/Conversation.tsx')
  assert.match(s, /if \(!pending\) \{ resumeRoundRef\.current = false; return \}/)
  assert.match(s, /send=\{sendAndFollow\}/)
  assert.match(s, /if \(result === 'started'\) toBottom\(\)/)
  assert.match(s, /submit=\{submitAndFollow\}/, '输入框发送（含修改轮）发出后也回到底部')
  const bubble = src('features/chat/components/ChatMessage.tsx')
  assert.match(bubble, /<UserBubble text=\{text\} lead=\{bubbleLead\} \/>/)
  assert.match(bubble, /\{lead\}\{text \? \(sketchChoiceDisplay\(text\) \?\? text\)/)
})

test('Agent结束但平台仍检查或渲染时，两处线程继续显示同请求叙述，不混用别轮过程', async () => {
  const ct = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
  const turn = { running: true, requestId: 'current', narration: '画面已连上，正在出片。' }
  assert.equal(ct.creationProgressText(turn, { requestId: 'current', text: '正在写画面。' }), '正在写画面。')
  assert.equal(ct.creationProgressText(turn), turn.narration)
  assert.equal(ct.creationProgressText(turn, { requestId: 'current', text: '' }), turn.narration)
  assert.equal(ct.creationProgressText(turn, { requestId: 'old', text: '旧任务过程' }), turn.narration)
  assert.equal(ct.creationProgressText({ ...turn, narration: null }), null)
  assert.equal(ct.creationProgressText({ ...turn, running: false }), null)
})

test('「制作过程」叙述去掉能解析的提问表单，换成一行说明；解析不了的照原文留着', () => {
  const body = '{"questions":[{"id":"style","label":"想要哪种感觉？","type":"radio","options":["A","B"]}]}'
  const text = `先判断方向。\n\n<question-form id="direction" title="先定个方向">${body}</question-form>\n\n也可以直接回复「直接做」。`
  const out = qf.stripQuestionForms(text)
  assert.ok(!out.includes('<question-form'), '不露原始标记')
  assert.ok(!out.includes('"questions"'), '不露 JSON')
  assert.match(out, /提问卡「先定个方向」/)
  assert.ok(out.startsWith('先判断方向。') && out.endsWith('也可以直接回复「直接做」。'))
  assert.equal(qf.stripQuestionForms('没有表单的叙述'), '没有表单的叙述')
  const broken = '<question-form id="x">不是 JSON</question-form>'
  assert.equal(qf.stripQuestionForms(broken), broken, '解析不了不吞内容')
})

test('任务空体（2xx 无 body）不当任务读字段：isCreationJob 拦住 undefined / 缺身份的对象', async () => {
  const cc = await server.ssrLoadModule('/src/features/creation/services/creationClient.ts')
  assert.equal(cc.isCreationJob(undefined), false)
  assert.equal(cc.isCreationJob(null), false)
  assert.equal(cc.isCreationJob({}), false)
  assert.equal(cc.isCreationJob({ projectId: 'p' }), false)
  assert.equal(cc.isCreationJob({ projectId: 'p', requestId: 'r', state: 'running' }), true)
})

test('任务结果里的 skill / sketches 进回合：会话回复读回前，技能标注与样帧卡靠它', async () => {
  const ct = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
  const base = { requestId: 'r', sessionId: 's', userMessageId: 'u', error: null, createdAt: '2026-11-27T01:00:00Z' }
  const skill = { id: 'p.1', name: 'promo-video-maker', mode: 'auto' }
  const asked = ct.jobToTurn({ ...base, state: 'awaiting_info', phase: 'awaiting_info', result: { state: 'awaiting_info', reply: '先定方向', skill, sketches: [{ id: 'stage', label: '暗场' }] } })
  assert.deepEqual(asked.skill, skill)
  assert.equal(asked.sketches.length, 1)
  const plain = ct.jobToTurn({ ...base, state: 'rendered', phase: 'completed', result: { state: 'rendered', reply: 'ok' } })
  assert.equal(plain.skill, null, '没用技能为 null')
  assert.equal(plain.sketches, null)
  const block = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.match(block, /m\.render\?\.skill \?\? turn\?\.skill \?\? null/)
})

test('制作过程去掉结尾和回复重复的那段：只留过程，叙述就是回复时不显示', async () => {
  const ct = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
  const f = ct.narrationWithoutReply
  assert.equal(f('先读一下项目。\n\n结尾停留 1 秒最合适。', '结尾停留 1 秒最合适。'), '先读一下项目。')
  assert.equal(f('先读一下项目。\n结尾停留\n  1 秒最合适。', '结尾停留 1 秒\n最合适。'), '先读一下项目。', '空白差异不影响判断')
  assert.equal(f('结尾停留 1 秒最合适。', ' 结尾停留 1 秒最合适。\n'), null, '叙述就是回复：不显示')
  assert.equal(f('先读一下项目，再改字幕。', '改好了。'), '先读一下项目，再改字幕。', '不重复时原样保留')
  assert.equal(f('先读一下项目。', ''), '先读一下项目。', '回复为空时原样保留')
  assert.equal(f('   ', '回复'), null)
  const block = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.match(block, /narrationWithoutReply\(narrationText, stripQuestionForms\(m\.text \?\? ''\)\)/)
})
