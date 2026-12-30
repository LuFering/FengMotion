import type { HttpClient } from './http'

export type EnvironmentKind = 'product-ui' | 'figma' | 'blender' | 'codebase' | 'custom'
export type EnvironmentKindInput = 'auto' | EnvironmentKind

export interface EnvironmentAssetEntry {
  source?: string
  name: string
  staticPath: string
  role: string
  bytes: number
}

export interface EnvironmentLiveCapture {
  id: string
  label: string
  theme: string
  imageStaticPath: string
  domPath: string
  width: number
  height: number
  nodeCount: number
  capturedAt: string
}

export type ChangeSet = { count: number; samples: string[] }
export type RefreshDiff = {
  authority: 'fact'; previousSyncedAt: string; syncedAt: string; hasChanges: boolean
  addedFiles: ChangeSet; modifiedFiles: ChangeSet; removedFiles: ChangeSet
  addedRoutes: ChangeSet; addedComponents: ChangeSet; addedAssets: ChangeSet
}

export interface ProjectEnvironmentItem {
  sourceId?: string | null
  syncStatus?: 'fresh' | 'stale' | 'source_missing' | 'unlinked'
  sourceFingerprint?: string | null
  staleReason?: string | null
  refreshDiff?: RefreshDiff | null
  id: string
  name: string
  kind: EnvironmentKind
  detectedKind: EnvironmentKind
  displaySource: string
  liveUrl?: string | null
  note: string
  includePaths: string[]
  maxFiles: number
  fileCount: number
  totalBytes: number
  manifestPath: string
  summary: string
  designTokens: string[]
  assets: EnvironmentAssetEntry[]
  liveCaptures: EnvironmentLiveCapture[]
  capabilities: Record<string, unknown>
  warnings: string[]
  createdAt: string
  syncedAt: string
}

export interface ProjectEnvironmentProbe {
  exists: boolean
  isDirectory: boolean
  displaySource: string
  suggestedName: string
  detectedKind: EnvironmentKind
  effectiveKind: EnvironmentKind
  summary: string
  capabilities: Record<string, unknown>
  warnings: string[]
  estimatedFiles: number
  estimatedAssets?: number
}

export interface InjectProjectEnvironmentRequest {
  saveToLibrary?: boolean
  sourcePath: string
  name?: string
  kind?: EnvironmentKindInput
  note?: string
  includePaths?: string[]
  maxFiles?: number
  liveUrl?: string
}

export interface CaptureProjectEnvironmentRequest {
  url?: string
  label?: string
  theme?: 'dark' | 'light' | 'tactile'
  steps?: CaptureStep[]
  width?: number
  height?: number
}

export const ENVIRONMENT_KIND_LABELS: Record<EnvironmentKind, string> = {
  'product-ui': '产品界面',
  figma: 'Figma 设计',
  blender: 'Blender 3D',
  codebase: '代码库',
  custom: '自定义',
}

export const ENVIRONMENT_KIND_OPTIONS: Array<{ value: EnvironmentKindInput; label: string }> = [
  { value: 'auto', label: '自动识别' },
  { value: 'product-ui', label: '产品界面' },
  { value: 'figma', label: 'Figma 设计' },
  { value: 'blender', label: 'Blender 3D' },
  { value: 'codebase', label: '代码库' },
  { value: 'custom', label: '自定义' },
]

export function environmentKindLabel(kind: string): string {
  return ENVIRONMENT_KIND_LABELS[kind as EnvironmentKind] ?? '自定义'
}

export function formatEnvironmentBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function parseIncludePaths(raw: string): string[] {
  return raw
    .split(/[\n,;，；]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 24)
}

