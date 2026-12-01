import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, directorHook, DirectorStepBar, DirectorStagePanel, MonitorVisual

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  directorHook = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useWorkbenchDirectorFlow.ts')
  ;({ DirectorStepBar } = await server.ssrLoadModule('/src/features/workbench/components/director/DirectorStepBar.tsx'))
  ;({ DirectorStagePanel } = await server.ssrLoadModule('/src/features/workbench/components/director/DirectorStagePanel.tsx'))
  ;({ MonitorVisual } = await server.ssrLoadModule('/src/features/workbench/components/stage/MonitorVisual.tsx'))
})

after(async () => { await server?.close() })

const step = (id, title, status, over = {}) => ({
  id, title, instruction: '说明', sourceRef: 'SKILL.md#L1', checkpoint: false, outputs: ['character-sheet.png'],
  status, requestId: null, artifacts: [], message: null, ...over,
})

test('activeDirectorStepId 按运行中 > 待拍板 > 待补充 > 待开始 选出焦点步骤', () => {
  const steps = [
    step('s1', '听歌定调', 'completed'),
    step('s2', '风格样图', 'awaiting_confirmation', { checkpoint: true }),
    step('s3', '角色设定', 'pending'),
  ]
  assert.equal(directorHook.activeDirectorStepId(steps), 's2')
  steps[2] = step('s3', '角色设定', 'running')
  assert.equal(directorHook.activeDirectorStepId(steps), 's3')
})

test('DirectorStepBar 在未绑定但命中多步候选技能时渲染开启入口', () => {
  const flow = {
    state: null,
    candidate: { skillId: 'pkg.music', skillName: 'music-mv', stepCount: 10, integrationRevision: 6, ready: true },
    candidateDismissed: false,
    dismissCandidate: () => {},
    activating: false,
    activate: async () => {},
  }
  const html = renderToStaticMarkup(createElement(DirectorStepBar, { flow, hasLiveOrFilm: false, onOpenWorkflowPage: () => {} }))
  assert.match(html, /music-mv/)
  assert.match(html, /开启分步审看/)
})

test('DirectorStepBar 与 DirectorStagePanel 在待拍板节点呈现审看大图与拍板按钮', () => {
  const steps = [
    step('s1', '听歌定调', 'completed'),
    step('s2', '角色设定', 'awaiting_confirmation', {
      checkpoint: true,
      artifacts: [
        { path: 'character-sheet.png', sha256: 'a1', sizeBytes: 120000 },
        { path: 'sketches/01.png', sha256: 'a2', sizeBytes: 98000 },
      ],
    }),
  ]
  const state = { projectId: 'p1', workflowId: 'wf1', skillId: 'pkg.music', integrationRevision: 6, revision: 2, activeRequestId: null, steps, canRender: false }
  const flow = {
    state, candidate: null, candidateDismissed: false, dismissCandidate: () => {}, loading: false, activating: false, busy: false, error: null, clearError: () => {},
    selectedStepId: 's2', selectedStep: steps[1], selectedIndex: 1, selectStep: () => {},
    stageMode: 'director', setStageMode: () => {}, activate: async () => {}, runStep: async () => true, confirmStep: async () => true, skipStep: async () => true, cancelRunning: async () => {}, refresh: async () => {},
  }
  const barHtml = renderToStaticMarkup(createElement(DirectorStepBar, { flow, hasLiveOrFilm: true, onOpenWorkflowPage: () => {} }))
  assert.match(barHtml, /待你拍板/)
  assert.match(barHtml, /步骤审看/)
  assert.match(barHtml, /实时画面/)

  const stageHtml = renderToStaticMarkup(createElement(DirectorStagePanel, {
    projectId: 'p1', flow, onOpenLive: () => {}, onExportMp4: () => {}, renderBusy: false,
  }))
  assert.match(stageHtml, /character-sheet\.png/)
  assert.match(stageHtml, /满意，进入下一步/)
  assert.match(stageHtml, /不满意，提意见重做/)
  assert.match(stageHtml, /wb-director-strip/)
})

test('Live-First：尚无成片 MP4（viewedPreview=null）但实时预览就绪时，MonitorVisual 直接挂载 LiveStage', () => {
  const live = {
    active: true, status: 'ready', url: 'http://127.0.0.1:4179/', message: '',
    meta: { width: 1920, height: 1080, fps: 30, durationInFrames: 300 },
    frame: 0, fps: 30, time: 0, duration: 10, playing: false, reloading: false,
    buildError: null, runtimeError: null, missing: null, selection: null, edits: 0,
    commit: { pending: false, error: null }, bindFrame: () => {}, undo: () => {},
  }
  const tree = MonitorVisual({
    inspector: { handlers: {} }, live, liveStage: 'live',
    stage: { visuals: [], hasRun: false, requestOnly: false, lastRunStatus: 'none' },
    review: { brief: { original: '' }, corrections: [] }, usedResources: [],
    backendCapability: { status: 'supported' }, viewedPreview: null,
    askAiLive: async () => true, workbenchBusy: false, submitProjectRender: async () => {},
  })
  const html = renderToStaticMarkup(tree)
  assert.match(html, /fw-stage-live/)
  assert.match(html, /工程实时预览/)
  assert.doesNotMatch(html, /等待第一份画面/)
})
