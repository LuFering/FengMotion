import {test} from 'node:test'
import assert from 'node:assert/strict'
import {canUseLiveFilmstrip, nativeTimelineForWorktree} from '../src/features/workbench/model/nativeTimelineIdentity.ts'
import {parseSequenceManifest} from '../src/features/workbench/model/sequenceManifest.ts'

const manifest = parseSequenceManifest({schemaVersion: 2, origin: 'native-runtime', detail: 'sequences',
  artifactPath: 'renders/v4.mp4', sourceHash: 'hash4', durationSeconds: 45, fps: 30,
  tracks: [{id: 'shots', name: '场景', clips: [{id: 'one', name: '原生分段', kind: 'shape', start: 0, duration: 45}]}]})
const state = {projectId: 'p', sourceHash: 'hash4', dirty: false, operationBusy: false, artifactPath: 'renders/v4.mp4'}
test('recovered native tracks are available only for the exact clean live source and video', () => {
  assert.equal(manifest.origin, 'native-runtime')
  assert.equal(nativeTimelineForWorktree(manifest, state, 'p', 45), manifest)
  for (const change of [{projectId: 'other'}, {sourceHash: 'edited'}, {dirty: true}, {dirty: null},
    {operationBusy: true}, {artifactPath: 'renders/v3.mp4'}]) {
    assert.equal(nativeTimelineForWorktree(manifest, {...state, ...change}, 'p', 45), null)
  }
  assert.equal(nativeTimelineForWorktree({...manifest, origin: 'render-runtime'}, state, 'p', 45), null)
  assert.equal(nativeTimelineForWorktree(manifest, state, 'p', 30), null)
})

test('实时画面只用同项目、同源码、同成片且帧率帧数一致的缩略帧', () => {
  const film = {sourceHash: 'hash4', fps: 30, totalFrames: 1350}
  const live = {fps: 30, durationInFrames: 1350}
  const matches = (tree, meta = film, path = state.artifactPath) => canUseLiveFilmstrip(tree, 'p', path, meta, live)
  assert.equal(matches(state), true)
  for (const change of [{projectId: 'other'}, {sourceHash: 'edited'}, {dirty: true}, {dirty: null},
    {operationBusy: true}, {artifactPath: null}]) assert.equal(matches({...state, ...change}), false)
  for (const change of [{fps: 24}, {totalFrames: 1349}, {sourceHash: undefined}, {totalFrames: null}]) {
    assert.equal(matches(state, {...film, ...change}), false)
  }
  assert.equal(matches(state, film, 'renders/v3.mp4'), false)
  assert.equal(matches(null), false)
  assert.equal(matches(state, null), false)
})
