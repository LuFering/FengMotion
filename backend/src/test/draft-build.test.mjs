import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { checkDraft } from '../../remotion/check-draft.mjs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveNodeModules } from '../../remotion/render-shared.mjs'

async function fixture(t) {
  const parent = await mkdtemp(path.join(tmpdir(), 'draft-check-'))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = path.join(parent, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'film.config.json'), '{"kit":"v2"}')
  const check = async (code) => {
    await writeFile(path.join(root, 'src/index.tsx'), code)
    return checkDraft(root, 'src/index.tsx', 'Main')
  }
  return { root, check }
}

const entry = `import {registerRoot, Composition} from 'remotion'
registerRoot(() => <Composition id="Main" component={() => null} />)`

test('checks real kit, local imports and target composition without running project code', async t => {
  const { root, check } = await fixture(t)
  await writeFile(path.join(root, 'src/Root.tsx'), `import {Composition} from 'remotion'
    import {CountUp} from '@fengmotion/kit'
    export const Root = () => <Composition id="Main" component={CountUp} />`)
  const code = `import {registerRoot} from 'remotion'
    import {Root} from './Root'
    throw new Error('do not run the project')
    registerRoot(Root)`
  assert.equal((await check(code)).verified, true)
  assert.equal((await check(entry.replace('"Main"', '{getId()}'))).verified, false)
  await assert.rejects(check(entry.replace('"Main"', '"Other"')), /Main/)
  await assert.rejects(check('export const Preview = () => null'), /registerRoot/)
  await assert.rejects(check(code.replace('{Root}', '{Absent as Root}')), /Absent/)
  await assert.rejects(check("import './unknown';" + entry), /unknown/)
  await assert.rejects(check('const broken = <;'), /src\/index.tsx:1/)
})

test('draft imports cannot escape the project via a path or a symlink', async t => {
  const { root, check } = await fixture(t)
  const outside = path.resolve(root, '../private.ts')
  await writeFile(outside, 'export const value = "private"')
  await symlink(outside, path.join(root, 'src/link.ts'))
  for (const target of ['../../private', './link', outside]) {
    await assert.rejects(check(`import '${target}';` + entry), error =>
      /项目范围/.test(error.message) && !error.message.includes(root))
  }
})

test('only confirmed project diagnostics exit with code 2, checker failures do not', async t => {
  const { root } = await fixture(t)
  const script = fileURLToPath(new URL('../../remotion/check-draft.mjs', import.meta.url))
  const run = cwd => spawnSync(process.execPath, [script, cwd, 'src/index.tsx', 'Main'], {encoding: 'utf8'})
  await writeFile(path.join(root, 'src/index.tsx'), 'const invalid = <;')
  const broken = run(root)
  assert.equal(broken.status, 2)
  assert.match(broken.stdout, /src\/index.tsx:1/)
  await writeFile(path.join(root, 'src/piece.ts'), 'export const value = true')
  for (const source of ["import './missing';" + entry, "import {absent} from './piece'; console.log(absent);" + entry,
    entry.replace('"Main"', '"Wrong"'), 'export const View = () => null']) {
    await writeFile(path.join(root, 'src/index.tsx'), source)
    assert.equal(run(root).status, 2)
  }
  assert.equal(run(path.join(root, 'missing-workspace')).status, 1)
})

test('a partial shared runtime does not turn an ordinary remotion import into a draft error', async t => {
  const { root } = await fixture(t)
  const script = fileURLToPath(new URL('../../remotion/check-draft.mjs', import.meta.url))
  const shared = resolveNodeModules(path.dirname(script))
  const partial = path.resolve(root, '../node_modules')
  await mkdir(path.join(partial, '@babel'), {recursive: true})
  for (const dep of ['esbuild', '@babel/parser']) {
    await symlink(path.join(shared, dep), path.join(partial, dep), 'junction')
  }
  await writeFile(path.join(root, 'src/index.tsx'), entry)
  const result = spawnSync(process.execPath, [script, root, 'src/index.tsx', 'Main'], {
    encoding: 'utf8', env: {...process.env, FENGMOTION_NODE_MODULES: partial, NODE_PATH: ''},
  })
  assert.equal(result.status, 1, result.stdout)
})
