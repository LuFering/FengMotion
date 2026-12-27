import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import path from 'node:path'
import { build } from 'esbuild'

const root = path.resolve(import.meta.dirname, '..')

test('制作中持续错误延迟显示，恢复立即移除，结束后无首版也可交给 AI 修复', async t => {
  let chromium
  try {
    chromium = createRequire(import.meta.url)('playwright').chromium
  } catch (err) {
    if (err.code === 'MODULE_NOT_FOUND') return t.skip('未安装 Playwright')
    throw err
  }
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const script = await build({
    absWorkingDir: root, bundle: true, format: 'esm', platform: 'browser', jsx: 'automatic', write: false,
    define: { 'process.env.NODE_ENV': '"production"' }, alias: { '@': path.join(root, 'src') },
    loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
    stdin: { loader: 'tsx', resolveDir: root, contents: `
      import { createRoot } from 'react-dom/client'
      import { flushSync } from 'react-dom'
      import { MonitorVisual } from '@/features/workbench/components/stage/MonitorVisual'
      const root = createRoot(document.body.appendChild(document.createElement('main')))
      window.show = (running, field) => flushSync(() => root.render(<MonitorVisual
        stage={{visuals:[], hasRun:false, requestOnly:false, lastRunStatus:'none'}}
        inspector={{handlers:{}}} liveStage="film" viewedPreview={null} creationRunning={running}
        live={{meta:null, buildError:null, runtimeError:null, ...(field ? {[field]:'src/Scene.tsx:19'} : {})}}
        backendCapability={{status:'supported'}} usedResources={[]} review={{brief:{original:''}, corrections:[]}}
        askAiLive={message => window.repair = message} />))
    ` },
  })
  await page.clock.install()
  await page.addScriptTag({ type: 'module', content: script.outputFiles[0].text })
  await page.waitForFunction(() => Boolean(window.show))
  const show = (running, field) => page.evaluate(args => window.show(...args), [running, field])
  const pending = page.locator('.fw-live-pending')
  const repair = page.getByRole('button', { name: '交给 AI 修复' })
  await show(true, 'buildError')
  await page.clock.fastForward(1000)
  await show(true, null)
  await page.clock.fastForward(2000)
  assert.equal(await pending.count(), 0)
  for (const field of ['buildError', 'runtimeError']) {
    await show(true, field)
    await page.clock.fastForward(1500)
    assert.equal(await pending.count(), 0)
    await page.clock.fastForward(1100)
    assert.match(await pending.getAttribute('title', { timeout: 2000 }), /Scene\.tsx:19/)
    assert.equal(await repair.count(), 0)
    await show(true, null)
    assert.equal(await pending.count(), 0)
  }
  await show(false, 'buildError')
  await repair.click({ timeout: 2000 })
  assert.match(await page.evaluate(() => window.repair), /Scene\.tsx:19/)
})
