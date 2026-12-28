#!/usr/bin/env node
/**
 * 特效库卡片的预览视频：把原始场景源码离线渲染成 640 宽的静音 mp4。
 *
 * <p>为什么离线渲染：卡片悬停时用 @remotion/player 在主界面实时播源码，重场景（3D + 模糊 + 大纹理）
 * 会把整个窗口拖到几百毫秒一帧；跨站 iframe 也隔不开共用的 GPU 进程（2026-11-25 Electron 真机实测）。
 * 离线逐帧截图与实时快慢无关，重场景只是渲染得久一些。</p>
 *
 * 两种用法：
 *   node render-fx-preview.mjs --list
 *     输出一行 {type:'catalog', scenes:[{project, path, fingerprint, width, height}]}；不打包、不开浏览器。
 *   node render-fx-preview.mjs --worker [--browser <chrome>] [--concurrency 1]
 *     常驻进程：只打包一次，然后从 stdin 逐行收命令，stdout 逐行回报 JSON。
 *       {"cmd":"render","id":"..","project":"video-shotcraft","path":"..","out":"/abs/x.mp4"}
 *       {"cmd":"cancel","id":".."}   立即中止这一条
 *       {"cmd":"quit"}               做完手上这条后退出
 *     回报：ready / progress / done（ok=false 时带 error）。队列与优先级由后端负责，这里一次只渲染一条。
 *
 * <p>指纹 = 场景源码（shotcraft 取所在目录，kit 取完整 v2 含清单/字体）+ 共用目录 + PREVIEW_FORMAT + Remotion 版本。
 * 指纹不变时后端直接复用已有视频，不会重渲；改输出规格时把 PREVIEW_FORMAT 加一。</p>
 *
 * <p>源码位置：打包态在 resources/fx-sources（与本脚本所在的 resources/remotion 同级），
 * 开发态直接读仓库 frontend/src/fx-original；--sources 可覆盖（目录结构同打包态）。</p>
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { bundleCacheDir, emitResult, loadFrom, resolveBrowser, resolveNodeModules, routeLogsToStderr, runtimeVersions } from './render-shared.mjs'

routeLogsToStderr()

const PREVIEW_FORMAT = 1
const OUTPUT_WIDTH = 640
/** 最长 6 秒：卡片悬停只需看出动势，长场景截前段。 */
const MAX_FRAMES = 180
/** remotion-scenes 没有时长导出，按实时预览的默认值 180 帧。 */
const DEFAULT_FRAMES = 180
const here = import.meta.dirname
const argv = process.argv.slice(2)
const flag = (name) => argv.includes(name)
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback }
const sha = (value) => createHash('sha256').update(value).digest('hex')
const slash = (p) => p.split(path.sep).join('/')
const log = (text) => process.stderr.write(text + os.EOL)

function locateSources() {
  const explicit = option('--sources', '')
  const packaged = explicit ? path.resolve(explicit) : path.resolve(here, '..', 'fx-sources')
  if (explicit || existsSync(path.join(packaged, 'video-shotcraft'))) {
    return { root: packaged, shims: path.join(packaged, 'shims'), textures: path.join(packaged, 'public', 'textures') }
  }
  const frontend = path.resolve(here, '..', '..', 'frontend')
  return { root: path.join(frontend, 'src', 'fx-original'), shims: path.join(frontend, 'src', 'remotion', 'shims'), textures: path.join(frontend, 'public', 'textures') }
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
async function hashTree(root, hash, rel = '') {
  for (const entry of (await readdir(path.join(root, rel), { withFileTypes: true })).sort(byName)) {
    const child = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) { hash.update(`dir ${child}|`); await hashTree(root, hash, child) }
    else if (entry.isFile()) { hash.update(`file ${child}|`); hash.update(await readFile(path.join(root, child))) }
  }
}
async function treeDigest(dir) {
  const hash = createHash('sha256')
  if (existsSync(dir)) await hashTree(dir, hash)
  return hash.digest('hex')
}
async function walkTsx(dir) {
  const out = []
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort(byName)) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...await walkTsx(full))
    else if (entry.isFile() && entry.name.endsWith('.tsx')) out.push(full)
  }
  return out
}

