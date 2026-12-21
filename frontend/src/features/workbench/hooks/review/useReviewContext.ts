import type * as React from 'react'
import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import type { AgentReference } from '@/api/studioApi'
import { workflowResourceReferences } from '@/features/workflow/services/workflowService'
import { useWorkbenchReview } from '@/features/workbench/hooks/useWorkbenchReview'
import { studioHttpApi } from '@/api'
import type { BackendCapabilityInfo } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { WorkflowDef } from '@/features/workflow/model/workflowTypes'
import type { WorkbenchProps } from '@/features/workbench/Workbench'

export interface UploadReferenceScope {
  projectId?: string
  sessionId?: string | null
}

/** 构造按 (projectId, sessionId) 隔离的未发送上传引用作用域键。 */
export function uploadScopeKey(projectId: string | null | undefined, sessionId?: string | null): string {
  const p = projectId && projectId.trim() ? projectId.trim() : '__global__'
  const s = sessionId && sessionId.trim() ? sessionId.trim() : '__unbound__'
  return `${p}::${s}`
}

const scopedUploadBuckets = new Map<string, AgentReference[]>()
const scopedUploadListeners = new Set<() => void>()
const uploadRefOwners = new WeakMap<AgentReference, string>()

function notifyScopedUploadListeners() {
  scopedUploadListeners.forEach((listener) => {
    try { listener() } catch { /* ignore listener errors */ }
  })
}

function tagUploadOwner(ref: AgentReference, scopeKey: string): AgentReference {
  if (ref.kind !== 'upload') return ref
  const tagged: AgentReference = { ...ref }
  uploadRefOwners.set(tagged, scopeKey)
  return tagged
}

/** 读取指定 (projectId, sessionId) 作用域下尚未发送的上传引用列表。 */
export function getScopedUploadReferences(projectId: string | null | undefined, sessionId?: string | null): AgentReference[] {
  return scopedUploadBuckets.get(uploadScopeKey(projectId, sessionId)) ?? []
}

/** 将上传引用写入指定 (projectId, sessionId) 桶（按 id 去重，绝不写入其他会话）。 */
export function addScopedUploadReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  const uploads = refs.filter((ref) => ref.kind === 'upload')
  const key = uploadScopeKey(projectId, sessionId)
  const existing = scopedUploadBuckets.get(key) ?? []
  if (uploads.length === 0) return existing
  const added = uploads
    .filter((ref) => !existing.some((item) => item.id === ref.id))
    .map((ref) => tagUploadOwner(ref, key))
  if (added.length === 0) return existing
  const next = [...existing, ...added]
  scopedUploadBuckets.set(key, next)
  notifyScopedUploadListeners()
  return next
}

/** 整体替换指定 (projectId, sessionId) 桶内的上传引用。 */
export function setScopedUploadReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  const key = uploadScopeKey(projectId, sessionId)
  const uploads = refs.filter((ref) => ref.kind === 'upload').map((ref) => tagUploadOwner(ref, key))
  if (uploads.length === 0) scopedUploadBuckets.delete(key)
  else scopedUploadBuckets.set(key, uploads)
  notifyScopedUploadListeners()
  return uploads
}

/** 原地更新指定 (projectId, sessionId) 桶内的一条上传引用（如修改用途）。 */
export function updateScopedUploadReference(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  ref: AgentReference,
): AgentReference[] {
  const key = uploadScopeKey(projectId, sessionId)
  const existing = scopedUploadBuckets.get(key) ?? []
  if (ref.kind !== 'upload' || !existing.some((item) => item.id === ref.id)) return existing
  const next = existing.map((item) => (item.id === ref.id ? tagUploadOwner(ref, key) : item))
  scopedUploadBuckets.set(key, next)
  notifyScopedUploadListeners()
  return next
}

/** 发送成功后消费指定 (projectId, sessionId) 已发出的上传引用；不影响其他会话桶。 */
export function consumeSessionUploads(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  sentIds?: string[],
): void {
  const key = uploadScopeKey(projectId, sessionId)
  const existing = scopedUploadBuckets.get(key)
  if (!existing?.length) return
  if (!sentIds) {
    scopedUploadBuckets.delete(key)
    notifyScopedUploadListeners()
    return
  }
  const idSet = new Set(sentIds)
  const next = existing.filter((item) => !idSet.has(item.id))
  if (next.length === existing.length) return
  if (next.length === 0) scopedUploadBuckets.delete(key)
  else scopedUploadBuckets.set(key, next)
  notifyScopedUploadListeners()
}

/**
 * 仅在会话从无绑定（__unbound__）首次绑定到真实会话时迁移尚未发送的上传引用，
 * 真实会话之间的切换（A ↔ B）永不迁移。
 */
