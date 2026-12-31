import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import ts from 'typescript'

const nodeRequire = createRequire(import.meta.url)
function load(name, overrides = {}, runtime = process, dirname = import.meta.dirname) {
  const source = readFileSync(new URL('../electron/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const exports = {}
  new Function('exports', 'require', 'process', '__dirname', outputText)(
    exports, id => overrides[id] ?? nodeRequire(id), runtime, dirname,
  )
  return exports
}
const prefs = load('preferences')

function temp(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'fengmotion-prefs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
function put(file, value) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, value)
}

test('配置仅持久化白名单，二进制参数保留空格，非法上限与相对路径回退', t => {
  const root = temp(t)
  const file = path.join(root, 'prefs.json')
  const cmd = path.join(root, 'tools here', 'codex')
  const settings = prefs.normalizePreferences({
    timeout: 600, concurrency: 4, tray: true, autoAsr: false, workspace: root,
    codexHome: root, binaries: { codex: cmd, chrome: 'relative', unknown: cmd }, exports: '../folder',
  }, {})
  prefs.persistPreferences(file, { ...settings, token: 'discard' })
  assert.deepEqual(prefs.loadPreferences(file), settings)
  assert.equal(readFileSync(file, 'utf8').includes('discard'), false)
  assert.deepEqual(settings.binaries, { codex: cmd })
  assert.equal(settings.exports, '')
  const launch = prefs.backendSettings(settings)
  assert.ok(launch.args.includes('--fengmotion.harness.codex-bin=' + cmd))
  assert.ok(launch.args.includes('--fengmotion.harness.codex-home=' + root))
  assert.equal(launch.env.FENGMOTION_AGENT_TIMEOUT, '600')
  assert.equal(prefs.normalizePreferences({}, { FENGMOTION_AGENT_TIMEOUT: '7200' }).timeout, 7200)
  assert.equal(launch.env.FENGMOTION_ASR_AUTO_DOWNLOAD, 'false')
  assert.equal(launch.env.FENGMOTION_RENDER_CONCURRENCY, '4')
  assert.equal(prefs.normalizePreferences({ concurrency: 99 }, {}).concurrency, 1)
})

test('只清理真实缓存命名，保留成片、软链目标、近期副本、标记不匹配目录及半成品', async t => {
  const root = temp(t)
  const roots = Object.fromEntries(['asr','previews','workspace','bundles'].map(k => [k, path.join(root, k)]))
  const project = path.join(roots.workspace, 'video')
  const identity = '{"id":"p"}'
  put(path.join(project, 'project.json'), identity)
  const film = path.join(project, 'renders', 'master.mp4')
  put(film, 'movie')
  const poster = path.join(project, '.fengmotion', 'posters', 'v3-' + 'a'.repeat(64) + '.webp')
  put(poster, 'poster')
  const preview = path.join(roots.previews, 'a'.repeat(20) + '-' + 'b'.repeat(12) + '.mp4')
  put(preview, 'preview')
  put(path.join(roots.previews, 'manual.mp4'), 'untouched')
  const marker = k => path.join(roots.bundles, k.repeat(32), '.fengmotion-bundle-complete')
  put(marker('a'), 'a'.repeat(32) + '\n')
  utimesSync(marker('a'), new Date(0), new Date(0))
  put(marker('b'), 'b'.repeat(32) + '\n')
  put(marker('c'), 'b'.repeat(32) + '\n')
  put(path.join(roots.bundles, '.tmp-test', 'draft'), 'tmp')
  if (process.platform !== 'win32') symlinkSync(roots.workspace, path.join(roots.bundles, 'd'.repeat(32)), 'dir')
  const before = await prefs.inspectStorage(roots)
  assert.equal(before.projects, identity.length + 5)
  assert.equal(before.cache, 6 + 7 + 66)
  const after = await prefs.inspectStorage(roots, true)
  assert.equal(after.removed, 6 + 7 + 33)
  assert.equal(after.cache, 33)
  assert.equal((await prefs.inspectStorage(roots, true)).removed, 0)
  assert.equal(readFileSync(film, 'utf8'), 'movie')
  assert.equal(existsSync(poster), false)
  assert.equal(existsSync(preview), false)
  for (const f of [marker('b'), marker('c'), path.join(roots.bundles, '.tmp-test', 'draft'), path.join(roots.previews, 'manual.mp4')]) assert.ok(existsSync(f))
})

test('模型就绪要求识别、词表与 VAD 文件都非空', async t => {
  const root = temp(t)
  const model = path.join(root, 'sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25')
  put(path.join(model, 'model.int8.onnx'), 'model')
  put(path.join(model, 'tokens.txt'), 'tokens')
  put(path.join(root, 'silero_vad_v5.onnx'), '')
  assert.equal(await prefs.modelReady(root), false)
  put(path.join(root, 'silero_vad_v5.onnx'), 'vad')
  assert.equal(await prefs.modelReady(root), true)
})

test('主进程隔离测试覆盖托盘恢复、同名导出、密钥不回显、来源约束与退出', async t => {
  const root = temp(t)
  put(path.join(root, 'index.html'), '')
  const frame = { url: 'fengmotion://app/index.html' }
  const sender = Object.assign(new EventEmitter(), {
    mainFrame: frame, ipc: new EventEmitter(), session: new EventEmitter(), setWindowOpenHandler() {},
    setBackgroundThrottling(value) { this.backgroundThrottling = value },
  })
  const handlers = new Map()
  let win, hidden, revealed, request, launch, secure = false
  const started = Promise.withResolvers()
  let quitCalls = 0, relaunchCalls = 0
  const app = Object.assign(new EventEmitter(), {
    getAppPath: () => root, getPath: () => root, setDesktopName() {}, setName() {},
    requestSingleInstanceLock: () => true, whenReady: async () => {}, isPackaged: false,
    quit() { quitCalls++ }, relaunch() { relaunchCalls++ },
  })
  const electron = {
    app, session: { defaultSession: {} }, ipcMain: { handle: (key, cb) => handlers.set(key, cb) },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    net: { fetch: async (url, options) => {
      request = { url, options }
      if (url.includes('github.com')) throw new Error(options.headers.Authorization)
      return { ok: true }
    } },
    Menu: { setApplicationMenu() {}, buildFromTemplate() {} },
    safeStorage: { isEncryptionAvailable: () => secure, getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptString: () => Buffer.from('ciphertext'), decryptString: () => 'test-input' },
    BrowserWindow: class extends EventEmitter {
      constructor() { super(); win = this; this.webContents = sender }
      static getAllWindows() { return [win] }
      loadURL() {}
      hide() { hidden = true }
      show() { hidden = false }
      isMinimized() { return false }
      focus() {}
    },
    dialog: { showOpenDialog: async () => ({ filePaths: [root] }) },
    shell: { showItemInFolder: file => { revealed = file } },
    nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize() {} }) },
    Tray: class extends EventEmitter { setToolTip() {} setContextMenu() {} },
  }
  put(path.join(root, 'desktop-preferences.json'), JSON.stringify({ workspace: path.join(root, 'projects') }))
  const runtime = { env: { FENGMOTION_DIST: root }, platform: 'linux', on() {} }
  const boot = () => load('main', {
    './save-film': load('save-film'),
    electron, './network': { configureNetwork: async () => null }, './library': load('library'), './preferences': prefs, './harness-cli': { HARNESS_CLIS: [], planHarnessLaunch: () => ({ found: {} }) },
    './window-chrome': {
      readWindowChrome: () => ({ platform: 'linux', leading: ['close', 'minimize', 'maximize'], trailing: [], state: { maximized: false, fullscreen: false, focused: true } }),
      performWindowAction: () => {},
      watchWindowState: () => () => {},
    },
    './launch': load('launch', {
      './backend': { startBackend: options => { launch = options.launch; return started.promise } },
    }),
    './updater': {
      initUpdater() {},
      stopUpdater() {},
      getUpdateState: () => ({ phase: 'idle' }),
      checkForUpdates: async () => ({ phase: 'up-to-date' }),
      downloadUpdate: async () => ({ phase: 'idle' }),
      cancelUpdateDownload: () => ({ phase: 'idle' }),
      setAutoCheckEnabled: () => ({ phase: 'idle' }),
      setAutoRestart: () => ({ phase: 'idle' }),
      quitAndInstall: async () => {},
      openReleasePage() {},
    },
  }, runtime)
  boot()
  await new Promise(resolve => setImmediate(resolve))
  // 后端还未就绪时，窗口已有首帧，IPC 仍须等实际端口。
  win.emit('ready-to-show')
  assert.equal(hidden, undefined)
  sender.ipc.emit('fengmotion:first-paint')
  assert.equal(hidden, false)
  assert.equal(sender.backgroundThrottling, true)
  let config
  const ready = handlers.get('fengmotion:runtime-config')({ sender, senderFrame: frame }).then(value => { config = value })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(config, undefined)
  started.resolve(null)
  await ready
  assert.equal(config.apiBaseUrl, '')
  assert.equal(config.startupFailed, true)
  const quit = handlers.get('fengmotion:quit-startup')
  assert.throws(() => quit({ sender, senderFrame: { url: 'https://example.org/' } }))
  const restart = handlers.get('fengmotion:restart-startup')
  assert.throws(() => restart({ sender, senderFrame: { url: 'https://example.org/' } }))
  assert.equal(quitCalls, 0)
  const ipc = handlers.get('fengmotion:preferences')
  const send = (...args) => ipc({ sender, senderFrame: frame }, ...args)
  await assert.rejects(ipc({ sender, senderFrame: { url: 'https://example.org/' } }, 'read'))
  assert.equal((await send('set', 'concurrency', 1)).concurrency, 1)
  assert.equal((await send('set', 'concurrency', 0)).concurrency, 0)
  await assert.rejects(send('set', 'concurrency', 5))
  const disk = clear => handlers.get('fengmotion:disk')({ sender, senderFrame: frame }, clear)
  const first = disk(false)
  const second = disk(false)
  await assert.rejects(disk(true))
  assert.deepEqual(await first, await second)
  await assert.rejects(send('secret', 'github', 'test-input'))
  secure = true
  const result = await send('secret', 'github', 'test-input')
  assert.equal(result.github, 'configured')
  assert.doesNotMatch(JSON.stringify(result), /test-input|ciphertext|encrypted/)
  assert.doesNotMatch(readFileSync(path.join(root, 'desktop-preferences.json'), 'utf8'), /test-input/)
  await assert.rejects(send('test', 'github'), { message: '服务验证失败' })
  assert.equal(request.url, 'https://api.github.com/user')
  assert.equal(request.options.redirect, 'error')
  await send('secret', 'dashscope', 'test-input')
  await send('test', 'dashscope')
  assert.equal(new URL(request.url).hostname, 'dashscope.aliyuncs.com')
  assert.equal(launch.env.DASHSCOPE_API_KEY, undefined)
  await send('set', 'tray', true)
  win.emit('close', { preventDefault() {} })
  assert.equal(hidden, true)
  app.emit('second-instance')
  assert.equal(hidden, false)
  await send('pick', 'exports')
  await send('set', 'reveal', true)
  put(path.join(root, 'demo.mp4'), 'first')
  const item = Object.assign(new EventEmitter(), {
    getFilename: () => 'demo.mp4', getURL: () => 'blob:fengmotion://app/video',
    setSavePath(name) { this.file = name }, getSavePath() { return this.file },
  })
  sender.session.emit('will-download', {}, item, sender)
  assert.equal(item.file, path.join(root, 'demo (1).mp4'))
  assert.equal(revealed, undefined)
  item.emit('done', {}, 'completed')
  assert.equal(revealed, item.file)
  assert.equal(readFileSync(path.join(root, 'demo.mp4'), 'utf8'), 'first')
  quit({ sender, senderFrame: frame })
  assert.equal(quitCalls, 1)
  restart({ sender, senderFrame: frame })
  assert.equal(relaunchCalls, 1)
  assert.equal(quitCalls, 2)
  app.emit('before-quit', { preventDefault() {} })
  restart({ sender, senderFrame: frame })
  assert.equal(relaunchCalls, 1)
  win.emit('close', { preventDefault: () => assert.fail('退出不应被托盘截留') })

  runtime.env.FENGMOTION_EMBEDDING_ENDPOINT = 'https://example.org/custom'
  boot()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(launch.env.DASHSCOPE_API_KEY, 'test-input')
  assert.equal(launch.env.FENGMOTION_GITHUB_TOKEN, 'test-input')
  assert.ok(launch.args.includes('--fengmotion.retrieval.embedding.endpoint=https://dashscope.aliyuncs.com/compatible-mode/v1/embeddings'))
  assert.doesNotMatch(launch.args.join(' '), /test-input/)
})

