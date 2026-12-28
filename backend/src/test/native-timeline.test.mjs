import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtemp, mkdir, readFile, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {parseNativeTimeline, resolveNativeTimeline, nativeTimelineRows} from '../../remotion/kit/v2/native-timeline.ts'
import {resolveNodeModules} from '../../remotion/render-shared.mjs'

const metadata = {schemaVersion: 1, timeUnit: 'seconds', durationSeconds: 2, tracks: [
  {id: 'shots', name: '场景', clips: [
    {id: 'one', name: '第一段', kind: 'shape', start: 0, duration: .75},
    {id: 'two', name: '第二段', kind: 'shape', start: .75, duration: 1.25},
  ]},
  {id: 'captions', name: '字幕', clips: [{id: 'line', name: '你好', kind: 'text', start: .25, duration: 1}]},
]}
test('native metadata preserves authored grouping, text kind and exact frame ranges', () => {
  const parsed = parseNativeTimeline(metadata, 2, 12)
  assert.deepEqual(parsed, metadata)
  const rows = nativeTimelineRows(parsed, 'native/movie/index.html', 24, 12)
  assert.deepEqual(rows.map(r => [r.displayName, r.from, r.duration, r.fmNativeKind]), [
    ['第一段', 0, 9, 'shape'], ['第二段', 9, 15, 'shape'], ['你好', 3, 12, 'text'],
  ])
  assert.equal(rows[2].fmNativeTrack.name, '字幕')
  assert.equal(new Set(rows.map(r => r.id)).size, 3)
})
test('missing metadata creates a full native picture; invalid or mismatched metadata is rejected', () => {
  assert.equal(parseNativeTimeline(undefined, 2, 12), null)
  assert.equal(nativeTimelineRows(null, 'x', 24, 12)[0].duration, 24)
  for (const change of [{timeUnit: 'milliseconds'}, {durationSeconds: 4}, {tracks: []}]) {
    assert.throws(() => parseNativeTimeline({...metadata, ...change}, 2, 12), /元数据无效/)
  }
  const bad = structuredClone(metadata)
  bad.tracks[0].clips[1].start = .5
  assert.throws(() => parseNativeTimeline(bad, 2, 12), /元数据无效/)
  bad.tracks[0].clips[1].start = .75
  bad.tracks[0].clips[1].id = 'one'
  assert.throws(() => parseNativeTimeline(bad, 2, 12), /元数据无效/)
})

test('resolveNativeTimeline normalizes common shorthand and falls back cleanly on invalid metadata', () => {
  const shorthand = {
    duration: 250.066667,
    tracks: [
      {name: '已制作：原开场与街角连续表演', clips: [
        {id: 'S01', start: 0, end: 18.6, label: 'S01'},
        {id: 'S02', start: 18.6, end: 28.45, label: 'S02'},
      ]},
      {name: '后续构图', clips: [
        {id: 'S08', start: 74.0, end: 250.066667, label: 'S08'},
      ]},
    ],
  }
  const ok = resolveNativeTimeline(shorthand, 7502 / 30, 30)
  assert.equal(ok.warning, null)
  assert.ok(ok.timeline)
  assert.equal(ok.timeline.tracks.length, 2)
  assert.equal(ok.timeline.tracks[0].id, 'track-1')
  assert.equal(ok.timeline.tracks[0].clips[0].name, 'S01')
  assert.equal(ok.timeline.tracks[0].clips[0].kind, 'shape')
  assert.ok(Math.abs(ok.timeline.tracks[0].clips[0].duration - 18.6) < 0.0001)

  const invalid = resolveNativeTimeline({timeUnit: 'milliseconds', tracks: []}, 2, 12)
  assert.equal(invalid.timeline, null)
  assert.match(invalid.warning ?? '', /元数据无效/)
})

/**
 * Remotion's default SequenceManager context throws "not initialized", so NativeFilm must only register
 * where a collector exists. Verified statically (no bundle) and with a real esbuild+SSR probe when available.
 */
