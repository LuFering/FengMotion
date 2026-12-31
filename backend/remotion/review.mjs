/** 可选的项目局部观察工具。只写 qa 下本次新建的目录，不登记版本。 */
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstatSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { cpDir, loadFrom, parseArgs, renderProject, resolveBrowser, resolveNodeModules } from './render-shared.mjs'
import { projectKitVersion } from './kit/resolve.mjs'
import { findFfmpeg } from './shot-proxy-cache.mjs'

const root = process.cwd()
const args = parseArgs(process.argv.slice(2))
const run = promisify(execFile)

function local(name) {
  const file = path.resolve(root, name)
  const parts = path.relative(root, file).split(path.sep)
  if (!parts[0] || parts[0] === '..' || path.isAbsolute(path.relative(root, file))) throw Error('路径须在当前项目内')
  let current = root
  for (const part of parts) {
    current = path.join(current, part)
    const info = lstatSync(current, { throwIfNoEntry: false })
    if (info?.isSymbolicLink()) throw Error('路径不能包含符号链接')
  }
  return file
}

async function canvas(draw, ...values) {
  const nodeModules = resolveNodeModules(import.meta.dirname)
  const { openBrowser } = await loadFrom(nodeModules, '@remotion/renderer')
  const browserExecutable = (await resolveBrowser({ nodeModules, browser: null })).path
  const browser = await openBrowser('chrome', { browserExecutable })
  try {
    const page = await browser.newPage({ context: null, logLevel: 'warn', indent: false,
      pageIndex: 0, onBrowserLog: null, onLog: () => {} })
    const result = await page.evaluate(draw, ...values)
    if (result?.data) {
      // Chrome 给出的实际字体及字形数量，避免把 CSS 请求的字体误报为命中。
      try {
        const cdp = page._client()
        await cdp.send('DOM.enable')
        await cdp.send('CSS.enable')
        const { value: { root } } = await cdp.send('DOM.getDocument')
        const { value: { nodeIds } } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'p' })
        for (const [i, nodeId] of nodeIds.entries()) {
          const { value: { fonts } } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId })
          result.data[i].usedFonts = fonts.map(({ familyName, glyphCount }) => ({ familyName, glyphCount }))
        }
      } catch { /* 无法读取字体明细时仍保留画布尺寸实测 */ }
    }
    return result
  } finally { await browser.close({ silent: true }) }
}

async function typography(dir) {
  const fonts = (args.fonts || 'sans-serif,serif,monospace').split(',').map(s => s.trim()).filter(Boolean)
  const size = Number(args.size || 48), weight = Number(args.weight || 500), spacing = Number(args.spacing || 0)
  if (!fonts.length || !(size > 0 && size <= 512) || !(weight >= 1 && weight <= 1000) || !Number.isFinite(spacing)) throw Error('请检查字体和排版参数')
  const fontData = args.font ? await readFile(local(args.font), 'base64') : null
  const result = await canvas(async (fonts, text, size, weight, spacing, fontData) => {
    if (fontData) {
      const face = new FontFace('ProjectFont', 'url(data:font/woff2;base64,' + fontData + ')')
      document.fonts.add(await face.load())
      fonts.unshift('ProjectFont')
    }
    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    const lines = text.split('\n')
    const row = 38 + lines.length * size * 1.4
    canvas.width = 1280
    canvas.height = Math.ceil(row * fonts.length)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    const data = fonts.map((font, index) => {
      const y = index * row
      ctx.fillStyle = '#586474'
      ctx.font = '16px sans-serif'
      ctx.letterSpacing = '0px'
      ctx.fillText(font, 24, y + 23)
      ctx.fillStyle = '#15191e'
      const family = ['serif','sans-serif','monospace'].includes(font) ? font : JSON.stringify(font)
      ctx.font = weight + ' ' + size + 'px ' + family
      ctx.letterSpacing = spacing + 'px'
      const probe = document.createElement('p')
      probe.style.font = ctx.font
      probe.textContent = text
      document.body.append(probe)
      return { font, lines: lines.map((line, i) => {
        const m = ctx.measureText(line)
        ctx.fillText(line, 24, y + 30 + size * (1 + i * 1.4))
        return { width: m.width, height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent, clipped: m.width > 1256 }
      }) }
    })
    return { data, jpeg: canvas.toDataURL('image/jpeg', 0.9).split(',')[1] }
  }, fonts, args.text, size, weight, spacing, fontData)
  if (!result.jpeg) throw Error('排版预览超出浏览器画布大小')
  await writeFile(path.join(dir, 'type.jpg'), Buffer.from(result.jpeg, 'base64'))
  return { image: 'type.jpg', size, weight, spacing, metrics: result.data, note: 'Chromium 实测，系统缺字或缺字体时可能回退。' }
}

async function renderClip(out, from, to) {
  const config = JSON.parse(await readFile(local('film.config.json'), 'utf8'))
  const entry = path.relative(root, local(config.entry))
  const workDir = await mkdtemp(path.join(os.tmpdir(), 'fm-review-'))
  try {
    await cpDir(root, workDir, ['qa'])
    const result = await renderProject({ workDir, projectDir: root, nodeModules: resolveNodeModules(import.meta.dirname),
      kitVersion: projectKitVersion(root), compositionId: config.compositionId, entryPoint: path.join(workDir, entry),
      props: {}, out, quality: 'preview', reviewRange: { from, to } })
    return Math.floor(from * result.fps) / result.fps
  } finally { process.chdir(root); await rm(workDir, { recursive: true, force: true }) }
}

