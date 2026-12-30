import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createElement as h } from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { fakeStudio, startViteForModules } from './support/fake-studio.mjs'

let server, api, tasks, service, bot, botModel, Assignment, ProjectTaskDetails, BotExecution
const project = { id: 'project-a', name: '春日茶园' }
const task = {
  projectId: project.id, sessionId: 'session-a', requestId: 'request-a', taskId: 'task-a',
  botId: 'subtitle', capability: 'subtitle.reflow.v1', state: 'delivered', updatedAt: '2026-12-25T12:00:00.000Z',
  summary: '字幕已按语义断行', changedFiles: ['captions/main.json'], sourceHash: 'hash-a',
}

before(async () => {
  server = await startViteForModules()
  api = await server.ssrLoadModule('/src/api/index.ts')
  tasks = await server.ssrLoadModule('/src/features/bots/model/projectTasks.ts')
  service = await server.ssrLoadModule('/src/features/bots/services/projectTasks.ts')
  const { BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts')
  botModel = await server.ssrLoadModule('/src/features/bots/model/botModel.ts')
  bot = botModel.newBotFromTemplate(BOT_TEMPLATES.find(t => t.id === task.botId), task.updatedAt, 'local-owner')
  ;({ Assignment } = await server.ssrLoadModule('/src/features/bots/components/Assignment.tsx'))
  ;({ ProjectTaskDetails } = await server.ssrLoadModule('/src/features/bots/components/ProjectTask.tsx'))
  ;({ BotExecution } = await server.ssrLoadModule('/src/features/bots/components/BotExecution.tsx'))
})

after(async () => {
  api?.installStudioHttpApi(null)
  await server?.close()
})

test('同一角色的本机副本不重复认领派遣，当前项目按运行、待答、最近结果展示', () => {
  const copy = { ...bot, id: 'local-copy', createdAt: '2026-12-26T00:00:00.000Z' }
  const waiting = { ...task, taskId: 'ask', state: 'awaiting_info' }
  const active = { ...task, taskId: 'active', state: 'running' }
  const list = [task, waiting, active, { ...task, projectId: 'project-b' }, { ...task, capability: 'subtitle.line_length.v1' }]
  const owned = tasks.tasksByMember(project.id, [copy, bot], list)
  assert.deepEqual([...owned.keys()], [bot.id])
  assert.deepEqual(owned.get(bot.id), [task, waiting, active])
  assert.equal(tasks.featuredTask(owned.get(bot.id)), active)
  assert.equal(tasks.featuredTask([task, waiting]), waiting)
  assert.equal(tasks.featuredTask([task]), task)
  assert.equal(tasks.featuredTask([]), undefined)
})

test('工作台点名只展示本项目已授权的专员，其他成员按所属界面提示权限', async () => {
  const { CrewMention } = await server.ssrLoadModule('/src/features/bots/components/CrewCards.tsx')
  const { AgentContext } = await server.ssrLoadModule('/src/features/bots/agents/context.ts')
  const { CrewContext } = await server.ssrLoadModule('/src/features/bots/components/crewContext.ts')
  const roster = {
    members: [{ botId: 'subtitle', role: 'subtitle', name: '小字' }, { botId: 'review', role: 'review', name: '审片' }],
    environment: { botId: 'environment', role: 'environment', name: '析境' },
  }
  const specialist = { policy: 'allow', projects: [project.id], harness: true }
  const value = { specialists: { studio: specialist, environment: { ...specialist, harness: false } } }
  const menu = projectId => render(h(AgentContext, { value }, h(CrewContext, { value: { projectId, roster } },
    h(CrewMention, { draft: '@' }))))
  assert.match(menu(project.id), /小字.*审片.*环境勘景.*未允许 Harness 调用/)
  const other = menu('project-b')
  assert.doesNotMatch(other, /小字|审片|析境/)
  assert.equal(other.match(/未指派到本项目/g)?.length, 2)
})

test('派遣读取传取消信号并隔离异项目，不把格式错误当成空清单', async () => {
  const signal = new AbortController().signal
  const payload = { items: [task, null, { ...task, projectId: 'project-b' }, { ...task, botId: 'review' },
    { ...task, requestId: '' }, { ...task, botId: undefined, capability: undefined }] }
  const studio = fakeStudio({ 'http.get': async () => payload })
  api.installStudioHttpApi(studio.client)
  assert.deepEqual(await service.readProjectTasks(project.id, signal), [task])
  assert.deepEqual(studio.calls[0], ['http.get', '/projects/project-a/bot-tasks', { signal }])
  delete payload.items
  await assert.rejects(service.readProjectTasks(project.id, signal), /列表格式异常/)
})

test('只有同一项目、会话和能力下的明确续答才会关闭旧问题入口', () => {
  const question = { ...task, taskId: 'q1', state: 'awaiting_info', summary: '选哪条字幕？', question: '选哪条字幕？' }
  const reply = { ...task, previousTaskId: question.taskId, state: 'applied' }
  const list = tasks.markAnsweredTasks([reply, question])
  assert.equal(tasks.featuredTask(list), reply)
  assert.equal(tasks.projectTaskState(list[1]).label, '已回答')
  assert.equal(question.answered, undefined)
  const html = render(h(ProjectTaskDetails, { bot, projectName: project.name, task: list[1] }))
  assert.doesNotMatch(html, /去工作台回答|待确认/)
  assert.equal(html.match(/选哪条字幕？/g)?.length, 1)
  for (const field of ['sessionId', 'projectId', 'capability', 'previousTaskId']) {
    assert.equal(tasks.featuredTask(tasks.markAnsweredTasks([{ ...reply, [field]: 'other' }, question])), question)
  }
})

test('首轮重试逐字还原含快捷意图的补充要求，修改指令或写权限后不能直接重放', () => {
  const extra = '只保留口播。\n补充要求：需要短一点。'
  const inputs = { draft: '今天在山谷采茶。' }
  const first = { turn: 'brief', inputs, outputMode: bot.outputMode, prompt: botModel.renderBrief(bot, inputs, extra) }
  assert.equal(botModel.retryBriefExtra(bot, first), extra)
  assert.equal(botModel.retryBriefExtra(bot, { ...first, prompt: botModel.renderBrief(bot, inputs) }), '')
  assert.equal(botModel.retryBriefExtra({ ...bot, instruction: '改了要求' }, first), null)
  assert.equal(botModel.retryBriefExtra({ ...bot, outputMode: 'draft' }, first), null)
})

test('只有待应用候选能带原指纹提交，只有排队和运行可停止，越界响应不能更新当前任务', async () => {
  const studio = fakeStudio({ 'http.post': async path => ({ ...task, state: path.endsWith('/apply') ? 'applied' : 'cancelling' }) })
  api.installStudioHttpApi(studio.client)
  assert.equal((await service.changeProjectTask(project.id, task, 'apply')).state, 'applied')
  for (const state of ['queued', 'running']) {
    assert.equal((await service.changeProjectTask(project.id, { ...task, state }, 'cancel')).state, 'cancelling')
  }
  for (const state of ['applied', 'unchanged', 'cancelled', 'cancelling', 'failed', 'interrupted', 'awaiting_info']) {
    for (const action of ['apply', 'cancel']) {
      await assert.rejects(service.changeProjectTask(project.id, { ...task, state }, action), /任务状态有变化/)
    }
  }
  await assert.rejects(service.changeProjectTask(project.id, { ...task, sourceHash: ' ' }, 'apply'), /任务状态有变化/)
  await assert.rejects(service.changeProjectTask(project.id, task, 'cancel'), /任务状态有变化/)
  await assert.rejects(service.changeProjectTask('project-b', task, 'apply'), /不属于当前项目/)
  assert.deepEqual(studio.calls, [
    ['http.post', '/projects/project-a/bot-tasks/task-a/apply', { sourceHash: 'hash-a' }],
    ['http.post', '/projects/project-a/bot-tasks/task-a/cancel', {}],
    ['http.post', '/projects/project-a/bot-tasks/task-a/cancel', {}],
  ])
  for (const field of ['projectId', 'sessionId', 'requestId', 'taskId', 'botId', 'capability']) {
    api.installStudioHttpApi(fakeStudio({ 'http.post': async () => ({ ...task, [field]: 'other' }) }).client)
    await assert.rejects(service.changeProjectTask(project.id, task, 'apply'), /返回了其他任务/)
  }
})

test('手动任务保留一份可编辑要求、来源、写入范围与唯一确认操作', () => {
  const properties = { bot, project, draft: { assigning: true, source: { label: '小羽的口播' } } }
  const editor = h('textarea', { defaultValue: '分行要求' })
  const html = render(h(Assignment, properties, editor))
  assert.match(html, /小字 负责 · 来自小羽的口播/)
  assert.match(html, /只回复，不改工作稿/)
  assert.equal(html.match(/确认分配/g)?.length, 1)
  assert.equal(html.match(/分行要求/g)?.length, 1)
  assert.doesNotMatch(html, /bt-send|bt-preview/)
  assert.match(render(h(Assignment, { ...properties, bot: { ...bot, outputMode: 'draft' } }, editor)), /会直接修改工作稿/)
})

test('派遣详情展示来源、实际文件和阶段对应操作，追问回工作台，应用和出片分开', () => {
  const detail = (overrides, stale = false) => render(h(ProjectTaskDetails, { bot, projectName: project.name, task: { ...task, ...overrides }, stale }))
  assert.match(detail({}), /工作台派遣/)
  assert.match(detail({}), /captions\/main.json/)
  assert.match(detail({}), /采用到工作稿/)
  assert.match(detail({ candidateHash: 'hash-c' }), /交付 <code>hash-c/)
  const files = detail({ track: 'captions/main.json', maxChars: 10, changedFiles: ['public/captions/reflow-task-a.json', 'src/index.tsx'] })
  assert.match(files, /原字幕轨.*main.json.*每行最多 10 字.*新版字幕轨 · JSON.*src\/index.tsx/)
  assert.doesNotMatch(files, /<details/)
  assert.match(files, /<button[^>]+aria-controls="([^"]+)"[^>]+aria-expanded="false".*文件路径和指纹.*id="\1" hidden="".*reflow-task-a.json/)
  assert.match(files, /采用到工作稿.*bt-disclosure-trigger/, '展开指纹时不应将采用按钮挤到折叠内容后方')
  assert.match(detail({ botId: 'visual', replacement: 'uploads/hero.png', match: 'expectedSha256' }), /指纹匹配的原件.*hero.png/)
  assert.doesNotMatch(detail({}), /已写入工作稿|已出片/)
  assert.match(detail({}, true), /暂时无法更新任务/)
  assert.doesNotMatch(detail({ sourceHash: null }), /采用到工作稿/)
  assert.match(detail({ state: 'running' }), /停止任务/)
  assert.match(detail({ state: 'awaiting_info', question: '使用哪条字幕？', choices: ['中文', '英文'] }), /中文.*英文.*去工作台回答/)
  assert.match(detail({ state: 'applied', afterHash: 'hash-b' }), /已写入工作稿.*hash-b/)
  assert.doesNotMatch(detail({ state: 'applied' }), /采用到工作稿|已出片/)
  assert.match(detail({ state: 'failed', error: '找不到字幕' }), /执行失败.*找不到字幕/)
  assert.match(detail({ state: 'cancelled' }), /已停止/)
})

