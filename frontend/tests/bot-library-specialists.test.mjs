import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

let server, assets, referenceReview, workflowReview, promptFirstGraph, buildSourceSkillDefinition
before(async () => {
  server = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  })
  const load = path => server.ssrLoadModule('/src/features/' + path + '.ts')
  assets = await load('assets/model/assetReview')
  referenceReview = (await load('reference/model/referenceReview')).referenceReview
  workflowReview = (await load('workflow/model/workflowReview')).workflowReview
  promptFirstGraph = (await load('workflow/model/workflowTemplates')).promptFirstGraph
  buildSourceSkillDefinition = (await load('workflow/model/sourceSkillDefinition')).buildSourceSkillDefinition
})
after(async () => { await server?.close() })

test('素材整理按真实授权与审核分别分组，收藏不计入标签，收窄本页选择时保留隐藏项', () => {
  const items = [
    { id: 'a', licenseStatus: 'unknown', reviewStatus: 'approved', tags: ['★'] },
    { id: 'b', licenseStatus: 'allowed', reviewStatus: 'needs_review', tags: ['海岸'] },
    { id: 'c', licenseStatus: 'attribution_required', reviewStatus: 'rejected', tags: ['晨光'] },
  ]
  const original = structuredClone(items)
  const results = assets.assetReview(items)
  const matching = reason => results.find(item => item.reason === reason)?.matches
  assert.deepEqual(matching('授权未知'), [items[0]])
  assert.deepEqual(matching('待审核或需复核'), [items[1]])
  assert.deepEqual(matching('需署名'), [items[2]])
  assert.deepEqual(matching('审核未通过'), [items[2]])
  assert.deepEqual(matching('没有标签'), [items[0]])
  const selected = new Set(['a', 'b', 'outside'])
  const next = assets.selectReviewed(items, selected, matching('授权未知'))
  assert.deepEqual(next, new Set(['a', 'outside']))
  assert.deepEqual(selected, new Set(['a', 'b', 'outside']))
  assert.deepEqual(items, original)
})

test('素材整理以已有指纹查重，缺失指纹与同名不足以认定重复', () => {
  const items = [undefined, undefined, '', ' ', 'aaa', 'aaa', 'bbb'].map((contentHash, i) => ({
    id: String(i), name: '同名', contentHash, tags: ['片头'], licenseStatus: 'allowed', reviewStatus: 'none',
  }))
  assert.deepEqual(assets.assetReview(items), [{ reason: '内容指纹重复', matches: items.slice(4, 6) }])
})

test('相同指纹单独成组，选出第二组时不混入第一组，不影响页外选择', () => {
  const items = ['aa', 'bb', 'cc', 'bb', 'aa'].map((contentHash, i) => ({
    id: String(i), contentHash, tags: ['海岸'], licenseStatus: 'allowed', reviewStatus: 'none',
  }))
  const groups = assets.assetReview(items)
  assert.deepEqual(groups.map(({ matches }) => matches.map(m => m.id)), [['0', '4'], ['1', '3']])
  assert.notEqual(groups[0].reason, groups[1].reason)
  assert.deepEqual(assets.selectReviewed(items, new Set(['0', 'outside']), groups[1].matches), new Set(['1', '3', 'outside']))
})

test('参考拉片限制在当前片单，按片序与时间找缺口，未知片长和模型推断不冒充观测', () => {
  const films = [{ id: 'first', durationMs: 3200 }, { id: 'second', durationMs: 0 }, { id: 'empty', durationMs: 1300 }]
  const segment = (id, videoId, start) => ({ id, videoId, start, observation: ' ', suggestion: '用空镜', inference: '跟拍' })
  const segments = [segment('b', 'second', 0), segment('a2', 'first', 1), segment('a1', 'first', 0), segment('x', 'outside', 0)]
  const report = referenceReview(films, segments)
  assert.equal(report.seconds, 4.5)
  assert.equal(report.unknown, 1)
  assert.equal(report.count, 3)
  assert.deepEqual(report.unmarked, [films[2]])
  const partial = referenceReview([{ ...films[2], segmentCount: 1 }], segments)
  assert.equal(partial.incomplete, 1)
  assert.deepEqual(partial.unmarked, [])
  assert.deepEqual(report.observations.map(s => s.id), ['a1', 'a2', 'b'])
  assert.deepEqual(report.suggestions, [])
  assert.deepEqual(referenceReview([films[1]], segments).observations.map(s => s.id), ['b'])
  assert.deepEqual(segments.map(s => s.id), ['b', 'a2', 'a1', 'x'])
})