const basePath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/environments`

export function listProjectEnvironments(
  http: HttpClient,
  projectId: string,
  signal?: AbortSignal,
): Promise<{ items: ProjectEnvironmentItem[] }> {
  return http.get<{ items: ProjectEnvironmentItem[] }>(basePath(projectId), signal ? { signal } : undefined)
}

export function probeProjectEnvironment(
  http: HttpClient,
  projectId: string,
  payload: { sourcePath: string; kind?: EnvironmentKindInput },
): Promise<ProjectEnvironmentProbe> {
  return http.post<ProjectEnvironmentProbe>(`${basePath(projectId)}/probe`, payload)
}

export function injectProjectEnvironment(
  http: HttpClient,
  projectId: string,
  payload: InjectProjectEnvironmentRequest,
): Promise<ProjectEnvironmentItem> {
  return http.post<ProjectEnvironmentItem>(basePath(projectId), payload)
}

export function refreshProjectEnvironment(
  http: HttpClient,
  projectId: string,
  envId: string,
): Promise<ProjectEnvironmentItem> {
  return http.post<ProjectEnvironmentItem>(`${basePath(projectId)}/${encodeURIComponent(envId)}/refresh`, {})
}

export function captureProjectEnvironmentLive(
  http: HttpClient,
  projectId: string,
  envId: string,
  payload: CaptureProjectEnvironmentRequest,
): Promise<ProjectEnvironmentItem> {
  return http.post<ProjectEnvironmentItem>(`${basePath(projectId)}/${encodeURIComponent(envId)}/capture`, payload)
}

export function removeProjectEnvironment(
  http: HttpClient,
  projectId: string,
  envId: string,
): Promise<void> {
  return http.data<void>('DELETE', `${basePath(projectId)}/${encodeURIComponent(envId)}`)
}

export type CaptureStep =
  | { action: 'click' | 'hover'; selector: string }
  | { action: 'theme'; theme: 'dark' | 'light' | 'tactile' }
  | { action: 'wait'; ms: number }
  | { action: 'capture'; label?: string }

export type ScoutInput = Omit<CaptureProjectEnvironmentRequest, 'width' | 'height'> & { envId: string; mode: 'index' | 'capture' | 'advisory' }
export type EnvironmentFacts = {
  index?: { authority: 'fact'; envId: string; source: string; syncedAt: string; assets: EnvironmentAssetEntry[]
    sources: { relativePath: string; truncated?: boolean; unavailable?: boolean }[]
    topology: { kind: 'route' | 'component' | 'import'; name: string; relativePath: string; line: number }[] }
  interactions?: { authority: 'fact'; envId: string; states: { id: string; from?: string; label: string; url: string; theme: string; domPath: string; imageStaticPath: string
    actions: { action: CaptureStep['action']; x?: number; y?: number; name?: string; theme?: string; ms?: number }[]
    controls: { name: string; role: string; rect: { x: number; y: number; w: number; h: number } }[] }[] }
}
type SourceTools = {
  env_list: [{ subdir?: string; maxEntries?: number }, { entries: { relativePath: string; kind: 'directory' | 'file' }[] }]
  env_read: [{ relativePath: string; startLine?: number; endLine?: number }, { relativePath: string; startLine: number; endLine: number; content: string }]
  env_search: [{ query: string; subdir?: string; maxHits?: number }, { hits: { relativePath: string; line: number; snippet: string }[] }]
}
const itemPath = (project: string, id: string) => basePath(project) + '/' + encodeURIComponent(id)
export function queryEnvironment<T extends keyof SourceTools>(http: HttpClient, project: string, id: string, tool: T, args: SourceTools[T][0]) {
  return http.post<SourceTools[T][1] & { envId: string; truncated: boolean }>(itemPath(project, id) + '/' + tool, args)
}
export function readEnvironmentFacts(http: HttpClient, project: string, id: string, signal?: AbortSignal) {
  return http.get<EnvironmentFacts>(itemPath(project, id) + '/facts', { signal })
}
export function environmentImageUrl(http: HttpClient, project: string, id: string, capture: string) {
  return http.url(itemPath(project, id) + '/captures/' + encodeURIComponent(capture))
}

export type EnvironmentDefaults = {
  name: string; defaultLiveUrl: string; defaultIncludePaths: string[]; defaultMaxFiles: number; note: string
}
export type EnvironmentSource = EnvironmentDefaults & {
  sourceId: string; displaySource: string; available: boolean; attachedProjectIds: string[]
  kind: EnvironmentKindInput; detectedKind: EnvironmentKind; createdAt: string; updatedAt: string
}
const library = '/environment-sources'
export const listSources = (http: HttpClient, signal?: AbortSignal) =>
  http.get<{ items: EnvironmentSource[] }>(library, { signal })
export const probeSource = (http: HttpClient, sourcePath: string) =>
  http.post<ProjectEnvironmentProbe>(library + '/probe', { sourcePath })
export const registerSource = (http: HttpClient, sourcePath: string, defaults: EnvironmentDefaults) =>
  http.post<EnvironmentSource>(library, { ...defaults, sourcePath })
export const updateSource = (http: HttpClient, id: string, defaults: EnvironmentDefaults) =>
  http.patch<EnvironmentSource>(library + '/' + encodeURIComponent(id), defaults)
export const deleteSource = (http: HttpClient, id: string) => http.del(library + '/' + encodeURIComponent(id))
export const attachSource = (http: HttpClient, project: string, sourceId: string) =>
  http.post<ProjectEnvironmentItem>(basePath(project) + '/attach', { sourceId })