test('本轮进度默认不展开历史和长表，区分停止、失败、未知与已采用', () => {
  const latest = {
    id: 'r1', projectId: project.id, userMessageId: 'u1', turn: 'brief', outputMode: 'ask', userText: '按语义断行',
    phases: ['analyzing'], startedAt: task.updatedAt, finishedAt: '2026-12-25T12:00:08.000Z', reply: '一段较长的正文',
  }
  const panel = (state, extra = {}) => render(h(BotExecution, { bot, projectName: project.name, task: 'review',
    thread: { messages: [] }, runs: [{ ...latest, state }], onRetry() {}, ...extra }))
  const stopped = panel('cancelled')
  assert.match(stopped, /查看完整执行记录/)
  assert.match(stopped, /已停止.*8s.*按语义断行.*重新执行/)
  assert.doesNotMatch(stopped, /一段较长的正文|open-workbench-thread|执行失败/)
  assert.match(panel('unknown'), /重新读取状态/)
  assert.doesNotMatch(panel('unknown'), /重新执行/)
  assert.match(panel('completed', { adoptedAt: task.updatedAt }), /稿件采用.*已写入项目方案.*工作稿.*本轮只回复，未写入工作稿/)
})

test('工作台按实际职责识别自定义成员，未知能力与角色错配不可采用', () => {
  const custom = { ...task, role: 'subtitle', botId: 'member-one' }
  assert.equal(tasks.knownProjectTask(custom), true)
  assert.equal(tasks.knownProjectTask({ ...custom, role: 'review' }), false)
  assert.equal(tasks.knownProjectTask({ ...custom, capability: 'other' }), false)
  assert.equal(tasks.canApplyTask({ ...custom, state: 'reviewed' }), false)
  assert.equal(tasks.markAnsweredTasks([{ ...custom, state: 'awaiting_info' }, { ...task, taskId: 'next', previousTaskId: task.taskId }])[0].answered, undefined)
})

