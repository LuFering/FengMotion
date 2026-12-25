import { useHarnessSelection, setHarnessSelection, type HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { toComposerHarnesses, useResolvedEngineSelection } from '@/features/harness/model/selection'
import { useMemo } from 'react'

/** 工作台输入框的引擎选择：统一解析后端目录、ACP 懒加载强度、只读能力与失效模型保护。 */
export function useComposerEngine() {
  const engineSelection = useHarnessSelection()
  const { probe, resolved } = useResolvedEngineSelection(engineSelection)

  const setHarnessId = (harness: string) =>
    setHarnessSelection({ harness, model: undefined, reasoningEffort: undefined })

  const setModel = (model: string) => {
    const matched = resolved.catalog.models.find((m) => m.id === model)
    const nextEffort = engineSelection.reasoningEffort && matched?.reasoningEfforts?.includes(engineSelection.reasoningEffort)
      ? engineSelection.reasoningEffort
      : undefined
    setHarnessSelection({ model, reasoningEffort: nextEffort })
    if (resolved.isAcp) void probe.ensureModelOptions(resolved.harnessId, model)
  }

  const workbenchEffort = resolved.effectiveEffort ?? null
  const setWorkbenchEffort = (level: string) => setHarnessSelection({ ...resolved.submission, reasoningEffort: level || undefined })
  const setSelection = (next: HarnessSelection) => setHarnessSelection(next)

  const selectedHarness = resolved.descriptor ?? undefined
  const composerHarnesses = useMemo(() => toComposerHarnesses(probe), [probe])
  const backendModels = resolved.catalog.models
  const effectiveModel = resolved.modelId ?? ''
  const selectedAvailability = resolved.availability.state
  const harnessLoading = selectedAvailability === 'checking'
    || (selectedAvailability === 'available' && resolved.catalog.state === 'loading')
  const selectedEngineUnavailable = selectedAvailability !== 'available' && selectedAvailability !== 'checking'
  const engineUnavailable = !harnessLoading && (selectedEngineUnavailable
    || resolved.catalog.state !== 'ready' || !backendModels.length)
  const engineStatusLabel = resolved.modelInvalid
    ? '模型已失效'
    : (selectedEngineUnavailable ? AVAILABILITY_LABEL[selectedAvailability] : null)

  return {
    probe,
    resolved,
    engineSelection,
    harnessLoading,
    engineUnavailable,
    selectedEngineUnavailable,
    engineStatusLabel,
    backendModels,
    effectiveModel,
    composerHarnesses,
    selectedHarness,
    setHarnessId,
    setModel,
    setWorkbenchEffort,
    setSelection,
    workbenchEffort,
  }
}
