import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn, execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { readFile, mkdtemp, mkdir, writeFile, rm, cp, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import {
  DEFAULT_KIT_VERSION, KIT_IMPORT, KIT_VERSIONS, LATEST_KIT_VERSION,
  kitEntry, kitHash, kitProvenance, normalizeKitVersion, projectKitVersion,
} from '../../remotion/kit/resolve.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const remotion = path.resolve(here, '../../remotion')
const demo = path.join(here, 'kit-demo')
const previewServer = path.resolve(here, '../../../frontend/live-preview/server.mjs')
const nodeModules = process.env.FENGMOTION_NODE_MODULES || path.resolve(here, '../../../frontend/node_modules')
const run = promisify(execFile)

/** 跑 render-project.mjs，返回 stdout 最后一行的结果 JSON。 */
async function renderProject(args) {
  const { stdout } = await run(process.execPath, [path.join(remotion, 'render-project.mjs'), ...args],
    { maxBuffer: 16 * 1024 * 1024, env: { ...process.env, FENGMOTION_NODE_MODULES: nodeModules } }).catch((error) => error)
  return JSON.parse(stdout.trim().split('\n').at(-1))
}

test('kit import name, versions and project lock', async () => {
  assert.equal(KIT_IMPORT, '@fengmotion/kit')
  assert.ok(KIT_VERSIONS.includes('v1'))
  assert.equal(DEFAULT_KIT_VERSION, 'v1', '未声明版本的旧项目必须固定解析到 v1，不跟随最新版')
  assert.ok(KIT_VERSIONS.includes(LATEST_KIT_VERSION))
  assert.equal(normalizeKitVersion(undefined), 'v1')
  assert.throws(() => normalizeKitVersion('v99'), /kit_version_unknown/)
  assert.throws(() => normalizeKitVersion(1), /kit_version_unknown/)
  assert.ok((await stat(kitEntry('v1'))).isFile())
  assert.match(kitProvenance('v1'), /^v1\+[0-9a-f]{8}$/)

  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-kit-lock-'))
  try {
    assert.equal(projectKitVersion(root), 'v1', '没有 film.config.json 时按默认版本')
    await writeFile(path.join(root, 'film.config.json'), JSON.stringify({ entry: 'src/index.tsx', compositionId: 'Main' }))
    assert.equal(projectKitVersion(root), 'v1')
    await writeFile(path.join(root, 'film.config.json'), JSON.stringify({ entry: 'src/index.tsx', compositionId: 'Main', kit: 'v7' }))
    assert.throws(() => projectKitVersion(root), /kit_version_unknown/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('kit demo project renders stills through render-project --stills and records the kit version', { timeout: 240_000 }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'fm-kit-stills-'))
  try {
    const result = await renderProject(['--project', demo, '--stills', '110,236,590,612', '--out-dir', out])
    assert.equal(result.ok, true, result.error)
    assert.equal(result.stills.length, 4)
    const jpeg = createRequire(path.join(nodeModules, 'test.js'))('jpeg-js')
    assert.equal(result.contactSheet, path.join(out, 'contact-sheet.jpg'))
    for (const { file } of [...result.stills, { file: result.contactSheet }]) {
      const data = await readFile(file)
      const image = jpeg.decode(data)
      assert.equal(image.width, 960)
      assert.equal(image.height, 540)
      assert.ok(data.length > 5000 && data.length < 250_000, String(data.length))
    }
    const png = await renderProject(['--project', demo, '--full-res', '--format', 'png', '--stills', '110', '--out-dir', out])
    assert.equal(png.contactSheet, undefined)
    const original = await readFile(png.stills[0].file)
    assert.equal(original.readUInt32BE(16), 1920)
    assert.equal(original.readUInt32BE(20), 1080)
    assert.equal(result.dependencies[KIT_IMPORT], kitProvenance('v1'))
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('staticFile resolves the project public/ even with a misleading package.json near the entry', { timeout: 240_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-kit-public-'))
  const out = path.join(root, 'qa', 'passes', '01')
  try {
    await mkdir(path.join(root, 'src'), { recursive: true })
    await cp(path.join(demo, 'public'), path.join(root, 'public'), { recursive: true })
    /* 不显式传 publicDir 时，Remotion 会把这个 package.json 所在的 src/ 当成根，去找 src/public。 */
    await writeFile(path.join(root, 'src', 'package.json'), '{}')
    await writeFile(path.join(root, 'film.config.json'), JSON.stringify({ entry: 'src/index.tsx', compositionId: 'Logo', width: 640, height: 360, fps: 30, durationInFrames: 30 }))
    /* Img + staticFile 也是轨道采集死循环（React #185）的回归用例。 */
    await writeFile(path.join(root, 'src', 'index.tsx'), `import React from 'react'
import {AbsoluteFill, Composition, Img, registerRoot, staticFile} from 'remotion'
import {LogoReveal} from '@fengmotion/kit'
const Logo = () => <AbsoluteFill style={{background: '#fff', alignItems: 'center', justifyContent: 'center'}}>
  <Img src={staticFile('uploads/logo.svg')} style={{height: 120}} />
  <LogoReveal src="uploads/logo.svg" text="Inkwell" size={80} />
</AbsoluteFill>
registerRoot(() => <Composition id="Logo" component={Logo} durationInFrames={30} fps={30} width={640} height={360} />)
`)
    const result = await renderProject(['--project', root, '--stills', '29', '--out-dir', out])
    assert.equal(result.ok, true, result.error)
    const timeline = await renderProject(['--project', root, '--entry', 'src/index.tsx', '--composition', 'Logo', '--timeline-only', 'true'])
    assert.equal(timeline.ok, true, timeline.error)
    assert.ok(timeline.sequences.tracks.length >= 1)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('live preview bundles @fengmotion/kit from the runtime', { timeout: 120_000 }, async () => {
  const child = spawn(process.execPath, [previewServer, '--project', demo, '--entry', 'src/index.tsx', '--composition', 'KitDemo',
    '--node-modules', nodeModules, '--kit-root', path.join(remotion, 'kit'), '--host', '127.0.0.1', '--port', '0', '--read-only', 'true'],
  { stdio: ['ignore', 'pipe', 'pipe'] })
  try {
    const first = await new Promise((resolve, reject) => {
      let buffer = ''
      child.stdout.on('data', (chunk) => {
        buffer += chunk
        const line = buffer.split('\n')[0]
        if (buffer.includes('\n')) resolve(JSON.parse(line))
      })
      child.on('exit', (code) => reject(new Error(`预览进程提前退出：${code}`)))
    })
    assert.equal(first.event, 'ready', JSON.stringify(first))
    const bundle = await (await fetch(new URL('/bundle.js', first.url))).text()
    assert.match(bundle, /sceneTimeline/, '打包结果应包含 kit 源码')
    assert.match(bundle, /KitDemo/)
    assert.doesNotMatch(bundle, /data-fm-src="[^"]*kit\//, 'kit 源码不在项目目录里，不能被标注为可编辑源码')
  } finally { child.kill() }
})

test('published kit v1 is immutable', () => {
  /* v1 已随项目发布：改组件就新增 v2，不要改 v1（否则旧项目重渲染会悄悄变样）。
     确需修复 v1 缺陷时，同步更新这里并在决策记录里写明原因与影响。 */
  assert.equal(kitHash('v1'), KIT_V1_SHA256)
})

const KIT_V1_SHA256 = '22400d32544d5c0b24cb93e80df44c6d0670d768f088148734ce48a7e7877d62'

test('live preview publishes a relative missing-export diagnostic and clears it after recovery', { timeout: 30_000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fm-diagnostic-'))
  const entry = path.join(root, 'src/index.tsx')
  await mkdir(path.dirname(entry))
  await writeFile(entry, "import { Pause } from './icons'\nconsole.log(Pause)\n")
  await writeFile(path.join(root, 'src/icons.ts'), 'export const Play = 1')
  const child = spawn(process.execPath, [previewServer, '--project', root, '--entry', 'src/index.tsx',
    '--composition', 'Main', '--node-modules', nodeModules, '--port', '0'], { stdio: 'ignore' })
  t.after(async () => { child.kill(); await rm(root, { recursive: true, force: true }) })
  const file = path.join(root, '.fengmotion/live-preview-error.json')
  const read = () => readFile(file, 'utf8').then(JSON.parse).catch(() => null)
  for (let i = 0; i < 100 && !await read(); i++) await new Promise(r => setTimeout(r, 100))
  const error = await read()
  assert.equal(error?.symbol, 'Pause', JSON.stringify(error))
  assert.equal(error.file, 'src/index.tsx')
  assert.equal(error.line, 1)
  assert.ok(!JSON.stringify(error).includes(root))
  await writeFile(path.join(root, 'src/icons.ts'), 'export const Pause = 1')
  for (let i = 0; i < 100 && await read(); i++) await new Promise(r => setTimeout(r, 100))
  assert.equal(await read(), null)
})
