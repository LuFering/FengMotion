import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { startViteForModules } from './support/fake-studio.mjs'

let server, model
before(async () => {
  server = await startViteForModules()
  model = await server.ssrLoadModule('/src/features/workbench/model/creatorSheet.ts')
})
after(async () => { await server?.close() })

const binding = { workflowId: 'flow', skillId: 'film', integrationRevision: 2, available: true }
const state = {
  projectId: 'p', workflowId: 'flow', skillId: 'film', integrationRevision: 2, revision: 7,
  steps: [
    { id: 'a', title: '脚本', status: 'completed', artifacts: [{ path: 'story.md', sha256: 'abcd', sizeBytes: 20 }] },
    { id: 'b', title: '声音', status: 'needs_input', outputs: ['music.wav'], artifacts: [] },
    { id: 'c', title: '合成', status: 'pending', artifacts: [] },
  ], canRender: false,
}
test('仅关联画布不预选工作流或带入素材，默认绑定必须同项目、同画布且可用', () => {
  const workflows = [{ id: 'alt', projectId: 'p' }, { id: 'flow', projectId: 'q' }, { id: 'flow', projectId: 'p' }]
  assert.equal(model.boundWorkflow('p', null, workflows), null)
  assert.equal(model.boundWorkflow('p', null, workflows.slice(0, 1)), null)
  assert.equal(model.boundWorkflow('p', binding, workflows.slice(0, 2)), null)
  assert.equal(model.boundWorkflow('p', { ...binding, available: false }, workflows), null)
  assert.equal(model.boundWorkflow('p', binding, workflows), workflows[2])
})
test('只认当前项目、默认工作流、技能和接入修订，错误或残缺的步骤不能冒充本片进度', () => {
  assert.equal(model.matchesLedger('p', binding, state), true)
  for (const diff of [{ projectId: 'q' }, { workflowId: 'other' }, { skillId: 'old' }, { integrationRevision: 1 }, { steps: [] }, { steps: null }, { steps: [{ id: 'oops', artifacts: [{}] }] }, { steps: [state.steps[0], state.steps[0]] }]) {
    assert.equal(model.matchesLedger('p', binding, { ...state, ...diff }), false)
  }
  assert.equal(model.matchesLedger('p', { ...binding, available: false }, state), false)
  assert.equal(model.matchesLedger('p', null, state), false)
  assert.equal(model.matchesLedger('p', binding, null), false)
})
test('当前优先显示执行中的步骤，真实登记文件与应交文件分开，失效步骤不再提供旧成果', () => {
  const result = model.stepSummary(state)
  assert.equal(result.current.id, 'b')
  assert.equal(result.completed, 1)
  assert.deepEqual(result.artifacts.map(a => a.artifact.path), ['story.md'])
  const running = model.stepSummary({ ...state, steps: [
    { ...state.steps[0], status: 'stale' }, { ...state.steps[1], status: 'running' },
  ] })
  assert.equal(running.current.id, 'b')
  assert.equal(running.completed, 0)
  assert.deepEqual(running.artifacts, [])
})
test('完成步骤不等于允许出片，跳过的步骤不能算实交文件', () => {
  const all = model.stepSummary({ ...state, steps: [{ ...state.steps[0], skippedReason: '不需要' }] })
  assert.equal(all.current, null)
  assert.equal(all.completed, 1)
  assert.equal(all.progress, '共 1 步 · 完成 0 · 跳过 1')
  assert.equal(all.artifacts.length, 0)
  assert.equal(all.status.s, 'waiting')
  assert.equal(model.stepSummary({ ...state, steps: [state.steps[0]], canRender: true }).status.s, 'done')
})
