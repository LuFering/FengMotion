import { publishSignal } from '@/shared/lib/islandSignals'
import { errorMessage } from '@/shared/lib/errorMessage'
import { useEffect, useSyncExternalStore } from 'react'
import { studioHttpApi, ApiError, type HarnessDescriptor, type HarnessModel } from '@/api'
import type { CapabilityStatus } from '@/api/contracts'
import { readDesktopRuntimeConfig } from '@/shared/lib/desktopBridge'
import { isHarnessPlaceholder, normalizeHarnessId, resolveHarnessBrand } from '@/features/harness/model/harnesses'

/**
 * `probing` = 还没探测完。
 * 与 `unknown`（探测完了但读不到，是结论）必须分开。
 */
export type DshAccess = 'available' | 'demo' | 'unavailable' | 'unknown' | 'probing'

/**
 * 引擎清单的来源状态。
 */
export type HarnessListState = 'loading' | 'ready' | 'not_implemented' | 'failed'

/** 模型目录的读取状态（与引擎清单一样分「没实现」和「读不到」）。 */
export type ModelListState = 'loading' | 'ready' | 'not_implemented' | 'failed'

/** ACP 模型懒加载详细参数（reasoningEfforts）的状态。 */
export type ModelOptionState = 'idle' | 'loading' | 'ready' | 'failed'

export interface HarnessProbe {
  /** DSH / Agent 能力声明（来自 `/api/capabilities` 的 agent 项）。 */
  access: DshAccess
  /** 引擎清单的读取状态（来自 `/api/harnesses`）。 */
  listState: HarnessListState
  harnesses: HarnessDescriptor[]
  cachedAt: string | null
  /** 失败/未实现时给人看的原因。 */
  note: string | null
  /** 后端给出的模型目录（按后端引擎 id 索引）。来自 `/api/harnesses/{id}/models`。 */
  modelsByHarness: Record<string, HarnessModel[]>
  /** 目录按引擎分别完成，缓存中的旧条目仍可见。 */
  modelStates?: Record<string, ModelListState>
  /** 按 `${canonicalHarnessId}\0${modelId}` 索引的 ACP 懒加载选项状态。 */
  modelOptionStates?: Record<string, ModelOptionState>
  /** 按 `${canonicalHarnessId}\0${modelId}` 索引的 ACP 懒加载选项失败文案。 */
  modelOptionErrors?: Record<string, string | null>
  /** 正在单项重探的引擎集合（按规范 ID 索引）。 */
  probingHarnesses?: Record<string, boolean>
  /** 本次清单读取失败，仍保留上一次检测结果。 */
  stale?: boolean
  timedOut?: boolean
}

/** 单个引擎最终呈现的可用性。 */
export type HarnessAvailability = 'available' | 'not_connected' | 'misconfigured' | 'unknown' | 'checking'

/** ACP 选项缓存键（规范化引擎 ID + 模型 ID）。 */
export function modelOptionKey(harnessId: string, modelId: string): string {
  return `${normalizeHarnessId(harnessId)}\u0000${modelId}`
}

/**
 * 把本地/存储引擎 id 对上后端的 harness 条目。
 *
 * 严格规范匹配：
 *   1. id 精确相等
 *   2. 规范化 ID 相等（`deepseek` ↔ `dsh-sdk`）
 *   3. name 精确相等
 * 绝不做子串 `.includes()` 模糊匹配，避免 `opencode` / `codex` 等相似名字误匹配到错误引擎。
 */
export function matchHarness(list: HarnessDescriptor[], localId: string): HarnessDescriptor | undefined {
  if (!localId || isHarnessPlaceholder(localId)) return undefined
  const byId = list.find((h) => h.id === localId)
  if (byId) return byId
  const normalized = normalizeHarnessId(localId)
  if (normalized) {
    const byNormalized = list.find((h) => normalizeHarnessId(h.id) === normalized)
    if (byNormalized) return byNormalized
  }
  return list.find((h) => h.name === localId)
}

