import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server
let BOT_TEMPLATES
let botDrafts
let workbenchBots
let sessionModel
let newBotFromTemplate

before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts'))
  ;({ newBotFromTemplate } = await server.ssrLoadModule('/src/features/bots/model/botModel.ts'))
  botDrafts = await server.ssrLoadModule('/src/features/bots/model/botDrafts.ts')
  workbenchBots = await server.ssrLoadModule('/src/features/bots/model/workbench.ts')
  sessionModel = await server.ssrLoadModule('/src/features/workbench/hooks/session/useBoundSession.ts')
})

after(async () => { await server?.close() })

test('卡片显示分镜和提问答案正文，保留普通星号与原始消息', async () => {
  const { shotPreviewText, requirementText } = await server.ssrLoadModule('/src/features/bots/components/botFormat.ts')
  assert.equal(shotPreviewText('**特写** 蓝丝带，**俯拍** 3*4，保留 **'), '特写 蓝丝带，俯拍 3*4，保留 **')
  assert.equal(requirementText('[form answers — ending]\n- 选择结局: 晨雾\n- 补充: (跳过)'), '晨雾')
  assert.equal(requirementText('我想看晨雾'), '我想看晨雾')
})

const projectId = 'project-a'
const at = '2026-12-25T10:00:00.000Z'
const bot = (templateId, id, sessionId) => ({
  ...newBotFromTemplate(BOT_TEMPLATES.find((item) => item.id === templateId), at, id),
  threads: sessionId ? { [projectId]: sessionId } : {},
})
const run = (id, member, sessionId, overrides = {}) => ({
  id, botId: member.id, projectId, sessionId, userMessageId: 'message-' + id, inputs: {}, prompt: '安排任务',
  userText: '安排任务', turn: 'brief', phases: [], engine: null, outputMode: 'ask', state: 'completed',
  phase: null, reply: '已完成', error: null, startedAt: at, finishedAt: at, ...overrides,
})

test('空会话位置被显式固定时，不会从 Bot 新建的会话列表回退选择最新项', () => {
  const sessions = [{ id: 'bot-session', updatedAt: 100 }]
  assert.equal(sessionModel.resolveCurrentSession(sessions, null, true), null)
  assert.equal(sessionModel.resolveCurrentSession(sessions, null, false).id, 'bot-session')
  assert.equal(sessionModel.resolveCurrentSession(sessions, 'missing', true), null)
})

test('发送清除旧稿时保留期间写入的下一句，失败时原稿不丢', () => {
  const key = botDrafts.taskKey(projectId, 'member-a')
  botDrafts.setDrafts(() => ({ [key]: { values: { topic: '晨雾' }, text: '第一句', assigning: true } }))
  const finish = botDrafts.beginBotSend(key, true)
  botDrafts.setBotDraftText(key, '下一句')
  finish(null)
  assert.deepEqual(botDrafts.getBotDrafts().drafts[key], { values: { topic: '晨雾' }, text: '下一句', assigning: false })

  const failed = botDrafts.beginBotSend(key, true)
  failed('没有发出去')
  assert.equal(botDrafts.getBotDrafts().drafts[key].text, '下一句')
  assert.equal(botDrafts.getBotDrafts().sendErrors[key], '没有发出去')

  const sent = botDrafts.beginBotSend(key, true)
  sent(null)
  assert.equal(botDrafts.getBotDrafts().drafts[key], undefined)
})

test('输入框卸载后的相同旧文字不复活已发送草稿', () => {
  const key = botDrafts.taskKey(projectId, 'member-b')
  botDrafts.setDrafts(() => ({ [key]: { values: {}, text: '已发送' } }))
  const finish = botDrafts.beginBotSend(key, true)
  finish(null)
  botDrafts.setBotDraftText(key, '已发送', '已发送')
  assert.equal(botDrafts.getBotDrafts().drafts[key], undefined)
})

test('工作台只展示本项目当前会话可核实的状态、并肩来源和采用版本', () => {
  const script = bot('script', 'script-bot', 'script-session')
  const visual = bot('visual', 'visual-bot', 'visual-session')
  const scriptReply = '| 镜号 | 画面 | 口播 | 时长 |\n| --- | --- | --- | --- |\n| 03 | 手摘红果 | 山里的一杯咖啡 | 8 秒 |'
  const scriptRun = run('script-run', script, 'script-session', { reply: scriptReply })
  const shot = { botId: script.id, runId: scriptRun.id, index: 0, number: '03', name: '小羽', scene: '手摘红果' }
  const visualRun = run('visual-run', visual, 'visual-session', { shot, reply: '侧逆光 #184F37', startedAt: '2026-12-25T10:02:00.000Z' })
  const bots = [script, visual]
  const runs = [scriptRun, visualRun]
  const source = workbenchBots.pairSource(projectId, visual, visualRun, bots, runs)
  assert.deepEqual(source, shot)
  assert.equal(workbenchBots.pairSource('other-project', visual, visualRun, bots, runs), undefined)
  assert.equal(workbenchBots.pairSource(projectId, { ...visual, threads: {} }, visualRun, bots, runs), undefined)

  const entry = { id: 'adoption-1', projectId, botId: script.id, runId: scriptRun.id, heading: '## 分镜脚本', adoptedAt: at }
  const reference = workbenchBots.adoptedReference(projectId, entry, bots, runs, [entry])
  assert.equal(reference.text, scriptReply)
  assert.equal(reference.voice, '山里的一杯咖啡')
  assert.equal(workbenchBots.adoptedReference('other-project', entry, bots, runs, [entry]), undefined)
  assert.equal(workbenchBots.adoptedReference(projectId, { ...entry, runId: 'missing' }, bots, runs, [entry]), undefined)

  const launch = workbenchBots.resolveBotLaunch({ projectId, botId: visual.id, view: 'pair', runId: visualRun.id }, bots, runs)
  assert.deepEqual(launch.jump, shot)
  assert.deepEqual(launch.pair.ids, [script.id, visual.id])
  assert.equal(workbenchBots.resolveBotLaunch({ projectId, botId: visual.id, view: 'pair', runId: 'missing' }, bots, runs).panel.view, 'overview')
})

test('任务列表按成员只列最新任务，并优先待补充与当前未解决状态', () => {
  const member = bot('script', 'script-bot', 'script-session')
  const oldRun = run('old', member, 'script-session', { startedAt: '2026-12-24T10:00:00.000Z' })
  const latest = run('latest', member, 'script-session', { state: 'awaiting_info', startedAt: '2026-12-25T10:00:00.000Z' })
  const tasks = workbenchBots.projectBotTasks(projectId, [member], [oldRun, latest], [])
  assert.equal(tasks.length, 1)
  assert.equal(tasks[0].run.id, 'latest')
  assert.equal(tasks[0].state, 'awaiting_info')
})
