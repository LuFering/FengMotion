/** Opt-in isolated Chromium and real render-project coverage; no downloads or production services. */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {buildNativePageDocument} from '../../remotion/kit/v2/native-page-bridge.ts'
import {prepareNativeSource} from '../../remotion/kit/v2/native-adapter.mjs'
import {loadFrom, resolveNodeModules, startBundleServer} from '../../remotion/render-shared.mjs'

const enabled = process.env.FENGMOTION_NATIVE_BROWSER_TEST === '1'
const runtime = fileURLToPath(new URL('../../remotion/', import.meta.url))
const driver = {handler: 'movie.drawFrame', timeUnit: 'seconds', readiness: {path: 'movie.boot', type: 'promise'}}
const millisecondsDriver = {handler: 'stage.paint', timeUnit: 'milliseconds', readiness: {path: 'stage.initialize', type: 'function'}}

function command(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {...options, stdio: ['ignore', 'pipe', 'pipe']})
    const out = [], err = []
    child.stdout.on('data', data => out.push(data)); child.stderr.on('data', data => err.push(data))
    child.once('error', reject)
    child.once('close', code => resolve({code, stdout: Buffer.concat(out), stderr: Buffer.concat(err)}))
  })
}

const canvasHtml = (script) => `<!doctype html><html><body style="margin:0"><canvas width="320" height="180"></canvas><script>${script}</script></body></html>`
const secondsScript = `window.movie={booted:false,calls:[],boot:new Promise(resolve=>setTimeout(()=>{movie.booted=true;movie.drawFrame=function(t){return new Promise(resolve=>setTimeout(()=>{if(!this.booted)throw Error('boot was not awaited');this.calls.push(t);const c=document.querySelector('canvas');c.dataset.time=t;const g=c.getContext('2d');g.fillStyle=t<.5?'#ff0000':'#0000ff';g.fillRect(0,0,320,180);resolve()},30))};resolve()},60))};`
const millisecondsScript = `window.stage={booted:false,initializations:0,calls:[],initialize(){this.initializations++;return new Promise(resolve=>setTimeout(()=>{this.booted=true;resolve()},50))},paint(t){if(!this.booted)throw Error('initialize was not awaited');return new Promise(resolve=>setTimeout(()=>{this.calls.push(t);document.querySelector('canvas').dataset.time=t;const g=document.querySelector('canvas').getContext('2d');g.fillStyle=t<500?'#00ff00':'#ffff00';g.fillRect(0,0,320,180);resolve()},30))}};`

