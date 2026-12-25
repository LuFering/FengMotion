import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())

const { buildRecords } = await server.ssrLoadModule('/src/features/workbench/components/console/consoleRecords.ts')
const { WorkbenchTopBar } = await server.ssrLoadModule('/src/features/workbench/components/WorkbenchTopBar.tsx')
const { TooltipProvider } = await server.ssrLoadModule('/src/shared/ui/tooltip.tsx')
test('consoleRecords.buildRecords：透传创作任务的 userMessageId 以便失败/修改记录回原对话', () => {
  const items = buildRecords(
    [
      { requestId: 'req-fail', userMessageId: 'msg-u-2', state: 'failed', error: '模型限流', result: null, createdAt: '2026-12-24T10:15:00Z' },
      { requestId: 'req-ok', userMessageId: 'msg-u-1', state: 'rendered', result: { version: 1, reply: '完成' }, createdAt: '2026-12-24T10:00:00Z' },
    ],
    [
      { requestId: 'render-1', state: 'rendered', result: { version: 2 }, createdAt: '2026-12-24T10:20:00Z' },
    ],
    [],
    [],
  )
  assert.equal(items[0].kind, 'render')
  assert.equal(items[0].userMessageId, null)
  assert.equal(items[1].id, 'creation:req-fail')
  assert.equal(items[1].userMessageId, 'msg-u-2')
  assert.equal(items[1].detail, '模型限流')
  assert.equal(items[2].id, 'creation:req-ok')
  assert.equal(items[2].userMessageId, 'msg-u-1')
  assert.equal(items[2].version, 1)
})

test('WorkbenchTopBar：默认源码工程（sceneEdit.allowed=false）不在顶栏露出不可执行的旧场景编辑器入口', () => {
  const visual = {
    id: 'scene:1', name: '第一版', tierLabel: '版本 v1', tier: 'final', media: 'video',
    file: '/renders/v1.mp4', runId: '', artifactId: 'renders/v1.mp4', workflowId: '',
    createdAt: '', artifactKind: 'render', stale: false, revision: 1, origin: 'scene',
  }
  const baseProps = {
    viewedPreview: visual,
    deliverableLead: visual,
    availableVisuals: [visual],
    comparison: null,
    comparablePair: null,
    live: { on: false, available: false, status: 'off', message: '', onChange() {} },
    onStartCompare() {},
    onCloseCompare() {},
    onSelectVisual() {},
    onOpenVersionHistory() {},
    canExport: true,
    onExport() {},
    timelineFps: 30,
    mediaElement: null,
    onResetLayout() {},
    sceneEdit: { allowed: false, reason: '源码工程不支持旧场景编辑器', onOpen() {} },
  }
  const html = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(WorkbenchTopBar, baseProps)))
  assert.doesNotMatch(html, /在场景编辑器中编辑/)
  assert.match(html, /wb-topbar-dl/)
  assert.match(html, /下载 v1/)
  assert.doesNotMatch(html, /wb-topbar-primary-btn/)

  const dirtyHtml = renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(WorkbenchTopBar, {
    ...baseProps,
    draft: { dirty: true, busy: false, onRender() {} },
  })))
  assert.match(dirtyHtml, /wb-topbar-primary-btn/)
  assert.match(dirtyHtml, />生成新版</)
  assert.doesNotMatch(html, /对比版本|画面来源/)
  const renderDraft = (draft) => renderToStaticMarkup(React.createElement(TooltipProvider, null, React.createElement(WorkbenchTopBar, {
    ...baseProps, projectVersionNumber: 1, projectVersionAuthoritative: true,
    draft: { dirty: null, busy: false, onRender() {}, onRefresh() {}, ...draft },
  })))
  assert.match(renderDraft({ version: 1, dirty: false }), /工作稿与 v1 一致/)
  assert.doesNotMatch(renderDraft({ version: 2, dirty: false }), /工作稿与 v1 一致/)
  assert.doesNotMatch(renderDraft({ version: 1 }), /工作稿与 v1 一致|生成新版/)
  assert.match(renderDraft({ readFailed: true }), /重新读取工作稿/)
  assert.match(renderDraft({ reconnect: true }), /接回出片任务/)
  assert.doesNotMatch(dirtyHtml, /wb-topbar-dl/)
})

test('记录只在匹配当前会话后采用用户原话，区分已答复、提问卡、工具提问和样图', () => {
  const job = { requestId: 'r', sessionId: 's', userMessageId: 'u', state: 'awaiting_info', createdAt: '2026-12-24T10:15:00Z' }
  const user = { role: 'user', mode: 'ask', sessionId: 's', id: 'u', text: '如何调整片尾？' }
  const item = (messages, result = { reply: '可以在最后两秒淡出。' }) =>
    buildRecords([{ ...job, result }], [], [], messages)[0]
  assert.equal(item([user]).title, user.text)
  assert.equal(item([user]).status.label, '已答复')
  assert.equal(item([{ ...user, mode: undefined }]).status.label, '等待补充')
  assert.equal(item([user], { reply: '<question-form>选一个方向</question-form>' }).status.label, '等待补充')
  assert.equal(item([user, { id: 'a', role: 'ai', taskId: 'u', text: '请选择', executedTools: [{ name: 'ask_user_question' }] }]).status.label, '等待补充')
  assert.equal(item([user], { sketches: [{}] }).status.label, '待选样图')
  const other = item([{ ...user, sessionId: 'other' }])
  assert.equal(other.userMessageId, job.userMessageId)
  assert.equal(other.sessionId, job.sessionId)
  assert.notEqual(other.title, user.text)
  assert.equal(other.status.label, '等待补充')
})
