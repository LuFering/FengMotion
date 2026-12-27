import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTimelineCollector, manifestFromFrames } from '../../remotion/timeline.mjs'

const composition = { id: 'Test', durationInFrames: 20, fps: 10 }
const row = (id, from, duration, parent = null, name = id) => ({ id, name, from, duration, parent, show: true, type: 'sequence' })

test('nested, conditional and structural rows use actual active frames', () => {
  const frames = new Map(Array.from({ length: 20 }, (_, frame) => [frame, [
    row('root', 0, 20, null, '<AbsoluteFill>'), row('start', 0, 10, 'root'), row('end', 10, 10, 'root'),
    ...(frame < 10 ? [row('nested', 3, 3, 'start')] : []),
    ...(frame >= 7 && frame < 9 ? [row('conditional', 0, 20, 'root')] : []),
  ]]))
  const manifest = manifestFromFrames(frames, composition)
  const clips = manifest.tracks.flatMap(track => track.clips)
  assert.equal(clips.length, 4)
  assert.deepEqual(clips.find(clip => clip.name === 'conditional').start, 0.7)
  assert.equal(clips.find(clip => clip.name === 'conditional').duration, 0.2)
  assert.equal(clips.find(clip => clip.name === 'nested').start, 0.3)
  assert.equal(clips.find(clip => clip.name === 'start').start, 0)
})

test('missing or oversized captures produce an explicit full-film fallback', () => {
  const collector = createTimelineCollector()
  assert.equal(collector.manifest(composition).detail, 'limited')
  for (let frame = 0; frame < 20; frame++) collector.onArtifact({ filename: `${collector.prefix}${frame}.json`, frame,
    content: JSON.stringify(Array.from({ length: 61 }, (_, index) => row(`parallel-${index}`, 0, 20))) })
  const fallback = collector.manifest(composition)
  assert.equal(fallback.detail, 'limited')
  assert.equal(fallback.tracks.length, 1)
  assert.equal(fallback.tracks[0].clips[0].duration, 2)
})

test('native metadata keeps track names and text clips separate from outer sequences', () => {
  const frames = new Map(Array.from({length: 20}, (_, f) => [f, [
    {...row('s1', 0, 10), name: '开场', fmNativeTrack: {id: 'movie:shots', name: '场景'}, fmNativeKind: 'shape'},
    {...row('s2', 10, 10), name: '结尾', fmNativeTrack: {id: 'movie:shots', name: '场景'}, fmNativeKind: 'shape'},
    {...row('sub', 3, 5), name: '真实字幕', fmNativeTrack: {id: 'movie:subs', name: '字幕'}, fmNativeKind: 'text'},
  ]]))
  const manifest = manifestFromFrames(frames, composition)
  assert.equal(manifest.origin, 'native-runtime')
  assert.deepEqual(manifest.tracks.map(t => [t.name, t.clips.length]), [['场景', 2], ['字幕', 1]])
  assert.equal(manifest.tracks[1].clips[0].kind, 'text')
})

test('simultaneous named sequences keep distinct, repeatable layer and clip identities', () => {
  const collect = () => manifestFromFrames(new Map(Array.from({length: 20}, (_, frame) => [frame, [
    row('random-' + frame, 0, 20, null, '主标题'), row('bg-' + frame, 0, 20, null, '背景'),
  ]])), composition)
  const manifest = collect()
  assert.deepEqual(manifest.tracks.map(t => t.name).sort(), ['主标题', '背景'].sort())
  assert.deepEqual(collect(), manifest)
  for (const track of manifest.tracks) assert.equal(track.clips[0].duration, 2)
})

const seq = (id, from, duration, parent = null, name = id, trimBefore = 0) =>
  ({...row(id, from, duration, parent, name), trimBefore})
const audioRow = (assetId, name) => ({
  id: 'render-audio-' + assetId, audioSource: assetId, name, type: 'audio',
  from: 0, duration: 20, trimBefore: 0, parent: null, show: true,
})

test('nested sequences clip to ancestor ranges and structural wrappers do not add layers', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    seq('fill', 0, 20, null, '<AbsoluteFill>'),
    seq('scene', 2, 10, 'fill', '场景'),
    seq('inner', 3, 7, 'scene', '内层'),
    seq('leaf', 1, 6, 'inner', '叶子'),
    seq('before', -2, 5, 'scene', '前缀子'),
  ]]))
  const manifest = manifestFromFrames(frames, composition)
  const clips = manifest.tracks.flatMap(track => track.clips)
  assert.deepEqual(clips.map(clip => clip.name).sort(), ['内层', '前缀子', '叶子', '场景'].sort())
  const byName = new Map(clips.map(clip => [clip.name, clip]))
  assert.deepEqual([byName.get('场景').start, byName.get('场景').duration], [0.2, 1])
  assert.deepEqual([byName.get('内层').start, byName.get('内层').duration], [0.5, 0.7])
  assert.deepEqual([byName.get('叶子').start, byName.get('叶子').duration], [0.6, 0.6])
  assert.deepEqual([byName.get('前缀子').start, byName.get('前缀子').duration], [0.2, 0.3])
  assert.equal(manifest.tracks.length, 3)
})

