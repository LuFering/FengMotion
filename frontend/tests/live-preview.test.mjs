import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const babel = require('@babel/core')
const annotateSource = (await import('../live-preview/annotate.mjs')).default

let server, live, groups, changes
before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  live = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  groups = await server.ssrLoadModule('/src/features/workbench/model/timelineGroups.ts')
  changes = await server.ssrLoadModule('/src/features/workbench/model/layerChanges.ts')
})
after(async () => { await server?.close() })

const annotate = (code, filename = '/proj/src/Coffee.tsx') => babel.transformSync(code, {
  filename, babelrc: false, configFile: false,
  parserOpts: { plugins: ['jsx', 'typescript'] },
  plugins: [[annotateSource, { root: '/proj' }]],
}).code

test('every JSX element gets its source position, relative to the project root', () => {
  const out = annotate('const A = () => <div>\n  <Chars text="hi" />\n</div>')
  assert.match(out, /<div data-fm-src="src\/Coffee\.tsx:1:17">/)
  assert.match(out, /<Chars text="hi" data-fm-src="src\/Coffee\.tsx:2:3" \/>/)
})

test('fragments are left alone and existing annotations are not duplicated', () => {
  const out = annotate('const A = () => <><React.Fragment><span data-fm-src="x" /></React.Fragment></>')
  assert.doesNotMatch(out, /Fragment data-fm-src/)
  assert.equal(out.match(/data-fm-src/g).length, 1)
})

test('live tracks follow the render-time rules: scene layers by depth, media by type, elements by category and split when they overlap', () => {
  const tracks = live.liveTracks([
    { id: 'b', parent: null, name: 'BarChart', type: 'sequence', from: 90, duration: 240 },
    { id: 'a', parent: null, name: 'Hook', type: 'sequence', from: 0, duration: 90 },
    { id: 'n', parent: 'b', name: 'Inner', type: 'sequence', from: 10, duration: 20 },
    { id: 'm', parent: null, name: 'Music', type: 'audio', from: 0, duration: 900 },
    { id: 'z', parent: null, name: 'Empty', type: 'sequence', from: 10, duration: 0 },
  ], 30, [
    { key: 'src/A.tsx:1:1', src: 'src/A.tsx:1:1', name: '标题', kind: 'text', ranges: [[0, 60]] },
    { key: 'src/A.tsx:2:1', src: 'src/A.tsx:2:1', name: '副标题', kind: 'text', ranges: [[30, 90]] },
  ])
  assert.deepEqual(tracks.map((t) => t.name), ['场景层 1', '场景层 2', '文字 1', '文字 2', '音频'])
  assert.deepEqual(tracks.map((t) => t.category), ['scene', 'scene', 'text', 'text', 'audio'])
  assert.equal(tracks[2].clips[0].src, 'src/A.tsx:1:1')
  assert.deepEqual(tracks[0].clips.map((c) => [c.name, c.start, c.duration]), [['Hook', 0, 3], ['BarChart', 3, 8]])
  assert.equal(tracks[1].clips[0].name, 'Inner')
  assert.deepEqual(tracks[2].clips.map((c) => c.name), ['标题'])
  assert.deepEqual(tracks[3].clips.map((c) => c.name), ['副标题'])
  assert.equal(tracks[4].clips[0].kind, 'audio')
  const hit = live.layerClipFor(tracks, [null, 'src/A.tsx:2:1'], 2)
  assert.equal(hit.trackId, tracks[3].id)
  assert.equal(live.layerClipFor(tracks, ['src/A.tsx:2:1'], 5), null)
})

const clip = (id, start, duration, extra = {}) => ({ id, name: id, kind: 'shape', start, duration, ...extra })

test('实时场景可在元素采集前按源码定位，纯音频永不拿媒体 URL 做源码位置', () => {
  const src = 'src/Main.tsx:7:3'
  const rows = [
    { id: 'scene', name: '卡片', type: 'sequence', parent: null, from: 10, duration: 20, src },
    { id: 'voice', name: '朗读', type: 'audio', parent: null, from: 0, duration: 90, src: '/public/audio.wav' },
  ]
  const tracks = live.liveTracks(rows, 30)
  assert.equal(tracks[0].clips[0].src, src)
  assert.equal(tracks[1].clips[0].src, undefined)
  const hit = live.layerClipFor(tracks, [null, src], .5)
  assert.equal(hit.trackId, tracks[0].id)
  assert.equal(live.layerClipFor(tracks, [src], 1), null)
  const label = 'src/Main.tsx:8:4'
  const complete = live.liveTracks(rows, 30, [{ key: label, src: label, name: 'Title', kind: 'text', ranges: [[12, 24]] }])
  assert.equal(live.layerClipFor(complete, [label, src], .5).clipId, `el:${label}@12`)
})

test('a primary sequence must continuously cover the actual film and have an unambiguous identity', () => {
  const main = { id: 'seq', name: '场景 · 主序列', clips: [clip('first', 0, 4), clip('next', 4, 5.2)] }
  const overlay = { id: 'overlay', name: '场景 · 叠化', clips: [clip('transition', 0, 0.8)] }
  assert.equal(groups.primarySequence([overlay, main], 9.2), main)
  assert.equal(groups.primarySequence([main], 9), null)
  assert.equal(groups.primarySequence([overlay], 9.2), null)
  assert.equal(groups.primarySequence([{ ...main, name: '字幕' }], 9.2), null)
  assert.equal(groups.primarySequence([{ ...main, clips: [clip('first', 0, 5), clip('next', 4, 5.2)] }], 9.2), null)
  assert.equal(groups.primarySequence([{ ...main, name: '场景一' }, { ...main, name: '场景二' }], 9.2), null)
  assert.equal(groups.sceneIndexAt(main, 0), 0)
  assert.equal(groups.sceneIndexAt(main, 4), 1)
  assert.equal(groups.sceneIndexAt(main, 9.2), 1)
  assert.equal(groups.sceneIndexAt(null, 0), -1)
  assert.deepEqual(groups.cutPoints([main], 9.2), [0, 4, 9.2])
})

