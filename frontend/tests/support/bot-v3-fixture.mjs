/** 复用工作台的隔离 HTTP 夹具。预览帧、名册和项目回包只用于浏览器测试。 */
import { fileURLToPath } from 'node:url'
import { fixture, project } from '../workbench-fixture.mjs'

const preview = 'http://localhost:5188/'
const movie = fileURLToPath(new URL('../../public/fx-style-previews/swiss-motion.mp4', import.meta.url))
const composition = { id: 'Main', width: 640, height: 360, fps: 12, durationInFrames: 48 }
const version = {
  version: 1, createdAt: project.updatedAt, source: 'create', artifactPath: 'renders/v1.mp4',
  film: { kind: 'project-render', compositionId: composition.id, output: composition, sourceHash: 'first', sourceSnapshot: 'v1' },
}
const sequences = ['场景 · 主画面', '音频 · 配乐'].map((name, index) => ({
  id: 'seq' + index, name, parent: null, from: 0, duration: 48, type: index ? 'audio' : 'Sequence',
  fmNativeTrack: { id: 'lane' + index, name },
}))
const layers = ['主字幕', '片头标题', '色块'].map((name, index) => ({
  key: 'item' + index, name, text: name, src: 'src/Title.tsx:' + (index + 1) + ':1',
  kind: index === 2 ? 'shape' : 'text', ranges: [[index, 44]],
}))
const members = [
  ['subtitle', '小字', 'subtitle.reflow.v1'], ['review', '白白', 'render.repair.v1'], ['visual', '小帧', 'asset.repair.v1'],
  ['script', '小羽', 'script.outline.v1'], ['polish', '阿墨', 'copy.polish.v1'],
].map(([role, name, capability]) => ({ botId: role, role, name, capability }))
const snapshot = { items: [], roster: { members, bindings: [], detached: [],
  environment: { botId: 'environment', role: 'environment', name: '析境', capability: 'env.scout.v1' } } }
const assets = ['海岸晨光', '片头背景', '栈道', '潮汐', '航拍', '片尾'].map((name, i) => ({
  id: 'a' + i, name: name + '.jpg', demo: true, mediaType: 'image', mimeType: 'image/jpeg', sizeBytes: 102400,
  sourceType: 'imported', processingStatus: 'ready', availability: 'enabled', licenseStatus: i % 2 ? 'unknown' : 'allowed',
  tags: [], refs: [], reviewStatus: 'none', createdAt: project.updatedAt, updatedAt: project.updatedAt, etag: '1',
  thumbnailUrl: './frames/film/s0' + (i + 1) + '.jpg', fileUrl: './frames/film/s0' + (i + 1) + '.jpg',
}))
const workflow = {
  id: 'coast-flow', projectId: project.id, name: '海岸旅行短片', path: 'prompt-first', description: '',
  revision: 1, schemaVersion: 2, updatedAt: project.updatedAt, createdAt: project.updatedAt,
  nodes: ['prompt', 'create', 'review', 'delivery'].map((type, index) => ({
    id: type, type, position: { x: 60 + index * 370, y: 150 }, params: type === 'prompt' ? { text: '保留海浪声。' } : {},
  })),
  edges: [['prompt', 'doc', 'create', 'prompt'], ['create', 'render', 'review', 'render'],
    ['create', 'render', 'delivery', 'render'], ['review', 'notes', 'delivery', 'notes']]
    .map(([source, sourcePort, target, targetPort], i) => ({ id: 'edge' + i, source, sourcePort, target, targetPort })),
}

