import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { startBundleServer } from '../../remotion/render-shared.mjs'

test('native bundle exposes CORS only on valid static assets and implements media ranges', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-native-server-'))
  await mkdir(path.join(root, 'public/native'), { recursive: true })
  await writeFile(path.join(root, 'index.html'), '<html>fixture</html>')
  await writeFile(path.join(root, 'bundle.js'), 'console.log(1)')
  await writeFile(path.join(root, 'public/native/audio.wav'), '0123456789')
  await writeFile(path.join(root, 'private.txt'), 'not-public')
  await symlink(path.join(root, 'private.txt'), path.join(root, 'public/native/link.txt'))
  const server = await startBundleServer(root)
  try {
    const get = (route, init) => fetch(server.serveUrl + route, init)
    const page = await get('/')
    assert.equal(page.status, 200)
    assert.equal(page.headers.get('access-control-allow-origin'), null)
    const asset = await get('/public/native/audio.wav')
    assert.equal(asset.headers.get('access-control-allow-origin'), '*')
    assert.equal(await asset.text(), '0123456789')
    for (const [range, text] of [['bytes=2-4', '234'], ['bytes=7-', '789'], ['bytes=-3', '789']]) {
      const part = await get('/public/native/audio.wav', { headers: { Range: range } })
      assert.equal(part.status, 206)
      assert.equal(await part.text(), text)
    }
    assert.equal((await get('/public/native/audio.wav', { headers: { Range: 'bytes=100-101' } })).status, 416)
    assert.equal((await get('/public/native/audio.wav', { method: 'HEAD' })).headers.get('content-length'), '10')
    for (const route of ['/api/control', '/private.txt', '/public/native/link.txt', '/public/%2e%2e/private.txt']) {
      assert.equal((await get(route)).status, 404, route)
    }
    assert.equal((await get('/public/native/audio.wav', { method: 'POST' })).status, 405)
  } finally { await server.close(); await rm(root, { recursive: true, force: true }) }
})