test('native authored ranges keep separate track identities and subtitle semantics', () => {
  const tracks = live.liveTracks([
    {id: 'native-shot', parent: null, name: '打开项目', type: 'sequence', from: 0, duration: 90,
      fmNativeTrack: {id: 'native-shots', name: '场景'}, fmNativeKind: 'shape'},
    {id: 'native-sub', parent: null, name: '一句话做视频', type: 'sequence', from: 30, duration: 30,
      fmNativeTrack: {id: 'native-subtitles', name: '字幕'}, fmNativeKind: 'text'},
  ], 30)
  assert.deepEqual(tracks.map(t => [t.name, t.category]), [['场景', 'scene'], ['字幕', 'text']])
  assert.equal(tracks[1].clips[0].kind, 'text')
  assert.deepEqual([tracks[1].clips[0].start, tracks[1].clips[0].duration], [1, 1])
})

test('tracks group into category drawers; busy categories start collapsed, scenes stay open', () => {
  const tracks = [
    { id: 's1', name: '场景层 1', category: 'scene', clips: [clip('Hook', 0, 3)] },
    { id: 's2', name: '场景层 2', category: 'scene', clips: [clip('In', 0, 1)] },
    { id: 's3', name: '场景层 3', category: 'scene', clips: [clip('Deep', 0, 1)] },
    { id: 't1', name: '文字 1', category: 'text', clips: [clip('a', 0, 1, { src: 'A:1:1' }), clip('a2', 2, 1, { src: 'A:1:1' })] },
    { id: 't2', name: '文字 2', category: 'text', clips: [clip('b', 0, 1, { src: 'A:2:1' })] },
    { id: 't3', name: '文字 3', category: 'text', clips: [clip('c', 0, 1, { src: 'A:3:1' })] },
    { id: 'm', name: '背景音乐', clips: [clip('m', 0, 9)] },
  ]
  const g = groups.groupTracks(tracks)
  assert.deepEqual(g.map((x) => [x.category, x.tracks.length, x.count]), [['scene', 3, 3], ['text', 3, 3], ['audio', 1, 1]])
  assert.equal(groups.defaultCollapsed(g[0]), false)
  assert.equal(groups.defaultCollapsed(g[1]), true)
  assert.equal(groups.categoryOf({ id: 'x', name: '成片', clips: [] }), 'scene')
  const bins = groups.densityBins(g[1], 0, 4, 4)
  assert.deepEqual(bins, [3, 0, 1, 0])
  /* 这一刻同时有几个：取最晚出现的；没有就取最近的 */
  assert.equal(groups.prominentClipAt(g[1], 2.5).clip.id, 'a2')
  assert.equal(groups.prominentClipAt(g[1], 1.6).clip.id, 'a2')
})

test('track-local IDs and identical names keep all 15 clips distinct in drawers and span picks', () => {
  const tracks = [0, 2, 4].map((offset) => ({
    id: `row:${offset}`, name: '图形',
    clips: Array.from({ length: 5 }, (_, index) => clip(`item:${offset + index}`, index, 1, { name: '圆形' })),
  }))
  assert.equal(groups.groupTracks(tracks)[0].count, 15)
  const all = groups.elementsInSpan(tracks, { start: 0, end: 5 })
  assert.equal(all.length, 15)
  assert.equal(new Set(all.map((element) => element.key)).size, 15)
  const picks = groups.elementsInSpan(tracks, { start: 2, end: 3 })
  assert.equal(picks.length, tracks.length)
  for (const [index, track] of tracks.entries()) {
    assert.equal(picks[index].track, track)
    assert.equal(picks[index].clip, track.clips[2])
  }
})

test('shared sources merge within a category and pick the earliest overlapping occurrence', () => {
  const src = 'src/A.tsx:1:1'
  const tracks = [
    { id: 'later', name: '文字', clips: [clip('later', 4, 2, { src })] },
    { id: 'earlier', name: '文字', clips: [clip('earlier', 1, 2, { src })] },
    { id: 'other', name: '背景', clips: [clip('other', 1, 2, { src })] },
  ]
  assert.deepEqual(groups.groupTracks(tracks).map((group) => group.count), [1, 1])
  const elements = groups.elementsInSpan(tracks, { start: 2, end: 5 })
  assert.deepEqual(elements.map(({ name, start, end }) => [name, start, end]), [['earlier', 1, 6], ['other', 1, 3]])
  assert.equal(elements[0].track, tracks[1])
  assert.equal(elements[0].clip, tracks[1].clips[0])
  const [later] = groups.elementsInSpan(tracks, { start: 3, end: 5 })
  assert.equal(later.clip, tracks[0].clips[0])
})

