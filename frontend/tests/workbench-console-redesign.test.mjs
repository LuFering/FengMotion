import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { startViteForModules } from './support/fake-studio.mjs'

let server, files, consoleRoute, mergeExecutionLog
before(async () => {
  server = await startViteForModules()
  const load = name => server.ssrLoadModule('/src/features/workbench/model/' + name + '.ts')
  files = await load('projectFiles')
  consoleRoute = (await load('workbenchConsole')).consoleRoute
  mergeExecutionLog = (await load('executionLog')).mergeExecutionLog
})
after(async () => { await server?.close() })

const file = (path, kind = 'file') => ({ path, kind, name: path.split('/').pop() })
test('路径按精确、完整后缀、唯一文件名解析，保留服务端路径且不猜测同名文件', () => {
  const resolve = files.resolveProjectFilePath
  const list = ['src/scenes/Intro.tsx', 'src/other/Intro.tsx', 'notes/分镜.md', 'a.ts', 'other/a.ts'].map(path => file(path))
  assert.equal(resolve('./a.ts', list), 'a.ts')
  assert.equal(resolve('/src/scenes/Intro.tsx', list), 'src/scenes/Intro.tsx')
  assert.equal(resolve('.\\scenes\\Intro.tsx', list), 'src/scenes/Intro.tsx')
  assert.equal(resolve('project/src/other/Intro.tsx', list), 'src/other/Intro.tsx')
  assert.equal(resolve('old/分镜.md', list), 'notes/分镜.md')
  assert.equal(resolve('Intro.tsx', list), null)
  assert.equal(resolve('scenes/Intro.tsx', [...list, file('extra/scenes/Intro.tsx')]), null)
  assert.equal(resolve('notes/unknown.pdf', list), null)
  assert.equal(resolve('', list), null)
})

test('一级页签与兼容的执行日志路由', () => {
  for (const tab of ['task', 'review']) assert.deepEqual(consoleRoute(tab), { tab: 'versions', history: 'task' })
  for (const tab of ['chat', 'sheet', 'files', 'versions']) assert.deepEqual(consoleRoute(tab), { tab, history: 'versions' })
  for (const tab of ['brief', 'settings', 'scene']) assert.equal(consoleRoute(tab).tab, 'chat')
})

test('多模态分流、成片来源与分类内搜索', () => {
  for (const [kind, extensions] of Object.entries({
    image: 'png jpg jpeg webp gif svg', video: 'mp4 mov webm mkv avi', audio: 'mp3 wav m4a flac',
    markdown: 'md', text: 'ts tsx js jsx json css html py sh txt csv', binary: 'zip pdf dat',
  })) for (const ext of extensions.split(' ')) assert.equal(files.previewKind(file('X.' + ext.toUpperCase())), kind, ext)
  assert.equal(files.previewKind(file('sound', 'audio')), 'audio')
  const list = [file('renders/film.mp4'), file('assets/sea.png'), file('notes/brief.md'), file('src/Intro.tsx'),
    file('music.wav'), file('notes/text.csv', 'document'), file('other/output.webm'), file('logo.pdf', 'document')]
  const filter = (group, query = '') => files.filterProjectFiles(list, group, query, new Set(['other/output.webm'])).map(x => x.name)
  assert.deepEqual(filter('媒体'), ['film.mp4', 'sea.png', 'music.wav', 'output.webm'])
  assert.deepEqual(filter('文稿'), ['brief.md', 'text.csv', 'logo.pdf'])
  assert.deepEqual(filter('源码'), ['Intro.tsx'])
  assert.deepEqual(filter('成片'), ['film.mp4', 'output.webm'])
  assert.deepEqual(filter('全部', ' SRC\\intro '), ['Intro.tsx'])
  assert.deepEqual(filter('媒体', 'notes'), [])
})

test('文本流最多读取 512 KB，跨块中文保持完整，超限立刻取消', async () => {
  const size = 512 * 1024
  assert.equal(files.TEXT_LIMIT, size)
  const exact = 'a'.repeat(size - 3) + '字'
  assert.deepEqual(await files.readPreviewText(new Response(exact)), { text: exact, truncated: false })
  let cancelled = false
  const source = new ReadableStream({
    start(controller) {
      const bytes = new TextEncoder().encode('海浪')
      controller.enqueue(new TextEncoder().encode('b'.repeat(size - 4)))
      controller.enqueue(bytes.slice(0, 2))
      controller.enqueue(bytes.slice(2))
    },
    cancel() { cancelled = true },
  })
  const preview = await files.readPreviewText(new Response(source))
  assert.equal(cancelled, true)
  assert.equal(preview.truncated, true)
  assert.equal(preview.text, 'b'.repeat(size - 4) + '海')
  await assert.rejects(files.readPreviewText(new Response('', { status: 404 })))
})

test('执行日志按实际时间合并任务，排除演示、其他项目和重复的 Bot 创作作业', () => {
  const time = day => '2026-12-0' + day + 'T12:00:00Z'
  const projectId = 'coast'
  const jobs = [{ id: 'render', kind: 'render', at: time(4) }, { id: 'edit', kind: 'creation', requestId: 'edit', at: time(1) },
    { id: 'duplicate', kind: 'creation', requestId: 'copy', at: time(3) }]
  const task = { taskId: 'review', botId: 'review', projectId, state: 'running', startedAt: Date.parse(time(2)), updatedAt: time(5) }
  const bot = { id: 'copy', projectId, startedAt: time(3), state: 'completed' }
  const wf = { id: 'wf', projectId, workflowId: 'line', startedAt: time(5), status: 'completed', executionMode: 'project', demo: false }
  const log = filter => mergeExecutionLog(projectId, jobs, [task, { ...task, projectId: 'else' }], [],
    [bot, { ...bot, id: 'else', projectId: 'else' }], [wf, { ...wf, demo: true }, { ...wf, projectId: 'else' }, { ...wf, executionMode: 'evaluation' }], filter)
  assert.deepEqual(log('全部').map(x => x.id), ['workflow:wf', 'render', 'local:copy', 'crew:review', 'edit'])
  assert.deepEqual(log('Bot').map(x => x.target.projectId), [projectId, projectId])
  assert.deepEqual(log('创作与出片').map(x => x.kind), ['render', 'creation'])
  assert.deepEqual(log('工作流').map(x => x.workflowId), ['line'])
})
