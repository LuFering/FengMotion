import { test } from 'node:test'
import assert from 'node:assert/strict'

import { toSequenceTrack, categoryOf } from '../src/features/workbench/model/projectTracks.ts'

/**
 * 项目当前轨道 → 时间线条目：只做原样转换，不推断结构。
 * 空轨要如实显示为空轨，不能因为空就被当成「没有轨道」或补出内容。
 */
test('project tracks convert to timeline entries without inventing structure', () => {
  const track = toSequenceTrack({
    id: 'captions',
    name: '字幕',
    kind: 'text',
    ordinal: 1,
    origin: 'project',
    clips: [
      { id: 'b', name: '第二句', kind: 'text', startMs: 2000, durationMs: 1500 },
      { id: 'a', name: '第一句', kind: 'text', startMs: 0, durationMs: 2000 },
    ],
  })
  assert.equal(track.id, 'captions')
  assert.equal(track.name, '字幕')
  assert.equal(track.category, 'text')
  assert.deepEqual(track.clips.map((clip) => [clip.id, clip.start, clip.duration]), [
    ['a', 0, 2],
    ['b', 2, 1.5],
  ], '片段按起点排序，毫秒换算成秒')
  assert.equal(track.clips.length, 2, '不补造缺失片段')
})

test('an empty project track stays visibly empty', () => {
  const track = toSequenceTrack({ id: 'picture', name: '画面', kind: 'shape', ordinal: 0, origin: 'project', clips: [] })
  assert.equal(track.clips.length, 0)
  assert.equal(track.category, 'scene')
})

test('track categories follow the same buckets the timeline already uses', () => {
  assert.equal(categoryOf('shape'), 'scene')
  assert.equal(categoryOf('text'), 'text')
  assert.equal(categoryOf('audio'), 'audio')
  assert.equal(categoryOf('image'), 'media')
  assert.equal(categoryOf('video'), 'media')
})
