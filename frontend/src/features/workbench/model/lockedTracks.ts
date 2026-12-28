/**
 * 单轨锁定状态（创作者保护锁，按项目持久化在 localStorage）。
 * 锁定后的轨道：
 * 1) 禁止针对该轨直接发起 AI 改稿 / 隐藏 / 静音；
 * 2) 向主创或 Bot 派单时，自动在指令约束里追加「禁止改动已锁定轨道」。
 */
import { useSyncExternalStore } from 'react'

export interface LockedTrackInfo {
  id: string
  name: string
}

const STORAGE_PREFIX = 'fm-locked-tracks:'
const memoryStore = new Map<string, LockedTrackInfo[]>()
const listeners = new Set<() => void>()
const EMPTY_MAP = new Map<string, LockedTrackInfo>()
const mapCache = new Map<string, { list: LockedTrackInfo[]; map: Map<string, LockedTrackInfo> }>()

function notify() {
  for (const fn of listeners) fn()
}

function readRaw(projectId: string): LockedTrackInfo[] {
  if (!projectId) return []
  const mem = memoryStore.get(projectId)
  if (mem) return mem
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_PREFIX + projectId) : null
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        const clean = parsed
          .filter((item): item is LockedTrackInfo => Boolean(item && typeof item.id === 'string' && typeof item.name === 'string'))
          .map((item) => ({ id: item.id, name: item.name }))
        memoryStore.set(projectId, clean)
        return clean
      }
    }
  } catch { /* 存储不可用时退回内存 */ }
  memoryStore.set(projectId, [])
  return []
}

function writeRaw(projectId: string, list: LockedTrackInfo[]) {
  if (!projectId) return
  memoryStore.set(projectId, list)
  mapCache.delete(projectId)
  try {
    if (typeof localStorage !== 'undefined') {
      if (list.length === 0) localStorage.removeItem(STORAGE_PREFIX + projectId)
      else localStorage.setItem(STORAGE_PREFIX + projectId, JSON.stringify(list))
    }
  } catch { /* 忽略配额错误 */ }
  notify()
}

export function getLockedTracks(projectId: string): LockedTrackInfo[] {
  return readRaw(projectId)
}

export function isTrackLocked(projectId: string, trackId: string): boolean {
  return readRaw(projectId).some((item) => item.id === trackId)
}

/** 切换某条轨道的锁定状态，返回切换后是否处于锁定态。 */
export function toggleLockedTrack(projectId: string, track: LockedTrackInfo): boolean {
  if (!projectId || !track.id) return false
  const current = readRaw(projectId)
  const exists = current.some((item) => item.id === track.id)
  const next = exists
    ? current.filter((item) => item.id !== track.id)
    : [...current, { id: track.id, name: track.name }]
  writeRaw(projectId, next)
  return !exists
}

export function clearLockedTracks(projectId: string): void {
  if (!projectId) return
  writeRaw(projectId, [])
}

function getLockedMap(projectId: string): Map<string, LockedTrackInfo> {
  if (!projectId) return EMPTY_MAP
  const list = readRaw(projectId)
  const cached = mapCache.get(projectId)
  if (cached && cached.list === list) return cached.map
  const map = new Map(list.map((item) => [item.id, item]))
  mapCache.set(projectId, { list, map })
  return map
}

export function useLockedTracks(projectId: string): Map<string, LockedTrackInfo> {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb) } },
    () => getLockedMap(projectId),
    () => EMPTY_MAP,
  )
}

/** 生成传给主创或 Bot 的单轨锁定保护约束文案；无锁定轨返回空字符串。 */
export function lockedTracksConstraint(locked: readonly LockedTrackInfo[]): string {
  if (!locked.length) return ''
  const names = locked.map((item) => `「${item.name}」`).join('、')
  return `以下轨道已被创作者锁定，严禁改动、移动、隐藏或删除：${names}。`
}