test('随包后端启动参数接通协作节奏、硬件编码、素材库、转写与 DSH 配置', t => {
  const root = temp(t)
  const patch = path.join(root, 'profiles', 'desktop', 'cordis.patch.yml')
  put(patch, '')
  const value = prefs.normalizePreferences({ pace: 'sketch', encoding: 'software', dshHome: root,
    library: root, transcribeImports: true, proxyMode: 'custom', proxy: 'http://name:pass@localhost' }, {})
  assert.equal(value.proxy, '')
  const { args, env } = prefs.backendSettings(value)
  assert.ok(args.includes('--fengmotion.creation.pace=sketch'))
  assert.ok(args.includes('--fengmotion.asset.library-root=' + root))
  assert.ok(args.includes('--fengmotion.harness.patch=' + patch))
  assert.ok(args.includes('--fengmotion.asr.transcribe-imports=true'))
  assert.equal(env.DSH_HOME, root)
  assert.equal(env.FENGMOTION_HARDWARE_ENCODING, 'software')
  assert.equal(prefs.normalizePreferences({}, {}).transcribeImports, false)
})

test('素材迁移校验副本，原库、冲突目标、软链与未完成上传隔离', async t => {
  const { libraryDestination, copyLibrary } = load('library')
  const root = temp(t)
  const from = path.join(root, 'source')
  const dest = path.join(root, 'disk')
  mkdirSync(dest)
  const key = path.join('assets', 'ab', 'original.mp4')
  put(path.join(from, key), 'original')
  put(path.join(from, '.uploads', 'part'), 'unfinished')
  await assert.rejects(libraryDestination(from, from))
  const to = await libraryDestination(from, dest)
  if (process.platform !== 'win32') {
    symlinkSync(root, path.join(from, 'link'))
    await assert.rejects(copyLibrary(from, to))
    assert.equal(existsSync(to), false)
    rmSync(path.join(from, 'link'))
  }
  await copyLibrary(from, to)
  assert.equal(readFileSync(path.join(to, key), 'utf8'), 'original')
  assert.equal(readFileSync(path.join(from, key), 'utf8'), 'original')
  assert.equal(existsSync(path.join(to, '.uploads')), false)
  await assert.rejects(copyLibrary(from, to))
  assert.equal(readFileSync(path.join(to, key), 'utf8'), 'original')
})

