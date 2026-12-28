import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())

const recovery = await server.ssrLoadModule('/src/features/workbench/model/stageRecovery.ts')
const { MonitorStageEmpty } = await server.ssrLoadModule('/src/features/workbench/components/MonitorStageEmpty.tsx')

const emptyStage = { visuals: [], hasRun: false, lastRunStatus: 'none', requestOnly: false }

test('stageAvailabilityOf：服务断开、版本或消息读取失败均显式报错，不伪装成空项目', () => {
  const offline = recovery.stageAvailabilityOf({
    backendStatus: 'connection_error',
    backendError: '无法连接 127.0.0.1:8080',
    versionsLoadError: 'failed',
  })
  assert.equal(offline.kind, 'offline')
  assert.equal(offline.title, '连不上本地服务')
  assert.equal(offline.actionLabel, '重新连接')

  const versionErr = recovery.stageAvailabilityOf({
    backendStatus: 'ready',
    versionsLoadError: '版本历史接口 500',
  })
  assert.equal(versionErr.kind, 'load_error')
  assert.equal(versionErr.title, '项目数据读取失败')
  assert.match(versionErr.detail, /500/)

  const msgErr = recovery.stageAvailabilityOf({
    backendStatus: 'ready',
    messagesError: '会话读取超时',
  })
  assert.equal(msgErr.kind, 'load_error')
  assert.match(msgErr.detail, /超时/)

  assert.equal(recovery.stageAvailabilityOf({ backendStatus: 'ready' }), null)
})

test('livePreviewFailureOf：区分无成片启动失败与有成片回看（并标明未包含最新改动）', () => {
  const noFilm = recovery.livePreviewFailureOf({
    enabled: true, status: 'unavailable', message: '端口启动超时', hasFilm: false, dirty: true,
  })
  assert.equal(noFilm.hasFilm, false)
  assert.equal(noFilm.title, '实时预览启动失败')
  assert.match(noFilm.note, /重启预览或直接生成成片/)

  const unknown = recovery.livePreviewFailureOf({
    enabled: true, status: 'unavailable', hasFilm: false, dirty: null,
  })
  assert.equal(unknown.dirty, null)
  assert.doesNotMatch(unknown.note, /直接生成成片/)
  const dirtyFallback = recovery.livePreviewFailureOf({
    enabled: true, status: 'unavailable', message: 'Remotion 进程退出', hasFilm: true, filmLabel: '成片 v2', dirty: true,
  })
  assert.equal(dirtyFallback.hasFilm, true)
  assert.equal(dirtyFallback.note, '当前回看 成片 v2（未包含最新工作稿改动）')

  const cleanFallback = recovery.livePreviewFailureOf({
    enabled: true, status: 'unavailable', message: '预览不可用', hasFilm: true, filmLabel: '成片 v2', dirty: false,
  })
  assert.equal(cleanFallback.note, '当前回看 成片 v2')

  assert.equal(recovery.livePreviewFailureOf({ enabled: true, status: 'ready', hasFilm: false, dirty: true }), null)
  assert.equal(recovery.livePreviewFailureOf({ enabled: false, status: 'unavailable', hasFilm: false, dirty: true }), null)
})

test('pendingQuestionOf 与 isPlainAskTurn：区分未作答提问卡与普通只读讨论', () => {
  const withForm = [
    { id: 'u1', role: 'user', text: '做一支产品片' },
    { id: 'a1', role: 'ai', text: '开始前确认下风格：\n<question-form id="q1" title="确认视觉风格">{"questions":[]}</question-form>' },
  ]
  assert.deepEqual(recovery.pendingQuestionOf(withForm), { messageId: 'a1', title: '确认视觉风格' })
  assert.equal(recovery.isPlainAskTurn(withForm, true, false), false)

  const answered = [...withForm, { id: 'u2', role: 'user', text: '[form answers] 极简白底' }]
  assert.equal(recovery.pendingQuestionOf(answered), null)

  const askOnly = [
    { id: 'u1', role: 'user', mode: 'ask', text: '这个开场节奏怎么安排好？' },
    { id: 'a1', role: 'ai', text: '可以先用 3 秒空镜建立氛围，再进主标题。' },
  ]
  assert.equal(recovery.pendingQuestionOf(askOnly), null)
  assert.equal(recovery.isPlainAskTurn(askOnly, false, false), true)
})

test('MonitorStageEmpty：断连、实时预览失败、预览启动中与待确认问题分别呈现专属恢复界面', () => {
  const offlineHtml = renderToStaticMarkup(React.createElement(MonitorStageEmpty, {
    projectName: '测试项目',
    stage: emptyStage,
    availability: { kind: 'offline', title: '连不上本地服务', detail: '服务已停止', actionLabel: '重新连接' },
    onRetryAvailability() {},
  }))
  assert.match(offlineHtml, /连不上本地服务/)
  assert.match(offlineHtml, /重新连接/)
  assert.doesNotMatch(offlineHtml, /等待首版画面|画面预览/)

  const previewFailHtml = renderToStaticMarkup(React.createElement(MonitorStageEmpty, {
    projectName: '测试项目',
    stage: emptyStage,
    livePreviewFailure: { title: '实时预览启动失败', detail: '端口占用', note: '工作稿已保留', hasFilm: false, dirty: true },
    onReconnectLive() {},
    onRealRender() {},
  }))
  assert.match(previewFailHtml, /实时预览启动失败/)
  assert.match(previewFailHtml, /重启预览/)
  assert.match(previewFailHtml, /直接生成成片/)
  assert.doesNotMatch(previewFailHtml, /等待首版画面/)

  const previewStartingHtml = renderToStaticMarkup(React.createElement(MonitorStageEmpty, {
    projectName: '测试项目',
    stage: emptyStage,
    liveStarting: true,
  }))
  assert.match(previewStartingHtml, /正在准备实时画面/)
  assert.doesNotMatch(previewStartingHtml, /等待首版画面/)

  const questionHtml = renderToStaticMarkup(React.createElement(MonitorStageEmpty, {
    projectName: '测试项目',
    stage: { ...emptyStage, lastRunStatus: 'awaiting_info' },
    pendingQuestion: { messageId: 'a1', title: '确认视觉方向' },
    onAnswerQuestion() {},
  }))
  assert.match(questionHtml, /确认视觉方向/)
  assert.match(questionHtml, /去回答/)
  assert.doesNotMatch(questionHtml, /等待首版画面/)
})


