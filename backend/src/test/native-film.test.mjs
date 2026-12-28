import assert from 'node:assert/strict'
import {mkdtemp, mkdir, readFile, rm, symlink, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {buildNativePageDocument, nativeStaticUrl} from '../../remotion/kit/v2/native-page-bridge.ts'
import {prepareNativeSource} from '../../remotion/kit/v2/native-adapter.mjs'
import {startBundleServer} from '../../remotion/render-shared.mjs'

const base = {sourceUrl: 'http://localhost:3000/static-project/native/song/index.html', channel: 'fixture', handler: 'renderAt', timeUnit: 'milliseconds', readyTimeoutMs: 1000}

test('native document retains source, inserts bridge before scripts, and confines local assets away from APIs', () => {
  const original = '<!doctype html><html><head><script>window.original = true</script></head><body><canvas id="scene"></canvas></body></html>'
  const document = buildNativePageDocument({...base, html: original, assetOrigins: ['https://cdn.example.test']})
  assert.ok(document.indexOf('data-fengmotion-native-bridge') < document.indexOf('window.original'))
  assert.ok(document.includes('<canvas id="scene"></canvas>'))
  assert.match(document, /<base href="http:\/\/localhost:3000\/static-project\/native\/song\/">/)
  assert.match(document, /connect-src http:\/\/localhost:3000\/static-project\/native\//)
  assert.match(document, /connect-src [^;]*\/uploads\//)
  assert.match(document, /ready','sceneReady','__filmReady'/)
  assert.match(document, /timeUnit:"milliseconds"/)
  assert.match(document, /form-action 'none'/)
  assert.match(document, /frame-src 'none'/)
  assert.match(document, /http:\/\/localhost:3000\/static-project\/native\//)
  assert.match(document, /http:\/\/localhost:3000\/static-project\/uploads\//)
  assert.doesNotMatch(document, /blob: http:\/\/localhost:3000 /, 'must not allow the whole local service origin as a static resource')
  assert.match(document, /https:\/\/cdn\.example\.test/)
  assert.throws(() => buildNativePageDocument({...base, html: original, assetOrigins: ['http://localhost:3000']}), /整个 origin/)
  for (const bad of ['*', 'data:', 'https://cdn.example.test/api', 'https://name:password@cdn.example.test']) {
    assert.throws(() => buildNativePageDocument({...base, html: original, assetOrigins: [bad]}), /origin/)
  }
})

test('native adapter source does not break HTML and explicit seek stays explicit', () => {
  const document = buildNativePageDocument({...base, handler: 'seek', channel: '</script><script>bad</script>',
    html: '<html><body><main>original</main></body></html>', adapterScript: 'window.seek = async tMs => { window.note = "</script>"; };'})
  assert.equal((document.match(/data-fengmotion-native-adapter/g) ?? []).length, 1)
  assert.doesNotMatch(document, /channel:"<\/script>/)
  assert.match(document, /handler:"seek"/)
  assert.match(document, /window\.seek = async/)
  assert.match(document, /window.note = "<\\\/script>"/)
  assert.throws(() => buildNativePageDocument({...base, html: '', handler: 'guess'}), /handler/)
  assert.throws(() => buildNativePageDocument({...base, html: '', sourceUrl: 'file:///native/index.html'}), /http/)
  assert.throws(() => buildNativePageDocument({...base, html: '', sourceUrl: 'http://localhost/api/index.html'}), /public\/native/)
})

test('native static requests reject APIs, cross-origin, methods outside protocol and traversal', () => {
  assert.equal(nativeStaticUrl(base.sourceUrl, 'timeline.json'), 'http://localhost:3000/static-project/native/song/timeline.json')
  for (const url of ['/api/projects', 'https://example.test/x.json', '../../../api/unsafe', '/static-project/native/a.json?token=x', '/public/native/a.json']) {
    assert.throws(() => nativeStaticUrl(base.sourceUrl, url), /禁止/)
  }
})

test('bundle server permits CORS only for real public files, blocks control paths and links, and supports ranges', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-native-server-'))
  let server
  try {
    await mkdir(path.join(root, 'public/native'), {recursive: true})
    await writeFile(path.join(root, 'index.html'), '<html>test</html>')
    await writeFile(path.join(root, 'bundle.js'), 'window.ok=true')
    await writeFile(path.join(root, 'public/native/data.json'), '{"native":true}')
    await symlink(path.join(root, 'bundle.js'), path.join(root, 'public/native/linked.js'))
    server = await startBundleServer(root)
    const pub = await fetch(`${server.serveUrl}/public/native/data.json`)
    assert.equal(pub.status, 200)
    assert.equal(pub.headers.get('access-control-allow-origin'), '*')
    assert.equal(await pub.text(), '{"native":true}')
    const bundle = await fetch(`${server.serveUrl}/bundle.js`)
    assert.equal(bundle.status, 200)
    assert.equal(bundle.headers.get('access-control-allow-origin'), null)
    for (const resource of ['/api/projects', '/src/Scene.tsx', '/public/native/linked.js', '/public/%2E%2E/api/token']) {
      assert.equal((await fetch(server.serveUrl + resource)).status, 404)
    }
    const range = await fetch(`${server.serveUrl}/public/native/data.json`, {headers: {Range: 'bytes=0-2'}})
    assert.equal(range.status, 206)
    assert.equal(range.headers.get('access-control-allow-origin'), '*')
    assert.equal(await range.text(), '{"n')
    const method = await fetch(`${server.serveUrl}/public/native/data.json`, {method: 'POST'})
    assert.equal(method.status, 405)
  } finally {
    if (server) await server.close()
    await rm(root, {recursive: true, force: true})
  }
})

test('native source tool preserves actual HTML/scripts in source and public, emits an explicit audio wrapper, and refuses overwrite', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-native-tool-'))
  try {
    const project = path.join(root, 'project')
    const source = path.join(root, 'original')
    await mkdir(path.join(project, 'public/uploads'), {recursive: true})
    await mkdir(path.join(source, 'scripts'), {recursive: true})
    const html = '<html><body><canvas></canvas><script src="scripts/scene.js"></script></body></html>'
    const script = 'window.renderAt = async tMs => { document.querySelector("canvas").dataset.time = tMs; }'
    await writeFile(path.join(source, 'index.html'), html)
    await writeFile(path.join(source, 'scripts/scene.js'), script)
    await writeFile(path.join(project, 'public/uploads/master.wav'), 'fixture wav')
    const manifest = await prepareNativeSource({projectDir: project, sourceDir: source, name: 'song', profile: 'music-mv', audio: 'uploads/master.wav', assetOrigins: ['https://cdn.example.test']})
    assert.equal(manifest.format, 'native-film-v1')
    assert.equal(manifest.profile, 'music-mv')
    assert.equal(manifest.handler, 'renderAt')
    assert.equal(manifest.timeUnit, 'seconds')
    for (const tree of ['src/native/song/source', 'public/native/song']) {
      assert.equal(await readFile(path.join(project, tree, 'index.html'), 'utf8'), html)
      assert.equal(await readFile(path.join(project, tree, 'scripts/scene.js'), 'utf8'), script)
    }
    const wrapper = await readFile(path.join(project, manifest.component), 'utf8')
    assert.match(wrapper, /<NativeFilm src="native\/song\/index.html" \{\.\.\.nativeFilmAdapter\}/)
    assert.match(wrapper, /<Audio src=\{staticFile\("uploads\/master.wav"\)\}/)
    const adapter = await readFile(path.join(project, 'src/native/song/adapter.ts'), 'utf8')
    assert.match(adapter, /handler: "renderAt", timeUnit: "seconds"/)
    assert.match(adapter, /https:\/\/cdn\.example\.test/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'song', profile: 'music-mv'}), /已存在/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: '../bad'}), /name/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'missing-audio', profile: 'music-mv', audio: 'uploads/missing.wav'}), /母带不存在/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'missing-html', profile: 'music-mv', html: 'missing.html'}), /缺少原生 HTML/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'escape', profile: 'music-mv', html: '../index.html'}), /不含/)
    await assert.rejects(prepareNativeSource({projectDir: project, sourceDir: source, name: 'custom', profile: 'custom'}), /必须显式填写/)
  } finally {await rm(root, {recursive: true, force: true})}
})