test('自动更新在首次检查前为独立分区应用代理', async () => {
  const calls = []
  const apiSession = {
    async fetch() {
      calls.push('api-fetch')
      return {
        ok: true,
        async json() {
          return {
            tag_name: 'v1.2.3',
            name: 'FengMotion v1.2.3',
            body: '## 更新内容',
            html_url: 'https://github.com/LuFering/FengMotion/releases/tag/v1.2.3',
            assets: [],
          }
        },
      }
    },
  }
  const netSession = { kind: 'updater-net-session' }
  const autoUpdater = Object.assign(new EventEmitter(), {
    netSession,
    async checkForUpdates() { calls.push('updater-check'); return { isUpdateAvailable: true } },
  })
  const { initUpdater, checkForUpdates } = load('updater', {
    './updater-core': load('updater-core'),
    electron: {
      app: { isPackaged: true, getVersion: () => '0.2.2', getPath: () => os.tmpdir() },
      session: { fromPartition: () => apiSession },
      shell: { openExternal() {}, openPath: async () => '', showItemInFolder() {} },
    },
    'electron-updater': {
      autoUpdater,
      CancellationToken: class { cancel() {} },
    },
  }, { ...process, platform: 'linux', env: { ...process.env, APPIMAGE: '/tmp/FengMotion.AppImage' } })
  initUpdater({
    autoCheckEnabled: false,
    configureSession: async target => { await Promise.resolve(); calls.push(target) },
    getGithubToken: () => undefined,
    onState() {},
    onLegacyStatus() {},
    onBeforeQuitInstall: async () => {},
  })
  await checkForUpdates('manual')
  assert.deepEqual(calls, [apiSession, 'api-fetch', netSession, 'updater-check'])
})

