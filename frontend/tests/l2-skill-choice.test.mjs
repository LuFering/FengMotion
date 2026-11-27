import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

/* 第九轮 L2：技能选择（自动 / 指定 / 不用）、样帧选择消息、提问卡已答、创作请求带 skill。 */

let server, choice, sketch, fp, qf
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  choice = await server.ssrLoadModule('/src/features/skills/model/skillChoice.ts')
  sketch = await server.ssrLoadModule('/src/features/chat/model/sketchChoice.ts')
  fp = await server.ssrLoadModule('/src/features/chat/model/sendFingerprint.ts')
  qf = await server.ssrLoadModule('/src/features/chat/model/questionForm.ts')
})
after(async () => { await server?.close() })

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('技能选择默认「沿用」，沿用不往请求里带 skill 字段（后端沿用项目已选用的技能）；显式「自动」带 auto', () => {
  choice.resetSkillState()
  assert.equal(choice.getSkillChoice('s1'), 'inherit')
  assert.deepEqual(choice.skillRequestField('inherit'), {})
  assert.deepEqual(choice.skillRequestField('auto'), { skill: 'auto' })
  assert.deepEqual(choice.skillRequestField('none'), { skill: 'none' })
  assert.deepEqual(choice.skillRequestField('abc.123'), { skill: 'abc.123' })
})

test('选择按会话记；首页选的技能建好会话后转给新会话', () => {
  choice.resetSkillState()
  choice.setSkillChoice(choice.HOME_KEY, 'pkg.skill1')
  choice.setSkillChoice('other', 'none')
  choice.moveSkillChoice(choice.HOME_KEY, 'new-session')
  assert.equal(choice.getSkillChoice('new-session'), 'pkg.skill1')
  assert.equal(choice.getSkillChoice(choice.HOME_KEY), 'inherit')
  assert.equal(choice.getSkillChoice('other'), 'none')
  choice.setSkillChoice('new-session', 'inherit')
  assert.equal(choice.getSkillChoice('new-session'), 'inherit')
})

test('样帧选择消息可往返；普通消息、表单答案都不算样帧选择', () => {
  const msg = sketch.sketchChoiceMessage('beat-cut', '卡点快剪')
  assert.ok(msg.startsWith('[sketch — beat-cut]'))
  assert.equal(sketch.chosenSketchId(msg), 'beat-cut')
  assert.equal(sketch.chosenSketchId('给我的耳机做个宣传视频'), null)
  assert.equal(sketch.chosenSketchId('[form answers — direction]\n- 画幅: 竖屏'), null)
  assert.equal(sketch.chosenSketchId(null), null)
})

test('表单答案消息能被认出（提问卡据此显示「已回答」）', () => {
  const form = { id: 'direction', title: '先定个方向', questions: [{ id: 'f', label: '画幅', type: 'radio', options: ['竖屏（推荐）'] }] }
  const answer = qf.formatFormAnswers(form, { f: '竖屏（推荐）' })
  assert.equal(qf.isFormAnswersMessage(answer), true)
  assert.equal(qf.isFormAnswersMessage('卖点那段节奏太慢'), false)
})

test('创作指纹：换技能是另一份请求；不带技能时与旧指纹一致', () => {
  const base = { projectId: 'p', intent: '做个宣传片', references: [], previewImage: null, baseVersion: null, correction: null }
  const plain = fp.creationFingerprint(base)
  assert.equal(fp.creationFingerprint({ ...base, skill: undefined }), plain)
  assert.notEqual(fp.creationFingerprint({ ...base, skill: 'pkg.a' }), plain)
  assert.notEqual(fp.creationFingerprint({ ...base, skill: 'pkg.a' }), fp.creationFingerprint({ ...base, skill: 'none' }))
})

test('三处输入框都挂同一个技能选择控件，请求体带 skill', () => {
  assert.match(src('features/home/components/HomeComposer.tsx'), /<SkillPicker choiceKey=\{HOME_KEY\}/)
  assert.match(src('features/chat/components/conversation/ConversationComposerSeat.tsx'), /<SkillPicker choiceKey=\{props\.activeSessionId\}/)
  assert.match(src('features/workbench/components/RightPanel.tsx'), /<SkillPicker choiceKey=\{currentSession\?\.id\}/)
  assert.match(src('features/creation/services/creationClient.ts'), /input\.skill \? \{skill:input\.skill\}/)
  assert.match(src('features/chat/services/sendToServerSteps.ts'), /skillRequestField\(getSkillChoice\(sessionId\)\)/)
  assert.match(src('features/workbench/services/submitFilmCorrection.ts'), /skillRequestField\(getSkillChoice\(effectiveSid\)\)/)
  assert.match(src('app/App.tsx'), /moveSkillChoice\(HOME_KEY, sessionId\)/)
})

test('回复：本轮技能标注、样帧卡、提问轮次不挂「本轮没有改动工程」', () => {
  const block = src('features/chat/components/conversation/AiMessageBlock.tsx')
  assert.match(block, /本轮按『/)
  assert.match(block, /<SketchCards /)
  assert.match(block, /noChange && !asksUser/)
  assert.match(src('features/chat/components/conversation/ConversationThread.tsx'), /nextUserText=/)
  /* 样帧图片只按任务 + 样帧 id 读，不拼任何文件路径 */
  assert.match(src('features/chat/components/SketchCards.tsx'), /creation-jobs\/\$\{encodeURIComponent\(requestId\)\}\/sketches\/\$\{encodeURIComponent\(id\)\}/)
})
