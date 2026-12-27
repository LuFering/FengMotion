/**
 * Opt-in, real Chromium + production render-project regression. Sequential 640px fixtures only.
 * FENGMOTION_NATIVE_BROWSER_TEST=1 FENGMOTION_NODE_MODULES=... FENGMOTION_NATIVE_SOURCE_DIR=... node --test ...
 */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {cp, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
import {prepareNativeSource} from '../../remotion/kit/v2/native-adapter.mjs'
import {loadFrom, resolveNodeModules, startBundleServer} from '../../remotion/render-shared.mjs'
import {kitEntry} from '../../remotion/kit/resolve.mjs'

const enabled = process.env.FENGMOTION_NATIVE_BROWSER_TEST === '1'
const runtime = fileURLToPath(new URL('../../remotion/', import.meta.url))
const root = fileURLToPath(new URL('../../../', import.meta.url))

function command(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {...options, stdio: ['ignore', 'pipe', 'pipe']})
    const out = []; const err = []
    child.stdout.on('data', (data) => out.push(data))
    child.stderr.on('data', (data) => err.push(data))
    child.once('error', reject)
    child.once('close', (code) => resolve({code, stdout: Buffer.concat(out), stderr: Buffer.concat(err)}))
  })
}

function wav(frequency = 440, seconds = 2) {
  const rate = 48000; const samples = seconds * rate
  const buffer = Buffer.alloc(44 + samples * 2)
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36); buffer.writeUInt32LE(samples * 2, 40)
  for (let index = 0; index < samples; index++) buffer.writeInt16LE(Math.round(Math.sin(index / rate * Math.PI * 2 * frequency) * 6000), 44 + index * 2)
  return buffer
}

