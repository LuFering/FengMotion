/**
 * 原生技能页面接入工具；HTML 接入仅用 Node 内置模块，构建预检使用共享 esbuild。
 * 不安装依赖、不渲染、不触碰生产服务。
 * 保留原始 source 树，同时生成可在项目 Composition 引用的 NativeScene。
 * React/GSAP 页面应先按原技能产出可浏览的 HTML；缺构建依赖时明确失败，不能改成近似镜头。
 */
import {chmod, copyFile, mkdir, readFile, readdir, rename, rm, stat, symlink, writeFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {builtinModules, createRequire} from 'node:module'
import path from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'

import {validateNativeDriver} from './native-driver-contract.ts'

const TOOL_DIR = path.dirname(fileURLToPath(import.meta.url))

const SOURCE_PROFILES = {
  'music-mv': {handler: 'renderAt', timeUnit: 'seconds', readiness: 'sceneReady'},
  'wallstreet-renderAt': {handler: 'renderAt', timeUnit: 'seconds', readiness: 'ready'},
  'wallstreet-seek': {handler: 'seek', timeUnit: 'seconds', readiness: 'ready'},
  'guizang': {handler: 'seek', timeUnit: 'seconds', readiness: '__filmReady'},
}

function relativePath(value, label) {
  if (typeof value !== 'string' || !value || value.includes('\\') || path.isAbsolute(value)
      || value.split('/').some((part) => !part || part === '.' || part === '..')) {
    throw new Error(`${label} 必须是不含 .. 的相对路径`)
  }
  return value
}

/** Resolve the installed FengMotion runtime; no global package lookup or install fallback. */
export function resolveSharedNodeModules(explicit) {
  const configured = explicit?.trim() || process.env.FENGMOTION_SKILL_NODE_MODULES?.trim() || process.env.FENGMOTION_NODE_MODULES?.trim()
  const resolved = configured ? path.resolve(configured) : path.resolve(TOOL_DIR, '../../node_modules')
  if (!existsSync(resolved)) throw new Error(`shared_runtime_unavailable: 找不到共享 node_modules ${resolved}；设置 FENGMOTION_NODE_MODULES 后重试，不要 npm install`)
  return resolved
}

function packageRoot(specifier) {
  return specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0]
}

async function buildPackages(directory, entry, nodeModules) {
  const require = createRequire(path.join(nodeModules, '__fengmotion_native_resolver__.cjs'))
  let build
  try {
    ({build} = require('esbuild'))
  } catch {
    throw new Error('native_build_dependency_unavailable: 共享运行时缺少 esbuild（原生依赖预检需要语法级 import 解析）；不安装 npm 包')
  }
  const result = await build({
    absWorkingDir: directory,
    entryPoints: [entry],
    bundle: true,
    packages: 'external',
    platform: 'node',
    format: 'esm',
    write: false,
    metafile: true,
    logLevel: 'silent',
    loader: {'.js': 'jsx'},
  })
  const builtins = new Set(builtinModules.map((specifier) => packageRoot(specifier)))
  const found = new Set()
  for (const output of Object.values(result.metafile.outputs)) {
    for (const imported of output.imports) {
      const specifier = imported.path
      if (!imported.external || specifier.startsWith('.') || specifier.startsWith('/')
          || specifier.startsWith('node:') || specifier.includes('://')) continue
      const rootName = packageRoot(specifier)
      if (!builtins.has(rootName)) found.add(rootName)
    }
  }
  return [...found].sort()
}

function checkSharedPackages(nodeModules, packages) {
  const require = createRequire(path.join(nodeModules, '__fengmotion_native_resolver__.cjs'))
  const missing = packages.filter((specifier) => {
    try { require.resolve(specifier); return false } catch { return true }
  })
  if (missing.length) throw new Error(`native_build_dependency_unavailable: 共享运行时缺少 ${missing.join(', ')}；不安装 npm 包、不切换成静态假画面`)
}

