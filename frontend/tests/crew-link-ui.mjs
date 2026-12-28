/** 在生产构建中点击真实控件，使用隔离的预览协议、名册、任务和试渲回执。 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { browser, fixture, errors, capture } from './workbench-fixture.mjs'

const sourceHash = 'files=3;sha256=' + 'a'.repeat(64)
const composition = { id: 'Main', width: 640, height: 360, fps: 12, durationInFrames: 48 }
const film = { kind: 'project-render', compositionId: composition.id, sourceHash, sourceSnapshot: 'snap-1', output: composition }
const artifactPath = 'renders/v1.mp4'
const movie = await readFile('public/fx-style-previews/swiss-motion.mp4')
const builtins = [
  ['subtitle', '小字', 'subtitle.reflow.v1'], ['review', '白白', 'render.repair.v1'], ['visual', '小帧', 'asset.repair.v1'],
  ['script', '小羽', 'script.outline.v1'], ['polish', '阿墨', 'copy.polish.v1'],
].map(([role, name, capability]) => ({ botId: role, name, role, capability }))
const sequences = ['场景 · 主画面', '场景 · 片尾', '音频 · 配乐', '音频 · 旁白'].map((name, i) => ({
  id: 'seq' + i, name, from: i % 2 * 12, duration: 36, type: i < 2 ? 'Sequence' : 'audio', parent: null,
  fmNativeTrack: { name, id: 'lane' + i },
}))
const layers = ['片头字幕', '主标题', '副标题', '日期', '圆形', '色块', '标记', '底色', '底纹', '渐变'].map((name, i) => ({
  name, text: name, src: 'src/Title.tsx:' + (i + 1) + ':1', key: 'item' + i, kind: i < 4 ? 'text' : 'shape',
  full: i >= 7, ranges: [[i, 44]],
}))
const now = new Date().toISOString()
let activePage
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const snapshot = { items: [], roster: { members: [...builtins], bindings: [], detached: [] } }
    const writes = []
    let preview = ''
    const page = activePage = await fixture(theme, true, async ({ path, request, reply, route }) => {
      const post = request.method() === 'POST'
      const body = post && request.postData() ? request.postDataJSON() : null
      if (path === '/skill-packages' || path === '/skills') await reply([])
      else if (path.endsWith('/scene')) await reply({ projectId: 'coast', initialized: true, version: 1, film, artifactPath })
      else if (path.endsWith('/scene/versions')) await reply({ items: [{ version: 1, createdAt: now, source: 'create', artifactPath, film }] })
      else if (path.endsWith('/source/state')) await reply({ projectId: 'coast', version: 1, dirty: true, status: 'dirty', sourceHash, artifactPath, operationBusy: false })
      else if (path.endsWith('/live-preview')) await reply({ url: 'http://localhost:5188/' })
      else if (path.endsWith('/artifacts/content')) await route.fulfill({ contentType: 'video/mp4', body: movie })
      else if (path.endsWith('/workflow/film')) await reply({ ready: true })
      else if (path.endsWith('/workflow')) await reply({ initialized: true, toolAvailable: true })
      else if (path.endsWith('/workflow/preview-image-capability')) await reply({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
      else if (path.endsWith('/messages') && post) await reply({ id: 'delegate', role: 'user', sessionId: 'wave', projectId: 'coast', ...body })
      else if (path === '/bot-members/sync') {
        snapshot.roster.members = [...builtins, ...body.members.filter(m => m.id.startsWith('member-')).map(m => ({
          ...m, botId: m.id, capability: builtins.find(b => b.role === m.role).capability,
        }))]
        await reply({ saved: true, revision: 2 })
      } else if (path.endsWith('/previews')) await reply([{ frame: 10, jpeg: preview }])
      else if (path.includes('/bot-tasks') && post) {
        writes.push(body)
        if (path.endsWith('/bindings')) snapshot.roster.bindings = [body]
        else if (path.endsWith('/bindings/disconnect')) {
          snapshot.roster.bindings = []
          snapshot.roster.detached.push(...body.taskIds)
        } else if (path.endsWith('/bot-tasks')) {
          const member = snapshot.roster.members.find(m => m.botId === body.botId)
          snapshot.items = [{ ...member, ...body, botName: member.name, sourceHash, taskId: 'run-' + writes.length, projectId: 'coast',
            sessionId: body.sessionId || 'crew-coast', requestId: body.key, updatedAt: now, state: 'running', summary: '正在核对字幕时间码' }]
        } else throw new Error('未预期的操作 ' + path)
        await page.evaluate(data => window.publishCrew(data), snapshot)
        await reply(path.endsWith('/bot-tasks') ? snapshot.items[0] : snapshot.roster)
      } else if (path.endsWith('/bot-tasks')) await reply(snapshot)
      else return false
      return true
    })
    page.setDefaultTimeout(8000)
    await page.setViewportSize({ width: 1520, height: 1000 })
    await page.route('http://localhost:5188/**', async route => {
      if (route.request().url().endsWith('/frame.mp4')) return route.fulfill({ contentType: 'video/mp4', body: movie })
      await route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<style>body{margin:0}video{width:100%;height:100%;object-fit:contain}</style>
        <video muted preload="auto" src="/frame.mp4#t=1"></video><script>
        const report = event => parent.postMessage({ fm: 'live', ...event }, '*')
        setTimeout(() => {
          report({ type: 'ready', composition: ${JSON.stringify(composition)}, frame: 12 })
          report({ type: 'tracks', sequences: ${JSON.stringify(sequences)} })
          report({ type: 'layers', items: ${JSON.stringify(layers)}, step: 1, fps: 12 })
        }, 100)
        window.addEventListener('message', ({data}) => { if (data.type === 'seek') report({ type: 'frame', frame: data.frame }) })
      </script>` })
    })
    await page.addInitScript(() => {
      if (window !== window.top) return
      const http = window.fetch
      window.fetch = (url, opts) => {
        if (!String(url.url || url).endsWith('/bot-tasks/stream')) return http(url, opts)
        const stream = new ReadableStream({ async start(controller) {
          window.publishCrew = data => controller.enqueue(new TextEncoder().encode('event: bot_task.snapshot\ndata: ' + JSON.stringify(data) + '\n\n'))
          const initial = await http(String(url.url || url).slice(0, -7))
          window.publishCrew(await initial.json())
          opts?.signal?.addEventListener('abort', () => { if (controller.desiredSize !== null && controller.desiredSize > 0) controller.close() })
        } })
        return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
      }
    })
    const shot = async name => {
      await page.mouse.move(700, 360)
      await page.waitForTimeout(350)
      await capture(page, theme + '-' + name)
    }
    const initialUrl = page.url()
    const textGroup = page.locator('.wb-tl-group[data-cat="text"]')
    const head = textGroup.locator('.wb-tl-group-label')
    const link = head.locator('.bt-crew-trigger')
    const panel = page.locator('.bt-crew-panel')
    const button = name => page.getByRole('button', { name, exact: true })
    await page.reload()
    await head.waitFor()
    await page.waitForFunction(() => !!window.publishCrew)
    assert.equal(await page.locator('.production-strip').count(), 0)
    assert.equal(await page.locator('[class*="wb-tl-"] .bt-member-face').count(), 0)
    assert.ok(await page.locator('.wb-tl-group-label .wb-tl-gutter-icon').count() >= 5)
    await shot('01-idle')
    preview = (await page.locator('iframe[src*="5188"]').first().screenshot({ type: 'jpeg', quality: 65 })).toString('base64')
    if (await button('展开文字').isVisible()) await button('展开文字').click()
    await head.hover()
    await link.click()
    await panel.getByRole('button', { name: '连接 Bot' }).click()
    await head.locator('[data-link="idle"]').waitFor()
    assert.equal(writes.at(-1).botId, 'subtitle')
    const trackId = writes.at(-1).trackId
    assert.ok(trackId)
    if (await panel.isVisible()) await page.mouse.click(1300, 380)
    await head.locator('.bt-member-face').waitFor()
    assert.equal(await link.locator('.wb-tl-gutter-icon').count(), 1)
    assert.equal(await link.locator('.bt-link-symbol').count(), 1)
    assert.equal(await link.locator('.bt-member-face').evaluate(e => e.offsetWidth), 20)
    await shot('02-bound')
    await link.click()
    await panel.getByText('配置此成员').click()
    await page.getByRole('complementary', { name: '小字 · 编辑资料' }).waitFor()
    await button('连接与技能').click()
    await button('去工作台定位').click()
    await head.locator('[data-link="idle"]').waitFor()
    await page.locator('.wb-tl-group[data-cat="text"] .wb-tl-lane-row').first().waitFor()
    await button('收起文字').click()
    await textGroup.locator('.bt-linked-count').waitFor()
    assert.equal(await textGroup.locator('.bt-member-face').count(), 0)
    await textGroup.locator('.bt-linked-count').click()
    await link.click()
    await panel.getByRole('button', { name: '委托小字' }).click()
    await head.locator('[data-link="running"]').waitFor()
    await page.mouse.click(1300, 380)
    assert.equal(await page.locator('.bt-project-trigger .bt-member-face').count(), 1)
    await shot('03-running')
    const delivery = { ...snapshot.items[0], state: 'delivered', previewCount: 1, summary: '已保留原文和时间码，调整了字幕断行。',
      diff: [{ time: 1, before: '清晨的海风轻轻吹过', after: '清晨的海风\n轻轻吹过' }] }
    snapshot.items = [delivery]
    await page.evaluate(s => window.publishCrew(s), snapshot)
    await head.locator('[data-link="waiting"]').click()
    await panel.getByText('对照断行').click()
    await panel.getByText('查看试渲画面').click()
    await panel.locator('img[alt*="试渲"]').waitFor()
    await panel.getByText('采用到工作稿').waitFor()
    await shot('04-diff')
    await panel.getByText('在 Bot 页查看').click()
    const record = page.locator('[data-task-id="' + delivery.taskId + '"]')
    await record.getByText('对照断行').waitFor()
    await record.getByText('回到工作台').click()
    await head.locator('[data-link="waiting"]').click()
    await panel.getByText('断开连接').click()
    await panel.waitFor({ state: 'hidden' })
    await page.mouse.move(600, 360)
    assert.deepEqual(writes.at(-1), { trackId, botId: 'subtitle', taskIds: [delivery.taskId] })
    assert.equal(await head.locator('.bt-member-face').count(), 0)
    assert.equal(await head.locator('.wb-tl-gutter-icon').count(), 1)
    await shot('05-disconnected')
    assert.equal(await link.evaluate(e => getComputedStyle(e).opacity), '0')
    assert.equal(await page.locator('.wb-tl-film-gutter .bt-crew-trigger').count(), 0)
    await textGroup.locator('.wb-tl-group-lane [aria-label*="片头字幕"]').first().click()
    const editor = page.locator('textarea.composer-textarea')
    await editor.fill('@小')
    await page.locator('.bt-mention').getByText('小字', { exact: true }).click()
    assert.equal(await editor.inputValue(), '')
    await editor.fill('调整字幕断行')
    await button('取消指定成员').waitFor()
    await shot('09-mention')
    await editor.press('Enter')
    await head.locator('[data-link="running"]').waitFor()
    const mentioned = writes.at(-1)
    assert.equal(mentioned.mentionedBotId, 'subtitle')
    assert.equal(mentioned.text, '调整字幕断行')
    assert.equal(mentioned.trackId, trackId)
    assert.ok(mentioned.selection.clipId)
    assert.deepEqual(mentioned.selection.timeRange, { startMs: 0, endMs: 3667 })
    assert.equal(mentioned.sessionId, 'wave')
    assert.ok(mentioned.userMessageId)
    await shot('10-mention-running')
    snapshot.items = [{ ...snapshot.items[0], state: 'applied' }]
    await page.evaluate(s => window.publishCrew(s), snapshot)
    await head.locator('[data-link]').waitFor({ state: 'hidden' })
    assert.equal(await head.locator('.bt-member-face').count(), 0)
    await page.locator('.bt-project-trigger').click()
    await button('管理 Bot 成员').click()
    await page.locator('.bt-task-trigger').first().click()
    await page.locator('[data-person="architect"]').click()
    await page.getByText('析木 · 技能架构师', { exact: true }).first().waitFor()
    await page.getByText(/已委托小字/).first().waitFor({ state: 'hidden' })
    await shot('06-architect')
    await page.locator('.bt-task-trigger').first().click()
    await button('新建成员').click()
    await page.getByText('自己定义一个').click()
    const saved = page.waitForRequest(r => r.url().endsWith('/bot-members/sync') && r.postData()?.includes('海风编辑'))
    await page.locator('input[id$="bt-p-name"]').fill('海风编辑')
    await saved
    await shot('07-new-member')
    await page.goto(initialUrl)
    await head.waitFor()
    if (await button('展开文字').isVisible()) await button('展开文字').click()
    await head.hover()
    await link.click()
    await panel.getByLabel('选择轨道成员').click()
    await page.getByText('海风编辑', { exact: true }).last().click()
    await panel.getByRole('button', { name: '连接 Bot' }).click()
    await head.locator('[data-link="idle"]').waitFor()
    assert.equal(writes.at(-1).botId, snapshot.roster.members.find(m => m.name === '海风编辑').botId)
    await shot('08-custom-linked')
    await page.close()
    console.log(theme, '空闲、绑定、运行、确认、试渲、断开、析木与自定义成员已通过')
  }
  assert.deepEqual(errors, [])
} catch (cause) {
  if (activePage && !activePage.isClosed()) {
    console.error(errors, await activePage.locator('body').innerText().then(s => s.slice(-650)))
    await capture(activePage, 'failure')
  }
  throw cause
} finally { await browser.close() }
