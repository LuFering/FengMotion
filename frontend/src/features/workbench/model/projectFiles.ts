import type { ProjectArtifact } from '@/api/artifacts'
import { fileKindOf } from '@/features/chat/model/fileKind'

const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^(?:\.\/|\/)+/, '')

/** 始终返回清单中的原路径。遇到同名或同后缀的文件不猜测。 */
export function resolveProjectFilePath(targetPath: string, artifacts: readonly Pick<ProjectArtifact, 'path'>[]): string | null {
  const target = normalize(targetPath)
  if (!target || target.endsWith('/')) return null
  const exact = artifacts.find(file => normalize(file.path) === target)
  if (exact) return exact.path
  const suffix = artifacts.filter(file => {
    const path = normalize(file.path)
    return path.endsWith('/' + target) || (path.includes('/') && target.endsWith('/' + path))
  })
  if (suffix.length) return suffix.length === 1 ? suffix[0].path : null
  const name = target.split('/').pop()
  const matches = artifacts.filter(file => normalize(file.path).split('/').pop() === name)
  return matches.length === 1 ? matches[0].path : null
}

/** 与项目文件接口单次返回上限一致，达到上限时不将列表长度当成工程总数。 */
export const ARTIFACT_LIST_LIMIT = 200

export const fileFilters = ['全部', '媒体', '文稿', '源码', '成片'] as const
export type FileFilter = typeof fileFilters[number]

export function previewKind(file: Pick<ProjectArtifact, 'path' | 'kind'>) {
  const type = fileKindOf(file.path)
  if (/\.md$/i.test(file.path)) return 'markdown'
  if (type === 'image' || type === 'video' || type === 'audio') return type
  if (type === 'code' || type === 'data' || /\.(txt|rst)$/i.test(file.path)) return 'text'
  if (file.kind === 'code') return 'text'
  if (file.kind === 'image' || file.kind === 'video' || file.kind === 'audio') return file.kind
  return 'binary'
}

export function filterProjectFiles(files: ProjectArtifact[], filter: FileFilter, query: string, films?: ReadonlySet<string>) {
  const search = normalize(query.trim()).toLowerCase()
  return files.filter(file => {
    if (!normalize(file.path).toLowerCase().includes(search)) return false
    const type = previewKind(file)
    switch (filter) {
      case '全部': return true
      case '媒体': return type === 'image' || type === 'audio' || type === 'video'
      case '成片': return films?.has(file.path) || (type === 'video' && /^(renders|exports)\//i.test(normalize(file.path)))
      case '文稿': return type === 'markdown' || file.kind === 'document' || fileKindOf(file.path) === 'doc'
      case '源码': return type === 'text' && file.kind !== 'document' && fileKindOf(file.path) !== 'doc'
    }
  })
}

export const TEXT_LIMIT = 512 * 1024

/** 清单大小可能滞后，按实际字节流限量读取。保留 UTF-8 边界，不把截断的半个字符显示成乱码。 */
export async function readPreviewText(response: Response) {
  if (!response.ok || !response.body) throw new Error('无法读取文件内容')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let remaining = TEXT_LIMIT
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) return { text: text + decoder.decode(), truncated: false }
      text += decoder.decode(value.subarray(0, remaining), { stream: true })
      remaining -= value.byteLength
      if (remaining < 0) {
        await reader.cancel()
        return { text, truncated: true }
      }
    }
  } finally {
    reader.releaseLock()
  }
}