async function buildInIsolatedRuntime({projectDir, sourceDir, name, entry, output, nodeModules, requiredPackages}) {
  relativePath(entry, 'build-entry')
  relativePath(output, 'build-output')
  const root = path.resolve(projectDir)
  const temporary = path.join(root, '.cache', 'native-build', `${name}-${process.pid}-${Date.now()}`)
  const entryPoint = path.resolve(temporary, entry)
  if (!entryPoint.startsWith(temporary + path.sep)) throw new Error('build-entry 越界')
  const outputRoot = path.resolve(temporary, output)
  if (!outputRoot.startsWith(temporary + path.sep)) throw new Error('build-output 越界')
  // Only imports reachable from the build entry are mandatory here. The real build below
  // resolves its browser graph; unrelated upstream render/stills tools need no Playwright.
  const packages = [...new Set([...(await buildPackages(sourceDir, entry, nodeModules)), ...requiredPackages])].sort()
  checkSharedPackages(nodeModules, packages)
  try {
    await copyNativeTree(sourceDir, temporary)
    await symlink(nodeModules, path.join(temporary, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    const result = spawnSync(process.execPath, [entryPoint], {cwd: temporary, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: {
      ...process.env,
      FENGMOTION_NODE_MODULES: nodeModules,
      NODE_PATH: [nodeModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter),
    }})
    if (result.stdout) process.stderr.write(result.stdout)
    if (result.stderr) process.stderr.write(result.stderr)
    if (result.error) throw new Error(`无法运行原生 build-entry：${result.error.message}`)
    if (result.status !== 0) {
      const missing = [...new Set([...String(result.stderr).matchAll(/(?:Cannot find package|Cannot find module|Could not resolve)\s+["']([^"']+)["']/g)]
        .map((match) => match[1]).filter((specifier) => !specifier.startsWith('.') && !path.isAbsolute(specifier)).map(packageRoot))].sort()
      if (missing.length) throw new Error(`native_build_dependency_unavailable: 真实构建缺少 ${missing.join(', ')}；不安装 npm 包、不切换成静态假画面`)
      throw new Error(`原生 build-entry 失败，退出码 ${result.status ?? 'unknown'}；检查原技能构建脚本与缺失依赖`)
    }
    if (!(await stat(outputRoot).catch(() => null))?.isDirectory()) throw new Error(`build-entry 未生成预期输出目录：${output}`)
    return {outputRoot, packages, buildWorkspace: path.relative(root, temporary)}
  } catch (error) {
    await rm(temporary, {recursive: true, force: true})
    throw error
  }
}

async function copyNativeTree(from, to) {
  await mkdir(to, {recursive: true})
  for (const entry of await readdir(from, {withFileTypes: true})) {
    if (['node_modules', '.git', '.cache', '.remotion'].includes(entry.name)) continue
    if (entry.isSymbolicLink()) throw new Error(`原生页面源码不能含符号链接：${entry.name}`)
    const source = path.join(from, entry.name)
    const target = path.join(to, entry.name)
    if (entry.isDirectory()) await copyNativeTree(source, target)
    else if (entry.isFile()) {
      await copyFile(source, target)
      // Imported skill packages can be read-only; retained project source must be editable.
      await chmod(target, (await stat(source)).mode | 0o200)
    }
    else throw new Error(`原生页面源码包含特殊文件：${entry.name}`)
  }
}

async function resolveContract({profile, handler, timeUnit, driver, driverFile}) {
  if (driver !== undefined || driverFile !== undefined) {
    if (profile !== undefined || handler !== undefined || timeUnit !== undefined || (driver !== undefined && driverFile !== undefined)) {
      throw new Error('driver/--driver-file 不能与 profile、handler、timeUnit 或另一份 driver 配置混用')
    }
    if (driverFile !== undefined) {
      if (typeof driverFile !== 'string' || !driverFile.trim()) throw new Error('--driver-file 必须是独立 JSON 文件路径')
      try { driver = JSON.parse(await readFile(path.resolve(driverFile), 'utf8')) }
      catch (error) { throw new Error(`native_driver_invalid: 无法读取 driver-file JSON：${error.message}`) }
    }
    const validated = validateNativeDriver(driver)
    return {...validated, driver: validated}
  }
  if (profile === 'custom') {
    if (!['renderAt', 'seek'].includes(handler) || !['milliseconds', 'seconds'].includes(timeUnit)) {
      throw new Error('custom 页面必须显式填写 --handler renderAt|seek 与 --time-unit milliseconds|seconds')
    }
    return {handler, timeUnit, readiness: 'ready/sceneReady/__filmReady（如有）'}
  }
  const contract = SOURCE_PROFILES[profile]
  if (!contract) throw new Error(`必须明确选择 --profile；可用：${[...Object.keys(SOURCE_PROFILES), 'custom'].join(', ')}`)
  if ((handler && handler !== contract.handler) || (timeUnit && timeUnit !== contract.timeUnit)) {
    throw new Error(`${profile} 的原生契约固定为 window.${contract.handler}(秒)，不能覆盖；自定义接口请选 profile=custom 并显式设 handler/unit`)
  }
  return contract
}

function validateAssetOrigin(value) {
  let url
  try { url = new URL(value) } catch { throw new Error(`asset origin 必须是完整 http(s) origin：${value}`) }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin === 'null'
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`asset origin 只能写不带路径、账号或参数的 http(s) origin：${value}`)
  }
  return url.origin
}

