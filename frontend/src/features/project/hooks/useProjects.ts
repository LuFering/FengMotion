import { clearCachedDrafts } from '@/features/chat/model/draft/draftStore'
import { errorMessage } from '@/shared/lib/errorMessage'
import { useCallback, useEffect, useState } from 'react'
import type { ProjectSummary } from '@/features/project/model/projects'
import type { ProjectSummary as ApiProject } from '@/api/contracts'
import { studioHttpApi } from '@/api'

export interface ProjectPictureSpecPatch {
  width: number | null
  height: number | null
  fps: number | null
  targetDurationMs: number | null
}

export interface ProjectPictureSpecSaveResult {
  savedOnServer: boolean
}

// 同项目的下一次 GET 必须等上一次 PATCH 落定，才能拿到最新 etag。
const specSaves = new Map<string, Promise<ProjectPictureSpecSaveResult>>()

export interface NewProjectInput {
  name: string
  genome: string
  targetDuration: number
}

/**
 * 「新建项目」的同步互斥锁。
 *
 * <p>按钮 `disabled={creating}` 要等到下一次渲染才生效；两次点击落在同一次渲染里时
 * （双击、触控板连点、侧栏与列表两个入口同时按），React state 挡不住第二个请求，
 * 服务端就会多出一个空项目。锁必须在 `onClick` 的同步阶段就占用，所以用普通变量而不是 state。</p>
 */
export class CreationGate {
  private busy = false
  /** 同步占用；已在创建中则返回 false，调用方直接放弃这次点击。 */
  tryAcquire(): boolean {
    if (this.busy) return false
    this.busy = true
    return true
  }
  release(): void { this.busy = false }
  get held(): boolean { return this.busy }
}

/** 将 API 项目数据转换为现有页面使用的字段和单位。 */
function toProject(p: ApiProject): ProjectSummary {
  const settings = p.settings
  return {
    id: p.id, name: p.name, tagline: p.tagline, stage: p.stage,
    duration: p.durationMs / 1000, doneClips: 0, totalClips: 0,
    segments: p.counts.storyboardSegments, compositions: p.counts.compositions,
    cover: p.coverUrl ?? '', path: p.rootPath, updatedAt: p.updatedAt,
    genome: p.genomeId ?? undefined,
    settings,
    ...(p.workState ? { workState: p.workState } : {}),
    targetDuration: p.targetDurationMs == null ? undefined : p.targetDurationMs / 1000,
  }
}

/**
 * 列表合并：服务端新结果在前，本地刚建、服务端还没返回的项目保留在末尾。
 *
 * <p>纯函数，便于回归测试直接验证「旧刷新结算不吞掉本地新建项目」。</p>
 */
export function mergeRefreshedProjects(server: ProjectSummary[], keepLocal: ProjectSummary[]): ProjectSummary[] {
  if (keepLocal.length === 0) return server
  const present = new Set(server.map((p) => p.id))
  return [...server, ...keepLocal.filter((p) => !present.has(p.id))]
}

/** 列表状态的变化；`subscribe` 在每次变化后收到新状态。 */
export interface ProjectsState { list: ProjectSummary[]; loading: boolean; error: string | null }

/**
 * 项目列表的竞态安全核心（不依赖 React，便于回归测试）。
 *
 * <p>两条规则：
 * <ul>
 *   <li>`refreshGen` 单调递增：只有最后一次发起的刷新有权写列表 / 错误 / loading。
 *       慢的旧请求晚到时直接丢弃 —— 否则它会用过期结果覆盖新结果。</li>
 *   <li>本地新建项目（`rememberCreated`）在服务端某次成功刷新承认它之前一直保留，
 *       所以任何刷新结算都不会把刚建的项目从列表里抹掉。</li>
 * </ul></p>
 */
export class ProjectListStore {
  private state: ProjectsState = { list: [], loading: true, error: null }
  private listeners = new Set<(s: ProjectsState) => void>()
  private refreshGen = 0
  private localCreated = new Map<string, ProjectSummary>()
  private readonly deps: { list: (cursor?: string) => Promise<{ items: ApiProject[]; nextCursor?: string | null }> }

  constructor(deps: { list: (cursor?: string) => Promise<{ items: ApiProject[]; nextCursor?: string | null }> }) {
    this.deps = deps
  }

