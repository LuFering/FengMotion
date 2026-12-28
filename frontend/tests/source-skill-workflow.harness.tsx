/**
 * 定向浏览器测试夹具（仅本地验证 / 记录用，不进生产构建）。
 *
 * 挂载**真实的** SourceSkillWorkflowEditor + useSourceSkillWorkflow，只替换 fetch：
 * 用桩模拟后端台账，记录每个请求，并支持按场景注入延迟 / 丢回执 / 失败。
 *
 * 测试入口（页面 window）：
 * - `__ssw`：场景对象（台账读写、请求日志、注入行为）
 * - `__hook`：同一份真实 hook 的返回值（act / cancelRunning / view / notice…）
 * - `__setProject(id)`：整体切项目（重新挂载）
 */
import { useState, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import '@/index.css'
import '@/features/workflow/styles/workflow-editor.css'
import '@/features/workflow/styles/workflow.css'
import { SourceSkillWorkflowEditor } from '@/features/workflow/components/SourceSkillWorkflowEditor'
import { NavigationGuardProvider } from '@/shared/navigation/NavigationGuardProvider'
import { putProjectWorkflowBinding } from '@/api/projectWorkflowBindings'
import { SourceSkillHookProbe } from './source-skill-workflow.probe'

type Status = 'pending' | 'running' | 'needs_input' | 'completed' | 'failed' | 'cancelled' | 'stale'
interface Step { id: string; title: string; instruction: string; sourceRef: string; outputs: string[]; status: Status; requestId: string | null; artifacts: { path: string; sha256: string; sizeBytes: number }[]; message: string | null }
interface Ledger { projectId: string; workflowId: string; skillId: string; integrationRevision: number; revision: number; activeRequestId: string | null; steps: Step[]; canRender: boolean }
interface Seed { steps?: Array<Partial<Step> & { id: string }>; canRender?: boolean; other?: Ledger; binding?: null | { available: boolean; unavailableReason?: string; integrationRevision?: number } }

interface Scenario {
  readonly ledger: Ledger
  other: Ledger | null
  log: { method: string; path: string; body?: unknown }[]
  behavior: {
    dropRunReceipt?: number
    runDelayMs?: number
    getFailures?: number
    getStatus?: number
    holdNextRead?: boolean
    holdNextRun?: boolean
    releaseRead?: () => void
    releaseRun?: () => void
    cancelReturns?: 'ok' | 'error'
    runStatus?: number
    holdNextUpload?: boolean
    releaseUpload?: () => void
    uploadSeq?: number
  }
}

const TABLE = 'ssw-harness-scenario'
const SEED = 'ssw-seed'

function makeSteps(n: number, over: Array<Partial<Step> & { id: string }> = []): Step[] {
  return Array.from({ length: n }, (_, i) => {
    const id = `s${i + 1}`
    return {
      id, title: `第 ${i + 1} 步`, instruction: `做法 ${i + 1}`, sourceRef: `SKILL.md#L${i}`,
      outputs: [`产物 ${i + 1}`], status: 'pending' as Status,
      requestId: null, artifacts: [], message: null,
      ...(over.find((item) => item.id === id) ?? {}),
    }
  })
}

function baseLedger(over: Partial<Ledger> = {}): Ledger {
  return {
    projectId: 'p1', workflowId: 'wf1', skillId: 'skill1', integrationRevision: 2, revision: 5,
    activeRequestId: null, canRender: false, steps: makeSteps(3), ...over,
  }
}

/** 首次读表：测试通过 `addInitScript` 写入 seed；之后都读持久化的表 */
function readTable(): { ledger: Ledger; other: Ledger | null } {
  const stored = localStorage.getItem(TABLE)
  if (stored) return JSON.parse(stored) as { ledger: Ledger; other: Ledger | null }
  const raw = localStorage.getItem(SEED)
  const seed = raw ? (JSON.parse(raw) as Seed) : null
  const data = {
    ledger: seed
      ? baseLedger({ canRender: !!seed.canRender, steps: makeSteps(Math.max(seed.steps?.length ?? 3, 1), seed.steps ?? []) })
      : baseLedger(),
    other: seed?.other ?? baseLedger({ projectId: 'p2', workflowId: 'wf2' }),
  }
  localStorage.setItem(TABLE, JSON.stringify(data))
  return data
}

const writeTable = (data: { ledger: Ledger; other: Ledger | null }) => localStorage.setItem(TABLE, JSON.stringify(data))

const log: Scenario['log'] = []
const behavior: Scenario['behavior'] = {}

/** 台账读写都走同一份表；写入经 Proxy 直接落盘，测试 waitForFunction 立即能看到 */
const scenario: Scenario = {
  get ledger() {
    const data = readTable()
    return new Proxy(data.ledger, {
      get: (target, key) => target[key as keyof Ledger],
      set: (target, key, value) => {
        ;(target as unknown as Record<string, unknown>)[key as string] = value
        writeTable({ ...data, ledger: target })
        return true
      },
    })
  },
  set ledger(value) { writeTable({ ...readTable(), ledger: value }) },
  get other() { return readTable().other },
  set other(value) { writeTable({ ...readTable(), other: value }) },
  log,
  behavior,
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function installFetch() {
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(typeof input === 'string' ? input : input instanceof URL ? input : input.url)
    const path = url.replace(/^https?:\/\/[^/]+/, '').replace(/^\/api/, '')
    const method = (init?.method ?? 'GET').toUpperCase()
    const body = init?.body && typeof init.body === 'string' ? JSON.parse(init.body) : undefined
    log.push({ method, path, body })
    const asked = decodeURIComponent(path.split('/')[2] ?? '')
    const current = () => (asked === 'p2' ? readTable().other ?? scenario.ledger : scenario.ledger)

    if (/^\/projects\/[^/]+\/skill-workflow$/.test(path)) {
      if (behavior.getFailures && behavior.getFailures > 0) {
        behavior.getFailures -= 1
        throw new TypeError('Failed to fetch')
      }
      const snapshot = current()
      if (behavior.holdNextRead) {
        behavior.holdNextRead = false
        await new Promise<void>((resolve) => { behavior.releaseRead = resolve })
      }
      if (behavior.getStatus) return json({ message: '   ' }, behavior.getStatus)
      return json(snapshot)
    }
    if (path.endsWith('/skill-workflow/run')) {
      const at = current()
      if (behavior.holdNextRun) {
        behavior.holdNextRun = false
        await new Promise<void>((resolve) => { behavior.releaseRun = resolve })
      }
      if (behavior.runDelayMs) await sleep(behavior.runDelayMs)
      if (behavior.runStatus) return json({ code: 'skill_workflow_revision_conflict', message: '步骤已被另一轮更新，请刷新' }, behavior.runStatus)
      if (body.requestId === at.activeRequestId) return json(at) // 同身份重发：回执
      const next: Ledger = {
        ...at,
        revision: at.revision + 1,
        activeRequestId: body.requestId,
        steps: at.steps.map((s) => (s.id === body.stepId ? { ...s, status: 'running', requestId: body.requestId, artifacts: [], message: null } : s)),
      }
      const drop = behavior.dropRunReceipt ?? 0
      behavior.dropRunReceipt = 0
      if (asked === 'p2') scenario.other = next
      else scenario.ledger = next
      if (drop > 0) throw new TypeError('Failed to fetch') // 请求已到服务，回执丢了
      return json(next)
    }
    if (path.includes('/creation-jobs/') && path.endsWith('/cancel')) {
      if (behavior.cancelReturns === 'error') return json({ code: 'internal_error', message: '取消失败' }, 500)
      const at = current()
      scenario.ledger = { ...at, activeRequestId: null, steps: at.steps.map((s) => (s.status === 'running' ? { ...s, status: 'cancelled' } : s)) }
      return json(at)
    }
    if (/\/skills\/[^/]+\/integration\/revisions\/\d+$/.test(path)) {
      const at = current()
      const steps = at.steps.map(({ id, title, instruction, sourceRef, outputs }) => ({ id, title, instruction, sourceRef, outputs }))
      return json({
        skillId: 'skill1', revision: at.integrationRevision, status: 'checked',
        source: { packageId: 'pkg', commitSha: 'abc', skillPath: 's.md', contentHash: 'h' },
        spec: { schemaVersion: 1, purpose: 'video', execution: 'remotion', inputs: [], steps, requirements: [], reviewChecks: [], outputs: [], tracks: 'declared', roles: [] },
        checks: [], executionReady: true, checkedAt: null,
      })
    }
    if (path.split('?')[0].endsWith('/workflow-binding')) {
      const at = current()
      const seed = JSON.parse(localStorage.getItem(SEED) ?? 'null') as Seed | null
      if (seed?.binding === null && method === 'GET') return json(null)
      const binding = seed?.binding ?? { available: true, integrationRevision: at.integrationRevision }
      return json({ workflowId: at.workflowId, workflowName: 'wf', skillId: 'skill1', name: 'n', source: 's', commitSha: 'abc', skillPath: 's.md', packageId: 'pkg', boundAt: new Date().toISOString(), available: binding.available, unavailableReason: binding.unavailableReason, integrationRevision: binding.integrationRevision ?? at.integrationRevision })
    }
    if (path.split('?')[0] === '/harnesses') {
      return json({
        items: [{
          id: 'codex', name: 'Codex', kind: 'sdk', status: 'available', version: null, note: null,
          capabilities: { streaming: 'token', cancel: 'graceful', resume: false, tools: true, reasoning: true },
        }],
        cachedAt: new Date().toISOString(),
      })
    }
    if (/^\/harnesses\/[^/]+\/models$/.test(path)) {
      return json({ items: [{ id: 'm-1', label: 'M-1', default: true, reasoningEfforts: ['high'] }] })
    }
    if (/^\/harnesses\/[^/]+\/options$/.test(path)) {
      return json({ items: [{ id: 'm-1', label: 'M-1', default: true, reasoningEfforts: ['high'] }] })
    }
    if (path.includes('/harnesses/')) return json({ items: [] })
    return json({})
  }) as typeof fetch
}

