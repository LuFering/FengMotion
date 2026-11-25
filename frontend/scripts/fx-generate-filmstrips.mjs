/**
 * 运镜三帧胶片条：从已登记的 shotcraft 运镜原片截取起 / 中 / 止三帧（10% / 50% / 90%）。
 * 只截原片真实画面，不画示意；输出 public/fx-original-posters/filmstrip/ 与 manifest.json。
 * 用法：node scripts/fx-generate-filmstrips.mjs（FX_POSTER_BROWSER 可指定浏览器）
 */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, mkdir, writeFile, rename, rm } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { bundle } from '@remotion/bundler'
import { openBrowser, renderStill, selectComposition } from '@remotion/renderer'

const frontend = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(frontend, 'src/fx-original/video-shotcraft')
const outputRoot = join(frontend, 'public/fx-original-posters/filmstrip')
const PREFIX = 'references/shots/camera/'
const PARTS = [0.1, 0.5, 0.9]
const hash = (v) => createHash('sha256').update(v).digest('hex')

const map = JSON.parse(await readFile(join(root, 'scene-map.json'), 'utf8'))
const entries = Object.entries(map).filter(([p]) => p.startsWith(PREFIX)).sort(([a], [b]) => a.localeCompare(b))
await mkdir(outputRoot, { recursive: true })
const manifest = {}
const temp = await mkdtemp(join(tmpdir(), 'fx-filmstrip-'))
let browser
let failed = 0
try {
  const entry = join(temp, 'entry.tsx')
  const imports = entries.map(([, info], i) => `import { ${info.export} as S${i}${info.durationExport ? `, ${info.durationExport} as D${i}` : ''} } from ${JSON.stringify(join(root, info.module))};`).join('\n')
  const comps = entries.map(([, info], i) => `<Composition id="S${i}" component={S${i}} width={1920} height={1080} fps={30} durationInFrames={${info.durationExport ? `D${i}` : '90'}} />`).join('\n')
  await writeFile(entry, `import React from 'react'; import {registerRoot, Composition} from 'remotion';\n${imports}\nconst Root=()=> <>${comps}</>; registerRoot(Root);`)
  const serveUrl = await bundle({ entryPoint: entry, webpackOverride: (c) => ({ ...c,
    resolve: { ...c.resolve, alias: { ...c.resolve?.alias,
      react: join(frontend, 'node_modules/react'), 'react-dom': join(frontend, 'node_modules/react-dom'), remotion: join(frontend, 'node_modules/remotion'),
      '@remotion/motion-blur': join(frontend, 'src/remotion/shims/motion-blur-mock.tsx') } },
  }) })
  browser = await openBrowser('chrome', { browserExecutable: process.env.FX_POSTER_BROWSER || undefined, logLevel: 'error' })
  for (let i = 0; i < entries.length; i++) {
    const [path] = entries[i]
    try {
      const composition = await selectComposition({ serveUrl, id: `S${i}`, puppeteerInstance: browser, logLevel: 'error' })
      const d = composition.durationInFrames
      const frames = PARTS.map((p) => Math.floor((d - 1) * p))
      const key = hash(`filmstrip\n${path}`).slice(0, 16)
      const files = []
      for (let k = 0; k < frames.length; k++) {
        const file = `${key}-${k}.jpg`
        const tmp = join(temp, file)
        await renderStill({ composition, serveUrl, output: tmp, frame: frames[k], imageFormat: 'jpeg', jpegQuality: 78, scale: 320 / 1920, puppeteerInstance: browser, logLevel: 'error', timeoutInMilliseconds: 25000 })
        await rename(tmp, join(outputRoot, file)).catch(async () => { await writeFile(join(outputRoot, file), await readFile(tmp)) })
        files.push(file)
      }
      manifest[path] = { files, frames, duration: d }
      console.log(`ok ${path.split('/').pop()} ${frames.join(',')}`)
    } catch (error) {
      failed++
      console.error(`Failed ${path}: ${error.message}`)
    }
  }
  await writeFile(join(outputRoot, 'manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(JSON.stringify({ total: entries.length, ok: Object.keys(manifest).length, failed }))
  if (failed) process.exitCode = 1
} finally {
  if (browser) await browser.close({ silent: true })
  await rm(temp, { recursive: true, force: true })
}
