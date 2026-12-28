import assert from 'node:assert/strict'
import {test} from 'node:test'
import {manifestFromFrames} from '../../remotion/timeline.mjs'

const composition = {id: 'Main', fps: 10, durationInFrames: 20}
const sequence = (id, name, from, duration, parent = null) =>
  ({id, name, parent, type: 'sequence', show: true, from, duration})
function collect(rows) {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, rows]))
  return manifestFromFrames(frames, composition).tracks.flatMap(t => t.clips)
}

test('trimBefore offsets descendants but does not move the visible window of the parent', () => {
  const clips = collect([
    {...sequence('a', '主景', 5, 10), trimBefore: 3},
    sequence('b', '子景', 5, 12, 'a'),
    sequence('c', '文字', 2, 8, 'b'),
  ])
  assert.deepEqual(clips.map(c => [c.name, c.start, c.duration]), [
    ['主景', 0.5, 1], ['子景', 0.7, 0.8], ['文字', 0.9, 0.6],
  ])
})

test('nested simultaneous labels retain their author-provided parent context across mounts', () => {
  const rows = [sequence('root', '观测', 1, 18), ...['左区', '右区'].flatMap(side => [
    sequence(side, side, 2, 13, 'root'),
    sequence(side+'-group', '<AbsoluteFill>', 0, 13, side),
    sequence(side+'-label', '标签', 1, 15, side+'-group'),
  ])]
  const clips = collect(rows)
  const labels = clips.filter(c => c.start === 0.4)
  assert.deepEqual(labels.map(c => c.name).sort(), ['右区 · 标签', '左区 · 标签'])
  assert.notEqual(labels[0].id, labels[1].id)
  assert.deepEqual(collect(rows.reverse()), clips)
})

test('hidden wrappers only affect timing and clip references contain no control characters', () => {
  const rows = [sequence('root', '根', 0, 20), ...['左', '右'].flatMap(side => [
    sequence(side, side + '\t区', 0, 20, 'root'),
    ...(side === '左' ? [{...sequence('hidden', '', 1, 18, side), show: false}] : []),
    sequence(side + '-name', ' 标\n签 ', 1, 10, side === '左' ? 'hidden' : side),
  ])]
  const labels = collect(rows).filter(c => c.name.includes('标'))
  assert.deepEqual(labels.map(c => [c.name, c.start]), [['右 区 · 标 签', 0.1], ['左 区 · 标 签', 0.2]])
})

test('uses the nearest distinguishing ancestor through repeated names, ignoring layout containers', () => {
  const rows = [sequence('root', '观测', 0, 20), ...['左区', '右区'].flatMap(side => [
    sequence(side, side, 1, 15, 'root'),
    sequence(side + '-card', '卡片', 0, 15, side),
    sequence(side + '-layout', '<AbsoluteFill>', 0, 15, side + '-card'),
    sequence(side + '-dot', '标记', 1, 10, side + '-layout'),
  ])]
  const clips = collect(rows)
  assert.deepEqual(clips.filter(c => c.start === 0.2).map(c => c.name).sort(), ['右区 · 卡片 · 标记', '左区 · 卡片 · 标记'])
  assert.deepEqual(collect(rows.reverse()), clips)
})

test('the same registered duration can mean three different ends in a trimmed parent', () => {
  const rows = [{...sequence('p', '裁剪', 4, 16), trimBefore: 2},
    ...[9, 10, null].map((declared, i) => ({
      ...sequence('c'+i, '同名', 7, 9, 'p'), fmDeclaredDuration: declared,
    }))]
  const clips = collect(rows)
  assert.deepEqual(clips.filter(c => c.start === 0.9).map(c => c.duration).sort(), [0.9, 1, 1.1])
  assert.deepEqual(collect(rows.reverse()), clips)
})

test('blank intermediate names add no invented text to qualified paths', () => {
  const clips = collect(['左区', '右区'].flatMap(side => [
    sequence(side, side, 0, 20),
    sequence(side + '-box', '  ', 1, 18, side),
    sequence(side + '-label', '标签', 1, 10, side + '-box'),
  ]))
  assert.deepEqual(clips.filter(c => c.start === 0.2).map(c => c.name).sort(), ['右区 · 标签', '左区 · 标签'])
})
