/** Opt-in real MP4 regression. Requires a local Chromium and ffmpeg, never invokes a model. */
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {copyFile, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {test} from 'node:test'
import {promisify} from 'node:util'

const run = promisify(execFile)
const browser = process.env.FENGMOTION_CHROME
const renderer = path.resolve(import.meta.dirname, '../../remotion/render-project.mjs')
const enabled = process.env.FENGMOTION_NESTED_BROWSER_TEST === '1'

function source(split) {
  return `import React from 'react'
import {AbsoluteFill, Audio, Composition, Sequence, registerRoot, staticFile, useCurrentFrame} from 'remotion'
const Dot = ({x}) => <div style={{position:'absolute',left:x,top:72,width:36,height:36,borderRadius:18,background:'#aedee4'}}/>
const Panel = ({x}) => ${split
    ? '<Sequence name="卡片" layout="none"><Sequence name="标记" from={2} durationInFrames={24} layout="none"><Dot x={x}/></Sequence></Sequence>'
    : 'useCurrentFrame() >= 2 ? <Dot x={x}/> : null'}
const Main = () => <AbsoluteFill style={{background:'#111b2d'}}>
  <Sequence from={0} durationInFrames={4}><Audio src={staticFile('a/tone.wav')}/></Sequence>
  <Sequence from={4} durationInFrames={4}><Audio src={staticFile('b/tone.wav')}/></Sequence>
  <Sequence name="观测" from={4} durationInFrames={16} trimBefore={2} layout="none">
    <Sequence name="长片" from={7} durationInFrames={24} layout="none"><div style={{position:'absolute',left:30,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="短片" from={7} durationInFrames={9} layout="none"><div style={{position:'absolute',left:140,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="默认片" from={7} layout="none"><div style={{position:'absolute',left:250,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="左区" from={4} durationInFrames={12} layout="none"><Panel x={62}/></Sequence>
    <Sequence name="右区" from={4} durationInFrames={12} layout="none"><Panel x={222}/></Sequence>
    <Sequence name="提示音" from={7} durationInFrames={24} layout="none"><Audio src={staticFile('bell.wav')}/></Sequence>
  </Sequence>
</AbsoluteFill>
registerRoot(()=><Composition id="Main" component={Main} width={320} height={180} fps={12} durationInFrames={24}/>)`
}

test('splitting nested trimmed panels preserves every decoded frame and audio sample', {
  skip: !enabled, timeout: 240000,
}, async t => {
  assert.ok(browser, 'set FENGMOTION_CHROME to an installed Chromium')
  const root = await mkdtemp(path.join(tmpdir(), 'fm-nested-'))
  t.after(() => rm(root, {recursive: true, force: true}))
  const project = path.join(root, 'project')
  await mkdir(path.join(project, 'public'), {recursive: true})
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2:sample_rate=48000',
    path.join(project, 'public/bell.wav')])
  for (const folder of ['a', 'b']) {
    await mkdir(path.join(project, 'public', folder))
    await copyFile(path.join(project, 'public/bell.wav'), path.join(project, 'public', folder, 'tone.wav'))
  }
  async function render(split) {
    await writeFile(path.join(project, 'index.tsx'), source(split))
    const out = path.join(root, split ? 'split.mp4' : 'base.mp4')
    const {stdout} = await run(process.execPath, [renderer, '--project', project, '--entry', 'index.tsx',
      '--composition', 'Main', '--browser', browser, '--out', out], {
      timeout: 100000, env: {...process.env, FENGMOTION_BUNDLE_CACHE: path.join(root, 'cache'), FENGMOTION_RENDER_CONCURRENCY: '1'},
    })
    const {sequences} = JSON.parse(stdout)
    assert.equal(sequences.detail, 'sequences')
    const decode = async (...args) => (await run('ffmpeg', ['-v', 'error', '-i', out, ...args, '-'],
      {encoding: 'buffer', maxBuffer: 8 * 1024 * 1024})).stdout
    const frames = await decode('-map', '0:v:0', '-pix_fmt', 'rgb24', '-f', 'rawvideo')
    const pcm = await decode('-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le')
    const clips = sequences.tracks.flatMap(track => track.clips)
    return {frames, pcm, clips}
  }
  const before = await render(false)
  const after = await render(true)
  const stride = 320 * 180 * 3
  assert.equal(after.frames.length, 24 * stride)
  assert.ok(before.frames.equals(after.frames), 'decoded picture changed')
  assert.ok(before.pcm.equals(after.pcm), 'decoded audio changed')
  assert.ok(after.pcm.length >= 2 * 48000 * 2 && after.pcm.some(b => b !== 0), 'missing soundtrack')
  for (let frame = 0; frame < 24; frame++) {
    for (const [x, end] of [[40,20], [150,18], [260,20]]) {
      const red = after.frames[frame * stride + (30 * 320 + x) * 3]
      assert.equal(red > 100, frame >= 9 && frame < end, `trim x=${x}, frame=${frame}`)
    }
    for (const x of [80, 240]) {
      const red = after.frames[frame * stride + (90 * 320 + x) * 3]
      assert.equal(red > 100, frame >= 8 && frame < 18, `panel x=${x}, frame=${frame}`)
    }
  }
  const ranges = after.clips.map(c => [c.name, Math.round(12*c.start), Math.round(12*(c.start+c.duration))])
  assert.deepEqual(ranges.filter(r => r[0] === 'tone.wav'), [['tone.wav',0,4], ['tone.wav',4,8]])
  for (const [name, start, end] of [['观测',4,20], ['长片',9,20], ['短片',9,18], ['默认片',9,20],
    ['左区 · 卡片 · 标记',8,18], ['右区 · 卡片 · 标记',8,18], ['bell.wav',9,20]]) {
    assert.deepEqual(ranges.filter(r => r[0] === name), [[name, start, end]])
  }
})