test('NativeFilm waits for original async frames, isolates APIs/storage, coalesces preview seeks, renders real native source and explicit audio', {skip: !enabled, timeout: 300000}, async () => {
  const evidence = process.env.FENGMOTION_NATIVE_EVIDENCE_DIR
    ? path.resolve(process.env.FENGMOTION_NATIVE_EVIDENCE_DIR)
    : await mkdtemp(path.join(os.tmpdir(), 'fm-native-evidence-'))
  const project = path.join(evidence, 'project')
  const original = path.join(evidence, 'original')
  const nodeModules = resolveNodeModules(runtime)
  const playwright = await loadFrom(nodeModules, 'playwright')
  const {chromium} = playwright.chromium ? playwright : playwright.default
  const browserExecutable = process.env.FENGMOTION_NATIVE_BROWSER_EXECUTABLE || chromium.executablePath()
  assert.ok(existsSync(browserExecutable), 'shared Chromium is required; this test does not download browsers')
  await mkdir(path.join(project, 'public/uploads'), {recursive: true})
  await mkdir(original, {recursive: true})
  await writeFile(path.join(project, 'public/uploads/master.wav'), wav(440))
  await writeFile(path.join(project, 'public/uploads/trim.wav'), wav(330))
  await writeFile(path.join(project, 'public/uploads/conditional.wav'), wav(220))
  await writeFile(path.join(original, 'html-only.wav'), wav(880))
  await cp(path.join(runtime, 'kit/v2/fonts/NotoSansSC-Regular.subset.woff2'), path.join(original, 'fixture.woff2'))
  await writeFile(path.join(original, 'index.html'), `<!doctype html><html><head><style>
@font-face{font-family:NativeFixture;src:url(fixture.woff2)}html,body{margin:0;overflow:hidden}canvas{display:block}#label{position:absolute;left:30px;top:30px;color:#fff;font:32px NativeFixture}
</style></head><body><canvas width="640" height="360"></canvas><div id="label">waiting</div><audio id="inner-audio" src="html-only.wav" autoplay loop></audio><script type="module" src="scene.mjs"></script></body></html>`)
  await writeFile(path.join(original, 'timeline.json'), '{"duration":2,"title":"Native fixture"}')
  await writeFile(path.join(original, 'scene.mjs'), `
window.calls=[];window.parentStorageBlocked=false;window.realApiBlocked=false;window.staticLoaded=false;
window.fengmotionTimeline={schemaVersion:1,timeUnit:'seconds',durationSeconds:2,tracks:[{id:'shots',name:'原生场景',clips:[{id:'red',name:'红色',kind:'shape',start:0,duration:.5},{id:'green',name:'绿色',kind:'shape',start:.5,duration:1},{id:'blue',name:'蓝色',kind:'shape',start:1.5,duration:.5}]}]};
localStorage.clear();localStorage.setItem('fixture','isolated');
try{parent.localStorage.clear()}catch{window.parentStorageBlocked=true}
window.ready=(async()=>{window.timeline=await (await fetch('timeline.json')).json();await new Promise(r=>setTimeout(r,90));window.staticLoaded=true;try{await fetch('/api/never-call')}catch{window.realApiBlocked=true}})();
window.renderAt=async(seconds)=>{await window.ready;await new Promise(r=>setTimeout(r,60));const g=document.querySelector('canvas').getContext('2d');g.fillStyle=seconds<.5?'#ff0000':seconds<1.5?'#00ff00':'#0000ff';g.fillRect(0,0,640,360);document.getElementById('label').textContent=window.timeline.title+' '+seconds.toFixed(3);window.calls.push(seconds);console.log('native-painted',seconds.toFixed(3));};
`)
  const manifest = await prepareNativeSource({projectDir: project, sourceDir: original, name: 'fixture', profile: 'custom', handler: 'renderAt', timeUnit: 'seconds', audio: 'uploads/master.wav'})
  const nativeDir = path.join(project, 'public/native')
  await writeFile(path.join(nativeDir, 'missing.html'), '<html><body>no handler</body></html>')
  await writeFile(path.join(nativeDir, 'reject.html'), '<html><script>window.renderAt=async()=>{await new Promise(r=>setTimeout(r,20));throw Error("intentional seek rejection")}</script></html>')
  await writeFile(path.join(nativeDir, 'timeout.html'), '<html><script>window.renderAt=async()=>new Promise(()=>{})</script></html>')
  await writeFile(path.join(nativeDir, 'ready-reject.html'), '<html><script>window.ready=Promise.reject(Error("intentional readiness rejection"));window.renderAt=async()=>{}</script></html>')
  const upstream = process.env.FENGMOTION_NATIVE_SOURCE_DIR
  assert.ok(upstream && existsSync(path.join(upstream, 'index.html')), 'provide actual upstream music-mv templates/mv with FENGMOTION_NATIVE_SOURCE_DIR')
  const upstreamCopy = path.join(evidence, 'upstream-source')
  await cp(upstream, upstreamCopy, {recursive: true})
  await writeFile(path.join(upstreamCopy, 'song.js'), '// Optional analysis absent in template validation; original tempo fallback remains in use.\n')
  await writeFile(path.join(upstreamCopy, 'lyrics.js'), '// No user lyrics in this technical template validation.\n')
  const upstreamManifest = await prepareNativeSource({projectDir: project, sourceDir: upstreamCopy, name: 'music-mv', profile: 'music-mv'})
  await writeFile(path.join(project, 'src/index.tsx'), `import React from 'react';import {Composition,registerRoot,Audio,Sequence,useCurrentFrame,staticFile} from 'remotion';import {NativeFilm} from '@fengmotion/kit';import {NativeScene} from './native/fixture/NativeScene';import {NativeScene as UpstreamScene} from './native/music-mv/NativeScene';
const AudioScope=()=>{const f=useCurrentFrame();return <><Audio src={staticFile('uploads/master.wav')}/><Sequence from={6} durationInFrames={12}><Audio src={staticFile('uploads/trim.wav')} trimBefore={3}/></Sequence>{f>=12&&f<18?<Audio src={staticFile('uploads/conditional.wav')}/>:null}</>};
const Failure=({page})=><NativeFilm src={'native/'+page+'.html'} readyTimeoutMs={1000} seekTimeoutMs={500}/>;
registerRoot(()=><><Composition id="AudioScope" component={AudioScope} width={640} height={360} fps={12} durationInFrames={24}/><Composition id="Fixture" component={NativeScene} width={640} height={360} fps={12} durationInFrames={24}/><Composition id="Upstream" component={UpstreamScene} width={640} height={360} fps={12} durationInFrames={144}/>{['missing','reject','timeout','ready-reject'].map(page=><Composition key={page} id={page} component={Failure} defaultProps={{page}} width={640} height={360} fps={12} durationInFrames={24}/>)}</>);
`)
  await writeFile(path.join(project, 'film.config.json'), JSON.stringify({entry: 'src/index.tsx', compositionId: 'Fixture', width: 640, height: 360, fps: 12, durationInFrames: 24, kit: 'v2'}))
  const render = async (name, args, expected = 0) => {
    const result = await command(process.execPath, [path.join(runtime, 'render-project.mjs'), '--project', project, '--entry', 'src/index.tsx', '--browser', browserExecutable, ...args],
      {cwd: root, env: {...process.env, FENGMOTION_NODE_MODULES: nodeModules, FENGMOTION_RENDER_CONCURRENCY: '1', FENGMOTION_BUNDLE_CACHE: path.join(evidence, 'bundle-cache')}})
    await writeFile(path.join(evidence, `${name}.stdout.json`), result.stdout)
    await writeFile(path.join(evidence, `${name}.stderr.log`), result.stderr)
    assert.equal(result.code, expected, `${name}: ${result.stderr.toString().slice(-3000)} ${result.stdout}`)
    return JSON.parse(result.stdout.toString().trim())
  }
  const stills = await render('fixture-stills', ['--composition', 'Fixture', '--stills', '0,12,23', '--stills-format', 'png', '--out-dir', path.join(evidence, 'fixture-stills')])
  assert.equal(stills.ok, true)
  for (const [frame, color] of [[0, [255, 0, 0]], [12, [0, 255, 0]], [23, [0, 0, 255]]]) {
    const image = path.join(evidence, 'fixture-stills', `frame-${String(frame).padStart(5, '0')}.png`)
    const decoded = await command('ffmpeg', ['-v', 'error', '-i', image, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])
    assert.equal(decoded.code, 0)
    assert.deepEqual([...decoded.stdout.subarray((300 * 640 + 10) * 3, (300 * 640 + 10) * 3 + 3)], color)
  }
  const failures = {}
  for (const [page, reason] of [['missing', /没有 window|未完成 bridge/], ['reject', /intentional seek rejection/], ['timeout', /seek 超时/], ['ready-reject', /intentional readiness rejection/]]) {
    const result = await render(`failure-${page}`, ['--composition', page, '--frame', '0', '--out', path.join(evidence, `failure-${page}.png`)], 1)
    assert.equal(result.ok, false)
    assert.match(result.error, reason)
    failures[page] = result.error
  }
  const media = await render('fixture-mp4', ['--composition', 'Fixture', '--out', path.join(evidence, 'fixture.mp4')])
  assert.equal(media.ok, true)
  const collected = media.sequences.tracks.flatMap(track => track.clips)
  assert.deepEqual(collected.filter(clip => ['红色','绿色','蓝色'].includes(clip.name)).map(clip => [clip.name,clip.start,clip.duration]),
    [['红色',0,.5],['绿色',.5,1],['蓝色',1.5,.5]])
  assert.ok(collected.some(clip => clip.kind === 'audio' && clip.name === 'master.wav' && clip.start === 0 && clip.duration === 2))
  const scoped = await render('audio-scope', ['--composition','AudioScope','--out',path.join(evidence,'audio-scope.mp4')])
  const audioClips = scoped.sequences.tracks.flatMap(t => t.clips).filter(c => c.kind === 'audio')
  assert.deepEqual(audioClips.map(c => [c.name,c.start,c.duration]).sort(), [['conditional.wav',1,.5],['master.wav',0,2],['trim.wav',.5,1]])
  const probe = await command('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path.join(evidence, 'fixture.mp4')])
  assert.equal(probe.code, 0)
  const streams = JSON.parse(probe.stdout.toString())
  assert.equal(streams.streams.filter(s => s.codec_type === 'audio').length, 1)
  const pcm = await command('ffmpeg', ['-v', 'error', '-i', path.join(evidence, 'fixture.mp4'), '-vn', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-'])
  assert.equal(pcm.code, 0)
  const data = new Float32Array(pcm.stdout.buffer, pcm.stdout.byteOffset, pcm.stdout.byteLength / 4)
  let crossings = 0; for (let i = 4801; i < 48000; i++) if (data[i - 1] <= 0 && data[i] > 0) crossings++
  const measuredHz = crossings / .9
  assert.ok(Math.abs(measuredHz - 440) < 5, `explicit root Audio 440Hz must dominate, got ${measuredHz}Hz`)
  await writeFile(path.join(evidence, 'ffprobe.json'), probe.stdout)
  const sourceStills = await render('upstream-music-stills', ['--composition', 'Upstream', '--stills', '0,72,143', '--out-dir', path.join(evidence, 'upstream-stills')])
  assert.equal(sourceStills.ok, true)
  // A real Player provides live frame updates; this avoids testing just a stand-alone bridge string.
  const nativeKitEntry = path.join(evidence, 'native-kit-entry.ts')
  await writeFile(nativeKitEntry, `export {NativeFilm} from ${JSON.stringify(path.join(runtime, 'kit/v2/NativeFilm.tsx'))}`)
  const playerEntry = path.join(project, 'src/player.tsx')
  await writeFile(playerEntry, `import React from 'react';import{createRoot}from'react-dom/client';import{Player}from'@remotion/player';import{NativeScene}from'./native/fixture/NativeScene';const ref=React.createRef();window.player=ref;createRoot(document.getElementById('root')).render(<Player ref={ref} component={NativeScene} compositionWidth={640} compositionHeight={360} fps={30} durationInFrames={120} style={{width:640,height:360}}/>);`)
  const {build} = await loadFrom(nodeModules, 'esbuild')
  const playerBundle = path.join(evidence, 'player-bundle')
  await mkdir(playerBundle, {recursive: true})
  await cp(path.join(project, 'public'), path.join(playerBundle, 'public'), {recursive: true})
  // The stress Player intentionally lasts four seconds; its metadata must match that composition.
  const playerNative = path.join(playerBundle, 'public/native/fixture/scene.mjs')
  await writeFile(playerNative, (await readFile(playerNative, 'utf8')).replace('durationSeconds:2,', 'durationSeconds:4,'))
  await build({entryPoints: [playerEntry], bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', outfile: path.join(playerBundle, 'bundle.js'),
    alias: {'@fengmotion/kit': nativeKitEntry}, nodePaths: [nodeModules], loader: {'.woff2': 'file'}, define: {'process.env.NODE_ENV': '"production"'}})
  await writeFile(path.join(playerBundle, 'index.html'), '<!doctype html><html><body style="margin:0"><div id="root"></div><script>window.remotion_staticBase="/public";localStorage.setItem("host-sentinel","preserved");window.nativeMessages=[];addEventListener("message",e=>{if(e.data?.__fengmotionNativeFilm)window.nativeMessages.push(e.data)})</script><script src="/bundle.js"></script></body></html>')
  const server = await startBundleServer(playerBundle)
  const browser = await chromium.launch({headless: true, executablePath: browserExecutable})
  const page = await browser.newPage({viewport: {width: 640, height: 360}})
  const network = []
  page.on('request', req => network.push(req.url()))
  try {
    await page.goto(server.serveUrl)
    await page.waitForFunction(() => Boolean(window.player?.current) && window.nativeMessages.some(message => message.type === 'seek-complete'), null, {timeout: 20000})
    const frame = page.frames().find(f => f.parentFrame())
    assert.ok(frame)
    const state = await frame.evaluate(() => ({blocked: window.parentStorageBlocked, apiBlocked: window.realApiBlocked, loaded: window.staticLoaded,
      muted: document.getElementById('inner-audio').muted, volume: document.getElementById('inner-audio').volume, font: document.fonts.check('32px NativeFixture'), storage: localStorage.getItem('fixture')}))
    assert.deepEqual(state, {blocked: true, apiBlocked: true, loaded: true, muted: true, volume: 0, font: true, storage: 'isolated'})
    assert.equal(await page.evaluate(() => localStorage.getItem('host-sentinel')), 'preserved')
    assert.ok(!network.some(url => url.includes('/api/')), 'no real API request may reach network')
    await page.evaluate(() => window.player.current.play())
    await page.waitForTimeout(1100)
    await page.evaluate(() => {window.player.current.pause();window.player.current.seekTo(90)})
    await page.waitForFunction(() => window.nativeMessages.some(message => message.type === 'seek-complete' && Math.abs(message.tMs - 3000) < .1), null, {timeout: 5000})
    const calls = await frame.evaluate(() => window.calls)
    assert.equal(calls.at(-1), 3)
    assert.ok(calls.length < 35, `preview seeks must coalesce rather than accumulate; calls=${calls.length}`)
    await page.screenshot({path: path.join(evidence, 'player-after-seek.png')})
    await writeFile(path.join(evidence, 'player.json'), JSON.stringify({state, calls, network, messages: await page.evaluate(() => window.nativeMessages.map(({body, ...message}) => message))}, null, 2))
  } finally {await browser.close();await server.close()}
  await writeFile(path.join(evidence, 'result.json'), JSON.stringify({ok: true, fixture: manifest, upstream: upstreamManifest, failures,
    measuredAudioHz: measuredHz, streams: streams.streams.map(({codec_type, codec_name, width, height, sample_rate}) => ({codec_type, codec_name, width, height, sample_rate})),
    frames: [0, 12, 23], upstreamFrames: [0, 72, 143], size: [640, 360], concurrency: 1}, null, 2))
  console.log(`native-film evidence: ${evidence}`)
})
