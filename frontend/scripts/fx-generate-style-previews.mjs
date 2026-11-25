#!/usr/bin/env node
/**
 * 给 lemo-opuscar 的「创作风格」离线录制悬停预览短片。
 *
 * 为什么要录：风格目录里只有 poster.jpg 和 demo/ 源码（canvas 程序），没有成片视频，
 * 卡片悬停时没有东西可播。demo 自己暴露了 window.render(t) / window.DUR / window.READY，
 * 可以按时间点逐帧渲染 —— 录出来的是真实画面，不是拼贴或假动画。
 *
 * 取段：以 style.json 的 frame_sec（作者选的代表帧）为中心，取 --sec 秒；越界时贴边。
 * 没有 window.render 的 demo 不录，写进清单的 skipped，界面如实显示「只有封面」。
 *
 * 用法（frontend/ 下）：
 *   node scripts/fx-generate-style-previews.mjs --only pixel-rpg
 *   node scripts/fx-generate-style-previews.mjs            # 全部
 * 输出：public/fx-style-previews/<slug>.mp4 与 manifest.json
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d }
const CAP = opt('--capabilities', path.resolve('../../capabilities'))
const API = opt('--api', 'http://127.0.0.1:8090/api')
const FFMPEG = opt('--ffmpeg', process.env.FFMPEG || 'ffmpeg')
const SEC = Number(opt('--sec', '4'))
const FPS = Number(opt('--fps', '12'))
const W = 640, H = 360
const ONLY = opt('--only', '')
const OUT = path.resolve('public/fx-style-previews')
const stylesDir = path.join(CAP, 'lemo-opuscar/styles')

mkdirSync(OUT, { recursive: true })
const manifestPath = path.join(OUT, 'manifest.json')
const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { items: {}, skipped: {} }
/* 每一步都要有硬超时：demo 是第三方 canvas 程序，render 可能永不返回，整批不能被一条卡死 */
const withTimeout = (p, ms, label) => {
  let timer
  return Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${label}超时 ${ms / 1000}s`)), ms) })]).finally(() => clearTimeout(timer))
}
/* 每条录完就落盘，中途被打断也不丢已录好的 */
const saveManifest = () => writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n')

const slugs = readdirSync(stylesDir).filter((d) => !d.startsWith('_') && statSync(path.join(stylesDir, d)).isDirectory())
  .filter((d) => !ONLY || ONLY.split(',').includes(d))

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] })
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } })

/* 有 18 条 demo 引用的字体文件不在仓库里（只有 OFL 许可文本，字体要 build.sh 另下），
   document.fonts.load 会一直等，READY 永远不来。原地址取不到时换成本机 DejaVu，
   让画面能真实渲染；换过的字体名写进清单，界面如实说明「字体为替代字体」。 */
const FONT_DIR = opt('--font-dir', '/usr/share/fonts/TTF')
const SUB_FONTS = {
  mono: readFileSync(path.join(FONT_DIR, 'DejaVuSansMono.ttf')),
  serif: readFileSync(path.join(FONT_DIR, 'DejaVuSerif.ttf')),
  sans: readFileSync(path.join(FONT_DIR, 'DejaVuSans.ttf')),
}
/* demo 按 lemo 仓库根写绝对路径（/core/lib.js 共 116 处），挂在后端 /api/capability-assets/ 下解析不到。
   这里起一个只读静态服务，根 = lemo 仓库根，与 lemo 自带 core/render 的页面约定一致。 */
const LEMO_ROOT = path.join(CAP, 'lemo-opuscar')
const NODE_MODULES_ROOT = path.resolve(opt('--node-modules', path.join(process.env.HOME || '/tmp', '.cache/fengmotion/lemo-deps/node_modules')))
const RESUME = args.includes('--resume')
/* 软件 WebGL 下重的 demo 单帧可达十几秒，并发时更慢；补录失败条目时用 --jobs 1 并放宽这两个超时 */
const READY_MS = Number(opt('--ready-timeout', '30')) * 1000
const FRAME_MS = Number(opt('--frame-timeout', '20')) * 1000
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.hdr': 'application/octet-stream', '.bin': 'application/octet-stream', '.gltf': 'model/gltf+json', '.txt': 'text/plain' }
const { createServer } = await import('node:http')
const server = createServer((req, res) => {
  const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  /* 3D demo 的 importmap 指向 /node_modules/three（lemo package.json 声明 three ^0.170），仓库本身不带依赖 */
  const base = rel.startsWith('/node_modules/') ? NODE_MODULES_ROOT : LEMO_ROOT
  const file = path.normalize(path.join(base, rel.startsWith('/node_modules/') ? rel.slice('/node_modules/'.length) : rel))
  if (!file.startsWith(base + path.sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' })
  res.end(readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const ORIGIN = `http://127.0.0.1:${server.address().port}`
const pickFont = (name) => (/mono|code|jetbrains/i.test(name) ? SUB_FONTS.mono : /serif|newsreader|song|ming/i.test(name) ? SUB_FONTS.serif : SUB_FONTS.sans)

/* 并发：每路一个 1080p 软件 WebGL 页面，内存是瓶颈（本机空闲约 4 GB），默认 3 路 */
const JOBS = Math.max(1, Number(opt('--jobs', '3')))

async function recordOne(slug) {
  const key = `capabilities/lemo-opuscar/styles/${slug}`
  const meta = JSON.parse(readFileSync(path.join(stylesDir, slug, 'style.json'), 'utf8'))
  const started = Date.now()
  console.log(`start ${slug}`)
  const page = await ctx.newPage()
  page.on('dialog', (d) => d.dismiss().catch(() => {}))
  const substituted = new Set()
  /* 未就绪时要能说清卡在哪：记下第一条页面报错和缺失的地址，写进跳过原因 */
  const problems = []
  page.on('pageerror', (e) => problems.push(`页面报错：${String(e.message).slice(0, 120)}`))
  page.on('response', (r) => { if (r.status() >= 400) problems.push(`缺文件 ${r.status()}：${new URL(r.url()).pathname}`) })
  await page.route(/\.(woff2?|ttf|otf)(\?.*)?$/i, async (route) => {
    const resp = await route.fetch({ timeout: 10000 }).catch(() => null)
    if (resp && resp.ok()) return route.fulfill({ response: resp })
    const name = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop() || '')
    substituted.add(name)
    return route.fulfill({ status: 200, contentType: 'font/ttf', body: pickFont(name) })
  })
  let ff = null
  try {
    /* 关字幕的参数各 demo 不统一：nosub（has / get 两种读法）与 nosubs，一次都带上 */
    await page.goto(`${ORIGIN}/styles/${slug}/demo/index.html?nosub=1&nosubs=1`, { waitUntil: 'load', timeout: 60000 })
    const ready = await page.waitForFunction(() => window.READY === true && typeof window.render === 'function', null, { timeout: READY_MS }).then(() => true, () => false)
    if (!ready) {
      const hasRender = await withTimeout(page.evaluate(() => typeof window.render === 'function'), 5000, '检查渲染接口').catch(() => false)
      const why = problems.length ? `（${[...new Set(problems)].slice(0, 2).join('；')}）` : ''
      manifest.skipped[key] = (hasRender ? `demo ${READY_MS / 1000} 秒内未就绪，无法逐帧录制` : '没有 window.render，无法逐帧录制') + why
      delete manifest.items[key]
      console.log(`skip ${slug}: ${manifest.skipped[key]}`)
      return
    }
    const dur = Number(await withTimeout(page.evaluate(() => window.DUR), 10000, '读取时长')) || Number(meta.dur) || SEC
    const center = Number(meta.frame_sec) || dur / 2
    const start = Math.max(0, Math.min(dur - SEC, center - SEC / 2))
    const n = Math.round(SEC * FPS)
    const file = `${slug}.mp4`
    ff = spawn(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
      '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', '-movflags', '+faststart', '-an', path.join(OUT, file)], { stdio: ['pipe', 'inherit', 'inherit'] })
    const done = new Promise((res, rej) => ff.on('close', (c) => (c === 0 ? res() : rej(new Error(`ffmpeg exit ${c}`)))))
    /* 失败路径会 SIGKILL ffmpeg，done 随之 reject；没人 await 时不能让它变成未处理的 rejection 把整批带崩 */
    done.catch(() => {})
    ff.stdin.on('error', () => {})
    for (let i = 0; i < n; i++) {
      const t = start + i / FPS
      const b64 = await withTimeout(page.evaluate(async (tt) => {
        await window.render(tt)
        const c = document.querySelector('canvas')
        return c ? c.toDataURL('image/jpeg', 0.85).split(',')[1] : ''
      }, t), FRAME_MS, `第 ${i} 帧渲染`)
      const buf = b64 ? Buffer.from(b64, 'base64') : await withTimeout(page.screenshot({ type: 'jpeg', quality: 85 }), 20000, '截图')
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r))
    }
    ff.stdin.end()
    await done
    const checksum = createHash('sha1').update(readFileSync(path.join(OUT, file))).digest('hex').slice(0, 12)
    manifest.items[key] = { file, start: Number(start.toFixed(2)), seconds: SEC, fps: FPS, checksum, ...(substituted.size ? { fontSubstitutes: [...substituted].sort() } : {}) }
    delete manifest.skipped[key]
    console.log(`ok ${slug} t=${start.toFixed(1)}s ${((Date.now() - started) / 1000).toFixed(1)}s`)
  } catch (e) {
    manifest.skipped[key] = `录制失败：${e.message.split('\n')[0]}`
    delete manifest.items[key]
    console.log(`fail ${slug}: ${e.message.split('\n')[0]}`)
    if (ff && ff.exitCode === null) ff.kill('SIGKILL')
  } finally {
    await withTimeout(page.close({ runBeforeUnload: false }), 10000, '关闭页面').catch(() => {})
    saveManifest()
  }
}

/* --resume：清单里已有且文件还在的不重录 */
const queue = slugs.filter((s) => {
  const it = manifest.items[`capabilities/lemo-opuscar/styles/${s}`]
  return !(RESUME && it && existsSync(path.join(OUT, it.file)))
})
await Promise.all(Array.from({ length: Math.min(JOBS, queue.length) }, async () => {
  while (queue.length) await recordOne(queue.shift())
}))
await browser.close()
server.close()
writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + '\n')
console.log(`items ${Object.keys(manifest.items).length} skipped ${Object.keys(manifest.skipped).length}`)
