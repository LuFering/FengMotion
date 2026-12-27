// 仅在独立的本地 Spring 实例运行。创建临时工程，真实渲染，不调用外部模型。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
const { chromium } = createRequire(import.meta.url)('playwright')
const api = process.env.FENGMOTION_ACCEPTANCE_API
assert.match(api ?? '', /^http:\/\/127\.0\.0\.1:\d+\/api$/)
const origin = api.slice(0, -4)
const out = process.env.UI_SHOTS
if (out) await mkdir(out, { recursive: true })
async function request(path, body) {
  const r = await fetch(api + path, body === undefined ? {} : {
    method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify(body),
  })
  const value = await r.text()
  assert.ok(r.ok, path + ' ' + r.status + ' ' + value.slice(0,250))
  return value ? JSON.parse(value) : null
}
const project = await request('/projects',{ name:'流畅预览验收 ' + randomUUID().slice(0,8) })
const prefix = '/projects/' + project.id
const status = () => request(prefix+'/preview-render')
const state = () => request(prefix+'/source/state')
await request(prefix+'/workflow/init',{prompt:'A short title in motion'})
await mkdir(join(project.rootPath,'src'),{recursive:true})
const source = label => `import React from 'react'
import { AbsoluteFill, Composition, Sequence, registerRoot, useCurrentFrame } from 'remotion'
const Main=()=>{
 const frame = useCurrentFrame()
 return <AbsoluteFill style={{backgroundColor:'#203049',color:'white',alignItems:'center',justifyContent:'center'}}>
   <Sequence name="标题" durationInFrames={144} layout="none">
     <h1 style={{fontSize:48}}>${label}</h1>
   </Sequence>
   <Sequence name="计数" durationInFrames={144} layout="none">
     <div id="proxy-frame" style={{position:'absolute',top:18,left:32,fontSize:26}}>{frame}</div>
   </Sequence>
 </AbsoluteFill>
}
registerRoot(()=> <Composition id="Main" component={Main} fps={24} width={640} height={360} durationInFrames={144}/>)`
const change = label => writeFile(join(project.rootPath,'src/index.tsx'),source(label))
await change('风起')
await writeFile(join(project.rootPath,'film.config.json'),JSON.stringify({entry:'src/index.tsx',compositionId:'Main'}))
console.log('isolated project',project.id, await state())
const browser=await chromium.launch()
const page=await browser.newPage({viewport:{width:1440,height:900}})
page.setDefaultTimeout(30000)
const shot = async name => { if (out) await page.screenshot({path:join(out,name+'.png')}) }
const cdp=await page.context().newCDPSession(page)
const decoder=new Map()
cdp.on('Media.playerPropertiesChanged', ({properties})=>{
  for(const {name,value} of properties) {
    if (name==='kVideoDecoderName'||name==='kIsPlatformVideoDecoder') decoder.set(name,value)
  }
})
await cdp.send('Media.enable')
const errors=[]
const posts=[]
page.on('pageerror', e=>errors.push(e.message))
page.on('request', req=>{
  if(req.url().includes('/preview-render') && req.method()==='POST') posts.push(req.url())
})
page.on('response',res=>{
  if(res.status()>=400 && res.url().includes('/preview-render')) console.log('proxy http', res.status(),res.url())
})
await page.addInitScript(({api})=>{
  localStorage.setItem('fengmotion:api-config:v1',JSON.stringify({baseUrl:api,mode:'http'}))
  localStorage.setItem('fengmotion:settings',JSON.stringify({theme:'dark'}))
  window.events=[]
  addEventListener('message',({data})=>{
    if(data?.fm==='live' && ['frame-presented','playing','proxy-paused','ready','build-error','runtime-error','select','region'].includes(data.type)){
      window.events.push({...data,at:performance.now()})
    }
  })
},{api})
const url=origin+'/index.html?view=production&project='+project.id
const proxy=page.locator('.fw-live-proxy')
const iframe=page.locator('.fw-live-frame')
const play=page.locator('.fw-transport-play')
const waitVideo=()=>page.waitForFunction(()=>document.querySelector('.fw-live-proxy')?.readyState>=2,null,{timeout:480000})
const playing=()=>page.waitForFunction(()=>document.querySelector('.fw-live-proxy[data-visible][data-phase=playing]')?.paused===false)
const back=()=>page.waitForFunction(()=>document.querySelector('.fw-live-proxy[data-phase=live]:not([data-visible])'))
const space=async()=>{
  await page.evaluate(()=>document.activeElement?.blur())
  await page.keyboard.press('Space')
}
const button=name=>page.getByRole('button',{name,exact:true})
try {
  await page.goto(url)
  await iframe.waitFor()
  const handle=await iframe.elementHandle()
  const frame=await handle.contentFrame()
  await frame.locator('#proxy-frame').first().waitFor()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='ready'))
  await page.waitForFunction(()=>document.querySelector('.fw-transport-render-play[data-rendering]'),null,{timeout:30000})
  assert.match(posts[0],/background=true/)
  const warmStart = Date.now()
  await space()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='playing' && e.playing))
  await space()
  await page.waitForFunction(()=>window.events.filter(e=>e.type==='playing').at(-1)?.playing===false)
  console.log('live fallback during render')
  await waitVideo()
  console.log('initial proxy ready after POST ms',Date.now()-warmStart)
  await button('流畅代理已就绪，点击关闭').waitFor()
  const originalUrl=await proxy.getAttribute('src')
  await space()
  await playing()
  await page.waitForFunction(()=>document.querySelector('.fw-live-proxy').currentTime>.45)
  assert.ok(await page.evaluate(()=>window.events.some(e=>e.type==='proxy-paused')))
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.type==='playing').at(-1).playing),false)
  await button('静音').click()
  await page.waitForFunction(()=>document.querySelector('.fw-live-proxy').muted)
  await button('取消静音').click()
  await page.waitForFunction(()=>!document.querySelector('.fw-live-proxy').muted)
  await shot('hybrid-play')
  console.log('browser decoder',Object.fromEntries(decoder))
  const start=await proxy.evaluate(v=>{
    const changed=new MutationObserver(()=>{
      if(v.hasAttribute('data-visible'))return
      window.revealedAt=performance.now()
      changed.disconnect()
    })
    changed.observe(v,{attributes:true,attributeFilter:['data-visible']})
    const at=performance.now()
    document.body.dispatchEvent(new KeyboardEvent('keydown',{key:' ',code:'Space',bubbles:true}))
    return {at,frame:Math.min(143,Math.round(v.currentTime*24))}
  })
  await back()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='frame-presented') && window.revealedAt)
  console.log('pause to live visible ms',Math.round(((await page.evaluate(()=>window.revealedAt))-start.at)*10)/10)
  const ack=await page.evaluate(()=>window.events.findLast(e=>e.type==='frame-presented'))
  assert.equal(ack?.frame,start.frame)
  assert.equal(Number(await frame.locator('#proxy-frame').first().innerText()),start.frame)
  assert.equal(await handle.evaluate(el=>el===document.querySelector('.fw-live-frame')),true)
  assert.equal(await page.evaluate(()=>window.events.filter(e=>e.type==='ready').length),1)
  console.log('pause to frame-presented ms',Math.round((ack.at-start.at)*10)/10,'frame',start.frame)
  const box=await iframe.boundingBox()
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2)
  await frame.locator('.fmp-hover').waitFor()
  await space()
  await playing()
  await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
  await back()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='select'))
  await shot('hybrid-click')
  await button('编辑文字').click()
  await page.locator('.lve-text').fill('尚未写回')
  await proxy.waitFor({state:'detached'})
  await button('还原').click()
  await page.keyboard.press('Escape')
  await waitVideo()
  assert.equal(posts.length,1)
  await space()
  await playing()
  await page.mouse.move(box.x+box.width*.21,box.y+box.height*.21)
  await page.mouse.down()
  await page.mouse.move(box.x+box.width*.7,box.y+box.height*.7,{steps:5})
  await page.mouse.up()
  await back()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='region'))
  await shot('hybrid-region')
  await page.keyboard.press('Escape')
  const ruler=await page.locator('.wb-tl-ruler').boundingBox()
  await page.mouse.move(ruler.x+ruler.width*.2,ruler.y+10)
  await page.mouse.down()
  await page.mouse.move(ruler.x+ruler.width*.47,ruler.y+10,{steps:5})
  assert.equal(await proxy.getAttribute('data-phase'),'scrubbing')
  await page.mouse.up()
  await back()
  const expand = button('展开全部文字轨道')
  if (await expand.isVisible()) await expand.click()
  const title=page.locator('.wb-tl-clip[aria-label*="风起"]').first()
  await title.waitFor()
  await play.click()
  await playing()
  await title.click()
  await back()
  await page.waitForFunction(()=>window.events.some(e=>e.type==='select' && e.fromTimeline))
  await page.keyboard.press('Escape')
  await page.locator('.wb-tl-focus-range').click()
  await page.getByRole('textbox',{name:'开始时间'}).fill('1')
  await page.getByRole('textbox',{name:'结束时间'}).fill('2')
  await button('选中这段').click()
  await button('循环选区').click()
  await playing()
  await page.waitForFunction(()=>{
    const v=document.querySelector('.fw-live-proxy')
    if(v.currentTime>1.7)window.nearEnd=true
    return window.nearEnd && v.currentTime>=.99 && v.currentTime<1.4
  })
  await button('停止循环').click()
  await play.click()
  await back()
  console.log('click, box, scrub, timeline and loop passed')
  await change('风起云涌')
  await proxy.waitFor({state:'detached'})
  await page.locator('.fw-transport-render-play[data-rendering]').waitFor()
  await change('云开')
  await page.waitForFunction(()=>window.events.filter(e=>e.type==='ready').length>=3)
  await waitVideo()
  assert.notEqual(await proxy.getAttribute('src'),originalUrl)
  assert.equal((await status()).sourceHash,(await state()).sourceHash)
  assert.deepEqual(errors,[])
  console.log('new source proxy ready', posts.length)
  await change('天青')
  await proxy.waitFor({state:'detached'})
  await page.locator('.fw-transport-render-play[data-rendering]').waitFor()
  const {version,sourceHash}=await state()
  const requestId=randomUUID()
  assert.equal((await status()).state,'rendering')
  const count=posts.length
  const before=Date.now()
  await request(prefix+'/render-jobs',{requestId,baseVersion:version,sourceHash,prompt:'预览抢占验收'})
  assert.equal((await status()).state,'cancelled')
  console.log('foreground accepted and background cancelled ms',Date.now()-before)
  const deadline=Date.now()+480000
  for (;;) {
    const job=await request(prefix+'/render-jobs/'+requestId)
    if (job.state==='rendered') break
    assert.ok(['running','accepted','queued'].includes(job.state) && Date.now()<deadline,JSON.stringify(job))
    await delay(500)
  }
  const clean=await state()
  assert.equal(clean.dirty,false)
  assert.equal(clean.sourceHash,clean.renderedSourceHash)
  assert.equal(posts.length,count,'被抢占后应等主任务结束，不重复请求预热')
  await page.reload()
  await waitVideo()
  const film=await proxy.getAttribute('src')
  assert.ok(film && !film.includes('/preview-render/'),film)
  await space()
  await playing()
  await page.waitForFunction(()=>document.querySelector('.fw-live-proxy').currentTime>2)
  console.log('official video quality',await proxy.evaluate(v=>{
    const {totalVideoFrames,droppedVideoFrames}=v.getVideoPlaybackQuality()
    return {totalVideoFrames,droppedVideoFrames}
  }))
  await space()
  await back()
  assert.equal(posts.length,count)
  assert.deepEqual(errors,[])
  console.log('official film reused, zero additional preview POST')
} catch (e) {
  console.error(errors, await status(), (await page.locator('body').innerText()).slice(-550))
  console.error(await page.evaluate(()=>window.events.slice(-9).map(e=>[e.type,e.frame,e.message,e.at])))
  await shot('hybrid-failed')
  throw e
} finally {
  await browser.close()
}