test('cut points, snapping, search and the elements inside a time span', () => {
  const tracks = [
    { id: 's', name: '场景层 1', category: 'scene', clips: [clip('Hook', 0, 3), clip('Bar', 3, 5)] },
    { id: 't', name: '文字 1', category: 'text', clips: [clip('Chars', 1, 1.5, { src: 'src/C.tsx:4:2', text: '单份浓缩 64mg' }), clip('Chars', 4, 1, { src: 'src/C.tsx:4:2', text: '单份浓缩 64mg' })] },
  ]
  const pts = groups.cutPoints(tracks, 8)
  assert.deepEqual(pts, [0, 1, 2.5, 3, 4, 5, 8])
  assert.equal(groups.adjacentCut(pts, 3, 1), 4)
  assert.equal(groups.adjacentCut(pts, 3, -1), 2.5)
  assert.equal(groups.adjacentCut(pts, 8, 1), null)
  assert.equal(groups.snapTo(pts, 2.93, 0.1), 3)
  assert.equal(groups.snapTo(pts, 2.7, 0.1), 2.7)
  assert.deepEqual(groups.searchClips(tracks, '浓缩').map((h) => h.clip.start), [1, 4])
  assert.deepEqual(groups.searchClips(tracks, 'c.tsx 64').length, 2)
  assert.equal(groups.searchClips(tracks, '   ').length, 0)
  const inSpan = groups.elementsInSpan(tracks, { start: 2, end: 4.5 })
  assert.deepEqual(inSpan.map((e) => [e.category, e.name]), [['scene', 'Hook'], ['scene', 'Bar'], ['text', 'Chars']])
  assert.equal(inSpan[2].start, 1)
  assert.equal(inSpan[2].end, 5)
})

test('change marks survive source positions shifting, and catch real edits', () => {
  const item = (key, name, ranges, extra = {}) => ({ key, src: key, name, kind: 'text', ranges, ...extra })
  const before = [item('A:10:1', '标题', [[0, 30]], { text: '咖啡' }), item('A:20:1', '标签', [[30, 60]], { text: '64mg' })]
  /* AI 在上面插了 3 行：位置全变，内容没变 → 什么都不标 */
  const shifted = [item('A:13:1', '标题', [[0, 30]], { text: '咖啡' }), item('A:23:1', '标签', [[30, 60]], { text: '64mg' })]
  assert.deepEqual([...changes.diffLayers(before, shifted, new Set())], [])
  /* 改了文字、挪了时间、新加了元素 → 都标出来 */
  const edited = [item('A:10:1', '标题', [[0, 30]], { text: '茶' }), item('A:20:1', '标签', [[40, 60]], { text: '64mg' }), item('A:30:1', '新', [[0, 9]])]
  assert.deepEqual([...changes.diffLayers(before, edited, new Set())].sort(), ['A:10:1', 'A:20:1', 'A:30:1'])
  /* 标过的跟着元素走到新位置 */
  assert.deepEqual([...changes.diffLayers(before, shifted, new Set(['A:20:1']))], ['A:23:1'])
})

test('命名的同时叠层按真实名称区分，其他分组插入不改变已有轨道编号', () => {
  const rows = ['夜空', '标题'].map(name => ({ id: name, parent: null, name, type: 'sequence', from: 0, duration: 60 }))
  const before = live.liveTracks(rows, 30)
  const after = live.liveTracks([...rows, { id: 'one', name: '文字', from: 0, duration: 20, type: 'sequence', fmNativeTrack: { id: 'words', name: '字幕' }, fmNativeKind: 'text' }], 30)
  assert.deepEqual(before.map(t => t.name), ['夜空', '标题'])
  assert.equal(after.find(t => t.name === '标题').id, before[1].id)
})

test('实时预览重新挂载后可恢复片段引用，同名同时间的两条轨道仍能区分', () => {
  const mount = prefix => live.liveTracks([0, 1].map(i => ({
    id: prefix + i, parent: null, name: '主标题', type: 'sequence', from: 0, duration: 60,
  })), 30)
  const first = mount('old-')
  assert.deepEqual(first, mount('new-'))
  assert.notEqual(first[0].id, first[1].id)
  assert.notEqual(first[0].clips[0].id, first[1].clips[0].id)
})

