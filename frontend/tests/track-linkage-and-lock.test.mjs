import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { createServer } from 'vite'

let server
let liveMod
let lockedMod

before(async () => {
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  liveMod = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  lockedMod = await server.ssrLoadModule('/src/features/workbench/model/lockedTracks.ts')
})

after(async () => {
  await server?.close()
})

test('layerClipFor: 元素轨优先，未命中时按所属 Sequence 的 id / src / name 匹配', () => {
  const tracks = [
    {
      id: 'scene-lila',
      name: '莉拉 · 接过号码、挥手',
      clips: [{ id: 'seq-lila', name: '莉拉 · 接过号码、挥手', kind: 'shape', start: 60, duration: 20, src: 'src/Scene.tsx:22:5' }],
    },
    {
      id: 'el-track',
      name: '标题',
      clips: [{ id: 'el:src/Title.tsx:10:4@60', name: 'Title', kind: 'text', start: 60, duration: 10, src: 'src/Title.tsx:10:4' }],
    },
  ]

  // 元素轨最高优先级
  assert.deepEqual(
    liveMod.layerClipFor(tracks, ['src/Title.tsx:10:4'], 65, { id: 'seq-lila', name: '莉拉 · 接过号码、挥手' }),
    { trackId: 'el-track', clipId: 'el:src/Title.tsx:10:4@60' },
  )

  // 无元素轨命中时按 sequence.id
  assert.deepEqual(
    liveMod.layerClipFor(tracks, ['src/Scene.tsx:15:3'], 65.7, { id: 'seq-lila' }),
    { trackId: 'scene-lila', clipId: 'seq-lila' },
  )

  // clip.id 被 liveTracks 重写为稳定性身份串时，通过 clipSeqIds 映射表按原始 seq.id 精确匹配
  const rewrittenTracks = [
    {
      id: 'live:场景层 1:1',
      name: '场景层 1',
      clips: [{ id: 'seq:["sequence","莉拉 · 接过号码、挥手",1800,600,null,null]:0', name: '莉拉 · 接过号码、挥手', kind: 'shape', start: 60, duration: 20 }],
    },
  ]
  const clipSeqIds = new Map([['seq:["sequence","莉拉 · 接过号码、挥手",1800,600,null,null]:0', 'rm-raw-42']])
  assert.deepEqual(
    liveMod.layerClipFor(rewrittenTracks, [], 65.7, { id: 'rm-raw-42' }, clipSeqIds),
    { trackId: 'live:场景层 1:1', clipId: 'seq:["sequence","莉拉 · 接过号码、挥手",1800,600,null,null]:0' },
  )

  // 按 sequence.src
  assert.deepEqual(
    liveMod.layerClipFor(tracks, [], 65.7, { src: 'src/Scene.tsx:22:5' }),
    { trackId: 'scene-lila', clipId: 'seq-lila' },
  )

  // 按 sequence.name
  assert.deepEqual(
    liveMod.layerClipFor(tracks, [], 65.7, { name: '莉拉 · 接过号码、挥手' }),
    { trackId: 'scene-lila', clipId: 'seq-lila' },
  )

  // 全部不匹配时返回 null
  assert.equal(liveMod.layerClipFor(tracks, ['src/Missing.tsx:1:1'], 12, { name: '不存在' }), null)
})

test('lockedTracks: 切换锁定、查询、生成保护约束与清除', () => {
  const pid = 'test-lock-proj'
  lockedMod.clearLockedTracks(pid)
  assert.deepEqual(lockedMod.getLockedTracks(pid), [])
  assert.equal(lockedMod.lockedTracksConstraint([]), '')

  assert.equal(lockedMod.toggleLockedTrack(pid, { id: 't1', name: '莉拉' }), true)
  assert.equal(lockedMod.isTrackLocked(pid, 't1'), true)
  assert.equal(lockedMod.toggleLockedTrack(pid, { id: 't2', name: '原曲' }), true)
  assert.equal(lockedMod.getLockedTracks(pid).length, 2)

  const guard = lockedMod.lockedTracksConstraint(lockedMod.getLockedTracks(pid))
  assert.match(guard, /「莉拉」/)
  assert.match(guard, /「原曲」/)
  assert.match(guard, /严禁改动/)

  // 再次切换解锁
  assert.equal(lockedMod.toggleLockedTrack(pid, { id: 't1', name: '莉拉' }), false)
  assert.equal(lockedMod.isTrackLocked(pid, 't1'), false)
  assert.equal(lockedMod.getLockedTracks(pid).length, 1)

  lockedMod.clearLockedTracks(pid)
  assert.deepEqual(lockedMod.getLockedTracks(pid), [])
})
