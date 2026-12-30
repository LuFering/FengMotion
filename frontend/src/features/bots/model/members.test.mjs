import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
let vite, model, bots, drafts
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('../../../..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  model = await vite.ssrLoadModule('/src/features/bots/model/members.ts')
  bots = await vite.ssrLoadModule('/src/features/bots/model/botStore.ts')
  const templates = await vite.ssrLoadModule('/src/features/bots/model/templates.ts')
  globalThis.memberTestTemplates = templates.BOT_TEMPLATES
  drafts = await vite.ssrLoadModule('/src/features/bots/model/botDrafts.ts')
  globalThis.memberTaskKey = drafts.taskKey
})
after(() => vite?.close())
const project = { id: 'island-project', name: '临海茶园', targetDuration: 45 }
test('成员预览不建档，显式投递后生成待确认草稿并沿用项目时长', () => {
  const previews = model.newPreviews()
  assert.deepEqual(model.availableMembers([], previews).map(member => member.templateId), ['script', 'polish', 'visual', 'review', 'subtitle', 'architect', 'environment'])
  assert.equal(bots.getBotStoreSnapshot().bots.length, 0)
  const launched = model.prepareMember({ view: 'template', projectId: project.id, templateId: 'script' }, project, '茶园清晨的采摘记录')
  assert.equal(typeof launched, 'object')
  assert.equal(launched.view, 'chat')
  const bot = bots.getBotStoreSnapshot().bots.find(item => item.id === launched.botId)
  const draft = drafts.getBotDrafts().drafts[globalThis.memberTaskKey(project.id, bot.id)]
  assert.equal(draft.assigning, true)
  assert.equal(draft.values.topic, '茶园清晨的采摘记录')
  assert.equal(draft.values.duration, '45 秒')
  assert.equal(bots.getBotStoreSnapshot().runs.length, 0)
})
test('在成员原稿里追加文稿时不覆盖已有文字和其它输入', () => {
  const saved = bots.createBot(globalThis.memberTestTemplates.find(template => template.id === 'polish'))
  const preview = model.newPreviews().find(bot => bot.templateId === 'polish')
  const target = model.prepareMember({ view: 'chat', projectId: project.id, botId: saved.id }, project, '追加')
  assert.equal(typeof target, 'object')
  const bot = bots.getBotStoreSnapshot().bots.find(item => item.id === target.botId)
  drafts.setDrafts(prev => ({ ...prev, [globalThis.memberTaskKey(project.id, bot.id)]: { values: { draft: '旧文稿', tone: '口语' }, text: '补充说明' } }))
  const result = model.appendExcerpt(preview, project.id, drafts.getBotDrafts().drafts[globalThis.memberTaskKey(project.id, bot.id)], '新段落')
  assert.equal(result.values.draft, '旧文稿\n\n新段落')
  assert.equal(result.values.tone, '口语')
  assert.equal(result.text, '补充说明')
})
test('拒绝空内容、超限内容和成员执行中的投递', () => {
  assert.match(model.prepareMember({ view: 'template', projectId: project.id, templateId: 'subtitle' }, project, ' '), /请选择/)
  assert.match(model.prepareMember({ view: 'template', projectId: project.id, templateId: 'subtitle' }, project, 'x'.repeat(20001)), /请选择/)
  const created = bots.createBot(null)
  bots.upsertRun({ id: 'active', projectId: project.id, botId: created.id, sessionId: 's', userMessageId: 'm', outputMode: 'ask', state: 'running', turn: 'brief', phases: [], phase: null, inputs: {}, prompt: '', userText: '', reply: null, note: null, engine: null, startedAt: new Date().toISOString(), finishedAt: null, error: null })
  assert.match(model.prepareMember({ view: 'chat', projectId: project.id, botId: created.id }, project, '不可插队'), /正在处理/)
})
test('拖稿点名只拦截同项目同成员的发出中和运行中状态', () => {
  const id = 'island-member'
  const key = drafts.taskKey(project.id, id)
  const running = { botId: id, projectId: project.id, state: 'running' }
  assert.equal(model.memberBusy(project.id, id, [running], {}), true)
  assert.equal(model.memberBusy(project.id, id, [], { [key]: true }), true)
  assert.equal(model.memberBusy('another-project', id, [running], { [key]: true }), false)
  assert.equal(model.memberBusy(project.id, 'another-member', [running], { [key]: true }), false)
  for (const state of ['completed', 'failed', 'cancelled', 'awaiting_info', 'unknown']) {
    assert.equal(model.memberBusy(project.id, id, [{ ...running, state }], {}), false)
  }
})
