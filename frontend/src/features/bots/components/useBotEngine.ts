import type { HarnessAvailability, HarnessProbe } from '@/features/harness/hooks/useHarnesses'
import { useHarnessSelection, type HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { formatEffortLabel, type Harness } from '@/features/harness/model/harnesses'
import {
  resolveEngineSelection,
  useResolvedEngineSelection,
  type ResolvedEngineSelection,
} from '@/features/harness/model/selection'
import type { Bot } from '../model/types'

export interface BotEngineView {
  /** 实际会用的选择：Bot 自己的，或跟随全局 */
  selection: HarnessSelection
  followsGlobal: boolean
  harness: Harness | null
  state: HarnessAvailability
  note: string | null
  /** 模型显示名；显式失效模型保留原值并标注，不静默替换 */
  modelLabel: string
  /** 思考强度显示名（空串表示默认或未指定） */
  effortLabel: string
  /** 固定或跟随的显式模型是否已失效 */
  modelInvalid: boolean
  modelInvalidReason: string | null
  /** 当前引擎是否支持只读模式（ask） */
  readOnlyPlan: boolean
  readOnlyPlanReason: string | null
  resolved: ResolvedEngineSelection
}

export function engineViewOf(
  probe: HarnessProbe,
  engine: HarnessSelection | null,
  global: HarnessSelection,
): BotEngineView {
  const selection = engine ?? global
  const resolved = resolveEngineSelection(probe, selection)
  const modelLabel = resolved.modelLabel
    || (resolved.catalog.source === 'server' ? '默认模型' : '')
  return {
    selection: {
      harness: resolved.harnessId,
      model: selection.model,
      reasoningEffort: selection.reasoningEffort,
    },
    followsGlobal: engine === null,
    harness: resolved.brand,
    state: resolved.availability.state,
    note: resolved.availability.note,
    modelLabel,
    effortLabel: formatEffortLabel(selection.reasoningEffort),
    modelInvalid: resolved.modelInvalid,
    modelInvalidReason: resolved.modelInvalidReason,
    readOnlyPlan: resolved.readOnlyPlan,
    readOnlyPlanReason: resolved.readOnlyPlanReason,
    resolved,
  }
}

/** 订阅引擎探测与全局选择，得出某个 Bot 的引擎视图，并自动为 ACP 模型懒加载强度选项。 */
export function useBotEngine(bot: Bot | null) {
  const global = useHarnessSelection()
  const activeSelection = bot?.engine ?? global
  const { probe } = useResolvedEngineSelection(activeSelection)
  return { probe, global, view: engineViewOf(probe, bot?.engine ?? null, global) }
}