/** 上传走 XMLHttpRequest（真实进度），夹具用最小的假 XHR 接住 POST /uploads */
function installUpload() {
  class FakeXMLHttpRequest {
    status = 200
    responseText = ''
    timeout = 0
    withCredentials = false
    upload: { onprogress?: (event: { lengthComputable: boolean; loaded: number; total: number }) => void } = {}
    onloadend: (() => void) | null = null
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    ontimeout: (() => void) | null = null
    onabort: (() => void) | null = null
    private aborted = false
    open() {}
    setRequestHeader() {}
    addEventListener() {}
    removeEventListener() {}
    abort() {
      this.aborted = true
      this.onabort?.()
      this.onloadend?.()
    }
    send(form: FormData) {
      const file = form.get('file')
      const name = file instanceof File ? file.name : 'file'
      const mimeType = file instanceof File ? (file.type || 'application/octet-stream') : 'application/octet-stream'
      const size = file instanceof File ? file.size : 0
      const run = async () => {
        if (behavior.holdNextUpload) {
          behavior.holdNextUpload = false
          await new Promise<void>((resolve) => { behavior.releaseUpload = resolve })
        }
        if (this.aborted) return
        behavior.uploadSeq = (behavior.uploadSeq ?? 0) + 1
        const kind = mimeType.startsWith('image/') ? 'image'
          : mimeType.startsWith('video/') ? 'video'
            : mimeType.startsWith('audio/') ? 'audio' : 'file'
        this.status = 200
        this.responseText = JSON.stringify({
          fileId: `upload-${behavior.uploadSeq}-${name}`,
          name, size, kind, mimeType, sha256: 'h',
        })
        this.upload.onprogress?.({ lengthComputable: true, loaded: size, total: Math.max(size, 1) })
        this.onload?.()
        this.onloadend?.()
      }
      void run()
    }
  }
  window.XMLHttpRequest = FakeXMLHttpRequest as unknown as typeof XMLHttpRequest
}

