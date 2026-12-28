import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { inspectCompositions } from '../../remotion/inspect-bot-compositions.mjs'
import { starterFiles } from '../../remotion/project-starter.mjs'

const inspect = (text, files = {}) => inspectCompositions({ 'src/index.tsx': text, ...files })['src/index.tsx']
const imports = "import { Composition, registerRoot } from 'remotion';"

test('CLI reads a JSON source map and emits only the catalogue without running the project', () => {
  const script = fileURLToPath(new URL('../../remotion/inspect-bot-compositions.mjs', import.meta.url))
  const files = { 'src/index.tsx': imports + 'process.exit(17);registerRoot(() => <Composition id="正片"/>)' }
  const result = spawnSync(process.execPath, [script], { input: JSON.stringify(files), encoding: 'utf8', timeout: 10000 })
  assert.equal(result.status, 0, result.stderr)
  assert.deepEqual(JSON.parse(result.stdout), { 'src/index.tsx': ['正片'] })
})

test('identifies the starter template, inline roots, JSX expressions and real imported aliases', () => {
  const { files } = starterFiles({ composition: 'Trailer-2' })
  assert.deepEqual(inspectCompositions(files)['src/index.tsx'], ['Trailer-2'])
  assert.deepEqual(inspect(imports + "registerRoot(() => <Composition id={'正片'} component={() => <div/>}/>)"), ['正片'])
  assert.deepEqual(inspect(
    "import {registerRoot as start} from 'remotion'; import {MyRoot as R} from './Root'; start(R)", {
      'src/Root.tsx': [
        "import React from 'react'; import {Composition as Film, Folder} from 'remotion'",
        'export function MyRoot() {return <React.Fragment><Folder name="Shots">',
        '<Film id="Intro"/>{/* <Film id="Unused"/> */}<Film id={"Main"}/>',
        '</Folder></React.Fragment>}',
      ].join('\n'),
    }), ['Intro', 'Main'])
})

test('supports default exports, relative directory imports and namespace members', () => {
  const entry = "import * as R from 'remotion';import Root from '../components';R.registerRoot(Root)"
  const component = "import * as R from 'remotion';const Root = () => <R.Composition id='Clip'/>;export default Root"
  assert.deepEqual(inspect(entry, { 'components/index.jsx': component }), ['Clip'])
  assert.deepEqual(inspect(entry, { 'components/index.jsx': component, 'components.tsx': component }), [])
  assert.deepEqual(inspect(entry), [])
})

test('ignores comments, strings, unreferenced JSX, local namesakes and functions that were never invoked', () => {
  const example = [imports, "throw new Error('project code must not execute')",
    "const demo = 'registerRoot(() => <Composition id=\"Sample\"/>)'",
    '// registerRoot(() => <Composition id="Comment"/>)',
    'const Unused = () => <Composition id="Other"/>', 'function saveForLater(){registerRoot(Unused)}',
  ].join('\n')
  assert.equal(inspect(example), undefined)
  assert.deepEqual(inspect(example + '\nregisterRoot(() => <Composition id="Real"/>)'), ['Real'])
  assert.equal(inspect("import {registerRoot, Composition} from './remotion';registerRoot(() => <Composition id='Fake'/>)"), undefined)
  assert.deepEqual(inspect("import {registerRoot} from 'remotion'; const Composition = () => null;registerRoot(() => <Composition id='Fake'/>)"), [])
})

test('never picks a partial list when an id, the root or an import is uncertain', () => {
  for (const expression of ['<Composition id={name}/>', '<Composition id="A" {...props}/>', '<Composition id="A_B"/>',
    '<><Composition id="A"/><Composition id="A"/></>', '<><Composition id="A"/>{show && <Composition id="B"/>}</>',
    '<Composition id="A" id="B"/>', 'flag ? <Composition id="A"/> : <Composition id="B"/>']) {
    assert.deepEqual(inspect(imports + 'registerRoot(() => ' + expression + ')'), [], expression)
  }
  assert.deepEqual(inspect(imports + 'registerRoot(() => <Composition id="Bad"'), [])
  assert.deepEqual(inspect(imports + 'registerRoot(A);registerRoot(B)'), [])
  assert.deepEqual(inspect(imports + 'if (flag) registerRoot(A)'), [])
  assert.deepEqual(inspect(imports + 'registerRoot(() => <Composition id="A"/>);if(flag) registerRoot(B)'), [])
  assert.deepEqual(inspect("import {registerRoot,Composition as movie} from 'remotion';registerRoot(() => <movie id='A'/>)"), [])
  assert.deepEqual(inspect(imports + "import Root from './Missing';registerRoot(Root)"), [])
  assert.deepEqual(inspect(imports + 'registerRoot(({ Composition }) => <Composition id="Shadowed"/>)'), [])
})
