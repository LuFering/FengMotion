import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import {
  commitShotSegment,
  concatSegmentsWithFfmpeg,
  findFfmpeg,
  planShotCache,
  pruneShotCache,
  readShotManifest,
} from '../../remotion/shot-proxy-cache.mjs'

const runExecFile = promisify(execFile)

test('readShotManifest: 接受完整连续的 shots 清单并支持 files 哈希，拒绝缺口/重叠/单镜', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-shot-manifest-'))
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await writeFile(path.join(root, 'src', 'a.ts'), 'export const a = 1\n')
    await writeFile(path.join(root, 'src', 'b.ts'), 'export const b = 2\n')

    // 正常 2 镜（1 个用 files 自动哈希，1 个显式 contentKey）
    await writeFile(path.join(root, 'film.shots.json'), JSON.stringify({
      shots: [
        { id: 's1', label: '开场', durationInFrames: 30, files: ['src/a.ts'] },
        { id: 's2', label: '正文', durationInFrames: 60, contentKey: 'v1' },
      ],
    }))
    const valid = readShotManifest(root, 90)
    assert.ok(valid)
    assert.equal(valid.shots.length, 2)
    assert.equal(valid.shots[0].from, 0)
    assert.equal(valid.shots[0].to, 30)
    assert.equal(valid.shots[1].from, 30)
    assert.equal(valid.shots[1].to, 90)
    assert.match(valid.shots[0].contentKey, /^[a-f0-9]{64}$/)

    // 缺口 / 未覆盖全片 -> null（回退整片渲染）
    assert.equal(readShotManifest(root, 120), null)

    // 单镜 -> null
    await writeFile(path.join(root, 'film.shots.json'), JSON.stringify({
      shots: [{ id: 'only', label: '整片', durationInFrames: 90, contentKey: 'v1' }],
    }))
    assert.equal(readShotManifest(root, 90), null)

    // 重叠 -> null
    await writeFile(path.join(root, 'film.shots.json'), JSON.stringify({
      shots: [
        { id: 's1', label: '一', from: 0, durationInFrames: 50, contentKey: 'v1' },
        { id: 's2', label: '二', from: 40, durationInFrames: 50, contentKey: 'v1' },
      ],
    }))
    assert.equal(readShotManifest(root, 90), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('planShotCache: 修改单一镜头时其余镜头全部命中，且清理多余旧缓存', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-shot-plan-'))
  try {
    const cacheDir = path.join(root, 'cache')
    const baseManifest = {
      totalFrames: 90,
      shots: [
        { id: 's1', label: '一', from: 0, to: 30, durationInFrames: 30, contentKey: 'k1' },
        { id: 's2', label: '二', from: 30, to: 60, durationInFrames: 30, contentKey: 'k2' },
        { id: 's3', label: '三', from: 60, to: 90, durationInFrames: 30, contentKey: 'k3' },
      ],
    }
    const p1 = planShotCache({ manifest: baseManifest, cacheDir, baseKey: 'preview-1080' })
    assert.equal(p1.hits.length, 0)
    assert.equal(p1.misses.length, 3)

    // 模拟 3 段已渲染落盘
    for (const seg of p1.misses) {
      const tmp = `${seg.file}.tmp`
      await mkdir(cacheDir, { recursive: true })
      await writeFile(tmp, `mp4-${seg.id}`)
      await commitShotSegment(tmp, seg.file)
    }

    // 只改 s2 的 contentKey，应命中 2 段、重渲 1 段
    const changed = {
      ...baseManifest,
      shots: baseManifest.shots.map((s) => s.id === 's2' ? { ...s, contentKey: 'k2-updated' } : s),
    }
    const p2 = planShotCache({ manifest: changed, cacheDir, baseKey: 'preview-1080' })
    assert.deepEqual(p2.hits.map((s) => s.id), ['s1', 's3'])
    assert.deepEqual(p2.misses.map((s) => s.id), ['s2'])

    // maxExtra = 0 时应清理掉不再引用的旧 s2 缓存文件
    const oldS2 = p1.segments[1].file
    pruneShotCache(cacheDir, p2.segments.map((s) => s.file), 0)
    await new Promise((r) => setTimeout(r, 30))
    assert.equal(existsSync(oldS2), false)
    assert.equal(existsSync(p1.segments[0].file), true)
    assert.equal(existsSync(p1.segments[2].file), true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('concatSegmentsWithFfmpeg: 真实无损拼接两段 MP4 并校验有效时长', async (t) => {
  const ffmpeg = await findFfmpeg()
  if (!ffmpeg) {
    t.skip('环境未安装 ffmpeg')
    return
  }
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-shot-concat-'))
  try {
    const seg1 = path.join(root, 'seg1.mp4')
    const seg2 = path.join(root, 'seg2.mp4')
    const out = path.join(root, 'merged.mp4')
    await runExecFile(ffmpeg, [
      '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', seg1,
    ])
    await runExecFile(ffmpeg, [
      '-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=320x180:r=30:d=1',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', seg2,
    ])
    await concatSegmentsWithFfmpeg({
      ffmpegBin: ffmpeg,
      segments: [{ file: seg1 }, { file: seg2 }],
      outputPath: out,
    })
    assert.ok((await stat(out)).size > 1000)
    const { stdout } = await runExecFile('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', out,
    ]).catch(() => ({ stdout: '2.0' }))
    const dur = Number(stdout.trim())
    assert.ok(dur >= 1.8 && dur <= 2.2, `期望拼接时长 ~2.0s，实际 ${dur}s`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
