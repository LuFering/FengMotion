// 显式启动的在线验收，普通 node --test tests/*.test.mjs 不会调用模型。
// 在 frontend 完成生产构建后执行 node tests/workflow-editor.live.mjs --live <后端 JAR>。
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createWriteStream, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const [, , flag, jar] = process.argv
assert(flag === '--live' && jar && existsSync(jar), '需显式指定 --live <后端 JAR>，会调用在线模型')
execFileSync('ffprobe', ['-version'])
const { chromium } = createRequire(import.meta.url)('playwright')
const frontend = fileURLToPath(new URL('..', import.meta.url))
const dist = join(frontend, 'dist')
assert(existsSync(join(dist, 'index.html')), '请先执行 npm run build')
const engine = { harness: 'codex', model: 'gpt-6.3-astra', reasoningEffort: 'medium' }
const output = mkdtempSync(join(tmpdir(), 'fm-workflow-live-'))
console.log('隔离验收目录', output)
const chrome = process.env.FENGMOTION_CHROME || chromium.executablePath()
assert(existsSync(chrome), '请用 FENGMOTION_CHROME 指定渲染浏览器')
const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
page.setDefaultTimeout(25000)
const server = spawn(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/java') : 'java', [
  '-jar', resolve(jar), '--server.address=127.0.0.1', '--server.port=0',
  '--fengmotion.data-dir=' + join(output, 'data'),
  '--fengmotion.workspace-root=' + join(output, 'projects'),
  '--fengmotion.retrieval.enabled=false', '--fengmotion.retrieval.embedding.api-key=',
  '--fengmotion.workflow.dir=' + join(frontend, 'workflow-v0.1.1'),
  '--fengmotion.remotion.project-dir=' + resolve(frontend, '../backend/remotion'),
  '--fengmotion.remotion.node-modules=' + join(frontend, 'node_modules'),
  '--fengmotion.remotion.browser=' + chrome,
  '--fengmotion.live-preview.project-dir=' + join(frontend, 'live-preview'),
  '--fengmotion.harness.working-directory=' + output,
  '--fengmotion.harness.bin=' + join(output, 'disabled'),
  '--fengmotion.workflow.agent-timeout-seconds=420',
  ...['agy', 'opencode', 'claude'].map(id => '--fengmotion.harness.' + id + '-bin=' + join(output, 'disabled')),
], { cwd: output, stdio: ['ignore', 'pipe', 'pipe'] })
const log = createWriteStream(join(output, 'server.log'))
server.stdout.pipe(log, { end: false })
server.stderr.pipe(log, { end: false })

async function ready() {
  const lines = createInterface({ input: server.stdout })
  const timeout = setTimeout(() => lines.close(), 60000)
  server.once('error', error => lines.emit('error', error))
  try {
    for await (const line of lines) {
      const port = line.match(/Tomcat started on port (\d+)/)?.[1]
      if (port) return 'http://127.0.0.1:' + port
    }
    throw new Error('隔离后端启动失败，见 server.log')
  } finally {
    clearTimeout(timeout)
    lines.close()
    server.stdout.resume() // readline 关闭时会暂停原流，继续把后端日志写入验收目录。
  }
}