/** 能渲染的全部场景。project + path 与前端 originalSceneLoader 的 sourceProject + sourcePath 一致。 */
async function catalog(src, versions) {
  const base = `${PREVIEW_FORMAT}|${OUTPUT_WIDTH}|${MAX_FRAMES}|${JSON.stringify(versions)}`
  const scenes = []
  /* 随渲染运行时分发的参数组件；与 Java 启动导入共用这一份清单。 */
  const kitRoot = path.join(here, 'kit', 'v2')
  const kitCatalog = path.join(kitRoot, 'library', 'catalog.json')
  if (existsSync(kitCatalog)) {
    const manifest = JSON.parse(await readFile(kitCatalog, 'utf8'))
    if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.items)) throw new Error('kit v2 预览清单格式无效')
    const kitFingerprint = await treeDigest(kitRoot)
    for (const item of manifest.items) {
      const info = item.preview
      const module = path.resolve(kitRoot, info?.module ?? '')
      if (!info || info.module !== item.sourcePath || !module.startsWith(`${kitRoot}${path.sep}`) || !existsSync(module)
          || !/^[A-Za-z][A-Za-z0-9_]*$/.test(info.exportName)
          || ![info.width, info.height, info.durationInFrames].every((n) => Number.isSafeInteger(n) && n > 0)) {
        throw new Error(`kit v2 预览入口无效：${item.id}`)
      }
      scenes.push({ project: 'fengmotion-kit-v2', path: item.sourcePath, module, exportName: info.exportName,
        durationExport: null, durationInFrames: info.durationInFrames, width: info.width, height: info.height,
        fingerprint: sha(`${base}|${kitFingerprint}|${JSON.stringify(item)}`) })
    }
  }
  const shot = path.join(src.root, 'video-shotcraft')
  if (existsSync(path.join(shot, 'scene-map.json'))) {
    const map = JSON.parse(await readFile(path.join(shot, 'scene-map.json'), 'utf8'))
    const shared = sha([await treeDigest(path.join(shot, 'demos', '_fixtures')), await treeDigest(path.join(shot, 'demos', '_textures')), await treeDigest(path.join(src.textures, 'live'))].join('|'))
    const dirs = new Map()
    for (const [sourcePath, info] of Object.entries(map).sort(([a], [b]) => a.localeCompare(b))) {
      const module = path.join(shot, info.module)
      if (!existsSync(module)) continue
      const dir = path.dirname(module)
      if (!dirs.has(dir)) dirs.set(dir, await treeDigest(dir))
      scenes.push({ project: 'video-shotcraft', path: sourcePath, module, exportName: info.export, durationExport: info.durationExport || null,
        width: 1920, height: 1080, fingerprint: sha(`${base}|${shared}|${dirs.get(dir)}|${info.module}|${info.export}|${info.durationExport || ''}`) })
    }
  }
  const sceneRoot = path.join(src.root, 'remotion-scenes', 'src', 'scenes')
  if (existsSync(sceneRoot)) {
    const common = await treeDigest(path.join(src.root, 'remotion-scenes', 'src', 'common'))
    for (const file of await walkTsx(sceneRoot)) {
      /* index.tsx 等导出清单不是组件；只收导出了与文件同名组件的场景，与前端按文件名取导出的规则一致。 */
      const name = path.basename(file, '.tsx')
      const source = await readFile(file, 'utf8')
      if (name === 'index' || !new RegExp(`export\\s+(const|function)\\s+${name}\\b`).test(source)) continue
      scenes.push({ project: 'remotion-scenes', path: `src/scenes/${slash(path.relative(sceneRoot, file))}`, module: file,
        exportName: path.basename(file, '.tsx'), durationExport: null, width: 1280, height: 720,
        fingerprint: sha(`${base}|${common}|${sha(await readFile(file))}`) })
    }
  }
  return scenes.map((scene, i) => ({ ...scene, id: `fx${i}` }))
}

