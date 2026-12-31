/**
 * 桌面壳编译脚本（只编译 electron/ 下的两个入口，不碰 src/ 与产品构建）。
 *
 * 为什么不合并进 `npm run build`：产品构建（tsc -b && vite build）是浏览器壳的产物，
 * 加壳是可选形态。两者分开，加壳失败不会拖垮前端构建，也符合「一次只改一件事」。
 *
 * 为什么两种都是 CJS：
 *   · main → CJS（.cjs）。Electron 的 electron 模块是纯 CJS 导出；ESM 主进程里
 *     命名导入报错、默认导入得到空对象（已实测），只有 CJS 能拿到完整 API。
 *   · preload → CJS（.cjs）。Electron 的 ESM preload 要求 .mjs 且与 sandbox 相互牵制；
 *     preload 只有两个 IPC 转发，CJS 最省事。
 *
 * 用法：
 *   node scripts/build-electron.mjs          # 编译
 *   node scripts/build-electron.mjs --watch  # 暂不实现，先保持简单
 */
import { buildSync } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmSync, renameSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const outDir = path.join(repoRoot, 'electron', 'build')
// 用 node 直接跑 typescript/bin/tsc，避开 Windows 下 .bin/tsc 的 .cmd 壳差异
const tscScript = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc')

/** tsc 的公共参数。--ignoreConfig 是 TS6 的要求：命令行给了文件就不加载 tsconfig。 */
const commonArgs = [
  '--ignoreConfig',
  '--target', 'es2023',
  '--skipLibCheck',
  '--types', 'node',
  '--strict',
  '--sourceMap',
  '--ignoreDeprecations', '6.0',
  '--outDir', outDir,
]

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

/** 编译一个入口，并把它改名成目标扩展名。 */
function compile(entry, moduleArgs, finalName) {
  execFileSync(process.execPath, [tscScript, entry, ...commonArgs, ...moduleArgs], {
    cwd: repoRoot,
    stdio: 'inherit',
  })
  const base = path.basename(entry, '.ts')
  const produced = path.join(outDir, `${base}.js`)
  const map = path.join(outDir, `${base}.js.map`)
  if (!existsSync(produced)) throw new Error(`编译没有产出 ${produced}`)
  renameSync(produced, path.join(outDir, finalName))
  if (existsSync(map)) renameSync(map, path.join(outDir, `${finalName}.map`))
}

/* main → launch → backend → harness-cli。tsc 会把它们一并编译出来，
   但产出名是 .js —— 而 package.json 有 "type": "module"，
   这个 .js 会被当成 ESM，CJS 的 main.cjs require 它会拿到空对象（已实测）。
   所以显式再编译一次并改名 .cjs，让 require 走 CommonJS 解析。 */
const sharedModules = ['backend', 'launch', 'updater-core', 'updater', 'harness-cli', 'window-chrome', 'preferences', 'save-film', 'library', 'network']
const cjsArgs = ['--module', 'commonjs', '--moduleResolution', 'node10']
for (const mod of sharedModules) {
  const entry = path.join(repoRoot, 'electron', `${mod}.ts`)
  if (mod === 'network') {
    // 用户级安装只复制壳编译目录，主入口的 tsc 仍负责此模块的类型检查。
    buildSync({ entryPoints: [entry], bundle: true, keepNames: true, platform: 'node', format: 'cjs', outfile: path.join(outDir, 'network.cjs') })
  } else compile(entry, cjsArgs, `${mod}.cjs`)
}
// 补全模块间的依赖扩展名，理由同下面 main.cjs 的说明。
const launchPath = path.join(outDir, 'launch.cjs')
writeFileSync(launchPath, readFileSync(launchPath, 'utf8').replaceAll('require("./backend")', 'require("./backend.cjs")'))
const backendPath = path.join(outDir, 'backend.cjs')
writeFileSync(backendPath, readFileSync(backendPath, 'utf8').replaceAll('require("./harness-cli")', 'require("./harness-cli.cjs")'))
const updaterPath = path.join(outDir, 'updater.cjs')
writeFileSync(updaterPath, readFileSync(updaterPath, 'utf8').replaceAll('require("./updater-core")', 'require("./updater-core.cjs")'))

// 主进程：CJS。Electron 的 electron 模块是纯 CJS 导出，ESM 主进程拿不到 API（已实测三种写法全失败）。
compile(path.join(repoRoot, 'electron', 'main.ts'), cjsArgs, 'main.cjs')
// 编译 main 时 tsc 会把依赖的模块再各产出一份 .js。
// 它们和 .cjs 内容相同但模块格式被 package.json 的 type=module 判成 ESM，
// 留着会让人误以为有两份后端模块，删掉避免混淆。
for (const mod of sharedModules) {
  for (const ext of ['.js', '.js.map']) rmSync(path.join(outDir, `${mod}${ext}`), { force: true })
}

/* 修正 require 路径。
   原因：launch.ts 里写 `from './backend'`，tsc 编成 require("./backend")。
   开发态 Node 会依次尝试 .js/.json/.node 并找到，但打包进 asar 后
   `.cjs` 不在默认扩展名列表里 —— 应用启动直接报
   "Cannot find module './backend'"（真机验证过）。
   这里显式补全扩展名，让打包态与开发态都能解析。 */
const mainPath = path.join(outDir, 'main.cjs')
let mainSrc = readFileSync(mainPath, 'utf8')
for (const mod of sharedModules) {
  mainSrc = mainSrc.replaceAll(`require("./${mod}")`, `require("./${mod}.cjs")`)
}
writeFileSync(mainPath, mainSrc)
// preload：CJS。Electron 的 ESM preload 要求 .mjs 且与 sandbox 设置相互牵制；这里只需两个 IPC 转发，用 CJS 最省事。
compile(path.join(repoRoot, 'electron', 'preload.ts'), ['--module', 'commonjs', '--moduleResolution', 'node10'], 'preload.cjs')

console.log(`桌面壳已编译到 ${path.relative(repoRoot, outDir)}/`)
