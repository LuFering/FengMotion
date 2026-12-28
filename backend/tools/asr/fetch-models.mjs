#!/usr/bin/env node
/**
 * 按需下载转写模型到数据目录（由后端在首次需要时后台调用，也可手动运行）。
 *
 * 用法：node fetch-models.mjs --dir <模型目录> [--status]
 *   --status  只检查，不下载；输出 {"ready": bool, "missing": [...]}
 *
 * 模型（许可见 docs/decisions/2026-11-27-口播转写模型选型与许可.md）：
 *   - FireRedASR2-CTC int8（FireRedTeam，Apache-2.0；sherpa-onnx 转换版，Apache-2.0）
 *   - silero-vad v5（Silero Team，MIT；用 v5 而不是 sherpa-onnx 的 silero_vad.onnx：后者没有版本标识，
 *     查不到对应上游哪一版，早期版本曾是 CC BY-NC）
 *
 * 做法：下到 <dir>/.partial-*，tar.bz2 用系统 tar 解压（Linux/macOS/Windows 10+ 自带），
 * 解压后逐个核对 sha256，全部对上才改名到正式位置；中途失败删掉半成品，下次重来。
 * 结果写 stdout 一行 JSON；失败退出码非 0，stderr 末行 {"error": "..."}。
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const RELEASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models'

/** 模型清单：改动这里就要同步后端 SpeechTranscriber.MODEL 与决策记录。 */
export const MODELS = [
  {
    id: 'fire-red-asr2-ctc',
    dir: 'sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25',
    archive: `${RELEASE}/sherpa-onnx-fire-red-asr2-ctc-zh_en-int8-2026-02-25.tar.bz2`,
    files: {
      'model.int8.onnx': 'ca3dbabd82170110cc0b343c2890866d449984bc9cd92b9a18371ff80a81bb99',
      'tokens.txt': '1bc613de2112d257e61a349c3e72d1b1a9cf19c33d3ca954197ad2171e5ea07b',
    },
  },
  {
    id: 'silero-vad',
    file: 'silero_vad_v5.onnx',
    url: `${RELEASE}/silero_vad_v5.onnx`,
    sha256: '6b99cbfd39246b6706f98ec13c7c50c6b299181f2474fa05cbc8046acc274396',
  },
]

function args(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) out[argv[i].slice(2)] = true
    else { out[argv[i].slice(2)] = next; i++ }
  }
  return out
}

async function sha256(file) {
  const hash = createHash('sha256')
  await pipeline(createReadStream(file), hash)
  return hash.digest('hex')
}

/** 已就绪：文件在、大小非零（完整 sha256 只在下载后核对一次，避免每次启动读 700MB）。 */
export function missing(dir) {
  const out = []
  for (const m of MODELS) {
    const files = m.files ? Object.keys(m.files).map((f) => path.join(dir, m.dir, f)) : [path.join(dir, m.file)]
    if (files.some((f) => !existsSync(f) || statSync(f).size === 0)) out.push(m.id)
  }
  return out
}

async function download(url, target) {
  const proxy = process.env.FENGMOTION_ASR_PROXY
  const dispatcher = proxy ? new (await import('undici')).ProxyAgent(proxy) : undefined
  const response = await fetch(url, { redirect: 'follow', dispatcher })
  if (!response.ok || !response.body) throw new Error(`下载失败（HTTP ${response.status}）：${path.basename(url)}`)
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target))
}

async function fetchModel(dir, m) {
  const partial = mkdtempSync(path.join(dir, `.partial-${m.id}-`))
  try {
    if (m.url) {
      const file = path.join(partial, m.file)
      await download(m.url, file)
      if (await sha256(file) !== m.sha256) throw new Error(`${m.file} 校验不一致`)
      renameSync(file, path.join(dir, m.file))
      return
    }
    const archive = path.join(partial, 'model.tar.bz2')
    await download(m.archive, archive)
    const tar = spawnSync('tar', ['-xjf', archive, '-C', partial], { stdio: ['ignore', 'ignore', 'pipe'] })
    if (tar.status !== 0) throw new Error(`解压失败：${String(tar.stderr || tar.error || '').trim().slice(-200)}`)
    rmSync(archive, { force: true })
    const extracted = path.join(partial, m.dir)
    for (const [name, want] of Object.entries(m.files)) {
      const file = path.join(extracted, name)
      if (!existsSync(file) || await sha256(file) !== want) throw new Error(`${name} 校验不一致`)
    }
    // 样例音频不需要
    rmSync(path.join(extracted, 'test_wavs'), { recursive: true, force: true })
    const final = path.join(dir, m.dir)
    // 仅替换已校验的模型清单文件，保留模型目录中的其它内容。
    mkdirSync(final, { recursive: true })
    if (lstatSync(final).isSymbolicLink()) throw new Error('模型目录不可为符号链接')
    for (const name of Object.keys(m.files)) renameSync(path.join(extracted, name), path.join(final, name))
  } finally {
    rmSync(partial, { recursive: true, force: true })
  }
}

async function main() {
  const opts = args(process.argv)
  if (!opts.dir || opts.dir === true) throw new Error('缺少参数 --dir')
  const dir = path.resolve(String(opts.dir))
  mkdirSync(dir, { recursive: true })
  if (lstatSync(dir).isSymbolicLink()) throw new Error('模型根目录不可为符号链接')
  const before = missing(dir)
  if (opts.status) {
    process.stdout.write(JSON.stringify({ ready: before.length === 0, missing: before }) + '\n')
    return
  }
  const started = Date.now()
  for (const m of MODELS) if (before.includes(m.id)) await fetchModel(dir, m)
  const after = missing(dir)
  process.stdout.write(JSON.stringify({ ready: after.length === 0, missing: after, fetched: before,
    elapsedMs: Date.now() - started }) + '\n')
  if (after.length) process.exit(1)
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({ error: String(error?.message ?? error) }) + '\n')
  process.exit(1)
})
