/** 使用真实的 Remotion 工程和工作台，HTTP 项目数据由本地夹具提供。 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { createServer } from 'vite'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

// 每个刻度都有自己的 JSX 位置，不能靠循环复用同一行源码来降低计数。
const ticks = Array.from({ length: 44 }, (_, i) => `
  <i style={{position:'absolute',left:${12 + i * 17},top:126,width:6,height:6,borderRadius:5,background:'#70d8be'}}/>
  <span id="tick-${i}" style={{position:'absolute',left:${12 + i * 17},top:146,fontSize:10}}>${i}</span>`).join('')
const rules = Array.from({ length: 28 }, (_, i) => `
  <i style={{position:'absolute',top:${10 + i * 7},left:4,width:756,height:1,background:'#344259'}}/>`).join('')
const source = `
import { AbsoluteFill, Composition, Sequence, registerRoot, useCurrentFrame } from 'remotion'
const Trend = () => <AbsoluteFill><section aria-label="温度曲线" style={{position:'absolute',left:44,top:210,width:780,height:220,background:'#152237'}}>
  ${rules}
  ${ticks}
  <svg width="18" height="18"><circle r="5" cx="9" cy="9" fill="orange"/></svg>
</section></AbsoluteFill>
const Dashboard = () => {
  const frame = useCurrentFrame()
  return <AbsoluteFill style={{color:'white',background:'#0d1825'}}>
    <div style={{position:'absolute',inset:0,zIndex:4,pointerEvents:'none'}}>
      <h1 id="heading" style={{position:'absolute',margin:0,left:80,top:66,width:260,height:60,fontSize:40,background:'#205c56'}}>全球海温</h1>
    </div>
    <div style={{position:'absolute',inset:0,zIndex:2}}>
      <div id="panel" aria-label="数据面板" style={{position:'absolute',left:40,top:40,width:440,height:130,zIndex:99,background:'#395663'}}/>
    </div>
    <Trend/>
    <canvas width="200" height="120" style={{position:'absolute',top:250,right:60,background:'#184a4b'}}/>
    <img alt="地球" style={{position:'absolute',right:120,top:40,width:90,height:90}} src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='90' height='90'%3E%3Ccircle cx='45' cy='45' r='40' fill='teal'/%3E%3C/svg%3E" />
    <div style={{position:'absolute',left:40,top:500,fontSize:26}}>观测记录</div>
    <div style={{position:'absolute',left:40,top:548,fontSize:22}}>过去三十年</div>
    {frame < 540 ? <p className="subtitle" style={{position:'absolute',top:580,fontSize:36}}>海面温度正在变化</p> :
      <p className="subtitle" style={{position:'absolute',top:580,fontSize:36}}>暖流改变了沿岸气温</p>}
  </AbsoluteFill>
}
const Main = () => <Sequence name="海洋观测" durationInFrames={1080}><Dashboard/></Sequence>
registerRoot(() => <Composition id="Main" component={Main} durationInFrames={1080} width={1280} height={720} fps={30}/>)
`

const dir = await mkdtemp(path.join(tmpdir(), 'fm-layers-'))
await writeFile(path.join(dir, 'index.tsx'), source)
const server = spawn(process.execPath, ['live-preview/server.mjs', '--project', dir, '--entry', 'index.tsx', '--composition', 'Main'],
  {stdio:['ignore','pipe','inherit']})
let vite
const jobs = []
const sourceHash = 'files=1;sha256=' + 'a'.repeat(64)
try {
  const [line] = await once(createInterface({input:server.stdout}), 'line', {signal:AbortSignal.timeout(20000)})
  const {url, event} = JSON.parse(line)
  assert.equal(event, 'ready')
  const page = await fixture('dark', true, async ({path, reply, route, request}) => {
    if (path.endsWith('/live-preview')) {
      await route.request().frame().page().evaluate(() => {
        if (window.samples) return
        window.samples = []
        window.addEventListener('message', ({data}) => { if (data?.fm === 'live') window.samples.push(data) })
      })
      await reply({url})
    } else if (path.endsWith('/source/target')) {
      const {src, fileHash} = request.postDataJSON()
      const [file, line, column] = src.split(':')
      await reply({projectId:project.id, baseVersion:0, sourceHash,
        target:{file, line:Number(line), column:Number(column), fileHash, code:source.split('\n')[line-1]}})
    } else if (path.endsWith('/messages') && request.method() === 'POST') {
      await reply({...request.postDataJSON(), id:'edit', sessionId:'wave', role:'user', createdAt:new Date().toISOString()})
    } else if (path.endsWith('/creation-jobs') && request.method() === 'POST') {
      jobs.push(request.postDataJSON())
      await route.fulfill({status:409, json:{message:'工作稿已变化'}})
    } else if (path.endsWith('/source/state')) await reply({projectId:project.id,version:0,status:'unrendered',dirty:true,sourceHash,operationBusy:false})
    else if (path.endsWith('/workflow/film')) await reply({ready:true})
    else if (path.endsWith('/workflow/preview-image-capability')) await reply({supported:true,baseVersionCheck:true,atomicCorrection:true,correctionRetryId:true})
    else return false
    return true
  }, async (u, route) => {
    if (u.origin !== new URL(url).origin) return false
    if (u.pathname === '/events') await route.continue()
    else await route.fulfill({response:await route.fetch()})
    return true
  })
  await page.setViewportSize({width:1440,height:940})
  await page.waitForFunction(() => window.samples?.some(e => ['layers','runtime-error','build-error'].includes(e.type)), undefined, { timeout: 18000 }).catch(async () => {
    console.log(errors, (await page.locator('body').innerText()).slice(-550), await page.evaluate(() => window.samples?.map(e=>e.type)), page.frames().map(f=>f.url()))
    throw new Error('未返回元素轨')
  })
  await page.waitForFunction(() => window.samples?.some(e => e.type === 'layers' && !e.partial), undefined, {timeout:90000}).catch(async error => {
    console.log(errors, await page.evaluate(() => window.samples?.slice(-2)), (await page.locator('body').innerText()).slice(0, 450))
    throw error
  })
  page.setDefaultTimeout(18000)
  const read = type => page.evaluate(type => window.samples.findLast(e => e.type === type), type)
  const {items} = await read('layers')
  const {sequences} = await read('tracks')
  vite = await createServer({server:{middlewareMode:true,hmr:false},appType:'custom',logLevel:'silent'})
  const {liveTracks} = await vite.ssrLoadModule('/src/features/workbench/hooks/stage/useLivePreview.ts')
  const {groupTracks} = await vite.ssrLoadModule('/src/features/workbench/model/timelineGroups.ts')
  const tracks = liveTracks(sequences, 30, items, 1080)
  const groups = groupTracks(tracks)
  const counts = Object.fromEntries(groups.map(g => [g.category,g.tracks.length]))
  console.log({counts, tracks: tracks.length, elements: items.length})
  await capture(page, 'tracks')
  assert.deepEqual(counts, {scene:1, text:4, media:2, shape:2, background:1})
  assert.deepEqual(await page.locator('.wb-tl-group').evaluateAll(nodes => nodes.map(n => n.dataset.cat)),
    ['scene','text','media','shape','background'])
  assert.ok(items.some(i => i.text === '全球海温'))
  assert.ok(items.some(i => i.text === '暖流改变了沿岸气温' && i.ranges[0][0] === 540))
  assert.ok(items.some(i => i.name === '温度曲线' || i.name === 'Trend'))
  const frame = page.frame({url})
  const canvas = frame.locator('[data-fm-canvas]')
  const heading = canvas.locator('#heading')
  const panel = canvas.locator('#panel')
  const src = async el => el.getAttribute('data-fm-src')
  const titleSrc = await src(heading)
  const panelSrc = await src(panel)
  const at = await heading.boundingBox()
  await page.mouse.click(at.x + 30, at.y + 12)
  await page.locator('.lve-name').click()
  const stack = page.getByRole('listbox', {name:'此处遮挡顺序'})
  await stack.waitFor({timeout:5000})
  const rows = stack.getByRole('option')
  assert.match(await rows.nth(0).innerText(), /全球海温/)
  assert.match(await rows.nth(1).innerText(), /数据面板/)
  assert.equal((await read('select')).element.src, titleSrc)
  const nameBox = await page.locator('.lve-name').boundingBox()
  const closeBox = await page.getByRole('button',{name:'取消选中'}).boundingBox()
  assert.ok(Math.abs(nameBox.y - closeBox.y) < 3)
  await capture(page, 'overlap')
  await rows.nth(1).click()
  await page.waitForFunction(id => window.samples.findLast(e => e.type === 'select')?.element.src === id, panelSrc)
  await page.locator('.wb-tl-clip[data-picked][aria-label*="数据面板"]').waitFor()
  await page.getByRole('textbox',{name:'修改要求'}).fill('将面板移至标题前')
  assert.match(await page.locator('.lve-name').innerText(), /数据面板/)
  await capture(page, 'behind')
  await page.getByRole('button',{name:'取消选中'}).click()

  // 图表内的小字在时间线上收敛，画布仍精确选到对应的 JSX。
  const tick = canvas.locator('#tick-12')
  const tickBox = await tick.boundingBox()
  await page.mouse.click(tickBox.x + tickBox.width / 2, tickBox.y + tickBox.height / 2)
  await page.waitForFunction(id => window.samples.findLast(e => e.type === 'select')?.element.src === id, await src(tick))
  await page.locator('.wb-tl-clip[data-picked][aria-label*="温度曲线"]').waitFor()
  await page.getByRole('button',{name:'取消选中'}).click()

  const textGroup = page.locator('.wb-tl-group[data-cat="text"]')
  const density = textGroup.locator('.wb-tl-density')
  await density.waitFor()
  assert.equal(await textGroup.locator('.wb-tl-head-count').innerText(), '5')
  assert.equal(await density.locator('span').first().getAttribute('data-count'), '4')
  // 上一次点选使轨道区下滚，对齐到吸顶的时间标尺以下。
  await density.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const bar = await density.boundingBox()
  await page.mouse.click(bar.x + bar.width * .25, bar.y + bar.height / 2)
  await page.waitForFunction(id => window.samples.findLast(e => e.type === 'select')?.element.src === id, titleSrc)
  assert.ok(Math.abs((await read('select')).element.frame - 270) <= 2)
  await page.keyboard.press('Escape')
  await page.getByRole('button',{name:'当前帧元素'}).click()
  const list = page.getByRole('list',{name:'当前帧元素'})
  await list.locator('[data-depth]').first().waitFor()
  const depth = name => list.getByRole('button').filter({hasText:name}).getAttribute('data-depth')
  assert.ok(Number(await depth('全球海温')) < Number(await depth('数据面板')))
  assert.ok(Number(await depth('数据面板')) < Number(await depth('背景')))
  await capture(page, 'frame')
  await list.getByRole('button').filter({hasText:'数据面板'}).click()
  await page.waitForFunction(id => window.samples.findLast(e => e.type === 'select')?.element.src === id, panelSrc)
  const note = page.getByRole('textbox',{name:'修改要求'})
  await note.fill('将面板移至标题前')
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/creation-jobs') && r.request().method() === 'POST'),
    note.press('Enter'),
  ]).catch(async err => {
    await capture(page,'note-problem')
    console.log((await page.locator('body').innerText()).slice(-480), errors)
    throw err
  })
  assert.equal(jobs.length, 1)
  const {file, line: row, column, code} = jobs[0].target
  assert.equal([file, row, column].join(':'), panelSrc)
  assert.match(code, /数据面板/)
  assert.equal(jobs[0].sourceHash, sourceHash)

  // 热更新后两个调用点共用标题组件，每个标题内部用四个 JSX 节点逐字渲染。
  const changed = source.replace('const Dashboard', `
const SceneTitle = ({left, word}) => <h2 style={{position:'absolute',left,top:430,fontSize:42}}>
  <span>{word[0]}</span><span>{word[1]}</span><span>{word[2]}</span><span>{word[3]}</span>
</h2>
const Dashboard`).replace('<Trend/>', `<Trend/>
    <SceneTitle left={440} word="海流方向"/>
    <SceneTitle left={810} word="环境变化"/>`)
  await page.evaluate(() => { window.samples.length = 0 })
  await writeFile(path.join(dir, 'index.tsx'), changed)
  await page.waitForFunction(() => window.samples.some(e => e.type === 'layers' && !e.partial),
    undefined, {timeout:90000})
  const titles = (await read('layers')).items.filter(i => i.kind === 'text')
  console.log('热更新后文字元素', titles.length)
  assert.equal(titles.length, 7)
  assert.ok(titles.some(i => i.text === '海流方向'))
  assert.ok(titles.some(i => i.text === '环境变化'))
  await page.setViewportSize({width:960, height:800})
  await textGroup.locator('.wb-tl-head-count').waitFor()
  assert.equal(await textGroup.locator('.wb-tl-group-name').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await capture(page, 'reloaded-narrow')
  assert.deepEqual(errors, [])
} finally {
  await vite?.close()
  await browser.close()
  if (server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill()
    await closed
  }
  await rm(dir, {recursive:true,force:true})
}
