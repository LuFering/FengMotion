/** npm run build 后执行。Chromium 加载生产包，全部接口由浏览器拦截。 */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const origin = 'http://127.0.0.1:5173'
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' })
const errors = [], writes = [], reads = []
page.on('pageerror', e => errors.push(e.message))
page.setDefaultTimeout(15000)
const now = new Date().toISOString()
const project = {
  id: 'coffee', name: '清晨第一杯', tagline: '', stage: 'idea', durationMs: 0, targetDurationMs: 12000,
  coverUrl: null, rootPath: 'projects/coffee', createdAt: now, updatedAt: now, etag: 'v1',
  settings: { width: 1920, height: 1080, fps: 29.97, targetDurationMs: 12000 },
  counts: { scenes: 0, doneScenes: 0, storyboardSegments: 0, compositions: 0, timelineClips: 0 },
}
const workflow = {
  id: 'morning', name: '咖啡店短片', projectId: project.id, path: 'prompt-first', schemaVersion: 2, revision: 1,
  sourceSkillId: 'coffee-film', sourceIntegrationRevision: 3, sourceGraphMode: 'steps-v1', definitionKind: 'skill-reference',
  description: '', createdAt: now, updatedAt: now, nodes: [], edges: [],
}
const binding = { workflowId: workflow.id, workflowName: workflow.name, skillId: workflow.sourceSkillId,
  name: '短片制作', available: true, integrationRevision: 3 }
