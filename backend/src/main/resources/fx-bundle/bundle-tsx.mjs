/*
 * 导入的 TSX 连同同仓库依赖合成单文件（第九轮 N-FE-C）。
 *
 * 为什么要打包：出静帧脚本与 Agent 都只认单个文件；组件引用同仓库的 ../ease、../theme 时会被判「缺依赖」。
 * 后端已把仓库的代码文件解压到本机缓存，这里用 esbuild 把组件和它引用到的同仓库文件合成一个文件；
 * react / remotion / @remotion/* / three 这类本机渲染环境自带的包保持外部引用，不打进来。
 *
 * 每条产出两份：
 *   out     组件单文件（存进特效库，Agent 引用它），保留原导出
 *   preview 出静帧用的包装：带一组示例 props（逐字字幕的 page / captions、text / title），默认导出
 *
 * 用法：node bundle-tsx.mjs <清单.json>
 *   清单：[{ id, root, entry, out, preview, hint, banner }]（root / entry / out / preview 为绝对路径，entry 必须在 root 内）
 *   环境：FENGMOTION_NODE_MODULES 指向含 esbuild 的 node_modules
 * 输出（stdout 最后一行）：{ type: 'bundled', results: [{ id, ok, files?, exportName?, error? }] }
 *
 * 不执行仓库里的任何代码：esbuild 只做语法转换与拼接；只读 root 之内的文件。
 */
import { readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

const EXTERNAL = /^(react|react-dom|remotion|@remotion\/[a-z0-9-]+|three|@react-three\/[a-z0-9-]+)(\/.*)?$/
/** 依赖文件数、读入总量、产物大小上限：超过多半是把整个演示站点拖进来了 */
const MAX_INPUTS = 40
const MAX_INPUT_BYTES = 800_000
const MAX_OUTPUT_BYTES = 300_000

function done(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

/** 外部包放行；只允许读 root 之内的文件（防止 ../../ 读到仓库外） */
function guard(root) {
  return {
    name: 'fengmotion-guard',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return undefined
        if (EXTERNAL.test(args.path)) return { path: args.path, external: true }
        return undefined
      })
      build.onLoad({ filter: /.*/ }, (args) => {
        const rel = path.relative(root, args.path)
        if (rel.startsWith('..') || path.isAbsolute(rel)) return { errors: [{ text: '引用了仓库之外的文件' }] }
        return undefined
      })
    },
  }
}

function options(root) {
  return {
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: 'es2020',
    jsx: 'preserve',
    charset: 'utf8',
    metafile: true,
    logLevel: 'silent',
    absWorkingDir: root,
    plugins: [guard(root)],
    loader: { '.ts': 'ts', '.tsx': 'tsx', '.js': 'jsx', '.jsx': 'jsx', '.mjs': 'js', '.json': 'json', '.css': 'empty' },
  }
}

/** esbuild 的英文报错换成白话；位置用仓库内相对路径 */
function explain(error) {
  const first = error?.errors?.[0]
  const text = String(first?.text ?? error?.message ?? error)
  const where = first?.location ? `（${first.location.file}:${first.location.line}）` : ''
  const unresolved = /Could not resolve "([^"]+)"/.exec(text)
  if (unresolved) {
    const spec = unresolved[1]
    return spec.startsWith('.') || spec.startsWith('/')
      ? `找不到同仓库文件 ${spec}${where}`
      : `依赖 ${spec} 不在本机渲染环境里，仓库里也没有${where}`
  }
  if (/No loader is configured/.test(text)) return `引用了不支持的文件类型${where}`
  if (text.startsWith('引用了')) return `${text}${where}`
  return `打包失败：${text}${where}`.slice(0, 300)
}

/** 选要预览的导出：与文件同名的 → default → 第一个首字母大写的导出 */
function pickExport(exports, hint) {
  if (hint && exports.includes(hint)) return hint
  if (exports.includes('default')) return 'default'
  return exports.find((name) => /^[A-Z]/.test(name)) ?? null
}

