import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, directorDispatch, MonitorVisual

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  directorDispatch = await server.ssrLoadModule('/src/features/workbench/services/directorWorkflowDispatch.ts')
  ;({ MonitorVisual } = await server.ssrLoadModule('/src/features/workbench/components/stage/MonitorVisual.tsx'))
})

after(async () => { await server?.close() })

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
    },
  })
  assert.equal(inheritRes.routed, false)
  assert.equal(inheritRes.workflow, undefined)
  assert.deepEqual(inheritCalls, [])

  // 3. 选中内置技能（integrationRevision 为 null）→ 绑定内置技能工作流并交由 AI 执行
  const builtinRes = await directorDispatch.dispatchToMultiStepWorkflow({
    projectId: 'p3',
    text: '做一首卡点短片',
    skillChoice: 'builtin.fm-music-video',
    deps: {
      getBinding: async () => null,
      syncBySkill: async (_pid, sid) => ({ workflowId: 'wf-builtin', workflowName: '音乐短片工作流', skillId: sid, name: '音乐短片', source: 'builtin', commitSha: 'b', skillPath: 'SKILL.md', packageId: 'builtin', boundAt: '', integrationRevision: null }),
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
    },
  })
  assert.equal(local.routed, false)
  assert.equal(local.workflow, undefined)
})

test('实时草稿模式（尚无成片 viewedPreview=null）：LiveStage 不再重复播放条，WorkbenchMonitor 直接挂载时间线', async () => {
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
  }))
  assert.match(html, /工程实时预览/)
  assert.doesNotMatch(html, /fw-live-footer/, '播放控制统一由时间线提供，画面上不再重复第二套播放条')
  assert.doesNotMatch(html, /fw-live-undo/, '撤销统一由 LiveEditBar 提供')
  const monitorSrc = readFileSync(new URL('../src/features/workbench/components/stage/WorkbenchMonitor.tsx', import.meta.url), 'utf8')
  assert.match(monitorSrc, /viewedPreview\?\.media === 'video' \|\| Boolean\(tl\?\.meta\)/)
})