const baseStep = { requestId: null, outputs: [], artifacts: [], sourceRef: '', message: null, instruction: '以清晨的咖啡店为主题。' }
const steps = [
  { ...baseStep, id: 'story', title: '分镜脚本', status: 'completed', artifacts: [{ path: 'storyboard.md', sha256: 'abcd', sizeBytes: 68 }] },
  { ...baseStep, id: 'audio', title: '声音设计', status: 'needs_input', message: '想保留咖啡机的声音，还是只用背景音乐？', outputs: ['ambience.wav'] },
  { ...baseStep, id: 'film', title: '画面合成', status: 'pending' },
]
const prompt = '从清晨开门拍到第一杯拿铁出杯。用暖色，节奏舒缓。'
const story = '第一幕，街角的店铺亮起灯。\n第二幕，蒸汽升起。'
let scenario = 'plain', badBrief = false
const text = (route, body) => route.fulfill({ contentType: 'text/plain; charset=utf-8', body })
await page.addInitScript(() => localStorage.setItem('fengmotion:settings', JSON.stringify({ theme: 'dark' })))
await page.route('**/*', async route => {
  const { pathname, searchParams, origin: host } = new URL(route.request().url())
  if (!pathname.startsWith('/api/')) {
    if (host !== origin) return route.abort()
    const path = resolve(dist, decodeURIComponent(pathname.slice(1)) || 'index.html')
    if (!path.startsWith(dist + sep)) return route.abort()
    return route.fulfill({ path })
  }
  const json = value => route.fulfill({ json: value })
  const missing = () => route.fulfill({ status: 404, json: { error: { code: 'not_found' } } })
  const fail = () => route.fulfill({ status: 503, json: { error: { code: 'unavailable' } } })
  if (route.request().method() !== 'GET') {
    writes.push(pathname)
    return fail()
  }
  reads.push(pathname)
  if (pathname === '/api/skills' || pathname === '/api/skill-packages') return json([])
  if (pathname === '/api/assets') return json({ items: [{ id: 'window', name: '晨光落在窗台.webp',
    mediaType: 'image', mimeType: 'image/webp', availability: 'enabled', processingStatus: 'ready' }], nextCursor: null })
  if (pathname === '/api/projects') return json({ items: [project] })
  if (pathname === '/api/projects/coffee') return json(project)
  if (pathname === '/api/harnesses') return json({ items: [{ id: 'dsh-sdk', kind: 'sdk', name: 'DeepSeek', status: 'available', capabilities: { readOnlyPlan: true } }] })
  if (pathname.endsWith('/models')) return json({ items: [{ id: 'deepseek-chat', label: 'DeepSeek Chat', default: true }] })
  if (pathname.endsWith('/capabilities')) return json({ agent: { available: true }, remotionEditor: { available: true } })
  if (pathname.endsWith('/local-documents')) {
    if (scenario === 'linked') await new Promise(resolve => setTimeout(resolve, 500))
    const data = scenario === 'linked' ? { ...workflow, id: 'alt', name: '另一个剪辑方案', sourceSkillId: undefined,
      sourceIntegrationRevision: undefined, definitionKind: undefined, sourceGraphMode: undefined } : workflow
    // 旧绑定文档只有最小元数据，不能因缺少更新时间让整个控制台崩溃或把别的项目带进来。
    const legacy = { id: 'old', projectId: 'previous', name: '旧项目画布' }
    return json(scenario === 'plain' ? [] : [data, legacy].map(item => ({
      id: item.id, namespace: 'workflow', projectId: item.projectId, revision: 1, data: item, deleted: false,
    })))
  }
  if (pathname.endsWith('/workflow-binding')) {
    if (scenario === 'plain' || scenario === 'linked') return json(null)
    if (scenario === 'unavailable') return json({ ...binding, available: false, unavailableReason: '技能已停用' })
    return json(binding)
  }
  if (pathname.endsWith('/integration/revisions/3')) return json({ skillId: binding.skillId, revision: 3, spec: { purpose: 'video', steps, inputs: [], requirements: [] }, checks: [] })
  if (pathname.endsWith('/skill-workflow')) {
    if (scenario === 'offline') return fail()
    if (scenario === 'running') return json({ ...binding, projectId: project.id, revision: 9,
      activeRequestId: 'audio-run', canRender: false, steps: [steps[0], { ...steps[1], status: 'running', message: null }, steps[2]] })
    if (scenario === 'stale') return json({ ...binding, projectId: project.id, revision: 10,
      activeRequestId: null, canRender: false, steps: [{ ...steps[0], status: 'stale', title: '分镜脚本' + 'a'.repeat(90) }, ...steps.slice(1)] })
    return json({ ...binding, projectId: scenario === 'wrong' ? 'another' : project.id,
      revision: 8, activeRequestId: null, canRender: false, steps: scenario === 'blocked'
        ? steps.map(s => ({ ...s, status: 'completed', message: null })) : steps,
      renderReadyReason: scenario === 'blocked' ? '最后一步完成后工作稿发生过改动，请重新运行受影响步骤后再出片' : null })
  }
  if (pathname.endsWith('/skill-workflow/artifacts')) {
    assert.equal(searchParams.get('stepId'), 'story')
    assert.equal(searchParams.get('path'), 'storyboard.md')
    return text(route, story)
  }
  if (pathname.endsWith('/artifacts/content')) {
    if (searchParams.get('path') === 'prompt.original.md' && scenario !== 'plain') return badBrief ? fail() : text(route, prompt)
    return missing()
  }
  if (pathname.endsWith('/drafts/decisions')) return json({ exists: scenario !== 'plain', content: '结尾保留拉花特写。' })
  if (pathname.endsWith('/scene')) return json({ projectId: project.id, initialized: false, version: 0 })
  if (pathname.endsWith('/source/state')) return json({ projectId: project.id, version: 0, dirty: false, status: 'unrendered' })
  if (pathname.endsWith('/workflow/film')) return json({ ready: false })
  if (pathname.endsWith('/workflow')) return json({ initialized: false, toolAvailable: true })
  if (pathname.endsWith('/skill-films') || pathname.endsWith('/creation-jobs') || pathname.endsWith('/render-jobs')) return json([])
  return json({ items: [] })
})

