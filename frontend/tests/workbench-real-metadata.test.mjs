import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
test.after(() => server.close())

const session = await server.ssrLoadModule('/src/features/workbench/model/workbenchSession.ts')
const visualSelection = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useVisualSelection.ts')
const sceneEditEntry = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useSceneEditEntry.ts')
const targetReferences = await server.ssrLoadModule('/src/features/workbench/hooks/modify-target/useTargetReferences.ts')

function captureHook(hook, args) {
  let result
  function Probe() {
    result = hook(args)
    return null
  }
  renderToStaticMarkup(React.createElement(Probe))
  return result
}

const noop = () => {}
const outline = {
  source: 'scene-spec',
  rows: [
    {
      id: 'scenes:s01', depth: 1, index: '01', name: '开场', status: '已确认',
      span: { from: 2, duration: 4 },
      ref: { id: 'scene:scenes:s01', role: 'target', kind: 'scene', sceneId: 'scenes:s01', label: '01 开场' },
    },
    {
      id: 'scenes:s02', depth: 1, index: '02', name: '只有名字', status: '草稿',
      ref: { id: 'scene:scenes:s02', role: 'target', kind: 'scene', sceneId: 'scenes:s02', label: '02 只有名字' },
    },
  ],
}

test('workbenchSession：总帧数与偏移只取真实项目/场景元数据，缺失明确不可用', () => {
  assert.equal(session.INITIAL_FRAME, 0, '没有真实初始定位帧时不应借用演示帧率')
  assert.equal(session.projectTotalFrames(null), 0)
  assert.equal(session.projectTotalFrames({ duration: 0, settings: { fps: 30 } }), 0)
  assert.equal(session.projectTotalFrames({ duration: 12, targetDuration: 99, settings: {} }), 0)
  assert.equal(session.projectTotalFrames({ duration: 12, settings: { fps: 24 } }), 288)

  assert.equal(session.filmTotalFrames({ kind: 'project-render', output: { durationInFrames: 180, fps: 30 } }), 180)
  assert.equal(session.filmTotalFrames({
    width: 1920, height: 1080, fps: 25,
    scenes: [{ durationSeconds: 2 }, { durationSeconds: 3 }],
  }), 125)
  assert.equal(session.filmTotalFrames({ scenes: [{ durationSeconds: 2 }] }), null, '缺帧率时不猜总帧数')

  assert.equal(session.scenePreviewOffset(600, 30), 30)
  assert.equal(session.scenePreviewOffset(60, 30), 27)
  assert.equal(session.scenePreviewOffset(600, undefined), 270, '缺真实帧率时不套用 30fps 的一秒上限')
})

test('useVisualSelection：totalFrames 取项目真实时长×帧率或场景 film 元数据，无数据为 0', () => {
  const project = { id: 'p1', name: '真实项目', duration: 16, settings: { fps: 25, width: 1280, height: 720, targetDurationMs: 0 } }
  const visual = {
    id: 'scene:1', origin: 'scene', tier: 'final', tierLabel: '场景版本 v1', name: 'v1.mp4', media: 'video',
    file: '/renders/v1.mp4', runId: 'scene-1', artifactId: 'scene-1', workflowId: '',
    revision: 1, createdAt: '2026-12-24T10:00:00Z', artifactKind: 'scene-version', stale: false,
  }
  const base = {
    capturedPreview: { current: null },
    catalog: [project],
    outline: { rows: [], source: null },
    projectId: 'p1',
    projectVersion: { version: null, source: 'unknown', authoritative: false },
    references: [],
    regionStart: { current: null },
    sceneVersions: {
      versions: [], loading: false, loadError: null, restoring: null, failure: null, lastRestored: null,
      refresh: async () => {}, restore: async () => true, clearFailure: noop,
    },
    sessionDraft: { draft: {}, updateDraft: noop },
    setNotice: noop, setPreviewDuration: noop, setPreviewFailed: noop, setPreviewLocation: noop,
    setPreviewReady: noop, setReferences: noop, setRegionMode: noop, setRegionRect: noop,
    stage: { visuals: [], hasRun: false, lastRunStatus: 'none', requestOnly: false },
    stageLead: null,
    workflowsSnapshot: [],
  }

  assert.equal(captureHook(visualSelection.useVisualSelection, base).totalFrames, 400)
  assert.equal(captureHook(visualSelection.useVisualSelection, { ...base, catalog: [] }).totalFrames, 0)

  const sceneWithFilm = captureHook(visualSelection.useVisualSelection, {
    ...base,
    stageLead: visual,
    sceneVersions: {
      ...base.sceneVersions,
      versions: [{
        version: 1, source: 'create', createdAt: '2026-12-24T10:00:00Z', artifactPath: 'renders/v1.mp4',
        film: {
          kind: 'project-render', sourceHash: 'hash-v1',
          output: { durationInFrames: 180, width: 1280, height: 720, fps: 24 },
        },
      }],
    },
  })
  assert.equal(sceneWithFilm.totalFrames, 180, '当前场景版本 film 的真实总帧数优先于项目估算')
  assert.equal(sceneWithFilm.sceneFilmMeta.fps, 24)
  assert.equal(sceneWithFilm.sceneFilmMeta.width, 1280)
  assert.equal(sceneWithFilm.sceneFilmMeta.sourceHash, 'hash-v1')
})

