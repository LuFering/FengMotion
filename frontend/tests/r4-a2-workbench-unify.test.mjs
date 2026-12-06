import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, refs, mapping, turn
before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  refs = await server.ssrLoadModule('/src/features/workbench/model/queryReferences.ts')
  mapping = await server.ssrLoadModule('/src/features/chat/model/sessionMapping.ts')
  turn = await server.ssrLoadModule('/src/features/chat/model/creationTurn.ts')
})
after(async () => { await server?.close() })
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8')

test('提问引用：整片修改目标降为查询上下文，不再重复补同名工程引用', () => {
  const target = { id: 'ref-target-p1', role: 'target', kind: 'project', projectId: 'p1', label: '整片工程修改', action: 'workflow_modify' }
  const out = refs.queryReferencesFor([target], 'p1', '整片工程修改')
  assert.equal(out.length, 1)
  assert.equal(out[0].role, 'context')
  assert.equal(out[0].action, 'workflow_query')
  assert.notEqual(out[0].label, '整片工程修改')
})

test('提问引用：工作台选中的资源照样带上，同名去重，没有工程引用时补一条整片上下文', () => {
  const asset = { id: 'a1', role: 'context', kind: 'asset', assetId: 'x', label: '片头图' }
  const out = refs.queryReferencesFor([asset, { ...asset, id: 'a2' }], 'p1', null)
  assert.deepEqual(out.map((r) => r.kind), ['asset', 'project'])
  assert.equal(out[1].action, 'workflow_query')
  assert.ok(out.every((r) => r.role === 'context'))
})

test('会话标题：历史包装语按无标题回退', () => {
  const base = { id: 's1', projectId: 'p1', createdAt: '2026-11-26T00:00:00Z', updatedAt: '2026-11-26T00:00:00Z', messageCount: 2 }
  assert.equal(mapping.toSession({ ...base, title: '以下是此会话历史，仅作上下' }).title, '未命名对话')
  assert.equal(mapping.toSession({ ...base, title: '午夜蓝开场' }).title, '午夜蓝开场')
  assert.equal(mapping.usableServerTitle('  以下是此会话历史'), '')
})

test('历史消息 render：rendered / edited / failed 读入，skipped 与缺失不挂卡', () => {
  const m = (render) => mapping.toViewMessage({ id: 'm1', sessionId: 's1', role: 'assistant', text: 'ok', createdAt: '2026-11-26T00:00:00Z', ...(render ? { render } : {}) })
  assert.deepEqual(turn.outcomeFromStoredRender(m({ state: 'rendered', version: 3, artifactPath: 'renders/v3.mp4' }).render), { kind: 'rendered', version: 3, artifactPath: 'renders/v3.mp4' })
  assert.deepEqual(turn.outcomeFromStoredRender(m({ state: 'edited' }).render), { kind: 'edited' })
  assert.equal(turn.outcomeFromStoredRender(m({ state: 'failed', message: '渲染超时' }).render).reason, '渲染超时')
  assert.equal(m({ state: 'skipped' }).render, undefined)
  assert.equal(turn.outcomeFromStoredRender(m(null).render), null)
  /* 只有版本、没有时长尺寸时只写 vN */
  assert.equal(turn.renderMeta({ version: 2 }), 'v2')
})

test('工作台提问分支收编进统一 creation-jobs 单轨，且前端不再渲染双轨「修改工程 | 只提问」切换栏', () => {
  const wb = src('features/workbench/hooks/submit/useWorkbenchSubmit.ts')
  assert.match(wb, /submitCreation\(/)
  assert.doesNotMatch(wb, /startReplyStream\(/)
  assert.doesNotMatch(wb, /chat\.stream\(/)
  assert.doesNotMatch(wb, /已就「/)
  const pill = src('features/chat/components/TargetSummaryPill.tsx')
  assert.doesNotMatch(pill, /tp-seg/)
  assert.doesNotMatch(pill, /label:\s*'修改工程'/)
  assert.match(pill, /if\s*\(!isCustomized && plan\.kind !== 'blocked'\)\s*\{\s*return null/)
})

test('输入框：程序化写入不算用户输入，重建以外部草稿为准；线程中间不再常驻用量条', () => {
  const rp = src('features/workbench/components/RightPanel.tsx')
  assert.match(rp, /onUserInput=\{\(\) => \{ typedSinceSubmit\.current = true \}\}/)
  assert.doesNotMatch(rp, /onDraftChange=\{\(text\) => \{ typedSinceSubmit\.current = true/)
  assert.match(src('features/chat/components/LeiBoxComposer.tsx'), /draftRef\.current !== undefined \? draftRef\.current/)
  assert.doesNotMatch(src('features/workbench/components/rightpanel/RightPanelThread.tsx'), /wb-ctxmeter/)
})
