import { useEffect, useState } from 'react'

export interface FilmstripEntry { files: string[]; frames: number[]; duration: number }
export type FilmstripMap = Record<string, FilmstripEntry>

/**
 * 运镜三帧胶片条清单（scripts/fx-generate-filmstrips.mjs 生成）。
 * 只是前端静态资源：缺失或读取失败时返回空表，卡片照常显示，不阻塞列表。
 */
export function useFilmstrips(): FilmstripMap {
  const [map, setMap] = useState<FilmstripMap>({})
  useEffect(() => {
    const abort = new AbortController()
    void fetch(`${import.meta.env.BASE_URL}fx-original-posters/filmstrip/manifest.json`, { signal: abort.signal })
      .then((r) => (r.ok ? r.json() : {}))
      .then((data: FilmstripMap) => { if (!abort.signal.aborted) setMap(data) })
      .catch(() => { /* 未生成胶片条时不显示 */ })
    return () => abort.abort()
  }, [])
  return map
}

/** 文件名只接受生成脚本的格式，避免清单被改写后拼出任意路径。 */
export function filmstripUrls(entry: FilmstripEntry | undefined): string[] {
  if (!entry || !Array.isArray(entry.files) || entry.files.length !== 3) return []
  if (!entry.files.every((f) => /^[a-f0-9]{16}-[0-2]\.jpg$/.test(f))) return []
  return entry.files.map((f) => `${import.meta.env.BASE_URL}fx-original-posters/filmstrip/${f}`)
}
