/** 真实预览壳 + 工作台轨道转换。与后端 nested-timeline.browser.test.mjs 使用相同的嵌套时间窗。 */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtemp, rm, writeFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {createInterface} from 'node:readline'
import {test} from 'node:test'
import {createServer} from 'vite'

const {chromium} = createRequire(import.meta.url)('playwright')
const root = path.resolve(import.meta.dirname, '..')

test('实时嵌套同名子片段在跳出和重新进入父级后保持时间窗和引用身份', {timeout: 60000}, async t => {
  const project = await mkdtemp(path.join(tmpdir(), 'fm-live-nested-'))
  let preview, browser, server
  t.after(async () => {
    await browser?.close()
    if (preview && preview.exitCode === null && preview.signalCode === null) {
      const closed = once(preview, 'close')
      preview.kill()
      await closed
    }
    await server?.close()
    await rm(project, {recursive: true, force: true})
  })
  await writeFile(path.join(project, 'index.tsx'), `import React from 'react'
import {AbsoluteFill, Composition, Img, registerRoot, Sequence} from 'remotion'
const Panel = () => <AbsoluteFill><Sequence name="卡片" layout="none">
  <Sequence name="标记" from={2} durationInFrames={24}><div>●</div></Sequence>
</Sequence></AbsoluteFill>
const Main = () => <AbsoluteFill>
  <Sequence name="全程红底" from={0} durationInFrames={24}><AbsoluteFill style={{background:'red'}}/></Sequence>
  <Sequence name="后半蓝层" from={12} durationInFrames={12}><AbsoluteFill style={{background:'blue'}}/></Sequence>
  <Sequence name="薄雾" from={0} durationInFrames={24}>
    <AbsoluteFill style={{opacity:0.5}}><Img src="data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='40'%20height='40'%3E%3Crect%20width='40'%20height='40'%20fill='gray'/%3E%3C/svg%3E"/></AbsoluteFill>
  </Sequence>
  <Sequence name="观测" from={4} durationInFrames={16} trimBefore={2} layout="none">
    <Sequence name="长片" from={7} durationInFrames={24} layout="none"><div style={{position:'absolute',left:30,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="短片" from={7} durationInFrames={9} layout="none"><div style={{position:'absolute',left:140,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="默认片" from={7} layout="none"><div style={{position:'absolute',left:250,top:20,width:20,height:20,background:'white'}}/></Sequence>
    <Sequence name="左区" from={4} durationInFrames={12} layout="none"><Panel/></Sequence>
    <Sequence name="右区" from={4} durationInFrames={12} layout="none"><Panel/></Sequence>
  </Sequence>
</AbsoluteFill>
registerRoot(()=><Composition id="Main" component={Main} width={320} height={180} fps={12} durationInFrames={24}/>)`)
  server = await createServer({root, server: {middlewareMode: true}, appType: 'custom', logLevel: 'silent'})
  const {liveTracks} = await server.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  preview = spawn(process.execPath, ['live-preview/server.mjs', '--project', project, '--entry', 'index.tsx',
    '--composition', 'Main', '--read-only', 'true'], {cwd: root, stdio: ['ignore', 'pipe', 'inherit']})
  const lines = createInterface({input: preview.stdout})
  const [line] = await once(lines, 'line', {signal: AbortSignal.timeout(20000)})
  const {event, url} = JSON.parse(line)
  assert.equal(event, 'ready')
  browser = await chromium.launch()
  const page = await browser.newPage()
  await page.addInitScript(() => {
    window.addEventListener('message', ({data}) => {
      if (data?.fm !== 'live') return
      if (data.type === 'ready') window.ready = true
      if (data.type === 'track-samples') window.samples = data.samples
      if (data.type === 'tracks') window.sequences = data.sequences
    })
  })
  await page.goto(url)
  await page.waitForFunction(() => window.ready)
  const seek = async (frame, visible) => {
    await page.evaluate(frame => window.postMessage({fm:'live', type:'seek', frame}, '*'), frame)
    await page.waitForFunction(expected => window.sequences?.filter(s => s.name.includes('标记')).length === expected, visible)
    const tracks = liveTracks(await page.evaluate(() => window.sequences), 12)
    if (visible) {
      const clips = tracks.flatMap(t => t.clips)
      for (const [name, end] of [['长片',20], ['短片',18], ['默认片',20]]) {
        const clip = clips.find(c => c.name === name)
        assert.ok(clip, name)
        assert.deepEqual([Math.round(clip.start * 12), Math.round((clip.start + clip.duration) * 12)], [9, end], name)
      }
    }
    return tracks.flatMap(t => t.clips.filter(c => c.name.includes('标记')).map(c =>
      [t.name, c.name, Math.round(c.start*12), Math.round((c.start+c.duration)*12), t.id, c.id]))
  }
  // 在播放头还停在首帧时，后半段也应有独立样本，底层不能被同时出现的上层覆盖。
  await page.waitForFunction(() => window.samples && window.sequences)
  const colors = await page.evaluate(async () => Promise.all(['全程红底', '后半蓝层'].map(async name => {
    const sequence = window.sequences.find(s => s.name === name)
    const img = new Image()
    img.src = window.samples[sequence.sampleKey].image
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(img, 0, 0)
    return [...ctx.getImageData(1, 1, 1, 1).data]
  })))
  assert.deepEqual(colors, [[255, 0, 0, 255], [0, 0, 255, 255]])
  assert.equal(await page.evaluate(() => window.samples[window.sequences.find(s => s.name === '薄雾').sampleKey].singleMedia), 'image')
  const first = await seek(10, 2)
  await seek(22, 0)
  const second = await seek(10, 2)
  assert.deepEqual(second, first)
  assert.notEqual(first[0][5], first[1][5])
  assert.deepEqual(first.map(row => row.slice(2,4)), [[8,18],[8,18]])
  assert.deepEqual(first.map(row => row[1]).sort(), ['右区 · 卡片 · 标记', '左区 · 卡片 · 标记'])
})
