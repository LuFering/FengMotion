import { ApiError, studioHttpApi } from '@/api'

type Document = {
  namespace: string
  id: string
  projectId: string | null
  revision: number
  data: unknown
  deleted: boolean
  updatedAt: string
}

type Status = {
  ready: boolean
  pending: number
  error: string
  initError: string
  conflicts: number
  epoch: number
}

type SyncMarker = {
  revision: number
  data: unknown
  deleted: boolean
  windowId?: string
}

export type DocumentConflict = {
  key: string
  namespace: string
  id: string
  storageKey: string
  baseRevision: number
  localData: unknown
  localDeleted: boolean
  reason: string
  detectedAt: string
  windowId: string
}

type QueuedEarlyWrite = {
  storageKey: string
  snapshot: unknown
}

const WINDOW_ID_KEY = 'fengmotion:local-documents:window-id'
const WINDOW_SYNC_KEY = 'fengmotion:local-documents:window-sync:v1'
const WINDOW_CONFLICTS_KEY = 'fengmotion:local-documents:window-conflicts:v1'
const SYNC_PREFIX = 'fengmotion:document-sync:'
const CONFLICT_PREFIX = 'fengmotion:document-conflict:v1:'
const BACKUP_LATEST_KEY = 'fengmotion:local-document-backup:latest'

function getSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage ? sessionStorage : null
  } catch {
    return null
  }
}

