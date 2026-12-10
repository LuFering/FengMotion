import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, directorHook, directorDispatch, DirectorStepBar, DirectorStagePanel, MonitorVisual

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  directorHook = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useWorkbenchDirectorFlow.ts')
  directorDispatch = await server.ssrLoadModule('/src/features/workbench/services/directorWorkflowDispatch.ts')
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

test('DirectorStepBar 与 DirectorStagePanel 在待拍板节点呈现审看大图、仅展示可视缩略图并合并为极简单行拍板栏', () => {
  const steps = [
    step('s1', '听歌定调', 'completed'),
    step('s2', '角色设定', 'awaiting_confirmation', {
      checkpoint: true,
      artifacts: [
        { path: 'character-sheet.png', sha256: 'a1', sizeBytes: 120000 },
        { path: 'sketches/01.png', sha256: 'a2', sizeBytes: 98000 },
        { path: 'mv/kit.js', sha256: 'a3', sizeBytes: 4200 },
        { path: 'styles/diorama.html', sha256: 'a4', sizeBytes: 3100 },
        { path: 'song-analysis.json', sha256: 'a5', sizeBytes: 8600 },
        { path: 'decisions.md', sha256: 'a6', sizeBytes: 1400 },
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
  assert.match(stageHtml, /sketches\/01\.png/)
  assert.match(stageHtml, /满意，进入下一步/)
  assert.match(stageHtml, /提意见重做/)
  assert.match(stageHtml, /wb-director-strip/)
  // 有可视样图时绝不再把内部 js/html/json/md 渲染成「文档」灰框或多余说明文案
  assert.doesNotMatch(stageHtml, /wb-director-thumb-file">文档/)
  assert.doesNotMatch(stageHtml, /kit\.js|diorama\.html|song-analysis\.json|decisions\.md/)
  assert.doesNotMatch(stageHtml, /请审看上方成果/)
})

test('DirectorStagePanel 在无可视样图的文稿步骤只用紧凑标签展示可读文档，过滤内部 json/js', () => {
  const steps = [
    step('s1', '听歌定调', 'awaiting_confirmation', {
      artifacts: [
        { path: 'song.md', sha256: 'd1', sizeBytes: 1200 },
        { path: 'decisions.md', sha256: 'd2', sizeBytes: 900 },
        { path: 'song-analysis.json', sha256: 'd3', sizeBytes: 8600 },
        { path: 'mv/kit.js', sha256: 'd4', sizeBytes: 4200 },
      ],
    }),
  ]
  const state = { projectId: 'p1', workflowId: 'wf1', skillId: 'pkg.music', integrationRevision: 6, revision: 1, activeRequestId: null, steps, canRender: false }
  const flow = {
    state, candidate: null, candidateDismissed: false, dismissCandidate: () => {}, loading: false, activating: false, busy: false, error: null, clearError: () => {},
    selectedStepId: 's1', selectedStep: steps[0], selectedIndex: 0, selectStep: () => {},
    stageMode: 'director', setStageMode: () => {}, activate: async () => {}, runStep: async () => true, confirmStep: async () => true, skipStep: async () => true, cancelRunning: async () => {}, refresh: async () => {},
  }
  const html = renderToStaticMarkup(createElement(DirectorStagePanel, {
    projectId: 'p1', flow, onOpenLive: () => {}, onExportMp4: () => {}, renderBusy: false,
  }))
  assert.match(html, /wb-director-doc-tabs/)
  assert.match(html, /song\.md/)
  assert.match(html, /decisions\.md/)
  assert.doesNotMatch(html, /song-analysis\.json|kit\.js|wb-director-strip/)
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

test('Live-First 制作中产出新过程图时：默认自动切到过程画廊，点切回实时预览后降为右下角浮窗', () => {
  const live = {
    active: true, status: 'ready', url: 'http://127.0.0.1:4179/', message: '',
    meta: { width: 1920, height: 1080, fps: 30, durationInFrames: 300 },
    frame: 0, fps: 30, time: 0, duration: 10, playing: false, reloading: false,
    buildError: null, runtimeError: null, missing: null, selection: null, edits: 0,
    commit: { pending: false, error: null }, bindFrame: () => {}, undo: () => {},
  }
  const baseProps = {
    inspector: { handlers: {} }, live, liveStage: 'live',
    creationRunning: true,
    progressFrame: { url: '/api/projects/p1/creation-turns/req1/progress-frame?v=1', caption: '刚刚 · styles/paper-cut.png' },
    progressFrames: [{ key: 'k1', url: '/api/projects/p1/creation-turns/req1/progress-frame?v=1', caption: '刚刚 · styles/paper-cut.png', shortLabel: 'styles/paper-cut.png' }],
    stage: { visuals: [], hasRun: false, requestOnly: false, lastRunStatus: 'none' },
    review: { brief: { original: '' }, corrections: [] }, usedResources: [],
    backendCapability: { status: 'supported' }, viewedPreview: null,
    askAiLive: async () => true, workbenchBusy: false, submitProjectRender: async () => {},
    onPreferLiveWhileMaking: () => {},
  }

  const galleryHtml = renderToStaticMarkup(MonitorVisual({ ...baseProps, preferLiveWhileMaking: false }))
  assert.match(galleryHtml, /data-live-standby="true"/)
  assert.match(galleryHtml, /wb-making-stage-wrap/)
  assert.match(galleryHtml, /切回实时预览/)

  const backToLiveHtml = renderToStaticMarkup(MonitorVisual({ ...baseProps, preferLiveWhileMaking: true }))
  assert.doesNotMatch(backToLiveHtml, /data-live-standby="true"/)
  assert.match(backToLiveHtml, /wb-making-preview/)
  assert.match(backToLiveHtml, /全屏查看/)
})

test('dispatchToMultiStepWorkflow 选中外部多步技能时只同步绑定工作流，交由自然持久会话执行而不劫持进硬步骤', async () => {
  const calls = []
  const result = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p1',
    text: '用这首歌做深夜都市爱情 MV',
    skillChoice: 'pkg.music',
    sessionId: 'sess-1',
    userMessageId: 'msg-1',
    deps: {
      getBinding: async () => null,
      syncBySkill: async (_pid, sid) => {
        calls.push(['syncBySkill', sid])
        return { workflowId: 'wf-1', workflowName: 'music-mv工作流', skillId: sid, name: 'music-mv', source: 'x', commitSha: 'a', skillPath: 'SKILL.md', packageId: 'pkg', boundAt: '', integrationRevision: 6 }
      },
      getCandidate: async () => null,
    },
  })
  assert.equal(result.routed, false)
  assert.equal(result.workflow?.id, 'wf-1')
  assert.equal(result.workflow?.revision, 6)
  assert.deepEqual(calls, [['syncBySkill', 'pkg.music']])
})

test('dispatchToMultiStepWorkflow 未选技能或切回自动/不用技能时只解绑且不伪造通用工作流；内置技能绑定自身工作流；不劫持局部框选', async () => {
  // 1. 此前绑过技能、现切回 auto → 仅解绑旧技能，不再造假通用工作流文档
  const autoCalls = []
  const autoRes = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p1',
    text: '随便做一条宣传片',
    skillChoice: 'auto',
    deps: {
      getBinding: async () => ({ workflowId: 'wf-old', workflowName: '旧工作流', skillId: 'pkg.music', name: 'music-mv', source: 'x', commitSha: 'a', skillPath: 'SKILL.md', packageId: 'pkg', boundAt: '', integrationRevision: 6 }),
      syncBySkill: async (_pid, sid) => { autoCalls.push(['syncBySkill', sid]); return null },
      getCandidate: async () => null,
    },
  })
  assert.equal(autoRes.routed, false)
  assert.equal(autoRes.workflow, undefined)
  assert.deepEqual(autoCalls, [['syncBySkill', null]])

  // 2. inherit 且项目未绑定任何技能 → 直接返回 { routed: false }，绝不把 "inherit" 当技能 ID，也不造假通用工作流
  const inheritCalls = []
  const inheritRes = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p2',
    text: '做个开场片头',
    skillChoice: 'inherit',
    deps: {
      getBinding: async () => null,
      syncBySkill: async (_pid, sid) => { inheritCalls.push(['syncBySkill', sid]); return null },
      getCandidate: async (_pid, sid) => { inheritCalls.push(['candidate', sid]); return null },
    },
  })
  assert.equal(inheritRes.routed, false)
  assert.equal(inheritRes.workflow, undefined)
  assert.deepEqual(inheritCalls, [['candidate', null]])

  // 3. 选中内置技能（integrationRevision 为 null）→ 绑定内置技能工作流并交由 AI 执行
  const builtinRes = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p3',
    text: '做一首卡点短片',
    skillChoice: 'builtin.fm-music-video',
    deps: {
      getBinding: async () => null,
      syncBySkill: async (_pid, sid) => ({ workflowId: 'wf-builtin', workflowName: '音乐短片工作流', skillId: sid, name: '音乐短片', source: 'builtin', commitSha: 'b', skillPath: 'SKILL.md', packageId: 'builtin', boundAt: '', integrationRevision: null }),
      getCandidate: async () => null,
    },
  })
  assert.equal(builtinRes.routed, false)
  assert.equal(builtinRes.workflow?.id, 'wf-builtin')

  // 4. 局部框选直接放行
  const local = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p1',
    text: '把这里改亮',
    hasLocalTarget: true,
    deps: {
      getBinding: async () => { throw new Error('should skip') },
      syncBySkill: async () => { throw new Error('should skip') },
      getCandidate: async () => { throw new Error('should skip') },
    },
  })
  assert.equal(local.routed, false)
  assert.equal(local.workflow, undefined)
})

