import type { HttpClient } from './http'

export type PreviewRenderState = 'idle' | 'rendering' | 'ready' | 'cancelled' | 'failed'

export interface PreviewRenderStatus {
  projectId: string
  state: PreviewRenderState
  sourceHash: string | null
  progressPercent: number | null
  videoPath: string | null
  durationSeconds: number | null
  width: number | null
  height: number | null
  fps: number | null
  error: string | null
}

const endpoint = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/preview-render`

/** 查询当前项目工作稿的快速预渲染状态与缓存命中情况。 */
export function getPreviewRender(http: HttpClient, projectId: string, signal?: AbortSignal): Promise<PreviewRenderStatus> {
  return http.get<PreviewRenderStatus>(endpoint(projectId), signal ? { signal } : undefined)
}

/** 启动（或复用/秒命中缓存）当前工作稿的快速预渲染。 */
export function startPreviewRender(http: HttpClient, projectId: string): Promise<PreviewRenderStatus> {
  return http.post<PreviewRenderStatus>(endpoint(projectId), {})
}

/** 取消当前项目的快速预渲染任务。 */
export function cancelPreviewRender(http: HttpClient, projectId: string): Promise<PreviewRenderStatus> {
  return http.data<PreviewRenderStatus>('DELETE', endpoint(projectId))
}

/** 将后端返回的预渲染相对路径转为完整可播放 URL（适配打包态动态端口）。 */
export function previewRenderVideoUrl(http: HttpClient, videoPath: string): string {
  return http.url(videoPath)
}
