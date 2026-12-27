/** 构建后验证静态依赖、异步代码着色与 AAC 编码。所有请求由内存路由响应。 */
import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const dist = resolve(process.env.UI_DIST || resolve(root, 'dist'))
const origin = 'http://127.0.0.1:18721'
const files = await readdir(resolve(dist, 'assets'))
const scripts = files.filter(name => name.endsWith('.js'))
const sizes = await Promise.all(scripts.map(async file => ({ file, bytes: (await stat(resolve(dist, 'assets', file))).size })))
const largest = sizes.sort((a, b) => b.bytes - a.bytes)[0]
assert.ok(largest.bytes < 500000, largest.file + ' 过大')
const html = await readFile(resolve(dist, 'index.html'), 'utf8')
assert.doesNotMatch(html, /(?:Workbench|RightPanel|PendingList|Workflow|codeHighlighter|mediabunny-|SceneEditor|ProjectsHome)-/)
const entryBytes = (await Promise.all(Array.from(html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.js)"/g), async match => (await stat(resolve(dist, match[1]))).size))).reduce((a,b) => a+b, 0)
assert.ok(entryBytes < 1100000, '入口依赖过大 ' + entryBytes)

// 同一个构建插件打包的媒体库，注册编码器后用真实 PCM 生成 MP4。
const virtual = 'fixture:fm-audio'
const built = await build({ root, logLevel: 'error', plugins: [{
  name: 'audio-browser-regression',
  resolveId: id => id === virtual ? id : undefined,
  load: id => id !== virtual ? undefined : [
    "import { AudioSampleSource, AudioSample, Mp4OutputFormat, Output, BufferTarget } from 'mediabunny'",
    "import { registerAacEncoder } from '@mediabunny/aac-encoder'",
    'registerAacEncoder()',
    'window.encode = async () => {',
    'const target = new BufferTarget()',
    'const output = new Output({format:new Mp4OutputFormat(),target})',
    "const audio = new AudioSampleSource({codec:'aac',bitrate:128000})",
    'output.addAudioTrack(audio)',
    'await output.start()',
    'const data = Float32Array.from({length:12000}, (_,i) => .1 * Math.sin(2*Math.PI*440*i/48000))',
    "const sample = new AudioSample({data, format:'f32', numberOfChannels:1, sampleRate:48000, timestamp:0})",
    'await audio.add(sample)',
    'sample.close()',
    'await output.finalize()',
    'return {size:target.buffer.byteLength, mp4:new TextDecoder().decode(target.buffer).includes("mp4a")}',
    '}',
  ].join('\n'),
}], build: { write: false, rolldownOptions: { input: virtual } } })
const generated = new Map(built.output.map(f => ['/' + f.fileName, f]))
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  const errors = []
  const urls = []
  page.on('pageerror', e => errors.push(e.stack))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== origin || url.pathname.startsWith('/api/')) return route.abort()
    urls.push(url.pathname)
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><div id="root"></div>' })
    const file = generated.get(url.pathname)
    if (file?.type === 'chunk') return route.fulfill({ body: file.code, contentType: 'text/javascript' })
    const path = resolve(dist, '.' + url.pathname)
    if (!path.startsWith(dist + sep)) return route.abort()
    return route.fulfill({ path })
  })
  await page.goto(origin)
  const highlighter = scripts.find(f => f.startsWith('codeHighlighter-'))
  assert.ok(highlighter)
  const langs = ['bash','sh','shell','json','typescript','ts','tsx','javascript','js','jsx','python','py','yaml','yml','markdown','md','diff','sql','text','txt','unlisted','constructor']
  const results = await page.evaluate(async ({ file, langs }) => {
    const mod = await import('/assets/' + file)
    const make = mod.createChatHighlighter ?? Object.values(mod).find(fn => typeof fn === 'function' && fn.constructor.name === 'AsyncFunction')
    const highlight = await make()
    const inputs = [...langs, 'json', 'json']
    return Promise.all(inputs.map(async lang => {
      const h = await highlight('const a = 42;\n// 你好', lang)
      return h.children[0].tagName === 'pre' && JSON.stringify(h).includes('你好')
    }))
  }, { file: highlighter, langs })
  assert.ok(results.every(Boolean))
  assert.ok(!urls.some(u => /(?:cpp|emacs-lisp)-/.test(u)))
  await page.evaluate(() => {
    const WorkerClass = window.Worker
    window.workerCount = 0
    window.Worker = class extends WorkerClass {
      constructor(...args) { super(...args); window.workerCount++ }
    }
  })
  const audio = await page.evaluate(async file => {
    await import(file)
    return { ...await window.encode(), workers: window.workerCount }
  }, '/' + built.output.find(f => f.isEntry).fileName)
  assert.ok(audio.workers > 0 && audio.mp4 && audio.size > 2000, JSON.stringify(audio))
  assert.deepEqual(errors, [])
  console.log('通过 · 首屏 JS 字节', entryBytes, '最大分块', largest.bytes, '语言与回退', results.length, '合成 AAC', audio)
} finally { await browser.close() }