test('DirectorStagePanel 在分幕中间态（needs_input）有实时工程时展示「看实时画面」与「继续第 N 步」', () => {
  const steps = [
    step('s6-full-film', '做整片', 'needs_input', {
      message: '第一幕已完成并桥接实时预览，满意后可继续第二幕。',
      artifacts: [{ path: 'review/try.mp4', sha256: 'v1', sizeBytes: 240000 }],
    }),
  ]
  const state = { projectId: 'p1', workflowId: 'wf1', skillId: 'pkg.music', integrationRevision: 6, revision: 5, activeRequestId: null, steps, canRender: false }
  const flow = {
    state, candidate: null, candidateDismissed: false, dismissCandidate: () => {}, loading: false, activating: false, busy: false, error: null, clearError: () => {},
    selectedStepId: 's6-full-film', selectedStep: steps[0], selectedIndex: 0, selectStep: () => {},
    stageMode: 'director', setStageMode: () => {}, activate: async () => {}, runStep: async () => true, confirmStep: async () => true, skipStep: async () => true, cancelRunning: async () => {}, refresh: async () => {},
  }
  const html = renderToStaticMarkup(createElement(DirectorStagePanel, {
    projectId: 'p1', flow, hasLiveOrFilm: true, onOpenLive: () => {}, onExportMp4: () => {}, renderBusy: false,
  }))
  assert.match(html, /看实时画面/)
  assert.match(html, /继续第 1 步/)
})

