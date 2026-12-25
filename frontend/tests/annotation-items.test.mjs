import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server, change, evaluate, prepareSourceNotes, restore
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  const load = file => server.ssrLoadModule('/src/features/workbench/' + file + '.ts')
  change = (await load('model/annotationItems')).changeAnnotationItem
  evaluate = (await load('services/workbenchTargetEvaluator')).evaluateExecutableLocalTarget
  prepareSourceNotes = (await load('model/sourceNotes')).prepareSourceNotes
  restore = (await load('hooks/modify-target/useTimeRangeTarget')).planDraftTargetRestore
})
after(async () => { await server?.close() })

const source = n => ({ projectId: 'p', baseVersion: 2, sourceHash: 'h', fileHash: 'f',
  src: `src/Scene.tsx:${n}:1`, description: '标题' + n })
const context = { role: 'context', id: 'asset' }
function sources(count = 2) {
  const entries = Array.from({ length: count }, (_, i) => source(i + 1))
  return {
    text: '保留节奏\n' + entries.map((_, i) => `[${i + 1}] 要求${i + 1}`).join('\n'),
    targetSnapshot: { version: 2, scope: 'selection', references: [context], sourceNotes: { entries },
      annotation: { label: '元素', source: entries.at(-1) } },
  }
}
test('删除最后的元素会切回保留的定位，可再次追加或删空，仅保留通用文字', () => {
  const draft = sources()
  const single = change(draft, 1, null)
  assert.deepEqual(single.targetSnapshot.annotation.source, source(1))
  assert.equal(single.text, '保留节奏\n要求1')
  assert.deepEqual(single.targetSnapshot.references, [context])
  assert.equal(prepareSourceNotes(single, source(2), '新要求', true).text, '保留节奏\n[1] 要求1\n[2] 新要求')
  assert.deepEqual(change(single, 0, null), { text: '保留节奏', targetSnapshot: null })
  assert.deepEqual(draft, sources())
})

test('满八处时仍可换第一条，排除自身去重，拒绝其他元素、过期指纹和跨类型', () => {
  const draft = sources(8)
  const result = change(draft, 0, '新要求', { source: { ...source(11), code: '<Title />' } })
  assert.deepEqual(result.targetSnapshot.sourceNotes.entries[0], source(11))
  assert.deepEqual(result.targetSnapshot.annotation.source, source(8))
  assert.equal(result.targetSnapshot.sourceNotes.entries.length, 8)
  assert.deepEqual(change(result, 0, '新要求', { source: source(11) }), result)
  for (const item of [source(2), { ...source(9), fileHash: 'changed' }, { ...source(9), sourceHash: 'changed' },
    { ...source(9), projectId: 'other' }, { ...source(9), baseVersion: 3 }]) {
    assert.throws(() => change(draft, 0, '不要写入', { source: item }))
  }
  assert.throws(() => change(draft, 1, '不混用', { entry: {} }))
  assert.deepEqual(draft, sources(8))
})

test('独立编辑只更新正文，保留原有缩进、空行和单条前缀，再次追加仍能区分要求', () => {
  const draft = sources()
  draft.text = '  通用  \n\n[1] 一\n[2] 二'
  const edit = change(draft, 1, '二改\n多行')
  assert.equal(edit.targetSnapshot, draft.targetSnapshot)
  const single = change(edit, 0, null)
  assert.equal(single.text, '  通用  \n\n二改\n多行')
  assert.equal(change(single, 0, '三').text, '  通用  \n\n三')
  assert.equal(change(single, 0, null).text, '  通用  \n')
})

for (const live of [false, true]) {
  const visualId = live ? 'worktree:p' : 'scene:2'
  const base = { role: 'target', kind: 'preview', source: { projectId: 'p', visualId, revision: 2 } }
  const frame = x => ({ ...base, id: 'frame-' + x, label: '区域', timeSeconds: 1,
    bbox: { x: x / 1000, y: 0, w: 0.2, h: 0.4 },
    capture: { kind: 'region', source: live ? 'live' : 'film', atMs: 1000, frameWidth: 1000, frameHeight: 500,
      region: { x, y: 0, width: 200, height: 200 } } })
  const span = { ...base, id: 'span', timeSeconds: 0.2, endTimeSeconds: 1.8, label: '时间段' }
  const images = { 'frame-40': 'data:image/jpeg;base64,AAAA', 'frame-700': 'data:image/jpeg;base64,BBBB' }
  const draft = { text: '[1] 左\n[2] 减速\n[3] 右', targetSnapshot: { version: 2, scope: 'selection', pinned: true,
    timelineNotes: { sourceHash: 'h', entries: [frame(40), span, frame(700)] }, noteImages: images,
    previewImage: images['frame-700'], references: [frame(700), context], annotation: { label: '右' } } }
  const check = (snapshot, sourceHash = 'h') => evaluate(snapshot.references, live ? null : { id: visualId, revision: 2 },
    { id: 'frame-700', image: 'wrong' }, 2, null, { projectId: 'p', sourceHash, snapshot,
      live: live ? { version: 2, sourceHash, duration: 2, tracks: [] } : null })
  const name = live ? '工作稿' : '成片'
  test(name + '删末项后主引用、剩余截图和单条区域都指向正确目标', () => {
    const two = change(draft, 2, null)
    assert.equal(two.targetSnapshot.previewImage, null)
    assert.deepEqual(two.targetSnapshot.references, [span, context])
    assert.deepEqual(two.targetSnapshot.rangeSpan, { start: 0.2, end: 1.8 })
    assert.equal(check(two.targetSnapshot).status, 'valid_annotations')
    const one = change(two, 1, null).targetSnapshot
    assert.equal(one.rangeSpan, null)
    assert.equal(one.liveRangeHash, undefined)
    assert.equal(one.previewImage, images['frame-40'])
    assert.deepEqual(Object.keys(one.noteImages), ['frame-40'])
    const result = check(one)
    assert.equal(result.status, 'valid_frame')
    assert.equal(result.capture.region.x, 40)
    assert.equal(result.image, images['frame-40'])
    assert.equal(check(one, 'changed').status, 'unsupported_target')
    assert.equal(check({ ...one, noteImages: {} }).status, 'unsupported_target')
    if (live) assert.equal(restore({ snapshot: one, projectId: 'p', viewedPreview: null }).reference.id, 'frame-40')
  })
  test(name + '删除两张截图只剩时间段，重选首项不覆盖末项', () => {
    const one = change(change(draft, 0, null), 1, null).targetSnapshot
    assert.equal(one.noteImages, undefined)
    assert.equal(one.liveRangeHash, live ? 'h' : undefined)
    assert.equal(check(one).status, 'valid_span')
    const replacement = { entry: frame(230), image: 'data:image/jpeg;base64,CCCC', version: 2, sourceHash: 'h' }
    const next = change(draft, 0, '替换', replacement).targetSnapshot
    assert.equal(next.references[0].id, 'frame-700')
    assert.deepEqual(check(next).frames.map(f => [f.index, f.image]), [[1, replacement.image], [3, images['frame-700']]])
    assert.equal(next.noteImages['frame-40'], undefined)
    for (const patch of [{ image: undefined }, { version: 3 }, { sourceHash: 'x' }, { entry: frame(700) }]) {
      assert.throws(() => change(draft, 0, '无效', { ...replacement, ...patch }))
    }
    assert.throws(() => change(draft, 0, '不混用', { source: source(1) }))
  })
}