/** 按每个引擎自身的探测结果判断可用性，彼此独立。 */
export function availabilityOf(
  probe: HarnessProbe,
  harnessId: string,
): { state: HarnessAvailability; note: string | null } {
  const normalized = normalizeHarnessId(harnessId)
  if (isHarnessPlaceholder(normalized)) {
    return { state: 'not_connected', note: resolveHarnessBrand(normalized.toLowerCase()).placeholderNote ?? null }
  }
  if (probe.listState === 'loading' || (normalized && probe.probingHarnesses?.[normalized])) {
    return { state: 'checking', note: null }
  }
  if (probe.listState !== 'ready') return { state: 'unknown', note: probe.note ?? '读不到本机引擎清单。' }
  const found = matchHarness(probe.harnesses, harnessId)
  if (!found) return { state: 'not_connected', note: '本机未接入这个引擎。' }
  if (probe.access === 'demo') return { state: 'not_connected', note: '当前只有演示数据，无法发起真实任务。' }
  if (probe.stale || found.stale) return { state: 'unknown', note: '上次检测已过期，请重新检测引擎。' }
  if (found.status === 'available') return { state: 'available', note: found.note ?? null }
  if (found.status === 'misconfigured') {
    return { state: 'misconfigured', note: found.note ?? (found.reasonCode === 'auth_required' || found.reasonCode === 'login_required' ? '请先在终端登录该引擎，再重新检测。' : '引擎配置有误。') }
  }
  return { state: 'not_connected', note: found.note ?? '该引擎未接入。' }
}

/**
 * 取某个引擎的模型列表。
 *
 * 返回 `{ models, source, state }`：
 *   · `source: 'server'` —— 后端给的目录（权威）
 *   · `source: 'none'`   —— 后端明确返回空（该引擎没有可用模型）
 *   · `source: 'unknown'` —— 读不到模型目录
 */
export function modelsOf(
  probe: HarnessProbe,
  harnessId: string,
): { models: HarnessModel[]; source: 'server' | 'none' | 'unknown'; state: ModelListState } {
  if (isHarnessPlaceholder(harnessId)) return { models: [], source: 'none', state: 'ready' }
  const matched = matchHarness(probe.harnesses, harnessId)
  const key = matched?.id ?? harnessId
  const fromServer = probe.modelsByHarness[key]
  const state = probe.modelStates?.[key] ?? (fromServer ? 'ready' : 'loading')
  if (fromServer && fromServer.length > 0) {
    return {
      models: fromServer.map((m) => ({
        id: m.id,
        label: m.label || m.id,
        default: m.default,
        ...(m.contextWindow !== undefined ? { contextWindow: m.contextWindow } : {}),
        ...(m.maxTokens !== undefined ? { maxTokens: m.maxTokens } : {}),
        ...(m.executionModes !== undefined ? { executionModes: m.executionModes } : {}),
        ...(m.reasoningEfforts !== undefined ? { reasoningEfforts: m.reasoningEfforts } : {}),
      })),
      source: 'server',
      state,
    }
  }
  if (probe.listState === 'ready' && !matched) {
    return { models: [], source: 'none', state: 'ready' }
  }
  if (probe.listState === 'ready' && matched && fromServer) {
    return { models: [], source: 'none', state }
  }
  return { models: [], source: 'unknown', state }
}

/** 状态 → 界面文案。集中一处，避免各处自己拼。 */
export const AVAILABILITY_LABEL: Record<HarnessAvailability, string> = {
  available: '已接入',
  not_connected: '未接入',
  misconfigured: '配置有误',
  unknown: '状态未知',
  checking: '检测中…',
}

function readAgentStatus(payload: unknown): CapabilityStatus | null {
  if (typeof payload !== 'object' || payload === null) return null
  const agent = (payload as Record<string, unknown>).agent
  if (typeof agent !== 'object' || agent === null) return null
  const status = (agent as { status?: unknown }).status
  return status === 'available' || status === 'demo' || status === 'unavailable' ? status : null
}

/**
 * 订阅全局共享引擎探测缓存：
 * - `refresh(force)`：全量重探
 * - `refreshHarness(id)`：单项重探 `GET /api/harnesses?refresh=true&harnessId=...`
 * - `ensureModelOptions(id, model)`：ACP 引擎选中模型后懒加载 `POST /api/harnesses/{id}/options`
 */
