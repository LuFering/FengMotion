import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cp, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const runtime = path.join(root, 'backend/remotion')
const frontend = path.join(root, 'frontend')
const require = createRequire(path.join(frontend, 'package.json'))
const nodeModules = path.dirname(path.dirname(require.resolve('remotion/package.json')))
const manifest = JSON.parse(await readFile(path.join(runtime, 'kit/v2/library/catalog.json'), 'utf8'))
const list = (directory, sources) => JSON.parse(execFileSync(process.execPath,
  [path.join(directory, 'render-fx-preview.mjs'), '--list', ...(sources ? ['--sources', sources] : [])],
  {encoding: 'utf8', env: {...process.env, FENGMOTION_NODE_MODULES: nodeModules}})).scenes

test('six real parameter components share discoverable catalog and preview identities', async () => {
  assert.equal(manifest.defaults.sourceKind, 'kit')
  assert.equal(manifest.defaults.sourceProject, 'fengmotion-kit-v2')
  assert.equal(manifest.defaults.demo, false)
  assert.equal(manifest.defaults.execType, 'composable')
  const entries = manifest.items
  assert.equal(new Set(entries.map((entry) => entry.id)).size, 6)
  const catalog = list(runtime).filter((scene) => scene.project === manifest.defaults.sourceProject)
  assert.deepEqual(catalog.map((scene) => scene.path), entries.map((entry) => entry.sourcePath))
  for (const entry of entries) {
    const scene = catalog.find((s) => s.path === entry.sourcePath)
    assert.match(scene.fingerprint, /^[a-f0-9]{64}$/)
    assert.equal(entry.preview.module, entry.sourcePath)
    assert.ok(entry.params.length > 0)
    assert.ok(entry.steps.some((s) => s.includes('import {') && s.includes('@fengmotion/kit')))
    const source = await readFile(path.join(runtime, 'kit/v2', entry.sourcePath), 'utf8')
    assert.ok(source.includes(`export const ${entry.preview.exportName}`))
    assert.ok(source.includes(`import {${entry.nameEn}}`), `${entry.id} must execute its real kit component`)
  }
})

test('packaged catalog fingerprints change with kit component, manifest and font content', async () => {
  const temp = await mkdtemp(path.join(os.tmpdir(), 'fx-kit-fingerprint-'))
  try {
    await cp(path.join(runtime, 'kit'), path.join(temp, 'kit'), {recursive: true})
    for (const file of ['render-fx-preview.mjs', 'render-shared.mjs', 'timeline.mjs']) {
      await cp(path.join(runtime, file), path.join(temp, file))
    }
    const sources = path.join(temp, 'empty-fx-sources')
    await mkdir(sources)
    let previous = list(temp, sources)
    assert.equal(previous.length, 6, 'kit works without workspace capabilities or external preview sources')
    assert.deepEqual(list(temp, sources), previous, 'unchanged package is deterministic')
    for (const file of ['Talking.tsx', 'library/catalog.json', 'fonts/NotoSansSC-Regular.subset.woff2']) {
      const target = path.join(temp, 'kit/v2', file)
      await writeFile(target, Buffer.concat([await readFile(target), Buffer.from('\n ')]))
      const next = list(temp, sources)
      assert.ok(next.every((scene, i) => scene.fingerprint !== previous[i].fingerprint), file)
      previous = next
    }
  } finally { await rm(temp, {recursive: true, force: true}) }
})

test('frontend preview lookup and recipe consume the same kit catalog', async () => {
  const {createServer} = await import(require.resolve('vite'))
  const server = await createServer({root: frontend, server: {middlewareMode: true}, appType: 'custom', logLevel: 'silent'})
  try {
    const {originalSceneLoader} = await server.ssrLoadModule('/src/features/fx/components/fxOriginalRegistry.ts')
    const {searchBlob, copyText} = await server.ssrLoadModule('/src/features/fx/model/fxRecipe.ts')
    const {useFxPending} = await server.ssrLoadModule('/src/features/fx/hooks/useFxPending.ts')
    const {toDeliverable} = await server.ssrLoadModule('/src/features/assets/components/PendingAssets.tsx')
    for (const item of manifest.items) {
      const descriptor = originalSceneLoader('fengmotion-kit-v2', item.sourcePath)
      assert.equal(descriptor.exportName, item.preview.exportName)
      assert.equal(descriptor.width, item.preview.width)
      assert.equal(descriptor.height, item.preview.height)
      assert.ok(searchBlob({...manifest.defaults, ...item}).includes('@fengmotion/kit'))
      assert.ok(copyText({...manifest.defaults, ...item}).includes('@fengmotion/kit'))
    }
    assert.equal(originalSceneLoader('fengmotion-kit-v2', 'library/Unknown.tsx'), null)
    assert.equal(originalSceneLoader('untrusted-project', manifest.items[0].sourcePath), null)
    const previousWindow = globalThis.window
    const cards = new Map()
    globalThis.window = {dispatchEvent: () => true}
    try {
      const pendingStore = {
        has: (id) => cards.has(id),
        addFx: (items) => { const before = cards.size; for (const item of items) cards.set(item.fxId, item); return cards.size - before },
        removeMany: (ids) => ids.forEach((id) => cards.delete(id)),
      }
      const {addFxToPending} = useFxPending({pendingStore})
      const chosen = {...manifest.defaults, ...manifest.items[0]}
      addFxToPending([chosen])
      addFxToPending([chosen])
      assert.equal(cards.size, 1, 'manual selection remains deduplicated')
      const delivered = toDeliverable({assetId: chosen.id, kind: 'fx', purpose: 'reference', missing: false,
        asset: null, thumb: null, fx: cards.get(chosen.id)})
      assert.equal(delivered.kind, 'technique')
      assert.equal(delivered.fxId, chosen.id)
      assert.equal(delivered.name, chosen.name)
      assert.equal(delivered.source, 'fx')
    } finally {
      if (previousWindow === undefined) delete globalThis.window
      else globalThis.window = previousWindow
    }
  } finally { await server.close() }
})
