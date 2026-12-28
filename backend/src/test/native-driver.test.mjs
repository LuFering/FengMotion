import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtemp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {resolveNativeDriver, validateNativeDriver} from '../../remotion/kit/v2/native-driver-contract.ts'
import {buildNativePageDocument} from '../../remotion/kit/v2/native-page-bridge.ts'
import {prepareNativeSource} from '../../remotion/kit/v2/native-adapter.mjs'

const driver = {handler: 'movie.drawFrame', timeUnit: 'seconds', readiness: {path: 'movie.boot', type: 'promise'}}

test('driver is a strict data declaration with explicit units and safe property paths', () => {
  assert.deepEqual(validateNativeDriver(driver), driver)
  assert.deepEqual(validateNativeDriver({schemaVersion:1,seek:{path:driver.handler,timeUnit:driver.timeUnit},ready:{path:driver.readiness.path,kind:driver.readiness.type}}),driver)
  assert.deepEqual(validateNativeDriver({...driver, readiness: {path: 'stage.whenReady', type: 'function'}}).readiness,
    {path: 'stage.whenReady', type: 'function'})
  assert.deepEqual(resolveNativeDriver({}), {handler: 'renderAt', timeUnit: 'milliseconds'})
  for (const bad of ['movie.drawFrame()', 'movie["drawFrame"]', 'movie.__proto__.draw', 'constructor.draw', 'movie.prototype.draw', '', 'movie..draw', 'movie.draw;alert(1)']) {
    assert.throws(() => validateNativeDriver({...driver, handler: bad}), /安全的全局属性路径/)
    assert.throws(() => validateNativeDriver({...driver, readiness: {path: bad, type: 'function'}}), /安全的全局属性路径/)
  }
  for (const invalid of [null, [], {...driver, timeUnit: undefined}, {...driver, timeUnit: 'frames'}, {...driver, extra: true},
    {...driver, readiness: null}, {...driver, readiness: {path: 'movie.boot', type: 'auto'}}, {...driver, readiness: {path: 'movie.boot', type: 'promise', extra: true}}]) {
    assert.throws(() => validateNativeDriver(invalid), /driver/)
  }
  assert.throws(() => resolveNativeDriver({driver, handler: 'seek'}), /混用/)
  const document = buildNativePageDocument({html: '<html><body>unchanged</body></html>', sourceUrl: 'http://localhost/public/native/nebula/index.html', channel: 'nebula', driver, readyTimeoutMs: 1000})
  assert.match(document, /handler:"movie.drawFrame",timeUnit:"seconds"/)
  assert.match(document, /legacyReady:false/)
  assert.match(document, /<body>unchanged<\/body>/)
  assert.throws(() => buildNativePageDocument({html: '', sourceUrl: 'http://localhost/public/native/nebula/index.html', channel: 'nebula', driver: {...driver, timeUnit: 'frames'}, readyTimeoutMs: 1000}), /timeUnit/)
})

test('standalone JSON CLI emits generic props, keeps source intact, rebuilds and rejects invalid/conflicting contracts before writing', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-driver-cli-'))
  try {
    const source = path.join(root, 'source'), project = path.join(root, 'project')
    await mkdir(source)
    const html = '<html><script>window.movie={drawFrame:async()=>{},boot:Promise.resolve()}</script></html>'
    await writeFile(path.join(source, 'index.html'), html)
    await writeFile(path.join(root, 'driver.json'), JSON.stringify(driver))
    const cli = fileURLToPath(new URL('../../remotion/kit/v2/native-adapter.mjs', import.meta.url))
    const args = [cli, '--project', 'project', '--source', 'source', '--name', 'nebula', '--driver-file', 'driver.json']
    const result = spawnSync(process.execPath, args, {cwd: root, encoding: 'utf8'})
    assert.equal(result.status, 0, result.stderr)
    const manifest = JSON.parse(result.stdout)
    assert.deepEqual(manifest.driver, driver)
    assert.equal(manifest.profile, null)
    assert.equal(await readFile(path.join(project, manifest.page), 'utf8'), html)
    assert.match(await readFile(path.join(project, 'src/native/nebula/adapter.ts'), 'utf8'), /nativeFilmAdapter = \{driver: \{"handler":"movie.drawFrame"/)
    await prepareNativeSource({projectDir: project, sourceDir: path.join(project, 'src/native/nebula/source'), name: 'nebula', driver})
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'nebula', driver: {...driver, timeUnit: 'milliseconds'}, update: true}), /须保留原 driver/)
    for (const value of ['{bad JSON', JSON.stringify({...driver, timeUnit: 'ticks'})]) {
      await writeFile(path.join(root, 'bad.json'), value)
      const failure = spawnSync(process.execPath, [cli, '--project', 'bad-project', '--source', 'source', '--name', 'nebula', '--driver-file', 'bad.json'], {cwd: root, encoding: 'utf8'})
      assert.equal(failure.status, 1)
      assert.match(failure.stderr, /native_adapter_failed:.*(?:JSON|timeUnit)/)
      assert.equal(await stat(path.join(root, 'bad-project')).catch(() => null), null)
    }
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'conflict', profile: 'custom', driver}), /混用/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'missing', driverFile: path.join(root, 'absent.json')}), /无法读取/)
  } finally {await rm(root, {recursive: true, force: true})}
})

test('all historical source profiles still emit their original handler, seconds and readiness', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-driver-profiles-'))
  try {
    const source = path.join(root, 'source')
    await mkdir(source)
    await writeFile(path.join(source, 'index.html'), '<html><body>legacy fixture</body></html>')
    for (const [profile, handler, readiness] of [['music-mv', 'renderAt', 'sceneReady'], ['wallstreet-renderAt', 'renderAt', 'ready'], ['wallstreet-seek', 'seek', 'ready'], ['guizang', 'seek', '__filmReady']]) {
      const manifest = await prepareNativeSource({projectDir: path.join(root, 'project'), sourceDir: source, name: profile.toLowerCase(), profile})
      assert.equal(manifest.handler, handler)
      assert.equal(manifest.timeUnit, 'seconds')
      assert.equal(manifest.readiness, readiness)
      assert.equal(manifest.driver, undefined)
      assert.match(await readFile(path.join(root, 'project', 'src/native', profile.toLowerCase(), 'adapter.ts'), 'utf8'), new RegExp(`handler: "${handler}", timeUnit: "seconds"`))
    }
  } finally {await rm(root, {recursive: true, force: true})}
})