test('参考拉片定位到另一部还没有片段的影片，不能继承前一部的标注目标', async () => {
  const { useCurrentSegment } = await server.ssrLoadModule('/src/features/reference/hooks/useCurrentSegment.ts')
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  function CurrentTarget() {
    const { current, hasSegment } = useCurrentSegment({
      filmId: 'second', mediaError: null, segmentId: 'old', videos: [{ id: 'first' }, { id: 'second' }],
      segments: [{ id: 'old', videoId: 'first' }],
    })
    return current.videoId + '/' + String(hasSegment) + '/' + current.id
  }
  assert.equal(renderToStaticMarkup(createElement(CurrentTarget)), 'second/false/')
})

test('参考片按时间逐段定位，同一片段的观察与建议缺口只占一行', () => {
  const segment = (id, start, observation, suggestion) => ({ videoId: 'film', id, start, observation, suggestion })
  const later = segment('last', 8.55, '跟拍', ' ')
  const first = segment('first', 2.75, '', '')
  const { gaps } = referenceReview([{ id: 'film' }], [later, segment('both', 1, '慢推', '保留节奏'), first])
  assert.deepEqual(gaps.get('film'), [
    { segment: first, missing: ['观察', '借鉴建议'] }, { segment: later, missing: ['借鉴建议'] },
  ])
})

test('普通工作流检查与执行前校验复用同一输入语义，只读检查保留节点和审片勾选', () => {
  const graph = promptFirstGraph('general')
  const prompt = graph.nodes.find(n => n.type === 'prompt')
  const review = graph.nodes.find(n => n.type === 'review')
  review.params.customChecklist = ['核对地名']
  review.params.checks = { 核对地名: true }
  const original = structuredClone(graph)
  const result = workflowReview(graph)
  assert.equal(result.problems[0].nodeId, prompt.id)
  assert.match(result.checks[0].message, /已勾选 1 \/ /)
  assert.equal(result.checks[0].nodeId, review.id)
  assert.deepEqual(graph, original)
  prompt.params.text = '海岸短片'
  assert.deepEqual(workflowReview(graph).problems, [])
  graph.edges.shift()
  assert.ok(workflowReview(graph).problems.some(p => p.message.includes('缺少')))
})

test('技能步骤检查固定版本与顺序连接，不套用普通工作流端口', () => {
  const steps = ['a', 'b'].map(id => ({ id, title: id, instruction: '核对', outputs: [] }))
  const graph = buildSourceSkillDefinition({ revision: 2, spec: { purpose: 'video', steps } })
  assert.deepEqual(workflowReview(graph, 2).problems, [])
  assert.ok(workflowReview(graph, 3).problems.some(p => p.message.includes('版本')))
  graph.edges = []
  assert.ok(workflowReview(graph, 2).problems.some(p => p.message.includes('顺序连接')))
  assert.equal(workflowReview(graph, 2).problems[0].nodeId, graph.nodes[1].id)
})

test('工作流缺口仅关联同类型可见上游，排除已占用、回路和下游节点，不改图', async () => {
  const { workflowNeighbors } = await server.ssrLoadModule('/src/features/workflow/model/workflowReview.ts')
  const graph = promptFirstGraph('general')
  const id = 'n-review'
  assert.deepEqual(workflowNeighbors(graph, id).map(n => [n.relation, n.nodeId]), [['上游', 'n-create'], ['下游', 'n-delivery']])
  assert.deepEqual(workflowNeighbors(graph, id).map(n => n.note), ['提供渲染记录', '接收看片记录'])
  assert.deepEqual(workflowNeighbors(graph, id, 'render'), [])
  graph.edges = graph.edges.filter(e => e.target !== id)
  graph.nodes.push({ ...graph.nodes[1], id: 'hidden', hidden: true })
  const before = structuredClone(graph)
  const gap = workflowReview(graph).problems.find(item => item.nodeId === id)
  assert.equal(gap.missingInput, 'render')
  assert.deepEqual(workflowNeighbors(graph, id, gap.missingInput).map(n => n.nodeId), ['n-create'])
  assert.equal(workflowNeighbors(graph, id, gap.missingInput)[0].note, '可提供渲染记录 · 未连接')
  assert.deepEqual(graph, before)
})
