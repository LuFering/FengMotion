/**
 * 渲染共用模块。
 *
 * <p>统一工程（内置 {@code Film} 组件 + scenes props）与项目工程（agent 写的
 * Remotion 源码）除了「入口在哪、composition 叫什么」之外，其余步骤完全一样：
 * 找依赖、把工程复制到可写目录、打包、选 composition、渲染、按固定协议输出。
 * 这些踩过的坑（只读挂载、浏览器下载、stdout 只留结果）不该有两份实现，
 * 否则下次只修一边就会出现「统一工程能渲、项目工程不能渲」。</p>
 *
 * <p>所以这里只管共用流程，两个入口脚本各自决定 sourceRoot 与 compositionId。</p>
 */

import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { accessSync, constants as fsConstants, createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createTimelineCollector, timelineAdapter } from './timeline.mjs'
import { KIT_IMPORT, kitEntry, kitHash, normalizeKitVersion } from './kit/resolve.mjs'
import {
  readShotManifest,
  planShotCache,
  commitShotSegment,
  pruneShotCache,
  concatSegmentsWithFfmpeg,
  findFfmpeg,
} from './shot-proxy-cache.mjs'

/**
 * 递归复制目录。
 *
 * <p>不用 fs.promises.cp：部分 Node 版本对只读源目录行为不一致，
 * 而这里正好要处理「源可能只读」（AppImage 挂载点）的情形。</p>
 *
 * @param from 源目录
 * @param to 目标目录
 */
/** 复制工程时跳过的目录名。 */
/* .fengmotion 是后端的源码快照与元数据，environment 是只读外部环境上下文快照，工程源码不引用，
   复制进副本只会让打包缓存键无谓失效并拖慢渲染拷贝。 */
const SKIP_DIRS = new Set(['node_modules', '.cache', '.remotion', 'renders', '.git', '.fengmotion', 'environment'])

/** 向系统要一个当前空闲的本机端口（监听 0 号端口后立即释放）。 */
export function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

const BUNDLE_MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'], ['.mjs', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.json', 'application/json; charset=utf-8'], ['.map', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'], ['.png', 'image/png'], ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.webp', 'image/webp'],
  ['.gif', 'image/gif'], ['.woff', 'font/woff'], ['.woff2', 'font/woff2'], ['.ttf', 'font/ttf'], ['.otf', 'font/otf'],
  ['.mp3', 'audio/mpeg'], ['.wav', 'audio/wav'], ['.m4a', 'audio/mp4'], ['.mp4', 'video/mp4'], ['.webm', 'video/webm'],
])

/**
 * Serve a render bundle from a loopback-only read-only server. Only public assets get CORS;
 * the app bundle, chunks and source maps remain same-origin. API-shaped paths are unavailable.
 */
