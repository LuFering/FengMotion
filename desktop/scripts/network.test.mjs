import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { once } from 'node:events'
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const { outputFiles } = buildSync({ entryPoints: [fileURLToPath(new URL('../electron/network.ts', import.meta.url))],
  bundle: true, keepNames: true, platform: 'node', format: 'cjs', write: false })
const bridge = { exports: {} }
new Function('module', 'require', outputFiles[0].text)(bridge, createRequire(import.meta.url))
const { proxyAddress, configureNetwork, systemRoute } = bridge.exports

const start = async (t, upstream) => {
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  t.after(() => upstream.close())
  return upstream.address().port
}
async function tunnel(port, host) {
  const req = http.request({ host: '127.0.0.1', port, method: 'CONNECT', path: host + ':443' })
  req.setTimeout(3000, () => req.destroy(new Error('代理未响应')))
  req.end()
  const [response, socket] = await once(req, 'connect')
  socket.destroy()
  return response.statusCode
}

test('地址不接收账号、凭据、路径及其它协议，直连不启动转发', async () => {
  for (const value of ['file:///test','http://a:b@localhost','https://localhost/path','socks5://host:0','']) {
    assert.throws(() => proxyAddress(value))
  }
  assert.equal(proxyAddress('https://localhost:9443'), 'https://localhost:9443')
  assert.equal(proxyAddress('socks5://localhost'), 'socks5://localhost:1080')
  assert.equal(systemRoute('DIRECT'), undefined)
  assert.equal(systemRoute('HTTPS localhost:8081; DIRECT'), 'https://localhost:8081')
  assert.equal(await configureNetwork({ setProxy: async value => assert.equal(value.mode, 'direct') }, 'direct', '', true), null)
})

test('跟随系统时由 Chromium 决定目标路由，后端仅转发允许的服务', async t => {
  const upstream = http.createServer()
  const calls = []
  upstream.on('connect', (req, socket) => {
    calls.push(req.url)
    socket.end('HTTP/1.1 200 Connection established\r\n\r\n')
  })
  const port = await start(t, upstream)
  const session = { setProxy: async value => assert.equal(value.mode, 'system'),
    resolveProxy: async () => 'PROXY 127.0.0.1:' + port }
  const server = await configureNetwork(session, 'system', '', true)
  t.after(() => server.close(true))
  assert.equal(await tunnel(server.port, 'api.github.com'), 200)
  assert.equal(await tunnel(server.port, 'example.org'), 403)
  assert.deepEqual(calls, ['api.github.com:443'])
})

test('自定义 SOCKS5 由上游解析模型下载域名，回环服务保留直连', async t => {
  let domain
  const upstream = net.createServer(socket => {
    socket.once('data', () => {
      socket.write(Buffer.from([5, 0]))
      socket.once('data', data => {
        domain = data.subarray(5, 5 + data[4]).toString()
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 1, 187]))
      })
    })
  })
  const port = await start(t, upstream)
  const session = { setProxy: async value => assert.match(value.proxyBypassRules, /127\.0\.0\.1/) }
  const server = await configureNetwork(session, 'custom', 'socks5://127.0.0.1:' + port, true)
  t.after(() => server.close(true))
  const host = 'release-assets.githubusercontent.com'
  assert.equal(await tunnel(server.port, host), 200)
  assert.equal(domain, host)
})
