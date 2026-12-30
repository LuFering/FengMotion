/**
 * 统一的引擎 / 模型 / 思考强度解析函数（展示、提交、重试、压缩共用同一份逻辑）。
 *
 * 硬约束：
 * 1. 历史别名 `deepseek` 统一解析到 `dsh-sdk`；未知引擎 ID 保留原值并使用中性品牌；
 * 2. 显式指定的模型若不在当前已就绪的后端目录中，标记 `modelInvalid = true` 并保留原值，绝不静默替换成首项；
 * 3. 思考强度仅按当前模型真实声明的 `reasoningEfforts` 生效，无可用强度时不伪造选项；
 * 4. `capabilities.readOnlyPlan === false` 时显式标记不支持只读（ask）并给出说明。
 */
import { useEffect } from 'react'
import type { HarnessDescriptor, HarnessModel } from '@/api/harnesses'
import {
  DEFAULT_HARNESS_ID, supportedPermissions, type PermissionMode,
  formatEffortLabel,
  normalizeHarnessId,
  resolveHarnessBrand,
  type Harness,
} from '@/features/harness/model/harnesses'
import {
  AVAILABILITY_LABEL,
  availabilityOf,
  ensureModelOptions,
  getHarnessProbeSnapshot,
  refreshHarnesses,
  waitForHarnessList,
  matchHarness,
  modelOptionKey,
  modelsOf,
  useHarnesses,
  type HarnessAvailability,
  type HarnessProbe,
  type ModelOptionState,
} from '@/features/harness/hooks/useHarnesses'
import type { HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'

export interface ResolvedEngineSelection {
  /** 规范化后的引擎 ID（匹配后端 descriptor.id 或规范选择 ID） */
  harnessId: string
  /** 后端探测描述 */
  descriptor: HarnessDescriptor | null
  /** 品牌展示信息（未知品牌自动中性图标） */
  brand: Harness
  /** 引擎可用性 */
  availability: { state: HarnessAvailability; note: string | null }
  /** 后端模型目录及状态 */
  catalog: ReturnType<typeof modelsOf>
  /** 是否为 ACP 协议引擎 */
  isAcp: boolean
  /** 是否支持只读计划 / 只讨论模式（仅显式 false 时禁用） */
  permissionModes: PermissionMode[]
  readOnlyPlan: boolean
  /** 不支持只读模式时的提示 */
  readOnlyPlanReason: string | null
  /** 用户显式指定的模型 ID（空串/未设时为 undefined） */
  explicitModel: string | undefined
  /** 当前展示/使用的模型 ID：显式模型失效时保留原值，绝不静默替换 */
  modelId: string | undefined
  /** 展示用模型名 */
  modelLabel: string
  /** 匹配到的后端模型元数据 */
  matchedModel: HarnessModel | null
  /** 显式模型是否已失效（不在当前已就绪目录中） */
  modelInvalid: boolean
  /** 失效模型提示文案 */
  modelInvalidReason: string | null
  /** 可安全发给后端的模型 ID（仅目录确认有效时有值） */
  requestModel: string | undefined
  /** 当前模型真实支持的思考强度列表（空数组表示不支持或尚未加载，不伪造） */
  availableEfforts: string[]
  /** 后端是否明确返回了该模型的强度支持集合 */
  effortKnown: boolean
  /** 已从当前可用目录确认旧强度不再受支持，区别于等待查询。 */
  effortInvalid: boolean
  /** ACP 懒加载选项状态 */
  optionState: ModelOptionState
  /** ACP 懒加载失败文案 */
  optionError: string | null
  /** 最终可发送的思考强度 */
  effectiveEffort: string | undefined
  requestedEffort: string | undefined
  /** 阻止提交的原因（检测中为 null；不可用或模型失效时返回明确文案） */
  blockReason: string | null
  /** 供提交 / 压缩 / 重试共用的规范载荷 */
  submission: HarnessSelection
}

export function resolveEngineSelection(
  probe: HarnessProbe,
  selection: HarnessSelection,
): ResolvedEngineSelection {
  const requestedHarnessId = normalizeHarnessId(selection.harness) || DEFAULT_HARNESS_ID
  const descriptor = matchHarness(probe.harnesses, requestedHarnessId) ?? null
  const harnessId = descriptor?.id ?? requestedHarnessId
  const brand = resolveHarnessBrand(harnessId, descriptor?.name)
  const availability = availabilityOf(probe, harnessId)
  const catalog = modelsOf(probe, harnessId)
  const isAcp = descriptor?.kind === 'acp'
  const permissionModes = supportedPermissions(descriptor?.capabilities)
  const readOnlyPlan = permissionModes.includes('plan')
  const readOnlyPlanReason = readOnlyPlan
    ? null
    : `${brand.name} 暂不支持只读模式（只讨论 / ask），请切换到制作或改用其他引擎。`

  const explicitModel = selection.model?.trim() || undefined
  let modelId: string | undefined
  let modelLabel = ''
  let matchedModel: HarnessModel | null = null
  let modelInvalid = false
  let modelInvalidReason: string | null = null
  let requestModel: string | undefined

  if (explicitModel) {
    const found = catalog.models.find((m) => m.id === explicitModel) ?? null
    if (found) {
      modelId = found.id
      modelLabel = found.label || found.id
      matchedModel = found
      requestModel = found.id
    } else if (
      catalog.state === 'ready' && availability.state === 'available'
      && (catalog.source === 'server' || (catalog.state === 'ready' && catalog.source === 'none'))
    ) {
      // 显式模型失效：保留原值并要求重选，禁止静默替换为第一项
      modelId = explicitModel
      modelLabel = explicitModel
      modelInvalid = true
      modelInvalidReason = `已选模型「${explicitModel}」不在 ${brand.name} 当前目录中，请重新选择。`
      requestModel = undefined
    } else {
      modelId = explicitModel
      modelLabel = explicitModel
      requestModel = undefined
    }
  } else {
    const fallback = catalog.models.find((m) => m.default) ?? catalog.models[0] ?? null
    if (fallback) {
      modelId = fallback.id
      modelLabel = fallback.label || fallback.id
      matchedModel = fallback
      requestModel = fallback.id
    }
  }

  const key = modelId ? modelOptionKey(harnessId, modelId) : ''
  const optionState: ModelOptionState = key ? (probe.modelOptionStates?.[key] ?? 'idle') : 'idle'
  const optionError = key ? (probe.modelOptionErrors?.[key] ?? null) : null
  const optionsRefreshing = isAcp && (optionState === 'loading' || optionState === 'failed')
  const availableEfforts = optionsRefreshing ? [] : (matchedModel?.reasoningEfforts?.filter(Boolean) ?? [])
  const effortKnown = !optionsRefreshing && Array.isArray(matchedModel?.reasoningEfforts)
  const requestedEffort = selection.reasoningEffort?.trim() || undefined
  const effectiveEffort = requestedEffort && availableEfforts.includes(requestedEffort) ? requestedEffort : undefined

  let blockReason: string | null = null
  if (availability.state !== 'available') {
    blockReason = availability.note || `${brand.name} ${AVAILABILITY_LABEL[availability.state]}`
  } else if (modelInvalid) {
    blockReason = modelInvalidReason
  } else if (catalog.state !== 'ready' || !matchedModel) {
    blockReason = catalog.state === 'loading' ? '正在读取模型目录，请稍候。' : '模型目录不可用，请重新检测。'
  } else if (selection.executionMode && !matchedModel.executionModes?.includes(selection.executionMode)) {
    blockReason = '当前模型不再支持所选运行模式，请重新选择。'
  } else if (requestedEffort && !effectiveEffort && selection.executionMode !== 'ultracode') {
    if (optionError) blockReason = optionError
    else if (effortKnown) blockReason = `当前模型不支持思考强度「${requestedEffort}」，请重新选择模型或强度。`
    else blockReason = isAcp ? '正在确认所选思考强度，请稍候。' : '无法确认所选思考强度，请重新检测或改用默认强度。'
  }

  if (!blockReason && selection.permissionMode && !permissionModes.includes(selection.permissionMode)) {
    blockReason = '当前引擎不支持所选权限，请切换权限或引擎。'
  }
  const submission: HarnessSelection = {
    ...(selection.permissionMode ? { permissionMode: selection.permissionMode } : {}),
    harness: harnessId,
    ...(requestModel ? { model: requestModel } : {}),
    ...(effectiveEffort && selection.executionMode !== 'ultracode' ? { reasoningEffort: effectiveEffort } : {}),
    ...(selection.executionMode ? { executionMode: selection.executionMode } : {}),
  }

  return {
    harnessId,
    descriptor,
    brand,
    availability,
    catalog,
    isAcp,
    permissionModes,
    readOnlyPlan,
    readOnlyPlanReason,
    explicitModel,
    modelId,
    modelLabel,
    matchedModel,
    modelInvalid,
    modelInvalidReason,
    requestModel,
    availableEfforts,
    effortKnown,
    effortInvalid: Boolean(availability.state === 'available' && catalog.state === 'ready'
      && matchedModel && effortKnown && requestedEffort && !effectiveEffort),
    optionState,
    optionError,
    effectiveEffort,
    requestedEffort,
    blockReason,
    submission,
  }
}

/** 等目录及显式参数就绪。取消只作废此次发送，不影响其他视图的探测。 */
export async function prepareEngineSelection(selection: HarnessSelection, signal?: AbortSignal): Promise<ResolvedEngineSelection | null> {
  const selected = { ...selection }
  const active = signal ?? new AbortController().signal
  if (active.aborted) return null
  if (getHarnessProbeSnapshot().listState === 'loading') void refreshHarnesses()
  const probe = await waitForHarnessList(active, selected.harness)
  if (!probe) return null
  const resolved = resolveEngineSelection(probe, selected)
  if (resolved.isAcp && resolved.matchedModel && selected.reasoningEffort && !resolved.effortKnown
    && resolved.availability.state === 'available' && resolved.optionState !== 'failed') {
    const options = ensureModelOptions(resolved.harnessId, resolved.matchedModel.id)
    // 多个面板共享同一个参数请求。撤回发送时只结束本次等待。
    await new Promise<void>(resolve => {
      const finish = () => {
        active.removeEventListener('abort', finish)
        resolve()
      }
      active.addEventListener('abort', finish, { once: true })
      void options.then(finish, finish)
      if (active.aborted) finish()
    })
  }
  return active.aborted ? null : resolveEngineSelection(getHarnessProbeSnapshot(), selected)
}

/** 折叠态胶囊文案：例如「OpenCode · GLM 5.4 · 高」；窄窗优先保留模型名。 */
export function formatSelectionSummary(
  resolved: ResolvedEngineSelection,
  options: { compact?: boolean } = {},
): string {
  if (resolved.availability.state === 'checking') return '检测中…'
  if (resolved.availability.state !== 'available') {
    return options.compact
      ? AVAILABILITY_LABEL[resolved.availability.state]
      : `${resolved.brand.short} · ${AVAILABILITY_LABEL[resolved.availability.state]}`
  }
  if (resolved.modelInvalid) {
    return options.compact ? `${resolved.modelLabel}（已失效）` : `${resolved.brand.short} · ${resolved.modelLabel} · 需重选`
  }
  const modelPart = resolved.modelLabel || (resolved.catalog.state === 'loading' ? '读取模型…' : '默认模型')
  const effortLabel = formatEffortLabel(resolved.requestedEffort)
  const effortPart = resolved.effortInvalid ? '强度失效'
    : effortLabel && !resolved.effectiveEffort ? effortLabel + '（待确认）' : effortLabel
  if (options.compact) {
    return effortPart ? `${modelPart} · ${effortPart}` : modelPart
  }
  return [resolved.brand.short, modelPart, effortPart].filter(Boolean).join(' · ')
}

/** 组装 EmbeddedComposer 的 harnesses 列表：未知品牌走中性图标，不回落 DeepSeek。 */
export function toComposerHarnesses(probe: HarnessProbe) {
  return probe.harnesses.map((h) => {
    const brand = resolveHarnessBrand(h.id, h.name)
    return {
      id: h.id,
      name: brand.name,
      iconUrl: brand.icon,
      available: availabilityOf(probe, h.id).state === 'available'
        && modelsOf(probe, h.id).state === 'ready' && !!probe.modelsByHarness[h.id]?.length,
      models: (probe.modelsByHarness[h.id] ?? []).map((m) => ({
        id: m.id,
        name: m.label || m.id,
        reasoningEfforts: m.reasoningEfforts,
      })),
    }
  })
}

/**
 * 解析当前选择并自动为 ACP 选中模型懒加载 `/options`（仅在 idle 时触发一次，失败不死循环）。
 */
export function useResolvedEngineSelection(selection: HarnessSelection) {
  const probe = useHarnesses()
  const resolved = resolveEngineSelection(probe, selection)

  useEffect(() => {
    if (
      resolved.isAcp
      && resolved.availability.state === 'available'
      && resolved.matchedModel
      && resolved.optionState === 'idle'
    ) {
      void ensureModelOptions(resolved.harnessId, resolved.matchedModel.id)
    }
  }, [
    resolved.isAcp,
    resolved.availability.state,
    resolved.harnessId,
    resolved.matchedModel,
    resolved.optionState,
  ])

  return { probe, resolved }
}