test('实时草稿模式（尚无成片 viewedPreview=null）：LiveStage 提供可点击播放键与进度滑块，WorkbenchMonitor 直接挂载时间线', async () => {
  const { readFileSync } = await import('node:fs')
  const liveStageMod = await server.ssrLoadModule('/src/features/workbench/components/stage/LiveStage.tsx')
  const html = renderToStaticMarkup(createElement(liveStageMod.LiveStage, {
    live: {
      url: 'http://127.0.0.1:37073/',
      bindFrame: () => {},
      meta: { id: 'NightPaper', width: 1920, height: 1080, fps: 30, durationInFrames: 7502 },
      frame: 0,
      fps: 30,
      playing: false,
      reloading: false,
      missing: null,
      edits: 0,
      selection: null,
      commit: { pending: false, error: null },
      toggle: () => {},
      play: () => {},
      pause: () => {},
      seekFrame: () => {},
      undo: () => {},
    },
    onAskAi: async () => false,
    busy: false,
    renderBusy: false,
  }))
  assert.match(html, /aria-label="播放"/)
  assert.match(html, /role="slider"/)
  assert.match(html, /aria-label="播放进度"/)
  const monitorSrc = readFileSync(new URL('../src/features/workbench/components/stage/WorkbenchMonitor.tsx', import.meta.url), 'utf8')
  assert.match(monitorSrc, /viewedPreview\?\.media === 'video' \|\| Boolean\(tl\?\.meta\)/)
})
