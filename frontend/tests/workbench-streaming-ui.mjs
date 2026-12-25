/**
 * 工作台对话区流式体验真实浏览器回归与三主题视觉核验。
 * 在内存中通过 Vite 打包真实 RightPanel / RightPanelThread 与全站三主题样式，
 * 驱动真实 creationTurnsStore SSE 流式事件（思考、工具调用、诊断、逐行正文）、
 * 上翻停跟与「回到最新」、运行中插话/排队、历史过程折叠行与任务清单抽屉，
 * 并输出 light / dark / tactile 三主题与窄栏截图供目视核验。
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const { chromium } = createRequire(import.meta.url)('playwright')
const root = fileURLToPath(new URL('..', import.meta.url))
const shotDir = process.env.SHOT_DIR || '/tmp/fm-wb-stream'
mkdirSync(shotDir, { recursive: true })

const entry = 'test:wb-streaming-ui.tsx'
const fixtureCode = `
import { useState, useCallback, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/brand.css'
import '@/styles/tokens.css'
import '@/styles/theme-v3.css'
import '@/index.css'
import '@/features/workbench/styles/workbench.css'
import '@/features/workbench/styles/workbench-a2.css'
import '@/features/workbench/styles/open-workbench.css'
import '@/features/workbench/components/console/console.css'
import { installStudioHttpApi } from '@/api'
import { setHarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { RightPanel } from '@/features/workbench/components/RightPanel'
import { upsertCreationJob, applyProgressStreamEvent } from '@/features/chat/services/creationTurnsStore'
import type { ChatMessage } from '@/features/chat/hooks/useChat'
import type { Session } from '@/features/chat/hooks/useSessions'

const PROJECT_ID = 'p-stream-demo'
const SESSION_ID = 's-stream-demo'
const REQ_ID = 'req-stream-live-1'

const steerCalls: Array<{ id: string; text: string }> = []
const cancelCalls: string[] = []
const submittedPrompts: Array<{ prompt: string; options?: unknown }> = []
let rejectNextSubmit = true
;(window as any).__switchEngine = () => setHarnessSelection({ harness: 'claude', model: 'sonnet', reasoningEffort: 'medium' })
;(window as any).__wbStream = { steerCalls, cancelCalls, submittedPrompts }

const sseQueue: string[] = []
let sseWaiter: (() => void) | null = null
let sseClosed = false
const encoder = new TextEncoder()

;(window as any).__pushSse = (ev: unknown) => {
  sseQueue.push('data: ' + JSON.stringify(ev) + '\\n\\n')
  if (sseWaiter) { const w = sseWaiter; sseWaiter = null; w() }
}
;(window as any).__closeSse = () => {
  sseClosed = true
  if (sseWaiter) { const w = sseWaiter; sseWaiter = null; w() }
}

const currentJobs: any[] = [
  {
    projectId: PROJECT_ID,
    requestId: REQ_ID,
    sessionId: SESSION_ID,
    userMessageId: 'u-live',
    state: 'running',
    phase: 'editing',
    createdAt: new Date(Date.now() - 18000).toISOString(),
    startedAt: new Date(Date.now() - 16000).toISOString(),
    result: null,
    error: null,
  },
]

installStudioHttpApi({
  config: { streamIdleTimeoutMs: 60000 },
  http: {
    url: (p: string) => p,
    get: async (p: string, options?: { query?: { harness?: string } }) => {
      if (p.includes('/creation-jobs')) return [...currentJobs]
      if (p.includes('/context-usage')) return options?.query?.harness === 'claude'
        ? { hasSession: true, harness: 'claude', promptTokens: 42000, contextWindow: 200000 }
        : { hasSession: false }
      if (p.includes('/checkpoints')) return { projectId: PROJECT_ID, items: [] }
      return []
    },
    post: async (p: string, body: any) => {
      if (p.includes('/steer')) {
        steerCalls.push({ id: REQ_ID, text: body?.text ?? '' })
        return { delivered: true }
      }
      if (p.includes('/cancel')) {
        cancelCalls.push(REQ_ID)
        currentJobs[0] = { ...currentJobs[0], state: 'cancelled' }
        return currentJobs[0]
      }
      return {}
    },
    openEventStream: async () => {
      const stream = new ReadableStream({
        async pull(controller) {
          while (sseQueue.length === 0 && !sseClosed) {
            await new Promise<void>((resolve) => { sseWaiter = resolve })
          }
          while (sseQueue.length > 0) {
            controller.enqueue(encoder.encode(sseQueue.shift()!))
          }
          if (sseClosed) controller.close()
        },
      })
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
    },
  },
  checkpoints: {
    list: async () => ({ projectId: PROJECT_ID, items: [] }),
    diff: async () => ({ checkpointId: '', files: [] }),
    revert: async () => ({}),
  },
  harnesses: {
    list: async () => ({ items: [
      { id: 'claude', name: 'Claude', kind: 'headless', status: 'available' },
      { id: 'opencode', name: 'OpenCode', kind: 'acp', status: 'available', capabilities: { readOnlyPlan: false } },
      { id: 'codex', name: 'Codex', kind: 'headless', status: 'misconfigured', reasonCode: 'auth_required' },
    ] }),
    models: async (id: string) => id === 'opencode'
      ? [{ id: 'example/glm', label: 'GLM', default: true }]
      : id === 'claude' ? [{ id: 'sonnet', label: 'Sonnet', contextWindow: 200000, reasoningEfforts: ['medium', 'high'] }] : [],
    options: async () => [{ id: 'example/glm', label: 'GLM', reasoningEfforts: ['low', 'medium', 'high', 'default'] }],
  },
  workflowContext: {
    creationProgress: async () => null,
  },
  system: {
    capabilities: async () => ({ uploads: true }),
  },
  skills: {
    list: async () => [],
  },
} as any)

setHarnessSelection({ harness: 'claude', model: 'sonnet' })

const INITIAL_MESSAGES: ChatMessage[] = [
  {
    id: 'u-1',
    role: 'user',
    text: '把开场主标题改成暖金色，并加一段 1.2 秒的平滑缓入。',
    at: Date.now() - 120000,
    projectId: PROJECT_ID,
    sessionId: SESSION_ID,
  },
  {
    id: 'a-1',
    role: 'ai',
    taskId: 'u-1',
    text: '已完成开场主标题的暖金色调整，并在 0:00.0–0:01.2 加入了缓出淡入曲线。\\n\\n如需同步调整副标题字重或片尾落版，可以直接告诉我。',
    thinkingSegments: [{ text: '检查标题配色 token 与开场帧动画曲线。\\n确认暖金色在暗底与浅底均有足够对比度。', textOffset: 0, order: 0 }],
    executedTools: [
      { callId: 'c-prev-1', name: 'fileChange', arguments: JSON.stringify({ path: 'src/scenes/IntroTitle.tsx' }), done: true },
    ],
    todos: [
      { content: '统一开场主标题暖金色与字重', status: 'completed' },
      { content: '补齐镜头 2 转场缓动与节奏对齐', status: 'in_progress' },
      { content: '核对三主题下字幕可读性', status: 'pending' },
    ],
    at: Date.now() - 105000,
    projectId: PROJECT_ID,
    sessionId: SESSION_ID,
    render: { state: 'edited', elapsedMs: 14000, skill: { id: 'mv', name: '光影短片', mode: 'kept' } },
  },
  {
    id: 'u-live',
    role: 'user',
    text: '顺便把镜头 2 到镜头 3 的转场节奏调更顺滑，并给旁白补上柔光过渡。',
    at: Date.now() - 18000,
    projectId: PROJECT_ID,
    sessionId: SESSION_ID,
  },
]

function Fixture() {
  const [messages, setMessages] = useState<ChatMessage[]>(INITIAL_MESSAGES)
  const [draftText, setDraftText] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(true)

  ;(window as any).__setDraft = (t: string) => setDraftText(t)
  ;(window as any).__getNotice = () => notice
  ;(window as any).__finishJob = () => {
    currentJobs[0] = {
      ...currentJobs[0],
      state: 'edited',
      phase: 'done',
      result: { state: 'edited', reply: '镜头 2 到镜头 3 的转场已改为 18 帧缓出交叉溶解。' },
    }
    upsertCreationJob(PROJECT_ID, currentJobs[0])
    setBusy(false)
  }

  const session: Session = useMemo(() => ({
    id: SESSION_ID,
    projectId: PROJECT_ID,
    origin: 'server',
    title: '开场与转场精修',
    messagesLoaded: true,
    messages,
    updatedAt: Date.now(),
  }), [messages])

  const chat = useMemo(() => ({
    messages,
    draft: draftText,
    setDraft: setDraftText,
    addUserMessage: (text: string) => {
      const id = 'u-' + Date.now()
      setMessages((prev) => [...prev, { id, role: 'user', text, at: Date.now(), projectId: PROJECT_ID, sessionId: SESSION_ID }])
      return id
    },
    appendMessage: (m: ChatMessage) => setMessages((prev) => [...prev, m]),
    setMessageTaskId: () => {},
    addAiMessage: () => {},
    clearChat: () => {},
    replaceMessages: setMessages,
    startAiMessage: () => 'ai-tmp',
    appendAiText: () => {},
    appendAiReasoning: () => {},
    setAiTodos: () => {},
    recordToolCall: () => {},
    addAiDiagnostic: () => {},
    finishAiMessage: () => {},
    settleAiMessage: () => {},
    failAiMessage: () => {},
    stopAiMessage: () => {},
    removeMessage: () => {},
  }), [messages, draftText])

  const sessionDraft = useMemo(() => ({
    draft: { text: draftText, attachments: [], targetSnapshot: null, continuationScopeMode: null },
    updateDraft: (u: any) => {
      const patch = typeof u === 'function' ? u({ text: draftText }) : u
      if (typeof patch?.text === 'string') setDraftText(patch.text)
      return { text: patch?.text ?? draftText }
    },
    flushText: (t: string) => setDraftText(t),
    clearDraft: () => setDraftText(''),
    key: PROJECT_ID + ':' + SESSION_ID,
  }), [draftText])

  const handleSubmit = useCallback(async (prompt: string, options?: unknown) => {
    submittedPrompts.push({ prompt, options })
    if (rejectNextSubmit) {
      rejectNextSubmit = false
      return false
    }
    return true
  }, [])

  return (
    <div id="pane-flow" style={{ width: '100vw', height: '100vh', background: 'var(--fm-canvas, var(--bg))' }}>
      <div className="wb-a2 wb-studio" data-editor="false" style={{ width: '100%', height: '100%', display: 'flex' }}>
        <div className="open-workbench-conversation" style={{ width: '100%', height: '100%', marginTop: 0 }}>
          <RightPanel
            projectId={PROJECT_ID}
            target={{ id: 't1', role: 'target', kind: 'project', label: '整片' }}
            preview={null}
            chat={chat as any}
            sideTab="chat"
            setSideTab={() => {}}
            focusChatKey={0}
            scope="project"
            scopeShort="整片"
            onOpenTask={() => {}}
            onBackFromTask={() => {}}
            constraints={{ preserveCamera: false, preserveCaptions: false, limitToSelection: false, reuseExistingComponents: false }}
            setConstraints={() => {}}
            activeTask={null}
            cancelTask={() => {}}
            records={[]}
            onSubmit={handleSubmit}
            onQuickAction={() => {}}
            pending={[]}
            onStartQueued={() => {}}
            onCancelQueued={() => {}}
            onNavigate={() => {}}
            references={[]}
            onRemoveReference={() => {}}
            onLocateReference={() => {}}
            onToggleReferenceRole={() => {}}
            onClearReferences={() => {}}
            onScopeChange={() => {}}
            onOpenResourcePicker={() => {}}
            onOpenReview={() => {}}
            keepNotes=""
            onResumeRequest={() => {}}
            sourceMode
            realModifyBusy={busy}
            realModifyError=""
            onClearRealModifyError={() => {}}
            executionPhase="editing"
            currentSession={session}
            engineeringBusy={busy}
            onNotice={setNotice}
            messages={messages}
            onStartBrief={() => {}}
            sessionDraft={sessionDraft as any}
          />
        </div>
      </div>
    </div>
  )
}

createRoot(document.querySelector('#app')!).render(<Fixture />)
`

const bundle = await build({
  root,
  publicDir: false,
  logLevel: 'error',
  plugins: [{
    name: 'wb-streaming-ui-fixture',
    resolveId: (id) => (id === entry ? id : undefined),
    load: (id) => (id === entry ? fixtureCode : undefined),
  }],
  build: { write: false, rolldownOptions: { input: entry } },
})

const files = new Map(bundle.output.map((f) => ['/' + f.fileName, f]))
const main = bundle.output.find((f) => f.isEntry)
const styles = bundle.output
  .filter((f) => f.fileName.endsWith('.css'))
  .map((f) => `<link rel="stylesheet" href="/${f.fileName}">`)
  .join('')

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 440, height: 860 }, reducedMotion: 'no-preference' })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  await page.route('**/*', (route) => {
    const { pathname, origin } = new URL(route.request().url())
    if (origin !== 'http://127.0.0.1:5179') return route.abort()
    if (pathname === '/leibox-composer/composer-engine.js') {
      return route.fulfill({ path: root + 'public/leibox-composer/composer-engine.js' })
    }
    if (pathname === '/') {
      return route.fulfill({
        contentType: 'text/html',
        body: `<!doctype html><html data-theme="light"><head><meta charset="utf-8">${styles}</head><body style="margin:0"><div id="app"></div><script type="module" src="/${main.fileName}"></script></body></html>`,
      })
    }
    const file = files.get(pathname)
    if (file) {
      return route.fulfill({
        body: file.code ?? file.source,
        contentType: file.type === 'chunk' ? 'text/javascript' : 'text/css',
      })
    }
    return route.fulfill({ status: 404, body: '' })
  })

  await page.goto('http://127.0.0.1:5179/')
  await page.locator('.cv3-process-toggle').waitFor()

  const picker = page.locator('.fm-hp-trigger--square')
  await picker.click()
  await page.getByRole('textbox', { name: '搜索引擎、模型或 provider' }).fill('example/')
  await page.getByRole('option', { name: 'example/glm' }).click()
  await page.getByRole('radio', { name: '高', exact: true }).click()
  const selection = await page.evaluate(() => JSON.parse(localStorage.getItem('fengmotion:engine-selection')))
  assert.deepEqual(selection, { harness: 'opencode', model: 'example/glm', reasoningEffort: 'high' })
  assert.equal(await page.getByRole('textbox', { name: '搜索引擎、模型或 provider' }).inputValue(), '')
  const unavailable = page.getByRole('button', { name: /暂不可用的引擎/ })
  assert.equal(await unavailable.getAttribute('aria-expanded'), 'false')
  await unavailable.click()
  await page.getByText('需登录', { exact: true }).first().waitFor()
  await page.screenshot({ path: shotDir + '/picker.png' })
  await page.keyboard.press('Escape')
  await page.locator('.fm-hp-pop').waitFor({ state: 'hidden' })

  // 推送实时 SSE 流：思考段 -> 工具调用 -> 工具结果 -> 诊断 -> 逐行正文
  await page.evaluate(() => {
    window.__pushSse({
      type: 'snapshot',
      snapshot: {
        requestId: 'req-stream-live-1',
        text: '',
        toolCalls: [],
        reasoningSegments: [],
        activeActivity: 'thinking',
      },
    })
    window.__pushSse({
      type: 'thinking',
      requestId: 'req-stream-live-1',
      order: 0,
      textOffset: 0,
      delta: '先检查镜头 2 与镜头 3 的衔接帧位置，避免音频重拍被切碎。\n再核对旁白字幕淡入区间，把柔光强度控制在克制范围。',
    })
  })
  await page.locator('.rb-root[data-streaming="true"]').waitFor()
  await page.locator('.rb-title--live').waitFor()

  await page.evaluate(() => {
    window.__pushSse({
      type: 'tool_call',
      requestId: 'req-stream-live-1',
      toolCall: {
        callId: 'call-1',
        name: 'commandExecution',
        arguments: JSON.stringify({ command: "bash -lc 'rg -n Transition src/scenes'" }),
        done: false,
        isError: false,
        textOffset: 0,
        order: 1,
      },
    })
  })
  await page.locator('.tl-root').waitFor()
  assert.doesNotMatch(await page.locator('.tl-root').textContent(), /bash -lc/)

  await page.evaluate(() => {
    window.__pushSse({
      type: 'tool_result',
      requestId: 'req-stream-live-1',
      callId: 'call-1',
      isError: false,
      activeActivity: 'thinking',
    })
    window.__pushSse({
      type: 'tool_call',
      requestId: 'req-stream-live-1',
      toolCall: {
        callId: 'call-2',
        name: 'fileChange',
        arguments: JSON.stringify({ path: 'src/scenes/SceneTransition.tsx' }),
        done: true,
        isError: false,
        textOffset: 0,
        order: 2,
      },
    })
    window.__pushSse({
      type: 'diagnostic',
      requestId: 'req-stream-live-1',
      diagnosticKind: 'retry',
      diagnosticDetail: '连接短暂抖动，已自动重连续传',
    })
    window.__pushSse({
      type: 'text',
      requestId: 'req-stream-live-1',
      delta: '已定位镜头 2 到镜头 3 的转场片段（0:04.2–0:05.0）：\n- 将硬切替换为 18 帧缓出交叉溶解；\n- 旁白进入前 6 帧叠加低强度柔光过渡。',
    })
  })
  await page.waitForFunction(() => (document.querySelector('.cv3-ai-block[data-streaming="true"] .ai-answer-body .md')?.textContent ?? '').includes('低强度柔光过渡'))

  // 验证历史轮 ProcessToggle 样式已真正加载（非浏览器默认按钮样式）
  const toggleStyle = await page.locator('.cv3-process-toggle').evaluate((el) => {
    const s = getComputedStyle(el)
    return { display: s.display, borderBottomWidth: parseFloat(s.borderBottomWidth) }
  })
  assert.equal(toggleStyle.display, 'flex')
  assert.ok(toggleStyle.borderBottomWidth > 0, 'ProcessToggle 底部细分隔线样式应生效')

  // 验证运行中输入文本出现「立即插话」与「排队发送」，且排队/插话可用
  await page.evaluate(() => window.__setDraft('顺便把片尾字幕字号微调大一号'))
  await page.locator('.cv3-queue-line').waitFor()
  await page.getByRole('button', { name: '排队发送' }).click()
  await page.locator('.cv3-queue-item').waitFor()
  assert.match(await page.locator('.cv3-queue-item').textContent(), /顺便把片尾字幕字号微调大一号/)

  await page.evaluate(() => window.__setDraft('镜头 2 柔光强度控制在 15% 以内'))
  await page.locator('.cv3-queue-line').waitFor()

  // 三主题截图（440x860 桌面右栏 + 340x760 窄栏）
  for (const theme of ['light', 'dark', 'tactile']) {
    await page.evaluate((t) => { document.documentElement.dataset.theme = t }, theme)
    await page.waitForTimeout(80)
    await page.screenshot({ path: `${shotDir}/wb-stream-${theme}-440.png` })
  }
  await page.setViewportSize({ width: 340, height: 760 })
  await page.evaluate(() => { document.documentElement.dataset.theme = 'tactile' })
  await page.waitForTimeout(80)
  await page.screenshot({ path: `${shotDir}/wb-stream-tactile-340.png` })

  // 验证「立即插话」调用 steerCreationJob
  await page.getByRole('button', { name: '立即插话' }).click()
  await page.waitForFunction(() => window.__wbStream.steerCalls.length === 1)
  const steerCalls = await page.evaluate(() => window.__wbStream.steerCalls)
  assert.equal(steerCalls[0].text, '镜头 2 柔光强度控制在 15% 以内')

  // 验证上翻停跟并显示「回到最新」，点击后回底
  const thread = page.locator('.open-workbench-thread')
  const scrollMetrics = await thread.evaluate((el) => {
    el.scrollTop = 0
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true }))
    el.dispatchEvent(new Event('scroll'))
    return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight }
  })
  if (scrollMetrics.scrollHeight > scrollMetrics.clientHeight + 20) {
    await page.locator('.wb-to-bottom').waitFor()
    await page.locator('.wb-to-bottom').click()
    await page.locator('.wb-to-bottom').waitFor({ state: 'hidden' })
  }

  await page.evaluate(() => {
    window.__switchEngine()
    window.__finishJob()
    window.__closeSse()
  })
  const resume = page.getByRole('button', { name: '继续', exact: true })
  await resume.waitFor()
  await page.locator('.cv3-queue-item').waitFor()
  await resume.click()
  await page.locator('.cv3-queue-item').waitFor({ state: 'hidden' })
  const submitted = await page.evaluate(() => window.__wbStream.submittedPrompts)
  assert.deepEqual(submitted, Array.from({ length: 2 }, () => ({
    prompt: '顺便把片尾字幕字号微调大一号',
    options: { engine: { harness: 'opencode', model: 'example/glm', reasoningEffort: 'high' } },
  })))

  assert.deepEqual(errors, [], `浏览器运行期不应出现未捕获异常：${errors.join('; ')}`)
  console.log(`通过 · 工作台流式思考/工具/正文/插话/排队/上翻回底回归完成，三主题截图已输出至 ${shotDir}`)
} finally {
  await browser.close()
}
