import type * as React from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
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

/** 构造按 (projectId, sessionId) 隔离的未发送引用作用域键。 */
export function uploadScopeKey(projectId: string | null | undefined, sessionId?: string | null): string {
  const p = projectId && projectId.trim() ? projectId.trim() : '__global__'
  const s = sessionId && sessionId.trim() ? sessionId.trim() : '__unbound__'
  return `${p}::${s}`
}

/*
 * 未发送引用分两类、各一套按 (projectId, sessionId) 隔离的桶，规则完全相同：
 *   - 上传附件（kind = upload）：发起上传时的会话就是它的归属；
 *   - 三库资源（素材 / 参考片 / 特效等非上传引用）：加入引用条时的会话就是它的归属。
 * 切换会话只是换一个桶来读，绝不把上一个会话的引用带进下一个会话。
 */
const scopedUploadBuckets = new Map<string, AgentReference[]>()
const scopedLibraryBuckets = new Map<string, AgentReference[]>()
/** 用户动过（增删改）过的三库资源桶：之后的默认资源不再覆盖它，主动清空后的 [] 优先。 */
const touchedLibraryScopes = new Set<string>()
/** 当前工程工作流自带的默认资源；没被动过的桶直接显示这一份。 */
const librarySeed: { current: AgentReference[] } = { current: [] }
const scopedListeners = new Set<() => void>()
const uploadRefOwners = new WeakMap<AgentReference, string>()
const libraryRefOwners = new WeakMap<AgentReference, string>()

const emptyRefs: AgentReference[] = []

function subscribeToScoped(notify: () => void) {
  scopedListeners.add(notify)
  return () => { scopedListeners.delete(notify) }
}

function notifyScopedListeners() {
  scopedListeners.forEach((listener) => {
    try { listener() } catch { /* ignore listener errors */ }
  })
}

function tagUploadOwner(ref: AgentReference, scopeKey: string): AgentReference {
  if (ref.kind !== 'upload') return ref
  const tagged: AgentReference = { ...ref }
  uploadRefOwners.set(tagged, scopeKey)
  return tagged
}

function tagLibraryOwner(ref: AgentReference, scopeKey: string): AgentReference {
  if (ref.kind === 'upload') return ref
  const tagged: AgentReference = { ...ref }
  libraryRefOwners.set(tagged, scopeKey)
  return tagged
}

/** 读取指定 (projectId, sessionId) 作用域下尚未发送的上传引用列表。 */
export function getScopedUploadReferences(projectId: string | null | undefined, sessionId?: string | null): AgentReference[] {
  return scopedUploadBuckets.get(uploadScopeKey(projectId, sessionId)) ?? emptyRefs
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
  notifyScopedListeners()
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
  notifyScopedListeners()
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
  notifyScopedListeners()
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
    notifyScopedListeners()
    return
  }
  const idSet = new Set(sentIds)
  const next = existing.filter((item) => !idSet.has(item.id))
  if (next.length === existing.length) return
  if (next.length === 0) scopedUploadBuckets.delete(key)
  else scopedUploadBuckets.set(key, next)
  notifyScopedListeners()
}

/**
 * 把 `fromSessionId` 桶里尚未发送的上传引用整体搬到 `toSessionId`：同一项目内
 * 「未绑定 → 首个真实会话」或「本地草稿会话 → 服务端会话」时换键，引用跟着草稿走。
 * 真实会话之间的切换（A ↔ B）不走这里，永不迁移。
 */
export function migrateScopedUploads(projectId: string, fromSessionId: string | null, toSessionId: string): void {
  const fromKey = uploadScopeKey(projectId, fromSessionId)
  const toKey = uploadScopeKey(projectId, toSessionId)
  const moving = scopedUploadBuckets.get(fromKey)
  if (fromKey === toKey || !moving?.length) return
  const existing = scopedUploadBuckets.get(toKey) ?? []
  const merged = [
    ...existing,
    ...moving.filter((ref) => !existing.some((item) => item.id === ref.id)).map((ref) => tagUploadOwner(ref, toKey)),
  ]
  scopedUploadBuckets.set(toKey, merged)
  scopedUploadBuckets.delete(fromKey)
  notifyScopedListeners()
}

/**
 * 仅在会话从无绑定（__unbound__）首次绑定到真实会话时迁移尚未发送的上传引用，
 * 真实会话之间的切换（A ↔ B）永不迁移。
 */
export function migrateUnboundUploadsToSession(projectId: string, sessionId: string): void {
  migrateScopedUploads(projectId, null, sessionId)
}

/* ── 三库资源（非上传引用）的会话桶 ───────────────────────────── */

/** 读取指定 (projectId, sessionId) 作用域下尚未发送的三库资源引用。没被动过的桶显示工作流默认资源。 */
export function getScopedLibraryReferences(projectId: string | null | undefined, sessionId?: string | null): AgentReference[] {
  const key = uploadScopeKey(projectId, sessionId)
  if (!touchedLibraryScopes.has(key)) return librarySeed.current
  return scopedLibraryBuckets.get(key) ?? emptyRefs
}