test('同一审片的每条问题钉有独立标识，选中后保留对应轨道与时间', async () => {
  const { crewReviewCues } = await server.ssrLoadModule('/src/features/workbench/model/crewReview.ts')
  const cues = crewReviewCues({ ...task, pins: [
    { time: 0, end: 1, kind: 'black', label: '疑似黑帧' },
    { time: 3, end: 4, kind: 'subtitle', label: '字幕过长', track: 'captions/b.json' },
  ] })
  const selected = cues.find(cue => cue.messageId === cues[1].messageId)
  assert.equal(selected.time, 3)
  assert.match(selected.text, /字幕过长 · captions\/b.json/)
})

test('成片审片只标记真实 RMS 持续偏低的区间，无法解码不推断静音', async () => {
  const { quietSpans } = await server.ssrLoadModule('/src/features/workbench/model/crewReview.ts')
  assert.deepEqual(quietSpans({ status: 'silent', duration: 20 }), [])
  const spans = quietSpans({ status: 'ready', rms: Float32Array.from([1, 0, 0, 0, 1, 0]), duration: 6 })
  assert.deepEqual(spans.map(({ time, end }) => [time, end]), [[1, 4]])
})

test('审片弹窗跟随追问的同源续答，忽略无关会话', () => {
  const first = { ...task, state: 'awaiting_info' }
  const second = { ...first, taskId: 'second', previousTaskId: first.taskId }
  const third = { ...task, taskId: 'third', previousTaskId: 'second' }
  assert.equal(tasks.latestTask([{ ...third, sessionId: 'elsewhere' }, third, second, first], first.taskId), third)
})

