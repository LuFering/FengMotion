/** 真实 Remotion iframe。覆盖穿透命中、框选坐标、跨域按键、后台采样和精确截帧请求。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = path.resolve(import.meta.dirname, '..')

const source = `
import { AbsoluteFill, Audio, Composition, registerRoot, Sequence, staticFile } from 'remotion'
const palette = {title: '#123345'} as const
const styles = {title: {position: 'absolute', left: 30, top: 25, width: 150, height: 40, fontSize: 26, color: palette.title}}
const Main = () => <AbsoluteFill>
  <Sequence name="标题"><div id="title" style={styles.title}>Title</div></Sequence>
  <Sequence name="卡片"><div id="card" style={{position: 'absolute', left: 120, top: 100, width: 100, height: 45, background: 'orange'}}/></Sequence>
  <Sequence name="遮罩"><AbsoluteFill><div style={{opacity: 0.01}}><div style={{height:80, background: 'red'}}/></div></AbsoluteFill></Sequence>
  <Sequence name="未来" from={300} durationInFrames={120} layout="none"><canvas width={320} height={180}/></Sequence>
  <Sequence name="音乐"><Audio src={staticFile('tone.wav')}/></Sequence>
</AbsoluteFill>
registerRoot(() => <Composition id="Main" component={Main} durationInFrames={600} width={320} height={180} fps={60}/>)
`

function tone() {
  const size = 16000
  const buf = Buffer.alloc(44 + size)
  buf.write('RIFF')
  buf.writeUInt32LE(size + 36, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(8000, 24)
  buf.writeUInt32LE(16000, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(size, 40)
  for (let i = 0; i < size / 2; i++) buf.writeInt16LE(Math.round(1500 * Math.sin(i / 3)), 44 + i * 2)
  return buf
}

test('同级音频、透明全屏 Sequence 下点选和拖选一致，播放优先且首轮渐进采样', { timeout: 60000 }, async t => {
  const project = await mkdtemp(path.join(tmpdir(), 'fm-probe-'))
  await mkdir(path.join(project, 'public'))
  await writeFile(path.join(project, 'public', 'tone.wav'), tone())
  await writeFile(path.join(project, 'index.tsx'), source)
  const preview = spawn(process.execPath, ['live-preview/server.mjs', '--project', project,
    '--entry', 'index.tsx', '--composition', 'Main', '--read-only', 'true'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] })
  let browser
  t.after(async () => {
    await browser?.close()
    if (preview.exitCode === null && preview.signalCode === null) {
      const closed = once(preview, 'close')
      preview.kill()
      await closed
    }
    await rm(project, { recursive: true, force: true })
  })
  const [line] = await once(createInterface({ input: preview.stdout }), 'line', { signal: AbortSignal.timeout(20000) })
  const { event, url } = JSON.parse(line)
  assert.equal(event, 'ready')
  browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } })
  page.setDefaultTimeout(20000)
  await page.route('**/bundle.js*', async route => {
    const response = await route.fetch()
    const body = (await response.text()).replace('function sequenceNamesFromTree() {',
      'function sequenceNamesFromTree() { window.treeScans = (window.treeScans || 0) + 1;')
    assert.ok(body.includes('window.treeScans'))
    await route.fulfill({ response, body })
  })
  await page.setContent('<style>body,iframe {margin:0;border:0}</style><iframe width="640" height="480"></iframe>')
  await page.evaluate(url => {
    window.events = []
    window.addEventListener('message', ({ data }) => {
      if (data?.fm === 'live') window.events.push(data)
    })
    document.querySelector('iframe').src = url
  }, url)
  const wait = type => page.waitForFunction(type => window.events.some(e => e.type === type), type)
  const latest = type => page.evaluate(type => window.events.findLast(e => e.type === type), type)
  const send = (type, extra = {}) => page.evaluate(cmd => document.querySelector('iframe').contentWindow.postMessage(cmd, '*'),
    { fm: 'live', type, ...extra })
  await wait('tracks')
  const previewFrame = page.frames().find(f => f.url() === url)
  const seq = (await latest('tracks')).sequences
  const title = seq.find(s => s.name === '标题')
  const future = seq.find(s => s.name === '未来')
  assert.match(title.src, /^index\.tsx:\d+:\d+$/)
  assert.match(future.src, /^index\.tsx:\d+:\d+$/)
  assert.notEqual(future.src, title.src)
  assert.equal(seq.find(s => s.type === 'audio')?.src, undefined)

  await wait('layers')
  assert.equal((await latest('layers')).partial, true)
  await send('play')
  await page.waitForFunction(() => window.events.some(e => e.type === 'playing' && e.playing))
  await previewFrame.waitForFunction(() => !document.querySelector('[data-fm-sample]'))
  const before = await page.evaluate(() => window.events.filter(e => ['tracks', 'track-samples', 'layers'].includes(e.type)).length)
  await page.waitForTimeout(10000)
  await page.waitForFunction(() => window.events.filter(e => e.type === 'frame').length >= 12)
  assert.equal(await previewFrame.evaluate(() => window.treeScans ?? 0), 0)
  assert.equal(await previewFrame.locator('[data-fm-sample]').count(), 0)
  assert.equal(await page.evaluate(() => window.events.filter(e => ['tracks', 'track-samples', 'layers'].includes(e.type)).length), before)
  await send('pause')
  await page.waitForFunction(() => window.events.some(e => e.type === 'playing' && !e.playing))
  await send('seek', { frame: 0 })
  await page.mouse.move(90, 135)
  await previewFrame.locator('.fmp-hover').waitFor({ state: 'visible' })
  const hoverBox = await previewFrame.locator('.fmp-hover').boundingBox()
  assert.deepEqual(hoverBox, await previewFrame.locator('[data-fm-canvas] #title').boundingBox())
  await page.mouse.click(90, 135)
  await wait('select')
  const selected = (await latest('select')).element
  assert.equal(selected.text, 'Title')
  assert.equal(selected.chain[0].source.attrs.style.props.color.value, '#123345')
  assert.deepEqual(await previewFrame.locator('.fmp-sel').boundingBox(), hoverBox)
  if (process.env.FM_PROBE_SHOT) await page.screenshot({ path: process.env.FM_PROBE_SHOT })
  await previewFrame.evaluate(() => {
    window.boxReads = 0
    const node = document.querySelector('[data-fm-canvas] #title')
    const original = node.getBoundingClientRect.bind(node)
    node.getBoundingClientRect = () => { window.boxReads++; return original() }
  })
  await page.waitForTimeout(160)
  assert.ok(await previewFrame.evaluate(() => window.boxReads < 3))
  await page.mouse.click(310, 290)
  await page.waitForFunction(() => window.events.filter(e => e.type === 'select').length === 2)
  assert.equal((await latest('select')).element.chain[0].props.id, 'card')
  await page.mouse.click(540, 385)
  await wait('deselect')
  assert.equal(await latest('region'), undefined)
  await page.mouse.move(420, 300)
  await page.mouse.down()
  await page.mouse.move(260, 210)
  await page.mouse.up()
  await wait('region')
  const { x, y, w, h } = (await latest('region')).box
  assert.deepEqual([x, y, w, h].map(Math.round), [260, 210, 160, 90])
  await page.keyboard.press('i')
  await wait('shortcut')
  assert.equal((await latest('shortcut')).key, 'i')
  assert.ok(await page.evaluate(() => document.activeElement?.tagName === 'IFRAME'))
  for (const key of ['o', 'ArrowLeft', 'ArrowRight', '[', ']', '+', '-', '0', 'Space', 'Escape', 'Control+z']) {
    await page.keyboard.press(key)
  }
  await page.waitForFunction(() => window.events.some(e => e.type === 'shortcut' && e.key === 'z' && e.ctrlKey))
  assert.deepEqual(await page.evaluate(() => window.events.filter(e => e.type === 'shortcut').map(e => e.key)),
    ['i', 'o', 'ArrowLeft', 'ArrowRight', '[', ']', '+', '-', '0', ' ', 'Escape', 'z'])
  await previewFrame.evaluate(() => document.body.appendChild(document.createElement('input')).focus())
  await page.keyboard.press('o')
  assert.equal((await latest('shortcut')).key, 'z')

  await send('select-src', { src: future.src, frame: 315 })
  await page.waitForFunction(() => window.events.some(e => e.type === 'select' && e.fromTimeline))
  assert.equal((await latest('select')).element.src, future.src)
  await send('capture', { requestId: 'canvas', frame: 315 })
  await wait('capture-result')
  const shot = await latest('capture-result')
  assert.equal(shot.requiresSourceFrame, true)
  assert.equal(shot.frame, 315)
  await send('capture', { requestId: 'simple', frame: 0 })
  await page.waitForFunction(() => window.events.some(e => e.requestId === 'simple'))
  assert.match((await latest('capture-result')).image, /^data:image\/jpeg;base64,/)
  await previewFrame.evaluate(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      if (this.src.startsWith('data:image/svg+xml')) return Promise.reject(new Error('decode failed'))
      return decode.call(this)
    }
  })
  await send('capture', { requestId: 'svg', frame: 0 })
  await page.waitForFunction(() => window.events.some(e => e.requestId === 'svg'))
  assert.equal((await latest('capture-result')).requiresSourceFrame, true)
  await wait('track-samples')
  const layers = await latest('layers')
  assert.equal(layers.partial, false)
  assert.ok(layers.items.some(item => item.kind === 'image' && item.name === '画布' && item.ranges.some(([from]) => from === 300)))
  assert.ok(await previewFrame.evaluate(() => !!sessionStorage.getItem('fm-peaks-v1:/public/tone.wav')))
  // 刷新后必须校验同名音频，未变化时只读 HEAD 并复用峰值。
  const fetches = []
  page.on('request', request => {
    if (request.resourceType() === 'fetch' && request.url().endsWith('/public/tone.wav')) fetches.push(request.method())
  })
  await page.evaluate(() => { window.events = [] })
  await previewFrame.evaluate(() => window.location.reload())
  await wait('track-samples')
  assert.deepEqual(fetches, ['HEAD'])
  assert.ok(Object.values((await latest('track-samples')).samples).some(sample => sample.audio?.status === 'ready'))
  assert.equal(await latest('runtime-error'), undefined)
})