export function migrateUnboundUploadsToSession(projectId: string, sessionId: string): void {
  const unboundKey = uploadScopeKey(projectId, null)
  const unbound = scopedUploadBuckets.get(unboundKey)
  if (!unbound?.length) return
  const targetKey = uploadScopeKey(projectId, sessionId)
  if (unboundKey === targetKey) return
  const existing = scopedUploadBuckets.get(targetKey) ?? []
  const merged = [
    ...existing,
    ...unbound.filter((ref) => !existing.some((item) => item.id === ref.id)).map((ref) => tagUploadOwner(ref, targetKey)),
  ]
  scopedUploadBuckets.set(targetKey, merged)
  scopedUploadBuckets.delete(unboundKey)
  notifyScopedUploadListeners()
}

/**
 * 提交前二次校验引用归属：过滤掉明确属于其他 (projectId, sessionId) 的上传引用，
 * 防止竞态下把会话 A 的附件带进会话 B 的请求。未登记来源的引用（如单测构造）原样保留。
 */
export function filterReferencesForSession(
  refs: AgentReference[],
  projectId: string,
  sessionId: string | null | undefined,
): AgentReference[] {
  const targetKey = uploadScopeKey(projectId, sessionId)
  const targetBucket = scopedUploadBuckets.get(targetKey) ?? []
  const targetIds = new Set(targetBucket.map((item) => item.id))
  return refs.filter((ref) => {
    if (ref.kind !== 'upload') return true
    const owner = uploadRefOwners.get(ref)
    if (owner !== undefined) return owner === targetKey
    if (targetIds.has(ref.id)) return true
    for (const [bucketKey, items] of scopedUploadBuckets.entries()) {
      if (bucketKey !== targetKey && items.some((item) => item.id === ref.id)) {
        return false
      }
    }
    return true
  })
}

/** 仅供回归测试清理内存中的会话上传引用桶。 */
export function resetScopedUploadsForTest(): void {
  scopedUploadBuckets.clear()
  notifyScopedUploadListeners()
}

export interface UseReviewContextArgs {
  backendCapability: BackendCapabilityInfo
  capabilityProbe: number
  progressWorkflow: WorkflowDef | null
  projectId: WorkbenchProps['projectId']
  sessionId?: string | null
  referencesEdited: React.RefObject<boolean>
  setBackendCapability: React.Dispatch<React.SetStateAction<BackendCapabilityInfo>>
  setCapabilityProbe: React.Dispatch<React.SetStateAction<number>>
}

/**
 * 工作台看片意见的上下文：维护本轮引用（上传附件按 projectId + sessionId 严格隔离）、
 * 意见记录与各轮摘要；并探测后端是否支持画面与时间段修改，连接失败时定时重探。
 */