test('generic nested drivers await boot/function readiness, preserve this, async seeks, units and all legacy profile contracts', {skip: !enabled, timeout: 60000}, async () => {
  const nodeModules = resolveNodeModules(runtime)
  const playwright = await loadFrom(nodeModules, 'playwright')
  const {chromium} = playwright.chromium ? playwright : playwright.default
  const executablePath = process.env.FENGMOTION_NATIVE_BROWSER_EXECUTABLE || chromium.executablePath()
  assert.ok(existsSync(executablePath), 'existing shared Chromium required')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fm-driver-bridge-'))
  await writeFile(path.join(directory, 'index.html'), '<html><body></body></html>')
  const server = await startBundleServer(directory)
  const browser = await chromium.launch({headless: true, executablePath})
  const results = []
  try {
    const page = await browser.newPage()
    await page.goto(server.serveUrl)
    await page.evaluate(() => {window.messages=[];addEventListener('message', event => {if(event.data?.__fengmotionNativeFilm)window.messages.push(event.data)})})
    let counter = 0
    const load = async (script, options) => {
      const channel = `driver-${counter++}`
      const html = buildNativePageDocument({html: canvasHtml(script), sourceUrl: `${server.serveUrl}/public/native/nebula/index.html`, channel, readyTimeoutMs: 300, ...options})
      await page.evaluate(({html}) => {document.querySelector('iframe')?.remove();const frame=document.createElement('iframe');frame.sandbox='allow-scripts';frame.srcdoc=html;document.body.append(frame)}, {html})
      await page.waitForFunction(channel => window.messages.some(message => message.channel === channel && ['ready','error'].includes(message.type)), channel)
      return channel
    }
    const messages = channel => page.evaluate(channel => window.messages.filter(message => message.channel === channel), channel)
    const seek = async (channel, id, tMs) => {
      await page.evaluate(({channel,id,tMs}) => document.querySelector('iframe').contentWindow.postMessage({__fengmotionNativeFilm:1,channel,type:'seek',requestId:id,tMs}, '*'), {channel,id,tMs})
      await page.waitForFunction(({channel,id}) => window.messages.some(message => message.channel === channel && message.requestId === id && ['seek-complete','error'].includes(message.type)), {channel,id})
    }
    for (const [script, configuration, property, expected] of [[secondsScript, driver, 'movie', .75], [millisecondsScript, millisecondsDriver, 'stage', 750]]) {
      const channel = await load(script, {driver: configuration})
      assert.equal((await messages(channel))[0].type, 'ready')
      await seek(channel, 'frame-a', 0)
      await seek(channel, 'frame-b', 750)
      const frame = page.frames().find(frame => frame.parentFrame())
      const state = await frame.evaluate(property => ({calls: window[property].calls, count: window[property].initializations, value: document.querySelector('canvas').dataset.time}), property)
      assert.deepEqual(state.calls, [0, expected])
      assert.equal(Number(state.value), expected)
      if (property === 'stage') assert.equal(state.count, 1)
      assert.ok(!(await messages(channel)).some(message => message.type === 'error'))
      results.push({configuration, state})
    }
    for (const [profile, handler, readiness] of [['music-mv','renderAt','sceneReady'], ['wallstreet-renderAt','renderAt','ready'], ['wallstreet-seek','seek','ready'], ['guizang','seek','__filmReady']]) {
      const channel = await load(`window.booted=false;window.${readiness}=new Promise(resolve=>setTimeout(()=>{window.booted=true;resolve()},30));window.${handler}=async function(t){if(!window.booted)throw Error('legacy readiness not awaited');document.querySelector('canvas').dataset.time=t}`, {handler, timeUnit: 'seconds'})
      assert.equal((await messages(channel))[0].type, 'ready')
      await seek(channel, 'legacy', 750)
      const frame = page.frames().find(frame => frame.parentFrame())
      assert.equal(await frame.evaluate(() => document.querySelector('canvas').dataset.time), '0.75', profile)
    }
    for (const [label, script, configuration, reason] of [
      ['missing-handler', 'window.movie={boot:Promise.resolve()}', driver, /movie.drawFrame.*超时/],
      ['missing-ready', 'window.movie={drawFrame(){}}', driver, /movie.boot.*超时/],
      ['wrong-handler', 'window.movie={drawFrame:3,boot:Promise.resolve()}', driver, /handler 路径不是函数/],
      ['wrong-ready', 'window.movie={drawFrame(){},boot:true}', driver, /不是 Promise/],
      ['ready-reject', 'window.movie={drawFrame(){},boot:Promise.reject(Error("boot denied"))}', driver, /boot denied/],
      ['ready-timeout', 'window.movie={drawFrame(){},boot:new Promise(()=>{})}', driver, /readiness movie.boot 超时/],
      ['function-reject', 'window.stage={paint(){},initialize(){return Promise.reject(Error("initialize denied"))}}', millisecondsDriver, /initialize denied/],
      ['wrong-function', 'window.stage={paint(){},initialize:3}', millisecondsDriver, /不是函数/],
      ['getter', 'window.movie={boot:Promise.resolve(),get drawFrame(){throw Error("getter invoked")}}', driver, /不允许 getter/],
      ['inherited', 'window.movie=Object.create({drawFrame(){}});movie.boot=Promise.resolve()', driver, /movie.drawFrame.*超时/],
    ]) {
      const channel = await load(script, {driver: configuration})
      const errors = (await messages(channel)).filter(message => message.type === 'error')
      assert.ok(errors.some(message => reason.test(message.message)), `${label}: ${JSON.stringify(errors)}`)
      assert.ok(!(await messages(channel)).some(message => message.type === 'ready'), label)
    }
    const channel = await load('window.movie={boot:Promise.resolve(),drawFrame(){return new Promise((_,reject)=>setTimeout(()=>reject(Error("async paint denied")),20))}}', {driver})
    await seek(channel, 'rejected-seek', 100)
    assert.match((await messages(channel)).find(message => message.requestId === 'rejected-seek').message, /async paint denied/)
    console.log(`native generic bridge: ${JSON.stringify(results)}`)
  } finally {await browser.close(); await server.close()}
})

