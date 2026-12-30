import { useHarnessSelection, setHarnessSelection, type HarnessSelection } from '@/features/harness/hooks/useHarnessSelection'
import { AVAILABILITY_LABEL } from '@/features/harness/hooks/useHarnesses'
import { resolveEngineSelection, useResolvedEngineSelection } from '@/features/harness/model/selection'
import { useState } from 'react'
import type { ExecutionMode, PermissionMode } from '@/api/harnesses'

/** 工作台输入框的引擎选择：统一解析后端目录、ACP 懒加载强度、只读能力与失效模型保护。 */
export function useComposerEngine(projectId: string, sessionId?: string | null, permissionMode?: PermissionMode) {
  const global = useHarnessSelection()
  const { probe, resolved: base } = useResolvedEngineSelection(global)
  const [choice, setChoice] = useState<{ key: string; mode: ExecutionMode } | null>(null)
  const key = JSON.stringify([projectId, sessionId, base.harnessId, base.modelId])
  const modes = base.matchedModel?.executionModes
  const executionMode = choice?.key === key && modes?.includes(choice.mode)
    ? choice.mode : modes?.find(mode => mode === 'standard')
  const resolved = resolveEngineSelection(probe, { ...global, executionMode, permissionMode })
  const setSelection = (next: HarnessSelection) => {
    if (next.harness !== base.harnessId || next.model !== base.modelId) setChoice(null)
    setHarnessSelection(next)
  }
  const setMode = (mode: ExecutionMode) => {
    if (modes?.includes(mode)) setChoice({ key, mode })
  }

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
    probe, resolved, engineUnavailable, engineStatusLabel, backendModels,
    effectiveModel, setSelection, setMode,
  }
}