const tab = name => page.getByRole('tab', { name, exact: true })
const btn = name => page.getByRole('button', { name, exact: typeof name === 'string' })
const sheet = page.getByRole('tabpanel', { name: '编排' })
const field = page.locator('textarea:visible').first()
const open = async (next, panel = 'chat') => {
  scenario = next
  await page.goto(origin + '/?view=production&project=coffee&panel=' + panel, { waitUntil: 'networkidle', timeout: 30000 })
}
const shot = async name => {
  await page.mouse.move(8, 8)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(210)
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.wb-creator-sheet,.wb-console-tabs,.wb-console-tablist,.open-workbench-conversation,.wb-chat-empty,.wb-version-history,.wb-rec,.wb-brief-dialog,.wb-brief-body')]
    .filter(el => !el.closest('[inert]') && el.clientWidth && el.scrollWidth > el.clientWidth + 1).map(el => el.className))
  assert.deepEqual(overflow, [], name)
  if (output) await page.screenshot({ path: resolve(output, name + '.png'), animations: 'disabled' })
}
try {
  await open('plain')
  await btn('用示例').waitFor()
  await field.waitFor()
  await shot('01-start')
  await page.setViewportSize({ width: 1440, height: 800 })
  const splitter = page.getByRole('separator', { name: '调整对话区宽度' })
  await splitter.press('End')
  await shot('02-wide')
  await tab('对话').press('End')
  await page.getByRole('tab', { name: '版本', exact: true, selected: true }).waitFor()
  await tab('执行日志').click()
  await page.getByText('还没有执行记录').click()
  await shot('02-records-empty')
  await tab('成片版本').click()
  await page.getByText('暂无历史版本').click()
  await shot('02-versions-empty')
  await tab('版本').press('Home')
  await btn('添加素材或参考片').click()
  await page.getByRole('dialog', { name: '从资源库引用' }).waitFor()
  await page.keyboard.press('Escape')
  await btn('用示例').click()
  assert.match(await field.inputValue(), /咖啡店/)
  await field.fill('保留清晨的暖光，让镜头慢一点。')
  await tab('对话').press('ArrowRight')
  await sheet.waitFor()
  await sheet.getByRole('heading', { name: '制作方式' }).click()
  await shot('02-plain-sheet')
  await sheet.getByRole('heading', { name: '项目要求' }).click()
  await sheet.getByRole('textbox', { name: '始终保留' }).waitFor()
  assert.equal(await page.getByRole('dialog', { name: '项目要求' }).count(), 0)
  await shot('02-brief')
  await sheet.waitFor()
  await btn('描述想法').click()
  assert.equal(await field.inputValue(), '保留清晨的暖光，让镜头慢一点。')
  await btn('先聊想法').click()
  await btn('执行权限：只讨论').waitFor()
  await page.getByText('先聊想法，不改工程').waitFor()
  assert.equal(await field.inputValue(), '保留清晨的暖光，让镜头慢一点。')
  await shot('02-discuss')
  await btn('执行权限：只讨论').click()
  await page.getByRole('menuitem', { name: /可制作/ }).click()
  await btn('执行权限：可制作').waitFor()
  assert.equal(await btn('用示例').count(), 0)
  await btn('浏览工作流').click()
  await page.getByText('工作流库还空着').waitFor()
  assert.ok(!reads.some(p => p.endsWith('/skill-workflow')))
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await open('plain')
  await field.waitFor()
  await splitter.press('Home')
  for (const theme of ['dark', 'light', 'tactile']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await shot('12-start-min-' + theme)
  }
  await btn('收起控制台').click()
  await btn('打开编排').waitFor()
  await shot('13-rail')
  await btn('打开编排').click()
  await sheet.waitFor()
  await page.setViewportSize({ width: 390, height: 620 })
  if (!await sheet.isVisible()) await btn('显示控制台').click()
  await sheet.waitFor()
  await sheet.getByRole('heading', { name: '制作方式' }).click()
  await shot('14-small-sheet')
  // 最窄浮窗与左侧导航相交时，前景的页签仍须能收到点击。
  assert.equal(await tab('对话').evaluate(el => {
    const rect = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(rect.x + 5, rect.y + rect.height / 2))
  }), true, '主导航遮挡了工作台控制台')
  await tab('对话').click()
  await shot('14-small-start')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await open('steps')
  await btn(/打开编排，等你补充/).waitFor()
  await shot('03-handoff')
  await btn(/打开编排，等你补充/).click()
  await sheet.getByText(prompt).waitFor()
  await sheet.getByText(steps[1].message).waitFor()
  assert.ok(!(await sheet.innerText()).includes('ambience.wav'))
  assert.ok(!reads.some(p => p.endsWith('skill-workflow/artifacts')))
  for (const theme of ['dark', 'light', 'tactile']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    await shot('04-sheet-' + theme)
    const current = sheet.locator('[aria-current=step]')
    await current.getByRole('button', { name: '去补充' }).waitFor()
    await current.getByText(steps[1].message).waitFor()
    await page.setViewportSize({ width: 900, height: 720 })
    if (!await sheet.isVisible()) await btn('显示控制台').click()
    await sheet.waitFor()
    await sheet.getByRole('heading', { name: '项目工作流' }).click()
    await shot('05-narrow-' + theme)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1440, height: 900 })
    if (!await sheet.isVisible() && await btn('展开控制台').isVisible()) await btn('展开控制台').click()
    await sheet.waitFor()
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await btn('原始需求').click()
  assert.equal(await btn('原始需求').getAttribute('aria-expanded'), 'true')
  await sheet.getByText(prompt).waitFor()
  await shot('06-brief')
  await btn('原始需求').click()
  assert.equal(await btn('原始需求').getAttribute('aria-expanded'), 'false')
  await sheet.waitFor()
  await btn(/分镜脚本.*storyboard.md/).click()
  await sheet.getByText('第二幕，蒸汽升起。', { exact: false }).waitFor()
  await shot('06-preview')
  await splitter.press('End')
  await shot('06-wide-preview')
  const [step, notes] = await Promise.all([btn('去补充').boundingBox(), sheet.getByRole('heading', { name: '项目要求' }).boundingBox()])
  assert.ok(step.x + step.width < notes.x && notes.y < step.y, '宽栏的步骤和要求应能同时核对')
  const [download] = await Promise.all([page.waitForEvent('download'), btn('下载 storyboard.md').click()])
  assert.equal(await readFile(await download.path(), 'utf8'), story)
  await btn('去补充').click()
  await page.locator('.ssw-panel:visible .ssw-panel-heading').filter({ hasText: '声音设计' }).waitFor()
  await shot('07-step')
  await open('wrong', 'sheet')
  await sheet.getByText(/无法确认技能步骤状态/).waitFor()
  assert.equal(await btn('去补充').count(), 0)
  assert.equal(await sheet.getByText('分镜脚本').count(), 0)
  await shot('08-wrong')
  scenario = 'blocked'
  await btn('重新读取').click()
  await sheet.getByText(/最后一步完成后/).waitFor()
  await shot('09-blocked')
  scenario = 'offline'
  await btn('重新读取').click()
  await sheet.getByText(/无法确认技能步骤状态/).waitFor()
  assert.equal(await sheet.getByText('分镜脚本').count(), 0)
  scenario = 'steps'
  await btn('重新读取').click()
  await btn('去补充').waitFor()
  scenario = 'running'
  await btn('重新读取').click()
  await sheet.locator('[aria-current=step]').getByText('声音设计').waitFor()
  await sheet.locator('[aria-current=step] [data-s=running]').waitFor()
  scenario = 'stale'
  await sheet.getByText('需要重做').waitFor()
  assert.equal(await btn(/storyboard.md/).count(), 0)
  await shot('09-stale')
  const count = reads.filter(p => p.endsWith('/skill-workflow')).length
  await open('unavailable', 'sheet')
  await sheet.getByText(/技能已停用/).waitFor()
  badBrief = true
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await open('linked', 'sheet')
  await sheet.getByText('暂时读不到项目要求').waitFor()
  badBrief = false
  await sheet.getByRole('button', { name: '重试' }).click()
  await sheet.getByText(prompt).waitFor()
  await btn(/另一个剪辑方案/).waitFor()
  assert.equal(await sheet.getByText('旧项目画布').count(), 0)
  await shot('10-linked')
  await btn('从资源库添加').click()
  const picker = page.getByRole('dialog', { name: '从资源库引用' })
  await picker.getByText('晨光落在窗台.webp').click()
  await picker.waitFor({ state: 'hidden' })
  await tab('编排').click()
  await sheet.getByText('项目素材与文件').waitFor()
  assert.equal(await sheet.getByText('晨光落在窗台.webp').count(), 0)
  await shot('11-reference')
  await btn('回到对话').click()
  await btn('查看 1 项引用').click()
  await btn('移除引用：晨光落在窗台.webp').click()
  await page.keyboard.press('Escape')
  await tab('编排').click()
  await sheet.getByText('项目素材与文件').waitFor()
  assert.equal(await sheet.getByText('本轮引用').count(), 0)
  assert.equal(reads.filter(p => p.endsWith('/skill-workflow')).length, count)
  assert.deepEqual(writes, [])
  assert.deepEqual(errors, [])
  console.log('编排起稿、手写草稿、工作流跳转、受控成果、异常重试、三主题和窄窗已通过，未发出写请求。')
} catch (error) {
  console.error({ errors, writes, body: (await page.locator('body').innerText()).slice(0, 1200) })
  if (output) await page.screenshot({ path: resolve(output, 'error.png') })
  throw error
} finally {
  await browser.close()
}
