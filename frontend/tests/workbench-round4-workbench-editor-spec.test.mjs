import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { startViteForModules } from './support/fake-studio.mjs'

const server = await startViteForModules()
after(() => server.close())
const load = path => server.ssrLoadModule('/src/features/' + path)
const source = path => readFileSync(new URL('../src/features/' + path, import.meta.url), 'utf8')
const wb = source('workbench/Workbench.tsx')
const editor = source('scene-editor/SceneEditorWorkspace.tsx')
const { createNativeDocument, documentFromSource } = await load('scene-editor/model/document.ts')
const { importDocument, exportProject, loadManifest } = await load('scene-editor/services/sceneEditorService.ts')

test('原生场景跨项目导入时每份副本独立，同项目保留原标识', async () => {
  const original = createNativeDocument('a')
  const file = new File([JSON.stringify(original)], 'scene.json')
  const read = projectId => importDocument(file, projectId, { projectId, scenes: [], assets: [] })
  const [same, copy, another] = await Promise.all([read('a'), read('b'), read('b')])
  assert.deepEqual(same, original)
  assert.deepEqual(copy, { ...original, projectId: 'b', id: copy.id })
  assert.equal(new Set([original.id, copy.id, another.id]).size, 3)
})

test('无静态源工程时 404 或 SPA 页面不会阻断本地文档恢复', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }))
  const empty = { projectId: 'real', scenes: [], assets: [] }
  assert.deepEqual(await loadManifest('real'), empty)
  fetch.mock.mockImplementation(async () => new Response('<html></html>'))
  assert.deepEqual(await loadManifest('real'), empty)
  fetch.mock.mockImplementation(async () => Response.json({ ...empty, projectId: 'other' }))
  await assert.rejects(loadManifest('real'), /不匹配/)
  assert.ok(editor.indexOf('readDocuments(projectId)') < editor.indexOf('loadManifest(projectId)'))
})

test('HTML 工程按清单中的项目加载源文件和依赖，依赖缺失时报告具体文件', async t => {
  const item = { id: 's', engine: 'html-gsap', name: '示例', file: 'editor-sources/demo/scenes/s.html', sourceHash: 'hash', durationSeconds: 5 }
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    if (url.endsWith('manifest.json')) return Response.json({ projectId: 'demo', scenes: [item], assets: ['assets/a.png'] })
    return new Response('', { status: url.endsWith('.png') ? 404 : 200 })
  })
  const manifest = await loadManifest('demo')
  await assert.rejects(exportProject(documentFromSource('demo', item), manifest), /assets.a.png/)
  assert.deepEqual(urls, ['./editor-sources/demo/manifest.json', './editor-sources/demo/scenes/s.html', './editor-sources/demo/assets/a.png'])
})

test('同项目规格按最新 etag 排队，400 透传且后续可重试，其他项目独立', async t => {
  const { installStudioHttpApi } = await server.ssrLoadModule('/src/api/index.ts')
  const { useProjects } = await load('project/hooks/useProjects.ts')
  const gate = Promise.withResolvers()
  const events = []
  const validation = Object.assign(new Error('宽度超限'), { status: 400, code: 'validation_error' })
  let revision = 0
  installStudioHttpApi({ projects: {
    async get(id) { events.push(['get', id, revision]); return { etag: revision } },
    async update(id, { width }, etag) {
      events.push(['patch', id, width, etag])
      if (width === 720) await gate.promise
      if (width === 9999) throw validation
      if (id === 'a') revision++
      return { id, counts: {}, durationMs: 0, settings: { width } }
    },
  } })
  t.after(() => installStudioHttpApi(null))
  const ready = Promise.withResolvers()
  function Probe() { ready.resolve(useProjects()); return null }
  renderToStaticMarkup(createElement(Probe))
  const projects = await ready.promise
  const save = width => projects.updatePictureSpec('a', { width })
  const first = save(720)
  const failed = assert.rejects(save(9999), error => error === validation)
  const retry = save(1080)
  await projects.updatePictureSpec('b', { width: 800 })
  assert.deepEqual(events.filter(e => e[1] === 'a'), [['get', 'a', 0], ['patch', 'a', 720, 0]])
  gate.resolve()
  await Promise.all([first, failed, retry])
  assert.deepEqual(events.slice(-4), [['get', 'a', 1], ['patch', 'a', 9999, 1], ['get', 'a', 1], ['patch', 'a', 1080, 1]])
  assert.ok(source('project/hooks/useProjects.ts').includes('await clearCachedDrafts(id)'))
})