test('trimBefore keeps the displayed start on from while descendants use the shifted clock', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    seq('clip', 5, 10, null, '裁剪片段', 2),
    seq('child', 3, 3, 'clip', '子片段'),
    seq('tail', 8, 2, 'clip', '尾子片段'),
    seq('clip2', 0, 10, null, '父裁剪', 5),
    seq('child2', 6, 2, 'clip2', '晚子片段'),
  ]]))
  const clips = manifestFromFrames(frames, composition).tracks.flatMap(track => track.clips)
  assert.equal(clips.length, 5)
  const byName = new Map(clips.map(clip => [clip.name, clip]))
  assert.deepEqual([byName.get('裁剪片段').start, byName.get('裁剪片段').duration], [0.5, 1])
  assert.deepEqual([byName.get('子片段').start, byName.get('子片段').duration], [0.6, 0.3])
  assert.deepEqual([byName.get('尾子片段').start, byName.get('尾子片段').duration], [1.1, 0.2])
  assert.deepEqual([byName.get('父裁剪').start, byName.get('父裁剪').duration], [0, 1])
  assert.deepEqual([byName.get('晚子片段').start, byName.get('晚子片段').duration], [0.1, 0.2])
})

test('same-name overlapping children of different parents keep parent-qualified names and ids', () => {
  const framesFor = withFrameId => new Map(Array.from({length: 20}, (_, frame) => {
    const tag = withFrameId ? frame : 'fixed'
    return [frame, [
      seq('p1-' + tag, 0, 20, null, '镜头A'), seq('c1-' + tag, 2, 5, 'p1-' + tag, '标题'),
      seq('p2-' + tag, 0, 20, null, '镜头B'), seq('c2-' + tag, 2, 5, 'p2-' + tag, '标题'),
      seq('p3-' + tag, 10, 10, null, '镜头C'), seq('c3-' + tag, 1, 2, 'p3-' + tag, '标题'),
    ]]
  }))
  const manifest = manifestFromFrames(framesFor(false), composition)
  const clips = manifest.tracks.flatMap(track => track.clips)
  assert.deepEqual(clips.filter(clip => clip.name === '标题').map(clip => [clip.start, clip.duration]), [[1.1, 0.2]])
  assert.deepEqual(clips.filter(clip => clip.name.endsWith(' · 标题'))
    .map(clip => [clip.name, clip.start, clip.duration]).sort((a, b) => a[0].localeCompare(b[0])),
  [['镜头A · 标题', 0.2, 0.5], ['镜头B · 标题', 0.2, 0.5]])
  assert.equal(new Set(clips.map(clip => clip.id)).size, clips.length)
  assert.deepEqual(manifestFromFrames(framesFor(true), composition), manifest)
})

test('audio rows with distinct names keep their active frame periods', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    ...(frame < 10 ? [audioRow('a/music.mp3', 'music.mp3')] : []),
    ...(frame >= 5 && frame < 15 ? [audioRow('b/voice.wav', 'voice.wav')] : []),
  ]]))
  const clips = manifestFromFrames(frames, composition).tracks.flatMap(track => track.clips)
    .map(clip => [clip.name, clip.start, clip.duration]).sort((a, b) => a[1] - b[1])
  assert.deepEqual(clips, [['music.mp3', 0, 1], ['voice.wav', 0.5, 1]])
})

test('adjacent same-basename audio assets stay independent clips', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    frame < 10 ? audioRow('morning/voice.mp3', 'voice.mp3') : audioRow('evening/voice.mp3', 'voice.mp3'),
  ]]))
  const clips = manifestFromFrames(frames, composition).tracks.flatMap(track => track.clips)
    .map(clip => [clip.start, clip.duration]).sort((a, b) => a[0] - b[0])
  assert.deepEqual(clips, [[0, 1], [1, 1]])
})

test('one continuous audio source stays together when loop instances remount', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    {...audioRow('voice', 'voice.mp3'), id: 'render-audio-loop-' + frame},
  ]]))
  const clips = manifestFromFrames(frames, composition).tracks.flatMap(track => track.clips)
  assert.deepEqual(clips.map(c => [c.name, c.start, c.duration]), [['voice.mp3', 0, 2]])
})

test('overlapping same-basename audio assets keep their own periods', () => {
  const frames = new Map(Array.from({length: 20}, (_, frame) => [frame, [
    ...(frame < 10 ? [audioRow('z/first.mp3', 'voice.mp3')] : []),
    ...(frame >= 5 && frame < 15 ? [audioRow('a/second.mp3', 'voice.mp3')] : []),
  ]]))
  const clips = manifestFromFrames(frames, composition).tracks.flatMap(track => track.clips)
    .map(clip => [clip.start, clip.duration]).sort((a, b) => a[0] - b[0])
  assert.deepEqual(clips, [[0, 1], [0.5, 1]])
})

test('字幕边界按帧顺序归并，缺失帧与未匹配正文分别统计', () => {
  const collector = createTimelineCollector()
  for (const frame of [5, 1, 0, 2, 4]) {
    const content = JSON.stringify({ expected: 1, matched: frame === 4 ? [] : [0],
      outside: [1, 2, 5].includes(frame) ? [0, 0, -1, 99] : [] })
    collector.onArtifact({ frame, filename: 'fm-caption-' + frame + '.json', content })
  }
  assert.deepEqual(collector.bounds({ durationInFrames: 6 }, 1), {
    measured: 5, incomplete: 1, spans: [{ id: 0, start: 1, end: 3 }, { id: 0, start: 5, end: 6 }],
  })
})