test('retained native source can be edited and rebuilt without replacing the custom bridge or keeping stale assets', async () => {
  const {chmod, stat} = await import('node:fs/promises')
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-native-rebuild-'))
  try {
    const source = path.join(root, 'source'), project = path.join(root, 'project')
    await mkdir(source)
    await writeFile(path.join(source, 'index.html'), '<html><body>first</body></html>')
    await writeFile(path.join(source, 'stale.json'), '{}')
    await chmod(path.join(source, 'index.html'), 0o444)
    const options = {projectDir: project, sourceDir: source, name: 'movie', profile: 'music-mv'}
    await prepareNativeSource(options)
    const stored = path.join(project, 'src/native/movie/source')
    const adapter = path.join(project, 'src/native/movie/adapter.ts')
    const wrapper = path.join(project, 'src/native/movie/NativeScene.tsx')
    assert.ok((await stat(path.join(stored, 'index.html'))).mode & 0o200)
    await writeFile(adapter, '// custom adapter\n')
    await writeFile(wrapper, '// explicit audio wrapper\n')
    await writeFile(path.join(stored, 'index.html'), '<html><body>updated</body></html>')
    await rm(path.join(stored, 'stale.json'))
    await writeFile(path.join(stored, 'new.json'), '{"new":true}')
    await prepareNativeSource({...options, sourceDir: stored})
    assert.match(await readFile(path.join(project, 'public/native/movie/index.html'), 'utf8'), /updated/)
    assert.equal(await stat(path.join(project, 'public/native/movie/stale.json')).catch(() => null), null)
    assert.equal(await readFile(path.join(project, 'public/native/movie/new.json'), 'utf8'), '{"new":true}')
    assert.equal(await readFile(adapter, 'utf8'), '// custom adapter\n')
    assert.equal(await readFile(wrapper, 'utf8'), '// explicit audio wrapper\n')
    await assert.rejects(prepareNativeSource(options), /显式使用 --update/)
    await prepareNativeSource({...options, update: true})
    assert.match(await readFile(path.join(project, 'public/native/movie/index.html'), 'utf8'), /first/)
    assert.equal(await readFile(adapter, 'utf8'), '// custom adapter\n')
  } finally { await rm(root, {recursive: true, force: true}) }
})