function seedWorkflow() {
  const list = JSON.parse(localStorage.getItem('fm-workflows-v2') ?? '[]') as Array<{ id: string }>
  const wf = {
    id: 'wf1', name: '音乐视频制作', description: '', path: 'prompt-first', presetId: 'general', projectId: 'p1',
    revision: 2, schemaVersion: 2, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), nodes: [], edges: [],
    sourceSkillId: 'skill1', sourceSkillMeta: { name: '音乐视频制作', source: 's', commitSha: 'abc', skillPath: 's.md', packageId: 'pkg' },
    sourceIntegrationRevision: 2, sourceStepPositions: {},
  }
  localStorage.setItem('fm-workflows-v2', JSON.stringify([...list.filter((item) => item.id !== 'wf1'), wf]))
}

readTable()
installFetch()
installUpload()
seedWorkflow()
;(window as unknown as { __ssw: Scenario }).__ssw = scenario

// 新绑定场景只挂编辑器，避免旁路探针也发出台账请求。
const unbound = (JSON.parse(localStorage.getItem(SEED) ?? 'null') as Seed | null)?.binding === null
if (unbound) Object.assign(window, {
  __bind: () => putProjectWorkflowBinding('p1', { workflowId: 'wf1', workflowName: 'wf', skillId: 'skill1' }, ''),
})