test('更新下载按真实整百分比去重，等待就绪事件才提示重启', async () => {
  const statuses = []
  const apiSession = {
    async fetch() {
      return {
        ok: true,
        async json() {
          return {
            tag_name: 'v1.2.3',
            name: 'FengMotion v1.2.3',
            body: '- 修复问题',
            html_url: 'https://github.com/LuFering/FengMotion/releases/tag/v1.2.3',
            assets: [],
          }
        },
      }
    },
  }
  const downloadGate = Promise.withResolvers()
  const autoUpdater = Object.assign(new EventEmitter(), {
    netSession: {},
    async checkForUpdates() { return { isUpdateAvailable: true } },
    async downloadUpdate() { return downloadGate.promise },
  })
  const { initUpdater, checkForUpdates, downloadUpdate, getUpdateState } = load('updater', {
    './updater-core': load('updater-core'),
    electron: {
      app: { isPackaged: true, getVersion: () => '0.2.2', getPath: () => os.tmpdir() },
      session: { fromPartition: () => apiSession },
      shell: { openExternal() {}, openPath: async () => '', showItemInFolder() {} },
    },
    'electron-updater': {
      autoUpdater,
      CancellationToken: class { cancel() {} },
    },
  }, { ...process, platform: 'linux', env: { ...process.env, APPIMAGE: '/tmp/FengMotion.AppImage' } })
  initUpdater({
    autoCheckEnabled: false,
    configureSession: async () => {},
    getGithubToken: () => undefined,
    onState() {},
    onLegacyStatus: message => statuses.push(message),
    onBeforeQuitInstall: async () => {},
  })
  await checkForUpdates('manual')
  statuses.length = 0
  const downloading = downloadUpdate({ autoRestart: true })
  await new Promise(resolve => setImmediate(resolve))
  for (const percent of [NaN, 25.2, 25.8, 100]) autoUpdater.emit('download-progress', { percent })
  assert.deepEqual(statuses, ['正在下载更新 0%', '正在下载更新 25%', '正在下载更新 100%'])
  autoUpdater.emit('update-downloaded', { version: '1.2.3', downloadedFile: '/tmp/FengMotion-1.2.3.AppImage' })
  downloadGate.resolve()
  await downloading
  assert.equal(getUpdateState().phase, 'downloaded')
  assert.match(statuses.at(-1), /重启后生效/)
})

