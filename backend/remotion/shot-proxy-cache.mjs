/**
 * 框架无关的按镜头增量代理渲染缓存（Shot-Level Proxy Cache）。
 *
 * 设计原则：
 * 1) 零侵入默认路径：只有项目根目录显式提供 `film.shots.json`（或 `.fengmotion/shot-manifest.json`）且
 *    完整、无重叠地覆盖 `[0, totalFrames)`（至少 2 个镜头）时才启用；否则返回 null，自动沿用整片渲染。
 * 2) 框架无关：无论是 DOM / SVG / Canvas2D / WebGL / Pixi / p5 / GSAP 还是混合工程，
 *    只要按镜头切分帧段并给出 contentKey（或 files 列表），修改单一镜头时仅重渲该段并用 ffmpeg concat 无损拼接。
 * 3) 安全降级：拼接失败时由调用方捕获并回退整片渲染，绝不破坏预览与出片稳定性。
 */
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { mkdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const runExecFile = promisify(execFile)

export const SHOT_MANIFEST_CANDIDATES = [
  'film.shots.json',
  path.join('.fengmotion', 'shot-manifest.json'),
]

/** 定位可用的 ffmpeg 可执行文件（优先 FENGMOTION_FFMPEG，其次 PATH）。 */
export async function findFfmpeg() {
  const configured = process.env.FENGMOTION_FFMPEG?.trim()
  if (configured && existsSync(configured)) return configured
  try {
    await runExecFile('ffmpeg', ['-version'], { timeout: 3000 })
    return 'ffmpeg'
  } catch {
    return null
  }
}

function hashFiles(projectDir, relFiles) {
  const hash = createHash('sha256')
  const rootReal = path.resolve(projectDir)
  const sorted = [...new Set(relFiles)].filter((f) => typeof f === 'string' && f.trim()).sort()
  if (sorted.length === 0) return null
  for (const rel of sorted) {
    const abs = path.resolve(rootReal, rel)
    if (!abs.startsWith(rootReal + path.sep)) return null
    const info = lstatSync(abs, { throwIfNoEntry: false })
    if (!info || info.isSymbolicLink() || !info.isFile()) return null
    hash.update(`file ${rel} ${info.size}\n`)
    hash.update(readFileSync(abs))
  }
  return hash.digest('hex')
}

/**
 * 读取并严格校验项目的按镜头清单。
 * 要求：至少 2 个镜头、从 0 开始连续无重叠且完整覆盖 `[0, totalFrames)`，每段带稳定 id 与 contentKey（或 files）。
 */
export function readShotManifest(projectDir, totalFrames) {
  if (!projectDir || !Number.isInteger(totalFrames) || totalFrames <= 1) return null
  let raw = null
  for (const rel of SHOT_MANIFEST_CANDIDATES) {
    const file = path.join(projectDir, rel)
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info || info.isSymbolicLink() || !info.isFile()) continue
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'))
      break
    } catch {
      return null
    }
  }
  if (!raw || !Array.isArray(raw.shots) || raw.shots.length < 2) return null

  const seenIds = new Set()
  const shots = []
  let cursor = 0
  for (const entry of raw.shots) {
    if (!entry || typeof entry.id !== 'string' || !entry.id.trim()) return null
    const id = entry.id.trim()
    if (seenIds.has(id) || !/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return null
    seenIds.add(id)
    const durationInFrames = entry.durationInFrames
    if (!Number.isInteger(durationInFrames) || durationInFrames <= 0) return null
    const from = entry.from === undefined ? cursor : entry.from
    if (!Number.isInteger(from) || from !== cursor) return null
    const to = from + durationInFrames
    if (to > totalFrames) return null

    let contentKey = typeof entry.contentKey === 'string' && entry.contentKey.trim()
      ? entry.contentKey.trim()
      : null
    if (!contentKey && Array.isArray(entry.files) && entry.files.length > 0) {
      contentKey = hashFiles(projectDir, entry.files)
    }
    if (!contentKey) return null

    shots.push({
      id,
      label: typeof entry.label === 'string' && entry.label.trim() ? entry.label.trim().slice(0, 80) : id,
      from,
      to,
      durationInFrames,
      contentKey,
    })
    cursor = to
  }
  if (cursor !== totalFrames) return null
  return { shots, totalFrames }
}

