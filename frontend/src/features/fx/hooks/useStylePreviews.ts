import { useEffect, useState } from 'react'

/**
 * 创作风格的悬停预览清单（scripts/fx-generate-style-previews.mjs 离线录制）。
 *
 * 风格目录本身只有封面和 demo 源码，没有成片；这里的片段是用 demo 自己的
 * window.render(t) 逐帧录出来的真实画面。键 = 后端 sourcePath。
 * skipped 记录录不了的条目和原因，界面据此如实写「只有封面」。
 */
export interface StylePreviewItem { file: string; start: number; seconds: number; fps: number; checksum: string; fontSubstitutes?: string[] }
export interface StylePreviewManifest { items: Record<string, StylePreviewItem>; skipped: Record<string, string> }

const EMPTY: StylePreviewManifest = { items: {}, skipped: {} }

export function useStylePreviews(): StylePreviewManifest {
  const [manifest, setManifest] = useState<StylePreviewManifest>(EMPTY)
  useEffect(() => {
    const abort = new AbortController()
    void fetch(`${import.meta.env.BASE_URL}fx-style-previews/manifest.json?t=${Date.now()}`, { signal: abort.signal })
      .then((r) => (r.ok ? r.json() : EMPTY))
      .then((data: Partial<StylePreviewManifest>) => {
        if (!abort.signal.aborted) setManifest({ items: data.items ?? {}, skipped: data.skipped ?? {} })
      })
      .catch(() => { /* 清单还没生成：保持空，卡片照常显示封面 */ })
    return () => abort.abort()
  }, [])
  return manifest
}

/** 有录好的片段时返回可播地址；文件名只认 slug.mp4，防止清单被改成任意路径 */
export function stylePreviewUrl(m: StylePreviewManifest, sourcePath?: string): string | null {
  const it = sourcePath ? m.items[sourcePath] : undefined
  if (!it || !/^[a-z0-9-]+\.mp4$/.test(it.file)) return null
  return `${import.meta.env.BASE_URL}fx-style-previews/${it.file}?v=${encodeURIComponent(it.checksum)}`
}