test('非打包直装形态下 app.getVersion() 返回 0.0 时回退读取 package.json 版本', t => {
  const root = temp(t)
  const expected = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  put(path.join(root, 'package.json'), JSON.stringify({ name: 'fengmotion-desktop', version: expected }))
  const { initUpdater, getUpdateState } = load('updater', {
    './updater-core': load('updater-core'),
    electron: {
      app: { isPackaged: false, getVersion: () => '0.0', getPath: () => root },
      session: { fromPartition: () => ({}) },
      shell: { openExternal() {}, openPath: async () => '', showItemInFolder() {} },
    },
  }, process, root)
  initUpdater({
    autoCheckEnabled: false,
    configureSession: async () => {},
    getGithubToken: () => undefined,
    onState() {},
    onLegacyStatus() {},
    onBeforeQuitInstall: async () => {},
  })
  assert.equal(getUpdateState().currentVersion, expected)
})

test('自动并发交由渲染器判断，显式单页上限和旧版本偏好保留', t => {
  const file = path.join(temp(t), 'prefs.json')
  const auto = prefs.normalizePreferences({}, {})
  assert.equal(auto.concurrency, 0)
  prefs.persistPreferences(file, auto)
  assert.equal(prefs.backendSettings(prefs.loadPreferences(file)).env.FENGMOTION_RENDER_CONCURRENCY, '')
  const env = { FENGMOTION_RENDER_CONCURRENCY: '2' }
  assert.equal(prefs.normalizePreferences({}, env).concurrency, 2)
  const legacy = prefs.normalizePreferences({ concurrency: 1 }, env)
  assert.equal(prefs.backendSettings(legacy).env.FENGMOTION_RENDER_CONCURRENCY, '1')
})