/** 计算每个镜头的确定性缓存键并区分 hits / misses。 */
export function planShotCache({ manifest, cacheDir, baseKey }) {
  const segments = []
  const hits = []
  const misses = []
  for (const shot of manifest.shots) {
    const keyHash = createHash('sha256')
      .update(String(baseKey ?? ''))
      .update('\n')
      .update(shot.id)
      .update('\n')
      .update(`${shot.from}:${shot.durationInFrames}`)
      .update('\n')
      .update(shot.contentKey)
      .digest('hex')
      .slice(0, 24)
    const file = path.join(cacheDir, `${keyHash}.mp4`)
    const info = lstatSync(file, { throwIfNoEntry: false })
    const hit = Boolean(info && !info.isSymbolicLink() && info.isFile() && info.size > 0)
    const seg = { ...shot, shotKey: keyHash, file, hit }
    segments.push(seg)
    if (hit) hits.push(seg)
    else misses.push(seg)
  }
  return { segments, hits, misses }
}

/** 原子替换单个镜头缓存文件（同目录临时文件 -> rename）。 */
export async function commitShotSegment(tmpFile, targetFile) {
  await mkdir(path.dirname(targetFile), { recursive: true })
  await rename(tmpFile, targetFile)
}

/** 清理过期的镜头缓存段，保留本次使用的文件与最近若干个额外段。 */
export function pruneShotCache(cacheDir, keepFiles = [], maxExtra = 24) {
  if (!existsSync(cacheDir)) return
  const keep = new Set(keepFiles.map((f) => path.resolve(f)))
  const extras = []
  for (const name of readdirSync(cacheDir)) {
    if (!/^[a-f0-9]{24}\.mp4$/.test(name)) continue
    const abs = path.resolve(cacheDir, name)
    if (keep.has(abs)) continue
    try {
      const st = statSync(abs)
      extras.push({ abs, mtimeMs: st.mtimeMs })
    } catch { /* ignore */ }
  }
  extras.sort((a, b) => b.mtimeMs - a.mtimeMs)
  for (const item of extras.slice(Math.max(0, maxExtra))) {
    void unlink(item.abs).catch(() => undefined)
  }
}

function escapeConcatPath(p) {
  return path.resolve(p).replace(/'/g, "'\\''")
}

/** 使用 ffmpeg concat demuxer 毫秒级无损拼接镜头 MP4 段。 */
export async function concatSegmentsWithFfmpeg({ ffmpegBin, segments, outputPath }) {
  if (!ffmpegBin) throw new Error('ffmpeg_unavailable: 未找到可用的 ffmpeg')
  if (!Array.isArray(segments) || segments.length === 0) throw new Error('concat_empty: 没有可拼接的镜头段')
  await mkdir(path.dirname(outputPath), { recursive: true })
  const listDir = path.join(os.tmpdir(), `fm-concat-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  await mkdir(listDir, { recursive: true })
  const listFile = path.join(listDir, 'list.txt')
  const tmpOut = `${outputPath}.concat-${process.pid}-${Date.now()}.mp4`
  try {
    const content = segments.map((s) => `file '${escapeConcatPath(s.file)}'`).join('\n') + '\n'
    await writeFile(listFile, content, 'utf8')
    await runExecFile(ffmpegBin, [
      '-y', '-v', 'error',
      '-f', 'concat', '-safe', '0',
      '-i', listFile,
      '-c', 'copy',
      '-movflags', '+faststart',
      tmpOut,
    ], { timeout: 60_000 })
    await rename(tmpOut, outputPath)
  } catch (error) {
    await unlink(tmpOut).catch(() => undefined)
    throw error
  } finally {
    await rm(listDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
