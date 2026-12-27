/** 素材浏览回归。默认以构建产物和内存夹具运行，没有监听端口，也不访问真实服务。
 * 可指定 UI_LIBRARY_ORIGIN 指向具有 25,001 条隔离资料记录的本机测试服务。真实模式仅允许读取。 */
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const { chromium } = createRequire(import.meta.url)('playwright')
const dist = resolve(process.env.UI_DIST || fileURLToPath(new URL('../dist', import.meta.url)))
const output = process.env.UI_SHOTS
if (output) await mkdir(output, { recursive: true })
const live = process.env.UI_LIBRARY_ORIGIN
const origin = new URL(live || 'http://127.0.0.1:5173').origin
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
const all = Array.from({ length: 25001 }, (_, i) => ({ id: 'measure-' + (i + 1), name: '资料 ' + (i + 1),
  mimeType: 'text/plain', mediaType: 'doc', sourceType: 'imported', sizeBytes: 1048576,
  availability: 'enabled', processingStatus: 'ready', reviewStatus: 'none', licenseStatus: 'unknown',
  tags: [], refs: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' }))
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  page.setDefaultTimeout(12000)
  const calls = [], errors = []
  let stall, fail = false, brokenFolder = false, old = false
  page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(base => localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl: base + '/api' })), origin)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (url.origin !== origin || route.request().method() !== 'GET') return route.abort()
    if (!path.startsWith('/api/')) {
      const file = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
      if (!file.startsWith(dist + sep)) return route.abort()
      const body = await readFile(file).catch(() => null)
      return body ? route.fulfill({ path: file }) : route.abort()
    }
    const offline = () => route.fulfill({ status: 503, json: { error: { message: '' } } })
    if (path === '/api/asset-folders' && brokenFolder) return offline()
    if (path === '/api/assets') {
      const params = Object.fromEntries(url.searchParams)
      calls.push(params)
      if (fail) return offline()
      if (stall) await stall
      if (!live) {
        if (old) {
          const from = Number(params.cursor || 0), end = from + Number(params.limit)
          return route.fulfill({ json: { items: all.slice(from, end), total: all.length, nextCursor: end < all.length ? String(end) : null } })
        }
        const matches = all.filter(a => a.name.includes(params.term))
        const start = (Number(params.page) - 1) * Number(params.limit)
        const json = { items: matches.slice(start, start + Number(params.limit)), page: Number(params.page),
          libraryTotal: all.length, total: matches.length, mediaCounts: { image: 0, video: 0, audio: 0, font: 0, doc: matches.length } }
        return route.fulfill({ json })
      }
    }
    if (live) return route.continue()
    if (path.endsWith('/harnesses')) return route.fulfill({ json: { items: [] } })
    return route.fulfill({ json: [] })
  })
  const shot = async name => { if (output) await page.screenshot({ path: resolve(output, name + '.png') }) }
  const scroll = page.locator('.mya-scroll')
  const files = page.locator('.mya-file-row')
  const search = page.getByRole('searchbox', { name: '搜索素材' })
  const jump = page.getByRole('textbox', { name: '前往页码' })
  const pager = page.getByRole('navigation', { name: '素材分页' })
  const ready = async () => page.locator('.mya-scroll[aria-busy="false"]').waitFor()
  const setTop = async value => {
    await scroll.evaluate((el, top) => el.scrollTo(0, top), value)
    await page.waitForFunction(top => document.querySelector('.mya-scroll')?.scrollTop === top, value)
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  }
  const top = async () => scroll.evaluate(el => el.scrollTop)
  const setPage = async n => {
    await jump.fill(String(n))
    await jump.press('Enter')
    await ready()
    assert.equal(await jump.inputValue(), String(n))
  }
  const first = async () => files.first().locator('b').innerText()
  fail = true
  brokenFolder = true
  await page.goto(origin + '/?view=assets')
  await page.getByText('素材库读取失败').waitFor()
  assert.equal(await page.locator('.lib-tools').count(), 0, '素材库初始读取失败时不显示上方筛选工具栏')
  assert.equal(await page.locator('.mya-page-warning').count(), 0, '素材库初始读取失败时不叠放文件夹读取失败横幅')
  assert.equal(await page.locator('.lib-import-btn').count(), 0, '素材库初始读取失败时不显示导入素材按钮')
  await shot('assets-initial-error')
  fail = false
  brokenFolder = false
  await page.getByRole('button', { name: '重试' }).click()
  await files.nth(79).waitFor()
  assert.equal(await page.locator('.lib-tools').count(), 1, '恢复后显示素材筛选工具栏')
  assert.equal(await page.locator('.lib-import-btn').count(), 1, '恢复后显示导入素材按钮')
  assert.equal(await page.locator('.mya-page-warning').count(), 0, '重试同步恢复文件夹列表后不再残留文件夹警告')
  assert.equal(await files.count(), 80)
  assert.equal(calls.length, 2)
  assert.match(await pager.innerText(), /313/)
  const pageOne = await first()
  await setTop(575)
  let release
  stall = new Promise(r => { release = r })
  await pager.getByRole('button', { name: '下一页' }).click()
  await page.locator('.mya-scroll[aria-busy="true"]').waitFor()
  // 跳过短请求防闪烁的过渡，确认慢翻页时提示实际可见。
  await page.waitForFunction(() => {
    const loader = document.querySelector('.mya-scroll .fm-state-loading')
    return loader && getComputedStyle(loader).opacity === '1'
  })
  await scroll.getByText('正在读取素材').waitFor()
  assert.equal(await files.count(), 0, '切页等待时不能选取上一页的素材')
  assert.equal(await pager.count(), 0, '新页未确认时不能沿用旧页码')
  await shot('paging-wait')
  stall = undefined
  release()
  await ready()
  assert.equal(await top(), 0)
  const pageTwo = await first()
  assert.notEqual(pageOne, pageTwo)
  await setTop(381)
  await setPage(1)
  assert.equal(await top(), 575)
  await setPage(2)
  assert.equal(await top(), 381)
  await search.fill('资料 25001')
  await ready()
  assert.equal(await first(), '资料 25001')
  assert.equal(await files.count(), 1)
  assert.equal(await pager.count(), 0)
  await shot('search-final-record')
  await page.reload()
  await files.first().waitFor()
  assert.equal(await search.inputValue(), '资料 25001')
  assert.equal(await files.count(), 1)
  await search.fill('')
  await ready()
  assert.equal(await jump.inputValue(), '2')
  assert.equal(await top(), 381)
  fail = true
  await pager.getByRole('button', { name: '下一页' }).click()
  await scroll.getByText('素材库读取失败').waitFor()
  assert.equal(await files.count(), 0, '目标页失败时不混入上一页结果')
  assert.equal(await pager.count(), 0)
  await shot('paging-error')
  fail = false
  await scroll.getByRole('button', { name: '重试', exact: true }).click()
  await ready()
  assert.equal(await jump.inputValue(), '3')
  assert.notEqual(await first(), pageTwo)
  await setPage(2)
  assert.equal(await first(), pageTwo)
  assert.equal(await top(), 381, '切页失败与恢复不覆盖已记录的滚动位置')
  await pager.getByRole('button', { name: '最后一页' }).click()
  await ready()
  assert.equal(await jump.inputValue(), '313')
  assert.equal(await files.count(), 41)
  await page.getByRole('button', { name: '列表视图' }).click()
  await page.locator('.mya-row').nth(40).waitFor()
  await setTop(602)
  await page.reload()
  await page.locator('.mya-row').nth(40).waitFor()
  assert.equal(await top(), 602)
  assert.equal(await jump.inputValue(), '313')
  await shot('last-page')
  await page.locator('.mya-row input').first().check()
  await setPage(2)
  await page.locator('.mya-row input').first().check()
  const deleteTrigger = page.locator('.mya-pickbar').getByRole('button', { name: '删除', exact: true })
  const dialog = page.locator('.fm-delete-dialog')
  const cancel = dialog.getByRole('button', { name: '取消', exact: true })
  for (const [width, height] of [[1440,900],[568,320],[390,844],[320,568]]) {
    await page.setViewportSize({ width, height })
    for (const theme of ['light', 'dark', 'tactile']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      await deleteTrigger.focus()
      await page.keyboard.press('Enter')
      await cancel.waitFor()
      await page.waitForFunction(() => document.activeElement?.textContent === '取消')
      assert.match(await dialog.innerText(), /已选 2 项.*其中 1 项/)
      assert.equal(await dialog.getByRole('button', { name: '仅删除本页的 1 项' }).count(), 1)
      await page.keyboard.press('Shift+Tab')
      assert.match(await page.evaluate(() => document.activeElement.textContent), /确认删除全部 2 项/)
      await page.keyboard.press('Tab')
      assert.ok(await cancel.evaluate(el => el === document.activeElement && el.matches(':focus-visible')))
      await page.waitForTimeout(80)
      assert.ok(await dialog.evaluate(el => {
        const r = el.getBoundingClientRect()
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1
          && el.scrollWidth <= el.clientWidth + 1 && Array.from(el.querySelectorAll('button')).every(button => {
            const box = button.getBoundingClientRect()
            return box.left >= r.left && box.right <= r.right && box.bottom <= r.bottom && box.top >= r.top
          })
      }), '删除确认应完整可见 ' + width + ' ' + theme)
      await shot('confirm-' + width + '-' + theme)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => document.activeElement?.closest('.mya-pickbar') && document.activeElement.textContent.includes('删除'))
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Escape')
  const before = calls.length
  stall = new Promise(r => { release = r })
  await search.fill('资料 22')
  await page.waitForRequest(r => new URL(r.url()).searchParams.get('term') === '资料 22')
  stall = undefined
  await search.fill('资料 25001')
  await ready()
  release()
  await page.waitForTimeout(220)
  assert.equal(calls.length, before + 2)
  assert.equal(await page.locator('.mya-row').count(), 1)
  assert.match(await scroll.innerText(), /资料 25001/)
  await search.fill('不存在的记录')
  await ready()
  await scroll.getByText('没有符合当前筛选的素材').waitFor()
  await scroll.getByRole('button', { name: '清空搜索' }).click()
  await ready()
  for (const [width, height] of [[390,844],[568,420],[810,720],[1440,900]]) {
    await page.setViewportSize({ width, height })
    for (const theme of ['light','dark','tactile']) {
      await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
      await page.waitForTimeout(80)
      assert.ok(await pager.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
      assert.ok(await page.locator('.mya-scope-btn span').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
        `五位数计数不应挤掉素材范围名称 ${width} ${theme}`)
      await shot('assets-list-' + width + '-' + theme)
    }
  }
  brokenFolder = true
  await page.reload()
  await page.getByText('文件夹暂时无法读取').waitFor()
  await page.locator('.mya-row').first().waitFor()
  brokenFolder = false
  await page.getByRole('button', { name: '重新读取' }).click()
  await page.getByText('文件夹暂时无法读取').waitFor({ state: 'hidden' })
  if (!live) {
    old = true
    const initialRequests = calls.length
    await page.reload()
    await page.locator('.mya-row').first().waitFor()
    await search.fill('资料 25001')
    await ready()
    assert.equal(calls.length - initialRequests, 126)
    assert.match(await scroll.innerText(), /资料 25001/)
  }
  assert.deepEqual(errors, [])
  console.log('通过 · 25,001 条，跳页、搜索、位置还原、跨页选择、重试、响应竞态、三主题与窄窗', live ? '隔离服务' : '本地夹具及旧服务')
} finally { await browser.close() }
