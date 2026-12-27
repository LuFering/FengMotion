/**
 * 视图 / 项目 / 会话 ⇄ 地址栏（纯函数，不碰 window）。
 *
 * 地址形如 `?view=conversation&project=<id>&session=<id>`：刷新、Electron 重载都回到原处。
 * 只管这三个键；工作台自己的参数（artifact / panel / edit）原样保留。
 * Electron 壳用 fengmotion://app/index.html（standard 协议，处理器只取 pathname），
 * 所以 pathname 与 hash 一律原样保留，只改 query。
 */

export interface AppLocation {
  view: string
  project: string | null
  session: string | null
}

const KEYS = ['view', 'project', 'session'] as const

/** 视图决定哪些上下文值得写进地址：首页不带项目/会话，对话带会话，其余只带项目。 */
export function locationFor(input: { view: string; project: string | null; session: string | null }): AppLocation {
  if (input.view === 'home') return { view: 'home', project: null, session: null }
  if (input.view === 'conversation' || input.view === 'production') {
    return { view: input.view, project: input.project, session: input.session }
  }
  return { view: input.view, project: input.project, session: null }
}

export function readAppLocation(search: string): AppLocation | null {
  const q = new URLSearchParams(search)
  const view = q.get('view')
  if (!view) return null
  return { view, project: q.get('project') || null, session: q.get('session') || null }
}

/** 在现有 query 上写入三个键（顺序固定、空值删除），其余参数不动。返回含 `?` 的串或空串。 */
export function buildAppSearch(loc: AppLocation, currentSearch: string): string {
  const q = new URLSearchParams(currentSearch)
  for (const key of KEYS) q.delete(key)
  const head = new URLSearchParams()
  head.set('view', loc.view)
  if (loc.project) head.set('project', loc.project)
  if (loc.session) head.set('session', loc.session)
  const rest = q.toString()
  return `?${head.toString()}${rest ? `&${rest}` : ''}`
}

/** 换视图记一条历史（可后退）；同视图里换项目/会话只替换当前条；没变则不动。 */
export function historyModeFor(prev: AppLocation | null, next: AppLocation): 'push' | 'replace' | 'none' {
  if (!prev) return 'replace'
  if (prev.view !== next.view) return 'push'
  if (prev.project !== next.project || prev.session !== next.session) return 'replace'
  return 'none'
}

/** 地址里 view 的别名（N-FE-B）：按钮叫「工作台」，有人会手写 ?view=workbench */
const VIEW_ALIASES: Record<string, string> = { workbench: 'production', studio: 'production', chat: 'conversation', bot: 'bots' }

/**
 * 解析启动地址里的 view（N-FE-B）：认别名；无效值不再静默回首页——
 * 带了 project 就进该项目的工作台，否则用设置里的默认视图。`unknown` 留给调用方提示。
 */
export function resolveStartView(raw: string | null, hasProject: boolean, known: (v: string) => boolean, fallback: string): { view: string; unknown: string | null } {
  if (!raw) return { view: fallback, unknown: null }
  const v = VIEW_ALIASES[raw.toLowerCase()] ?? raw
  if (known(v)) return { view: v, unknown: null }
  return { view: hasProject ? 'production' : fallback, unknown: raw }
}

/** 记住进入资源库前的页面。列表只留项目焦点，交付页的会话只供确认草稿，均不改地址规则。 */
export function creationOrigin(view: string, project: string | null, session: string | null): AppLocation | null {
  if (view === 'home') return { view, project: null, session: null }
  if (view === 'conversation') return { view, project, session: null }
  if (view === 'production' || view === 'render') return { view, project, session: project ? session : null }
  return null
}

export function creationReturnLabel(view: string, projectName?: string): string {
  if (view === 'home') return '返回首页'
  if (view === 'conversation') return '返回我的创作'
  const page = view === 'render' ? '成片交付' : '工作台'
  return projectName ? `回${page} · ${projectName}` : `返回${page}`
}