test('对比引用使用更新后的目标代际，保留截图、区域和会话身份', () => {
  const discuss = wb.slice(wb.indexOf('onDiscuss={'), wb.indexOf('<WorkbenchMonitor'))
  for (const token of ['closeComparison()', 'setTargetReference(targetRef)', 'rememberFrameCapture(id, capture)',
    'sessionId: boundSessionId', 'targetEpoch: targetEpochRef.current', 'sessionDraft.updateDraft({ targetSnapshot })',
    'capture: captureMeta', 'versionSeriesOf(visual)']) assert.ok(discuss.includes(token), token)
  assert.ok(discuss.indexOf('setTargetReference(targetRef)') < discuss.indexOf('targetEpoch: targetEpochRef.current'))
  assert.ok(wb.includes('onTargetEpochBump: bumpTargetEpoch'))
  assert.ok(wb.includes('comparison.some(side => !stage.visuals.some'))
  assert.ok(wb.includes('effectiveTarget.bbox'))
  const close = wb.slice(wb.indexOf('const closeComparison'), wb.indexOf('const setComparison ='))
  assert.ok(close.includes('setComparisonState(null)') && close.includes('setComparisonAt(null)'))
})

test('切换草稿清理局部目标，资源引用保留参考片的避免项', () => {
  const reset = wb.slice(wb.indexOf('const previousDraftKey'), wb.indexOf('const { liveTimeline'))
  for (const token of ['__draft__', 'range.reset()', 'setLoopSpan(false)', 'setPreviewLocation(null)',
    'capturedPreview.current = null', 'limitToSelection: false']) assert.ok(reset.includes(token), token)
  const picker = wb.slice(wb.indexOf('<ResourcePicker'))
  assert.ok(picker.includes('refAvoid: ref.avoid') && picker.includes('draft.attachments.filter'))
  assert.ok(wb.includes('JSON.stringify([adoptionId, mode])'))
})

test('页签经编辑器统一校验、保存并等待同步后才切换', () => {
  assert.ok(source('workbench/components/console/WorkbenchConsole.tsx').includes('onChange={editMode ? onLeaveEdit : selectSideTab}'))
  assert.ok(wb.includes('editorRef.current?.requestLeave('))
  const save = editor.slice(editor.indexOf('const saveCurrent'), editor.indexOf('const saveState'))
  assert.ok(save.includes('parseSceneJsonDraft(jsonDraft, current.current)'))
  assert.ok(save.includes('if (!parsed.ok)') && save.includes('change(() => parsed.document)'))
  assert.ok(save.includes('if (current.current && !saveCurrent()) return'))
  assert.ok(save.includes('flushLocalDocuments().then(') && save.indexOf('onClose()') < save.indexOf('next?.()'))
})

test('试片上传关联项目，两个保存结果各自反馈', () => {
  const render = source('scene-editor/services/sceneRender.ts')
  assert.ok(render.includes('importFiles([file], () => {}, { projectId: doc.projectId })'))
  assert.ok(render.includes('Promise.allSettled') && render.includes('项目目录副本保存失败'))
  assert.ok(editor.includes('result.directorySaved') && editor.includes('result.warnings'))
})

test('规格失败保留草稿并支持按上次输入重试', () => {
  const s = source('workbench/components/MonitorStageEmpty.tsx')
  const save = s.slice(s.indexOf('const commitSpec'), s.indexOf('const scheduleDurationSave'))
  assert.ok(save.includes('if (!saved) throw') && save.indexOf('if (!saved)') < save.indexOf('setJustSaved(true)'))
  assert.ok(!save.slice(save.indexOf('.catch(')).includes('setDraftSpec(null)'))
  assert.ok(s.includes('commitSpec(lastAttempt.current)') && s.includes('草稿已保留'))
})

test('无位置文字保留播放头，画面命中仍要求位置', () => {
  const list = source('workbench/components/topbar/TopBarElements.tsx')
  const inspector = source('workbench/hooks/stage/useElementInspector.ts')
  assert.ok(list.includes('disabled={inspector.busy || inspector.saving}'))
  assert.ok(inspector.includes('element.placement?.startFrame') && inspector.includes('if (startFrame !== undefined)'))
  assert.ok(inspector.includes('elements.filter((el) => el.placement)'))
  assert.ok(inspector.includes('box.left + box.width / 2'))
})

test('顶栏独立入口、实时规格和全屏画面工具保持可用', () => {
  const bar = source('workbench/components/WorkbenchTopBar.tsx')
  assert.ok(bar.includes('打开场景编辑器') && bar.includes('编辑当前画面') && bar.includes('sceneEdit.reason'))
  assert.ok(bar.includes('liveSpec?.width') && bar.includes('liveSpec?.fps'))
  assert.equal((bar.match(/<span>源码异常恢复<\/span>/g) ?? []).length, 1, '更多菜单中「源码异常恢复」只出现一次')
  assert.ok(wb.includes('stageTools={!comparison && !previewRenderVisual && (viewedPreview || liveFrameReady)'))
})

test('第 4 轮交叉复核回归：未改 JSON 时不覆盖画布编辑、导出中离开提示、bridge.js 校验 ok', () => {
  assert.ok(editor.includes('const [jsonEdited, setJsonEdited] = useState(false)'))
  assert.ok(editor.includes('jsonOpen && jsonEdited && Boolean(document)'))
  assert.ok(editor.includes("setMessage('导出完成后才能离开。')"))
  const svc = source('scene-editor/services/sceneEditorService.ts')
  assert.ok(svc.includes("if (!r.ok) throw Error('编辑器桥接脚本不可用')"))
})