export async function startBundleServer(bundleDir) {
  const root = await realpath(bundleDir)
  const publicRoot = path.join(root, 'public')
  const publicCors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Content-Type',
    'Access-Control-Expose-Headers': 'Accept-Ranges, Content-Length, Content-Range, Last-Modified',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  }
  const server = createServer(async (request, response) => {
    const pathname = (() => {
      try { return decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname) }
      catch { return null }
    })()
    if (pathname === null) { response.writeHead(400).end('Bad path'); return }
    const isPublic = pathname.startsWith('/public/')
    if (request.method === 'OPTIONS') {
      if (!isPublic) { response.writeHead(404).end('Not found'); return }
      response.writeHead(204, publicCors).end()
      return
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405, {'Allow': 'GET, HEAD'}).end('Method not allowed'); return }
    let relative
    if (pathname === '/' || pathname === '/index.html') relative = 'index.html'
    else if (/^\/[a-zA-Z0-9_.-]+\.(?:js|js\.map|css|wasm|ico)$/.test(pathname)) relative = pathname.slice(1)
    else if (isPublic) relative = pathname.slice(1)
    else { response.writeHead(404).end('Not found'); return }

    const absolute = path.resolve(root, relative)
    if (!absolute.startsWith(root + path.sep) || (isPublic && !absolute.startsWith(publicRoot + path.sep))) {
      response.writeHead(404, isPublic ? publicCors : {}).end('Not found')
      return
    }
    let cursor = root
    for (const part of path.relative(root, absolute).split(path.sep)) {
      cursor = path.join(cursor, part)
      try { if ((await lstat(cursor)).isSymbolicLink()) { response.writeHead(404, isPublic ? publicCors : {}).end('Not found'); return } }
      catch { response.writeHead(404, isPublic ? publicCors : {}).end('Not found'); return }
    }
    const info = await stat(absolute).catch(() => null)
    if (!info?.isFile()) { response.writeHead(404, isPublic ? publicCors : {}).end('Not found'); return }
    const headers = {
      ...(isPublic ? publicCors : {}),
      'Content-Type': BUNDLE_MIME_TYPES.get(path.extname(absolute).toLowerCase()) ?? 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Last-Modified': info.mtime.toUTCString(),
      'Cache-Control': isPublic ? 'no-store' : 'no-cache',
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '')
    if (range && info.size) {
      const suffix = !range[1] && range[2] ? Number(range[2]) : null
      const start = suffix !== null ? Math.max(0, info.size - suffix) : Number(range[1] || 0)
      const end = suffix !== null ? info.size - 1 : range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1
      if ((!range[1] && !range[2]) || suffix === 0 || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= info.size) {
        response.writeHead(416, {...headers, 'Content-Range': `bytes */${info.size}`}).end()
        return
      }
      response.writeHead(206, {...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${info.size}`})
      if (request.method === 'HEAD') response.end()
      else createReadStream(absolute, {start, end}).on('error', () => response.destroy()).pipe(response)
      return
    }
    response.writeHead(200, {...headers, 'Content-Length': info.size})
    if (request.method === 'HEAD') response.end()
    else createReadStream(absolute).on('error', () => response.destroy()).pipe(response)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('bundle_server_address_unavailable')
  return {
    serveUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  }
}

export async function cpDir(from, to, exclude = [], relative = '') {
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true })) {
    const key = relative ? relative + '/' + entry.name : entry.name
    if (exclude.includes(key)) continue
    const src = path.join(from, entry.name)
    const dest = path.join(to, entry.name)
    /* 符号链接要跳过：agent 常为了自查在项目里建
       node_modules -> 别处的链接，copyfile 对指向目录的链接会报
       EISDIR，整个渲染就挂了。而且那种链接本来也不该被复制 ——
       真实依赖由 FENGMOTION_NODE_MODULES 统一提供。 */
    if (entry.isSymbolicLink()) continue
    if (entry.isDirectory()) {
      /* 这些目录不必复制：node_modules 可能是巨大或无效的依赖副本，
         .cache/.remotion 是上一轮渲染留下的缓存，renders 是产物。 */
      if (SKIP_DIRS.has(entry.name)) continue
      await cpDir(src, dest, exclude, key)
    } else if (entry.isFile()) {
      await copyFile(src, dest)
    }
  }
}

/**
 * 解析依赖所在目录。
 *
 * <p>顺序：环境变量 → 脚本旁 {@code node_modules}（安装态）→ {@code <repo>/frontend/node_modules} → {@code <repo>/node_modules}。
 * 逐个验证存在性：写死一条路径时目录改名会得到「Cannot find module」，
 * 而不是一句说清方向的错误。</p>
 *
 * @param helperDir 调用方脚本所在目录（用于推断仓库根）
 * @returns node_modules 绝对路径
 * @throws Error 都找不到
 */
export function resolveNodeModules(helperDir) {
  const fromEnv = process.env.FENGMOTION_NODE_MODULES?.trim()
  if (fromEnv) return fromEnv

  const repoRoot = path.resolve(helperDir, '..', '..')
  const candidates = [
    /* 安装态：依赖装在脚本旁的 remotion/node_modules（见 desktop/scripts/prepare-backend-resources.mjs） */
    path.join(helperDir, 'node_modules'),
    path.join(repoRoot, 'frontend', 'node_modules'),
    path.join(repoRoot, 'node_modules'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `找不到 node_modules，已尝试：${candidates.join('、')}。`
    + '请先在 frontend/ 下安装依赖，或设置 FENGMOTION_NODE_MODULES。',
  )
}

/**
 * 从指定 node_modules 里加载一个包。
 *
 * <p>用 createRequire 而不是普通 import：渲染脚本自身没有 node_modules，
 * 普通 import 解析不到。</p>
 *
 * @param nodeModules 依赖目录
 * @param specifier 包名
 * @returns 模块命名空间
 */
export async function loadFrom(nodeModules, specifier) {
  const requireFrom = createRequire(path.join(nodeModules, 'noop.js'))
  const resolved = requireFrom.resolve(specifier)
  return import(pathToFileUrl(resolved))
}

/**
 * 文件路径转 file:// URL（兼容 Windows）。
 *
 * @param p 路径
 * @returns URL
 */
export function pathToFileUrl(p) {
  return pathToFileURL(p).href
}

export async function runtimeVersions(nodeModules) {
  const versions = {}
  for (const name of ['remotion', '@remotion/renderer', '@remotion/bundler', 'react']) {
    const manifest = JSON.parse(await readFile(path.join(nodeModules, name, 'package.json'), 'utf8'))
    if (typeof manifest.version !== 'string' || !manifest.version.trim()) throw new Error(`渲染依赖缺少版本：${name}`)
    versions[name] = manifest.version
  }
  return versions
}

/**
 * 解析命令行参数。
 *
 * @param argv process.argv.slice(2)
 * @returns 参数表
 */
export function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]
    if (!key?.startsWith('--')) continue
    if (key === '--full-res' && (argv[i + 1] == null || argv[i + 1].startsWith('--'))) {
      out['full-res'] = 'true'
      i--
    } else out[key.slice(2)] = argv[i + 1]
  }
  return out
}

/**
 * 解析 --stills：逗号分隔的非负整数帧号，去重后保持原顺序。
 *
 * @param value 参数值
 * @returns 帧号数组
 */
export function parseStills(value) {
  const parts = String(value ?? '').split(',').map((part) => part.trim()).filter(Boolean)
  if (parts.length === 0) throw new Error('stills_invalid: --stills 需要逗号分隔的帧号，例如 0,30,149')
  const frames = []
  for (const part of parts) {
    if (!/^\d+$/.test(part)) throw new Error(`stills_invalid: 帧号必须是非负整数（收到 ${part}）`)
    const frame = Number(part)
    if (!frames.includes(frame)) frames.push(frame)
  }
  if (frames.length > 24) throw new Error('stills_invalid: 一次最多 24 帧')
  return frames
}

/**
 * 把工程复制到一个可写的临时目录。
 *
 * <p><strong>为什么必须复制</strong>：打包成 AppImage 后工程位于只读挂载点，
 * 而 Remotion / webpack 会往工程目录写 {@code node_modules/.cache} 与
 * {@code .remotion}。只读下报 EROFS/EACCES，最终表现为「输出不是合法 JSON」，
 * 真正原因埋在 stderr 里。复制几十 KB 源码远比逐个关缓存开关可靠。</p>
 *
 * @param sourceDir 源工程目录（含 entryPoint 的相对根）
 * @returns 临时工作目录
 */
export async function stageWritableCopy(sourceDir) {
  const workDir = path.join(os.tmpdir(), `fengmotion-render-${process.pid}-${Date.now()}`)
  await mkdir(workDir, { recursive: true })
  // 局部试片和可编辑副本不参与正式打包，保留其他工程已有的 qa 文件。
  await cpDir(sourceDir, workDir, ['qa/.fm-review'])
  return workDir
}

/**
 * 清理临时目录。
 *
 * @param workDir 目录
 */
export async function cleanup(workDir) {
  if (!workDir) return
  await rm(workDir, { recursive: true, force: true })
}

/**
 * 按固定协议往 stdout 写结果。
 *
 * <p>stdout 只放这一行 JSON：后端按它判断成败。日志一律走 stderr，
 * 混进来会让解析失败并掩盖真正原因。</p>
 *
 * @param payload 结果对象
 */
export function emitResult(payload) {
  writeStdout(JSON.stringify(payload) + '\n')
}

/**
 * 把渲染报错整理成「一句错误 + 出错文件行」，给出片前检查回灌给 Agent。
 *
 * <p>页面里抛的错（如模块顶层 TDZ：Cannot access 'X' before initialization）由 Remotion
 * 按 source map 还原成 {@code symbolicatedStackFrames}；取第一帧不在依赖里的位置。没有还原帧时
 * 从原始栈里找第一个 .tsx/.ts/.jsx/.js 位置。路径一律相对工程目录，不带本机绝对路径。</p>
 *
 * @param error   渲染抛出的错误
 * @param workDir 渲染用的工程副本目录（用来把绝对路径换成相对路径）
 * @returns 精简后的报错文本
 */
export function describeRenderError(error, workDir) {
  const message = String(error?.message ?? error ?? '渲染失败').split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 3).join(' ')
  const location = renderErrorLocation(error, workDir)
  return location ? `${message}（位置：${location}）` : message
}

function renderErrorLocation(error, workDir) {
  const frames = Array.isArray(error?.symbolicatedStackFrames) ? error.symbolicatedStackFrames : []
  for (const frame of frames) {
    const file = relativeSource(frame?.originalFileName, workDir)
    if (file && Number.isInteger(frame?.originalLineNumber)) return `${file} 第 ${frame.originalLineNumber} 行`
  }
  const stack = typeof error?.stack === 'string' ? error.stack : ''
  for (const match of stack.matchAll(/([^\s()]+\.(?:tsx|ts|jsx|js|mjs)):(\d+)(?::\d+)?/g)) {
    const file = relativeSource(match[1], workDir)
    if (file) return `${file} 第 ${match[2]} 行`
  }
  /* 选合成（--meta-only）时页面抛的错常常一帧栈都没有：TDZ 报错按名字回源码里找它的声明。 */
  const tdz = /Cannot access '([A-Za-z_$][\w$]*)' before initialization/.exec(String(error?.message ?? ''))
  return tdz ? declarationLocation(tdz[1], workDir) : null
}

/** 在工程源码（src/ 与根目录，跳过依赖与点目录）里找 {@code name} 的 const/let/class/function 声明位置。 */
function declarationLocation(name, workDir) {
  if (typeof workDir !== 'string' || !workDir) return null
  const pattern = new RegExp(`^\\s*(?:export\\s+)?(?:const|let|class|function)\\s+${name.replace(/\$/g, '\\$')}\\b`)
  const queue = ['']
  let seen = 0
  while (queue.length && seen < 400) {
    const dir = queue.shift()
    let entries
    try { entries = readdirSync(path.join(workDir, dir), { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue
      const rel = dir ? `${dir}/${entry.name}` : entry.name
      if (entry.isDirectory()) { if (!dir || dir.split('/').length < 4) queue.push(rel); continue }
      if (!/\.(?:tsx|ts|jsx|js|mjs)$/.test(entry.name)) continue
      seen += 1
      let lines
      try { lines = readFileSync(path.join(workDir, rel), 'utf8').split('\n') } catch { continue }
      const index = lines.findIndex((line) => pattern.test(line))
      if (index >= 0) return `${rel} 第 ${index + 1} 行声明了 ${name}，但在这之前就被用到`
    }
  }
  return null
}

/** 把 source map 里的文件名换成工程内相对路径；依赖、打包产物与工程外的文件返回 null。 */
function relativeSource(name, workDir) {
  if (typeof name !== 'string' || !name) return null
  let file = name.replace(/^webpack:\/\/[^/]*\//, '').replace(/^file:\/\//, '').replace(/\\/g, '/')
  const root = typeof workDir === 'string' && workDir ? workDir.replace(/\\/g, '/').replace(/\/$/, '') + '/' : null
  if (root && file.startsWith(root)) file = file.slice(root.length)
  file = file.replace(/^\.\//, '')
  if (file.startsWith('/') || /^[A-Za-z]:\//.test(file) || file.startsWith('..')) return null
  if (/(^|\/)node_modules\//.test(file) || /^(webpack|http|https):/.test(file) || file.startsWith('.fengmotion-')) return null
  return file
}

/* 模块加载时保存真正的 stdout 写入：routeLogsToStderr 之后只有 emitResult 还能写 stdout。 */
const writeStdout = process.stdout.write.bind(process.stdout)

/**
 * 把其余 stdout 输出（Remotion 的 Log.info / console.log，如浏览器下载进度）转到 stderr。
 *
 * <p>实测未传浏览器时下载日志会在结果 JSON 前占十几行 stdout。Java 目前只取最后一行，
 * 但协议本身要求 stdout 只有结果。只给渲染入口调用；自行写 stdout 的脚本不要调用。</p>
 */
export function routeLogsToStderr() {
  process.stdout.write = (chunk, encoding, callback) => process.stderr.write(chunk, encoding, callback)
}

const BROWSER_PLATFORM = {
  'linux:x64': 'linux64', 'linux:arm64': 'linux-arm64',
  'darwin:x64': 'mac-x64', 'darwin:arm64': 'mac-arm64', 'win32:x64': 'win64',
}

/** 按 Remotion 的目录约定，给出某个 .remotion 目录下 headless shell 的可执行文件与版本文件。 */
function headlessShellIn(downloadsRoot) {
  const platform = BROWSER_PLATFORM[`${process.platform}:${os.arch()}`]
  if (!platform) return null
  const exe = platform === 'win64' ? 'chrome-headless-shell.exe'
    : platform === 'linux-arm64' ? 'headless_shell' : 'chrome-headless-shell'
  const folder = path.join(downloadsRoot, 'chrome-headless-shell')
  return {
    executable: path.join(folder, platform, `chrome-headless-shell-${platform}`, exe),
    versionFile: path.join(folder, 'VERSION'),
  }
}

/** Remotion 本版本测试过的浏览器版本；renderer 的 exports 不开放该常量，按源文件读取。 */
async function testedBrowserVersion(nodeModules) {
  const file = path.join(nodeModules, '@remotion', 'renderer', 'dist', 'browser', 'get-chrome-download-url.js')
  const match = /TESTED_VERSION\s*=\s*'([^']+)'/.exec(await readFile(file, 'utf8'))
  if (!match) throw new Error('无法读取 Remotion 要求的浏览器版本')
  return match[1]
}

async function readyBrowser(downloadsRoot, version) {
  const shell = headlessShellIn(downloadsRoot)
  if (!shell || !existsSync(shell.executable)) return null
  try {
    return (await readFile(shell.versionFile, 'utf8')).trim() === version ? shell.executable : null
  } catch { return null }
}

/** 浏览器下载缓存目录：FENGMOTION_BROWSER_CACHE，否则按平台放在用户缓存目录。 */
export function browserCacheDir() {
  const fromEnv = process.env.FENGMOTION_BROWSER_CACHE?.trim()
  if (fromEnv) return path.resolve(fromEnv)
  return path.join(userCacheRoot(), 'remotion-browser')
}

/** 按平台的用户缓存目录下的 fengmotion 子目录。 */
function userCacheRoot() {
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Caches')
      : (process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'))
  return path.join(base, 'fengmotion')
}

/** 打包缓存目录：FENGMOTION_BUNDLE_CACHE，否则放在用户缓存目录。 */
export function bundleCacheDir() {
  const fromEnv = process.env.FENGMOTION_BUNDLE_CACHE?.trim()
  if (fromEnv) return path.resolve(fromEnv)
  return path.join(userCacheRoot(), 'remotion-bundle')
}

/** 目录锁：多个渲染同时缺浏览器时只下载一次；超过 15 分钟未释放视为残留。 */
async function acquireLock(dir, { staleMs = 15 * 60_000, waitMs = 20 * 60_000 } = {}) {
  const started = Date.now()
  for (;;) {
    try {
      await mkdir(dir)
      return () => rm(dir, { recursive: true, force: true })
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      try {
        if (Date.now() - (await stat(dir)).mtimeMs > staleMs) { await rm(dir, { recursive: true, force: true }); continue }
      } catch { continue }
      if (Date.now() - started > waitMs) throw new Error('browser_download_busy: 等待其他渲染下载浏览器超时')
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
}

/**
 * 确定渲染用的浏览器。
 *
 * <p>根因（2026-11-24 实测）：Remotion 从 cwd 向上找最近的 package.json，把浏览器下到其旁
 * node_modules/.remotion。渲染先 chdir 到临时副本，副本带着项目的 package.json，于是每次
 * 出片都把 92MB 浏览器下进临时目录、结束时随目录删除，本机每次约 165 秒。</p>
 *
 * <p>顺序：显式路径 → 共享依赖旁已有且版本一致的浏览器 → 固定缓存目录 → 下载到固定缓存目录。
 * 不先用 ensureBrowser 试探共享目录：它内部串成一条 Promise 链，一次失败后同进程的后续调用都会失败。</p>
 *
 * @returns {{path: string, source: 'explicit'|'shared'|'cache'|'downloaded'}}
 */
export async function resolveBrowser({ nodeModules, browser }) {
  if (browser) {
    if (!existsSync(browser)) throw new Error(`browser_not_found: 指定的浏览器不存在：${browser}`)
    return { path: browser, source: 'explicit' }
  }
  const version = await testedBrowserVersion(nodeModules)
  const shared = await readyBrowser(path.join(nodeModules, '.remotion'), version)
  if (shared) return { path: shared, source: 'shared' }

  const cacheDir = browserCacheDir()
  const downloadsRoot = path.join(cacheDir, 'node_modules', '.remotion')
  const cached = await readyBrowser(downloadsRoot, version)
  if (cached) return { path: cached, source: 'cache' }

  await mkdir(cacheDir, { recursive: true })
  const manifest = path.join(cacheDir, 'package.json')
  if (!existsSync(manifest)) await writeFile(manifest, '{"name":"fengmotion-browser-cache","private":true}\n')
  const release = await acquireLock(path.join(cacheDir, '.download.lock'))
  const previous = process.cwd()
  try {
    const ready = await readyBrowser(downloadsRoot, version)
    if (ready) return { path: ready, source: 'cache' }
    process.chdir(cacheDir)
    const { ensureBrowser } = await loadFrom(nodeModules, '@remotion/renderer')
    let reported = -10
    process.stderr.write('stage browser-download 0%\n')
    await ensureBrowser({
      browserExecutable: null, chromeMode: 'headless-shell', logLevel: 'warn',
      onBrowserDownload: () => ({ version: null, onProgress: ({ percent }) => {
        const pct = Math.floor(percent * 100)
        if (pct >= reported + 10 || (pct === 100 && reported < 100)) { reported = pct; process.stderr.write(`stage browser-download ${pct}%\n`) }
      } }),
    })
    const downloaded = await readyBrowser(downloadsRoot, version)
    if (!downloaded) throw new Error(`browser_download_failed: 下载后仍找不到版本 ${version} 的浏览器`)
    return { path: downloaded, source: 'downloaded' }
  } finally {
    process.chdir(previous)
    await release()
  }
}

/** 长片代理给前台留出至少一个逻辑核心。每个页面预留约 3 GiB，内存紧张时仍走单页。 */
export function longProxyConcurrency({
  cores = os.availableParallelism(), available = process.availableMemory?.() ?? os.freemem(),
  configured = process.env.FENGMOTION_RENDER_CONCURRENCY,
} = {}) {
  const cap = configured ? renderConcurrency(configured) : 3
  return Math.max(1, Math.min(3, cap, cores - 1, Math.floor(available / (3 * 1024 ** 3))))
}

function limitEncoderThreads({ args }) {
  // 并行编码时 x264 在 pre-stitcher，串行时在 stitcher。音频和已编码视频的流复制保持原样。
  const video = args.indexOf('-c:v')
  if (video < 0 || args[video + 1] !== 'libx264') return args
  return [...args.slice(0, -1), '-threads:v', '1', args.at(-1)]
}

/**
 * 画质档位。不叫 draft：outputMode=draft 已表示「AI 只改工作稿、不出片」。
 *
 * <p>实测（2026-11-24，Autumn 1920×1080 前 90 帧，12 核，单次）：默认 45.9 秒；
 * 只放宽编码 37.5 秒；再把并发调到 12 反而 44.1 秒；分辨率减半 13.1 秒。
 * 耗时主要在浏览器截帧，所以预览档靠 scale 提速。</p>
 *
 * <p>scale 只改输出像素，回报的 composition 宽高不变，后端规格校验照常通过；
 * 长片后台代理进一步缩小并快速编码，确认时按 final 重新渲染。</p>
 */
export function renderQuality(value) {
  const name = value === undefined || value === null || value === '' ? 'final' : String(value)
  if (!['final', 'preview', 'background'].includes(name)) {
    throw new Error(`invalid_quality: quality 只能是 preview、background 或 final，收到 ${name}`)
  }
  return {
    name,
    mediaOptions({ width, height, fps, durationInFrames }) {
      if (name === 'final') return {}
      const long = name === 'background' && fps > 0 && durationInFrames > fps * 60
      // 长片优先缩至 1/3（1080p → 360p）。非常规尺寸沿用能整除的档位，保持像素比例与偶数边长。
      const divisor = (long ? [3, 4, 2] : [2]).find(d => width % (2 * d) === 0 && height % (2 * d) === 0)
      return {
        crf: 28, x264Preset: long ? 'ultrafast' : 'veryfast', jpegQuality: long ? 60 : 70,
        // h264 要求宽高为偶数。没有合适的缩放比例时保留原尺寸，避免改变合成布局。
        ...(divisor ? { scale: 1 / divisor } : {}),
        // 用合成的实际帧率限制寻帧距离。Remotion 4.0.519 对 .mp4 自动以 -movflags faststart 最终封装。
        gopSize: Math.max(1, Math.round(fps / 2)),
        ...(name === 'background' ? {
          concurrency: long ? longProxyConcurrency() : 1,
          offthreadVideoThreads: 1, ffmpegOverride: limitEncoderThreads,
        } : {}),
      }
    },
  }
}

/** 打包缓存格式版本：改 bundlerOverride 或适配器生成方式时加一，让旧缓存失效。
 *  v4：在 timelineAdapter 顶部注入 Canvas2D 清屏提交防残影守卫（canvas-clear-guard.mjs）。 */
const BUNDLE_CACHE_FORMAT = 4
/** 最多保留的打包结果数，按最近使用时间淘汰。 */
const BUNDLE_CACHE_KEEP = 16
const BUNDLE_COMPLETE_MARK = '.fengmotion-bundle-complete'

function hashFile(file, hash) {
  return new Promise((resolve, reject) => {
    createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', resolve)
  })
}

/** 按相对路径排序逐个哈希目录内容（路径、大小、内容）；跳过符号链接，与 cpDir 一致。 */
async function hashTree(root, hash, rel = '') {
  const entries = await readdir(path.join(root, rel), { withFileTypes: true })
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const entry of entries) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      hash.update(`dir ${childRel}\n`)
      await hashTree(root, hash, childRel)
    } else if (entry.isFile()) {
      const file = path.join(root, childRel)
      hash.update(`file ${childRel} ${(await stat(file)).size}\n`)
      await hashFile(file, hash)
    }
  }
}

/**
 * 打包缓存键：工作目录全部内容（含生成的装配入口与轨道适配器）+ 入口相对路径 + 依赖目录与版本。
 * 副本路径每次不同，所以只用相对路径；复制只要几毫秒，读一遍源码的代价同量级。
 */
async function bundleCacheKey({ workDir, entryPoint, nodeModules, kitVersion }) {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({
    format: BUNDLE_CACHE_FORMAT,
    platform: process.platform,
    entry: path.relative(workDir, entryPoint).split(path.sep).join('/'),
    nodeModules: path.resolve(nodeModules),
    versions: await runtimeVersions(nodeModules),
    /* kit 不在工作目录里，必须单独进键：kit 源码变了不能命中旧打包。 */
    kit: { version: kitVersion, hash: kitHash(kitVersion) },
  }) + '\n')
  await hashTree(workDir, hash)
  return hash.digest('hex').slice(0, 32)
}

async function pruneBundleCache(cacheDir) {
  const kept = []
  for (const entry of await readdir(cacheDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const dir = path.join(cacheDir, entry.name)
    try {
      if (entry.name.startsWith('.tmp-')) {
        /* 残留暂存目录（进程被杀或改名失败）：一小时后清理。 */
        if (Date.now() - (await stat(dir)).mtimeMs > 60 * 60_000) await rm(dir, { recursive: true, force: true })
        continue
      }
      kept.push({ dir, usedAt: (await stat(path.join(dir, BUNDLE_COMPLETE_MARK))).mtimeMs })
    } catch {
      await rm(dir, { recursive: true, force: true })
    }
  }
  kept.sort((a, b) => b.usedAt - a.usedAt)
  for (const { dir } of kept.slice(BUNDLE_CACHE_KEEP)) await rm(dir, { recursive: true, force: true })
}

const CACHE_STORAGE_ERROR_CODES = new Set(['EACCES', 'EDQUOT', 'EMFILE', 'ENFILE', 'ENOENT', 'ENOSPC', 'ENOTDIR', 'EPERM', 'EROFS'])

class BundleCacheStorageError extends Error {
  constructor(cacheDir, cause) {
    super(`bundle cache storage unavailable at ${cacheDir}: ${cause?.message ?? cause}`, { cause })
    this.name = 'BundleCacheStorageError'
    this.cacheDir = cacheDir
  }
}

/** 检查缓存目录确实可写；有些 Agent 沙箱对 home cache 返回成功但实际创建临时子目录时会 ENOENT。 */
async function verifyBundleCacheWritable(cacheDir) {
  const probe = path.join(cacheDir, `.fengmotion-write-${process.pid}-${randomUUID()}`)
  try {
    await mkdir(cacheDir, { recursive: true })
    await writeFile(probe, '', { flag: 'wx' })
  } catch (error) {
    throw new BundleCacheStorageError(cacheDir, error)
  } finally {
    await rm(probe, { force: true }).catch(() => {})
  }
}

function failedInsideCache(error, cacheDir) {
  const candidate = error?.path ?? error?.cause?.path
  const code = error?.code ?? error?.cause?.code
  if (!CACHE_STORAGE_ERROR_CODES.has(code)) return false
  if (typeof candidate === 'string') {
    const resolved = path.resolve(candidate)
    const root = path.resolve(cacheDir)
    return resolved === root || resolved.startsWith(root + path.sep)
  }
  return String(error?.message ?? error).includes(cacheDir)
}

async function buildCachedBundleAt({ cacheDir, key, build }) {
  await verifyBundleCacheWritable(cacheDir)
  const target = path.join(cacheDir, key)
  const mark = path.join(target, BUNDLE_COMPLETE_MARK)
  if (existsSync(mark)) {
    const now = new Date()
    await utimes(mark, now, now).catch(() => {})
    return { serveUrl: target, source: 'cache' }
  }

  const staging = path.join(cacheDir, `.tmp-${randomUUID()}`)
  try {
    await build(staging)
    await writeFile(path.join(staging, BUNDLE_COMPLETE_MARK), key + '\n')
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => {})
    if (failedInsideCache(error, cacheDir)) throw new BundleCacheStorageError(cacheDir, error)
    throw error
  }
  try {
    await rename(staging, target)
  } catch (error) {
    if (existsSync(mark)) {
      await rm(staging, { recursive: true, force: true })
      return { serveUrl: target, source: 'cache' }
    }
    if (failedInsideCache(error, cacheDir)) throw new BundleCacheStorageError(cacheDir, error)
    /* 改名失败（如 Windows 上文件被占用）：本次直接用暂存目录，残留由 pruneBundleCache 清理。 */
    process.stderr.write(`bundle cache store failed: ${error?.message ?? error}\n`)
    return { serveUrl: staging, source: 'uncached' }
  }
  await pruneBundleCache(cacheDir).catch((error) => process.stderr.write(`bundle cache prune failed: ${error?.message ?? error}\n`))
  return { serveUrl: target, source: 'built' }
}

/**
 * 按内容缓存整份打包结果。
 *
 * <p>不用 Remotion 自带的 webpack 缓存：它的键是整份配置的 md5，含临时副本的绝对路径，
 * 每次都不同；缓存目录又落在副本里，出片结束随副本删除。实测 90 帧工程 12 秒里打包占 6.7 秒。</p>
 *
 * <p>未命中时打包到暂存目录，写完成标记后整体改名，并发出片不会读到写了一半的结果；
 * 别的进程先放好同一份时直接用它。先实测全局缓存可写，目录或暂存文件写入失败时
 * 仅对缓存存储错误回退一次到 workDir/.cache/fengmotion-render；局部缓存也不可用才不缓存。
 * 打包本身报错（工程编译失败）照常抛出，不重复打包。</p>
 *
 * @param build (outDir) => Promise，执行一次实际打包
 * @returns {{serveUrl: string, source: 'cache'|'built'|'uncached'|'disabled'|'workdir-cache'|'workdir-built'|'workdir-uncached'}}
 */
export async function cachedBundle({ workDir, entryPoint, nodeModules, kitVersion, build }) {
  const inWorkDir = path.join(workDir, '.fengmotion-bundle')
  if (process.env.FENGMOTION_BUNDLE_CACHE_DISABLE === '1') return { serveUrl: await build(inWorkDir), source: 'disabled' }
  let key
  try {
    key = await bundleCacheKey({ workDir, entryPoint, nodeModules, kitVersion })
  } catch (error) {
    process.stderr.write(`bundle cache key unavailable: ${error?.message ?? error}\n`)
    return { serveUrl: await build(inWorkDir), source: 'uncached' }
  }

  const globalCacheDir = bundleCacheDir()
  try {
    return await buildCachedBundleAt({ cacheDir: globalCacheDir, key, build })
  } catch (error) {
    if (!(error instanceof BundleCacheStorageError)) throw error
    process.stderr.write(`bundle cache unavailable; trying work directory cache: ${error.message}\n`)
  }

  const localCacheDir = path.join(workDir, '.cache', 'fengmotion-render')
  try {
    const result = await buildCachedBundleAt({ cacheDir: localCacheDir, key, build })
    return { ...result, source: `workdir-${result.source}` }
  } catch (error) {
    if (!(error instanceof BundleCacheStorageError)) throw error
    process.stderr.write(`work directory bundle cache unavailable; building without cache: ${error.message}\n`)
    return { serveUrl: await build(inWorkDir), source: 'uncached' }
  }
}

/**
 * 渲染一个 composition 并输出结果。
 *
 * @param options.nodeModules 依赖目录
 * @param options.workDir 可写工作目录（已 chdir 之前调用）
 * @param options.entryPoint 打包入口（绝对路径）
 * @param options.compositionId composition ID
 * @param options.props 输入 props
 * @param options.out 输出文件
 * @param options.browser 浏览器可执行文件路径，可为 null
 * @returns 渲染结果摘要
 */
export async function renderProject(options) {
  /* 先校验档位：参数错误不该等打包完才报。 */
  let quality = renderQuality(options.quality)
  const { bundle } = await loadFrom(options.nodeModules, '@remotion/bundler')
  const { renderMedia, renderFrames, renderStill, selectComposition, openBrowser } = await loadFrom(options.nodeModules, '@remotion/renderer')

  /* chdir 到可写目录：Remotion / webpack 会往「当前工作目录」写 .cache 等文件，
     只读镜像下直接 EACCES，仅复制源码不够。
     浏览器不在副本里下载（见 resolveBrowser）；打包结果按内容缓存（见 cachedBundle）。 */
  process.chdir(options.workDir)

  const collector = createTimelineCollector()
  const adapter = await timelineAdapter(options.workDir, options.nodeModules, collector.prefix, options.captions)
  let reportedBundle = -25
  /* 动效组件包：项目里 import '@fengmotion/kit'，按项目锁定的版本解析到运行时里的 kit/vN。 */
  const kitVersion = normalizeKitVersion(options.kitVersion)
  const kitEntryFile = kitEntry(kitVersion)
  const bundled = await cachedBundle({
    workDir: options.workDir,
    entryPoint: options.entryPoint,
    nodeModules: options.nodeModules,
    kitVersion,
    build: (outDir) => bundle({ entryPoint: options.entryPoint, outDir,
      enableCaching: false,
      /* 显式指定根目录与 public/：不传时 Remotion 按「入口往上最近的 package.json」推断，
         项目里放了 package.json 或上层目录有一个时 staticFile() 就会指错地方。
         工作目录是项目（或工作副本）的完整拷贝，public/ 就是项目的 public/。 */
      rootDir: options.workDir,
      publicDir: path.join(options.workDir, 'public'),
      onProgress: (pct) => {
        if (pct >= reportedBundle + 25) { reportedBundle = pct; process.stderr.write(`stage bundle ${Math.floor(pct)}%\n`) }
      },
      bundlerOverride: config => {
        const { remotion: original, ...alias } = config.resolve.alias
        const capture = {
          test: /[\\/]remotion[\\/]dist[\\/]esm[\\/]index\.mjs$/,
          loader: fileURLToPath(new URL('./sequence-window.mjs', import.meta.url)),
        }
        return { ...config, module: { ...config.module, rules: [capture, ...config.module.rules] },
          resolve: { ...config.resolve,
          alias: { ...alias, 'remotion$': adapter, [`${KIT_IMPORT}$`]: kitEntryFile },
          modules: [options.nodeModules, ...(config.resolve.modules || ['node_modules'])] } }
      },
    }),
  })
  process.stderr.write(`stage bundle ${bundled.source}\n`)

  /* browserExecutable 必须同时给 selectComposition：
     只给 renderMedia 的话，selectComposition 会先去找 Chrome Headless Shell，
     找不到就下载 90MB —— 用户首次渲染会平白等一次大文件下载。 */
  const browserChoice = await resolveBrowser({ nodeModules: options.nodeModules, browser: options.browser || null })
  const browserExecutable = browserChoice.path
  const gl = renderGl()
  const chromiumOptions = gl ? { gl } : undefined
  process.stderr.write(`stage browser ${browserChoice.source} gl=${gl ?? 'default'}\n`)

  /* 渲染服务端口由系统分配：Remotion 默认从 3000 起找空闲端口，多个渲染（两个创作任务 + 自检截帧）
     同时启动时会互相抢到同一端口，校验时拿到别人的页面而失败。先向系统要一个空闲端口再固定使用。 */
  const port = await freePort()
  const server = await startBundleServer(bundled.serveUrl)
  const serveUrl = server.serveUrl
  try {
  const composition = await selectComposition({
    serveUrl,
    id: options.compositionId,
    inputProps: options.props,
    browserExecutable,
    ...(chromiumOptions ? { chromiumOptions } : {}),
    port,
  })

  process.stderr.write(`stage render ${composition.durationInFrames} frames\n`)
  const lastProgress = { pct: -5, at: 0 }
  const shared = {
    composition,
    serveUrl,
    inputProps: options.props,
    browserExecutable,
    ...(chromiumOptions ? { chromiumOptions } : {}),
    port,
    onArtifact: collector.onArtifact,
  }
  // 仅由平台预热显式开启。短片沿用正式出片的完整编码路径，长片和独立 CLI 保留快速代理。
  if (options.preferFinal && quality.name === 'background' && composition.durationInFrames <= composition.fps * 60) {
    quality = renderQuality('final')
  }
  let stills, contactSheet
  if (options.stillFrames !== undefined) {
    /* 自检用的多帧静图：一次打包、一次选 composition，逐帧 renderStill。
       比逐帧调用 --frame 省掉每次重复打包，比整段渲染 MP4 再抽帧省掉编码。 */
    const frames = options.stillFrames
    if (!Array.isArray(frames) || frames.length === 0 || frames.length > 24) {
      throw new Error('stills_invalid: 需要 1–24 个帧号')
    }
    for (const frame of frames) {
      if (!Number.isInteger(frame) || frame < 0 || frame >= composition.durationInFrames) {
        throw new Error(`frame_out_of_range: frame must be between 0 and ${composition.durationInFrames - 1}（收到 ${frame}）`)
      }
    }
    await mkdir(options.outDir, { recursive: true })
    stills = []
    const format = resolveStillsFormat(options.stillFormat)
    const ext = format === 'png' ? 'png' : 'jpg'
    const scale = options.fullRes ? 1 : stillScale(composition)
    const browser = await openBrowser('chrome', { browserExecutable, chromiumOptions })
    try {
      for (const frame of frames) {
        const file = path.join(options.outDir, `frame-${String(frame).padStart(5, '0')}.${ext}`)
        await renderStill({ ...shared, puppeteerInstance: browser, frame, imageFormat: format,
          ...(format === 'jpeg' ? { jpegQuality: 85 } : {}), scale, output: file })
        const info = await stat(file)
        if (!options.fullRes && format === 'jpeg' && info.size > 250_000) {
          await renderStill({ ...shared, puppeteerInstance: browser, frame, imageFormat: format,
            jpegQuality: 70, scale: scale * 0.8, output: file })
        }
        process.stderr.write(`still ${frame} ${file}\n`)
        stills.push({ frame, file })
      }
      if (frames.length > 1) {
        contactSheet = path.join(options.outDir, 'contact-sheet.jpg')
        await writeContactSheet(browser, stills, composition, format, contactSheet)
      }
    } finally {
      await browser.close({ silent: true })
    }
  } else if (options.stillFrame !== undefined) {
    if (!Number.isInteger(options.stillFrame) || options.stillFrame < 0 || options.stillFrame >= composition.durationInFrames) {
      throw new Error(`frame_out_of_range: frame must be between 0 and ${composition.durationInFrames - 1}`)
    }
    await renderStill({ ...shared, frame: options.stillFrame, imageFormat: 'png', output: options.out })
  } else if (options.reviewRange) {
    const { from, to } = options.reviewRange
    const start = Math.floor(from * composition.fps)
    const end = Math.min(composition.durationInFrames, Math.ceil(to * composition.fps))
    if (!(start >= 0 && end > start)) throw new Error('试片范围不在合成内')
    await renderMedia({ ...shared, codec: 'h264', concurrency: renderConcurrency(),
      ...renderQuality('preview').mediaOptions(composition), frameRange: [start, end - 1],
      outputLocation: options.out })
  } else if (options.metaOnly) {
    /* 只取合成元数据（时长、尺寸、帧率）给需求核对用：不渲染任何帧。打包结果按内容缓存，随后出片不会重复打包。 */
  } else if (options.timelineOnly) {
    if (options.captions || !options.assemblyTimeline) await renderFrames({...shared, imageFormat: 'none', outputDir: null,
      concurrency: 1, onStart: () => {}, onFrameUpdate: n => {
        if (options.captions && n % 100 === 0) process.stderr.write(`caption frame ${n}\n`)
      }})
  } else {
    const isProxyQuality = quality.name === 'preview' || quality.name === 'background'
    const shotManifest = isProxyQuality && options.projectDir
      ? readShotManifest(options.projectDir, composition.durationInFrames)
      : null
    const ffmpegBin = shotManifest ? await findFfmpeg() : null
    let assembled = false
    if (shotManifest && ffmpegBin) {
      try {
        const cacheDir = path.join(options.projectDir, '.fengmotion', 'preview-cache', 'shots')
        const baseKey = JSON.stringify({
          quality: quality.name,
          bundleFormat: BUNDLE_CACHE_FORMAT,
          width: composition.width,
          height: composition.height,
          fps: composition.fps,
          kit: kitHash(kitVersion),
          gl: gl ?? 'default',
          accel: renderAcceleration(),
        })
        const plan = planShotCache({ manifest: shotManifest, cacheDir, baseKey })
        process.stderr.write(`stage shot-cache total=${plan.segments.length} hits=${plan.hits.length} misses=${plan.misses.length}\n`)
        await mkdir(cacheDir, { recursive: true })
        const totalMissFrames = plan.misses.reduce((sum, s) => sum + s.durationInFrames, 0) || 1
        let doneMissFrames = 0
        let doneHitFrames = plan.hits.reduce((sum, s) => sum + s.durationInFrames, 0)
        for (const seg of plan.misses) {
          const tmpSeg = `${seg.file}.tmp-${process.pid}-${randomUUID()}.mp4`
          try {
            await renderMedia({
              ...shared,
              codec: 'h264',
              hardwareAcceleration: renderAcceleration(),
              concurrency: renderConcurrency(),
              ...quality.mediaOptions(composition),
              frameRange: [seg.from, seg.to - 1],
              outputLocation: tmpSeg,
              onProgress: ({ progress, renderedFrames, encodedFrames }) => {
                const overall = (doneHitFrames + doneMissFrames + progress * seg.durationInFrames) / composition.durationInFrames
                const pct = Math.min(99, Math.floor(overall * 100))
                const now = Date.now()
                if (pct >= lastProgress.pct + 5 || now - lastProgress.at >= 5000) {
                  lastProgress.pct = pct
                  lastProgress.at = now
                  process.stderr.write(`progress ${pct}% frames ${renderedFrames ?? 0}/${totalMissFrames} encoded ${encodedFrames ?? 0}\n`)
                }
              },
            })
            await commitShotSegment(tmpSeg, seg.file)
            doneMissFrames += seg.durationInFrames
          } catch (segErr) {
            await rm(tmpSeg, { force: true }).catch(() => undefined)
            throw segErr
          }
        }
        await concatSegmentsWithFfmpeg({ ffmpegBin, segments: plan.segments, outputPath: options.out })
        pruneShotCache(cacheDir, plan.segments.map((s) => s.file))
        process.stderr.write(`progress 100% frames ${composition.durationInFrames}/${composition.durationInFrames} encoded ${composition.durationInFrames}\n`)
        assembled = true
      } catch (cacheErr) {
        process.stderr.write(`shot-cache fallback to full render: ${cacheErr?.message ?? cacheErr}\n`)
      }
    }
    if (!assembled) {
      await renderMedia({
        ...shared,
        codec: 'h264',
        hardwareAcceleration: renderAcceleration(),
        /* 桌面同时有制作、自检与预览；Remotion 按 CPU 默认开的页面会让 16GB 机器耗尽内存。
           默认单页渲染，显式环境变量可调到 2–4。长片后台代理按剩余资源单独限流。 */
        concurrency: renderConcurrency(),
        ...quality.mediaOptions(composition),
        outputLocation: options.out,
        /* 进度行兼作心跳：Java 按 stderr 是否增长判断渲染是否卡住。
           原先只在 25% 整数倍写，Autumn 两行间隔约 60 秒，长片更久，不能当心跳；
           现改为每涨 5% 或距上一行超过 5 秒写一行。 */
        onProgress: ({ progress, renderedFrames, encodedFrames }) => {
          const pct = Math.floor(progress * 100)
          const now = Date.now()
          if (pct >= lastProgress.pct + 5 || now - lastProgress.at >= 5000 || (pct === 100 && lastProgress.pct < 100)) {
            lastProgress.pct = pct
            lastProgress.at = now
            process.stderr.write(`progress ${pct}% frames ${renderedFrames ?? 0}/${composition.durationInFrames} encoded ${encodedFrames ?? 0}\n`)
          }
        },
      })
    }
  }

  return {
    durationInFrames: composition.durationInFrames,
    width: composition.width,
    height: composition.height,
    fps: composition.fps,
    browserSource: browserChoice.source,
    bundleSource: bundled.source,
    quality: quality.name,
    finalProfile: quality.name === 'final' ? JSON.stringify({
      codec: 'h264', hardwareAcceleration: renderAcceleration(), gl, bundleFormat: BUNDLE_CACHE_FORMAT,
      kit: kitHash(kitVersion), ...quality.mediaOptions(composition),
    }) : null,
    /* 静图自检只渲染零散几帧，轨道必然不完整，不采集也不报回退诊断。 */
    ...(stills ? { stills, ...(contactSheet ? { contactSheet, hint: '可先看 contact-sheet.jpg，再按帧号查看单帧细节。' } : {}) } : options.metaOnly || options.reviewRange ? {} : { sequences: options.captions ? collector.bounds(composition, options.captions.length) : options.assemblyTimeline ?? collector.manifest(composition) }),
  }
  } finally {
    await server.close()
  }
}

function defaultLinuxNvencAvailable() {
  try {
    accessSync('/dev/nvidiactl', fsConstants.R_OK | fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

/** 编码器与 Chromium GL 后端独立。自动模式在 Linux 仅在存在 NVIDIA 设备节点时启用 if-possible，
 *  因为 Remotion 预编译 Linux ffmpeg 仅编入 h264_nvenc，无 CUDA 驱动时不会自动回退而是直接 EPIPE 崩溃。 */
export function renderAcceleration(
  value = process.env.FENGMOTION_HARDWARE_ENCODING,
  platform = process.platform,
  linuxNvencAvailable = defaultLinuxNvencAvailable,
) {
  if (value !== 'auto') return 'disable'
  if (platform === 'linux') {
    const ok = typeof linuxNvencAvailable === 'function' ? linuxNvencAvailable() : Boolean(linuxNvencAvailable)
    return ok ? 'if-possible' : 'disable'
  }
  return 'if-possible'
}

export function renderConcurrency(value = process.env.FENGMOTION_RENDER_CONCURRENCY) {
  if (value === undefined || value === '') return 1
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) {
    throw new Error('render_concurrency_invalid: 渲染并发必须是 1–4 的整数')
  }
  return parsed
}

const VALID_GL = new Set(['angle', 'vulkan', 'egl', 'angle-egl', 'swiftshader', 'swangle'])

function defaultLinuxDriAvailable() {
  try {
    accessSync('/dev/dri/renderD128', fsConstants.R_OK | fsConstants.W_OK)
    return true
  } catch {
    return false
  }
}

/**
 * 渲染器 OpenGL/WebGL 后端选择（环境变量 FENGMOTION_RENDER_GL 可覆盖）。
 *
 * 实测 3D PBR + 后处理场景：默认不传 gl 在无头 Chrome 下易回落软件渲染（30 帧 51.3s），
 * 有本机硬件 GPU 时切 angle 仅 4.9s（10.4 倍提速且不增加额外内存）。无 GPU 容器安全回退默认。
 */
export function renderGl(
  value = process.env.FENGMOTION_RENDER_GL,
  platform = process.platform,
  linuxDriAvailable = defaultLinuxDriAvailable,
) {
  if (value !== undefined && value !== '') {
    const normalized = String(value).trim().toLowerCase()
    if (normalized === 'default' || normalized === 'none') return undefined
    if (!VALID_GL.has(normalized)) {
      throw new Error(`render_gl_invalid: 不支持的渲染 GL 后端 ${value}`)
    }
    return normalized
  }
  if (platform === 'win32' || platform === 'darwin') return 'angle'
  if (platform === 'linux') {
    const ok = typeof linuxDriAvailable === 'function' ? linuxDriAvailable() : Boolean(linuxDriAvailable)
    return ok ? 'angle' : undefined
  }
  return undefined
}

export function resolveStillsFormat(value = process.env.FENGMOTION_STILLS_FORMAT) {
  if (value === undefined || value === '') return 'jpeg'
  const normalized = String(value).trim().toLowerCase()
  if (normalized === 'jpg' || normalized === 'jpeg') return 'jpeg'
  if (normalized === 'png') return 'png'
  throw new Error(`stills_format_invalid: 不支持的静图格式 ${value}（仅支持 jpeg / png）`)
}

export function resolveStillsMaxEdge(
  value = process.env.FENGMOTION_STILLS_MAX_EDGE,
  unbounded = process.env.FENGMOTION_STILLS_UNBOUNDED === '1',
) {
  if (value === undefined || value === '') return 960
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < 0) return 960
  if (unbounded) return parsed
  if (parsed === 0) return 1280
  return Math.min(parsed, 1280)
}

/**
 * 自检静图缩放倍率：默认将长边缩放到不超过 960px（硬上限 1280px，防 1920px 高频噪声图爆上下文 413）；
 * 默认输出 JPEG（quality 85，单张 ~80–150 KB），确需无损对比时显式传 `--stills-format png`。
 */
export function stillScale(composition, maxEdge = resolveStillsMaxEdge()) {
  if (!maxEdge) return 1
  const longest = Math.max(Number(composition?.width) || 0, Number(composition?.height) || 0)
  if (!longest || longest <= maxEdge) return 1
  return Number((maxEdge / longest).toFixed(4))
}

// 单独的空白页逐张解码，避免同时保留所有原尺寸 PNG。
async function writeContactSheet(browser, stills, { width, height, fps }, format, file) {
  const page = await browser.newPage({ context: null, logLevel: 'warn', indent: false,
    pageIndex: 0, onBrowserLog: null, onLog: () => {} })
  const cols = Math.min(stills.length, Math.ceil(Math.sqrt(stills.length * height / width * 1.5)))
  const rows = Math.ceil(stills.length / cols)
  const scale = Math.min(1, 480 / width, 1440 / (cols * width), 1440 / (rows * height))
  const w = Math.round(width * scale), h = Math.round(height * scale)
  await page.evaluate((width, height) => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    document.body.append(canvas)
  }, cols * w, rows * h)
  for (const [i, { frame, file: source }] of stills.entries()) {
    const data = await readFile(source, 'base64')
    await page.evaluate(async (src, x, y, w, h, label) => {
      const image = new Image()
      image.src = src
      await image.decode()
      const ctx = document.querySelector('canvas').getContext('2d')
      ctx.drawImage(image, x, y, w, h)
      ctx.font = 'bold 14px monospace'
      ctx.fillStyle = 'rgba(0,0,0,0.8)'
      ctx.fillRect(x, y, Math.min(w, ctx.measureText(label).width + 16), 24)
      ctx.fillStyle = 'white'
      ctx.fillText(label, x + 6, y + 17, Math.max(1, w - 12))
    }, `data:image/${format};base64,${data}`, (i % cols) * w, Math.floor(i / cols) * h, w, h,
    `#${frame}  ${(frame / fps).toFixed(2)}s`)
  }
  const jpeg = await page.evaluate(() => document.querySelector('canvas').toDataURL('image/jpeg', 0.82).split(',')[1])
  const tmp = file + '.' + randomUUID()
  try {
    await writeFile(tmp, Buffer.from(jpeg, 'base64'), { flag: 'wx' })
    await rename(tmp, file)
  } finally {
    await rm(tmp, { force: true })
  }
}