async function setup(page, base) {
  // 即使传入开发地址，也只从这个地址加载前端静态资源。API 始终交给 workbench-fixture。
  if (base) await page.route('http://127.0.0.1:5173/**', route => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.pathname.startsWith('/api/') || req.method() !== 'GET') return route.fallback()
    return route.continue({ url: new URL(url.pathname.slice(1) + url.search, base).href })
  })
  await page.route(preview + '**', route => {
    if (route.request().url().endsWith('/frame.mp4')) return route.fulfill({ path: movie })
    return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<body style="margin:0">
      <video muted preload="auto" style="width:100%;height:100%;object-fit:contain" src="/frame.mp4#t=1"></video>
      <script>
        const send = event => parent.postMessage({ fm: 'live', ...event }, '*')
        setTimeout(() => {
          send({ type: 'ready', composition: ${JSON.stringify(composition)}, frame: 12 })
          send({ type: 'tracks', sequences: ${JSON.stringify(sequences)} })
          send({ type: 'layers', items: ${JSON.stringify(layers)}, step: 1, fps: 12 })
        }, 100)
        addEventListener('message', ({data}) => { if (data.type === 'seek') send({ type: 'frame', frame: data.frame }) })
      </script>` })
  })
  await page.addInitScript(snapshot => {
    if (window !== window.top) return
    const http = window.fetch
    const streams = window.botTaskStreams = new Map()
    window.fetch = (url, options) => {
      const path = String(url.url || url)
      if (!path.endsWith('/bot-tasks/stream')) return http(url, options)
      const projectId = decodeURIComponent(path.split('/').at(-3))
      const previous = streams.get(projectId)
      const stream = new ReadableStream({ start(controller) {
        const channel = {
          connections: (previous?.connections ?? 0) + 1,
          emit(data) {
            channel.latest = data
            controller.enqueue(new TextEncoder().encode('event: bot_task.snapshot\ndata: ' + JSON.stringify(data) + '\n\n'))
          },
        }
        streams.set(projectId, channel)
        channel.emit(previous?.latest ?? snapshot)
        options?.signal?.addEventListener('abort', () => {
          channel.emit = undefined
          if (controller.desiredSize !== null) controller.close()
        })
      } })
      return Promise.resolve(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } }))
    }
  }, snapshot)
}

export async function openStudio(theme, base) {
  const projects = [project]
  const writes = []
  const roles = { scene: 'review', media: 'visual', text: 'subtitle', shape: 'visual', background: 'visual', audio: 'polish' }
  let presets = { revision: 0, items: ['产品宣传', '知识口播', '双语短剧'].map((name, i) =>
    ({ name, maxChars: [14, 16, 12][i], mode: 'review', roles })) }
  let release
  const pending = new Promise(resolve => { release = resolve })
  const page = await fixture(theme, true, async ({ path, request, reply, route }) => {
    if (request.method() === 'POST') writes.push(path)
    if (path.endsWith('/models')) {
      await reply({ items: [
        { id: 'gpt-5.5', label: '示例模型', isDefault: true, reasoningEfforts: ['low', 'medium', 'high'] },
        { id: 'storyboard', label: '分镜测试模型', reasoningEfforts: ['low', 'medium', 'high'] },
      ] })
    } else if (path.endsWith('/environments')) {
      await reply({ items: [{ id: 'harbor', name: '海港取景', fileCount: 2, displaySource: '授权资料',
        liveCaptures: [], capabilities: {}, warnings: [], assets: [], designTokens: [], includePaths: [] }] })
    } else if (path === '/bot-members/presets') {
      if (request.method() === 'POST') {
        const next = request.postDataJSON()
        if (presets.revision !== next.revision) throw new Error('轨道方案版本冲突')
        presets = { ...next, revision: next.revision + 1 }
      }
      await reply(presets)
    } else if (path === '/projects' && request.method() === 'POST') {
      await pending
      const created = { ...project, name: request.postDataJSON().name, id: 'spring', rootPath: 'projects/spring' }
      projects.push(created)
      await reply(created)
    } else if (path === '/projects') await reply({ items: projects })
    else if (path === '/projects/spring') await reply(projects[1])
    else if (path === '/projects/spring/chat-sessions') {
      const session = { id: 'flower', projectId: 'spring', title: '春日', createdAt: project.updatedAt, updatedAt: project.updatedAt, messageCount: 0 }
      await reply(request.method() === 'POST' ? session : { items: [session] })
    } else if (path === '/projects/spring/scene') await reply({ projectId: 'spring', initialized: false, version: 0 })
    else if (path === '/projects/spring/source/state') await reply({ projectId: 'spring', version: 0, status: 'empty' })
    else if (path.startsWith('/projects/spring/') && path.endsWith('/messages')) await reply({ items: [] })
    else if (path === '/projects/coast/scene') await reply({ ...version, projectId: project.id, initialized: true })
    else if (path === '/projects/coast/scene/versions') await reply({ items: [version] })
    else if (path === '/projects/coast/source/state') await reply({ projectId: project.id, sourceHash: 'draft', renderedSourceHash: 'first',
      version: 1, dirty: true, status: 'dirty', operationBusy: false, artifactPath: version.artifactPath })
    else if (path.endsWith('/live-preview')) await reply({ url: preview })
    else if (path.endsWith('/artifacts/content')) await route.fulfill({ path: movie })
    else if (path.endsWith('/workflow/film')) await reply({ ready: true })
    else if (path.endsWith('/workflow')) await reply({ initialized: true, toolAvailable: true })
    else if (path.endsWith('/workflow/preview-image-capability')) await reply({ supported: true, baseVersionCheck: true, atomicCorrection: true, correctionRetryId: true })
    else if (path.endsWith('/bot-tasks')) await reply(snapshot)
    else if (path === '/assets') {
      const scope = new URL(request.url()).searchParams.get('scope')
      const items = scope?.startsWith('proj:') ? assets.map(asset => ({ ...asset, projectId: scope.slice(5) })) : assets
      await reply({ items, total: items.length, nextCursor: null })
    }
    else if (path === '/reference-videos') await reply({ items: [{
      id: 'opening', title: '开场节奏', durationMs: 4000, demo: true, assetId: null, fileUrl: null,
      thumbnailUrl: null, status: 'pending', tags: [], source: 'fixture', description: '', segmentCount: 0, createdAt: project.updatedAt,
    }] })
    else if (path === '/reference-preferences') await reply({ favorites: [], recent: [] })
    else if (path === '/reference-collections') await reply([])
    else if (path === '/local-documents') await reply([{ namespace: 'workflow', id: workflow.id, projectId: project.id, revision: 1, data: workflow, deleted: false }])
    else if (path.endsWith('/production')) await reply({ source: { projectId: project.id, version: 1, sourceHash: 'draft', status: 'dirty', dirty: true }, hasDraft: true })
    else if (['/skills', '/skill-packages', '/workflow-presets'].includes(path) || path.endsWith('/skill-films') || path.endsWith('/mapping-jobs')) await reply([])
    else return false
    return true
  }, 'production', page => setup(page, base))
  const emitTasks = async (items, detached = [], id = project.id) => {
    await page.waitForFunction(id => !!window.botTaskStreams.get(id)?.emit, id)
    const data = { items, roster: { ...snapshot.roster, detached } }
    await page.evaluate(({ id, data }) => window.botTaskStreams.get(id).emit(data), { id, data })
  }
  return { page, writes, projects, release, emitTasks }
}