test('异步选择题只在等待补充时恢复，已回答和普通建议保持原样', async () => {
  const { recommendedQuestions, extractStructuredToolForms } = await server.ssrLoadModule('/src/features/chat/model/questionForm.ts')
  const { jobToTurn } = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
  const text = '画幅\n- 横屏（推荐）\n- 竖屏 9:16\n\n时长\n- 15 秒（推荐）\n- 30 秒\n\n选完就开始。'
  const msg = { id: 'answer', role: 'ai', text }
  assert.equal(recovery.pendingQuestionOf([msg]), null)
  assert.equal(recovery.pendingQuestionOf([msg], true).title, '确认制作方向')
  assert.equal(recovery.pendingQuestionOf([msg, { role: 'user', id: 'u' }], true), null)
  assert.equal(recovery.pendingQuestionOf([{ ...msg, failed: true }], true), null)
  const { form, rest } = recommendedQuestions(text)
  assert.equal(form.questions.length, 2)
  assert.deepEqual(form.questions[0].options, ['横屏（推荐）', '竖屏 9:16'])
  assert.equal(rest, '选完就开始。')
  assert.equal(recommendedQuestions('计划\n- 一（推荐）\n- 二'), null)
  assert.equal(recommendedQuestions(text.replaceAll('（推荐）', '')), null)
  const tool = { name: 'request_user_input_async', arguments: JSON.stringify({ questions: [{ title: '时长', options: ['短', '长'] }] }) }
  assert.equal(extractStructuredToolForms([tool])[0].questions[0].label, '时长')
  assert.ok(recovery.pendingQuestionOf([{ ...msg, text: '', executedTools: [tool] }]))
  assert.equal(jobToTurn({ state: 'awaiting_info', userMessageId: 'user', result: { reply: text } }).awaitingInfo, true)
  assert.equal(jobToTurn({ state: 'edited', userMessageId: 'user', result: {} }).awaitingInfo, undefined)
})

test('同一段对话中用户接着说话后，提问在历史记录中不再等待补充', async () => {
  const { buildRecords } = await server.ssrLoadModule('/src/features/workbench/components/console/consoleRecords.ts')
  const text = '画幅\n- 横屏（推荐）\n- 竖屏 9:16\n\n时长\n- 15 秒（推荐）\n- 30 秒'
  const job = { requestId: 'j', sessionId: 'a', userMessageId: 'u1', state: 'awaiting_info', result: { reply: text } }
  const prompt = { id: 'u1', role: 'user', sessionId: 'a', text: '做个短片' }
  const question = { id: 'r1', role: 'ai', sessionId: 'a', taskId: 'u1', text }
  const follow = { id: 'u2', role: 'user', sessionId: 'a', text: '按推荐做' }
  const record = (messages) => buildRecords([job], [], [], messages, 'a')[0]
  assert.equal(record([prompt, question]).status.label, '等待补充')
  assert.equal(record([prompt, question, { ...follow, sessionId: 'b' }]).status.label, '等待补充')
  assert.equal(record([prompt, follow]).status.label, '等待补充')
  assert.equal(record([prompt, question, follow]).status.label, '已提问')
  assert.equal(record([prompt, question, follow]).rawState, 'awaiting_info')
})

test('工作台末条推荐问题渲染可操作卡片且不会重复出现普通列表和未改动说明', async () => {
  const { AiMessageBlock } = await server.ssrLoadModule('/src/features/chat/components/conversation/AiMessageBlock.tsx')
  const text = '先定方向\n- 自动（推荐）\n- 指定细节\n\n画幅\n- 横屏（推荐）\n- 竖屏 9:16\n\n请确认方向。'
  const common = {
    m: { id: 'a', text, role: 'ai' }, projectId: 'p', pending: false, send() {},
    turn: { userMessageId: 'u', running: false, awaitingInfo: true },
    noChange: { onDismiss() {} }, runVariant: 'compact',
  }
  const render = (isLast) => renderToStaticMarkup(React.createElement(AiMessageBlock, { ...common, isLast }))
  const html = render(true)
  assert.match(html, /data-question-form-interactive="true"/)
  assert.equal((html.match(/role="radio"/g) || []).length, 4)
  assert.equal((html.match(/竖屏 9:16/g) || []).length, 1)
  assert.match(html, /跳过并按推荐继续/)
  assert.match(html, /请确认方向/)
  assert.doesNotMatch(html, /本轮没有改动工程|跳转到时间点 9:16/)
  assert.doesNotMatch(render(false), /data-question-form-interactive="true"|本轮没有改动工程/)
})
