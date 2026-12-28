/** 真实聊天组件的隔离浏览器回归。构建到内存，切换系统和应用动效设置并快速追加内容。 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const entry = 'test:chat-motion.tsx'
const bundle = await build({
  root, publicDir: false, logLevel: 'error',
  plugins: [{
    name: 'chat-motion-fixture',
    resolveId: id => id === entry ? id : undefined,
    load: id => id === entry ? [
      "import { createRoot } from 'react-dom/client'",
      "import { useState } from 'react'",
      "import { StreamedText } from '@/features/chat/components/StreamedText'",
      "import { SpringDisclosure } from '@/features/chat/components/SpringDisclosure'",
      "import '@/styles/tokens.css'",
      'function View(){',
      '  const [open,setOpen]=useState(true), [text,setText]=useState("起点"), [live,setLive]=useState(true)',
      '  window.update = { setText, setOpen, setLive }',
      '  return <><SpringDisclosure open={open}><input aria-label="草稿"/><div id="lines" style={{height:48}} /></SpringDisclosure>',
      '  <StreamedText text={text} live={live}>{(value, settled) => <div id="stream" data-settled={settled}>{value}</div>}</StreamedText></>',
      '}',
      'createRoot(document.querySelector("main")).render(<View/>)',
    ].join("\n") : undefined,
  }],
  build: { write: false, rolldownOptions: { input: entry } },
})
const files = new Map(bundle.output.map(f => ['/' + f.fileName, f]))
const main = bundle.output.find(f => f.isEntry)
const styles = bundle.output.filter(f => f.fileName.endsWith('.css')).map(f => '<link rel="stylesheet" href="/' + f.fileName + '">').join('')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ reducedMotion: 'no-preference' })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const { pathname, origin } = new URL(route.request().url())
    if (origin !== 'http://127.0.0.1:5173') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: styles + '<main></main><script type="module" src="/' + main.fileName + '"></script>' })
    const file = files.get(pathname)
    return file ? route.fulfill({ body: file.code ?? file.source, contentType: file.type === 'chunk' ? 'text/javascript' : 'text/css' }) : route.abort()
  })
  await page.goto('http://127.0.0.1:5173/')
  const draft = page.getByRole('textbox')
  const stream = page.locator('#stream')
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await draft.fill('正在编辑')
  await page.evaluate(() => { window.original = document.activeElement; document.documentElement.dataset.motion = 'reduce' })
  await frame()
  assert.ok(await draft.evaluate(el => el === window.original && el === document.activeElement), '设置变更后输入框与焦点应保留')
  assert.equal(await draft.inputValue(), '正在编辑')
  const burst = '起点' + '第一个镜头写给清晨。第二个镜头移向江面。'.repeat(100)
  await page.evaluate(text => window.update.setText(text), burst)
  await frame()
  assert.equal(await stream.textContent(), burst)
  await page.evaluate(() => delete document.documentElement.dataset.motion)
  await frame()
  assert.equal((await stream.textContent()).length, burst.length, '重启动效不能让已显示文字回退')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await frame()
  assert.ok(await draft.evaluate(el => el === window.original && el === document.activeElement))
  await page.evaluate(() => window.update.setOpen(false))
  await draft.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.spring-disclosure').evaluate(el => el.getBoundingClientRect().height), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => window.update.setOpen(true))
  await draft.waitFor()
  await draft.focus()
  await page.evaluate(async () => {
    const node = document.querySelector('#lines')
    for (let i = 0; i < 32; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      node.style.height = 40 + i * 3 + 'px'
    }
  })
  await page.waitForFunction(() => {
    const host = document.querySelector('.spring-disclosure')
    return getComputedStyle(host).overflow === 'visible' && Math.abs(host.offsetHeight - host.firstElementChild.offsetHeight) <= 1
  })
  assert.equal(await draft.inputValue(), '正在编辑')
  await page.evaluate(() => { window.update.setText('已完成。'); window.update.setLive(false) })
  await page.locator('#stream[data-settled="true"]').waitFor()
  assert.equal(await stream.textContent(), '已完成。')
  assert.deepEqual(errors, [])
  console.log('通过 · 设置与系统减弱动效、输入和焦点保留、长文本不回退、折叠、32 帧连续变高、完整回复')
} finally { await browser.close() }
