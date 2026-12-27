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

/** 后台调度须绑定工作稿指纹和本轮请求。省略 background 保留手动渲染接口。 */
export function startPreviewRender(
  http: HttpClient,
  projectId: string,
  background?: { sourceHash: string; requestId: string; signal?: AbortSignal },
): Promise<PreviewRenderStatus> {
  return http.post<PreviewRenderStatus>(endpoint(projectId), {}, background ? {
    query: { background: true, sourceHash: background.sourceHash, requestId: background.requestId },
    signal: background.signal,
  } : undefined)
}

/** 后台只取消本轮发起的任务，避免中断手动渲染或下一轮调度。 */
export function cancelPreviewRender(
  http: HttpClient,
  projectId: string,
  background?: { requestId: string },
): Promise<PreviewRenderStatus> {
  return http.data<PreviewRenderStatus>('DELETE', endpoint(projectId), background ? {
    query: { background: true, requestId: background.requestId },
    keepalive: true,
  } : undefined)
}

/** 将后端返回的预渲染相对路径转为完整可播放 URL（适配打包态动态端口）。 */
export function previewRenderVideoUrl(http: HttpClient, videoPath: string): string {
  return http.url(videoPath)
}
