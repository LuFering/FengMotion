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
