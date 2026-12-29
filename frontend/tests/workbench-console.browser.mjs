/** npm run build 后执行。真实 Chromium，项目、工作流、任务流与本机稿件全部隔离。 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { browser, capture, errors, fixture, project } from './workbench-fixture.mjs'

const image = await readFile(new URL('../public/assets/brand/fengmotion-logo.png', import.meta.url))
const film = await readFile(new URL('../public/media/clips/c7.mp4', import.meta.url))
const audio = Buffer.alloc(8044, 128)
audio.write('RIFF')
audio.writeUInt32LE(audio.length - 8, 4)
audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20)
audio.writeUInt16LE(1, 22)
audio.writeUInt32LE(8000, 24)
audio.writeUInt32LE(8000, 28)
audio.writeUInt16LE(1, 32)
audio.writeUInt16LE(8, 34)
audio.write('data', 36)
audio.writeUInt32LE(8000, 40)

const projectId = project.id
const sessionId = 'wave'
const now = Date.now()
const at = min => new Date(now - min * 60000).toISOString()
const source = 'src/scenes/Intro.tsx'
const capturePath = 'public/environments/sunrise.png'
const story = '# 海岸线的清晨\n\n第一幕，潮水退去。\n\n第二幕，海风穿过栈道。'
const prompt = '保留清晨的海浪声，用三段镜头讲述一次海边旅行。'
const content = [
  ['storyboard.md', 'document', 'text/markdown', story],
  [source, 'code', 'text/plain', 'export const title = "清晨"\nexport const fps = 30'],
  [capturePath, 'image', 'image/png', image],
  ['audio/waves.wav', 'audio', 'audio/wav', audio],
  ['renders/v1.mp4', 'video', 'video/mp4', film],
  ['delivery.zip', 'file', 'application/octet-stream', 'binary'],
  ['notes/long.txt', 'document', 'text/plain', 'x'.repeat(512 * 1024 + 1)],
]
const files = content.map(([path, kind, , data], i) => ({
  path, kind, name: path.split('/').pop(), modifiedAt: at(i + 1), sizeBytes: Buffer.byteLength(data),
}))
const members = [['review', '白白', 'render.repair.v1'], ['script', '小羽', 'script.outline.v1'],
  ['subtitle', '小字', 'subtitle.reflow.v1'], ['visual', '小帧', 'asset.repair.v1']]
  .map(([id, name, capability]) => ({ id, botId: id, name, capability, role: id, instruction: '' }))
const crew = { roster: { members, bindings: [] }, items: [{ ...members[2], botName: '小字', taskId: 'subtitle-check',
  projectId, sessionId, requestId: 'subtitles', updatedAt: at(3), state: 'awaiting_info', summary: '请选择字幕轨道。',
  choices: ['captions/main.json', 'captions/en.srt'], field: 'track' }] }
const script = { id: 'builtin-script', name: '小羽', templateId: 'script', description: '分镜脚本', icon: 'fileText',
  tone: 1, inputs: [], instruction: '完成分镜', engine: null, skill: '', outputMode: 'draft', projectId,
  threads: { [projectId]: 'bot-chat' }, createdAt: at(20), updatedAt: at(5) }
const botRun = { id: 'script-run', botId: script.id, projectId, sessionId: 'bot-chat', userMessageId: 'bot-question',
  inputs: {}, prompt: '构思片头', userText: '构思片头', engine: null, outputMode: 'draft', state: 'completed', phase: null,
  reply: '| 镜号 | 画面 | 口播 | 时长 |\n|---|---|---|---|\n|1|潮水退去|在日出前出发。|3 秒|', error: null, startedAt: at(8), finishedAt: at(7) }
const store = { schemaVersion: 1, bots: [script], runs: [botRun], adoptions: [
  { id: 'accepted', projectId, botId: script.id, runId: botRun.id, heading: '清晨出发 · 分镜稿', adoptedAt: at(6) },
] }
const workflow = { id: 'seaside', projectId, name: '海岸短片', path: 'prompt-first', schemaVersion: 2, revision: 1,
  sourceSkillId: 'coast-film', sourceIntegrationRevision: 3, sourceGraphMode: 'steps-v1', definitionKind: 'skill-reference',
  description: '', createdAt: at(21), updatedAt: at(1), nodes: [], edges: [] }
const binding = { workflowId: workflow.id, workflowName: workflow.name, skillId: workflow.sourceSkillId,
  name: '旅行短片制作', available: true, integrationRevision: 3 }
const step = { requestId: null, outputs: [], artifacts: [], sourceRef: '', message: null, instruction: '以海岸为主题。' }
const steps = [
  { ...step, id: 'story', title: '分镜脚本', status: 'completed', artifacts: [{ path: 'storyboard.md', sha256: 'abcd', sizeBytes: Buffer.byteLength(story) }] },
  { ...step, id: 'audio', title: '声音设计', status: 'needs_input', message: '海浪声要保留多久？' },
]
const run = { id: 'run-coast', projectId, workflowId: workflow.id, workflowName: workflow.name, status: 'completed',
  startedAt: at(9), finishedAt: at(8), revision: 1, nodeStatus: {}, task: { id: 'wf-task', status: 'completed', projectId },
  artifacts: [], changes: null, events: [], demo: false, executionMode: 'project' }
const version = { version: 1, source: 'create', createdAt: at(12), prompt, artifactPath: 'renders/v1.mp4',
  film: { kind: 'project-render', compositionId: 'Main', sourceSnapshot: 'v1', sourceHash: 'first',
    output: { width: 1280, height: 720, fps: 30, durationInFrames: 180 } } }
const messages = [
  { id: 'one', role: 'user', text: prompt, createdAt: at(14) },
  { id: 'reel', role: 'assistant', taskId: 'one', text: '第一版已出片。', createdAt: at(12),
    render: { state: 'rendered', version: 1, requestId: 'film', artifactPath: version.artifactPath } },
  { id: 'two', role: 'user', text: '让片头字幕慢一点出现。', createdAt: at(4) },
  { id: 'edit', role: 'assistant', taskId: 'two', createdAt: at(2),
    text: '已放慢 `scenes/Intro.tsx` 中的字幕淡入，保留海浪声。\n\n参考 `missing.md`。',
    toolCalls: [{ id: 'tool1', name: 'read', isError: true, arguments: '{}', result: '文件已移动' },
      { id: 'tool2', name: 'write', arguments: JSON.stringify({ file_path: source, content: 'export const fps = 30' }), result: 'ok' }],
    deliverables: [{ path: 'storyboard.md', description: '分镜脚本' }], diagnostics: [{ kind: 'compaction' }],
    render: { state: 'edited', requestId: 'edit', elapsedMs: 43000 } },
].map(m => ({ ...m, projectId, sessionId }))
const jobs = [{ requestId: 'film', projectId, sessionId, userMessageId: 'one', createdAt: at(14), updatedAt: at(12),
  state: 'rendered', result: { version: 1, artifactPath: version.artifactPath, reply: messages[1].text } },
{ requestId: 'edit', projectId, sessionId, userMessageId: 'two', createdAt: at(4), updatedAt: at(2), state: 'edited', result: { reply: messages[3].text } }]
let canRender = false
let fileState = 'ready'
const writes = []
async function override({ path, route, request, reply }) {
  const params = new URL(request.url()).searchParams
  const respond = (contentType, body) => route.fulfill({ contentType, body })
  if (request.method() !== 'GET') writes.push(path)
  if (path === '/skills' || path === '/skill-packages') await reply([])
  else if (path === '/bot-members') await reply({ revision: 1, members })
  else if (path.endsWith('/bot-tasks') || path.endsWith('/bot-tasks/crew')) await reply(path.endsWith('/crew') ? crew.roster : crew)
  else if (path.endsWith('/messages')) await reply({ items: messages })
  else if (path.endsWith('/local-documents')) await reply([['workflow', workflow], ['workflow-run', run]].map(([namespace, data]) =>
    ({ namespace, projectId, id: data.id, revision: 1, data, deleted: false })))
  else if (path.endsWith('/workflow-binding')) await reply(binding)
  else if (path.endsWith('/skill-workflow')) await reply({ ...binding, projectId, revision: 3, canRender, steps: canRender ? steps.map(s => ({ ...s, status: 'completed' })) : steps })
  else if (path.endsWith('/integration/revisions/3')) await reply({ skillId: binding.skillId, revision: 3, spec: { purpose: 'video', steps, inputs: [], requirements: [] }, checks: [] })
  else if (path.endsWith('/skill-workflow/artifacts')) await respond('text/plain', story)
  else if (path.endsWith('/workflow/drafts/decisions')) await reply({ exists: true, content: '只在片尾加音乐。' })
  else if (path.endsWith('/workflow')) await reply({ initialized: true, originalIntegrity: 'suspect', originalIntegrityReasons: ['请核对原文。'] })
  else if (path.endsWith('/workflow/film')) await reply({ projectId, ready: true, entry: source, compositionId: 'Main', sourceFiles: [source] })
  else if (path.endsWith('/scene/versions')) await reply({ items: [version] })
  else if (path.endsWith('/scene')) await reply({ ...version, projectId, initialized: true })
  else if (path.endsWith('/source/state')) await reply({ projectId, sourceHash: 'draft', renderedSourceHash: 'first', version: 1,
    dirty: true, operationBusy: false, artifactPath: version.artifactPath, status: 'dirty' })
  else if (path.endsWith('/creation-jobs')) await reply(jobs)
  else if (path.endsWith('/production/extract')) await reply({ brief: prompt, roles: [], slots: ['海岸素材'] })
  else if (path.endsWith('/render-jobs') && request.method() === 'POST') {
    const { requestId, sourceHash } = request.postDataJSON()
    await reply({ projectId, requestId, state: 'rendered', result: { version: 2, sourceHash, artifactPath: 'renders/v2.mp4' } })
  } else if (path.endsWith('/render-jobs')) await reply([{ requestId: 'render', state: 'rendered', createdAt: at(11), result: { version: 1 } }])
  else if (path.endsWith('/checkpoints/checkpoint/diff')) await reply({ checkpointId: 'checkpoint', prompt: messages[2].text,
    createdAt: at(2), files: [{ path: source, status: 'modified', binary: false, addedLines: 3, deletedLines: 1, patch: '+export const fps = 30' }] })
  else if (path.endsWith('/checkpoints')) await reply({ projectId, items: [{ id: 'checkpoint', requestId: 'edit', sessionId,
    createdAt: at(2), prompt: messages[2].text, files: [{ path: source, addedLines: 3, deletedLines: 1 }] }] })
  else if (path.endsWith('/environments')) await reply({ items: [{ id: 'ui', name: '旅行手册', kind: 'product-ui', fileCount: 6,
    assets: [], warnings: [], designTokens: [], includePaths: [], liveCaptures: [{ id: 'sun', imageStaticPath: 'environments/sunrise.png', label: '首页' }] }] })
  else if (path.endsWith('/artifacts')) {
    if (fileState === 'error') await respond('application/json', '{')
    else await reply({ items: fileState === 'empty' ? [] : files })
  } else if (path.includes('poster')) await respond('image/png', image)
  else if (path.endsWith('/artifacts/content')) {
    const target = params.get('path')
    const item = content.find(([name]) => name === target)
    if (item) await respond(item[2], item[3])
    else await respond('text/plain', target === 'prompt.original.md' ? prompt : '')
  } else return false
  return true
}

async function setup(page) {
  page.setDefaultTimeout(20000)
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()) })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(({ store, crew }) => {
    localStorage.setItem('fengmotion:bots:v1', JSON.stringify(store))
    const http = window.fetch
    window.fetch = (url, opts) => {
      if (!String(url.url || url).endsWith('/bot-tasks/stream')) return http(url, opts)
      const stream = new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('event: bot_task.snapshot\ndata: ' + JSON.stringify(crew) + '\n\n'))
        opts?.signal?.addEventListener('abort', () => controller.close())
      } })
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  }, { store, crew })
}

let page
const tab = name => page.getByRole('tab', { name, exact: true })
const btn = (name, root = page) => root.getByRole('button', { name, exact: typeof name === 'string' })
const sheet = () => page.locator('.wb-creator-sheet')
const list = () => page.locator('.wb-files')
const input = () => page.locator('.wc-text')
const inspect = async name => {
  await page.mouse.move(2, 2)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(180)
  const geometry = await page.evaluate(() => {
    const selectors = ['html', 'body', '#wb-console', '.wb-console-tabs', '.wb-console-tablist', '.wb-console-tab',
      '.wb-chat-anchors', '.open-workbench-messages', '.wb-thread-col', '.wb-round-result', '.wb-side-page',
      '.ckp-panel', '.ckp-row-head', '.ckp-file-head', '.ckp-patch',
      '.wb-files-head', '.wb-files-list', '.wb-sheet-body', '.wb-filter-row', '.wb-history-heading', '.wb-files-tools', '.wb-current-draft', '.wb-version-row']
    return [...document.querySelectorAll(selectors.join(','))].filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.className || el.tagName, el.scrollWidth, el.clientWidth])
  })
  await capture(page, name)
  if (process.env.UI_SHOTS) await page.locator('#wb-console').screenshot({ path: resolve(process.env.UI_SHOTS, name + '-panel.png') })
  assert.deepEqual(geometry, [], name)
  assert.deepEqual(errors, [], name)
}
const openFile = async path => {
  await list().locator('[data-file="' + path + '"]').click()
  await list().getByRole('heading', { name: path.split('/').pop() }).waitFor()
}
async function checkLayout(theme, size) {
  const name = 'console-' + theme + '-' + size
  const width = size === 216 ? 1440 : size
  await page.setViewportSize({ width, height: 850 })
  if (width === 960) {
    if (!await tab('对话').isVisible()) await btn('显示控制台').click()
    await page.getByRole('dialog', { name: '工作台控制台' }).waitFor()
  }
  if (size === 216) {
    await page.locator('.open-workbench-resize').press('Home')
    await page.waitForFunction(() => document.querySelector('#wb-console').clientWidth === 216)
  }
  await tab('对话').click()
  const mention = btn('预览文件 scenes/Intro.tsx')
  await mention.waitFor()
  await mention.scrollIntoViewIfNeeded()
  assert.equal(await page.locator('.wb-console-tab svg:visible').count(), 4)
  if (size === 216 || width === 1440) assert.equal(await page.locator('.wb-console-tab-text:visible').count(), size === 216 ? 0 : 4)
  assert.equal(await page.locator('.wb-chat-anchors .wb-console-heading').innerText(), '2 轮')
  assert.equal(await page.locator('.wb-console-tabs .wb-console-heading').count(), 0)
  await page.getByText('含 1 次重试').waitFor()
  await page.locator('.wb-round-result .ckp[data-latest]').waitFor()
  assert.ok(await page.locator('.wb-fold').last().evaluate(el => {
    const result = el.querySelector('.wb-round-result'), divider = el.querySelector('[data-kind=compaction]')
    return Boolean(result && divider && result.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING)
  }))
  await inspect(name + '-chat')
  await input().fill('保留草稿')
  await mention.click()
  await list().locator('.wb-file-code').waitFor()
  assert.equal(await tab('文件').getAttribute('aria-selected'), 'true')
  assert.match(await list().innerText(), /fps = 30/)
  await inspect(name + '-source')
  await btn('引用到对话', list()).click()
  await page.locator('.wc-text:focus').waitFor()
  assert.equal(await input().inputValue(), '保留草稿\n【项目文件】' + source)
  await page.locator('.dlv-preview').click()
  await list().getByRole('heading', { name: '海岸线的清晨' }).waitFor()
  await inspect(name + '-markdown')
  await tab('原文').click()
  assert.match(await list().innerText(), /# 海岸线的清晨/)
  await btn('文件列表').click()
  await inspect(name + '-files')
  await btn('媒体').click()
  assert.equal(await list().locator('[data-file]').count(), 3)
  await list().getByRole('searchbox').fill('waves')
  await openFile('audio/waves.wav')
  await list().locator('audio[controls]').waitFor()
  await page.waitForFunction(() => document.querySelector('.wb-files audio')?.duration > 0)
  await inspect(name + '-audio')
  await btn('文件列表').click()
  await list().getByRole('searchbox').fill('')
  await openFile('renders/v1.mp4')
  await list().locator('video[controls]').waitFor()
  await page.waitForFunction(() => document.querySelector('.wb-files video')?.videoWidth > 0)
  await inspect(name + '-video')
  await tab('对话').click()
  await page.locator('.fc-head').click()
  await list().locator('.wb-file-code').waitFor()
  await tab('对话').click()
  await btn('预览文件 missing.md').click()
  await list().getByText(/项目目录中未找到/).waitFor()
  await inspect(name + '-missing')
  await btn('返回文件列表').click()
  await openFile('delivery.zip')
  await btn('下载文件').waitFor()
  await btn('文件列表').click()
  await openFile('notes/long.txt')
  await list().getByText(/内容已截断/).waitFor()
  await tab('对话').click()
  await btn(/打开编排，等你补充/).click()
  await sheet().getByText('海浪声要保留多久？').waitFor()
  await inspect(name + '-sheet')
  await btn(/分镜脚本.*storyboard.md/).click()
  await sheet().getByText(/第二幕，海风/).waitFor()
  await btn('在文件中查看').click()
  await list().locator('.wb-file-markdown').waitFor()
  await tab('编排').click()
  const notes = sheet().getByRole('textbox', { name: '始终保留' })
  await notes.fill('保留海浪原声 ' + size)
  await btn('保存', sheet()).click()
  await tab('对话').click()
  await tab('编排').click()
  assert.equal(await notes.inputValue(), '保留海浪原声 ' + size)
  await notes.scrollIntoViewIfNeeded()
  await inspect(name + '-notes')
  await btn('清空', sheet()).click()
  assert.equal(await notes.inputValue(), '')
  await btn('预览抓拍 首页').click()
  await list().locator('img').waitFor()
  await list().getByText(/×/).waitFor()
  await inspect(name + '-image')
  await btn('引用到对话', list()).click()
  assert.ok((await input().inputValue()).includes(capturePath))
  await tab('编排').click()
  await btn(/清晨出发 · 分镜稿/).click()
  await tab('仅口播').click()
  await sheet().getByText('在日出前出发。', { exact: true }).waitFor()
  await sheet().locator('.wb-sheet-adoption').scrollIntoViewIfNeeded()
  await inspect(name + '-bots')
  await btn('引用到对话', sheet().locator('.wb-sheet-adoption')).click()
  await page.locator('.wc-text:focus').waitFor()
  assert.match(await input().inputValue(), /仅口播】\n在日出前出发。/)
  await tab('版本').click()
  await page.getByText('工作稿有未出片改动').waitFor()
  await btn('回原对话', page.locator('.wb-version-row')).waitFor()
  await inspect(name + '-versions')
  await btn('查看对话改动').click()
  await page.locator('.ckp[data-latest] .ckp-link[aria-expanded=true]').waitFor()
  await page.locator('.ckp-row-main').click()
  await page.locator('.ckp-patch').filter({ hasText: 'fps = 30' }).waitFor()
  await inspect(name + '-checkpoint')
  await page.locator('.ckp-path').click()
  await list().locator('.wb-file-code').waitFor()
  await tab('对话').click()
  // 同一会话在不同宽度下复用，收起外层检查点时内部的文件差异会保留展开状态。
  await page.locator('.ckp-row-main[aria-expanded=true]').click()
  await page.locator('.ckp-link').click()
  await tab('版本').click()
  await tab('执行日志').click()
  await page.locator('.wb-rec-item').first().waitFor()
  await page.locator('.wb-rec-target').filter({ hasText: '工作流' }).waitFor()
  assert.equal(await tab('版本').getAttribute('aria-selected'), 'true')
  await inspect(name + '-records')
  await btn('Bot', page.locator('.wb-rec')).click()
  assert.equal(await page.locator('.wb-rec-item').count(), 2)
  await btn('工作流', page.locator('.wb-rec')).click()
  assert.equal(await page.locator('.wb-rec-item').count(), 1)
  await btn('创作与出片').click()
  assert.equal(await page.locator('.wb-rec-item').count(), 3)
  await btn('查看版本 v1').first().click()
  await page.locator('.wb-version-row[data-flash]').waitFor()
  await btn('回原对话', page.locator('.wb-version-row')).click()
  await page.locator('[data-round-id=one]:focus').waitFor()
  await input().fill('')
  console.log('已通过', name)
}

async function checkLinks() {
  const home = new URL(page.url())
  const go = async panel => {
    home.searchParams.set('panel', panel)
    await page.goto(home.href)
  }
  await btn('预览文件 scenes/Intro.tsx').hover()
  const hint = page.getByRole('tooltip').filter({ hasText: '点击预览文件' })
  await hint.waitFor()
  assert.match(await hint.textContent(), /scenes\/Intro.tsx/)
  await page.locator('.ckp-link').click()
  await page.locator('.ckp-row-main').click()
  await btn(source, page.locator('.ckp-diff')).click()
  await list().locator('.wb-file-code').waitFor()
  await page.locator('.bt-project-trigger').click()
  await btn('在右侧编排中查看全部').click()
  const preflight = sheet().getByRole('switch', { name: /出片前请白白审片/ })
  await preflight.click()
  assert.equal(await preflight.getAttribute('aria-checked'), 'true')
  await preflight.click()
  await btn('管理环境').click()
  await page.getByRole('dialog', { name: '环境上下文注入' }).waitFor()
  await page.keyboard.press('Escape')
  await btn('引用到对话', sheet().locator('.wb-sheet-captures')).click()
  await page.locator('.wc-text:focus').waitFor()
  assert.ok((await input().inputValue()).includes(capturePath))
  await tab('编排').click()
  await btn(/分镜脚本.*storyboard.md/).click()
  await btn('引用到对话', sheet().locator('.wb-sheet-output')).click()
  await page.locator('.wc-text:focus').waitFor()
  assert.ok((await input().inputValue()).includes('storyboard.md'))
  await tab('编排').click()
  await btn(/小字.*等你确认/, sheet()).click()
  await page.locator('[data-task-id="subtitle-check"]').getByText('captions/main.json').waitFor()
  await go('task')
  await page.locator('.wb-rec-item').first().waitFor()
  assert.equal(await tab('版本').getAttribute('aria-selected'), 'true')
  assert.equal(await tab('执行日志').getAttribute('aria-selected'), 'true')
  await btn(/Bot · 小字/, page.locator('.wb-rec')).click()
  await page.locator('[data-task-id="subtitle-check"]').getByText('captions/main.json').waitFor()
  await go('review')
  await page.locator('.wb-rec-item').first().waitFor()
  assert.equal(await tab('版本').getAttribute('aria-selected'), 'true')
  assert.equal(await tab('执行日志').getAttribute('aria-selected'), 'true')
  await btn(/工作流 · 海岸短片/, page.locator('.wb-rec')).click()
  await page.locator('.ssw-canvas-caption').filter({ hasText: workflow.name }).waitFor()
  await btn('定位当前步骤').click()
  await page.locator('.ssw-panel:visible .ssw-panel-heading').filter({ hasText: '声音设计' }).waitFor()
  await go('brief')
  await page.getByRole('dialog', { name: '项目要求' }).waitFor()
  fileState = 'empty'
  await go('files')
  await list().getByText('项目中还没有文件').waitFor()
  await inspect('console-files-empty')
  fileState = 'error'
  await btn('刷新文件').click()
  await list().getByText('项目文件读取失败').waitFor()
  await inspect('console-files-error')
  fileState = 'ready'
  await btn('重试', list()).click()
  const rows = list().locator('[data-file]')
  await rows.first().press('ArrowDown')
  await page.locator('[data-file]:focus').press('Enter')
  await list().locator('.wb-file-code').waitFor()
  const [download] = await Promise.all([page.waitForEvent('download'), btn('下载', list()).click()])
  assert.equal(download.suggestedFilename(), 'Intro.tsx')
  assert.equal(await readFile(await download.path(), 'utf8'), content[1][3])
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await btn('复制路径', list()).click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), source)
  canRender = true
  await go('chat')
  await btn(/打开编排，Bot 待看/).click()
  await sheet().locator('[data-section=bots]:focus').waitFor()
  await btn('存为工作流（析木）', sheet()).waitFor()
  await tab('版本').click()
  await btn('v1 更多操作').click()
  await page.getByRole('menuitem', { name: '存为工作流（析木）' }).waitFor()
  await page.keyboard.press('Escape')
  const render = btn('出片', page.locator('.wb-current-draft'))
  await page.locator('.wb-current-draft button:enabled').filter({ hasText: '出片' }).waitFor()
  assert.equal(await render.isEnabled(), true)
  const posted = suffix => page.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname.endsWith(suffix))
  assert.ok(!writes.some(path => /render-jobs|production\/extract|creation-jobs|checkpoints/.test(path)))
  const [renderRequest] = await Promise.all([posted('/render-jobs'), render.click()])
  assert.equal(renderRequest.postDataJSON().sourceHash, 'draft')
  assert.equal(renderRequest.postDataJSON().baseVersion, 1)
  await btn('v1 更多操作').click()
  const [extract] = await Promise.all([posted('/production/extract'),
    page.getByRole('menuitem', { name: '存为工作流（析木）' }).click()])
  assert.deepEqual(extract.postDataJSON(), { version: 1 })
  canRender = false
  assert.deepEqual(errors, [])
  console.log('已通过空态、重试、下载与复制、键盘、历史深链和跨页联动')
}

try {
  page = await fixture('light', true, override, 'production', setup)
  await checkLinks()
  await page.close()
  for (const theme of ['light', 'dark', 'tactile']) {
    page = await fixture(theme, true, override, 'production', setup)
    for (const width of [1440, 1024, 216, 960]) await checkLayout(theme, width)
    await page.close()
  }
  assert.deepEqual(errors, [])
  console.log('已通过三主题、四种尺寸，0 console error，0 page error，0 横向溢出')
} catch (error) {
  if (page && !page.isClosed()) {
    console.error({ errors, writes, panel: (await page.locator('body').innerText()).slice(0, 1300) })
    await capture(page, 'console-error')
  }
  throw error
} finally {
  await browser.close()
}