export function useHarnesses() {
  const probe = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  useEffect(() => {
    if (!needsLoad()) return
    void Promise.resolve()
      .then(() => readDesktopRuntimeConfig())
      .catch(() => undefined)
      .then(() => load(false))
  }, [])

  return { ...probe, refresh, refreshHarness, ensureModelOptions }
}

/* ── 全局共享缓存 ── */

const INITIAL_PROBE: HarnessProbe = {
  access: 'probing',
  listState: 'loading',
  harnesses: [],
  cachedAt: null,
  note: null,
  modelsByHarness: {},
  modelStates: {},
  modelOptionStates: {},
  modelOptionErrors: {},
  probingHarnesses: {},
}

const FRESH_MS = 60_000

let snapshot: HarnessProbe = INITIAL_PROBE
let lastReady: Pick<HarnessProbe, 'access' | 'harnesses' | 'cachedAt' | 'modelsByHarness'> | null = null
let loadedAt = 0
let inflight: Promise<void> | null = null
/** 全量探测代际：新的全量探测启动后，旧响应一律丢弃。 */
let generation = 0
/** 单项重探进行中的任务与代际（按规范 ID）。 */
const inflightSingle = new Map<string, Promise<void>>()
const singleEpochs = new Map<string, number>()
/** ACP 模型选项懒加载进行中的任务与代际（按 modelOptionKey）。 */
const inflightOptions = new Map<string, Promise<void>>()
const optionEpochs = new Map<string, number>()

const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** 等待引擎清单的首个结论。取消只撤回此次发送，不中断其他视图共用的探测。 */
export function waitForHarnessList(signal: AbortSignal, harnessId?: string): Promise<HarnessProbe | null> {
  const pending = () => snapshot.listState === 'loading' || Boolean(harnessId && (
    snapshot.probingHarnesses?.[normalizeHarnessId(harnessId)]
    || (availabilityOf(snapshot, harnessId).state === 'available' && modelsOf(snapshot, harnessId).state === 'loading')
  ))
  if (signal.aborted) return Promise.resolve(null)
  if (!pending()) return Promise.resolve(snapshot)
  return new Promise(resolve => {
    const settle = () => {
      if (!signal.aborted && pending()) return
      unsubscribe()
      signal.removeEventListener('abort', settle)
      resolve(signal.aborted ? null : snapshot)
    }
    const unsubscribe = subscribe(settle)
    signal.addEventListener('abort', settle)
  })
}

function getSnapshot() {
  return snapshot
}

function publish(next: HarnessProbe) {
  snapshot = next
  listeners.forEach((listener) => listener())
}

function needsLoad() {
  if (inflight) return false
  return loadedAt === 0 || Date.now() - loadedAt > FRESH_MS
}

/** 仅供单元测试读取与重置全局缓存，避免用例间串味。 */
export function getHarnessProbeSnapshot(): HarnessProbe {
  return snapshot
}

export function resetHarnessProbeCache() {
  generation += 1
  inflight = null
  loadedAt = 0
  lastReady = null
  inflightSingle.clear()
  singleEpochs.clear()
  inflightOptions.clear()
  optionEpochs.clear()
  publish(INITIAL_PROBE)
}

/** 清除某个（或全部）引擎的 ACP 选项缓存并推进代际，避免旧响应晚到回写。 */
function invalidateOptionsForHarness(harnessId?: string) {
  const prefix = harnessId ? `${normalizeHarnessId(harnessId)}\u0000` : null
  const nextStates: Record<string, ModelOptionState> = { ...(snapshot.modelOptionStates ?? {}) }
  const nextErrors: Record<string, string | null> = { ...(snapshot.modelOptionErrors ?? {}) }

  for (const key of Object.keys(nextStates)) {
    if (!prefix || key.startsWith(prefix)) {
      delete nextStates[key]
      delete nextErrors[key]
    }
  }
  for (const key of [...optionEpochs.keys()]) {
    if (!prefix || key.startsWith(prefix)) {
      optionEpochs.set(key, (optionEpochs.get(key) ?? 0) + 1)
    }
  }
  for (const key of [...inflightOptions.keys()]) {
    if (!prefix || key.startsWith(prefix)) {
      inflightOptions.delete(key)
    }
  }
  return { nextStates, nextErrors }
}