function getOrCreateWindowId(): string {
  const ss = getSessionStorage()
  try {
    const existing = ss?.getItem(WINDOW_ID_KEY)
    if (existing) return existing
  } catch {
    /* ignore */
  }
  const generated =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `win-${crypto.randomUUID()}`
      : `win-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  try {
    ss?.setItem(WINDOW_ID_KEY, generated)
  } catch {
    /* ignore */
  }
  return generated
}

const windowId = getOrCreateWindowId()
const rows = new Map<string, Document>()
const listeners = new Set<() => void>()
const baselineMembers = new Map<string, Set<string>>()
const windowBases = new Map<string, SyncMarker>()
const activeConflicts = new Map<string, DocumentConflict>()
const docErrors = new Map<string, string>()
const earlyQueue: QueuedEarlyWrite[] = []

let status: Status = { ready: false, pending: 0, error: '', initError: '', conflicts: 0, epoch: 0 }
let chain = Promise.resolve()

const key = (namespace: string, id: string) => `${namespace}:${id}`

export const subscribeDocuments = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

export const documentsStatus = () => status

export function documentConflicts(): DocumentConflict[] {
  return [...activeConflicts.values()].map((item) => structuredClone(item))
}

export function documentErrors(): Record<string, string> {
  return Object.fromEntries(docErrors.entries())
}

function combinedError(): string {
  if (docErrors.size === 0) return ''
  const unique = [...new Set(docErrors.values())]
  return unique.join('；')
}

function emit(patch: Partial<Status>) {
  status = { ...status, ...patch }
  listeners.forEach((fn) => fn())
}

/** 写入可能发生在别的组件渲染期间（例如首次读取时补种演示工作流），通知延后到微任务，避免渲染中更新边界组件。 */
function emitLater(patch: Partial<Status>) {
  status = { ...status, ...patch }
  queueMicrotask(() => listeners.forEach((fn) => fn()))
}

export const readLocalJson = <T,>(storageKey: string, fallback: T): T => {
  try {
    return JSON.parse(localStorage.getItem(storageKey) ?? 'null') ?? fallback
  } catch {
    return fallback
  }
}

function loadSessionMap<T>(sessionKey: string, target: Map<string, T>) {
  const ss = getSessionStorage()
  if (!ss) return
  try {
    const raw = ss.getItem(sessionKey)
    if (!raw) return
    const parsed = JSON.parse(raw) as Record<string, T>
    if (!parsed || typeof parsed !== 'object') return
    for (const [k, v] of Object.entries(parsed)) {
      if (!target.has(k)) target.set(k, v)
    }
  } catch {
    /* ignore */
  }
}

function saveSessionMap<T>(sessionKey: string, source: Map<string, T>) {
  const ss = getSessionStorage()
  if (!ss) return
  try {
    ss.setItem(sessionKey, JSON.stringify(Object.fromEntries(source.entries())))
  } catch {
    /* ignore */
  }
}

loadSessionMap<SyncMarker>(WINDOW_SYNC_KEY, windowBases)
loadSessionMap<DocumentConflict>(WINDOW_CONFLICTS_KEY, activeConflicts)

function setWindowBase(docKey: string, marker: SyncMarker) {
  windowBases.set(docKey, {
    revision: marker.revision,
    data: structuredClone(marker.data),
    deleted: marker.deleted,
    windowId,
  })
  saveSessionMap(WINDOW_SYNC_KEY, windowBases)
}

function saveLocalBackupSnapshot(extraConflict?: DocumentConflict) {
  try {
    const keys = Object.keys(localStorage).filter((name) => binding(name))
    const payload: Record<string, unknown> = Object.fromEntries(
      keys.map((name) => [name, readLocalJson<unknown>(name, null)]),
    )
    if (extraConflict) {
      payload[`__conflict__:${extraConflict.key}`] = {
        storageKey: extraConflict.storageKey,
        baseRevision: extraConflict.baseRevision,
        localData: extraConflict.localData,
        localDeleted: extraConflict.localDeleted,
        reason: extraConflict.reason,
        detectedAt: extraConflict.detectedAt,
      }
    }
    const serialized = JSON.stringify(payload)
    const previousBackup = localStorage.getItem(BACKUP_LATEST_KEY)
    if (!previousBackup || localStorage.getItem(previousBackup) !== serialized) {
      const backupName = `fengmotion:local-document-backup:v1:${Date.now()}`
      localStorage.setItem(backupName, serialized)
      localStorage.setItem(BACKUP_LATEST_KEY, backupName)
    }
  } catch {
    /* ignore quota/storage errors */
  }
}

function recordConflict(conflict: DocumentConflict) {
  const copy = structuredClone(conflict)
  activeConflicts.set(copy.key, copy)
  saveSessionMap(WINDOW_CONFLICTS_KEY, activeConflicts)
  try {
    localStorage.setItem(`${CONFLICT_PREFIX}${copy.key}`, JSON.stringify(copy))
  } catch {
    /* ignore */
  }
  saveLocalBackupSnapshot(copy)
}

function removePersistedConflictIfOwned(docKey: string, force = false) {
  try {
    const stored = readLocalJson<DocumentConflict | null>(`${CONFLICT_PREFIX}${docKey}`, null)
    if (stored && (force || stored.windowId === windowId)) {
      localStorage.removeItem(`${CONFLICT_PREFIX}${docKey}`)
    }
  } catch {
    /* ignore */
  }
}

function clearConflict(docKey: string, forceLocal = false) {
  activeConflicts.delete(docKey)
  saveSessionMap(WINDOW_CONFLICTS_KEY, activeConflicts)
  removePersistedConflictIfOwned(docKey, forceLocal)
}

function loadAllPersistedConflicts(): Map<string, DocumentConflict> {
  loadSessionMap<DocumentConflict>(WINDOW_CONFLICTS_KEY, activeConflicts)
  const merged = new Map<string, DocumentConflict>(activeConflicts)
  try {
    for (const storageKey of Object.keys(localStorage)) {
      if (!storageKey.startsWith(CONFLICT_PREFIX)) continue
      const parsed = readLocalJson<DocumentConflict | null>(storageKey, null)
      if (!parsed || typeof parsed.key !== 'string') continue
      if (!merged.has(parsed.key)) merged.set(parsed.key, parsed)
    }
  } catch {
    /* ignore */
  }
  return merged
}

export function acknowledgeDocumentDifferences() {
  for (const docKey of [...activeConflicts.keys()]) {
    clearConflict(docKey, true)
  }
  emit({ conflicts: 0 })
}

function isConflictError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return (
      error.httpStatus === 409 ||
      error.httpStatus === 412 ||
      error.code === 'conflict' ||
      error.code === 'precondition_failed'
    )
  }
  if (error && typeof error === 'object') {
    const candidate = error as { httpStatus?: unknown; status?: unknown }
    if (candidate.httpStatus === 409 || candidate.httpStatus === 412 || candidate.status === 409 || candidate.status === 412) {
      return true
    }
  }
  if (error instanceof Error) {
    return /409|版本冲突|conflict|precondition/i.test(error.message)
  }
  return false
}

function binding(storageKey: string): { namespace: string; projectId: string | null; array: boolean } | null {
  if (storageKey === 'fm-workflow-versions-v1') return { namespace: 'workflow-version', projectId: null, array: true }
  if (storageKey === 'fm-workflows-v2') return { namespace: 'workflow', projectId: null, array: true }
  if (storageKey === 'fm-workflow-runs-v2') return { namespace: 'workflow-run', projectId: null, array: true }
  for (const [prefix, namespace, array] of [
    ['fengmotion:review:v1:', 'review', false],
    ['fengmotion:scene-documents:v1:', 'editor-document', true],
    ['fengmotion:editor-renders:', 'editor-render', true],
  ] as const) {
    if (storageKey.startsWith(prefix)) return { namespace, projectId: storageKey.slice(prefix.length), array }
  }
  return null
}

function storageKeyForRow(row: Document) {
  if (row.namespace === 'workflow-version') return 'fm-workflow-versions-v1'
  if (row.namespace === 'workflow') return 'fm-workflows-v2'
  if (row.namespace === 'workflow-run') return 'fm-workflow-runs-v2'
  const prefix: Record<string, string> = {
    review: 'fengmotion:review:v1:',
    'editor-document': 'fengmotion:scene-documents:v1:',
    'editor-render': 'fengmotion:editor-renders:',
  }
  return `${prefix[row.namespace]}${row.projectId}`
}

function storageKeyFor(namespace: string, projectId: string | null): string {
  return storageKeyForRow({
    namespace,
    id: '',
    projectId,
    revision: 0,
    data: null,
    deleted: false,
    updatedAt: '',
  })
}

async function put(namespace: string, id: string, projectId: string | null, data: unknown, deleted = false) {
  const docKey = key(namespace, id)
  const before = rows.get(docKey)
  const path = `/local-documents/${namespace}/${encodeURIComponent(id)}`
  const body = { projectId, expectedRevision: before?.revision ?? 0, data, deleted }
  let row: Document
  try {
    row = await studioHttpApi().http.put<Document>(path, body)
  } catch (error) {
    // 关联的项目在本机不存在（如内置演示工作流指向的示例项目）：照原样保存、只是不挂项目，
    // 不能因为一条关联失效就让整个应用停在「记录尚未载入」。
    if (!(projectId && error instanceof ApiError && error.httpStatus === 404)) throw error
    row = await studioHttpApi().http.put<Document>(path, { ...body, projectId: null })
  }
  rows.set(docKey, row)
  const marker: SyncMarker = { revision: row.revision, data: row.data, deleted: row.deleted, windowId }
  setWindowBase(docKey, marker)
  localStorage.setItem(`${SYNC_PREFIX}${namespace}:${id}`, JSON.stringify(marker))
  // 仅当远端已保存与冲突副本完全一致的内容时自动清理冲突；否则保留冲突副本与状态直到用户显式确认
  const existingConflict = activeConflicts.get(docKey)
  if (existingConflict && JSON.stringify(existingConflict.localData) === JSON.stringify(row.data)) {
    clearConflict(docKey, true)
  }
  docErrors.delete(docKey)
}

function syncLocalStorageForKey(sKey: string, bind: { namespace: string; projectId: string | null; array: boolean }, extraUnsynced: unknown[] = []) {
  const alive = [...rows.values()].filter(
    (r) => !r.deleted && r.namespace === bind.namespace && (bind.projectId === null || r.projectId === bind.projectId),
  )
  if (bind.array) {
    const merged = alive.map((x) => x.data)
    const seenIds = new Set(alive.map((x) => x.id))
    for (const item of extraUnsynced) {
      const id = String((item as { id?: unknown })?.id ?? '')
      if (id && !seenIds.has(id)) {
        merged.push(item)
        seenIds.add(id)
      }
    }
    localStorage.setItem(sKey, JSON.stringify(merged))
  } else {
    const next = extraUnsynced[0] ?? alive[0]?.data ?? null
    localStorage.setItem(sKey, JSON.stringify(next))
  }
}

function enqueueWrite(
  sKey: string,
  bind: { namespace: string; projectId: string | null; array: boolean },
  snapshot: unknown,
  options: { isEarlyWrite: boolean; alreadyCountedPending: boolean },
): Promise<void> {
  if (!options.alreadyCountedPending) {
    emitLater({ pending: status.pending + 1 })
  }
  const task = chain
    .then(async () => {
      const values = bind.array ? (Array.isArray(snapshot) ? snapshot : []) : [snapshot]
      const present = new Set<string>()
      const failedItems: unknown[] = []
      const members = new Set(baselineMembers.get(sKey) ?? [])

      for (const data of values) {
        if (!data) continue
        const id = bind.array ? String((data as { id?: unknown }).id ?? '') : bind.projectId!
        if (!id) continue
        present.add(id)
        const docKey = key(bind.namespace, id)
        // 如果该文档已被标记为跨窗口冲突，早到队列回放不得静默覆盖服务端
        if (options.isEarlyWrite && activeConflicts.has(docKey)) {
          failedItems.push(data)
          continue
        }
        const old = rows.get(docKey)
        if (old && !old.deleted && JSON.stringify(old.data) === JSON.stringify(data)) {
          // 内容已与服务端确认版本完全一致：清除该文档自身的历史非冲突写入错误
          if (!activeConflicts.has(docKey)) {
            docErrors.delete(docKey)
          }
          members.add(id)
          continue
        }
        try {
          await put(bind.namespace, id, bind.projectId ?? ((data as { projectId?: string | null }).projectId ?? null), data)
          members.add(id)
        } catch (error) {
          const message = error instanceof Error ? error.message : '本机记录保存失败，浏览器备份仍保留。'
          docErrors.set(docKey, message)
          failedItems.push(data)
          if (isConflictError(error)) {
            recordConflict({
              key: docKey,
              namespace: bind.namespace,
              id,
              storageKey: sKey,
              baseRevision: old?.revision ?? 0,
              localData: structuredClone(data),
              localDeleted: false,
              reason: message,
              detectedAt: new Date().toISOString(),
              windowId,
            })
          }
        }
      }

      if (!options.isEarlyWrite && bind.array && ['workflow', 'editor-document'].includes(bind.namespace)) {
        for (const row of [...rows.values()]) {
          if (
            row.namespace === bind.namespace &&
            (bind.projectId === null || row.projectId === bind.projectId) &&
            !row.deleted &&
            members.has(row.id) &&
            !present.has(row.id)
          ) {
            const docKey = key(row.namespace, row.id)
            try {
              await put(row.namespace, row.id, row.projectId, row.data, true)
              members.delete(row.id)
            } catch (error) {
              const message = error instanceof Error ? error.message : '本机记录保存失败，浏览器备份仍保留。'
              docErrors.set(docKey, message)
              if (isConflictError(error)) {
                recordConflict({
                  key: docKey,
                  namespace: row.namespace,
                  id: row.id,
                  storageKey: sKey,
                  baseRevision: row.revision,
                  localData: structuredClone(row.data),
                  localDeleted: true,
                  reason: message,
                  detectedAt: new Date().toISOString(),
                  windowId,
                })
              }
            }
          }
        }
      }

      baselineMembers.set(sKey, members)
      if (options.isEarlyWrite) {
        syncLocalStorageForKey(sKey, bind, failedItems)
      }
      emit({ error: combinedError(), conflicts: activeConflicts.size })
    })
    .finally(() => {
      emit({ pending: Math.max(0, status.pending - 1) })
    })

  chain = task
  return task
}

/** Browser cache stays as a recoverable copy; conflicting local content is never uploaded over the server. */
let initializing: Promise<void> | null = null
export function initializeDocuments() {
  if (initializing) return initializing
  initializing = hydrate()
    .catch((error) => {
      const message = error instanceof Error && error.message.trim() ? error.message.trim() : '本机记录无法读取'
      emit({ initError: message, ready: false })
      throw error
    })
    .finally(() => {
      initializing = null
    })
  return initializing
}

async function hydrate() {
  emit({ error: '', initError: '', ready: false })
  loadSessionMap<SyncMarker>(WINDOW_SYNC_KEY, windowBases)
  const persistedConflicts = loadAllPersistedConflicts()

  const rawRemote = await studioHttpApi().http.get<Document[] | { items?: Document[] }>('/local-documents')
  const remote = Array.isArray(rawRemote)
    ? rawRemote
    : rawRemote && typeof rawRemote === 'object' && Array.isArray(rawRemote.items)
      ? rawRemote.items
      : []
  rows.clear()
  remote.forEach((row) => rows.set(key(row.namespace, row.id), row))

  const keys = Object.keys(localStorage).filter((name) => binding(name))
  const local = keys.map((name) => ({ name, bind: binding(name)!, value: readLocalJson<unknown>(name, null) }))

  // Before migration preserve an exact original export, including conflicting browser data.
  saveLocalBackupSnapshot()

  // Fresh reconciliation clears prior queue write errors; any new failure or early-queue failure is tracked per docKey.
  docErrors.clear()
  const nextConflicts = new Map<string, DocumentConflict>()

  for (const { name: localKey, bind, value } of local) {
    const values = bind.array ? (Array.isArray(value) ? value : []) : value ? [value] : []
    for (const data of values) {
      const id = bind.array ? String((data as { id?: unknown })?.id ?? '') : bind.projectId!
      if (!id) continue
      const docKey = key(bind.namespace, id)
      const remoteRow = rows.get(docKey)
      const existingConflict = persistedConflicts.get(docKey)

      if (remoteRow) {
        const sameAsRemote = !remoteRow.deleted && JSON.stringify(remoteRow.data) === JSON.stringify(data)
        if (sameAsRemote) {
          if (existingConflict && JSON.stringify(existingConflict.localData) === JSON.stringify(remoteRow.data)) {
            removePersistedConflictIfOwned(docKey, true)
          }
          continue
        }

        // 1. 已有未解决冲突（含上次 409 留下的旧基线副本）：绝不信任共享 document-sync 覆盖服务端
        if (
          existingConflict &&
          (existingConflict.baseRevision !== remoteRow.revision ||
            JSON.stringify(existingConflict.localData) === JSON.stringify(data))
        ) {
          nextConflicts.set(docKey, {
            ...existingConflict,
            localData: structuredClone(data),
            localDeleted: false,
          })
          continue
        }

        // 2. 本窗口已记录过该文档的基线版本：严格按本窗口基线校验，不退回共享 localStorage 标记
        const winBase = windowBases.get(docKey)
        if (winBase) {
          if (
            !remoteRow.deleted &&
            winBase.revision === remoteRow.revision &&
            JSON.stringify(winBase.data) === JSON.stringify(remoteRow.data)
          ) {
            await put(bind.namespace, id, bind.projectId ?? ((data as { projectId?: string | null }).projectId ?? null), data)
          } else {
            nextConflicts.set(docKey, {
              key: docKey,
              namespace: bind.namespace,
              id,
              storageKey: localKey,
              baseRevision: winBase.revision,
              localData: structuredClone(data),
              localDeleted: false,
              reason: '版本冲突：本窗口副本基于旧版本，已保留备份未覆盖本机记录。',
              detectedAt: new Date().toISOString(),
              windowId,
            })
          }
          continue
        }

        // 3. 冷启动 / 兼容旧缓存：仅当共享 sync 标记未归属其他窗口且版本与内容均与远端一致时才自动续传
        const last = readLocalJson<SyncMarker | null>(`${SYNC_PREFIX}${bind.namespace}:${id}`, null)
        const markerTrusted = Boolean(last && (!last.windowId || last.windowId === windowId))
        if (
          !remoteRow.deleted &&
          markerTrusted &&
          last!.revision === remoteRow.revision &&
          JSON.stringify(last!.data) === JSON.stringify(remoteRow.data)
        ) {
          await put(bind.namespace, id, bind.projectId ?? ((data as { projectId?: string | null }).projectId ?? null), data)
        } else {
          nextConflicts.set(docKey, {
            key: docKey,
            namespace: bind.namespace,
            id,
            storageKey: localKey,
            baseRevision: last?.revision ?? 0,
            localData: structuredClone(data),
            localDeleted: false,
            reason: '检测到与本机服务不一致的浏览器副本，已保留备份未覆盖服务端。',
            detectedAt: new Date().toISOString(),
            windowId,
          })
        }
        continue
      }

      await put(bind.namespace, id, bind.projectId ?? ((data as { projectId?: string | null }).projectId ?? null), data)
    }
  }

  // 即使另一窗口已覆盖共享 localStorage 内容，只要本窗口仍有未解决的冲突副本且服务端仍与之不同，就继续保留可恢复副本并保持冲突可见
  for (const [docKey, conflict] of persistedConflicts.entries()) {
    if (nextConflicts.has(docKey)) continue
    const remoteRow = rows.get(docKey)
    const ownedByThisWindow = conflict.windowId === windowId || !getSessionStorage()
    const stillDiverged =
      Boolean(remoteRow) &&
      conflict.baseRevision !== remoteRow!.revision &&
      (remoteRow!.deleted || JSON.stringify(remoteRow!.data) !== JSON.stringify(conflict.localData))
    if (ownedByThisWindow && stillDiverged) {
      nextConflicts.set(docKey, conflict)
    } else if (!remoteRow || !stillDiverged) {
      removePersistedConflictIfOwned(docKey, true)
    }
  }

  activeConflicts.clear()
  for (const conflict of nextConflicts.values()) {
    recordConflict(conflict)
  }
  saveSessionMap(WINDOW_CONFLICTS_KEY, activeConflicts)

  const groups = new Map<string, Document[]>()
  for (const row of rows.values()) {
    const name = storageKeyForRow(row)
    groups.set(name, [...(groups.get(name) ?? []), row])
  }
  for (const name of keys) if (!groups.has(name)) groups.set(name, [])

  for (const [name, docs] of groups) {
    const bind = binding(name)
    if (!bind) continue
    const alive = docs.filter((x) => !x.deleted)
    localStorage.setItem(name, JSON.stringify(bind.array ? alive.map((x) => x.data) : (alive[0]?.data ?? null)))
    for (const row of docs) {
      const docKey = key(row.namespace, row.id)
      const marker: SyncMarker = { revision: row.revision, data: row.data, deleted: row.deleted, windowId }
      setWindowBase(docKey, marker)
      localStorage.setItem(`${SYNC_PREFIX}${row.namespace}:${row.id}`, JSON.stringify(marker))
    }
  }

  baselineMembers.clear()
  for (const [name, docs] of groups) {
    baselineMembers.set(name, new Set(docs.filter((d) => !d.deleted).map((d) => d.id)))
  }

  // 通知所有监听者初始化完成（不依赖外部 remount 整棵应用树）
  emit({ ready: true, error: combinedError(), initError: '', conflicts: activeConflicts.size, epoch: status.epoch + 1 })

  // 回放 ready === false 期间入队的早期写入，确保不丢失且不误删远端记录
  if (earlyQueue.length > 0) {
    const drained = earlyQueue.splice(0, earlyQueue.length)
    let drainTail: Promise<void> = Promise.resolve()
    for (const item of drained) {
      const bind = binding(item.storageKey)
      if (!bind) {
        emit({ pending: Math.max(0, status.pending - 1) })
        continue
      }
      drainTail = enqueueWrite(item.storageKey, bind, item.snapshot, {
        isEarlyWrite: true,
        alreadyCountedPending: true,
      })
    }
    await drainTail
  }
}

// 补读工作台刚绑定的定义，不重新水合整个应用，也不覆盖浏览器里的未同步修改。
export async function loadMissingProjectWorkflow(projectId: string, id: string): Promise<boolean> {
  const storageKey = 'fm-workflows-v2'
  const docKey = key('workflow', id)
  const cursors = new Set<string>()
  let cursor = ''
  do {
    if (cursors.has(cursor)) throw new Error('项目工作流分页异常，请重试。')
    cursors.add(cursor)
    const query = new URLSearchParams({ namespace: 'workflow', projectId })
    if (cursor) query.set('cursor', cursor)
    const page = await studioHttpApi().http.get<{ items: Document[]; nextCursor?: string }>('/local-documents/page?' + query)
    const row = page.items.find(item => item.id === id && item.namespace === 'workflow' && item.projectId === projectId)
    if (row) {
      const data = row.data as { id?: string; projectId?: string } | null
      if (row.deleted || data?.id !== id || data.projectId !== projectId) return false
      await flushLocalDocuments()
      const list = JSON.parse(localStorage.getItem(storageKey) ?? '[]') as { id: string; projectId?: string }[]
      const local = list.find(item => item.id === id)
      if (local) return local.projectId === projectId
      if (!status.ready || activeConflicts.has(docKey) || rows.has(docKey)) return false
      const marker = { revision: row.revision, data, deleted: false, windowId }
      localStorage.setItem(storageKey, JSON.stringify([...list, data]))
      rows.set(docKey, row)
      setWindowBase(docKey, marker)
      localStorage.setItem(SYNC_PREFIX + docKey, JSON.stringify(marker))
      const members = baselineMembers.get(storageKey) ?? new Set<string>()
      members.add(id)
      baselineMembers.set(storageKey, members)
      emit({ epoch: status.epoch + 1 })
      return true
    }
    cursor = page.nextCursor ?? ''
  } while (cursor)
  return false
}

/** Called after a successful cache write. Sequential writes use the latest confirmed revision. */
export function persistLocalDocument(storageKey: string, value: unknown) {
  const bind = binding(storageKey)
  if (!bind) return
  const snapshot = structuredClone(value)
  if (!status.ready) {
    earlyQueue.push({ storageKey, snapshot })
    emitLater({ pending: status.pending + 1 })
    return
  }
  void enqueueWrite(storageKey, bind, snapshot, {
    isEarlyWrite: false,
    alreadyCountedPending: false,
  })
}

export async function flushLocalDocuments() {
  if (initializing) await initializing
  await chain
  const error = combinedError()
  if (error) throw new Error(error)
}

export function downloadDocumentBackup() {
  const latest = localStorage.getItem(BACKUP_LATEST_KEY)
  const data = {
    current: Object.fromEntries(
      Object.keys(localStorage)
        .filter((k) => binding(k))
        .map((k) => [k, readLocalJson(k, null)]),
    ),
    conflicts: documentConflicts().map((c) => ({
      ...c,
      storageKey: c.storageKey || storageKeyFor(c.namespace, null),
    })),
    beforeMigration: latest ? readLocalJson(latest, null) : null,
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'FengMotion-创作记录备份.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