async function verify(origin) {
  async function api(path, body) {
    const res = await fetch(origin + '/api' + path, body && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    assert(res.ok, path + ' HTTP ' + res.status)
    return res.json()
  }
  const { items } = await api('/harnesses/codex/models')
  const model = items.find(item => item.id === engine.model)
  assert(model?.reasoningEfforts?.includes(engine.reasoningEffort), 'Codex 目录缺少指定模型或强度')
  console.log('已查验模型目录', engine)
  const project = await api('/projects', {
    name: '潮汐 · 晨光', width: 960, height: 540, fps: 24, targetDurationMs: 2000,
  })
  assert(project.rootPath.startsWith(join(output, 'projects') + sep))
  const errors = [], posts = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(({ baseUrl, engine }) => {
    localStorage.setItem('fengmotion:api-config:v1', JSON.stringify({ baseUrl }))
    localStorage.setItem('fengmotion:engine-selection', JSON.stringify(engine))
  }, { baseUrl: origin + '/api', engine })
  // 只提供本地构建的静态资源，所有 API、媒体请求都直达隔离后端。
  await page.route('**/*', route => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname.startsWith('/api/')) {
      if (request.method() === 'POST') posts.push(url.pathname)
      return route.continue()
    }
    const path = resolve(dist, url.pathname.slice(1) || 'index.html')
    return path.startsWith(dist + sep) ? route.fulfill({ path }) : route.abort()
  })
  const button = name => page.getByRole('button', { name, exact: true })
  const node = id => page.locator('.react-flow__node[data-id="n-' + id + '"]')
  const run = async () => {
    const runs = (await api('/local-documents')).filter(d => d.namespace === 'workflow-run' && !d.deleted)
    assert.equal(runs.length, 1)
    assert.equal(runs[0].data.projectId, project.id)
    return runs[0].data
  }
  await page.goto(origin + '/?view=methods')
  await button('新建工作流').first().click()
  await page.locator('.wf-new-name input').fill('潮汐片头')
  await page.locator('.wf-preset').filter({ hasText: '不限定题材' }).click()
  await node('prompt').click()
  await page.locator('.wfe-inspector textarea').first().fill(
    '直接制作 2 秒 960×540 24fps（共 48 帧）横版无声片头。极简扁平矢量风，深蓝底，橘色太阳从一层流动的青色波浪后升起，标题「潮汐」淡入。仅需一个简短场景，无需联网、确认或额外素材。直接修改工程源码，系统负责渲染。')
  await button('保存').click()
  await page.locator('.wfe-project-chip').click()
  await page.locator('.wfe-project-picker button').first().click()
  await page.getByText(project.name, { exact: true }).last().click()
  await page.locator('.wfe-application').getByRole('button', { name: '关联制作项目' }).click()
  await button('制作并渲染').waitFor()
  if (await button('关闭项目关联').isVisible()) await button('关闭项目关联').click()
  const jobs = '/projects/' + project.id + '/creation-jobs'
  const accepted = page.waitForResponse(res => res.url() === origin + '/api' + jobs && res.request().method() === 'POST')
  await button('制作并渲染').click()
  assert((await accepted).ok())
  const initial = await run()
  assert.equal(initial.status, 'running')
  const requestId = initial.nodeRequestIds['n-create:0']
  assert(requestId)
  console.log('已提交制作', requestId)
  await page.reload()
  await button('进入画布').click()
  await button('接回运行').click()
  await button('停止').waitFor()
  await button('停止').waitFor({ state: 'hidden', timeout: 600000 })
  const pending = await run()
  assert.equal(pending.id, initial.id)
  assert.equal(pending.status, 'awaiting_info', pending.events.at(-1)?.message)
  assert.equal(pending.nodeIO['n-delivery'].outputs.status, 'awaiting_review')
  const render = pending.nodeIO['n-create'].outputs.render
  assert.equal(render.state, 'rendered')
  assert.equal(render.runId, initial.id)
  assert.equal(render.version, 1)
  const source = resolve(project.rootPath, render.artifactPath)
  assert(source.startsWith(project.rootPath + sep))
  const probe = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate,nb_frames', '-of', 'json', source,
  ]))
  // FFprobe 也可能返回 side_data_list 等容器附加信息。
  assert.equal(probe.streams.length, 1)
  const { width, height, r_frame_rate: fps, nb_frames: frames } = probe.streams[0]
  assert.deepEqual({ width, height, fps, frames }, { width: 960, height: 540, fps: '24/1', frames: '48' })
  console.log('已核对渲染文件', render.artifactPath, probe.streams[0])
  await button('去审片').click()
  const video = page.getByLabel('审片预览 v1')
  await video.evaluate(async el => {
    el.muted = true
    await el.play()
  })
  await page.waitForFunction(() => document.querySelector('.wfe-inspector video')?.currentTime > 0.2)
  await video.evaluate(el => el.pause())
  assert.equal(await button('按审片交付').count(), 0)
  // 仅在本次新建的验收项目里测试人工审片按钮，不代表自动视觉审片。
  await button('审片通过').click()
  await button('保存').click()
  await button('按审片交付').click()
  await page.locator('.wfe-artifact').getByRole('button', { name: '下载' }).waitFor()
  const delivered = await run()
  assert.equal(delivered.id, initial.id)
  assert.equal(delivered.status, 'completed')
  assert.equal(delivered.nodeIO['n-delivery'].outputs.delivered, true)
  assert.deepEqual(delivered.nodeIO['n-delivery'].outputs.render, render)
  await page.reload()
  await button('进入画布').click()
  await button('运行记录').click()
  await page.getByRole('tab', { name: '产物' }).click()
  await button('查看').click()
  await page.waitForFunction(() => document.querySelector('.wfe-artifact-video')?.videoWidth === 960)
  await button('返回产物列表').click()
  const [file] = await Promise.all([page.waitForEvent('download'), button('下载').click()])
  const download = join(output, 'download.mp4')
  await file.saveAs(download)
  assert(readFileSync(source).equals(readFileSync(download)), '下载文件与渲染源文件不一致')
  const records = await api(jobs)
  assert.equal(records.length, 1)
  assert.equal(records[0].requestId, requestId)
  assert.equal(records[0].state, 'rendered')
  assert.deepEqual(records[0].selection, engine)
  assert.equal(posts.filter(path => path.endsWith('/creation-jobs')).length, 1)
  assert.equal(posts.filter(path => path.endsWith('/workflow/init')).length, 1)
  assert.deepEqual(errors, [])
  console.log('已核对接回、审片、交付与下载', download)
}

try {
  await verify(await ready())
  console.log('工作流制作与渲染在线验收已通过')
} catch (error) {
  await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {})
  throw error
} finally {
  await browser.close()
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const closed = once(server, 'close')
    server.kill()
    const timeout = setTimeout(() => server.kill('SIGKILL'), 20000)
    await closed
    clearTimeout(timeout)
  }
  log.end()
}