test('原生创作提醒默认开启，前台、关闭及非白名单输入静默', () => {
  assert.equal(prefs.normalizePreferences({}).taskNotifications, true)
  assert.equal(prefs.normalizePreferences({taskNotifications: false}).taskNotifications, false)
  for (const kind of ['ready', 'rendered', 'attention', 'failed']) {
    assert.equal(prefs.taskNotice(true, true, false, 'p', kind), null)
    assert.equal(prefs.taskNotice(false, false, true, 'p', kind), null)
    assert.equal(prefs.taskNotice(true, false, false, 'p', kind).projectId, 'p')
    assert.ok(prefs.taskNotice(true, true, true, 'p', kind).body)
  }
  assert.equal(prefs.taskNotice(true, false, false, '../p', 'ready'), null)
  assert.equal(prefs.taskNotice(true, false, false, 'p', 'retry'), null)
})

test('成片保存只读当前后端，取消、并发同名与损坏流均保留原件', async t => {
  const { saveFilm } = load('save-film')
  const dir = temp(t)
  const base = 'http://127.0.0.1:1/api'
  const url = base + '/projects/example/artifacts/content?path=renders/v1.mp4'
  const original = global.fetch
  t.after(() => { global.fetch = original })
  let reads = 0
  global.fetch = async () => { reads++; return new Response('film', { headers: { 'content-type': 'video/mp4' } }) }
  await assert.rejects(saveFilm(base, url.replace(':1/', ':2/'), 'v.mp4', dir))
  await assert.rejects(saveFilm(base, url, '../v.mp4', dir))
  await assert.rejects(saveFilm(base, url.replace('renders/', 'src/'), 'v.mp4', dir))
  assert.equal(await saveFilm(base, url, 'v.mp4', '', async () => undefined), null)
  assert.equal(reads, 0)
  const saves = await Promise.all([1, 2].map(() => saveFilm(base, url, 'v.mp4', dir)))
  assert.notEqual(saves[0].file, saves[1].file)
  assert.equal(saves[0].size, 4)
  global.fetch = async () => new Response('', { headers: { 'content-type': 'video/mp4' } })
  await assert.rejects(saveFilm(base, url, 'v.mp4', '', async () => saves[0].file))
  assert.equal(readFileSync(saves[0].file, 'utf8'), 'film')
})