function previewSource(entry, exportName) {
  const spec = JSON.stringify(`./${path.basename(entry)}`)
  const binding = exportName === 'default' ? 'default as __FmC' : `${exportName} as __FmC`
  return [
    `import { ${binding} } from ${spec}`,
    /* 逐字字幕类组件不给 page 就什么都不画；这里给一页四个词的示例，第 54 帧（1.8 秒）落在第三个词上 */
    "const __fmWords = ['这一段', '示例字幕', '逐字', '高亮']",
    "const __fmTokens = __fmWords.map((w, i) => ({ text: (i ? ' ' : '') + w, fromMs: i * 800, toMs: (i + 1) * 800 }))",
    'const __fmSample = {',
    "  page: { text: __fmWords.join(' '), startMs: 0, durationMs: 3200, tokens: __fmTokens },",
    '  captions: __fmTokens.map((t) => ({ text: t.text, startMs: t.fromMs, endMs: t.toMs, timestampMs: null, confidence: 1 })),',
    "  text: '示例文字', title: '示例标题', subtitle: '示例副标题',",
    '}',
    "export const __FmPreview = (props: any) => <div style={{ position: 'absolute', inset: 0, background: '#1b1d22' }}><__FmC {...__fmSample} {...props} /></div>",
    'export default __FmPreview',
    '',
  ].join('\n')
}

async function bundleOne(esbuild, item) {
  const root = path.resolve(item.root)
  const entry = path.resolve(item.entry)
  const rel = path.relative(root, entry)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return { ok: false, error: '组件文件不在仓库目录里' }

  const component = await esbuild.build({ ...options(root), entryPoints: [entry], banner: item.banner ? { js: item.banner } : undefined })
  const inputs = Object.values(component.metafile.inputs)
  const inputBytes = inputs.reduce((sum, input) => sum + (input.bytes ?? 0), 0)
  if (inputs.length > MAX_INPUTS) return { ok: false, error: `引用的同仓库文件太多（${inputs.length} 个，上限 ${MAX_INPUTS}）` }
  if (inputBytes > MAX_INPUT_BYTES) return { ok: false, error: `引用的同仓库文件太大（${Math.round(inputBytes / 1000)} KB，上限 ${MAX_INPUT_BYTES / 1000} KB）` }
  const code = component.outputFiles[0]?.text ?? ''
  if (Buffer.byteLength(code) > MAX_OUTPUT_BYTES) return { ok: false, error: `合成后的文件超过 ${MAX_OUTPUT_BYTES / 1000} KB` }
  const exports = Object.values(component.metafile.outputs)[0]?.exports ?? []
  const exportName = pickExport(exports, item.hint)
  await writeFile(item.out, code)
  if (!exportName) return { ok: true, files: inputs.length, exportName: null, previewError: '没有导出组件（找不到首字母大写的导出）' }

  try {
    const preview = await esbuild.build({
      ...options(root),
      stdin: { contents: previewSource(entry, exportName), resolveDir: path.dirname(entry), sourcefile: '__fengmotion_preview.tsx', loader: 'tsx' },
    })
    /* 出静帧脚本按 `export default|const|function` 认「有导出组件」；esbuild 产出的是 export { … }，补一个标记 */
    await writeFile(item.preview, `${preview.outputFiles[0]?.text ?? ''}\nexport const __fengmotionPreview = true\n`)
  } catch (error) {
    return { ok: true, files: inputs.length, exportName, previewError: explain(error) }
  }
  return { ok: true, files: inputs.length, exportName }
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
    const absolute = ['root', 'entry', 'out', 'preview'].every((key) => path.isAbsolute(item?.[key] ?? ''))
    if (!item?.id || !absolute) {
      results.push({ id: item?.id, ok: false, error: 'invalid_item' })
      continue
    }
    try {
      results.push({ id: item.id, ...(await bundleOne(esbuild, item)) })
    } catch (error) {
      results.push({ id: item.id, ok: false, error: explain(error) })
    }
  }
  done({ type: 'bundled', results })
}

main().catch((error) => done({ type: 'error', error: String(error?.message ?? error).slice(0, 300) }))