test('standalone driver file and NativeFilm driver props survive real short production renders and error paths', {skip: !enabled, timeout: 180000}, async () => {
  const evidence = process.env.FENGMOTION_NATIVE_DRIVER_EVIDENCE_DIR
    ? path.resolve(process.env.FENGMOTION_NATIVE_DRIVER_EVIDENCE_DIR)
    : await mkdtemp(path.join(os.tmpdir(), 'fm-native-driver-evidence-'))
  const project = path.join(evidence, 'project'), source = path.join(evidence, 'nebula-source')
  const nodeModules = resolveNodeModules(runtime)
  const playwright = await loadFrom(nodeModules, 'playwright')
  const {chromium} = playwright.chromium ? playwright : playwright.default
  const executablePath = process.env.FENGMOTION_NATIVE_BROWSER_EXECUTABLE || chromium.executablePath()
  assert.ok(existsSync(executablePath), 'existing shared Chromium required')
  await mkdir(source, {recursive: true})
  await writeFile(path.join(source, 'index.html'), canvasHtml(secondsScript))
  const driverFile = path.join(evidence, 'nebula-driver.json')
  await writeFile(driverFile, JSON.stringify(driver, null, 2))
  const manifest = await prepareNativeSource({projectDir: project, sourceDir: source, name: 'nebula', driverFile})
  await writeFile(path.join(project, 'public/native/milliseconds.html'), canvasHtml(millisecondsScript))
  for (const [name, script] of [
    ['missing', 'window.movie={boot:Promise.resolve()}'],
    ['ready-reject', 'window.movie={boot:Promise.reject(Error("formal boot denied")),drawFrame(){}}'],
    ['seek-reject', 'window.movie={boot:Promise.resolve(),drawFrame(){return Promise.reject(Error("formal paint denied"))}}'],
    ['seek-timeout', 'window.movie={boot:Promise.resolve(),drawFrame(){return new Promise(()=>{})}}'],
  ]) await writeFile(path.join(project, `public/native/${name}.html`), canvasHtml(script))
  await writeFile(path.join(project, 'src/index.tsx'), `import React from 'react';import{Composition,registerRoot}from'remotion';import{NativeFilm}from'@fengmotion/kit';import{NativeScene}from'./native/nebula/NativeScene';
const Milliseconds=()=> <NativeFilm src="native/milliseconds.html" driver={${JSON.stringify(millisecondsDriver)}}/>;
const Failure=({page})=><NativeFilm src={'native/'+page+'.html'} driver={${JSON.stringify(driver)}} readyTimeoutMs={500} seekTimeoutMs={500}/>;
const Invalid=()=> <NativeFilm src="native/milliseconds.html" driver={{handler:'movie.drawFrame()',timeUnit:'seconds'}}/>;
registerRoot(()=><><Composition id="Nebula" component={NativeScene} width={320} height={180} fps={4} durationInFrames={4}/><Composition id="Milliseconds" component={Milliseconds} width={320} height={180} fps={4} durationInFrames={4}/><Composition id="Invalid" component={Invalid} width={320} height={180} fps={4} durationInFrames={4}/>{['missing','ready-reject','seek-reject','seek-timeout'].map(page=><Composition key={page} id={page} component={Failure} defaultProps={{page}} width={320} height={180} fps={4} durationInFrames={4}/>)}</>);`)
  await writeFile(path.join(project, 'film.config.json'), JSON.stringify({entry: 'src/index.tsx', compositionId: 'Nebula', width: 320, height: 180, fps: 4, durationInFrames: 4, kit: 'v2'}))
  const render = async (label, composition, args, expectedCode = 0) => {
    const result = await command(process.execPath, [path.join(runtime, 'render-project.mjs'), '--project', project, '--entry', 'src/index.tsx', '--composition', composition, '--browser', executablePath, ...args],
      {env: {...process.env, FENGMOTION_NODE_MODULES: nodeModules, FENGMOTION_RENDER_CONCURRENCY: '1', FENGMOTION_BUNDLE_CACHE: path.join(evidence, 'bundle-cache')}})
    await writeFile(path.join(evidence, `${label}.stdout.json`), result.stdout)
    await writeFile(path.join(evidence, `${label}.stderr.log`), result.stderr)
    assert.equal(result.code, expectedCode, `${label}: ${result.stdout} ${result.stderr.toString().slice(-2000)}`)
    return JSON.parse(result.stdout.toString().trim())
  }
  for (const [composition, expected] of [['Nebula', [[255,0,0],[0,0,255]]], ['Milliseconds', [[0,255,0],[255,255,0]]]]) {
    const stillDirectory = path.join(evidence, `${composition}-stills`)
    assert.equal((await render(`${composition}-stills`, composition, ['--stills', '0,3', '--stills-format', 'png', '--out-dir', stillDirectory])).ok, true)
    for (const [index, frame] of [0,3].entries()) {
      const decoded = await command('ffmpeg', ['-v','error','-i',path.join(stillDirectory, `frame-${String(frame).padStart(5,'0')}.png`),'-f','rawvideo','-pix_fmt','rgb24','-'])
      assert.equal(decoded.code, 0)
      assert.deepEqual([...decoded.stdout.subarray(0,3)], expected[index])
    }
    const media = path.join(evidence, `${composition}.mp4`)
    assert.equal((await render(`${composition}-media`, composition, ['--out', media])).ok, true)
    const probe = await command('ffprobe', ['-v','error','-count_frames','-show_streams','-of','json',media])
    assert.equal(probe.code, 0)
    const video = JSON.parse(probe.stdout.toString()).streams.find(stream => stream.codec_type === 'video')
    assert.equal(video.nb_read_frames, '4')
    assert.equal(Number(video.duration), 1)
    await writeFile(path.join(evidence, `${composition}-ffprobe.json`), probe.stdout)
  }
  const failures = {}
  for (const [composition, reason] of [['missing', /movie.drawFrame|未完成 bridge/], ['ready-reject', /formal boot denied/], ['seek-reject', /formal paint denied/], ['seek-timeout', /seek 超时/], ['Invalid', /安全的全局属性路径/]]) {
    const result = await render(`failure-${composition}`, composition, ['--frame','0','--out',path.join(evidence, `failure-${composition}.png`)], 1)
    assert.equal(result.ok, false)
    assert.match(result.error, reason)
    failures[composition] = result.error
  }
  assert.equal(await readFile(path.join(project, manifest.page), 'utf8'), canvasHtml(secondsScript))
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({ok:true, manifest, millisecondsDriver, failures, frames:[0,3], fps:4, durationInFrames:4, size:[320,180]}, null, 2))
  console.log(`native generic render evidence: ${evidence}`)
})