/** 工作流自带的默认资源。只影响没被动过的桶；用户增删改过的桶保持原样。 */
export function seedScopedLibraryReferences(seed: AgentReference[]): void {
  librarySeed.current = seed.filter((ref) => ref.kind !== 'upload')
}

function writeScopedLibraryReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  const key = uploadScopeKey(projectId, sessionId)
  const next = refs.filter((ref) => ref.kind !== 'upload').map((ref) => tagLibraryOwner(ref, key))
  touchedLibraryScopes.add(key)
  if (next.length === 0) scopedLibraryBuckets.delete(key)
  else scopedLibraryBuckets.set(key, next)
  notifyScopedListeners()
  return next
}

/** 整体替换指定 (projectId, sessionId) 桶内的三库资源引用。 */
export function setScopedLibraryReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  return writeScopedLibraryReferences(projectId, sessionId, refs)
}

/** 向指定 (projectId, sessionId) 桶追加三库资源引用（按 id 去重，绝不写入其他会话）。 */
export function addScopedLibraryReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  const others = refs.filter((ref) => ref.kind !== 'upload')
  if (others.length === 0) return getScopedLibraryReferences(projectId, sessionId)
  const current = getScopedLibraryReferences(projectId, sessionId)
  if (others.every((ref) => current.some((item) => item.id === ref.id))) return current
  return writeScopedLibraryReferences(projectId, sessionId, [
    ...current,
    ...others.filter((ref) => !current.some((item) => item.id === ref.id)),
  ])
}

/** 原地更新指定 (projectId, sessionId) 桶内的一条三库资源引用（如修改用途）。 */
export function updateScopedLibraryReference(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  ref: AgentReference,
): AgentReference[] {
  if (ref.kind === 'upload') return getScopedLibraryReferences(projectId, sessionId)
  const current = getScopedLibraryReferences(projectId, sessionId)
  if (!current.some((item) => item.id === ref.id)) return current
  return writeScopedLibraryReferences(projectId, sessionId, current.map((item) => (item.id === ref.id ? ref : item)))
}

/** 从指定 (projectId, sessionId) 桶移除一批三库资源引用；不传 ids 表示清空。 */
export function consumeSessionLibraryReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  sentIds?: string[],
): void {
  const current = getScopedLibraryReferences(projectId, sessionId)
  if (!current.length) {
    if (!sentIds) writeScopedLibraryReferences(projectId, sessionId, [])
    return
  }
  const next = sentIds ? current.filter((item) => !sentIds.includes(item.id)) : []
  if (next.length === current.length) return
  writeScopedLibraryReferences(projectId, sessionId, next)
}

/** 发送失败时把发送前快照里的三库资源引用放回本会话的引用条（按 id 去重）。 */
export function restoreSessionLibraryReferences(
  projectId: string | null | undefined,
  sessionId: string | null | undefined,
  refs: AgentReference[],
): AgentReference[] {
  return addScopedLibraryReferences(projectId, sessionId, refs)
}

/** 与上传引用同一规则：未绑定（或本地草稿会话）的引用跟着草稿搬到真实会话，不搬给其他真实会话。 */
export function migrateScopedLibraryReferences(projectId: string, fromSessionId: string | null, toSessionId: string): void {
  const fromKey = uploadScopeKey(projectId, fromSessionId)
  const toKey = uploadScopeKey(projectId, toSessionId)
  if (fromKey === toKey || !touchedLibraryScopes.has(fromKey)) return
  const moving = scopedLibraryBuckets.get(fromKey) ?? []
  const existing = getScopedLibraryReferences(projectId, toSessionId)
  writeScopedLibraryReferences(projectId, toSessionId, [
    ...existing,
    ...moving.filter((ref) => !existing.some((item) => item.id === ref.id)),
  ])
  touchedLibraryScopes.delete(fromKey)
  scopedLibraryBuckets.delete(fromKey)
  notifyScopedListeners()
}

/**
 * 提交前二次校验引用归属：过滤掉明确属于其他 (projectId, sessionId) 的引用，
 * 防止竞态下把会话 A 的附件带进会话 B 的请求。未登记来源的引用（如单测构造、工作流默认资源）原样保留。
 * 同一项目尚未绑定会话的桶（__unbound__）不算「其他会话」：首次发送建会话时它正等着随草稿迁移。
 */