async function motion(dir) {
  const from = Number(args.from), to = Number(args.to)
  if (!(from >= 0 && to > from && Number.isFinite(to))) throw Error('请提供有效的起止秒数')
  const bin = await findFfmpeg()
  if (!bin) throw Error('局部观察需要 FFmpeg')
  const ff = async (...params) => (await run(bin, ['-v', 'error', '-nostdin', ...params],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 })).stdout
  const video = path.join(dir, 'preview.mp4')
  const started = performance.now()
  const start = args.input ? from : await renderClip(video, from, to)
  const clip = (input, dest) => ff('-ss', String(start), '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov,matroska,webm', '-i', local(input), '-t', String(to - start),
    '-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=960:960:force_original_aspect_ratio=decrease:force_divisible_by=2',
    '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', dest)
  if (args.input) await clip(args.input, video)
  const previewMs = Math.round(performance.now() - started)
  const previous = path.join(dir, 'before.mp4')
  if (args.before) await clip(args.before, previous)
  const step = (to - start) / 12
  const frames = async file => {
    const raw = await ff('-i', file, '-vf', 'fps=' + (1 / step) + ':round=up,scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2',
      '-frames:v', '12', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-')
    const images = []
    for (let offset = 0; offset < raw.length; offset += 320 * 180 * 3) images.push(raw.subarray(offset, offset + 320 * 180 * 3))
    if (!images.length) throw Error('所选区间没有可读取的视频帧')
    return images
  }
  const now = await frames(video), before = args.before ? await frames(previous) : []
  const difference = (a, b) => {
    if (!b) return null
    let sum = 0
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
    return +(sum / a.length / 255).toFixed(5)
  }
  const samples = now.map((frame, i) => ({ at: +(start + step * i).toFixed(4),
    motion: difference(frame, now[i - 1]), baselineDifference: difference(frame, before[i]) }))
  const pcm = await ff('-i', video, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-').catch(() => null)
  const rms = []
  for (let i = 0; i < (pcm?.length ?? 0); i += 1600) {
    let power = 0, n = 0
    for (let j = i; j < Math.min(pcm.length, i + 1600); j += 2) { power += (pcm.readInt16LE(j) / 32768) ** 2; n++ }
    rms.push(+Math.sqrt(power / n).toFixed(4))
  }
  const sheet = await canvas((images, old, times, volume) => {
    const canvas = document.createElement('canvas')
    canvas.width = 960
    const gridHeight = Math.ceil(images.length / 3) * (old.length ? 400 : 200)
    canvas.height = gridHeight + (volume.length ? 72 : 0)
    const ctx = canvas.getContext('2d')
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.font = '14px monospace'
    ctx.fillStyle = 'white'
    const put = (src, x, y, label) => {
      if (!src) return
      const bytes = atob(src), image = ctx.createImageData(320, 180)
      for (let i = 0, j = 0; i < bytes.length; i += 3, j += 4) {
        image.data[j] = bytes.charCodeAt(i)
        image.data[j+1] = bytes.charCodeAt(i+1)
        image.data[j+2] = bytes.charCodeAt(i+2)
        image.data[j+3] = 255
      }
      ctx.putImageData(image, x, y)
      ctx.fillText(label, x + 6, y + 195)
    }
    images.forEach((image, i) => {
      const x = i % 3 * 320, y = Math.floor(i / 3) * (old.length ? 400 : 200)
      if (old.length) put(old[i], x, y, 'Before ' + times[i] + 's')
      put(image, x, y + (old.length ? 200 : 0), (old.length ? 'After ' : '') + times[i] + 's')
    })
    if (volume.length) {
      ctx.fillText('Audio level (RMS / 100 ms)', 6, gridHeight + 18)
      const step = canvas.width / volume.length
      ctx.fillStyle = '#7cdbbf'
      volume.forEach((value, i) => {
        const h = Math.max(1, Math.sqrt(value) * 44)
        ctx.fillRect(i * step, canvas.height - h - 3, Math.max(1, step - 1), h)
      })
    }
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1]
  }, now.map(b => b.toString('base64')), before.map(b => b.toString('base64')), samples.map(s => s.at), rms)
  const image = args.before ? 'before-after.jpg' : 'motion-sheet.jpg'
  await writeFile(path.join(dir, image), Buffer.from(sheet, 'base64'))
  return { video: 'preview.mp4', previewMs, source: args.input ? path.relative(root, local(args.input)) : 'worktree',
    baseline: args.before ? path.relative(root, local(args.before)) : undefined, image,
    samples, rmsPer100ms: pcm ? rms : null, note: '时间为采样区间起点，差异为缩略图 RGB 平均绝对差；音频不可读时为 null。' }
}

async function main() {
  if (process.argv.includes('--help')) return console.log(`--from 秒 --to 秒 [--input 项目内视频] [--before 旧视频]
--text 文案 [--fonts 字体名,字体名] [--font 项目内字体文件] [--size 48] [--weight 500] [--spacing 0]
--fork 名称  创建独立可编辑副本，进入副本目录后可单独试片。仅手动选取需要的修改。`)
  await mkdir(local('qa/.fm-review'), { recursive: true })
  if (args.fork && !/^[\p{L}\p{N}_-]+$/u.test(args.fork)) throw Error('请使用字母、数字、下划线或短横线命名')
  const dir = await mkdtemp(local('qa/.fm-review/' + (args.fork || 'review') + '-'))
  try {
    if (args.fork) {
      await cpDir(root, dir, ['qa'])
      return console.log(JSON.stringify({ experiment: path.relative(root, dir) }))
    }
    const result = args.text ? await typography(dir) : await motion(dir)
    await writeFile(path.join(dir, args.text ? 'type.json' : 'motion.json'), JSON.stringify(result))
    console.log(JSON.stringify({ dir: path.relative(root, dir), ...result }))
  } catch (error) { await rm(dir, { recursive: true, force: true }); throw error }
}
await main()
