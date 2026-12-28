/**
 * 引擎域（harness）：
 *   · `GET /api/harnesses`（支持 `refresh=true`、`harnessId=<id>` 单项重探，返回全列表）
 *   · `GET /api/harnesses/{id}/models`
 *   · `POST /api/harnesses/{id}/options`（ACP 引擎选中模型后懒加载该模型的真实参数，如 reasoningEfforts）
 *
 * 调用方须能处理 404/503：后端未实现或不可用时如实呈现，不得回退成硬编码引擎名或假模型冒充真实数据。
 */
import type { HttpClient } from './http'
import { asPage } from './pagination'

/** 引擎可用性。`misconfigured` 表示能启动但配置不对（如缺 provider 或未登录）。 */
export type HarnessStatus = 'available' | 'unavailable' | 'misconfigured'

/**
 * 流式能力。
 * · `commit` —— 文本在步骤提交点整段到达（SDK 通道的现状）
 * · `token`  —— 逐 token 到达
 */
export type HarnessStreaming = 'commit' | 'token'

/** 取消能力。`process` 表示只能杀子进程，`graceful` 表示协议级取消。 */
export type HarnessCancel = 'process' | 'graceful'

export type PermissionMode = 'plan' | 'approval_required' | 'auto_accept_edits' | 'auto' | 'full_access'

export interface HarnessCapabilities {
  permissionModes?: PermissionMode[]
  interactiveApproval?: boolean
  streaming: HarnessStreaming
  cancel: HarnessCancel
  resume: boolean
  tools: boolean
  reasoning: boolean
  /** 仅当后端显式返回 false 时表示不支持只读计划 / 只讨论模式（ask）。 */
  readOnlyPlan?: boolean
}

export interface HarnessDescriptor {
  id: string
  name: string
  kind: 'sdk' | 'headless' | 'acp' | (string & {})
  status: HarnessStatus
  version: string | null
  /** 不可用的原因。`status !== 'available'` 时应有值，界面要如实显示。 */
  note: string | null
  capabilities: HarnessCapabilities
  /** 单引擎最近一次探测时间（ISO 字符串）。 */
  checkedAt?: string | null
  /** 结构化原因码（如 login_required / not_installed / start_failed / misconfigured）。 */
  reasonCode?: string | null
  /** 单引擎探测缓存是否过期。 */
  stale?: boolean
}

export interface HarnessList {
  items: HarnessDescriptor[]
  /** 探测结果缓存时间。探测要 spawn 进程，后端会缓存。 */
  cachedAt: string | null
}

export const EXECUTION_MODES = ['standard', 'fast', 'ultracode'] as const
export type ExecutionMode = typeof EXECUTION_MODES[number]

export interface HarnessModel {
  /** 仅限后端探测到的工作台运行模式，不从模型名推测。 */
  executionModes?: ExecutionMode[]
  id: string
  label: string
  /**
   * 是否默认模型。
   * 后端实测可能返回 `isDefault` 或 `default`，两个都读。
   */
  default: boolean
  contextWindow?: number
  maxTokens?: number
  /** 模型元数据中的真实可选强度；缺失表示未知，空数组表示明确没有档位。 */
  reasoningEfforts?: string[]
}

/**
 * 后端返回的是 `{items: [...]}`，但也可能在某些实现里直接给数组。
 * 统一走 `asPage`：它只接受这两种形状，其他一律抛 `internal_error`，
 * 不会把形状不对的响应当成空列表 —— 「拿不到」和「确实没有」必须能区分。
 */
function readItems<T>(payload: unknown, source: string): T[] {
  return asPage<T>(payload, { source }).items
}

function parseModelEntries(payload: unknown, source: string): HarnessModel[] {
  const items = readItems<Record<string, unknown>>(payload, source)
  return items.map((item) => ({
    id: typeof item.id === 'string' ? item.id : '',
    label: typeof item.label === 'string' ? item.label : (typeof item.id === 'string' ? item.id : ''),
    // 文档写 `default`，后端实测给 `isDefault`：两个都读
    default: item.default === true || item.isDefault === true,
    ...(typeof item.contextWindow === 'number' ? { contextWindow: item.contextWindow } : {}),
    ...(typeof item.maxTokens === 'number' ? { maxTokens: item.maxTokens } : {}),
    ...(Array.isArray(item.executionModes)
      ? { executionModes: EXECUTION_MODES.filter(mode => (item.executionModes as unknown[]).includes(mode)) } : {}),
    ...(Array.isArray(item.reasoningEfforts) && item.reasoningEfforts.every((v) => typeof v === 'string')
      ? { reasoningEfforts: item.reasoningEfforts as string[] } : {}),
  }))
}

export interface HarnessResource {
  /**
   * 引擎列表。
   * - `refresh: true` 触发重探；
   * - `harnessId` 配合 `refresh: true` 时执行单项重探（仍返回完整列表）。
   */
  list(options?: { signal?: AbortSignal; refresh?: boolean; harnessId?: string }): Promise<HarnessList>
  /** 某引擎的可用模型目录。 */
  models(harnessId: string, options?: { signal?: AbortSignal }): Promise<HarnessModel[]>
  /** ACP 引擎选中模型后懒加载模型参数（如 reasoningEfforts），返回形状同 GET models 的 items。 */
  options(harnessId: string, model: string, options?: { signal?: AbortSignal }): Promise<HarnessModel[]>
}

export function createHarnessResource(http: HttpClient): HarnessResource {
  return {
    async list(options = {}) {
      const query: Record<string, string | boolean> = {}
      if (options.refresh) query.refresh = true
      const targetId = options.harnessId?.trim()
      if (targetId) query.harnessId = targetId
      const hasQuery = Object.keys(query).length > 0
      const payload = await http.get<unknown>('/harnesses', {
        ...(hasQuery ? { query } : {}),
        signal: options.signal,
        timeoutMs: 65000,
      })
      const record = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
      return {
        items: readItems<HarnessDescriptor>(payload, 'GET /harnesses'),
        cachedAt: typeof record.cachedAt === 'string' ? record.cachedAt : null,
      }
    },

    async models(harnessId, options = {}) {
      const payload = await http.get<unknown>(`/harnesses/${encodeURIComponent(harnessId)}/models`, {
        signal: options.signal,
      })
      return parseModelEntries(payload, `GET /harnesses/${harnessId}/models`)
    },

    async options(harnessId, model, options = {}) {
      const payload = await http.post<unknown>(
        `/harnesses/${encodeURIComponent(harnessId)}/options`,
        { model },
        { signal: options.signal, timeoutMs: 30000 },
      )
      return parseModelEntries(payload, `POST /harnesses/${harnessId}/options`)
    },
  }
}
