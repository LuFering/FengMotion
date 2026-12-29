import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import childProcess from 'node:child_process'
import test from 'node:test'
import { setImmediate as nextTick } from 'node:timers/promises'
import backend from '../electron/build/backend.cjs'
import { BackendSession, relaunchOptions, showOnFirstPaint } from '../electron/build/launch.cjs'

test('内容帧和窗口就绪顺序可交换，超时或关闭后不再响应迟到首帧', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const scenario of ['early', 'late', 'timeout', 'closed']) {
    let shows = 0
    const ipc = new EventEmitter()
    const win = Object.assign(new EventEmitter(), { webContents: { ipc }, show: () => { shows++ } })
    showOnFirstPaint(win)
    if (scenario === 'early') ipc.emit('fengmotion:first-paint')
    assert.equal(shows, 0)
    win.emit('ready-to-show')
    if (scenario === 'closed') win.emit('closed')
    if (scenario === 'late') ipc.emit('fengmotion:first-paint')
    assert.equal(shows, ['early', 'late'].includes(scenario) ? 1 : 0)
    t.mock.timers.tick(2000)
    assert.equal(ipc.listenerCount('fengmotion:first-paint'), 0)
    ipc.emit('fengmotion:first-paint')
    assert.equal(shows, scenario === 'closed' ? 0 : 1)
  }
})

test('仅打包的临时挂载和便携版改用外层启动文件，开发态保留原始启动参数', () => {
  const image = path.join(os.tmpdir(), 'App Image')
  const env = { APPIMAGE: image, PORTABLE_EXECUTABLE_FILE: image + '.exe' }
  assert.equal(relaunchOptions(false, 'linux', env), undefined)
  assert.deepEqual(relaunchOptions(true, 'linux', env), { execPath: image })
  assert.deepEqual(relaunchOptions(true, 'win32', env), { execPath: image + '.exe' })
  assert.equal(relaunchOptions(true, 'darwin', env), undefined)
  assert.equal(relaunchOptions(true, 'linux', { APPIMAGE: 'relative' }), undefined)
})

test('外接地址就绪前不交给页面，失败、伪健康响应均须等待', async t => {
  const session = new BackendSession()
  let attempts = 0
  const server = http.createServer((req, res) => {
    assert.equal(req.url, '/api/health')
    assert.equal(session.apiBase, '')
    attempts++
    if (attempts === 1) res.writeHead(503).end()
    else if (attempts === 2) res.end('{}')
    else res.end(JSON.stringify({ status: 'degraded' }))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}/api`
  await session.start({}, base + '/')
  assert.equal(attempts, 3)
  assert.equal(session.apiBase, base)
  assert.equal(session.managedAlive, false)
  await session.stop()
})

test('进程自恢复时使用当前地址，退出清除排队重启', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let exits, launches = 0
  t.mock.method(backend, 'startBackend', async options => {
    launches++
    exits = options.onUnexpectedExit
    return { apiBase: 'service-' + launches }
  })
  const session = new BackendSession()
  await session.start({})
  assert.equal(session.apiBase, 'service-1')
  exits(1, null)
  assert.equal(session.apiBase, '')
  t.mock.timers.tick(1500)
  await nextTick()
  assert.equal(session.apiBase, 'service-2')
  exits(1, null)
  await session.stop()
  t.mock.timers.tick(60_000)
  assert.equal(launches, 2)
})

test('等待就绪时退出会中断探测，并等待回收已经创建的 Java 进程', async t => {
  const temp = mkdtempSync(path.join(os.tmpdir(), 'fm-start-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  writeFileSync(path.join(temp, 'fengmotion-server.jar'), '')
  const signals = []
  const child = Object.assign(new EventEmitter(), {
    pid: Number.MAX_SAFE_INTEGER, kill: signal => signals.push([null, signal]),
  })
  t.mock.method(process, 'kill', (pid, signal) => signals.push([pid, signal]))
  t.mock.method(childProcess, 'spawn', () => child)
  t.mock.method(childProcess, 'execFile', () => assert.fail('取消启动不应调用系统强杀工具'))
  const probing = Promise.withResolvers()
  t.mock.method(globalThis, 'fetch', (_, { signal }) => {
    probing.resolve(signal)
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
  })
  const session = new BackendSession()
  const starting = session.start({ resourcesRoot: temp, dataDir: temp })
  const signal = await probing.promise
  let stopped = false
  const closing = session.stop().then(() => { stopped = true })
  await nextTick()
  assert.equal(signal.aborted, true)
  assert.equal(stopped, false)
  assert.deepEqual(signals, [[process.platform === 'win32' ? null : -child.pid, 'SIGTERM']])
  child.emit('exit', null, 'SIGTERM')
  await Promise.all([starting, closing])
  assert.equal(session.apiBase, '')
  assert.equal(stopped, true)
})