/**
 * 合并一次 `/api/capabilities` 与 `/api/harnesses` 探测结果。
 */
export function mergeHarnessProbeResult(args: {
  prevReady: Pick<HarnessProbe, 'access' | 'harnesses' | 'cachedAt' | 'modelsByHarness'> | null
  currentModels: Record<string, HarnessModel[]>
  accessResult: PromiseSettledResult<unknown>
  listResult: PromiseSettledResult<{ items?: HarnessDescriptor[]; cachedAt?: string | null }>
}): { probe: HarnessProbe; shouldFetchModels: boolean; listSucceeded: boolean } {
  const { prevReady, currentModels, accessResult, listResult } = args

  let access: DshAccess = 'unknown'
  let accessNote: string | null = null
  if (accessResult.status === 'fulfilled') {
    const status = readAgentStatus(accessResult.value)
    access = status ?? 'unknown'
    if (status === null) accessNote = '能力声明里没有 agent 项。'
  } else {
    accessNote = errorMessage(accessResult.reason, '读不到能力声明')
    if (prevReady && prevReady.access !== 'probing') {
      access = prevReady.access
    }
  }

  if (listResult.status === 'fulfilled') {
    const harnesses = Array.isArray(listResult.value?.items) ? listResult.value.items.filter(h => !isHarnessPlaceholder(h.id)) : []
    const cachedAt = listResult.value?.cachedAt ?? null
    return {
      probe: {
        access,
        listState: 'ready',
        harnesses,
        cachedAt,
        note: accessNote,
        modelsByHarness: prevReady ? { ...prevReady.modelsByHarness } : currentModels,
      },
      shouldFetchModels: true,
      listSucceeded: true,
    }
  }

  const cause = listResult.reason
  // 仅端点不存在表示后端未实现。临时能力故障应保留旧目录供查看。
  const notImplemented = cause instanceof ApiError && cause.isNotFound

  if (!notImplemented && prevReady) {
    const reason = errorMessage(cause, '读不到引擎清单')
    return {
      probe: {
        access,
        listState: 'ready',
        stale: true,
        timedOut: cause instanceof ApiError && cause.code === 'timeout',
        harnesses: prevReady.harnesses,
        cachedAt: prevReady.cachedAt,
        note: `刷新引擎清单失败（${reason}），暂沿用上次检测结果。`,
        modelsByHarness: prevReady.modelsByHarness,
      },
      shouldFetchModels: false,
      listSucceeded: false,
    }
  }

  const listState: HarnessListState = notImplemented ? 'not_implemented' : 'failed'
  const listNote = notImplemented
    ? '后端还没有引擎清单接口。'
    : errorMessage(cause, '暂时读不到本机引擎，请检查本地服务。')

  return {
    probe: {
      access,
      listState,
      harnesses: [],
      cachedAt: null,
      note: listNote,
      timedOut: cause instanceof ApiError && cause.code === 'timeout',
      modelsByHarness: currentModels,
    },
    shouldFetchModels: false,
    listSucceeded: false,
  }
}

/** 对外的全量重新探测。force=true：清单回到 loading，并让后端跳过它自己的缓存。 */
export function refreshHarnesses(force = false): Promise<void> {
  return load(force)
}

function refresh(force = false): Promise<void> {
  return refreshHarnesses(force)
}

/**
 * 单项重探：`GET /api/harnesses?refresh=true&harnessId=<id>`（后端返回全列表），
 * 随后单独刷新目标引擎的模型目录并清理其 ACP 懒加载选项缓存，不影响其他引擎。
 */
