/** 在 Chromium 的生产构建里复核成员工作室。受控回执，不连接用户项目或外部引擎。 */
import assert from 'node:assert/strict'
import { browser, fixture, errors, capture } from './workbench-fixture.mjs'

const roles = [['script','小羽'],['polish','阿墨'],['visual','小帧'],['subtitle','小字'],['review','白白'],['architect','析木']]
const members = roles.map(([id, name]) => ({ id, botId: id, name, role: id, instruction: '' }))
const at = Date.now()
const body = ['## 海岸线的清晨','以潮声开场，用三张实景素材串联从出发到抵达的旅程。','',
  '| 镜号 | 画面安排 | 口播 | 时长 |','| --- | --- | --- | --- |',
  ...Array.from({ length: 90 }, (_, i) => '| ' + (i+1) + ' | ' + ['晨光落在近岸的浪花上，镜头缓慢推近。','从防波堤望向海面，叠入标题。','俯拍栈道，人物从画面左侧走入。'][i%3] +
    ' | ' + ['在潮水退去前，我们先出发。','天色渐亮，海风吹向远方。','下一站，会是哪一片海？'][i%3] + ' | 3 秒 |')].join('\n')
const task = { taskId:'plan', botId:'script', botName:'小羽', projectId:'coast', sessionId:'wave', requestId:'round',
  capability:'script.outline.v1', state:'reviewed', summary:'分镜已交付，可以继续润色口播。', copy:body,
  startedAt:at-80500, updatedAt:new Date(at).toISOString(), elapsedMs:80500, model:'gpt-5.5', engine:'codex' }