/** 与前端 vite.config.ts 一致的别名：three 系与 motion-blur 换成垫片。 */
function previewAlias(src, nodeModules) {
  const shim = (name) => path.join(src.shims, name)
  return {
    react: path.join(nodeModules, 'react'),
    'react-dom': path.join(nodeModules, 'react-dom'),
    remotion: path.join(nodeModules, 'remotion'),
    '@remotion/three': shim('three-mock.tsx'),
    '@react-three/fiber': shim('three-mock.tsx'),
    '@react-three/drei': shim('three-mock.tsx'),
    three: shim('three-mock.tsx'),
    '@remotion/motion-blur': shim('motion-blur-mock.tsx'),
    /* @remotion/google-fonts 不加别名：别名到目录会绕过包的 exports，'/Inter' 子路径解析不到；靠 resolve.modules 正常解析。 */
  }
}

/* ── 导入的 TSX：只出静帧 ─────────────────────────────────
   导入时只落盘了这一个文件。引用了同仓库其他文件、或依赖本机没有的包时渲染不出来，
   先按 import 判断并如实写明原因，不硬渲染。 */
const STILL_FRAME = 54
const ALLOWED_BARE = /^(react|react-dom|remotion|@remotion\/[a-z0-9-]+|three|@react-three\/(fiber|drei))(\/|$)/
function stillBlocker(source) {
  const specs = [...source.matchAll(/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? m[2])
  for (const spec of specs) {
    if (spec.startsWith('.') || spec.startsWith('/')) return `引用了同仓库的其他文件（${spec}），导入时没有一起带上`
    if (!ALLOWED_BARE.test(spec)) return `依赖 ${spec} 不在本机渲染环境里`
  }
  if (!specs.some((spec) => spec === 'remotion')) return '不是 Remotion 组件，无法按帧渲染'
  if (!/export\s+(default|const|function)\s/.test(source)) return '没有导出组件'
  return null
}

async function bundleStills({ src, nodeModules, items }) {
  const { bundle } = await loadFrom(nodeModules, '@remotion/bundler')
  const temp = await mkdtemp(path.join(os.tmpdir(), 'fx-still-'))
  const entry = path.join(temp, 'entry.tsx')
  /* 按名字取导出：先找与原文件同名的，再 default，再第一个函数导出 */
  const lines = ["import React from 'react'", "import { registerRoot, Composition } from 'remotion'"]
  items.forEach((item, i) => {
    lines.push(`import * as M${i} from ${JSON.stringify(slash(item.file))}`)
    lines.push(`const C${i} = (M${i} as any)[${JSON.stringify(item.name || '')}] ?? (M${i} as any).default ?? Object.values(M${i}).find((v) => typeof v === 'function')`)
  })
  lines.push(`const Root = () => <>${items.map((_, i) => `<Composition id="st${i}" component={C${i}} width={1280} height={720} fps={30} durationInFrames={${DEFAULT_FRAMES}} />`).join('')}</>`, 'registerRoot(Root)')
  await writeFile(entry, lines.join(os.EOL))
  const alias = previewAlias(src, nodeModules)
  const serveUrl = await bundle({ entryPoint: entry, outDir: path.join(temp, 'bundle'), enableCaching: false,
    webpackOverride: (current) => ({ ...current,
      resolve: { ...current.resolve, modules: [nodeModules, ...(current.resolve?.modules || ['node_modules'])], alias: { ...current.resolve?.alias, ...alias } } }) })
  return { serveUrl, temp }
}

async function stills(src, nodeModules, manifestFile) {
  const items = JSON.parse(await readFile(manifestFile, 'utf8'))
  const results = new Map()
  const renderable = []
  for (const item of items) {
    if (!item?.id || !path.isAbsolute(item.file ?? '') || !path.isAbsolute(item.out ?? '')) { results.set(item?.id, { id: item?.id, ok: false, error: 'invalid_item' }); continue }
    const blocker = stillBlocker(await readFile(item.file, 'utf8'))
    if (blocker) results.set(item.id, { id: item.id, ok: false, error: blocker })
    else renderable.push(item)
  }
  if (renderable.length) {
    const { openBrowser, renderStill, selectComposition } = await loadFrom(nodeModules, '@remotion/renderer')
    const choice = await resolveBrowser({ nodeModules, browser: option('--browser', null) })
    const browser = await openBrowser('chrome', { browserExecutable: choice.path, logLevel: 'error', chromiumOptions: { gl: 'angle' } })
    const run = async (group) => {
      const { serveUrl, temp } = await bundleStills({ src, nodeModules, items: group })
      try {
        for (const [i, item] of group.entries()) {
          try {
            const composition = await selectComposition({ serveUrl, id: `st${i}`, puppeteerInstance: browser, logLevel: 'error', timeoutInMilliseconds: 20000 })
            await mkdir(path.dirname(item.out), { recursive: true })
            const part = `${item.out}.${process.pid}.part.jpg`
            await renderStill({ composition, serveUrl, output: part, frame: STILL_FRAME, imageFormat: 'jpeg', jpegQuality: 80,
              scale: OUTPUT_WIDTH / composition.width, puppeteerInstance: browser, logLevel: 'error', timeoutInMilliseconds: 20000 })
            await rename(part, item.out)
            results.set(item.id, { id: item.id, ok: true, frame: STILL_FRAME })
          } catch (error) {
            results.set(item.id, { id: item.id, ok: false, error: `渲染失败：${String(error?.message ?? error).slice(0, 300)}` })
          }
        }
      } finally { await rm(temp, { recursive: true, force: true }) }
    }
    try {
      try { await run(renderable) } catch (error) {
        /* 一起打包失败（某一条编译不过）：逐条重打，别让一条连累其他条 */
        if (renderable.length === 1) throw error
        for (const item of renderable) {
          try { await run([item]) } catch (single) { results.set(item.id, { id: item.id, ok: false, error: `编译失败：${String(single?.message ?? single).slice(0, 300)}` }) }
        }
      }
    } catch (error) {
      results.set(renderable[0].id, { id: renderable[0].id, ok: false, error: `编译失败：${String(error?.message ?? error).slice(0, 300)}` })
    } finally { await browser.close({ silent: true }).catch(() => {}) }
  }
  emitResult({ type: 'stills', results: items.map((item) => results.get(item?.id) ?? { id: item?.id, ok: false, error: 'not_processed' }) })
}

/** 全部场景打成一个包，按内容缓存在用户缓存目录；只保留最近两份。 */
async function bundleOnce({ src, scenes, nodeModules, versions }) {
  const key = sha(`${PREVIEW_FORMAT}|${slash(nodeModules)}|${JSON.stringify(versions)}|${scenes.map((s) => `${s.id}:${s.fingerprint}`).join(',')}`).slice(0, 24)
  const cacheRoot = bundleCacheDir()
  const target = path.join(cacheRoot, `fx-preview-${key}`)
  const mark = path.join(target, '.fengmotion-bundle-complete')
  if (existsSync(mark)) return { serveUrl: target, source: 'cache' }
  const { bundle } = await loadFrom(nodeModules, '@remotion/bundler')
  const temp = await mkdtemp(path.join(os.tmpdir(), 'fx-preview-'))
  try {
    const entry = path.join(temp, 'entry.tsx')
    const loader = path.join(temp, 'font-loader.cjs')
    /* 与 vite.config.ts 的 fx-waves-font-subset 一致：只加载拉丁与扩展拉丁字符，全部字重。 */
    await writeFile(loader, `module.exports = function (source) { if (!source.includes('loadInter()')) throw new Error('remotion-scenes 字体入口变化，请重新核对预览'); return source.replace('loadInter()', "loadInter('normal', { subsets: ['latin', 'latin-ext'] })") }`)
    const imports = scenes.map((s) => `import { ${s.exportName} as ${s.id}${s.durationExport ? `, ${s.durationExport} as ${s.id}d` : ''} } from ${JSON.stringify(slash(s.module))};`)
    const compositions = scenes.map((s) => `<Composition id="${s.id}" component={${s.id}} width={${s.width}} height={${s.height}} fps={30} durationInFrames={${s.durationExport ? `${s.id}d` : (s.durationInFrames ?? DEFAULT_FRAMES)}} />`)
    await writeFile(entry, ["import React from 'react'", "import { registerRoot, Composition } from 'remotion'", ...imports,
      `const Root = () => <>${compositions.join('')}</>`, 'registerRoot(Root)'].join(os.EOL))
    /* staticFile 只用到 textures/；不把整个 frontend/public（含封面、风格视频）拷进包里。 */
    const publicDir = path.join(temp, 'public')
    await mkdir(publicDir, { recursive: true })
    if (existsSync(src.textures)) await cp(src.textures, path.join(publicDir, 'textures'), { recursive: true })
    const alias = previewAlias(src, nodeModules)
    /* @remotion/google-fonts 不加别名：别名到目录会绕过包的 exports，'/Inter' 子路径解析不到；靠 resolve.modules 正常解析。 */
    await mkdir(cacheRoot, { recursive: true })
    const staging = path.join(cacheRoot, `.tmp-fx-preview-${process.pid}-${Date.now()}`)
    let reported = -25
    await bundle({ entryPoint: entry, outDir: staging, publicDir, enableCaching: false,
      onProgress: (pct) => { if (pct >= reported + 25) { reported = pct; log(`stage bundle ${Math.floor(pct)}%`) } },
      webpackOverride: (current) => ({ ...current,
        resolve: { ...current.resolve, modules: [nodeModules, ...(current.resolve?.modules || ['node_modules'])], alias: { ...current.resolve?.alias, ...alias } },
        module: { ...current.module, rules: [...(current.module?.rules ?? []), {
          test: (file) => slash(file).endsWith('/remotion-scenes/src/common/fonts.ts'), enforce: 'pre', use: [{ loader }] }] },
      }) })
    await writeFile(path.join(staging, '.fengmotion-bundle-complete'), key)
    await rename(staging, target).catch(async (error) => { if (!existsSync(mark)) throw error; await rm(staging, { recursive: true, force: true }) })
    for (const entryName of await readdir(cacheRoot)) {
      if (entryName.startsWith('fx-preview-') && entryName !== path.basename(target)) await rm(path.join(cacheRoot, entryName), { recursive: true, force: true }).catch(() => {})
    }
    return { serveUrl: target, source: 'built' }
  } finally { await rm(temp, { recursive: true, force: true }) }
}

async function worker(src, nodeModules, versions) {
  /* 后台任务让出 CPU：Linux / macOS 上浏览器子进程继承 nice 值，Windows 上继承优先级类。 */
  try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* 无权限时照常渲染 */ }
  const concurrency = Math.max(1, Number(option('--concurrency', '1')) || 1)
  const scenes = await catalog(src, versions)
  const byKey = new Map(scenes.map((s) => [`${s.project}|${s.path}`, s]))
  const started = Date.now()
  const { serveUrl, source } = await bundleOnce({ src, scenes, nodeModules, versions })
  const { openBrowser, selectComposition, renderMedia, makeCancelSignal } = await loadFrom(nodeModules, '@remotion/renderer')
  const choice = await resolveBrowser({ nodeModules, browser: option('--browser', null) })
  const open = () => openBrowser('chrome', { browserExecutable: choice.path, logLevel: 'error', chromiumOptions: { gl: 'angle' } })
  let browser = await open()
  emitResult({ type: 'ready', scenes: scenes.length, bundle: source, browser: choice.source, ms: Date.now() - started })

  let current = null
  const pending = []
  let quitting = false
  let busy = false

  async function renderOne(cmd) {
    const scene = byKey.get(`${cmd.project}|${cmd.path}`)
    if (!scene) { emitResult({ type: 'done', id: cmd.id, ok: false, error: 'unknown_scene: 不是可渲染的原始场景' }); return }
    if (typeof cmd.out !== 'string' || !path.isAbsolute(cmd.out)) { emitResult({ type: 'done', id: cmd.id, ok: false, error: 'invalid_output: out 必须是绝对路径' }); return }
    const begin = Date.now()
    const { cancelSignal, cancel } = makeCancelSignal()
    current = { id: cmd.id, cancel, cancelled: false }
    const part = `${cmd.out}.${process.pid}.part.mp4`
    try {
      await mkdir(path.dirname(cmd.out), { recursive: true })
      const composition = await selectComposition({ serveUrl, id: scene.id, puppeteerInstance: browser, logLevel: 'error', timeoutInMilliseconds: 30000 })
      const frames = Math.min(composition.durationInFrames, MAX_FRAMES)
      const scale = OUTPUT_WIDTH / composition.width
      let last = -10
      await renderMedia({ composition, serveUrl, puppeteerInstance: browser, codec: 'h264', muted: true, outputLocation: part,
        frameRange: [0, frames - 1], scale, crf: 30, x264Preset: 'veryfast', imageFormat: 'jpeg', jpegQuality: 75,
        concurrency, cancelSignal, logLevel: 'error', timeoutInMilliseconds: 60000,
        onProgress: ({ progress }) => {
          const percent = Math.floor(progress * 100)
          if (percent >= last + 10) { last = percent; emitResult({ type: 'progress', id: cmd.id, percent }) }
        } })
      await rename(part, cmd.out)
      emitResult({ type: 'done', id: cmd.id, ok: true, fingerprint: scene.fingerprint, frames, fps: 30,
        width: Math.round(composition.width * scale), height: Math.round(composition.height * scale), ms: Date.now() - begin })
    } catch (error) {
      await rm(part, { force: true })
      emitResult({ type: 'done', id: cmd.id, ok: false, cancelled: current.cancelled, error: String(error?.message ?? error).slice(0, 500), ms: Date.now() - begin })
      /* 失败或中止后浏览器里可能残留页面与挂起的 delayRender：换一个干净的浏览器再做下一条。 */
      try { await browser.close({ silent: true }) } catch { /* 已不可用 */ }
      browser = await open()
    } finally { current = null }
  }

  async function drain() {
    if (busy) return
    busy = true
    try { while (pending.length) await renderOne(pending.shift()) } finally { busy = false }
    if (quitting) { await browser.close({ silent: true }).catch(() => {}); process.exit(0) }
  }

  const lines = readline.createInterface({ input: process.stdin })
  lines.on('line', (line) => {
    let cmd
    try { cmd = JSON.parse(line) } catch { emitResult({ type: 'error', error: 'invalid_command: 不是合法 JSON' }); return }
    if (cmd?.cmd === 'render') { pending.push(cmd); void drain() }
    else if (cmd?.cmd === 'cancel') {
      if (current?.id === cmd.id) { current.cancelled = true; current.cancel() }
      const queued = pending.findIndex((item) => item.id === cmd.id)
      if (queued >= 0) { pending.splice(queued, 1); emitResult({ type: 'done', id: cmd.id, ok: false, cancelled: true, error: 'cancelled' }) }
    } else if (cmd?.cmd === 'quit') { quitting = true; void drain() }
    else emitResult({ type: 'error', error: `invalid_command: ${String(cmd?.cmd)}` })
  })
  /* 后端退出或管道断开：中止手上的渲染，不留孤儿浏览器。 */
  lines.on('close', () => { quitting = true; if (current) { current.cancelled = true; current.cancel() } void drain() })
}

try {
  const nodeModules = resolveNodeModules(here)
  const src = locateSources()
  const versions = await runtimeVersions(nodeModules)
  if (flag('--list')) {
    const scenes = await catalog(src, versions)
    emitResult({ type: 'catalog', format: PREVIEW_FORMAT, scenes: scenes.map((s) => ({ project: s.project, path: s.path, fingerprint: s.fingerprint, width: s.width, height: s.height })) })
  } else if (flag('--worker')) {
    await worker(src, nodeModules, versions)
  } else if (option('--stills', '')) {
    await stills(src, nodeModules, path.resolve(option('--stills', '')))
  } else {
    emitResult({ type: 'error', error: '需要 --list、--worker 或 --stills <清单>' })
    process.exitCode = 2
  }
} catch (error) {
  emitResult({ type: 'fatal', error: String(error?.message ?? error).slice(0, 800) })
  process.exit(1)
}