test('场景定位：只按真实内容大纲与真实帧率定位，缺失时明确不移动画面', () => {
  assert.deepEqual(sceneEditEntry.resolveSceneLocate({ sceneId: 'scenes:s01', fps: 30, totalFrames: 300 }),
    { row: null, frame: null })

  assert.deepEqual(
    sceneEditEntry.resolveSceneLocate({ outline, sceneId: 'scenes:s01', fps: 30, totalFrames: 300 }),
    { row: outline.rows[0], frame: 90 },
  )
  assert.deepEqual(
    sceneEditEntry.resolveSceneLocate({ outline, sceneId: 'scenes:s01', fps: 30, totalFrames: 80 }),
    { row: outline.rows[0], frame: 79 },
  )
  assert.deepEqual(
    sceneEditEntry.resolveSceneLocate({ outline, sceneId: 'scenes:s01', totalFrames: 300 }),
    { row: outline.rows[0], frame: null },
  )
  assert.deepEqual(
    sceneEditEntry.resolveSceneLocate({ outline, sceneId: 'scenes:s02', fps: 30, totalFrames: 300 }),
    { row: outline.rows[1], frame: null },
  )

  const notices = []
  const selectedIds = []
  const resume = { current: 0 }
  const base = {
    directEditCapability: { allowed: false, reason: '' },
    isHistoricalVersion: false,
    previewMediaRef: { current: null },
    projectId: 'p1',
    resumeFrameRef: resume,
    sceneFilmMeta: null,
    setComparison: noop, setDocumentsTick: noop, setEditMode: noop, setEditorDocumentId: noop,
    setEditorNotice: noop, setNotice: (text) => notices.push(text), setPanelOpen: noop,
    setReferences: noop, setRegionMode: noop, setRegionRect: noop, setSelectedArtifactId: noop,
    setSelectedId: (id) => selectedIds.push(id), setSideTab: noop, totalFrames: 300, viewedPreview: null,
  }

  const withoutOutline = captureHook(sceneEditEntry.useSceneEditEntry, base)
  withoutOutline.selectScene('scenes:s01')
  assert.match(notices.at(-1), /暂无可定位的真实场景数据/)
  assert.deepEqual(selectedIds, [])
  assert.equal(resume.current, 0)

  const withOutline = captureHook(sceneEditEntry.useSceneEditEntry, { ...base, outline, timelineFps: 30 })
  withOutline.selectScene('scenes:s01')
  assert.deepEqual(selectedIds, ['scenes:s01'])
  assert.equal(resume.current, 90)
})