export function filterReferencesForSession(
  refs: AgentReference[],
  projectId: string,
  sessionId: string | null | undefined,
): AgentReference[] {
  const targetKey = uploadScopeKey(projectId, sessionId)
  const pendingKey = uploadScopeKey(projectId, null)
  const targetUploads = scopedUploadBuckets.get(targetKey) ?? []
  const targetIds = new Set(targetUploads.map((item) => item.id))
  return refs.filter((ref) => {
    if (ref.kind === 'upload') {
      const owner = uploadRefOwners.get(ref)
      if (owner !== undefined) return owner === targetKey || owner === pendingKey
      if (targetIds.has(ref.id)) return true
      for (const [bucketKey, items] of scopedUploadBuckets.entries()) {
        if (bucketKey !== targetKey && bucketKey !== pendingKey && items.some((item) => item.id === ref.id)) {
          return false
        }
      }
      return true
    }
    const owner = libraryRefOwners.get(ref)
    if (owner === undefined) return true
    return owner === targetKey || owner === pendingKey
  })
}

/** 仅供回归测试清理内存中的会话引用桶。 */
export function resetScopedUploadsForTest(): void {
  scopedUploadBuckets.clear()
  scopedLibraryBuckets.clear()
  touchedLibraryScopes.clear()
  librarySeed.current = []
  notifyScopedListeners()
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
 * 工作台看片意见的上下文：维护本轮引用（上传附件与三库资源都按 projectId + sessionId 严格隔离）、
 * 意见记录与各轮摘要；并探测后端是否支持画面与时间段修改，连接失败时定时重探。
 */
export function useReviewContext({ backendCapability, capabilityProbe, progressWorkflow, projectId, sessionId = null, setBackendCapability, setCapabilityProbe }: UseReviewContextArgs) {
  /* 工作流自带的默认资源：只作为「没被动过的会话」的初始引用条，主动增删改过的会话不被它覆盖。 */
  const defaultLibraryRefs = useMemo<AgentReference[]>(
    () => (progressWorkflow ? workflowResourceReferences(progressWorkflow).filter((ref) => ref.kind !== 'upload') : []),
    [progressWorkflow],
  )
  seedScopedLibraryReferences(defaultLibraryRefs)

  const activeScopeRef = useRef({ projectId, sessionId })
  useLayoutEffect(() => {
    const previous = activeScopeRef.current
    activeScopeRef.current = { projectId, sessionId }
    if (previous.projectId === projectId && previous.sessionId === null && sessionId) {
      migrateUnboundUploadsToSession(projectId, sessionId)
      migrateScopedLibraryReferences(projectId, null, sessionId)
    }
  }, [projectId, sessionId])

  const sessionUploads = useSyncExternalStore(subscribeToScoped,
    () => getScopedUploadReferences(projectId, sessionId), () => emptyRefs)
  const sessionLibraryRefs = useSyncExternalStore(subscribeToScoped,
    () => getScopedLibraryReferences(projectId, sessionId), () => emptyRefs)

  const references = useMemo<AgentReference[]>(
    () => [...sessionLibraryRefs, ...sessionUploads],
    [sessionLibraryRefs, sessionUploads],
  )

  const setReferences: React.Dispatch<React.SetStateAction<AgentReference[]>> = useCallback((action) => {
    const { projectId: pid, sessionId: sid } = activeScopeRef.current
    const currentVisible = [...getScopedLibraryReferences(pid, sid), ...getScopedUploadReferences(pid, sid)]
    const nextVisible = typeof action === 'function' ? action(currentVisible) : action
    const nextNonUploads = nextVisible.filter((ref) => ref.kind !== 'upload')
    const nextUploads = nextVisible.filter((ref) => ref.kind === 'upload')
    setScopedUploadReferences(pid, sid, nextUploads)
    setScopedLibraryReferences(pid, sid, nextNonUploads)
  }, [])

  const addScopedReferences = useCallback((refs: AgentReference[], scope?: UploadReferenceScope) => {
    const targetProjectId = scope?.projectId ?? activeScopeRef.current.projectId
    const targetSessionId = scope && 'sessionId' in scope ? (scope.sessionId ?? null) : activeScopeRef.current.sessionId
    const uploads = refs.filter((ref) => ref.kind === 'upload')
    const others = refs.filter((ref) => ref.kind !== 'upload')
    if (uploads.length > 0) {
      addScopedUploadReferences(targetProjectId, targetSessionId, uploads)
    }
    if (others.length > 0) addScopedLibraryReferences(targetProjectId, targetSessionId, others)
  }, [])

  const updateScopedReference = useCallback((ref: AgentReference, scope?: UploadReferenceScope) => {
    const targetProjectId = scope?.projectId ?? activeScopeRef.current.projectId
    const targetSessionId = scope && 'sessionId' in scope ? (scope.sessionId ?? null) : activeScopeRef.current.sessionId
    if (ref.kind === 'upload') {
      updateScopedUploadReference(targetProjectId, targetSessionId, ref)
      return
    }
    updateScopedLibraryReference(targetProjectId, targetSessionId, ref)
  }, [])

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
        const msg = (err instanceof Error ? err.message.trim() : '') || '无法连接本机服务，请稍后重试。'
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