test('NativeFilm registers native ranges only through a real sequence collector', async (t) => {
  const kit = fileURLToPath(new URL('../../remotion/kit/v2/', import.meta.url))
  const source = await readFile(path.join(kit, 'NativeFilm.tsx'), 'utf8')
  assert.match(source, /typeof manager\?\.registerSequence !== 'function'\) return/)
  assert.match(source, /if \(!timelineEnabled/)
  assert.doesNotMatch(source, /isStudio/)
  let nodeModules
  try { nodeModules = resolveNodeModules(fileURLToPath(new URL('../../remotion/', import.meta.url))) } catch { return t.skip('shared node_modules unavailable') }
  const {loadFrom} = await import('../../remotion/render-shared.mjs')
  const {build} = await loadFrom(nodeModules, 'esbuild')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fm-native-guard-'))
  const probe = path.join(directory, 'probe.tsx')
  await writeFile(probe, `import {renderToString} from ${JSON.stringify(path.join(nodeModules, 'react-dom/server.browser.js'))}
import React from 'react'
import {Internals} from 'remotion'
import {NativeFilm} from ${JSON.stringify(path.join(kit, 'NativeFilm.tsx'))}
const memory = new Map()
globalThis.localStorage = {getItem: (key) => memory.has(key) ? memory.get(key) : null, setItem: (key, value) => memory.set(key, String(value)), removeItem: (key) => memory.delete(key)}
const metadata = {id: 'probe', durationInFrames: 8, fps: 4, width: 320, height: 180, defaultProps: {}, props: {}, defaultCodec: 'h264'}
const config = (element) => React.createElement(Internals.CompositionManagerProvider, {initialCanvasContent: {type: 'composition', compositionId: 'probe'}, onlyRenderComposition: null, currentCompositionMetadata: metadata, initialCompositions: [metadata], children: null},
  React.createElement(Internals.RemotionRootContexts, {frameState: null, audioEnabled: false, videoEnabled: false, logLevel: 'error', numberOfAudioTags: 0, audioLatencyHint: 'playback', previewSampleRate: 48000, _experimentalKeepAudioContextAlive: false},
    React.createElement(Internals.RenderAssetManagerProvider, {collectAssets: null},
      React.createElement(Internals.CanUseRemotionHooksProvider, {children: element}))))
const providers = (enabled, manager, element) => config(React.createElement(Internals.SequenceManager.Provider, {value: manager ?? recorder},
  React.createElement(Internals.SequenceRegistrationContext.Provider, {value: enabled},
    React.createElement(Internals.SequenceContext.Provider, {value: {id: 'probe', absoluteFrom: 0, cumulatedFrom: 0, cumulatedNegativeFrom: 0, relativeFrom: 0, parentFrom: 0, durationInFrames: 8, width: 320, height: 180, premounting: false, postmounting: false, premountDisplay: null, postmountDisplay: null}}, element))))
const calls = []
const recorder = {sequences: [], registerSequence: (row) => calls.push('register:' + row.id), unregisterSequence: (id) => calls.push('unregister:' + id)}
const run = (enabled, manager) => {
  calls.length = 0
  try { renderToString(providers(enabled, manager, React.createElement(NativeFilm, {src: 'native/fixture/index.html', handler: 'renderAt', timeUnit: 'seconds'}))); return {calls: [...calls], error: null} }
  catch (error) { return {calls: [...calls], error: String(error.message)} }
}
export const results = {
  uncollected: run(false, {registerSequence: () => { throw new Error('SequenceManagerContext not initialized') }, unregisterSequence: () => {}}),
  collected: run(true),
}
`)
  const outfile = path.join(directory, 'probe.cjs')
  await build({entryPoints: [probe], bundle: true, platform: 'node', format: 'cjs', outfile, jsx: 'automatic', nodePaths: [nodeModules],
    alias: {'remotion': path.join(nodeModules, 'remotion/dist/esm/index.mjs')}, define: {'process.env.NODE_ENV': '"production"'}, logLevel: 'silent'})
  const {results} = await import(pathToFileURL(outfile).href)
  // The bundled Remotion runtime keeps native/detached handles alive; stop this test file's process explicitly
  // once assertions settle so `node --test` does not wait on them.
  t.after(() => setImmediate(() => process.exit(process.exitCode ?? 0)))
  // The throwing default manager must never be touched; an active collector must receive the native range.
  // SSR runs no layout effects, so only synchronization-time behaviour is asserted here;
  // the real register/unregister lifecycle is covered by the Chromium render suite.
  assert.deepEqual(results.uncollected.calls, [], 'no collector => never call the throwing default manager')
  assert.equal(results.uncollected.error, null)
  assert.equal(results.collected.error, null)
})
