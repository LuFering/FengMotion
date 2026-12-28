import { studioHttpApi } from './index'

/** 项目场景指定版本的实际封面地址（后端 ProjectPosterController 要求 version 必填）。 */
export function posterUrl(projectId: string, version: number): string {
  const path = `/projects/${encodeURIComponent(projectId)}/poster`
  return studioHttpApi().http.url(path, { version })
}