const root = createRoot(document.getElementById('root')!)
export function App() {
  const [projectId, setProjectId] = useState('p1')
  useLayoutEffect(() => {
    const probe = window as unknown as { __setProject?: (id: string) => void }
    probe.__setProject = setProjectId
    return () => { delete probe.__setProject }
  }, [])
  return (
    <div className="wfl" style={{ height: '100dvh' }}>
      <NavigationGuardProvider>
        <SourceSkillWorkflowEditor
          key={projectId}
          workflowId="wf1"
          onBack={() => {}}
          onOpenProject={() => { (window as unknown as { __openedProject: number }).__openedProject = ((window as unknown as { __openedProject: number }).__openedProject ?? 0) + 1 }}
          onOpenWorkbench={() => { (window as unknown as { __workbench: number }).__workbench = ((window as unknown as { __workbench: number }).__workbench ?? 0) + 1 }}
        />
        {/* 同一份真实 hook 的探针：直接调 act / cancelRunning，观察异步交错 */}
        {!unbound && <SourceSkillHookProbe
          projectKey={projectId}
          workflowId="wf1"
          rows={readTable().ledger.steps.map(({ id, title, instruction, sourceRef, outputs }) => ({ id, title, instruction, sourceRef, outputs }))}
        />}
      </NavigationGuardProvider>
    </div>
  )
}
root.render(<App />)

/* 测试诊断：记录身份存储的每一次写入 / 移除，以及 hook 抛出的异常 */
const diag: string[] = []
;(window as unknown as { __sswDiag: string[] }).__sswDiag = diag
const originalSet = Storage.prototype.setItem
Storage.prototype.setItem = function (key: string, value: string) {
  if (String(key).includes('source-skill')) diag.push(`set ${String(value).slice(0, 40)}`)
  return originalSet.call(this, key, value)
}
const originalRemove = Storage.prototype.removeItem
Storage.prototype.removeItem = function (key: string) {
  if (String(key).includes('source-skill')) diag.push(`remove ${String(key)}`)
  return originalRemove.call(this, key)
}
window.addEventListener('error', (event) => diag.push(`window-error ${event.message}`))
