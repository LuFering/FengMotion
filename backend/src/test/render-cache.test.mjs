import assert from 'node:assert/strict'
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {cachedBundle, resolveNodeModules} from '../../remotion/render-shared.mjs'

test('bundle cache falls back to the writable render work directory when the global cache is unavailable', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-render-cache-'))
  const previousCache = process.env.FENGMOTION_BUNDLE_CACHE
  const previousDisable = process.env.FENGMOTION_BUNDLE_CACHE_DISABLE
  try {
    const workDir = path.join(root, 'project-copy')
    await mkdir(path.join(workDir, 'src'), {recursive: true})
    await writeFile(path.join(workDir, 'src/index.tsx'), 'export default 1')
    const blockedCacheFile = path.join(root, 'cache-is-a-file')
    await writeFile(blockedCacheFile, 'cannot create a child here')
    process.env.FENGMOTION_BUNDLE_CACHE = path.join(blockedCacheFile, 'remotion-bundle')
    delete process.env.FENGMOTION_BUNDLE_CACHE_DISABLE

    let builds = 0
    const options = {
      workDir,
      entryPoint: path.join(workDir, 'src/index.tsx'),
      nodeModules: resolveNodeModules(path.resolve(import.meta.dirname, '../../remotion')),
      kitVersion: 'v2',
      build: async (outDir) => {
        builds++
        await mkdir(path.join(outDir, 'public'), {recursive: true})
        await writeFile(path.join(outDir, 'index.html'), '<html>fixture</html>')
        await writeFile(path.join(outDir, 'public/asset.txt'), 'fixture')
      },
    }

    const first = await cachedBundle(options)
    assert.equal(first.source, 'workdir-built')
    assert.ok(first.serveUrl.startsWith(path.join(workDir, '.cache', 'fengmotion-render') + path.sep))
    assert.equal(builds, 1)

    const second = await cachedBundle(options)
    assert.equal(second.source, 'workdir-cache')
    assert.equal(second.serveUrl, first.serveUrl)
    assert.equal(builds, 1, 'the local fallback cache must not invalidate its own source fingerprint')

    const fallback = path.join(root, 'original', '.fengmotion', 'remotion-bundle')
    const copies = [workDir, path.join(root, 'fresh-copy')]
    await mkdir(path.join(copies[1], 'src'), {recursive: true})
    await writeFile(path.join(copies[1], 'src/index.tsx'), 'export default 1')
    await mkdir(path.join(copies[1], 'qa', 'passes', 'draft A'), {recursive: true})
    for (const [index, copy] of copies.entries()) {
      const served = await cachedBundle({...options, workDir: copy, entryPoint: path.join(copy, 'src/index.tsx'), workspaceCache: fallback})
      assert.ok(served.serveUrl.startsWith(fallback + path.sep))
      assert.equal(served.source, index === 0 ? 'workdir-built' : 'workdir-cache')
    }
    assert.equal(builds, 2, 'managed stills share a cache even when the sandbox cannot write to the global cache')

    const writableGlobal = path.join(root, 'writable-global')
    process.env.FENGMOTION_BUNDLE_CACHE = writableGlobal
    const compilationError = new Error('fixture compilation error: unresolved source import')
    let failedBuilds = 0
    await assert.rejects(cachedBundle({...options, build: async () => {
      failedBuilds++
      throw compilationError
    }}), (error) => error === compilationError)
    assert.equal(failedBuilds, 1, 'source compilation errors must propagate without rebuilding')

    let stagingBuilds = 0
    const stagingResult = await cachedBundle({...options, build: async (outDir) => {
      stagingBuilds++
      if (outDir.startsWith(writableGlobal + path.sep)) {
        throw Object.assign(new Error(`ENOENT: mkdir '${outDir}'`), {code: 'ENOENT', path: outDir})
      }
      await mkdir(outDir, {recursive: true})
      await writeFile(path.join(outDir, 'index.html'), '<html>fixture</html>')
    }})
    assert.equal(stagingResult.source, 'workdir-cache')
    assert.equal(stagingBuilds, 1, 'cache prepare failure must fall back once and reuse the intact local bundle')

    const missingSourceError = Object.assign(new Error('ENOENT: missing project source'), {
      code: 'ENOENT', path: path.join(workDir, 'src/missing.tsx'),
    })
    let sourceBuilds = 0
    await assert.rejects(cachedBundle({...options, build: async () => {
      sourceBuilds++
      throw missingSourceError
    }}), (error) => error === missingSourceError)
    assert.equal(sourceBuilds, 1, 'ENOENT outside the cache must remain a source error')
  } finally {
    if (previousCache === undefined) delete process.env.FENGMOTION_BUNDLE_CACHE
    else process.env.FENGMOTION_BUNDLE_CACHE = previousCache
    if (previousDisable === undefined) delete process.env.FENGMOTION_BUNDLE_CACHE_DISABLE
    else process.env.FENGMOTION_BUNDLE_CACHE_DISABLE = previousDisable
    await rm(root, {recursive: true, force: true})
  }
})
