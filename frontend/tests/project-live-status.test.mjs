import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
let server, resolveProjectStatus, sortProjectsByActivity

before(async () => {
  server = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  ;({ resolveProjectStatus, sortProjectsByActivity } = await server.ssrLoadModule('/src/features/project/model/projectLiveStatus.ts'))
})

after(async () => { await server?.close() })

function baseProject(overrides = {}) {
  return {
    id: 'p1',
    name: '测试项目',
    tagline: '',
    stage: 'idea',
    duration: 0,
    doneClips: 0,
    totalClips: 0,
    segments: 0,
    compositions: 0,
    cover: '',
    path: '',
    updatedAt: '2026-12-27T10:00:00Z',
    ...overrides,
  }
}

test('resolveProjectStatus prioritizes live island activities over backend workState', () => {
  const project = baseProject({
    workState: {
      state: 'preview_ready',
      hasWorktree: true,
      latestRenderVersion: 0,
      lastActivityAt: '2026-12-27T10:05:00Z',
    },
  })
  const creating = resolveProjectStatus(project, [
    { id: 'c1', projectId: 'p1', status: 'running', source: 'creation', stage: '正在写画面', startedAt: Date.parse('2026-12-27T10:06:00Z') },
  ])
  assert.equal(creating.label, '正在制作')
  assert.equal(creating.tone, 'running')
  assert.equal(creating.live, true)

  const rendering = resolveProjectStatus(project, [
    { id: 'r1', projectId: 'p1', status: 'running', source: 'render', stage: '正在出片', startedAt: Date.parse('2026-12-27T10:07:00Z') },
  ])
  assert.equal(rendering.label, '正在出片')
  assert.equal(rendering.tone, 'running')
  assert.equal(rendering.live, true)
})

test('resolveProjectStatus maps every backend workState accurately', () => {
  const cases = [
    [{ state: 'creating', hasWorktree: false, latestRenderVersion: 0, lastActivityAt: '2026-12-27T10:00:00Z' }, '正在制作', 'running'],
    [{ state: 'rendering', hasWorktree: true, latestRenderVersion: 1, lastActivityAt: '2026-12-27T10:00:00Z' }, '正在出片', 'running'],
    [{ state: 'awaiting_info', hasWorktree: true, latestRenderVersion: 0, lastActivityAt: '2026-12-27T10:00:00Z' }, '待确认', 'waiting'],
    [{ state: 'failed', hasWorktree: true, latestRenderVersion: 0, lastActivityAt: '2026-12-27T10:00:00Z' }, '需处理', 'failed'],
    [{ state: 'draft_dirty', hasWorktree: true, latestRenderVersion: 2, lastActivityAt: '2026-12-27T10:00:00Z' }, '待重新出片', 'dirty'],
    [{ state: 'rendered', hasWorktree: true, latestRenderVersion: 3, lastActivityAt: '2026-12-27T10:00:00Z' }, '已出片 v3', 'done'],
    [{ state: 'preview_ready', hasWorktree: true, latestRenderVersion: 0, lastActivityAt: '2026-12-27T10:00:00Z' }, '可预览', 'preview'],
    [{ state: 'idle', hasWorktree: false, latestRenderVersion: 0, lastActivityAt: '2026-12-27T10:00:00Z' }, '未开始', 'idle'],
  ]
  for (const [workState, label, tone] of cases) {
    const resolved = resolveProjectStatus(baseProject({ workState }))
    assert.equal(resolved.label, label)
    assert.equal(resolved.tone, tone)
    assert.equal(resolved.live, false)
  }
})

test('resolveProjectStatus falls back gracefully without workState, never treating compositions as rendered or showing stale 构思', () => {
  assert.equal(resolveProjectStatus(baseProject()).label, '未开始')
  assert.equal(resolveProjectStatus(baseProject({ stage: 'draft', compositions: 5 })).label, '草稿')
  assert.equal(resolveProjectStatus(baseProject({ duration: 9 })).label, '已出片')
  assert.equal(resolveProjectStatus(baseProject({ planned: true })).label, '仅本次会话')
})

test('sortProjectsByActivity floats live running projects first then orders by activityAt', () => {
  const a = baseProject({ id: 'a', updatedAt: '2026-12-27T09:00:00Z' })
  const b = baseProject({ id: 'b', updatedAt: '2026-12-27T11:00:00Z' })
  const c = baseProject({ id: 'c', updatedAt: '2026-12-27T08:00:00Z' })
  const sorted = sortProjectsByActivity([a, b, c], [
    { id: 'c1', projectId: 'c', status: 'running', source: 'creation', stage: '正在制作' },
  ])
  assert.deepEqual(sorted.map((p) => p.id), ['c', 'b', 'a'])
})