test('不同父级下的同组同名重叠子片段按「父名 · 片段名」区分，注册顺序变化或一侧卸载均不漂移引用身份', () => {
  const build = (prefix, reverse = false) => {
    const rows = [
      { id: `${prefix}obs`, parent: null, name: '观测', type: 'sequence', from: 4, duration: 16 },
      { id: `${prefix}left`, parent: `${prefix}obs`, name: '左区', type: 'sequence', from: 6, duration: 12 },
      { id: `${prefix}right`, parent: `${prefix}obs`, name: '右区', type: 'sequence', from: 6, duration: 12 },
      { id: `${prefix}m-left`, parent: `${prefix}left`, name: '标记', type: 'sequence', from: 8, duration: 10 },
      { id: `${prefix}m-right`, parent: `${prefix}right`, name: '标记', type: 'sequence', from: 8, duration: 10 },
    ]
    return live.liveTracks(reverse ? [...rows].reverse() : rows, 12)
  }
  const first = build('a-')
  const remounted = build('b-', true)
  assert.deepEqual(remounted, first)
  const markers = first.flatMap((t) => t.clips.filter((c) => c.name.includes('标记')).map((c) => ({ trackId: t.id, trackName: t.name, clipId: c.id, clipName: c.name, start: c.start, duration: c.duration })))
  assert.equal(markers.length, 2)
  assert.deepEqual(markers.map((m) => m.clipName).sort(), ['右区 · 标记', '左区 · 标记'])
  assert.deepEqual(markers.map((m) => m.trackName).sort(), ['右区 · 标记', '左区 · 标记'])
  assert.notEqual(markers[0].clipId, markers[1].clipId)
  assert.notEqual(markers[0].trackId, markers[1].trackId)

  // 左区卸载后，右区子片段的引用 ID 仍保持不变（不因左侧缺席被重新编号）
  const onlyRight = live.liveTracks([
    { id: 'c-obs', parent: null, name: '观测', type: 'sequence', from: 4, duration: 16 },
    { id: 'c-right', parent: 'c-obs', name: '右区', type: 'sequence', from: 6, duration: 12 },
    { id: 'c-m-right', parent: 'c-right', name: '标记', type: 'sequence', from: 8, duration: 10 },
  ], 12)
  const rightMarkerBefore = markers.find((m) => m.clipName === '右区 · 标记')
  const rightMarkerAlone = onlyRight.flatMap((t) => t.clips).find((c) => c.name === '标记')
  assert.equal(rightMarkerAlone.id, rightMarkerBefore.clipId)

  // 非重叠的同名不同父级子片段不加父名前缀
  const sequential = live.liveTracks([
    { id: 's-left', parent: null, name: '左区', type: 'sequence', from: 0, duration: 10 },
    { id: 's-right', parent: null, name: '右区', type: 'sequence', from: 10, duration: 10 },
    { id: 's-m1', parent: 's-left', name: '标记', type: 'sequence', from: 0, duration: 10 },
    { id: 's-m2', parent: 's-right', name: '标记', type: 'sequence', from: 10, duration: 10 },
  ], 10)
  const seqMarkers = sequential.find((t) => t.name === '场景层 2').clips
  assert.deepEqual(seqMarkers.map((c) => c.name), ['标记', '标记'])
  assert.notEqual(seqMarkers[0].id, seqMarkers[1].id)
})