export function refreshHarness(harnessId: string): Promise<void> {
  const normalized = normalizeHarnessId(harnessId)
  if (!normalized || isHarnessPlaceholder(normalized)) return Promise.resolve()
  if (snapshot.stale) return refreshHarnesses(true)
  const existing = inflightSingle.get(normalized)
  if (existing) return existing

  const genAtStart = generation
  const epoch = (singleEpochs.get(normalized) ?? 0) + 1
  singleEpochs.set(normalized, epoch)

  const task = (async () => {
    const nextProbing = { ...(snapshot.probingHarnesses ?? {}), [normalized]: true }
    publish({ ...snapshot, probingHarnesses: nextProbing })

    try {
      const targetDescriptor = matchHarness(snapshot.harnesses, normalized)
      const wireHarnessId = targetDescriptor?.id ?? normalized
      const listValue = await studioHttpApi().harnesses.list({ refresh: true, harnessId: wireHarnessId })
      if (generation !== genAtStart || singleEpochs.get(normalized) !== epoch) return

      const refreshedDesc = matchHarness(listValue.items, normalized)
      if (!refreshedDesc) throw new Error('重测结果未包含指定引擎')
      const modelKey = refreshedDesc.id
      // 只合并本次重测的引擎，防止另一引擎较迟返回的全表覆盖新状态。
      const harnesses = targetDescriptor
        ? snapshot.harnesses.map((h) => h.id === wireHarnessId ? refreshedDesc : h)
        : [...snapshot.harnesses, refreshedDesc]
      const { nextStates, nextErrors } = invalidateOptionsForHarness(normalized)
      publish({
        ...snapshot,
        listState: 'ready',
        harnesses,
        cachedAt: listValue.cachedAt ?? snapshot.cachedAt,
        modelStates: { ...snapshot.modelStates, [modelKey]: 'loading' },
        modelOptionStates: nextStates,
        modelOptionErrors: nextErrors,
      })

      let models = snapshot.modelsByHarness[modelKey] ?? []
      let state: ModelListState = 'ready'
      try {
        const list = await studioHttpApi().harnesses.models(modelKey)
        models = list.filter((item) => item.id.trim())
      } catch {
        state = 'failed'
      }

      if (generation !== genAtStart || singleEpochs.get(normalized) !== epoch) return
      const doneProbing = { ...(snapshot.probingHarnesses ?? {}) }
      delete doneProbing[normalized]
      const nextProbe: HarnessProbe = {
        ...snapshot,
        modelsByHarness: { ...snapshot.modelsByHarness, [modelKey]: models },
        modelStates: { ...snapshot.modelStates, [modelKey]: state },
        probingHarnesses: doneProbing,
      }
      lastReady = {
        access: nextProbe.access,
        harnesses: nextProbe.harnesses,
        cachedAt: nextProbe.cachedAt,
        modelsByHarness: nextProbe.modelsByHarness,
      }
      loadedAt = Date.now()
      publish(nextProbe)
    } catch (cause) {
      if (generation !== genAtStart || singleEpochs.get(normalized) !== epoch) return
      const doneProbing = { ...(snapshot.probingHarnesses ?? {}) }
      delete doneProbing[normalized]
      publish({
        ...snapshot,
        probingHarnesses: doneProbing,
        harnesses: snapshot.harnesses.map((h) => normalizeHarnessId(h.id) === normalized ? { ...h, stale: true } : h),
        note: `重新检测失败（${errorMessage(cause, '请检查本地服务')}）。`,
      })
    }
  })().finally(() => {
    if (singleEpochs.get(normalized) === epoch) inflightSingle.delete(normalized)
  })

  inflightSingle.set(normalized, task)
  return task
}

/**
 * ACP 引擎模型参数懒加载：`POST /api/harnesses/{id}/options` 请求 `{ model }`，
 * 将返回 `{ items: [...] }` 中对应模型的 `reasoningEfforts` 合入缓存。
 *
 * 守卫：
 * - 仅针对 `kind === 'acp'` 且可用、模型存在于目录中的条目；
 * - 并发去重（同一引擎+模型不重复发请求）；
 * - 代际防护（全量/单项刷新或更晚一次 force 请求到达时，旧响应不覆盖新状态）；
 * - 失败绝不伪造选项，仅记录 `failed` 与错误文案供重试。
 */