test('旧镜头/帧/区间引用无真实场景元数据时明确提示不可定位，不写选中场景或帧号', () => {
  const notices = []
  const selectedIds = []
  const previewLocations = []
  const resume = { current: 7 }
  const api = captureHook(targetReferences.useTargetReferences, {
    aiModifyTargetCapability: { allowed: true },
    backendCapability: { status: 'ready' },
    capturedPreview: { current: null },
    editMode: false,
    liveFrame: null,
    previewMediaRef: { current: null },
    previewSource: () => ({ projectId: 'p1', visualId: 'v1', file: '/renders/v1.mp4', media: 'video' }),
    previewTime: 0,
    project: { id: 'p1', name: '真实项目' },
    projectVersion: { version: 1, source: 'backend', authoritative: true },
    range: { reset: noop },
    references: [],
    referencesEdited: { current: false },
    regionStart: { current: null },
    resumeFrameRef: resume,
    sessionDraft: { draft: {}, updateDraft: noop },
    setComparison: noop, setEditMode: noop, setFocusChatKey: noop, setLoopSpan: noop,
    setNotice: (text) => notices.push(text), setPanelOpen: noop,
    setPreviewLocation: (location) => previewLocations.push(location),
    setReferences: noop, setRegionMode: noop, setRegionRect: noop,
    setSelectedId: (id) => selectedIds.push(id),
    setSelectedVisual: noop, setSideTab: noop, setTargetReference: noop,
    stage: { visuals: [], hasRun: false, lastRunStatus: 'none', requestOnly: false },
    stageLead: null,
    viewedPreview: null,
  })

  api.locateReference({ kind: 'artifact', artifactId: 'artifact-content-contract' })
  assert.match(notices.at(-1), /没有可读取的项目文件/)

  api.locateReference({ id: 'ref-frame', role: 'target', kind: 'frame', shotId: 's01', frame: 12, timecode: '00:12', label: '旧镜头帧' })
  assert.match(notices.at(-1), /缺少真实场景元数据/)
  assert.deepEqual(selectedIds, [])
  assert.deepEqual(previewLocations, [])
  assert.equal(resume.current, 7, '不可定位时不应伪造帧号')

  api.locateReference({ id: 'ref-scene', role: 'target', kind: 'scene', sceneId: 'scenes:s01', label: '01 开场' })
  assert.match(notices.at(-1), /没有可定位的真实画面/)
})

test('本次范围文件不再导入 @/demo 或引用演示时长/场景/帧率常量', async () => {
  const files = [
    '../src/features/workbench/hooks/stage/useVisualSelection.ts',
    '../src/features/workbench/hooks/stage/useSceneEditEntry.ts',
    '../src/features/workbench/hooks/modify-target/useTargetReferences.ts',
    '../src/features/workbench/model/workbenchSession.ts',
    '../src/features/workbench/Workbench.tsx',
  ]
  for (const file of files) {
    const source = await readFile(new URL(file, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /@\/demo\//, `${file} 不应再依赖 demo 数据`)
    assert.doesNotMatch(source, /\b(ACTIVE_SCENES|ACTIVE_DURATION|FILM_FPS)\b/, `${file} 不应引用演示常量`)
  }
})

test('画布和内容大纲共用当前项目的真实运行与真实产物', async () => {
  const { projectRuns } = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useStageVisuals.ts')
  const real = { projectId: 'p1', executionMode: 'project', demo: false, artifacts: [{ demo: true }, { demo: false, id: 'film' }] }
  const runs = projectRuns('p1', [real, { ...real, projectId: 'p2' }, { ...real, demo: true }, { ...real, executionMode: 'evaluation' }])
  assert.deepEqual(runs, [{ ...real, artifacts: [real.artifacts[1]] }])
  assert.equal(real.artifacts.length, 2)
})

test('真实任务按记录归属隔离，排除演示任务、缺失归属及其他项目的任务', () => {
  const record = { projectId: 'p1', task: { mock: false }, request: null }
  assert.equal(session.isProjectTask(record, 'p1'), true)
  assert.equal(session.isProjectTask(record, 'p2'), false)
  assert.equal(session.isProjectTask({ ...record, task: { mock: true } }, 'p1'), false)
  assert.equal(session.isProjectTask({ ...record, projectId: undefined, request: { projectId: 'p1' } }, 'p1'), false)
})