  getState = (): ProjectsState => this.state
  subscribe = (fn: (s: ProjectsState) => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  private commit(patch: Partial<ProjectsState>) {
    this.state = { ...this.state, ...patch }
    for (const fn of this.listeners) fn(this.state)
  }

  /** 发起一次刷新；返回的 Promise 在这次刷新结算（或因过期被丢弃）后完成。 */
  refresh = async (targetId?: string | null): Promise<void> => {
    this.refreshGen += 1
    const gen = this.refreshGen
    this.commit({ loading: true, error: null })
    try {
      const items: ApiProject[] = []
      const seen = new Set<string>()
      let cursor: string | undefined
      do {
        const page = await this.deps.list(cursor)
        if (gen !== this.refreshGen) return
        if (page.nextCursor && seen.has(page.nextCursor)) throw new Error('项目分页游标重复')
        items.push(...page.items)
        // 首次直达项目已在本页找到即可工作。分页失败保留已核对的列表，刷新不覆盖旧快照。
        if (targetId && page.nextCursor && !this.state.list.length && page.items.some(p => p.id === targetId)) {
          this.commit({ list: items.map(toProject) })
        }
        if (page.nextCursor) seen.add(page.nextCursor)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      // 过期响应：用户在等待期间又点了一次刷新，这次结果不再作数。
      if (gen !== this.refreshGen) return
      const serverList = items.map(toProject)
      const kept = [...this.localCreated.values()].filter((p) => !serverList.some((s) => s.id === p.id))
      for (const p of kept) this.localCreated.set(p.id, p)
      for (const s of serverList) this.localCreated.delete(s.id)
      this.commit({ list: mergeRefreshedProjects(serverList, kept), loading: false })
    } catch (cause) {
      // 过期的失败同样作废：不能让旧请求的错误盖掉新请求的成功。
      if (gen !== this.refreshGen) return
      this.commit({ error: errorMessage(cause, '暂时读不到项目，请稍后重试。'), loading: false })
    }
  }

  /** 本地新建 / 更新单个项目：置顶并入列，且标记为「服务端尚未承认」。 */
  rememberCreated = (result: ProjectSummary) => {
    this.localCreated.set(result.id, result)
    this.commit({ list: [result, ...this.state.list.filter((p) => p.id !== result.id)] })
  }
  replace = (result: ProjectSummary) => {
    this.commit({ list: this.state.list.map((p) => (p.id === result.id ? result : p)) })
  }
  remove = (id: string) => {
    this.localCreated.delete(id)
    this.commit({ list: this.state.list.filter((p) => p.id !== id) })
  }
}

/** 使用当前列表中空闲的最小序号。实际目录重名仍由后端处理。 */
export function suggestProjectName(projects: readonly Pick<ProjectSummary, 'name'>[]): string {
  const names = new Set(projects.map(p => p.name.trim()))
  let number = 1
  while (names.has(`新项目 ${number}`)) number++
  return `新项目 ${number}`
}

/** 项目元数据来自后端；工作台内容仍需单独接入。 */
export function useProjects(targetId?: string | null) {
  const [initialTarget] = useState(targetId)
  // 惰性初始化：每个组件实例一个 store，不在渲染期读写 ref。
  const [store] = useState(() => new ProjectListStore({ list: (cursor) => studioHttpApi().projects.list({ limit: 200, cursor }) }))
  const [state, setState] = useState<ProjectsState>(store.getState())
  useEffect(() => store.subscribe(setState), [store])

  useEffect(() => {
    let active = true
    // StrictMode 会在同一轮先挂载再清理，避免第一次试挂载也发出整份项目查询。
    queueMicrotask(() => { if (active) void store.refresh(initialTarget) })
    return () => { active = false }
  }, [store, initialTarget])

  const { list, loading, error } = state
  const refresh = useCallback(() => store.refresh(targetId), [store, targetId])

  const create = useCallback(async (input: NewProjectInput) => {
    const project = await studioHttpApi().projects.create({
      name: input.name.trim() || '未命名项目', genomeId: input.genome,
      targetDurationMs: input.targetDuration * 1000,
    })
    const result = toProject(project)
    store.rememberCreated(result)
    return result
  }, [store])

  /** 项目落库后立即通知调用方，便于首次对话失败时复用项目。 */
  const createBlank = useCallback(async (name?: string, onCreated?: (id: string) => void, idempotencyKey?: string) => {
    const project = await studioHttpApi().projects.create({
      name: name?.trim() || suggestProjectName(store.getState().list),
    }, { idempotencyKey })
    const result = toProject(project)
    store.rememberCreated(result)
    onCreated?.(result.id)
    return result
  }, [store])

  const rename = useCallback(async (id: string, name: string) => {
    const trimmed = name.trim()
    if (!trimmed) return
    const current = await studioHttpApi().projects.get(id)
    if (current.name === trimmed) return
    const updated = await studioHttpApi().projects.update(id, { name: trimmed }, current.etag)
    store.replace(toProject(updated))
  }, [store])

  const updatePictureSpec = useCallback(async (id: string, spec: ProjectPictureSpecPatch): Promise<ProjectPictureSpecSaveResult> => {
    const previous = specSaves.get(id)
    const save = async () => {
      const current = await studioHttpApi().projects.get(id)
      const updated = await studioHttpApi().projects.update(id, spec, current.etag)
      store.replace(toProject(updated))
      return { savedOnServer: true }
    }
    const pending = previous ? previous.then(save, save) : save()
    specSaves.set(id, pending)
    try {
      return await pending
    } finally {
      if (specSaves.get(id) === pending) specSaves.delete(id)
    }
  }, [store])

  /**
   * 归档项目：移出列表，目录与成片仍留在磁盘上。
   *
   * <p>失败不本地移除：服务端没删成功时列表里还留着，用户还能重试，
   * 比界面上先消失、服务端其实没动要好。</p>
   */
  const archive = useCallback(async (id: string) => {
    await studioHttpApi().projects.remove(id)
    store.remove(id)
  }, [store])

  /**
   * 物理删除项目：项目目录与从属数据真的被删掉，不可撤销。
   *
   * <p>与归档分开成两个方法，是因为两者的后果完全不同：
   * 归档能恢复，删除不能。把它们混成一个「删除」，用户以为清了硬盘，
   * 结果只是隐藏了列表项 —— 或者反过来，以为只是隐藏，结果文件没了。</p>
   */
  const purge = useCallback(async (id: string) => {
    await studioHttpApi().projects.purge(id)
    await clearCachedDrafts(id).catch(() => console.warn('[DraftStore] 项目已删除，本机草稿未能完全清理'))
    store.remove(id)
  }, [store])

  return { list, loading, error, refresh, create, createBlank, rename, updatePictureSpec, archive, purge }
}

/** 侧栏 / 列表「新建项目」共用的会话创建结果。 */
export interface CreationFlowResult { projectId: string; sessionId: string }

/**
 * 「新建项目 → 建会话」的可重试编排（纯函数，不依赖 React）。
 *
 * <p>规则：
 * <ul>
 *   <li>项目建成功、会话失败时，`pendingProjectId` 必须被记住并抛出 —— 下次调用复用它，
 *       不再建第二个项目（#12）。</li>
 *   <li>`isStale()` 返回 true 表示用户在等待期间已切走（去了别的视图 / 别的项目），
 *       这时不再做导航，但项目与会话照常建好，留在列表里（#24）。</li>
 * </ul></p>
 */
export async function runCreationFlow(args: {
  pendingProjectId: string | null
  setPendingProjectId: (id: string | null) => void
  createProject: (onCreated: (id: string) => void) => Promise<{ id: string }>
  createSession: (projectId: string) => Promise<{ session?: { id: string } | null; error?: string | null }>
  /** 创建期间用户是否已经切走；true = 放弃导航。 */
  isStale: () => boolean
  /** 仅在未过期时执行（进入工作台）。 */
  navigate: (result: CreationFlowResult) => void
}): Promise<{ result: CreationFlowResult; navigated: boolean }> {
  const { pendingProjectId, setPendingProjectId, createProject, createSession, isStale, navigate } = args
  let projectId = pendingProjectId
  if (!projectId) {
    const p = await createProject((id) => { setPendingProjectId(id) })
    projectId = p.id
  }
  let sessionId: string
  try {
    const result = await createSession(projectId)
    if (!result.session || result.error) throw new Error(result.error ?? '会话创建失败')
    sessionId = result.session.id
  } catch (e) {
    // 项目已建好，留在 pending 供下次重试；不要再建一个。
    setPendingProjectId(projectId)
    throw e
  }
  setPendingProjectId(null)
  const result = { projectId, sessionId }
  const navigated = !isStale()
  if (navigated) navigate(result)
  return { result, navigated }
}

/** 目录名：中文也能用（去掉文件系统不认的字符，空格变 -） */
export function slug(s: string) {
  return s.trim().replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, '-').slice(0, 40) || 'project'
}