export function ensureModelOptions(
  harnessId: string,
  modelId: string,
  options: { force?: boolean } = {},
): Promise<void> {
  const cleanModel = modelId.trim()
  const normalized = normalizeHarnessId(harnessId)
  if (!normalized || !cleanModel) return Promise.resolve()

  const descriptor = matchHarness(snapshot.harnesses, normalized)
  if (!descriptor || descriptor.kind !== 'acp' || availabilityOf(snapshot, normalized).state !== 'available'
      || snapshot.modelStates?.[descriptor.id] !== 'ready') {
    return Promise.resolve()
  }

  const catalog = snapshot.modelsByHarness[descriptor.id]
  if (!catalog || !catalog.some((m) => m.id === cleanModel)) {
    return Promise.resolve()
  }

  const key = modelOptionKey(descriptor.id, cleanModel)
  const existing = inflightOptions.get(key)
  if (existing && !options.force) return existing

  const currentState = snapshot.modelOptionStates?.[key]
  if (!options.force && (currentState === 'ready' || currentState === 'loading')) {
    return Promise.resolve()
  }

  const genAtStart = generation
  const singleAtStart = singleEpochs.get(normalized) ?? 0
  const epoch = (optionEpochs.get(key) ?? 0) + 1
  optionEpochs.set(key, epoch)

  const task = (async () => {
    publish({
      ...snapshot,
      modelOptionStates: { ...(snapshot.modelOptionStates ?? {}), [key]: 'loading' },
      modelOptionErrors: { ...(snapshot.modelOptionErrors ?? {}), [key]: null },
    })

    try {
      const items = await studioHttpApi().harnesses.options(descriptor.id, cleanModel)
      if (
        generation !== genAtStart
        || (singleEpochs.get(normalized) ?? 0) !== singleAtStart
        || optionEpochs.get(key) !== epoch
      ) {
        return
      }

      const returned = items.find((item) => item.id === cleanModel)
      if (!returned || !Array.isArray(returned.reasoningEfforts)) {
        throw new Error('未返回所选模型的推理参数，请重新检测。')
      }
      const currentList = snapshot.modelsByHarness[descriptor.id]
      let nextModelsByHarness = snapshot.modelsByHarness
      if (currentList) {
        const updatedList = currentList.map((entry) => {
          if (entry.id !== cleanModel) return entry
          return {
            ...entry,
            ...(returned.label ? { label: returned.label } : {}),
            ...(returned.contextWindow !== undefined ? { contextWindow: returned.contextWindow } : {}),
            ...(returned.maxTokens !== undefined ? { maxTokens: returned.maxTokens } : {}),
            reasoningEfforts: returned.reasoningEfforts ? [...returned.reasoningEfforts] : [],
          }
        })
        nextModelsByHarness = { ...snapshot.modelsByHarness, [descriptor.id]: updatedList }
      }

      const nextProbe: HarnessProbe = {
        ...snapshot,
        modelsByHarness: nextModelsByHarness,
        modelOptionStates: { ...(snapshot.modelOptionStates ?? {}), [key]: 'ready' },
        modelOptionErrors: { ...(snapshot.modelOptionErrors ?? {}), [key]: null },
      }
      if (lastReady) {
        lastReady = { ...lastReady, modelsByHarness: nextModelsByHarness }
      }
      publish(nextProbe)
    } catch (cause) {
      if (
        generation !== genAtStart
        || (singleEpochs.get(normalized) ?? 0) !== singleAtStart
        || optionEpochs.get(key) !== epoch
      ) {
        return
      }
      // 失败不伪造选项：不写入任何 reasoningEfforts
      publish({
        ...snapshot,
        modelOptionStates: { ...(snapshot.modelOptionStates ?? {}), [key]: 'failed' },
        modelOptionErrors: {
          ...(snapshot.modelOptionErrors ?? {}),
          [key]: errorMessage(cause, '暂时无法读取该模型的强度选项'),
        },
      })
    }
  })().finally(() => {
    if (optionEpochs.get(key) === epoch) inflightOptions.delete(key)
  })

  inflightOptions.set(key, task)
  return task
}

function load(force: boolean): Promise<void> {
  if (inflight && !force) return inflight
  const gen = ++generation
  const task = probeOnce(force, gen).finally(() => {
    if (generation === gen) inflight = null
  })
  inflight = task
  return task
}