test('连续审片保留声道幅度、短脉冲、近满幅与末窗实际时长', async () => {
  const { measureLevels } = await server.ssrLoadModule('/live-preview/harness/audioPeaks.ts')
  const { quietSpans } = await server.ssrLoadModule('/src/features/workbench/model/crewReview.ts')
  const left = new Float32Array(8000 * 7)
  const right = left.slice()
  right.fill(1, 24000, 25600)
  right[41001] = 1
  const levels = await measureLevels([left, right], 8000)
  assert.equal(levels.rms.length, 70)
  assert(levels.rms[51] > 0.005)
  const pins = quietSpans({ levels, duration: 7, status: 'ready' })
  assert.deepEqual(pins.map(p => [p.time, p.end]), [[0, 3], [3, 3.2]])
  assert.match(pins[1].text, /满幅/)
  assert.deepEqual(quietSpans({ levels, duration: 2.99 }), [])
  assert.equal(quietSpans({ levels: await measureLevels([left], 8000), status: 'silent', duration: 7 })[0].end, 7)
})

test('只联结准确轨道，完成、断开和已答的任务不会留下头像', () => {
  const roster = { members: [], bindings: [{ botId: 'visual', trackId: 'persist' }], detached: ['hidden'] }
  const links = tasks.trackLinks(roster, [
    { ...task, state: 'running', trackId: 'a' },
    { ...task, state: 'awaiting_info', trackId: 'b' },
    { ...task, state: 'applied', trackId: 'c' },
    { ...task, state: 'unchanged', trackId: 'd' },
    { ...task, state: 'cancelled', trackId: 'e' },
    { ...task, taskId: 'hidden', trackId: 'f' },
    { ...task, state: 'awaiting_info', answered: true, trackId: 'g' }, task,
  ])
  assert.deepEqual([...links.keys()], ['persist', 'a', 'b'])
  assert.equal(links.get('persist').tasks.length, 0)
  assert.equal(links.get('a').tasks[0].state, 'running')
  assert.equal(tasks.trackLinks(undefined, []).size, 0)
})

