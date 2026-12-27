/**
 * Stage 5-B 回归：关联工作流删除影响披露（#23）、技能步骤保存反馈（#19）、
 * 工作流编辑器方向键 / 泳道折叠撤销（#20/#21）、时间线禁用态键盘守卫（#29）
 * 与帧率感知缩放（#30）、待发送焦点归还、选段气泡视口钳制。
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

let server
let workflowMod, sourceEditorMod, editorMod, timelineMod, pendingMod

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  workflowMod = await server.ssrLoadModule('/src/features/workflow/services/workflowPresentation.ts')
  sourceEditorMod = await server.ssrLoadModule('/src/features/workflow/model/sourceStepPresentation.ts')
  editorMod = await server.ssrLoadModule('/src/features/workflow/model/editorNodes.ts')
  timelineMod = await server.ssrLoadModule('/src/features/workbench/model/timelineControls.ts')
  pendingMod = await server.ssrLoadModule('/src/features/assets/model/pendingDelivery.ts')
})

after(async () => {
  await server?.close()
})

/* ------------------------------------------------------------------ */
/* #23 关联工作流删除影响披露                                             */
/* ------------------------------------------------------------------ */

test('#23 删除已关联项目的工作流：确认文案明确披露将解除项目关联', () => {
  const text = workflowMod.workflowDeleteWarning({ name: '品牌短片', projectId: 'p1' }, '咖啡短片')
  assert.match(text, /^删除「品牌短片」？/)
  assert.match(text, /已关联项目「咖啡短片」/)
  assert.match(text, /删除后将解除项目关联/)
  assert.match(text, /不可撤销/)
})

test('#23 来源技能步骤工作流：确认文案同时披露技能工作流绑定影响', () => {
  const bound = workflowMod.workflowDeleteWarning(
    { name: '音乐 MV', projectId: 'p1', sourceSkillId: 'music-mv', sourceGraphMode: 'steps-v1' },
    '咖啡短片',
  )
  assert.match(bound, /已关联项目「咖啡短片」/)
  assert.match(bound, /来源技能步骤流程/)
  assert.match(bound, /解除项目关联与技能工作流绑定/)

  const skillOnly = workflowMod.workflowDeleteWarning(
    { name: '音乐 MV', projectId: null, sourceSkillId: 'music-mv', sourceGraphMode: 'steps-v1' },
    '未关联项目',
  )
  assert.match(skillOnly, /解除技能工作流绑定/)
  assert.doesNotMatch(skillOnly, /已关联项目/)
})

test('#23 未绑定工作流保持简洁提示，删除入口使用该文案且保留 STATUS_ICONS', () => {
  assert.equal(
    workflowMod.workflowDeleteWarning({ name: '  空白  ', projectId: null }, '未关联项目'),
    '删除「空白」？此操作不可撤销。',
  )
  const code = src('features/workflow/Workflow.tsx')
  assert.match(code, /<p>\{workflowDeleteWarning\(activeItem\.w, activeItem\.projectLabel\)\}<\/p>/)
  assert.match(code, /import \{ UiIcon, SemIcons, STATUS_ICONS \} from '@\/shared\/icons\/UiIcon'/)
  assert.match(code, /STATUS_ICONS\[activeItem\.stateKey\]/)
})

/* ------------------------------------------------------------------ */
/* #19 技能步骤保存反馈与 .lrc 处理                                       */
/* ------------------------------------------------------------------ */

test('#19 保存状态：保存中 / 已保存 / 保存失败（带原因）', () => {
  assert.deepEqual(sourceEditorMod.stepSaveStatus(true, ''), { state: 'pending', text: '保存中…' })
  assert.deepEqual(sourceEditorMod.stepSaveStatus(false, ''), { state: 'saved', text: '已保存' })
  assert.deepEqual(sourceEditorMod.stepSaveStatus(false, '  '), { state: 'saved', text: '已保存' })
  assert.deepEqual(sourceEditorMod.stepSaveStatus(false, '网络断开'), { state: 'error', text: '保存失败：网络断开' })
})

test('#19 .lrc 歌词与字幕/文档标签：按信息类处理，不混成画面素材', () => {
  assert.equal(sourceEditorMod.purposeTagText('information', 'song.lrc'), '歌词')
  assert.equal(sourceEditorMod.purposeTagText('information', 'sub.srt'), '字幕')
  assert.equal(sourceEditorMod.purposeTagText(undefined, 'notes.md'), '资料')
  assert.equal(sourceEditorMod.purposeTagText('audio', 'voice.mp3'), '用作音频')
  assert.equal(sourceEditorMod.purposeTagText('visual', 'cover.png'), '用于画面')
})

