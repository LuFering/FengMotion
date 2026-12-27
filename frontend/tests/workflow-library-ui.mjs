/**
 * 创作与工作流浏览器回归。先构建前端并准备 Playwright Chromium，再运行本文件。
 * 所有请求都在浏览器内拦截，不接触用户项目、真实仓库、模型或桌面服务。
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const origin = 'http://127.0.0.1:5173'
const project = {
  id: 'fixture', name: '雨夜漫游', stage: 'draft', tagline: '城市光影与雨滴', durationMs: 13_000,
  updatedAt: new Date().toISOString(), rootPath: 'projects/fixture', counts: { storyboardSegments: 0, compositions: 0 },
}
const workflow = {
  id: 'workflow-test', projectId: project.id, name: '雨夜漫游', description: '', path: 'prompt-first',
  revision: 1, schemaVersion: 2, updatedAt: project.updatedAt, createdAt: project.updatedAt,
  nodes: ['prompt', 'create', 'review', 'delivery'].map((type, index) => ({
    id: 'n-' + type, type, position: { x: 60 + index * 370, y: 150 },
    params: type === 'prompt' ? { text: '用城市的灯光和雨声串起夜归的路。' } : {},
  })),
  edges: [['prompt', 'doc', 'create', 'prompt'], ['create', 'render', 'review', 'render'],
    ['create', 'render', 'delivery', 'render'], ['review', 'notes', 'delivery', 'notes']]
    .map(([from, sourcePort, to, targetPort], i) => ({ id: 'edge' + i, source: 'n-' + from, sourcePort, target: 'n-' + to, targetPort })),
}
const asDocument = data => ({ id: data.id, projectId: project.id, namespace: 'workflow', revision: 1, data, deleted: false })
const pkg = {
  id: 'package-fixture', owner: 'example', repo: 'studio', commitSha: 'f1ee2123456',
  subPath: '', report: null, importedAt: project.updatedAt, fileCount: 1, totalBytes: 1234,
}
const draft = { name: 'lookdev-brief', exists: true, content: '保留原文', sha256: 'sample' }
const browser = await chromium.launch()
try {
  for (const theme of ['light', 'dark', 'tactile']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', locale: 'zh-CN' })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(theme => localStorage.setItem('fengmotion:settings', JSON.stringify({ theme })), theme)
    let outage = 'jobs'
    let requests = 0
    const writes = []
    let fixture = [asDocument(workflow)]
    let releaseList
    const listReleased = new Promise(resolve => { releaseList = resolve })
    let releaseDocs
    const docsReleased = new Promise(resolve => { releaseDocs = resolve })
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.pathname.startsWith('/api/')) {
        const endpoint = url.pathname.slice(4)
        const reply = json => route.fulfill({ json })
        const fail = () => route.fulfill({ status: 503, json: { error: { message: '' } } })
        if (route.request().method() !== 'GET') writes.push(endpoint)
        if (endpoint === '/projects/' + project.id) return reply(project)
        if (endpoint.endsWith('/workflow-binding')) return reply(null)
        if (endpoint === '/workflow/node-capabilities') return reply([{ nodeType: 'create', available: false, reason: '没有可用的制作引擎' }])
        if (endpoint === '/projects') return (outage === 'projects' || outage === 'offline') ? fail() : reply({ items: [project] })
        if (endpoint === '/local-documents') {
          if (outage === 'docs-loading') {
            await docsReleased
            return fail()
          }
          return (outage === 'offline' || outage === 'docs-only') ? fail() : reply(fixture)
        }
        if (endpoint.endsWith('/creation-jobs')) return outage === 'jobs' ? fail() : reply([])
        if (endpoint.endsWith('/scene')) return reply({ projectId: project.id, initialized: false })
        if (endpoint.endsWith('/drafts')) return outage === 'drafts' ? fail() : reply([draft])
        if (endpoint.includes('/drafts/')) return outage === 'drafts' ? fail() : reply({ ...draft, name: endpoint.split('/').at(-1) })
        if (endpoint === '/workflow-presets' || endpoint.endsWith('/mapping-jobs')) return reply([])
        if (endpoint === '/skill-packages') {
          if (outage === 'delay') await listReleased
          return reply([pkg])
        }
        if (endpoint === '/skill-packages/' + pkg.id) {
          requests++
          return outage === 'package' ? fail() : reply(pkg)
        }
        return reply({ items: [] })
      }
      if (url.origin !== origin) return route.abort()
      const path = resolve(dist, decodeURIComponent(url.pathname.slice(1)) || 'index.html')
      if (!path.startsWith(dist + sep)) return route.abort()
      return route.fulfill({ path })
    })
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready)
      await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth, null, { timeout: 3000 })
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (output) await page.screenshot({ path: resolve(output, name + '-' + theme + '.png'), animations: 'disabled' })
    }
    const sizes = async (name, selectors) => {
      for (const width of [320, 390, 810]) {
        await page.setViewportSize({ width, height: width > 700 ? 740 : 844 })
        await shot(name + '-' + width)
        const overflow = await page.evaluate(selectors => Array.from(document.querySelectorAll(selectors))
          .filter(element => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1)
          .map(element => [element.className, element.clientWidth, element.scrollWidth]), selectors)
        assert.deepEqual(overflow, [], name + ' ' + width + 'px 横向溢出 ' + JSON.stringify(overflow))
      }
      await page.setViewportSize({ width: 1440, height: 900 })
    }
    const focusIs = async selector => page.waitForFunction(selector => document.activeElement?.matches(selector), selector)
    const visit = view => page.goto(origin + '/?view=' + view)
    const button = name => page.getByRole('button', { name, exact: true })
    await visit('conversation')
    await page.getByText('暂时读不到制作记录').waitFor()
    assert.equal(await page.locator('.pj-board').count(), 0, '失败时不显示零轮制作')
    await shot('projects-error')
    outage = ''
    await button('重试').click()
    await page.locator('.pj-board[aria-busy="false"]').waitFor()
    await page.keyboard.press('/')
    await focusIs('.pj-search input')
    await page.keyboard.type('fixture')
    await page.keyboard.press('Escape')
    assert.equal(await page.locator('.pj-search input').inputValue(), '')
    const projectSearch = page.getByRole('searchbox', { name: '搜索项目' })
    await projectSearch.fill('没有匹配')
    await projectSearch.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
    assert.equal(await projectSearch.inputValue(), '没有匹配')
    await page.locator('.pj-state-shell').getByRole('button', { name: '清空搜索' }).click()
    await focusIs('.pj-search input')
    await projectSearch.fill('雨夜')
    await page.keyboard.press('Enter')
    await focusIs('.pj-open')
    await sizes('projects-compact', '.pj-page,.pj-library,.pj-heading,.pj-location,.pj-actions,.pj-search,.pj-rows')
    await button('列表视图').click()
    await sizes('projects-list', '.pj-page,.pj-library,.pj-heading,.pj-location,.pj-actions,.pj-rows,.pj-meta')
    await page.evaluate(() => localStorage.removeItem('fm-workflows-v2'))
    outage = 'docs-loading'
    await visit('methods')
    await page.getByText('正在读取工作流…').waitFor()
    assert.equal(await page.locator('.wfh-head').count(), 0, '初始读取工作流期间不展示顶部栏')
    releaseDocs()
    await page.getByText('工作流读取失败').waitFor()
    assert.equal(await page.locator('.wfh-head').count(), 0, '仅文档接口失败时立即切入读取失败且不展示顶部栏')
    await shot('workflow-offline')
    outage = 'projects'
    await page.locator('.wfh').getByRole('button', { name: '重试' }).click()
    await page.getByText('关联项目暂时读不到').waitFor()
    assert.equal(await page.locator('.wfh-head').count(), 1, '恢复后端后展示工作流顶部栏')
    assert.equal(await page.getByText('本机同步暂未完成').count(), 0, '工作流重试成功后底部本机同步告警同步消失')
    await shot('workflow-error')
    outage = ''
    await page.locator('.wfh').getByRole('button', { name: '重试' }).click()
    await page.getByText('关联项目暂时读不到').waitFor({ state: 'hidden' })
    await page.keyboard.press('/')
    await focusIs('.wfh .fm-searchfield-input')
    const flowSearch = page.getByRole('searchbox', { name: '搜索工作流' })
    await flowSearch.fill('雨夜')
    await flowSearch.dispatchEvent('keydown', { key: 'Enter', keyCode: 229 })
    await focusIs('.wfh .fm-searchfield-input')
    await flowSearch.press('Escape')
    assert.equal(await flowSearch.inputValue(), '')
    assert.equal(await page.locator('.wfh-stage .wfh-hud-pill[data-s=idle]').innerText(), '未开始')
    await page.getByRole('tab', { name: '最近运行' }).click()
    await flowSearch.fill('无匹配')
    await page.locator('.wf-library-empty').getByText('清空搜索').click()
    assert.equal(await page.getByRole('tab', { name: '最近运行' }).getAttribute('aria-selected'), 'true')
    await button('查看全部工作流').click()
    await page.keyboard.press('/')
    await page.keyboard.press('ArrowDown')
    await focusIs('.wfh-cart')
    await sizes('workflow-focus', '.wfh,.wfh-shell,.wfh-head,.wfh-head-actions,.wfh-bench-bar,.wfh-stage,.wfh-stage-caption,.wfh-cart-grid')
    const tabs = page.getByRole('tablist', { name: '工作流分类' })
    await tabs.getByRole('tab').first().focus()
    await page.keyboard.press('End')
    await focusIs('.wfh-filter-tabs [role="tab"][aria-selected="true"]:last-child')
    await page.keyboard.press('Home')
    await focusIs('.wfh-filter-tabs [role="tab"][aria-selected="true"]:first-child')
    await button('更多操作').click()
    await focusIs('[role="menuitem"]')
    await page.keyboard.press('ArrowDown')
    await focusIs('.wfh-more-item.is-danger')
    await page.keyboard.press('Escape')
    await focusIs('.wfh-icon-pill')
    await page.keyboard.press('ArrowDown')
    await focusIs('[role="menuitem"]')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await focusIs('.fm-delete-actions button:first-child')
    await page.keyboard.press('Escape')
    await focusIs('.wfh-icon-pill')
    outage = 'package'
    await button('导入技能').click()
    await page.getByText('清点结果读取失败').waitFor()
    assert.equal(await page.getByText('正在读取清点结果…').count(), 0)
    await shot('workflow-inventory-error')
    await sizes('workflow-inventory', '.gi-overlay,.gi-dialog,.gi-body,.gi-main,.gi-main-inner,.gi-rail')
    outage = ''
    await button('重新读取').click()
    await page.getByText('清点结果还没有生成').waitFor()
    assert.equal(requests, 2, '首次失败与手动重试各一次，不自动轮询')
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
    await focusIs('.wfh-head-actions button')
    outage = 'delay'
    await button('导入技能').click()
    const address = page.locator('.gi-address input').first()
    await address.fill('example/unsubmitted')
    releaseList()
    await page.locator('button.gi-rail-pkg-main').waitFor()
    assert.equal(await address.inputValue(), 'example/unsubmitted', '迟到的技能包列表不能覆盖正在输入的地址')
    await page.keyboard.press('Escape')
    outage = 'drafts'
    await button('进入画布').click()
    const saved = page.locator('.wfe-savestate')
    await page.locator('.wfe-savestate[data-state=saved]').waitFor()
    assert.match(await saved.innerText(), /已保存/)
    await page.locator('.wfe-more-trigger').click()
    await page.getByRole('menuitem', { name: '工作稿' }).click()
    await page.getByText('工作稿读取失败').waitFor()
    assert.equal(await page.getByText('已与项目文件同步').count(), 0)
    await shot('workflow-draft-error')
    await sizes('workflow-draft', '.wfe-drafts-overlay,.wfe-drafts-panel,.wfe-drafts-head,.wfe-drafts-tabs,.wfe-drafts-foot')
    outage = ''
    await button('重新读取').click()
    const textarea = page.getByRole('textbox', { name: '视觉构想' })
    await page.waitForFunction(() => document.querySelector('.wfe-drafts-editor textarea')?.value === '保留原文')
    const draftTabs = page.getByRole('tablist', { name: '工作稿文件' })
    await draftTabs.getByRole('tab').first().focus()
    await page.keyboard.press('ArrowRight')
    await focusIs('.wfe-drafts-tabs [aria-selected="true"]:nth-child(2)')
    await page.keyboard.press('ArrowRight')
    await focusIs('.wfe-drafts-tabs [aria-selected="true"]:last-child')
    await page.keyboard.press('ArrowRight')
    await focusIs('.wfe-drafts-tabs [aria-selected="true"]:first-child')
    await textarea.fill('保留尚未保存的输入')
    await page.keyboard.press('Escape')
    await button('继续编辑').click()
    assert.equal(await textarea.inputValue(), '保留尚未保存的输入')
    await textarea.press('Escape')
    await button('放弃修改并关闭').click()
    await page.locator('.wfe-drafts-overlay').waitFor({ state: 'hidden' })
    await focusIs('.wfe-more-trigger')
    await button('制作并渲染').click()
    await page.getByText('没有可用的制作引擎').waitFor()
    assert.equal(await button('检查引擎').count(), 1)
    assert.equal(await button('制作并渲染').count(), 0)
    await page.locator('.react-flow__node[data-id="n-create"]').click()
    for (const [width, height] of [[1440,900], [1280,800], [1024,680], [920,690], [761,720], [720,720], [760,720]]) {
      await page.setViewportSize({ width, height })
      await page.waitForFunction(() => {
        const rect = selector => document.querySelector(selector)?.getBoundingClientRect()
        const card = rect('.react-flow__node[data-id="n-create"]')
        const panel = rect('.wfe-inspector')
        const canvas = rect('.react-flow')
        const alert = rect('.wfe-float-alerts')
        const chip = rect('.wfe-project-chip')
        return card && panel && canvas && alert && chip?.width > 12 && card.left >= canvas.left - 1
          && card.right <= panel.left + 1 && alert.right <= panel.left + 1 && panel.right <= innerWidth
      }, null, { timeout: 5000 })
      await shot(width === 1440 ? 'editor' : 'editor-' + width)
    }
    await button('运行记录').click()
    await page.locator('.wfe-drawer').waitFor()
    assert.equal(await page.locator('.wfe-inspector').count(), 0)
    await page.waitForFunction(() => {
      const canvas = document.querySelector('.wfe-canvas').getBoundingClientRect()
      return canvas.bottom <= document.querySelector('.wfe-drawer').getBoundingClientRect().top &&
        [...document.querySelectorAll('.react-flow__node')].every(node => {
          const rect = node.getBoundingClientRect()
          return rect.left >= canvas.left && rect.right <= canvas.right
        })
    }, null, { timeout: 5000 })
    await shot('log-760')
    await button('收起运行记录').click()
    await page.setViewportSize({ width: 1440, height: 900 })
    await button('单节点演示').click()
    await page.getByText('已演示').first().waitFor()
    assert.equal(writes.some(p => p.endsWith('/creation-jobs') || p.endsWith('/workflow/init')), false)
    await page.locator('.react-flow__node[data-id="n-review"]').click()
    assert.equal(await button('审片通过').isDisabled(), true)
    await page.setViewportSize({width: 760, height: 720})
    assert.equal(await page.locator('.wfe-project-chip').isVisible(), true)
    await page.setViewportSize({width: 1440, height: 900})
    const name = page.getByLabel('工作流名称', { exact: true })
    await name.fill('编辑中的工作流')
    assert.match(await saved.innerText(), /未保存/)
    await page.evaluate(() => localStorage.clear())
    fixture = []
    writes.length = 0
    await visit('methods')
    await page.getByText('创建你的第一条工作流').waitFor()
    assert.deepEqual(writes.filter(p => p.startsWith('/local-documents/')), [])
    await shot('empty')
    fixture = [asDocument({ id: 'wf-builtin', name: '产品宣传片工作流工作流', projectId: project.id, updatedAt: project.updatedAt,
      sourceSkillId: 'builtin-test', sourceSkillMeta: { commitSha: 'builtin' } })]
    await visit('methods')
    await button('查看技能').click()
    await page.getByRole('heading', { name: '产品宣传片工作流', exact: true }).waitFor()
    assert.equal(await page.locator('.react-flow').count(), 0)
    assert.deepEqual(errors, [])
    console.log(theme, '项目、工作流、导入与草稿恢复通过')
    await page.close()
  }
} finally {
  await browser.close()
}