const groups = ['scene','text','shape','media','background','audio']
const rolesByCategory = Object.fromEntries(groups.map(c => [c,c === 'text' ? 'subtitle' : 'visual']))
const presets = { revision: 0, items:['产品宣传','知识口播','双语短剧'].map((name,i)=>({name, roles:rolesByCategory, mode:'review', maxChars:14+i})) }
let page
try {
  for (const theme of ['light','dark','tactile']) {
    const roster = { members, bindings:[{ trackId:'captions', botId:'subtitle', mode:'review', maxChars:14 }],
      helpers:[{ botId:'subtitle', name:'双语字幕节奏检查', skillId:'captions', packageId:'subtitle-kit', revision:3 }] }
    const writes = []
    let empty = false
    let catalog = { revision: 1, members }
    page = await fixture(theme, false, async ({ path, request, reply, route }) => {
      if (path.endsWith('/models')) await reply({ items:[{ id:'gpt-5.5',label:'GPT-5.5',isDefault:true,reasoningEfforts:['low','high'],defaultReasoningEffort:'high' }] })
      else if (path === '/projects' && empty) await reply({ items: [] })
      else if (path === '/bot-members') await reply(catalog)
      else if (path === '/bot-members/sync') {
        const args = request.postDataJSON()
        catalog = { revision:catalog.revision+1, members:args.members.map(m => ({ ...m, recipe:args.recipes[m.id] })) }
        await reply({ saved:true, revision:catalog.revision })
      } else if (path === '/bot-members/presets') await reply(presets)
      else if (path === '/bot-members/trial') {
        writes.push(request.postDataJSON())
        await reply({ engine:'codex',model:'gpt-5.5',elapsedMs:2320,text:'潮水刚刚退去，\n我们就迎着晨光出发。' })
      } else if (path.endsWith('/source/state')) await reply({ sourceHash:'v1',artifactPath:'renders/v1.mp4',version:1 })
      else if (path.endsWith('/timeline')) await reply({ schemaVersion:2, sourceHash:'v1', fps:25, durationSeconds:12,
        tracks:[{ id:'captions', name:'文字 · 主字幕', clips:[{ id:'1', name:'主字幕', start:0,duration:12,kind:'text' }] },
          { id:'brand', name:'品牌画面', clips:[{ id:'2', name:'品牌', start:1,duration:10,kind:'image' }] }] })
      else if (path.endsWith('/bot-tasks/stream')) await route.fulfill({ contentType:'text/event-stream',
        body:'event: bot_task.snapshot\ndata: '+JSON.stringify({ roster, items:[] })+'\n\n' })
      else if (path.endsWith('/bot-tasks')) await reply({ roster,items:[] })
      else if (path.endsWith('/bot-tasks/crew')) await reply(roster)
      else if (path.endsWith('/bot-tasks/helpers')) { writes.push(request.postDataJSON()); roster.helpers=[]; await reply(roster) }
      else if (path.endsWith('/bot-tasks/bindings/free')) {
        writes.push(request.postDataJSON())
        roster.bindings.push(...writes.at(-1))
        await reply({ ...roster,assigned:1 })
      } else if (path === '/skills') await reply([{ name:'双语字幕编排', id:'captions', enabled:true, packageId:'subtitle-kit', source:'studio/subtitle-kit' }])
      else if (path === '/skill-packages') await reply([{ id:'subtitle-kit', owner:'studio', repo:'subtitle-kit',commitSha:'de872bc3894',importedAt:new Date(at).toISOString() }])
      else if (path.endsWith('/captions/integration')) await reply({ source:{packageId:'subtitle-kit'},skillId:'captions',revision:3, executionReady:true, checkedAt:new Date(at).toISOString(),
        spec:{ steps:[{}, {}, {}], overview:'读取带时间码的字幕，检查中英文断行与画面停留时间，整理可供复核的对照表。' } })
      else return false
      return true
    },'bots')
    await page.addInitScript(() => {
      if (window !== window.top) return
      const http = window.fetch
      window.fetch = (url, opts) => {
        if (!String(url.url || url).endsWith('/bot-tasks/stream')) return http(url, opts)
        const stream = new ReadableStream({ async start(controller) {
          window.publishCrew = (data, event = 'bot_task.snapshot') => controller.enqueue(new TextEncoder().encode('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n'))
          const initial = await http(String(url.url || url).slice(0, -7))
          window.publishCrew(await initial.json())
          opts?.signal?.addEventListener('abort', () => { if (controller.desiredSize !== null && controller.desiredSize > 0) controller.close() })
        } })
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
      }
    })
    await page.reload()
    page.setDefaultTimeout(10000)
    const button = name => page.getByRole('button',{ name,exact:true }).first()
    const person = name => page.locator('[data-person="'+name+'"]')
    const shoot = async name => {
      for (const width of [1440,1100,760]) {
        await page.setViewportSize({ width, height:900 })
        await page.mouse.move(1,1)
        await page.waitForTimeout(210)
        const overflow = await page.evaluate(() => [...document.querySelectorAll('.bt-stage,.bt-thread,.bt-sheet-body,.bt-workspace-bar,.bt-convo,.bt-desk,.bt-roster,.bt-convo-bar,.bt-presets,.bt-crew-card,.bt-global-head')]
          .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2).map(el=>[el.className,el.clientWidth,el.scrollWidth]))
        await capture(page,theme+'-'+name+'-'+width)
        assert.deepEqual(overflow, [], name+' '+width+': '+JSON.stringify(overflow))
      }
      await page.setViewportSize({ width:1440,height:900 })
    }
    const openMembers = () => page.locator('.bt-task-trigger').first().click()
    await page.locator('.bt-welcome').waitFor()
    await page.waitForFunction(() => !!window.publishCrew)
    await page.getByText('给我一个想法，我来安排分镜、旁白和节奏。', { exact:true }).waitFor()
    assert.equal(await page.locator('.bt-roster,.bt-filter,.bt-entry-mode').count(), 0)
    assert.equal(await page.locator('.bt-welcome .bt-option').count(),3)
    assert.equal(await page.locator('.bt-brief-tools .wc-model-trigger').count(),1)
    await shoot('00-welcome')
    await page.setViewportSize({ width:1460, height:795 })
    await page.waitForTimeout(300)
    if (process.env.UI_SHOTS) await page.locator('.bt-studio').screenshot({ path:process.env.UI_SHOTS+'/'+theme+'-reference.png' })
    await page.setViewportSize({ width:1440,height:900 })
    await page.locator('.bt-brief-tools .wc-model-trigger').click()
    await page.getByText('跟随全局选择',{ exact:true }).waitFor()
    await page.keyboard.press('Escape')
    await openMembers()
    await person('script').waitFor()
    await shoot('07-members')
    await page.keyboard.press('Escape')
    await page.evaluate(data => window.publishCrew(data), { roster,items:[task] })
    await page.locator('[data-task-id="plan"]').waitFor()
    await page.locator('.bt-copy-body').getByText('海岸线的清晨',{exact:true}).waitFor()
    await page.evaluate(data => window.publishCrew(data), { roster, items:[{ ...task,state:'running',phase:'正在拟定分镜', copy:undefined }] })
    await page.getByText(/正在拟定分镜/).first().waitFor()
    await page.evaluate(() => window.publishCrew({ taskId:'plan',text:'流式首段已到达' },'bot_task.preview'))
    await page.getByText(/流式首段已到达/).first().waitFor()
    await page.evaluate(data => window.publishCrew(data), { roster, items:[task] })
    await page.locator('.bt-copy-body').waitFor()
    await shoot('01-delivery')
    const tab = name => page.getByRole('tab', { name, exact:true })
    await tab('已采用').click()
    await page.locator('.bt-no-delivery').waitFor()
    await tab('工作台派遣').click()
    await page.locator('[data-task-id="plan"]').waitFor()
    await tab('全部').click()
    const direct = page.locator('.bt-studio-input textarea')
    await direct.fill('把口播节奏再放慢一点')
    await tab('按表单派单').click()
    const form = page.locator('.bt-main-input')
    await form.fill('另存一份风景分镜')
    await tab('直接聊').click()
    assert.equal(await direct.inputValue(), '把口播节奏再放慢一点')
    await tab('按表单派单').click()
    assert.equal(await form.inputValue(), '另存一份风景分镜')
    await tab('直接聊').click()
    await page.locator('.bt-delivery-copy button').last().click()
    assert.equal(await page.locator('.bt-copy-body tbody tr').count(),90)
    await page.locator('.bt-delivery-copy button').last().click()
    await openMembers()
    await button('新建成员').focus()
    await page.keyboard.press('Tab')
    assert(await person('script').evaluate(el => el === document.activeElement))
    await page.keyboard.press('ArrowDown')
    assert(await person('polish').evaluate(el => el===document.activeElement))
    await person('subtitle').click()
    await button('资料与配置').click()
    assert.doesNotMatch(await page.locator('.bt-side').innerText(), /什么时候做|规划中/)
    await button('连接与技能').click()
    await page.getByText('文字 · 主字幕',{ exact:true }).waitFor()
    await shoot('02-connections')
    await button('卸载').click()
    await page.getByText('当前项目暂无辅助技能').waitFor()
    assert.deepEqual(writes.at(-1), { botId:'subtitle',skillId:'captions',revision:3,remove:true })
    await button('快速试跑').click()
    await page.getByLabel('试跑样本').fill('清晨，潮水退去，我们出发。')
    await button('试跑一次').click()
    await page.getByText(/我们就迎着晨光出发/).waitFor()
    assert.equal(writes.at(-1).name,'小字')
    await shoot('03-trial')
    await page.keyboard.press('Escape')
    await page.locator('.bt-side').waitFor({ state:'hidden' })
    await openMembers()
    await person('architect').click()
    await page.getByText('双语字幕编排',{ exact:true }).waitFor()
    await shoot('04-architect')
    await openMembers()
    await button('班底方案').click()
    await button('应用到 1 条空闲轨道').waitFor()
    await shoot('05-presets')
    await button('应用到 1 条空闲轨道').click()
    await page.getByText(/已连接 1 条轨道，原有/).waitFor()
    assert.equal(writes.at(-1)[0].trackId,'brand')
    await page.keyboard.press('Escape')
    empty = true
    await page.reload()
    await page.getByText('全局班底',{exact:true}).waitFor()
    await shoot('06-global')
    await openMembers()
    await person('architect').click()
    await button('资料与配置').click()
    await page.locator('.bt-sheet').waitFor()
    await button('收起资料卡').click()
    await openMembers()
    await button('新建成员').click()
    await page.getByText('自己定义一个',{exact:true}).click()
    await page.locator('input[id$="bt-p-name"]').fill('全局试用编导')
    await page.waitForTimeout(600)
    assert(catalog.members.some(m=>m.name==='全局试用编导'))
    await page.close()
    console.log(theme, '1440/1100/760 已通过')
  }
  assert.deepEqual(errors,[])
} catch (error) {
  if (page && !page.isClosed()) {
    console.error(errors, (await page.locator('body').innerText()).slice(-480))
    await capture(page,'failure')
  }
  throw error
} finally { await browser.close() }