/** 为已有的原生 HTML 技能输出建立可追踪源码与 iframe 发布树，不改 film.config 或根入口。 */
export async function prepareNativeSource({projectDir, sourceDir, html = 'index.html', name, profile, handler, timeUnit, driver, driverFile, audio, assetOrigins, buildEntry, buildOutput, nodeModules, requiredPackages = [], update = false}) {
  if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(name ?? '')) throw new Error('name 只允许小写字母、数字、短横线与下划线（最多 80 字符）')
  const contract = await resolveContract({profile, handler, timeUnit, driver, driverFile})
  let allowedAssets = [...new Set((assetOrigins ?? []).map(validateAssetOrigin))]
  relativePath(html, 'html')
  const building = Boolean(buildEntry || buildOutput)
  if (building && (!buildEntry || !buildOutput)) throw new Error('原生工程构建必须同时给出 --build-entry 和 --build-output')
  if (audio) relativePath(audio, 'audio')
  const sourceRoot = path.resolve(sourceDir)
  const root = path.resolve(projectDir)
  const targetSource = path.join(root, 'src/native', name)
  const targetPublic = path.join(root, 'public/native', name)
  const storedSource = path.join(targetSource, 'source')
  if (sourceRoot === root || root.startsWith(sourceRoot + path.sep)
      || sourceRoot === targetPublic || sourceRoot.startsWith(targetPublic + path.sep)
      || sourceRoot === targetSource || (sourceRoot.startsWith(targetSource + path.sep) && sourceRoot !== storedSource)) {
    throw new Error('sourceDir 不能包含目标工程，也不能位于生成目标内')
  }
  const [existingSource, existingPublic] = await Promise.all([targetSource, targetPublic].map((entry) => stat(entry).catch(() => null)))
  const hasExisting = Boolean(existingSource || existingPublic)
  const sourceIsStored = sourceRoot === storedSource
  if (hasExisting && (!existingSource?.isDirectory() || !existingPublic?.isDirectory())) {
    throw new Error(`原生主题 ${name} 的源码/发布目录不完整；先修复 ${path.relative(root, targetSource)} 与 ${path.relative(root, targetPublic)}`)
  }
  if (hasExisting && !update && !sourceIsStored) {
    throw new Error(`原生主题 ${name} 已存在；要从新的外部源码同步请显式使用 --update，或直接以 ${path.relative(root, storedSource)} 作为 sourceDir 重建`)
  }
  if (update && !hasExisting) throw new Error(`原生主题 ${name} 尚不存在，首次接入不需要 --update`)
  if (hasExisting) {
    const previous = await readFile(path.join(targetSource, 'native-film.json'), 'utf8').then(JSON.parse).catch(() => null)
    if (previous?.format !== 'native-film-v1' || previous.name !== name) throw new Error(`原生主题 ${name} 缺少有效 native-film.json，不能自动重建或覆盖`)
    if ((previous.profile ?? undefined) !== profile || JSON.stringify(previous.driver) !== JSON.stringify(contract.driver) || previous.html !== html || previous.handler !== contract.handler || previous.timeUnit !== contract.timeUnit
        || (audio !== undefined && audio !== previous.audio)
        || (assetOrigins !== undefined && JSON.stringify(allowedAssets) !== JSON.stringify(previous.assetOrigins))) {
      throw new Error('原生重建只更新源码与发布树，须保留原 driver/profile/html/audio/assetOrigins；接口变化请编辑项目 adapter.ts 与 NativeScene.tsx 并核对清单')
    }
    audio = previous.audio ?? undefined
    allowedAssets = previous.assetOrigins ?? []
  }
  const sourceHtml = path.join(sourceRoot, html)
  let build
  if (building) {
    const runtimeModules = resolveSharedNodeModules(nodeModules)
    build = await buildInIsolatedRuntime({projectDir: root, sourceDir: sourceRoot, name, entry: buildEntry, output: buildOutput, nodeModules: runtimeModules, requiredPackages})
    const builtHtml = await readFile(path.join(build.outputRoot, html), 'utf8').catch(() => {
      throw new Error(`原生构建输出缺少 ${path.join(buildOutput, html)}；检查 build-entry 的 bundling/output 路径`)
    })
    if (!/<(?:!doctype|html|head|body|canvas|div|svg|script)\b/i.test(builtHtml)) throw new Error(`构建输出不是 HTML：${html}`)
  } else {
    const sourceText = await readFile(sourceHtml, 'utf8').catch(() => {throw new Error(`缺少原生 HTML：${html}；请先按技能生成可浏览页面，或提供 --build-entry/--build-output；不能假定 React/GSAP 源码已构建`)})
    if (!/<(?:!doctype|html|head|body|canvas|div|svg|script)\b/i.test(sourceText)) throw new Error(`原生入口不是 HTML：${html}`)
  }
  if (audio && !(await stat(path.join(root, 'public', audio)).catch(() => null))?.isFile()) throw new Error(`Composition 母带不存在：public/${audio}`)
  if (!sourceIsStored) await replaceDirectory(sourceRoot, storedSource)
  await replaceDirectory(building ? build.outputRoot : sourceRoot, targetPublic)
  const nativeSrc = `native/${name}/${html}`
  if (!hasExisting) {
    await writeFile(path.join(targetSource, 'adapter.ts'), `/** 显式原生页面契约；NativeFilm 输入始终为毫秒。 */\nexport const nativeFilmAdapter = ${contract.driver ? `{driver: ${JSON.stringify(contract.driver)}}` : `{handler: ${JSON.stringify(contract.handler)}, timeUnit: ${JSON.stringify(contract.timeUnit)}}`} as const\nexport const adapterScript = '' // 仅在页面还需要一层局部适配时填写\nexport const assetOrigins = ${JSON.stringify(allowedAssets)} as const\n`)
    await writeFile(path.join(targetSource, 'NativeScene.tsx'), `import {NativeFilm} from '@fengmotion/kit'\n${audio ? "import {Audio, staticFile} from 'remotion'\n" : ''}import {adapterScript, assetOrigins, nativeFilmAdapter} from './adapter'\n\nexport const NativeScene = () => <>\n  <NativeFilm src=${JSON.stringify(nativeSrc)} {...nativeFilmAdapter} adapterScript={adapterScript} assetOrigins={[...assetOrigins]} />\n${audio ? `  <Audio src={staticFile(${JSON.stringify(audio)})} />\n` : ''}</>\n`)
  }
  const manifest = {format: 'native-film-v1', name, html, profile: profile ?? null, ...(contract.driver ? {driver: contract.driver} : {}), handler: contract.handler, timeUnit: contract.timeUnit, readiness: contract.readiness ?? null, assetOrigins: allowedAssets, audio: audio ?? null,
    ...(building ? {build: {entry: buildEntry, output: buildOutput, dependencies: build.packages, workspace: build.buildWorkspace}} : {}),
    source: `src/native/${name}/source`, page: `public/${nativeSrc}`,
    component: `src/native/${name}/NativeScene.tsx`,
    requirements: ['kit=v2', `window.${contract.handler}(t) 单位=${contract.timeUnit}；NativeFilm 根据显式 timeUnit 换算`, `等待 ${contract.driver ? (contract.driver.readiness ? `${contract.driver.readiness.type} window.${contract.driver.readiness.path}` : '显式 handler') : contract.readiness} 与字体/图片就绪`, '根 Composition 显式音轨；HTML 内音频静音', '真实首/中/尾渲染与错误检查']}
  await writeFile(path.join(targetSource, 'native-film.json'), JSON.stringify(manifest, null, 2) + '\n')
  return manifest
}

