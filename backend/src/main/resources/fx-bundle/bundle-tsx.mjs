/*
 * 导入的 TSX 打成单文件，供出静帧用（第九轮 N-FE-C）。
 *
 * 为什么要打包：出静帧脚本只认单个文件，组件引用同仓库的 ../ease、../theme 时会被判「缺依赖」。
 * 后端已把组件和它引用到的同仓库文件按原目录放进一个临时树，这里用 esbuild 合成一个文件；
 * react / remotion / @remotion/* / three 这类本机渲染环境自带的包保持外部引用，不打进来。
 *
 * 用法：node bundle-tsx.mjs <清单.json>
 *   清单：[{ id, entry, out }]（entry、out 为绝对路径）
 *   环境：FENGMOTION_NODE_MODULES 指向含 esbuild 的 node_modules
 * 输出（stdout 最后一行）：{ type: 'bundled', results: [{ id, ok, error? }] }
 *
 * 不执行仓库里的任何代码：esbuild 只做语法转换与拼接。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const EXTERNAL = ['react', 'react/*', 'react-dom', 'react-dom/*', 'remotion', 'remotion/*', '@remotion/*', 'three', 'three/*', '@react-three/*']

function done(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

async function main() {
  const manifest = process.argv[2]
  const nodeModules = process.env.FENGMOTION_NODE_MODULES
  if (!manifest || !nodeModules) return done({ type: 'error', error: '缺少清单或 FENGMOTION_NODE_MODULES' })
  let esbuild
  try {
    esbuild = createRequire(path.join(nodeModules, 'noop.js'))('esbuild')
  } catch {
    return done({ type: 'error', error: '本机渲染环境里没有 esbuild' })
  }
  const items = JSON.parse(await readFile(manifest, 'utf8'))
  const results = []
  for (const item of items) {
    if (!item?.id || !path.isAbsolute(item.entry ?? '') || !path.isAbsolute(item.out ?? '')) {
      results.push({ id: item?.id, ok: false, error: 'invalid_item' })
      continue
    }
    try {
      const out = await esbuild.build({
        entryPoints: [item.entry],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'browser',
        jsx: 'preserve',
        loader: { '.ts': 'ts', '.tsx': 'tsx', '.js': 'jsx', '.jsx': 'jsx' },
        external: EXTERNAL,
        logLevel: 'silent',
        absWorkingDir: path.dirname(item.entry),
      })
      const code = out.outputFiles[0]?.text ?? ''
      /* 出静帧脚本按 `export default|const|function` 认「有导出组件」；esbuild 产出的是 export { … }，补一个标记 */
      await writeFile(item.out, `${code}\nexport const __fengmotionPreview = true\n`)
      results.push({ id: item.id, ok: true })
    } catch (error) {
      const first = error?.errors?.[0]
      const text = first ? `${first.text}${first.location ? `（${first.location.file}:${first.location.line}）` : ''}` : String(error?.message ?? error)
      results.push({ id: item.id, ok: false, error: text.slice(0, 300) })
    }
  }
  done({ type: 'bundled', results })
}

main().catch((error) => done({ type: 'error', error: String(error?.message ?? error).slice(0, 300) }))