test('Bot 页配置只同步成员定义，空白成员和复制品保持独立身份', async () => {
  const { memberProfiles } = await server.ssrLoadModule('/src/features/bots/services/memberProfiles.ts')
  const { BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts')
  const author = { ...bot, id: 'primary', templateId: 'subtitle', name: '短句', instruction: '短句优先', engine: { harness: 'codex', model: 'a' } }
  const copy = { ...author, copyOfTemplate: true, id: 'copy' }
  const blank = { ...author, templateId: null, trackRole: 'visual', id: 'blank', threads: { secret: 's' } }
  const architect = botModel.newBotFromTemplate(BOT_TEMPLATES.find(t => t.id === 'architect'), '2026-12-28', 'xi')
  const profiles = memberProfiles([copy, author, blank, architect])
  assert.deepEqual(profiles.map(p => p.id), ['member-copy', 'subtitle', 'member-blank', 'architect'])
  assert.equal(memberProfiles([copy])[0].id, 'member-copy')
  assert.equal(profiles[2].role, 'visual')
  assert.equal(profiles[2].model, 'a')
  assert.match(profiles[2].instruction, /短句优先/)
  assert.equal(profiles[3].name, '析木')
  assert.ok(!JSON.stringify(profiles).includes('secret'))
  assert.equal(tasks.projectTaskAbility(architect), null)
})

test('存在普通版本或单个项目工作流不代表已绑定，未配置的节点不显示头像', async () => {
  const { resolveProduction } = await server.ssrLoadModule('/src/features/workflow/model/production.ts')
  const { ProductionStrip } = await server.ssrLoadModule('/src/features/workflow/components/ProductionStrip.tsx')
  const workflow = { id: 'intro', name: '片头', projectId: project.id, path: 'prompt-first',
    nodes: [{ id: 'start', type: 'create', params: {} }, { id: 'check', type: 'review', params: {} }] }
  const props = { projectId: project.id, workflows: [workflow], tasks: [], version: 1, ledger: null, revision: 0 }
  assert.equal(resolveProduction([workflow], project.id), undefined)
  assert.equal(render(h(ProductionStrip, props)), '')
  const visible = { ...props, bindingId: workflow.id }
  assert.match(render(h(ProductionStrip, visible)), /项目制片线/)
  assert.doesNotMatch(render(h(ProductionStrip, visible)), /bt-member-face/)
  assert.match(render(h(ProductionStrip, { ...visible, tasks: [{ ...task, state: 'running',
    selection: { workflowId: workflow.id, nodeId: 'start' } }] })), /bt-member-face/)
  workflow.production = { stations: [], members: { start: { botId: 'subtitle', role: 'subtitle' } } }
  assert.match(render(h(ProductionStrip, visible)), /bt-member-face/)
})

test('服务端配方优先于旧缓存，首次迁移补全本机成员，离线改动只合并对应成员', async () => {
  const { readMembers, reconcileMembers } = await server.ssrLoadModule('/src/features/bots/services/memberProfiles.ts')
  const { BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts')
  const custom = botModel.newBotFromTemplate(null, task.updatedAt, 'c8887404-b70d-4374-8893-2edddc3d9cd4')
  const local = { ...bot, name: '本机旧字幕' }
  const recipe = { ...bot, name: '精简双语', engine: { harness: 'codex', model: 'studio' } }
  const catalog = { revision: 3, members: [
    { id: 'subtitle', role: 'subtitle', name: recipe.name, recipe },
    { id: 'script', role: 'script', name: '小羽' },
    { id: 'architect', role: 'architect', name: '析木' },
  ] }
  const migrated = readMembers(catalog, [local, custom], true)
  assert.equal(migrated.length, 4)
  assert.equal(migrated[0].name, recipe.name)
  assert.equal(migrated[0].engine.model, 'studio')
  assert.equal(migrated[2].templateId, 'architect')
  const read = readMembers(catalog, [local, custom], false)
  assert.equal(read.length, 3)
  assert.equal(read[1].instruction, BOT_TEMPLATES.find(t => t.id === 'script').instruction)
  const pending = reconcileMembers(catalog, [local, custom], false, { updated: ['member-' + custom.id], removed: [] })
  assert.equal(pending[0].name, recipe.name)
  assert.equal(pending.at(-1).id, custom.id)
  const restored = reconcileMembers(catalog, [local], false, { updated: ['subtitle'], removed: [] })
  assert.equal(restored[0].name, local.name)
  assert.equal(restored[1].templateId, 'script')
})

test('析境单列在架构成员，事实、建议和候选回执明确显示证据', async () => {
  const { BOT_TEMPLATES } = await server.ssrLoadModule('/src/features/bots/model/templates.ts')
  const { TaskReceipt } = await server.ssrLoadModule('/src/features/bots/components/TaskReceipt.tsx')
  const { memberProfiles } = await server.ssrLoadModule('/src/features/bots/services/memberProfiles.ts')
  const scout = botModel.newBotFromTemplate(BOT_TEMPLATES.find(t => t.id === 'environment'), task.updatedAt, 'local-env')
  assert.equal(tasks.trackRoleOf(scout), null)
  assert.equal(scout.outputMode, 'ask')
  assert.equal(memberProfiles([scout])[0].role, 'environment')
  const index = { ...task, botId: 'environment', capability: 'env.scout.v1', state: 'reviewed', authority: 'fact',
    upstreamInput: { requirement: '切换浅色', manifestPath: 'environment/ui/ENV_MANIFEST.md' },
    evidence: ['App.tsx#L8'], downstreamArtifacts: ['environment/ui/files/env-fact-index.json'] }
  assert.equal(tasks.projectTaskState(index).label, '已核验事实')
  assert.deepEqual(tasks.tasksByMember(project.id, [scout], [index]).get(scout.id), [index])
  assert.equal(tasks.canApplyTask(index), false)
  for (const authority of ['fact', 'advisory', 'candidate_patch']) {
    const html = render(h(TaskReceipt, { task: { ...index, authority } }))
    for (const expected of [authority, '切换浅色', 'App.tsx#L8', 'env-fact-index.json']) assert.ok(html.includes(expected))
  }
  const detail = render(h(ProjectTaskDetails, { bot: scout, projectName: project.name, task: { ...index, manual: false } }))
  assert.match(detail, /App.tsx#L8/)
  assert.equal(render(h(TaskReceipt, { task })), '')
})

const report = { ...task, botId: 'review', capability: 'render.repair.v1', taskId: 'review', state: 'reviewed',
  baseVersion: 3, afterHash: 'reviewed-draft', pins: [1, 2, 3].map(time =>
    ({ time, end: time + .5, kind: 'subtitle', track: time === 3 ? 'alt.srt' : 'main.srt' })) }
const loadHandoff = () => server.ssrLoadModule('/src/features/bots/model/reviewHandoff.ts')

test('审片转交只带有效的标记与审片后摘要，保留服务端整轨语义', async () => {
  const { subtitleOrder } = await loadHandoff()
  assert.deepEqual(subtitleOrder(report, 0), { botId: 'subtitle', selection:
    { reviewTaskId: 'review', pinIndex: 0, atSeconds: 1, sourceHash: 'reviewed-draft' } })
  for (const change of [{ advisory: true }, { state: 'running' }, { state: 'delivered' }, { capability: task.capability },
    { pins: [{ kind: 'audio', track: 'main.srt', time: 1 }] }, { pins: [{ kind: 'subtitle', track: '', time: 1 }] },
    { pins: [{ kind: 'subtitle', track: 'main.srt', time: NaN }] }, { baseVersion: undefined }]) {
    assert.equal(subtitleOrder({ ...report, ...change }, 0), undefined)
  }
  assert.equal(subtitleOrder(report, -1), undefined)
})

test('同一审片同一文件的标记共享候选，补充答案只跟原项目、会话和稿件', async () => {
  const { subtitleOrder, subtitleFollowup } = await loadHandoff()
  const first = { ...task, baseVersion: 3, state: 'awaiting_info', track: 'main.srt', sourceHash: report.afterHash,
    selection: subtitleOrder(report, 0).selection, choices: ['12', '16'] }
  const child = { ...first, state: 'delivered', previousTaskId: first.taskId, taskId: 'answer' }
  const other = { ...child, sessionId: 'other', taskId: 'other' }
  const legacy = { ...first, selection: { ...first.selection, sourceHash: undefined } }
  assert.equal(subtitleFollowup([legacy], report, 0), legacy)
  const { subtitleRequestKey } = await loadHandoff()
  assert.equal(subtitleRequestKey(report, 'main.srt'), 'subtitle-review-0')
  assert.equal(subtitleRequestKey(report, 'alt.srt'), 'subtitle-review-2')
  assert.notEqual(subtitleRequestKey(report, 'main.srt', { ...first, state: 'failed' }), subtitleRequestKey(report, 'main.srt'))
  assert.equal(subtitleFollowup([other, first], report, 1), first)
  assert.equal(subtitleFollowup([other, child, first], report, 1), child)
  assert.equal(subtitleFollowup([child, first], report, 2), undefined)
  for (const change of [{ projectId: 'another' }, { sourceHash: 'new' }, { baseVersion: 4 }, { track: 'alt.srt' },
    { selection: { ...first.selection, reviewTaskId: 'other' } }, { selection: { ...first.selection, pinIndex: 99 } }]) {
    assert.equal(subtitleFollowup([{ ...first, ...change }], report, 0), undefined)
  }
})

test('从标记委托仍受同一字幕文件所有连接的限制', async () => {
  const { subtitleRestriction, subtitleBindings } = await loadHandoff()
  const binding = { trackId: 'captions', mode: 'review', track: 'public/main.srt', botId: 'subtitle' }
  const roster = { members: [{ botId: 'subtitle', role: 'subtitle' }], bindings: [binding] }
  assert.deepEqual(subtitleBindings(roster, 'main.srt'), [binding])
  assert.match(subtitleRestriction(roster, 'main.srt', () => false), /已连接的轨道/)
  assert.equal(subtitleRestriction({ ...roster, bindings: [] }, 'main.srt', () => false), undefined)
  assert.equal(subtitleRestriction(roster, 'alt.srt', () => true), undefined)
  assert.match(subtitleRestriction(undefined, 'main.srt', () => false), /名册/)
  assert.match(subtitleRestriction(roster, 'main.srt', id => id === 'captions'), /锁定/)
  assert.match(subtitleRestriction({ ...roster, bindings: [binding, { ...binding, mode: 'advisory' }] }, 'main.srt', () => false), /仅允许建议/)
  assert.match(subtitleRestriction({ ...roster, bindings: [{ ...binding, botId: 'member-x' }] }, 'main.srt', () => false), /对应搭档/)
})

const loadPreview = () => server.ssrLoadModule('/src/features/workbench/model/reviewPreview.ts')

test('断行对照按两份文字的真实换行对齐，正文不一致或空行时保持原文', async () => {
  const { captionParts } = await loadPreview()
  assert.deepEqual(captionParts('清晨🌊\n潮水涌来', '清晨🌊潮水\n涌来'), [
    { text: '清晨🌊', before: true, after: false },
    { text: '潮水', before: false, after: true },
    { text: '涌来', before: false, after: false },
  ])
  assert.equal(captionParts('水面', '水岸'), undefined)
  assert.equal(captionParts('潮水\n\n涌来', '潮水涌来'), undefined)
})

test('播放头只跟随同文件且有实际样例的标记，离开区间不猜测', async () => {
  const { matchingSample } = await loadPreview()
  const samples = [{ time: 1 }, { time: 3 }]
  assert.equal(matchingSample(report.pins, samples, 'main.srt', 1.3), 0)
  for (const time of [0, 1.5, 2, 3]) assert.equal(matchingSample(report.pins, samples, 'main.srt', time), -1)
  assert.equal(matchingSample(report.pins, samples, 'alt.srt', 3), 1)
})

test('顶栏委托只投影到当前稿件的原轨道或原审片序号', async () => {
  const { previewTarget } = await loadPreview()
  const linked = { ...task, trackId: 'item0', baseVersion: 3 }
  assert.deepEqual(previewTarget(linked, task.sourceHash, 3), { trackId: 'item0' })
  assert.equal(previewTarget(linked, 'new', 3), undefined)
  assert.equal(previewTarget(linked, task.sourceHash, 4), undefined)
  assert.equal(previewTarget(linked), undefined)
  assert.deepEqual(previewTarget({ ...task, selection: { reviewTaskId: 'x', pinIndex: 0 } }, task.sourceHash, 3), { report: 'x', index: 0 })
})
