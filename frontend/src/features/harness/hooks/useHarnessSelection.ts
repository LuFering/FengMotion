import type { ExecutionMode } from '@/api/harnesses'
import { useSyncExternalStore } from 'react'
import { loadSettings } from '@/features/settings/model/settings-model'
import { DEFAULT_HARNESS_ID, normalizeHarnessId } from '@/features/harness/model/harnesses'

export interface HarnessSelection {
  harness: string
  model?: string
  reasoningEffort?: string
  /** 工作台当次选择。全局偏好不保存付费模式。 */
  executionMode?: ExecutionMode
  permissionMode?: import('@/api/harnesses').PermissionMode
}

const STORAGE_KEY = 'fengmotion:engine-selection'

let current: HarnessSelection | undefined
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function normalizeSelection(input: Partial<HarnessSelection> | null | undefined, fallback?: HarnessSelection): HarnessSelection {
  const rawHarness = typeof input?.harness === 'string' ? normalizeHarnessId(input.harness) : ''
  const harness = rawHarness || fallback?.harness || DEFAULT_HARNESS_ID
  const model = input && 'model' in input
    ? (typeof input.model === 'string' && input.model.trim() ? input.model.trim() : undefined)
    : harness === fallback?.harness ? fallback.model : undefined
  const reasoningEffort = input && 'reasoningEffort' in input
    ? (typeof input.reasoningEffort === 'string' && input.reasoningEffort.trim() ? input.reasoningEffort.trim() : undefined)
    : harness === fallback?.harness && model === fallback.model ? fallback.reasoningEffort : undefined
  return { harness, model, reasoningEffort }
}

function snapshot(): HarnessSelection {
  if (!current) {
    const s = loadSettings()
    const fromSettings = normalizeSelection({
      harness: s.harness,
      model: s.model || undefined,
      reasoningEffort: s.reasoningEffort || undefined,
    })
    current = fromSettings
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const saved: unknown = raw ? JSON.parse(raw) : null
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        const rec = saved as Record<string, unknown>
        const savedHarness = typeof rec.harness === 'string' ? normalizeHarnessId(rec.harness) : ''
        // 不再受静态引擎白名单限制：支持 dsh-sdk（含 deepseek 迁移）、codex、claude、opencode 及任意未知引擎 ID
        if (savedHarness) {
          current = {
            harness: savedHarness,
            model: typeof rec.model === 'string' && rec.model.trim() ? rec.model.trim() : undefined,
            reasoningEffort: typeof rec.reasoningEffort === 'string' && rec.reasoningEffort.trim() ? rec.reasoningEffort.trim() : undefined,
          }
        }
      }
    } catch { /* use settings defaults */ }
  }
  return current
}

export function setHarnessSelection(next: Partial<HarnessSelection>) {
  const base = snapshot()
  const value = normalizeSelection(next, base)
  if (
    value.harness === current?.harness
    && value.model === current?.model
    && value.reasoningEffort === current?.reasoningEffort
  ) {
    return
  }
  current = value
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value))
  } catch { /* memory remains usable */ }
  for (const listener of listeners) listener()
}

export function useHarnessSelection() {
  return useSyncExternalStore(subscribe, snapshot)
}

export const readHarnessSelection = (): HarnessSelection => ({ ...snapshot() })

/** 仅供单元测试重置内存缓存，确保跨用例读回最新 localStorage。 */
export function resetHarnessSelectionForTests() {
  current = undefined
}