/** Publish a complete tree and preserve the prior version if the staged rename fails. */
async function replaceDirectory(source, target) {
  const parent = path.dirname(target)
  await mkdir(parent, {recursive: true})
  const suffix = `${process.pid}-${Date.now()}`
  const staged = path.join(parent, `.${path.basename(target)}.native-${suffix}`)
  const backup = path.join(parent, `.${path.basename(target)}.backup-${suffix}`)
  try {
    await copyNativeTree(source, staged)
    const prior = await stat(target).catch(() => null)
    if (prior) await rename(target, backup)
    try {
      await rename(staged, target)
    } catch (error) {
      if (prior) await rename(backup, target)
      throw error
    }
    if (prior) await rm(backup, {recursive: true, force: true})
  } catch (error) {
    await rm(staged, {recursive: true, force: true})
    throw error
  }
}

async function main(args) {
  const options = {}
  for (let index = 0; index < args.length;) {
    const key = args[index]
    if (key === '--update') {
      options.update = true
      index += 1
      continue
    }
    if (key === '--asset-origin' || key === '--require') {
      const value = args[index + 1]
      if (!value || value.startsWith('--')) throw new Error(`${key} 缺值`)
      const listKey = key === '--asset-origin' ? 'assetOrigins' : 'requiredPackages'
      options[listKey] ??= []
      options[listKey].push(value)
      index += 2
      continue
    }
    if (!key?.startsWith('--') || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error('参数需要 --project . --source <原生页面目录> --name <主题> --driver-file <独立驱动 JSON> 或旧 --profile；custom 另需 --handler 与 --time-unit')
    options[key.slice(2)] = args[index + 1]
    index += 2
  }
  if (!options.project || !options.source || !options.name || (!options.profile && !options['driver-file'])) throw new Error('缺少 --project / --source / --name，以及 --driver-file 或旧 --profile')
  const manifest = await prepareNativeSource({projectDir: options.project, sourceDir: options.source, name: options.name,
    html: options.html ?? 'index.html', driverFile: options['driver-file'], profile: options.profile, handler: options.handler, timeUnit: options['time-unit'],
    audio: options.audio, assetOrigins: options.assetOrigins, buildEntry: options['build-entry'], buildOutput: options['build-output'],
    nodeModules: options['node-modules'], requiredPackages: options.requiredPackages ?? [], update: options.update ?? false})
  process.stdout.write(JSON.stringify({ok: true, ...manifest}) + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`native_adapter_failed: ${error.message}\n`)
    process.exitCode = 1
  })
}
