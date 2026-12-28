/** 工作稿只做静态打包和入口检查。不运行项目脚本，不启动浏览器，也不生成产物。 */
import { createRequire } from 'node:module'
import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { resolveNodeModules } from './render-shared.mjs'
import { KIT_IMPORT, kitEntry, kitRoot, projectKitVersion } from './kit/resolve.mjs'
import { inspectCompositions } from './inspect-bot-compositions.mjs'

const modules = resolveNodeModules(import.meta.dirname)
const shared = createRequire(path.join(modules, 'checker.js'))
const esbuild = shared('esbuild')
// 退出码 2 只表示明确的工程错误。运行时、文件系统和检查器自身异常由后端记录警告。
class DraftBuildFailure extends Error {}
const inside = (root, file) => file.startsWith(root + path.sep)
const relative = (root, file) => path.relative(root, file).split(path.sep).join('/')
const denied = { errors: [{ text: '导入超出项目范围，或使用了符号链接' }] }
const media = /\.(?:png|jpe?g|gif|webp|avif|svg|woff2?|ttf|otf|mp3|wav|ogg|mp4|webm|mov)$/i

export async function checkDraft(directory, entry, compositionId) {
  // 基础运行时缺包属于检查环境故障。其他未解析的业务导入仍交给 esbuild 定位。
  for (const dependency of ['react', 'react/jsx-runtime', 'react-dom', 'remotion']) shared.resolve(dependency)
  const root = await realpath(directory)
  const trusted = await Promise.all([realpath(modules), realpath(kitRoot())])
  const files = Object.create(null)
  const kit = kitEntry(projectKitVersion(root))
  const project = {
    name: 'draft',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        if (args.kind === 'entry-point' || !inside(root, args.importer)) return
        if (args.path === KIT_IMPORT) return { path: kit }
        if (path.isAbsolute(args.path) || (args.path.startsWith('.') && !inside(root, path.resolve(args.resolveDir, args.path)))) {
          return denied
        }
        if (!args.path.startsWith('.') && !args.path.includes(':')) {
          // 与正式渲染一样只使用共享运行时依赖，忽略工作区自行安装的包。
          return build.resolve(args.path, { resolveDir: path.dirname(modules), kind: args.kind })
        }
      })
      build.onLoad({ filter: /.*/, namespace: 'file' }, async ({ path: file }) => {
        const resolved = await realpath(file)
        const local = inside(root, file)
        if (local ? resolved !== file || /^(?:\.fengmotion|node_modules)\//.test(relative(root, file))
          : !trusted.some(dir => inside(dir, resolved))) return denied
        // 已验证引用的素材存在，不将大媒体读入内存。
        if (media.test(file)) return { loader: 'file', contents: '' }
        if (!local || !/\.[cm]?[jt]sx?$/.test(file)) return
        const contents = await readFile(file, 'utf8')
        files[relative(root, file)] = contents
        return { contents, loader: path.extname(file).slice(1).replace(/^[cm]/, '') }
      })
    },
  }
  try {
    await esbuild.build({
      absWorkingDir: root, entryPoints: [path.resolve(root, entry)], write: false, outdir: 'out',
      bundle: true, platform: 'browser', target: 'es2022', format: 'esm', jsx: 'automatic',
      tsconfigRaw: {}, nodePaths: [modules], logLevel: 'silent', preserveSymlinks: true, plugins: [project],
    })
  } catch (failure) {
    const error = failure.errors?.[0]
    if (!error || error.detail instanceof Error) throw failure
    const location = error.location
    const file = location && path.resolve(root, location.file)
    if (file && !inside(root, file)) throw failure
    if (!location && !error.text.startsWith('Could not resolve')) throw failure
    const where = file && inside(root, file) ? `${relative(root, file)}:${location.line}:${location.column + 1}` : entry
    const message = error.text.replaceAll(root + path.sep, '').replaceAll(modules + path.sep, '').replaceAll(kitRoot() + path.sep, '')
    throw new DraftBuildFailure(`${where} ${message}`)
  }
  const registrations = Object.values(inspectCompositions(files))
  if (!registrations.length) throw new DraftBuildFailure(`${entry} 未找到 Remotion registerRoot 注册`)
  const verified = registrations.some(ids => ids.includes(compositionId))
  // 动态生成的 id 只能在运行时确认，不能凭空推断为缺失。
  if (!verified && registrations.every(ids => ids.length)) {
    throw new DraftBuildFailure(`${entry} 未注册 film.config.json 指定的合成 ${compositionId}`)
  }
  return { verified }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await checkDraft(...process.argv.slice(2))
    process.stdout.write(result.verified ? 'ok' : 'dynamic')
  } catch (error) {
    if (error instanceof DraftBuildFailure || error.message?.startsWith('kit_version_unknown:')) {
      process.stdout.write(error.message.replace(/\s+/g, ' ').slice(0, 480))
      process.exitCode = 2
    } else {
      process.exitCode = 1
    }
  }
}
