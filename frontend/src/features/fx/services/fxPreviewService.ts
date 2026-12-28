/**
 * 特效卡片预览视频（后端离线渲染）的接口层。
 *
 * <p>为什么不再在卡片上实时播源码：@remotion/player 在主界面里跑重场景（3D + 模糊 + 大纹理）
 * 会把整个窗口拖到几百毫秒一帧，跨站 iframe 也隔不开共用的 GPU 进程（2026-11-25 Electron 真机实测）。
 * 改由后端常驻进程逐帧渲染成 640 宽静音 mp4，卡片只播视频。</p>
 *
 * <p>接口：/api/fx-techniques/previews（见后端 FxPreviewController）。视频文件名含指纹，
 * 后端按 immutable 返回，同一条只下载一次。</p>
 */
import { studioHttpApi } from '@/api'

export type FxPreviewState = 'ready' | 'stale' | 'queued' | 'rendering' | 'failed'

export interface FxPreviewItem {
  project: string
  path: string
  state: FxPreviewState
  /** 已有的视频文件（stale 时是旧版本，照常可播） */
  file: string | null
  percent: number | null
  /** 排队位置：1 = 下一条 */
  position: number | null
  error: string | null
}

export interface FxPreviewBatch {
  active: boolean
  paused: boolean
  total: number
  done: number
  failed: number
  remaining: number
}

export interface FxPreviewSnapshot {
  available: boolean
  unavailableReason: string | null
  worker: 'stopped' | 'starting' | 'ready'
  batch: FxPreviewBatch
  current: FxPreviewItem | null
  queued: number
  total: number
  cachedCount: number
  cachedBytes: number
  items: FxPreviewItem[]
}

export interface FxPreviewRef { project: string; path: string }

const BASE = '/fx-techniques/previews'

export const previewKey = (project: string, path: string) => `${project}|${path}`

export function fetchPreviewSnapshot(signal?: AbortSignal): Promise<FxPreviewSnapshot> {
  return studioHttpApi().http.get<FxPreviewSnapshot>(BASE, { signal })
}

/** 悬停 / 详情页「生成预览」：排到队列最前。已有当前版本时后端什么都不做，直接返回 ready。 */
export function requestPreview(ref: FxPreviewRef): Promise<FxPreviewItem> {
  return studioHttpApi().http.post<FxPreviewItem>(`${BASE}/request`, ref)
}

/** items 不传 = 全部未生成或待更新。 */
export function startPreviewBatch(items?: FxPreviewRef[]): Promise<FxPreviewBatch> {
  return studioHttpApi().http.post<FxPreviewBatch>(`${BASE}/batch`, { items: items ?? [] })
}

export const pausePreviewBatch = () => studioHttpApi().http.post<FxPreviewBatch>(`${BASE}/batch/pause`)
export const resumePreviewBatch = () => studioHttpApi().http.post<FxPreviewBatch>(`${BASE}/batch/resume`)
export const cancelPreviewBatch = () => studioHttpApi().http.post<FxPreviewBatch>(`${BASE}/batch/cancel`)

export function clearPreviewCache(): Promise<{ removed: number }> {
  return studioHttpApi().http.data<{ removed: number }>('DELETE', `${BASE}/cache`)
}

/** 文件名只认后端给的 `<20 位键>-<12 位指纹>.mp4`，其余返回 null。 */
export function previewFileUrl(file: string | null | undefined): string | null {
  if (!file || !/^[a-f0-9]{20}-[a-f0-9]{12}\.mp4$/.test(file)) return null
  return studioHttpApi().http.url(`${BASE}/files/${file}`)
}