test('#19 源码契约：内联保存状态显示失败与重试，保存动作不静默吞错', () => {
  const code = src('features/workflow/components/SourceSkillWorkflowEditor.tsx')
  assert.match(code, /new Set\(\['srt', 'lrc', 'md', 'txt'\]\)/, 'DOC_EXTENSIONS 覆盖 .lrc')
  assert.match(code, /const saveFeedback = stepSaveStatus\(saving, saveError\)/)
  assert.match(code, /data-state=\{saveFeedback\.state\}/)
  assert.match(code, /\{saveFeedback\.text\}/)
  assert.match(code, /saveFeedback\.state === 'error' &&[\s\S]*?重试/)
  assert.match(code, /onClick=\{retrySave\}/)
  assert.match(code, /setSaveFailure\(/)
  assert.match(code, /if \(!latest\) throw new Error/)
  assert.match(code, /if \(!saved\) throw new Error/)
  assert.match(code, /'\.srt',\s*'\.lrc',\s*'\.md',\s*'\.txt'/, '保留上传 accept 的 SRT/LRC/MD/TXT')
})

/* ------------------------------------------------------------------ */
/* #20 / #21 方向键微移与泳道折叠撤销                                     */
/* ------------------------------------------------------------------ */

const fmNode = (id, extra = {}) => ({
  id,
  type: 'fm',
  position: { x: 10, y: 20 },
  data: { defType: 'prompt', params: {}, status: 'idle' },
  ...extra,
})

test('#20 方向键微移：只移动选中节点，默认 5px、Shift 20px，非方向键不变', () => {
  const nodes = [fmNode('a', { selected: true }), fmNode('b')]
  const right = editorMod.nudgeSelectedNodes(nodes, 'ArrowRight')
  assert.deepEqual(right[0].position, { x: 15, y: 20 })
  assert.deepEqual(right[1].position, { x: 10, y: 20 })
  const upShift = editorMod.nudgeSelectedNodes(nodes, 'ArrowUp', true)
  assert.deepEqual(upShift[0].position, { x: 10, y: 0 })
  assert.equal(editorMod.nudgeSelectedNodes(nodes, 'Enter'), nodes)
  const unselected = [fmNode('c')]
  assert.equal(editorMod.nudgeSelectedNodes(unselected, 'ArrowLeft'), unselected)
})

test('#21 泳道折叠 / 展开：同步 params.collapsed、高度与子节点显隐', () => {
  const lane = {
    id: 'lane-0',
    type: 'lane',
    position: { x: 0, y: 0 },
    style: { width: 1020, height: 300 },
    data: { defType: 'lane', params: { stage: 0, collapsed: false }, status: 'idle' },
  }
  const child = fmNode('c1', { parentId: 'lane-0', hidden: false })
  const collapsed = editorMod.toggleLaneInNodes([lane, child], 'lane-0')
  assert.equal(collapsed[0].data.params.collapsed, true)
  assert.equal(collapsed[0].style.height, 44)
  assert.equal(collapsed[1].hidden, true)
  const expanded = editorMod.toggleLaneInNodes(collapsed, 'lane-0')
  assert.equal(expanded[0].data.params.collapsed, false)
  assert.equal(expanded[0].style.height, 300)
  assert.equal(expanded[1].hidden, false)
  const unknownInput = [lane]
  assert.equal(editorMod.toggleLaneInNodes(unknownInput, 'missing'), unknownInput)
})

test('#20/#21 源码契约：方向键先 markDirty 再移动，泳道折叠注入最新 markDirty 并保留 P1-D 守卫', () => {
  const code = src('features/workflow/WorkflowEditor.tsx')
  assert.match(code, /window\.addEventListener\('keydown', handleKey, true\)/, '捕获阶段拦截方向键')
  assert.match(code, /const arrow = event\.key === 'ArrowUp'[\s\S]*?ArrowRight/)
  assert.match(
    code,
    /event\.stopPropagation\(\)[\s\S]*?markDirty\(\)[\s\S]*?nudgeSelectedNodes\(prev, event\.key, event\.shiftKey\)/,
    '方向键微移先记撤销点',
  )
  assert.match(code, /markDirty\(\)\s+setNodes\(\(prev\) => toggleLaneInNodes\(prev, laneId\)\)/, '折叠前记录撤销点')
  assert.match(code, /onToggleLane: toggleLane/)
  assert.match(src('features/workflow/hooks/editor/useDisplayedGraph.ts'), /onToggleLane: \(\) => onToggleLane\(n\.id\)/)
  assert.match(code, /latestSnapshotRef\.current = snapshot/)
  assert.match(code, /workflowEditSignature\(current\) !== workflowEditSignature\(applied\)/)
  assert.match(code, /runStarting/)
  assert.match(code, /cancelRun/)
})

/* ------------------------------------------------------------------ */
/* #29 时间线禁用态键盘守卫                                               */
/* ------------------------------------------------------------------ */

test('#29 禁用态快捷键守卫：覆盖方向键 / 选区 / 缩放，不误伤 Tab 与 Escape', () => {
  for (const key of ['ArrowLeft', 'ArrowRight', '[', ']', 'I', 'O', '+', '-', '0']) {
    assert.equal(timelineMod.isTimelineShortcutKey(key), true, `应拦截快捷键 ${key}`)
  }
  assert.equal(timelineMod.isTimelineShortcutKey('Tab'), false)
  assert.equal(timelineMod.isTimelineShortcutKey('Escape'), false)

  const code = src('features/workbench/components/WorkbenchTimeline.tsx')
  assert.match(code, /aria-disabled=\{unavailable\}/)
  assert.match(
    code,
    /onKeyDownCapture=\{\(e\) => \{\s+if \(!unavailable\) return[\s\S]*?isTimelineShortcutKey\(e\.key\)[\s\S]*?e\.stopPropagation\(\)/,
    '不可用时捕获阶段拦截快捷键',
  )
  assert.match(code, /const onTimelineKey =[\s\S]*?if \(unavailable \|\| !acceptsTimelineShortcut\(event\)\) return[\s\S]*?setZoomTo\(effectiveZoom \* 1\.5\)/)
  assert.match(code, /const keyHandle =[\s\S]*?if \(unavailable\) return\s+if \(!span\) return/)
  assert.match(code, /const markBoundary =[\s\S]*?if \(unavailable\) return/)
  assert.match(code, /if \(unavailable\) return\s+if \(zoom <= 1\.001\) return/)
})

/* ------------------------------------------------------------------ */
/* #30 帧率感知缩放                                                       */
/* ------------------------------------------------------------------ */

test('#30 帧率感知缩放：24 / 25 / 30 / 60 fps 都按真实帧率算到 12 帧视野', () => {
  assert.equal(timelineMod.MIN_VISIBLE_FRAMES, 12)
  assert.equal(timelineMod.frameAwareMaxZoom(1, 10, 24), 20)
  assert.equal(timelineMod.frameAwareMaxZoom(1, 10, 25), 250 / 12)
  assert.equal(timelineMod.frameAwareMaxZoom(1, 10, 30), 25)
  assert.equal(timelineMod.frameAwareMaxZoom(1, 10, 60), 50)
  assert.equal(timelineMod.frameAwareMaxZoom(1, 2, 60), 10, '短片段 60fps 不被 30fps 假设卡在 5 倍')
  assert.equal(timelineMod.frameAwareMaxZoom(100, 10, 24), 100, '不压低传入的更大上限')
  assert.equal(timelineMod.frameAwareMaxZoom(5, 10, undefined), 5, '无帧率时回退传入上限')
  assert.equal(timelineMod.frameAwareMaxZoom(5, 0, 60), 5, '时长为 0 不虚报')
  assert.equal(timelineMod.frameAwareMaxZoom(5, 10, Number.NaN), 5)
})

test('#30 源码契约：所有缩放计算使用帧率感知上限，不再直接用原始 maxZoom 上限', () => {
  const code = src('features/workbench/components/WorkbenchTimeline.tsx')
  assert.match(code, /const maxZoomForFps = frameAwareMaxZoom\(maxZoom, limit, frameFps\)/)
  assert.match(code, /const effectiveZoom = clamp\(zoom, 1, Math\.max\(1, maxZoomForFps\)\)\s+const width = limit \/ effectiveZoom/)
  assert.match(code, /const next = clamp\(value, 1, Math\.max\(1, maxZoomForFps\)\)/)
  assert.match(code, /maxZoom=\{maxZoomForFps\}/)
  assert.doesNotMatch(code, /Math\.max\(1, maxZoom\)/, '原始 maxZoom 上限不再直接参与缩放计算')
})

/* ------------------------------------------------------------------ */
/* PendingAssets 焦点归还 + StageTimeRange 视口钳制                       */
/* ------------------------------------------------------------------ */

test('PendingAssets 焦点归还：关闭时把焦点还给仍在 DOM 的触发按钮', () => {
  let focused = 0
  const trigger = { isConnected: true, closest: () => null, focus: () => { focused += 1 } }
  assert.equal(pendingMod.restorePendingFocus(trigger), true)
  assert.equal(focused, 1)
  const detached = { isConnected: false, closest: () => null, focus: () => { throw new Error('不应聚焦已断开元素') } }
  assert.equal(pendingMod.restorePendingFocus(detached), false)
  const inert = { isConnected: true, closest: (sel) => (sel === '[inert]' ? {} : null), focus: () => { throw new Error('不应聚焦 inert 区域') } }
  assert.equal(pendingMod.restorePendingFocus(inert), false)
  assert.equal(pendingMod.restorePendingFocus(null), false)
})

test('PendingAssets 源码契约：Radix 移焦前记录触发按钮，关闭时走 restorePendingFocus', () => {
  const code = src('features/assets/components/PendingAssets.tsx')
  assert.match(code, /rememberPendingTrigger\(ref\.current\)/)
  assert.match(code, /onOpenAutoFocus=.+[\s\S]*?const active = document\.activeElement/)
  assert.match(code, /returnFocus\.current = active instanceof HTMLElement .*?active : lastPendingTrigger/)
  assert.match(code, /onCloseAutoFocus=.+[\s\S]*?event\.preventDefault\(\)[\s\S]*?restorePendingFocus\(target\)/)
  assert.match(src('features/assets/model/pendingDelivery.ts'), /target\.isConnected/)
})

test('StageTimeRange 旧画面选段组件已删除，改由时间线拖选', () => {
  assert.equal(existsSync(new URL('../src/features/workbench/components/StageTimeRange.tsx', import.meta.url)), false)
})
