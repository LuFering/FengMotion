/** Opt-in real MP4 regression. Uses the project renderer, ffprobe and ffmpeg. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const renderer = path.resolve(import.meta.dirname, '../../remotion/render-project.mjs')

test('preview MP4s have fast start, short GOPs, frame-accurate seeking and unchanged sound', {
  skip: process.env.FENGMOTION_PREVIEW_RENDER_TEST !== '1', timeout: 360_000,
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'fm-preview-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const project = path.join(root, 'project')
  await mkdir(path.join(project, 'public'), { recursive: true })
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=523:duration=2:sample_rate=48000',
    path.join(project, 'public/tone.wav')])
  await writeFile(path.join(project, 'index.tsx'), `
    import React from 'react'
    import { AbsoluteFill, Audio, Composition, registerRoot, staticFile, useCurrentFrame } from 'remotion'
    const Main = () => <AbsoluteFill style={{ background: 'black' }}>
      <Audio src={staticFile('tone.wav')}/>
      <div style={{ position: 'absolute', left: 12 * useCurrentFrame(), width: 12, height: '100%', background: 'white' }}/>
    </AbsoluteFill>
    registerRoot(() => <Composition id="Main" component={Main} width={640} height={360} fps={24} durationInFrames={48}/>)
  `)
  let referenceAudio
  for (const quality of ['final', 'preview', 'background']) {
    const scratch = await mkdtemp(path.join(root, 'scratch-'))
    const out = path.join(scratch, quality + '.mp4')
    const { stdout, stderr } = await run(process.execPath, [renderer, '--project', project, '--entry', 'index.tsx',
      '--composition', 'Main', '--quality', quality, '--out', out,
      ...(process.env.FENGMOTION_CHROME ? ['--browser', process.env.FENGMOTION_CHROME] : [])], {
      timeout: 180_000, env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch,
        FENGMOTION_BUNDLE_CACHE: path.join(root, 'cache') },
    })
    const info = JSON.parse(stdout)
    assert.deepEqual([info.quality, info.width, info.height, info.fps, info.durationInFrames], [quality, 640, 360, 24, 48])
    if (quality === 'background') assert.match(stderr, /stage background priority [1-9]\d*/)
    else assert.doesNotMatch(stderr, /stage background priority/)

    const { streams: [video], frames } = JSON.parse((await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,avg_frame_rate:frame=key_frame', '-of', 'json', out])).stdout)
    const width = quality === 'final' ? 640 : 320
    assert.deepEqual([video.codec_name, video.width, video.height, video.avg_frame_rate, frames.length],
      ['h264', width, width * 9 / 16, '24/1', 48])
    const decode = async (input, output) => (await run('ffmpeg', ['-v', 'error', ...input, '-i', out, ...output, '-'],
      { encoding: 'buffer' })).stdout
    const pcm = await decode([], ['-vn', '-ac', '1', '-ar', '48000', '-f', 's16le'])
    assert.ok(pcm.length >= 2 * 48000 * 2 && pcm.some(byte => byte !== 0))
    if (quality === 'final') {
      referenceAudio = pcm
      continue
    }
    assert.ok(referenceAudio.equals(pcm), 'decoded audio changed')
    const keys = frames.flatMap((frame, i) => frame.key_frame ? [i] : [])
    assert.equal(keys[0], 0)
    assert.ok([...keys.slice(1), frames.length].every((end, i) => end - keys[i] <= 12))
    const mp4 = await readFile(out)
    const moov = mp4.indexOf('moov')
    const mdat = mp4.indexOf('mdat')
    assert.ok(moov > 0 && moov < mdat, 'expected fast start MP4')
    // Seek to 1.125 seconds (frame 27) and locate the moving stripe.
    const gray = await decode(['-ss', '1.125'], ['-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo'])
    assert.equal(gray.subarray(0, width).findIndex(byte => byte > 128), 27 * 6)
    t.diagnostic(`${quality} ${width}x${video.height} keyframes=${keys} moov=${moov} mdat=${mdat} pcmBytes=${pcm.length}`)
  }
})