async function probeOnce(force: boolean, gen: number): Promise<void> {
  const hasData = lastReady !== null
  if (force || !hasData) {
    publish({
      ...snapshot,
      access: 'probing',
      listState: 'loading',
      note: null,
      stale: false,
      timedOut: false,
      probingHarnesses: {},
    })
  }

  const checking = setTimeout(() => {
    if (gen === generation) publishSignal({ id: 'harness-probe', source: 'health', status: 'done', stage: '正在检测本机引擎' })
  }, 800)
  const [accessResult, listResult] = await Promise.allSettled([
    studioHttpApi().system.capabilities(),
    studioHttpApi().harnesses.list({ refresh: force }),
  ]).finally(() => clearTimeout(checking))

  if (gen !== generation) return
  const merged = mergeHarnessProbeResult({
    prevReady: lastReady,
    currentModels: snapshot.modelsByHarness,
    accessResult,
    listResult,
  })

  const { nextStates: clearedOptionStates, nextErrors: clearedOptionErrors } = merged.shouldFetchModels
    ? invalidateOptionsForHarness()
    : { nextStates: snapshot.modelOptionStates ?? {}, nextErrors: snapshot.modelOptionErrors ?? {} }

  const modelStates: Record<string, ModelListState> = Object.fromEntries(
    merged.probe.harnesses.map(h => [h.id, merged.shouldFetchModels ? 'loading' : 'failed']),
  )
  publish({
    ...merged.probe,
    modelStates: { ...modelStates },
    modelOptionStates: clearedOptionStates,
    modelOptionErrors: clearedOptionErrors,
    probingHarnesses: {},
  })
  if (merged.listSucceeded) {
    lastReady = {
      access: merged.probe.access,
      harnesses: merged.probe.harnesses,
      cachedAt: merged.probe.cachedAt,
      modelsByHarness: merged.probe.modelsByHarness,
    }
  }
  loadedAt = merged.listSucceeded ? Date.now() : Date.now() - Math.max(0, FRESH_MS - 15_000)

  if (!merged.shouldFetchModels) {
    if (merged.probe.listState !== 'ready') {
      publish({ ...merged.probe, modelsByHarness: {}, modelOptionStates: {}, modelOptionErrors: {}, probingHarnesses: {} })
    }
    return
  }

  const prevModels = lastReady?.modelsByHarness ?? {}
  const modelsByHarness: Record<string, HarnessModel[]> = {}
  for (const h of merged.probe.harnesses) {
    if (prevModels[h.id]) modelsByHarness[h.id] = prevModels[h.id]
  }
  let retainedStaleModels = false
  await Promise.all(
    merged.probe.harnesses.map(async (h) => {
      const id = normalizeHarnessId(h.id)
      const epoch = singleEpochs.get(id)
      try {
        const list = await studioHttpApi().harnesses.models(h.id)
        modelsByHarness[h.id] = list.filter(item => item.id.trim())
        modelStates[h.id] = 'ready'
      } catch {
        modelStates[h.id] = 'failed'
        if (prevModels[h.id]?.length) {
          modelsByHarness[h.id] = prevModels[h.id]
          retainedStaleModels = true
        }
      }
      if (gen !== generation || epoch !== singleEpochs.get(id)) return
      const mergedModels = { ...snapshot.modelsByHarness, [h.id]: modelsByHarness[h.id] ?? [] }
      if (lastReady) lastReady = { ...lastReady, modelsByHarness: mergedModels }
      publish({ ...snapshot, modelStates: { ...snapshot.modelStates, [h.id]: modelStates[h.id] }, modelsByHarness: mergedModels })
    }),
  )

  if (gen !== generation) return
  const nextNote = merged.probe.note ?? (retainedStaleModels ? '部分引擎模型目录刷新失败，暂沿用上次检测结果。' : null)
  const finalProbe: HarnessProbe = { ...snapshot, note: nextNote }
  lastReady = {
    access: finalProbe.access,
    harnesses: finalProbe.harnesses,
    cachedAt: finalProbe.cachedAt,
    modelsByHarness: finalProbe.modelsByHarness,
  }
  publish(finalProbe)
}
