import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import path from 'node:path'
import {test} from 'node:test'
import {loadFrom, resolveNodeModules} from '../../remotion/render-shared.mjs'
import captureSequenceWindow from '../../remotion/sequence-window.mjs'

const modules = resolveNodeModules(path.resolve(import.meta.dirname, '../../remotion'))
const source = await readFile(path.join(modules, 'remotion/dist/esm/index.mjs'), 'utf8')

test('captures declared duration only at the three Remotion registrations', async () => {
  const instrumented = captureSequenceWindow(source)
  const field = / fmDeclaredDuration: [^,]+,/g
  assert.equal(instrumented.match(field)?.length, 3)
  assert.equal(instrumented.replace(field, ''), source)
  const {transform} = await loadFrom(modules, 'esbuild')
  assert.deepEqual((await transform(instrumented, {loader: 'js'})).warnings, [])
})

test('unknown registration layouts retain the original runtime and warn', t => {
  const warn = t.mock.method(console, 'warn', () => {})
  const changed = source.replace('duration: actualDurationInFrames,', 'duration: newDuration,')
  assert.equal(captureSequenceWindow(changed), changed)
  assert.equal(warn.mock.callCount(), 1)
})