test('父子同名与同名同时间父级下的子片段保持独立且稳定的引用身份', () => {
  // 父子孙三级完全同名同时间，子先挂或父先挂结果一致
  const nestedSameName = (prefix, childFirst) => {
    const rows = [
      { id: `${prefix}p`, parent: null, name: '主标题', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}c`, parent: `${prefix}p`, name: '主标题', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}g`, parent: `${prefix}c`, name: '主标题', type: 'sequence', from: 0, duration: 60 },
    ]
    return live.liveTracks(childFirst ? [...rows].reverse() : rows, 30)
  }
  const forward = nestedSameName('old-', false)
  const backward = nestedSameName('new-', true)
  assert.deepEqual(backward, forward)
  assert.deepEqual(forward.map((t) => t.name), ['场景层 1', '场景层 2', '场景层 3'])
  assert.equal(new Set(forward.map((t) => t.id)).size, 3)
  assert.equal(new Set(forward.map((t) => t.clips[0].id)).size, 3)

  // 两条同名同时间父级各自包含同名子片段，即使子级先于父级出现在序列列表里，父级序号也不错位
  const twinParents = (prefix, childrenFirst) => {
    const parents = [
      { id: `${prefix}p0`, parent: null, name: '卡片', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}p1`, parent: null, name: '卡片', type: 'sequence', from: 0, duration: 60 },
    ]
    const children = [
      { id: `${prefix}c1`, parent: `${prefix}p1`, name: '标记', type: 'sequence', from: 10, duration: 20 },
      { id: `${prefix}c0`, parent: `${prefix}p0`, name: '标记', type: 'sequence', from: 10, duration: 20 },
    ]
    return live.liveTracks(childrenFirst ? [...children, ...parents] : [...parents, ...children.reverse()], 30)
  }
  const twinA = twinParents('a-', false)
  const twinB = twinParents('b-', true)
  assert.deepEqual(twinB, twinA)
  const childTracks = twinA.filter((t) => t.id.startsWith('live:场景层 2:'))
  assert.equal(childTracks.length, 2)
  assert.notEqual(childTracks[0].clips[0].id, childTracks[1].clips[0].id)
})

test('liveTracks 防护负起点裁剪、合成时长上限、异常循环父链与深层嵌套 ID 长度', () => {
  const clipped = live.liveTracks([
    { id: 'neg-partial', parent: null, name: '前裁', type: 'sequence', from: -10, duration: 40 },
    { id: 'neg-out', parent: null, name: '全负', type: 'sequence', from: -50, duration: 30 },
    { id: 'tail', parent: null, name: '尾裁', type: 'sequence', from: 80, duration: 40 },
    { id: 'after', parent: null, name: '超尾', type: 'sequence', from: 100, duration: 20 },
  ], 10, [], 100)
  const clips = clipped.flatMap((t) => t.clips)
  assert.deepEqual(clips.map((c) => [c.name, c.start, c.duration]), [['前裁', 0, 3], ['尾裁', 8, 2]])

  // 循环 parent 不死循环，且产出合法轨道
  const cyclic = live.liveTracks([
    { id: 'a', parent: 'b', name: 'A', type: 'sequence', from: 0, duration: 30 },
    { id: 'b', parent: 'a', name: 'B', type: 'sequence', from: 0, duration: 30 },
  ], 30)
  assert.equal(cyclic.length, 2)

  // 极深嵌套 + 长名称 + 控制字符：ID 长度受控且无控制字符，重挂保持一致
  const makeDeep = (prefix) => {
    const rows = []
    for (let i = 0; i < 12; i++) {
      rows.push({
        id: `${prefix}${i}`,
        parent: i === 0 ? null : `${prefix}${i - 1}`,
        name: `深层嵌套场景名称_${i}_${'长'.repeat(20)}\n\t`,
        type: 'sequence',
        from: 0,
        duration: 60,
      })
    }
    return live.liveTracks(rows, 30)
  }
  const deep1 = makeDeep('x-')
  const deep2 = makeDeep('y-')
  assert.deepEqual(deep2, deep1)
  const deepest = deep1.at(-1).clips[0]
  assert.ok(deepest.id.length <= 240, `clipId too long: ${deepest.id.length}`)
  assert.doesNotMatch(deepest.id, /\p{Cc}/u)
  assert.doesNotMatch(deepest.name, /\p{Cc}/u)
})

test('直接父同名时向上取最短可区分可见祖先路径，保留简单情况、无冲突名称与稳定 ID', () => {
  const build = (prefix, reverse = false) => {
    const rows = [
      { id: `${prefix}root`, parent: null, name: '总览', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}left`, parent: `${prefix}root`, name: '左区', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}right`, parent: `${prefix}root`, name: '右区', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}bottom`, parent: `${prefix}root`, name: '底部', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}c-left`, parent: `${prefix}left`, name: '卡片', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}c-right`, parent: `${prefix}right`, name: '卡片', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}c-bottom`, parent: `${prefix}bottom`, name: '弹窗', type: 'sequence', from: 0, duration: 60 },
      { id: `${prefix}t-left`, parent: `${prefix}c-left`, name: '标签', type: 'sequence', from: 10, duration: 20 },
      { id: `${prefix}t-right`, parent: `${prefix}c-right`, name: '标签', type: 'sequence', from: 15, duration: 20 },
      { id: `${prefix}t-bottom`, parent: `${prefix}c-bottom`, name: '标签', type: 'sequence', from: 10, duration: 20 },
      // 同层不同名片段不受影响
      { id: `${prefix}other`, parent: `${prefix}c-left`, name: '说明', type: 'sequence', from: 10, duration: 20 },
    ]
    return live.liveTracks(reverse ? [...rows].reverse() : rows, 30)
  }
  const first = build('a-')
  const reversed = build('b-', true)
  assert.deepEqual(reversed, first)

  const tags = first.flatMap((t) =>
    t.clips.filter((c) => c.name.includes('标签')).map((c) => ({ trackName: t.name, clipId: c.id, clipName: c.name })),
  )
  assert.deepEqual(tags.map((x) => x.clipName).sort(), ['右区 · 卡片 · 标签', '左区 · 卡片 · 标签', '弹窗 · 标签'])
  assert.deepEqual(tags.map((x) => x.trackName).sort(), ['右区 · 卡片 · 标签', '左区 · 卡片 · 标签', '弹窗 · 标签'])
  assert.equal(new Set(tags.map((x) => x.clipId)).size, 3)

  // 更深公共中间层（3 级同父链）仍停在最短可区分祖先，不带更上层公共根
  const deepShared = live.liveTracks([
    { id: 'd-root', parent: null, name: '总览', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-l', parent: 'd-root', name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-r', parent: 'd-root', name: '右区', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-l-box', parent: 'd-l', name: '容器', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-r-box', parent: 'd-r', name: '容器', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-l-card', parent: 'd-l-box', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-r-card', parent: 'd-r-box', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-l-tag', parent: 'd-l-card', name: '标签', type: 'sequence', from: 0, duration: 60 },
    { id: 'd-r-tag', parent: 'd-r-card', name: '标签', type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const deepTags = deepShared.flatMap((t) => t.clips.filter((c) => c.name.includes('标签')).map((c) => c.name)).sort()
  assert.deepEqual(deepTags, ['右区 · 容器 · 卡片 · 标签', '左区 · 容器 · 卡片 · 标签'])

  // 空白名中间祖先被跳过，不产生空段
  const blankMid = live.liveTracks([
    { id: 'b-l', parent: null, name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'b-r', parent: null, name: '右区', type: 'sequence', from: 0, duration: 60 },
    { id: 'b-ml', parent: 'b-l', name: '   ', type: 'sequence', from: 0, duration: 60 },
    { id: 'b-mr', parent: 'b-r', name: '\t', type: 'sequence', from: 0, duration: 60 },
    { id: 'b-tl', parent: 'b-ml', name: '标签', type: 'sequence', from: 0, duration: 60 },
    { id: 'b-tr', parent: 'b-mr', name: '标签', type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const blankMidTags = blankMid.flatMap((t) => t.clips.filter((c) => c.name.includes('标签')).map((c) => c.name)).sort()
  assert.deepEqual(blankMidTags, ['右区 · 标签', '左区 · 标签'])

  // 同层无冲突片段保持原名
  const plain = first.flatMap((t) => t.clips).find((c) => c.name === '说明')
  assert.ok(plain)

  // 只剩右区分支时，名称回退为「标签」，且引用 ID 保持稳定
  const onlyRight = live.liveTracks([
    { id: 'c-root', parent: null, name: '总览', type: 'sequence', from: 0, duration: 60 },
    { id: 'c-right', parent: 'c-root', name: '右区', type: 'sequence', from: 0, duration: 60 },
    { id: 'c-card', parent: 'c-right', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'c-tag', parent: 'c-card', name: '标签', type: 'sequence', from: 15, duration: 20 },
  ], 30)
  const rightBefore = tags.find((x) => x.clipName === '右区 · 卡片 · 标签')
  const rightAlone = onlyRight.flatMap((t) => t.clips).find((c) => c.name === '标签')
  assert.equal(rightAlone.id, rightBefore.clipId)

  // 不重叠的同父名不同祖父子片段不加祖先前缀
  const nonOverlapping = live.liveTracks([
    { id: 'n-l', parent: null, name: '左区', type: 'sequence', from: 0, duration: 20 },
    { id: 'n-r', parent: null, name: '右区', type: 'sequence', from: 20, duration: 20 },
    { id: 'n-cl', parent: 'n-l', name: '卡片', type: 'sequence', from: 0, duration: 20 },
    { id: 'n-cr', parent: 'n-r', name: '卡片', type: 'sequence', from: 20, duration: 20 },
    { id: 'n-tl', parent: 'n-cl', name: '标签', type: 'sequence', from: 0, duration: 20 },
    { id: 'n-tr', parent: 'n-cr', name: '标签', type: 'sequence', from: 20, duration: 20 },
  ], 10)
  const seqTags = nonOverlapping.find((t) => t.name === '场景层 3').clips
  assert.deepEqual(seqTags.map((c) => c.name), ['标签', '标签'])
  assert.notEqual(seqTags[0].id, seqTags[1].id)
})

test('完全同名同帧且祖先也相同时不假造上下文，有异支兄弟时仍停在最短区分层', () => {
  // 纯完全同名同帧同祖先：不加祖先前缀，也不假造序号后缀
  const identical = live.liveTracks([
    { id: 'r', parent: null, name: '总览', type: 'sequence', from: 0, duration: 60 },
    { id: 'l0', parent: 'r', name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'l1', parent: 'r', name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'c0', parent: 'l0', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'c1', parent: 'l1', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 't0', parent: 'c0', name: '标签', type: 'sequence', from: 10, duration: 20 },
    { id: 't1', parent: 'c1', name: '标签', type: 'sequence', from: 10, duration: 20 },
  ], 30)
  const sameTags = identical.flatMap((t) => t.clips.filter((c) => c.name.includes('标签')))
  assert.deepEqual(sameTags.map((c) => c.name), ['标签', '标签'])
  assert.notEqual(sameTags[0].id, sameTags[1].id)

  // 同一父节点实例下的两个同名同帧子片段同样不假造上下文
  const sameParentNode = live.liveTracks([
    { id: 'sp-root', parent: null, name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'sp-card', parent: 'sp-root', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'sp-t0', parent: 'sp-card', name: '标签', type: 'sequence', from: 10, duration: 20 },
    { id: 'sp-t1', parent: 'sp-card', name: '标签', type: 'sequence', from: 10, duration: 20 },
  ], 30)
  const sameParentTags = sameParentNode.flatMap((t) => t.clips.filter((c) => c.name.includes('标签')))
  assert.deepEqual(sameParentTags.map((c) => c.name), ['标签', '标签'])
  assert.notEqual(sameParentTags[0].id, sameParentTags[1].id)

  // 同祖先双胞胎 + 异支兄弟：双胞胎与异支按最短区分层区分（不含公共根「总览」），双胞胎之间不假造序号
  const withDiffPeer = live.liveTracks([
    { id: 'r', parent: null, name: '总览', type: 'sequence', from: 0, duration: 60 },
    { id: 'l0', parent: 'r', name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'l1', parent: 'r', name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'rb', parent: 'r', name: '右区', type: 'sequence', from: 0, duration: 60 },
    { id: 'c0', parent: 'l0', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'c1', parent: 'l1', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'cr', parent: 'rb', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 't0', parent: 'c0', name: '标签', type: 'sequence', from: 10, duration: 20 },
    { id: 't1', parent: 'c1', name: '标签', type: 'sequence', from: 10, duration: 20 },
    { id: 'tr', parent: 'cr', name: '标签', type: 'sequence', from: 10, duration: 20 },
  ], 30)
  const mixedTags = withDiffPeer.flatMap((t) => t.clips.filter((c) => c.name.includes('标签')))
  assert.deepEqual(mixedTags.map((c) => c.name).sort(), ['右区 · 卡片 · 标签', '左区 · 卡片 · 标签', '左区 · 卡片 · 标签'])
  assert.equal(new Set(mixedTags.map((c) => c.id)).size, 3)
})

test('祖先路径超 80 UTF16 时优先保留区分关键层与片段名，仍过长则均分前缀且不切断代理对', () => {
  // 1) 超长共享中间层导致完整路径超 80：优先保留区分关键层与片段名
  const longMid = '公共中间容器卡片'.repeat(9) // 72 chars
  const compactTracks = live.liveTracks([
    { id: 'l', parent: null, name: '左区关键层', type: 'sequence', from: 0, duration: 60 },
    { id: 'r', parent: null, name: '右区关键层', type: 'sequence', from: 0, duration: 60 },
    { id: 'ml', parent: 'l', name: longMid, type: 'sequence', from: 0, duration: 60 },
    { id: 'mr', parent: 'r', name: longMid, type: 'sequence', from: 0, duration: 60 },
    { id: 'tl', parent: 'ml', name: '目标标签', type: 'sequence', from: 0, duration: 60 },
    { id: 'tr', parent: 'mr', name: '目标标签', type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const compactNames = compactTracks.flatMap((t) => t.clips.filter((c) => c.name.includes('目标标签')).map((c) => c.name)).sort()
  assert.deepEqual(compactNames, ['右区关键层 · 目标标签', '左区关键层 · 目标标签'])

  // 2) 多维区分（2x2 网格）+ 超长公共内层：保留全部区分关键层与片段名
  const gridRows = []
  for (const side of ['左区', '右区']) {
    gridRows.push({ id: side, parent: null, name: side, type: 'sequence', from: 0, duration: 60 })
    for (const card of ['卡片A', '卡片B']) {
      const cardId = `${side}-${card}`
      const midId = `${cardId}-mid`
      gridRows.push({ id: cardId, parent: side, name: card, type: 'sequence', from: 0, duration: 60 })
      gridRows.push({ id: midId, parent: cardId, name: longMid, type: 'sequence', from: 0, duration: 60 })
      gridRows.push({ id: `${midId}-tag`, parent: midId, name: '标签', type: 'sequence', from: 0, duration: 60 })
    }
  }
  const gridNames = live.liveTracks(gridRows, 30)
    .flatMap((t) => t.clips.filter((c) => c.name.includes('标签')).map((c) => c.name))
    .sort()
  assert.deepEqual(gridNames, ['右区 · 卡片A · 标签', '右区 · 卡片B · 标签', '左区 · 卡片A · 标签', '左区 · 卡片B · 标签'])

  // 3) 关键层与片段名各自都很长（总长超 80）：均分前缀且严格 <= 80
  const longLeft = `左区_${'甲'.repeat(55)}`
  const longRight = `右区_${'甲'.repeat(55)}`
  const longTag = `标签_${'乙'.repeat(55)}`
  const splitTracks = live.liveTracks([
    { id: 'l', parent: null, name: longLeft, type: 'sequence', from: 0, duration: 60 },
    { id: 'r', parent: null, name: longRight, type: 'sequence', from: 0, duration: 60 },
    { id: 'ml', parent: 'l', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'mr', parent: 'r', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'tl', parent: 'ml', name: longTag, type: 'sequence', from: 0, duration: 60 },
    { id: 'tr', parent: 'mr', name: longTag, type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const splitNames = splitTracks.flatMap((t) => t.clips.filter((c) => c.name.includes(' · 标签_')).map((c) => c.name)).sort()
  assert.equal(splitNames.length, 2)
  for (const name of splitNames) {
    assert.equal(name.length, 80)
    const [head, tail] = name.split(' · ')
    assert.equal(head.length, 39)
    assert.equal(tail.length, 38)
    assert.ok(tail.startsWith('标签_'))
  }
  assert.ok(splitNames[0].startsWith('右区_'))
  assert.ok(splitNames[1].startsWith('左区_'))

  // 4) 短关键层 + 超长片段名：短段全额保留，剩余预算全部分配给长段
  const asymTracks = live.liveTracks([
    { id: 'l', parent: null, name: '左区', type: 'sequence', from: 0, duration: 60 },
    { id: 'r', parent: null, name: '右区', type: 'sequence', from: 0, duration: 60 },
    { id: 'tl', parent: 'l', name: '标'.repeat(80), type: 'sequence', from: 0, duration: 60 },
    { id: 'tr', parent: 'r', name: '标'.repeat(80), type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const asymNames = asymTracks.flatMap((t) => t.clips.filter((c) => c.name.includes(' · ')).map((c) => c.name)).sort()
  assert.deepEqual(asymNames, [`右区 · ${'标'.repeat(75)}`, `左区 · ${'标'.repeat(75)}`])

  // 5) UTF-16 代理对（emoji 与扩展汉字）落在截断边界时不切断代理对
  const emojiTracks = live.liveTracks([
    { id: 'l', parent: null, name: '😀'.repeat(30), type: 'sequence', from: 0, duration: 60 },
    { id: 'r', parent: null, name: `a${'𠮷'.repeat(30)}`, type: 'sequence', from: 0, duration: 60 },
    { id: 'ml', parent: 'l', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'mr', parent: 'r', name: '卡片', type: 'sequence', from: 0, duration: 60 },
    { id: 'tl', parent: 'ml', name: `b${'🚀'.repeat(30)}`, type: 'sequence', from: 0, duration: 60 },
    { id: 'tr', parent: 'mr', name: `b${'🚀'.repeat(30)}`, type: 'sequence', from: 0, duration: 60 },
  ], 30)
  const emojiCards = emojiTracks.flatMap((t) => t.clips.filter((c) => c.name.includes(' · 卡片')).map((c) => ({ trackName: t.name, clipName: c.name })))
  const emojiTags = emojiTracks.flatMap((t) => t.clips.filter((c) => c.name.includes(' · b🚀')).map((c) => ({ trackName: t.name, clipName: c.name })))
  assert.equal(emojiCards.length, 2)
  assert.equal(emojiTags.length, 2)
  for (const { trackName, clipName } of [...emojiCards, ...emojiTags]) {
    assert.ok(clipName.length <= 80, `clipName exceeded 80: ${clipName.length}`)
    assert.ok(trackName.length <= 60, `trackName exceeded 60: ${trackName.length}`)
    assert.equal(clipName.isWellFormed(), true, `lone surrogate in clipName: ${clipName}`)
    assert.equal(trackName.isWellFormed(), true, `lone surrogate in trackName: ${trackName}`)
    const [head, tail] = clipName.split(' · ')
    assert.ok(head.length > 0 && tail.length > 0)
  }
  assert.notEqual(emojiCards[0].clipName, emojiCards[1].clipName)
  assert.notEqual(emojiTags[0].clipName, emojiTags[1].clipName)
})

test('多镜头工作稿保留真实时段与叠放顺序，纯音频容器只占一条音轨', () => {
  const seq = (id, name, from, duration, order) => ({
    id, name, type: 'sequence', parent: null, from, duration, sample: { order, image: id },
  })
  const audio = { peaks: new Float32Array([0.2, 0.7]), duration: 9 }
  const rows = [
    seq('sky', '海面', 0, 270, 0), seq('birds', '海鸟', 0, 270, 2),
    seq('boat', '白帆', 90, 90, 1), seq('tower', '灯塔', 180, 90, 1),
    { ...seq('wrap', '海浪声', 0, 270, 3), sample: { order: 3, singleMedia: 'audio' } },
    { id: 'wav', type: 'audio', parent: 'wrap', from: 0, duration: 270, name: 'surf.wav', sample: { audio } },
  ]
  const tracks = live.liveTracks(rows, 30)
  assert.deepEqual(tracks.map(t => t.clips.map(c => c.name)), [['海鸟'], ['白帆', '灯塔'], ['海面'], ['海浪声']])
  assert.deepEqual(tracks[1].clips.map(c => [c.start, c.duration, c.thumbnail]), [[3, 3, 'boat'], [6, 3, 'tower']])
  assert.equal(tracks[3].category, 'audio')
  assert.equal(tracks[3].clips[0].audio, audio)
  assert.deepEqual(groups.cutPoints(tracks, 9), [0, 3, 6, 9])
  const child = rows.at(-1)
  for (const changed of [
    [...rows.slice(0, -1), { ...child, duration: 210 }],
    [...rows, { ...child, id: 'music' }],
    rows.map(row => row.id === 'wrap' ? { ...row, sample: undefined } : row),
  ]) assert.equal(live.mergeMediaWrappers(changed).length, changed.length)
})

test('成片只复用同项目同指纹的唯一匹配样本，保留成片引用身份与原清单', async () => {
  const { withFilmSamples } = await server.ssrLoadModule('/src/features/workbench/model/trackSamples.ts')
  const row = (id, name, kind = 'shape') => ({ id, name, clips: [{ id, name, kind, start: 0, duration: 3 }] })
  const manifest = { sourceHash: 'v1', origin: 'render-runtime', tracks: [
    row('bg', '背景'), row('sound', '海浪声'), row('fg', '前景'), row('file', 'surf.wav', 'audio'),
  ] }
  const samples = { sourceHash: 'v1', projectId: 'p', tracks: [
    { category: 'scene', clips: [{ ...manifest.tracks[2].clips[0], id: 'live-fg', thumbnail: 'fg.png' }] },
    { category: 'scene', clips: [{ ...manifest.tracks[0].clips[0], thumbnail: 'bg.png' }] },
    { category: 'audio', clips: [{ ...manifest.tracks[1].clips[0], kind: 'audio', mediaName: 'surf.wav' }] },
  ] }
  const result = withFilmSamples(manifest, 'p', samples)
  assert.deepEqual(result.map(t => t.id), ['fg', 'bg', 'file'])
  assert.equal(result[0].clips[0].id, 'fg')
  assert.equal(result[0].clips[0].thumbnail, 'fg.png')
  assert.equal(result[2].clips[0].name, 'surf.wav')
  assert.equal(result[2].clips[0].displayName, '海浪声')
  assert.equal(manifest.tracks.length, 4)
  assert.equal(manifest.tracks[0].clips[0].thumbnail, undefined)
  assert.equal(withFilmSamples(manifest, 'other', samples), manifest.tracks)
  assert.equal(withFilmSamples(manifest, 'p', { ...samples, sourceHash: 'v2' }), manifest.tracks)
  const duplicate = { ...manifest, tracks: [...manifest.tracks, row('other', '背景')] }
  assert.ok(withFilmSamples(duplicate, 'p', samples).filter(t => t.name === '背景').every(t => !t.clips[0].thumbnail))
})

test('具名图片保留原画面层级，透明容器不再额外占一条素材轨', () => {
  const base = { from: 0, duration: 450, parent: null, type: 'sequence' }
  const tracks = live.liveTracks([
    { ...base, id: 'sky', name: '星空', sample: { order: 0 } },
    { ...base, id: 'trees', name: '松林', sample: { order: 1, singleMedia: 'image', image: 'woods' } },
    { ...base, id: 'img', name: 'woods.png', type: 'image', parent: 'trees' },
    { ...base, id: 'snow', name: '风雪', sample: { order: 2 } },
  ], 30)
  assert.deepEqual(tracks.map(t => t.name), ['风雪', '松林', '星空'])
  assert.equal(tracks[1].category, 'scene')
  assert.equal(tracks[1].clips[0].kind, 'image')
  assert.equal(tracks[1].clips[0].thumbnail, 'woods')
})

test('渲染清单同名图片只在每个具名外层均可核对时整组去重', async () => {
  const { withFilmSamples } = await server.ssrLoadModule('/src/features/workbench/model/trackSamples.ts')
  const row = (id, name, kind) => ({ id, name, clips: [{ id, name, kind, start: 0, duration: 15 }] })
  const manifest = { origin: 'render-runtime', sourceHash: 'v', tracks: [
    row('a', '雾', 'shape'), row('b', '山', 'shape'), row('1', '<Img>', 'image'), row('2', '<Img>', 'image'),
  ] }
  const samples = { projectId: 'p', sourceHash: 'v', tracks: ['山', '雾'].map(name => ({
    category: 'scene', clips: [{ name, start: 0, duration: 15, kind: 'image', mediaName: '<Img>', thumbnail: name }],
  })) }
  const result = withFilmSamples(manifest, 'p', samples)
  assert.deepEqual(result.map(t => [t.id, t.clips[0].thumbnail]), [['b', '山'], ['a', '雾']])
  samples.tracks.pop()
  assert.equal(withFilmSamples(manifest, 'p', samples).length, 4)
})
