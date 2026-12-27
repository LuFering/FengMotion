/** 工作台宿主回归。所有 HTTP 和 iframe 均由本地夹具应答，无需模型或项目目录。 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

const sourceHash = 'files=1;sha256=' + 'a'.repeat(64)
const render = '/projects/' + project.id + '/preview-render'
const videoPath = render + '/video/cache.mp4'
const movie = await readFile('public/fx-style-previews/swiss-motion.mp4')
const player = 'http://localhost:5188/'
const jobs = []
const shot = `<body style="margin:0;background:#242932;color:white;font:32px system-ui;display:grid;place-items:center">预览测试
<script>
  const post = event => parent.postMessage({fm: 'live', ...event}, '*')
  window.commands = []
  window.report = post
  window.addEventListener('message', ({data}) => {
    window.commands.push(data)
    if (data.type === 'seek') {
      post({type: 'frame', frame: data.frame})
      if (data.requestId) requestAnimationFrame(() => post({type:'frame-presented',requestId:data.requestId,frame:data.frame}))
    }
    if (data.type === 'proxy' && data.active) post({type:'proxy-paused',requestId:data.requestId})
    if (data.type === 'pause' || data.type === 'play') post({type:'playing', playing: data.type === 'play'})
    if (data.type === 'capture') {
      const c = document.createElement('canvas')
      c.width = 640; c.height = 360
      post({type:'capture-result', requestId:data.requestId, ok:true, width:640, height:360,
        frame:data.frame, image:c.toDataURL('image/jpeg')})
    }
  })
  setTimeout(() => {
    post({type:'ready', composition:{id:'Main', width:640, height:360, fps:60, durationInFrames:240}, frame:15})
    post({type:'tracks', sequences:[
      {id:'t', name:'实时标题', type:'sequence', from:0, duration:230, parent:null, src:'src/Main.tsx:12:3'},
      {id:'audio', name:'音乐', type:'audio', from:0, duration:240, parent:null}
    ]})
    post({type:'layers', items:[], step:2, fps:60})
  }, 150)
</script>`
async function open(theme) {
  const page = await fixture(theme, true, async ({ path, reply, request, route }) => {
    if (path.endsWith('/live-preview')) await reply({ url: player })
    else if (path.endsWith('/messages') && request.method() === 'POST') {
      await reply({...request.postDataJSON(), id:'edit', sessionId:'wave', role:'user', createdAt:new Date().toISOString()})
    }
    else if (path.endsWith('/source/state')) await reply({projectId:project.id, version:0, dirty:true, status:'unrendered', sourceHash, operationBusy:false})
    else if (path.endsWith('/workflow/film')) await reply({ready:true})
    else if (path.endsWith('/workflow/preview-image-capability')) await reply({supported:true, baseVersionCheck:true, atomicCorrection:true, correctionRetryId:true})
    else if (path === render) await reply({projectId:project.id, state:'ready', sourceHash, videoPath, durationSeconds:4, fps:60, width:640, height:360})
    else if (path === videoPath) {
      const start = Number(request.headers().range?.match(/^bytes=(\d+)-/)?.[1] ?? 0)
      await route.fulfill({status:206, contentType:'video/mp4', body:movie.subarray(start),
        headers:{'accept-ranges':'bytes','content-range':`bytes ${start}-${movie.length - 1}/${movie.length}`}})
    } else if (path.endsWith('/creation-jobs') && request.method() === 'POST') {
      jobs.push(request.postDataJSON())
      await route.fulfill({status:409, json:{message:'工作稿已变化'}})
    } else return false
    return true
  }, async (url, route) => {
    if (url.href !== player) return false
    await route.fulfill({contentType:'text/html; charset=utf-8', body:shot})
    return true
  })
  page.setDefaultTimeout(20000)
  await page.setViewportSize({width:1440,height:900})
  await page.locator('.wb-frame-shortcut').waitFor()
  await page.locator('.wb-tl-ruler').waitFor()
  return page
}
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const page = await open(theme)
    try {
      const frame = page.frame({ url: player })
      const ruler = page.locator('.wb-tl-ruler')
      const layout = await page.evaluate(() => {
        const size = selector => document.querySelector(selector).getBoundingClientRect()
        return [size('.fw-mon-visual').height, size('.wb-tl-head').height, size('#wb-console').width]
      })
      console.log(theme, layout)
      await capture(page, theme + '-live')
      assert.ok(layout[0] >= 540 && layout[1] >= 42 && layout[1] <= 44 && layout[2] >= 350)
      assert.equal(await page.locator('.wb-console-tab-text:visible').count(), 3)
      const title = page.locator('.wb-tl-clip[aria-label*="实时标题"]')
      await title.click()
      await frame.waitForFunction(() => window.commands.some(cmd => cmd.type === 'select-src' && cmd.src === 'src/Main.tsx:12:3'))
      await page.keyboard.press('Escape')
      const film = page.locator('video.fw-live-proxy')
      await page.waitForFunction(() => document.querySelector('video.fw-live-proxy')?.readyState >= 2)
      assert.equal(await film.evaluate(v=>v.paused),true)
      await page.locator('.fw-transport-play').click()
      await page.locator('video.fw-live-proxy[data-visible]').waitFor()
      await film.evaluate(v=>{v.currentTime=2.5})
      await page.waitForFunction(()=>Number(document.querySelector('.wb-tl-ruler').getAttribute('aria-valuenow'))>2)
      await title.click()
      await page.waitForFunction(()=>document.querySelector('video.fw-live-proxy')?.paused && !document.querySelector('video.fw-live-proxy[data-visible]'))
      assert.ok(await title.getAttribute('data-picked'))
      await page.keyboard.press('Escape')
      await page.locator('.fw-transport-play').click()
      await page.locator('video.fw-live-proxy[data-visible]').waitFor()
      await film.evaluate(v => { v.currentTime = .2 })
      await page.waitForFunction(() => !document.querySelector('video.fw-live-proxy').seeking)
      await capture(page, theme + '-prerender')
      await page.locator('.fw-transport-play').click()
      const position = await film.evaluate(v => v.currentTime)
      await frame.waitForFunction(f => window.commands.some(cmd => cmd.type === 'seek' && cmd.frame === f), Math.round(position * 60))
      assert.ok(!frame.isDetached())
      await ruler.waitFor()
      await page.locator('iframe.fw-live-frame').focus()
      await frame.evaluate(() => report({type:'shortcut',key:'ArrowRight',code:'ArrowRight',ctrlKey:false,metaKey:false,shiftKey:false,repeat:false}))
      await frame.waitForFunction(f => window.commands.some(cmd => cmd.type === 'seek' && cmd.frame === f), Math.round(position * 60) + 1)
      await frame.evaluate(() => report({type:'region',frame:78,rect:{x:.25,y:.25,w:.25,h:.25},client:{x:320,y:180}}))
      const note = page.getByRole('textbox', { name:'修改要求' })
      await note.fill('标题放大')
      await capture(page, theme + '-note')
      if (theme === 'light') {
        const posted = page.waitForResponse(res => res.url().endsWith('/creation-jobs') && res.request().method() === 'POST')
        await note.press('Enter')
        await posted
        assert.equal(jobs.length, 1)
        assert.equal(jobs[0].baseVersion, 0)
        assert.equal(jobs[0].sourceHash, sourceHash)
        assert.deepEqual(jobs[0].scope.region, {x:160,y:90,width:160,height:90})
        assert.equal(jobs[0].scope.live.liveDurationMs,4000)
      } else {
        await page.getByRole('button', {name:'加入待发'}).click()
        await note.waitFor({state:'hidden'})
        assert.equal(jobs.length, 1)
      }
    } catch (error) {
      await capture(page, theme + '-failure')
      console.log(errors, (await page.locator('body').innerText()).slice(-500))
      throw error
    } finally { await page.close() }
  }
  const timeline = await open('light')
  try {
    await timeline.locator('.wb-tl-clip[aria-label*="实时标题"]').click()
    await timeline.getByRole('button', { name: 'AI 修改此段' }).click()
    const note = timeline.getByRole('textbox', { name:'修改要求' })
    await note.fill('标题晚点出现')
    const sent = timeline.waitForResponse(res => res.url().endsWith('/creation-jobs') && res.request().method() === 'POST')
    await note.press('Enter')
    await sent
    assert.equal(jobs.length, 2)
    assert.equal(jobs[1].baseVersion, 0)
    assert.equal(jobs[1].sourceHash, sourceHash)
    assert.equal(jobs[1].scope.kind, 'trackClip')
    assert.equal(jobs[1].scope.clip.origin, 'live')
    assert.equal(jobs[1].scope.clip.clipName, '实时标题')
    assert.match(jobs[1].scope.clip.clipId, /^seq:/)
  } catch (error) {
    console.log(errors, (await timeline.locator('body').innerText()).slice(-550))
    throw error
  } finally { await timeline.close() }
  assert.deepEqual(errors, [])
} finally { await browser.close() }
