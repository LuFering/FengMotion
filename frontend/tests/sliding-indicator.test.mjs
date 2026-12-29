import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { build } from 'esbuild'

const src = resolve(import.meta.dirname, '../src')
const read = file => readFileSync(resolve(src, file), 'utf8')

test('独立滑块与页面原有的选中语义共同保留', () => {
  for (const [file, container, semantics] of [
    ['app/SidebarNav', 'hm-nav', 'aria-current'],
    ['app/AppShell', 'hm-rail-recent-list', 'aria-current'],
    ['features/settings/SettingsScreen', 'set-nav', 'aria-current'],
    ['features/settings/components/SettingsParts', 'ch-tabs', 'aria-checked'],
    ['features/workbench/components/ConsoleChrome', 'wb-console-tablist', 'aria-selected'],
    ['features/workbench/components/ConsoleChrome', 'wb-console-rail', 'aria-current'],
    ['features/workbench/components/topbar/TopBarLiveToggle', 'wb-topbar-source', 'aria-checked'],
    ['features/library/LibraryHeaderTabs', 'lib-tabs', 'aria-current'],
    ['features/bots/components/BotTaskList', 'bt-task-scroll', 'data-selected'],
  ]) {
    const source = read(file + '.tsx')
    assert.match(source, /useSlidingIndicator\(/, file)
    if (container === 'set-nav') {
      assert.match(source, /set-sidebar fm-slide/)
      assert.match(source, /set-nav fm-slide/)
      assert.match(source, /navThumb = <span className="fm-slide-thumb" aria-hidden="true"/)
      assert.match(source, /aria-current=\{active/)
      continue
    }
    const start = source.indexOf('className="' + container + ' fm-slide')
    assert.ok(start >= 0, container)
    assert.match(source.slice(start), new RegExp('className="fm-slide-thumb" aria-hidden="true"[\\s\\S]*?' + semantics + '='), file)
  }
  assert.doesNotMatch(read('features/workbench/styles/workbench/tokens.css'), /\.fm-seg/)
})

// Exercise the actual React components and computed CSS without a development
// server or network. Playwright is optional in a plain frontend installation.
const require = createRequire(import.meta.url)
let browser, page
before(async () => {
  let chromium
  try { chromium = require('playwright').chromium } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error
    return
  }
  browser = await chromium.launch()
  page = await browser.newPage()
  const bundle = await build({
    bundle: true, write: false, jsx: 'automatic', alias: { '@': src },
    stdin: { loader: 'tsx', resolveDir: src, contents: `
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { SegmentedControl } from '@/shared/ui/segmented-control'
      import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
      const root = createRoot(document.body.appendChild(document.createElement('main')))
      const options = ['A', 'Wider option', 'C'].map(value => ({ value, label: value }))
      function List({ active }) {
        const ref = useSlidingIndicator({ activeKey: active, selector: '[data-picked]' })
        return <div ref={ref} className="fm-slide" style={{height:60,width:115,overflow:'auto',border:'2px solid',padding:4}}>
          <span className="fm-slide-thumb" aria-hidden="true" />
          <section>{[0,1,2,3].map(i =>
            <div key={i} data-picked={active === i || undefined} style={{height:24+i, width:160+i}} />
          )}</section>
        </div>
      }
      window.list = active => flushSync(() => root.render(<List active={active} />))
      function Grid({ active }) {
        const ref = useSlidingIndicator({ activeKey: active })
        return <div ref={ref} className="fm-slide" style={{display:'grid', gridTemplateColumns:'50px 80px'}}>
          <span className="fm-slide-thumb" aria-hidden="true" />
          {[0,1,2,3].map(i => <button key={i} data-key={i} data-picked={active === i || undefined}>{i}</button>)}
        </div>
      }
      window.grid = active => flushSync(() => root.render(<Grid active={active} />))
      window.seg = (value, orientation, fit) => flushSync(() => root.render(
        <SegmentedControl value={value} orientation={orientation} fit={fit}
          options={options} ariaLabel="选择" onChange={next => window.seg(next, orientation, fit)} />
      ))
    ` },
  })
  await page.addStyleTag({ content: '* {box-sizing:border-box}' + read('styles/tokens.css') + read('styles/sliding-indicator.css') })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
})

after(async () => { await browser?.close() })

function check(name, run) {
  test(name, async t => {
    if (!page) return t.skip('本地未安装 Playwright')
    await run()
  })
}

const settled = () => page.evaluate(async () => {
  await new Promise(requestAnimationFrame)
  await Promise.all(document.getAnimations().map(a => a.finished))
})
function aligned() {
  return page.evaluate(() => {
    const active = document.querySelector('[data-picked], [aria-selected="true"]').getBoundingClientRect()
    const thumb = document.querySelector('.fm-slide-thumb').getBoundingClientRect()
    return ['x', 'y', 'width', 'height'].every(key => Math.abs(active[key] - thumb[key]) < 0.1)
  })
}

check('首次定位与隐藏恢复无飞入，嵌套项使用滚动内容坐标，显隐与尺寸变化立即补测', async () => {
  const first = await page.evaluate(() => {
    window.list(2)
    const thumb = document.querySelector('.fm-slide-thumb')
    return [thumb.style.transform, getComputedStyle(thumb).transitionDuration]
  })
  assert.deepEqual(first, ['translate3d(4px, 53px, 0px)', '0s'])
  await settled()
  await page.evaluate(() => {
    document.querySelector('.fm-slide').scrollTo(24, 30)
    window.list(3)
  })
  await settled()
  assert.ok(await aligned())
  await page.evaluate(() => window.list(-1))
  await settled()
  assert.equal(await page.locator('.fm-slide-thumb[data-hidden]').evaluate(el => getComputedStyle(el).opacity), '0')
  assert.equal(await page.evaluate(() => {
    window.list(1)
    return getComputedStyle(document.querySelector('.fm-slide-thumb')).transitionDuration
  }), '0s')
  await settled()
  await page.evaluate(() => {
    window.resizeSlides = 0
    document.querySelector('.fm-slide-thumb').addEventListener('transitionrun', event => {
      if (event.propertyName === 'transform') window.resizeSlides++
    })
    document.querySelector('[data-picked]').style.width = '94px'
  })
  await page.waitForFunction(() => document.querySelector('.fm-slide-thumb').style.width === '94px')
  await settled()
  assert.equal(await page.evaluate(() => window.resizeSlides), 0)
  assert.ok(await aligned())
  await page.evaluate(() => { document.querySelector('.fm-slide').style.display = 'none' })
  await page.waitForSelector('.fm-slide-thumb[data-hidden]', { state: 'attached' })
  await page.evaluate(() => { document.querySelector('.fm-slide').style.display = '' })
  await page.waitForSelector('.fm-slide-thumb:not([data-hidden])')
  assert.ok(await aligned())
  // A dialog can be just under its final size when the next selection commits.
  // Layout dimensions may themselves be fractional, even when scale is 1.
  await page.evaluate(() => {
    document.querySelector('.fm-slide').style.width = '115.375px'
    document.querySelector('main').style.transform = 'scale(.998)'
    window.list(3)
  })
  await settled()
  await page.evaluate(() => { document.querySelector('main').style.transform = '' })
  assert.ok(await aligned())
})

check('显式键定位不等宽选项，同一行平滑滑移，跨行立即贴合', async () => {
  await page.evaluate(() => window.grid(0))
  await settled()
  const sliding = index => page.evaluate(i => {
    window.grid(i)
    return document.querySelector('.fm-slide-thumb').getAnimations().some(a => a.transitionProperty === 'transform')
  }, index)
  assert.equal(await sliding(1), true)
  await settled()
  assert.ok(await aligned())
  assert.equal(await sliding(3), false)
  assert.ok(await aligned())
  await settled()
  assert.equal(await sliding(0), false)
  assert.ok(await aligned())
})

check('等宽横排、内容自适应、竖排，方向键按轴移动焦点并循环选择', async () => {
  await page.evaluate(() => window.seg('A'))
  const tabs = page.getByRole('tab')
  const widths = () => tabs.evaluateAll(items => items.map(item => item.offsetWidth))
  assert.equal(new Set(await widths()).size, 1)
  await page.evaluate(() => window.seg('A', 'horizontal', 'content'))
  await settled()
  assert.ok((await widths())[1] > (await widths())[0])
  await tabs.first().press('Control+ArrowRight')
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
  await tabs.first().press('ArrowRight')
  await settled()
  assert.equal(await page.locator('[aria-selected="true"]:focus').textContent(), 'Wider option')
  assert.ok(await aligned())
  await tabs.nth(1).press('Home')
  await tabs.first().press('ArrowLeft')
  assert.equal(await page.locator('[aria-selected="true"]:focus').textContent(), 'C')
  await page.evaluate(() => window.seg('C', 'vertical', 'content'))
  await settled()
  assert.equal(await page.getByRole('tablist').getAttribute('aria-orientation'), 'vertical')
  await tabs.last().press('ArrowRight')
  assert.equal(await tabs.last().getAttribute('aria-selected'), 'true')
  await tabs.last().press('ArrowDown')
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
  await tabs.first().press('ArrowUp')
  await settled()
  assert.equal(await page.locator('[aria-selected="true"]:focus').textContent(), 'C')
  assert.ok(await aligned())
})

check('应用偏好和系统减弱动效均将滑块过渡归零，保留选中位置', async () => {
  await page.evaluate(() => window.seg('A'))
  await settled()
  const duration = () => page.locator('.fm-slide-thumb').evaluate(el => getComputedStyle(el).transitionDuration)
  assert.match(await duration(), /0\.2s/)
  await page.evaluate(() => { document.documentElement.dataset.motion = 'reduce'; window.seg('C') })
  assert.equal(await duration(), '0s')
  assert.ok(await aligned())
  await page.evaluate(() => { delete document.documentElement.dataset.motion })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => window.seg('A'))
  assert.equal(await duration(), '0s')
  assert.ok(await aligned())
})