export function useReviewContext({ backendCapability, capabilityProbe, progressWorkflow, projectId, sessionId = null, referencesEdited, setBackendCapability, setCapabilityProbe }: UseReviewContextArgs) {
  const [nonUploadReferences, setNonUploadReferences] = useState<AgentReference[]>(() =>
    (progressWorkflow ? workflowResourceReferences(progressWorkflow) : []).filter((ref) => ref.kind !== 'upload'),
  )
  const [uploadTick, setUploadTick] = useState(0)
  const nonUploadRef = useRef(nonUploadReferences)
  nonUploadRef.current = nonUploadReferences
  const activeScopeRef = useRef({ projectId, sessionId })
  const prevSessionRef = useRef<{ projectId: string; sessionId: string | null }>({ projectId, sessionId })

  if (prevSessionRef.current.projectId === projectId && prevSessionRef.current.sessionId === null && sessionId) {
    migrateUnboundUploadsToSession(projectId, sessionId)
  }
  prevSessionRef.current = { projectId, sessionId }
  activeScopeRef.current = { projectId, sessionId }

  useEffect(() => {
    const listener = () => setUploadTick((n) => n + 1)
    scopedUploadListeners.add(listener)
    return () => { scopedUploadListeners.delete(listener) }
  }, [])

  const sessionUploads = useMemo(() => {
    void uploadTick
    return getScopedUploadReferences(projectId, sessionId)
  }, [projectId, sessionId, uploadTick])

  const references = useMemo<AgentReference[]>(
    () => [...nonUploadReferences, ...sessionUploads],
    [nonUploadReferences, sessionUploads],
  )

  const setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>> = useCallback((action) => {
    const { projectId: pid, sessionId: sid } = activeScopeRef.current
    const currentVisible = [...nonUploadRef.current, ...getScopedUploadReferences(pid, sid)]
    const nextVisible = typeof action === 'function' ? action(currentVisible) : action
    const nextNonUploads = nextVisible.filter((ref) => ref.kind !== 'upload')
    const nextUploads = nextVisible.filter((ref) => ref.kind === 'upload')
    nonUploadRef.current = nextNonUploads
    setNonUploadReferences(nextNonUploads)
    setScopedUploadReferences(pid, sid, nextUploads)
  }, [])

  const addScopedReferences = useCallback((refs: AgentReference[], scope?: UploadReferenceScope) => {
    const targetProjectId = scope?.projectId ?? activeScopeRef.current.projectId
    const targetSessionId = scope && 'sessionId' in scope ? (scope.sessionId ?? null) : activeScopeRef.current.sessionId
    const uploads = refs.filter((ref) => ref.kind === 'upload')
    const others = refs.filter((ref) => ref.kind !== 'upload')
    if (uploads.length > 0) {
      addScopedUploadReferences(targetProjectId, targetSessionId, uploads)
    }
    const isActiveScope = uploadScopeKey(targetProjectId, targetSessionId)
      === uploadScopeKey(activeScopeRef.current.projectId, activeScopeRef.current.sessionId)
    if (others.length > 0 && isActiveScope) {
      setNonUploadReferences((old) => {
        const next = [...old, ...others.filter((ref) => !old.some((o) => o.id === ref.id))]
        nonUploadRef.current = next
        return next
      })
    }
  }, [])

  const updateScopedReference = useCallback((ref: AgentReference, scope?: UploadReferenceScope) => {
    const targetProjectId = scope?.projectId ?? activeScopeRef.current.projectId
    const targetSessionId = scope && 'sessionId' in scope ? (scope.sessionId ?? null) : activeScopeRef.current.sessionId
    if (ref.kind === 'upload') {
      updateScopedUploadReference(targetProjectId, targetSessionId, ref)
      return
    }
    const isActiveScope = uploadScopeKey(targetProjectId, targetSessionId)
      === uploadScopeKey(activeScopeRef.current.projectId, activeScopeRef.current.sessionId)
    if (isActiveScope) {
      setNonUploadReferences((old) => {
        const next = old.map((o) => (o.id === ref.id ? ref : o))
        nonUploadRef.current = next
        return next
      })
    }
  }, [])

  const seededWorkflow = useRef(progressWorkflow ? `${projectId}:${progressWorkflow.id}` : null)
  useEffect(() => {
    if (!progressWorkflow) return
    const key = `${projectId}:${progressWorkflow.id}`
    if (seededWorkflow.current === key) return
    seededWorkflow.current = key
    if (referencesEdited.current) return
    const initial = workflowResourceReferences(progressWorkflow).filter((ref) => ref.kind !== 'upload')
    setNonUploadReferences((previous) => (previous.length ? previous : initial))
  }, [progressWorkflow, projectId, referencesEdited])
  const originalBrief = String(progressWorkflow?.nodes.find((n) => n.type === 'prompt')?.params.text ?? progressWorkflow?.description ?? '')
  const review = useWorkbenchReview(projectId, originalBrief)
  const retryBackendCapability = useCallback(() => setCapabilityProbe((n) => n + 1), [setCapabilityProbe])
  useEffect(() => {
    let active = true
    setBackendCapability({ status: 'checking' })
    void studioHttpApi().workflowContext.previewImageCapability(projectId)
      .then((capability) => {
        if (!active) return
        /* 画面与时间段需要的接口不同，分开记录，避免一项缺失把另一项也关掉。 */
        const missingForSpan: string[] = []
        if (!capability.baseVersionCheck) missingForSpan.push('版本预检校验')
        if (!capability.atomicCorrection) missingForSpan.push('原子意见保存')
        if (!capability.correctionRetryId) missingForSpan.push('重试任务标识')
        const missingForImage = capability.supported ? [...missingForSpan] : ['画面图像接收', ...missingForSpan]
        setBackendCapability({
          status: missingForSpan.length > 0 ? 'unsupported' : 'ready',
          spanSupported: missingForSpan.length === 0,
          imageSupported: missingForImage.length === 0,
          missingForSpan,
          missingForImage,
        })
      })
      .catch((err) => {
        if (!active) return
        const msg = err instanceof Error ? err.message : String(err)
        setBackendCapability({ status: 'connection_error', error: msg })
      })
    return () => { active = false }
  }, [projectId, capabilityProbe, setBackendCapability])
  /* 后端恢复后自动重探：只在「连接失败」状态下轮询，避免常态打扰服务。 */
  useEffect(() => {
    if (backendCapability.status !== 'connection_error') return
    const timer = window.setTimeout(() => setCapabilityProbe((n) => n + 1), 15000)
    return () => window.clearTimeout(timer)
  }, [backendCapability.status, capabilityProbe, setCapabilityProbe])

  return { setReferences, addScopedReferences, updateScopedReference, review, references, retryBackendCapability }
}
