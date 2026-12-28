import { useLayoutEffect } from 'react'
import { clearFilmManifest, registerFilmManifest, type FilmManifest } from './manifest'

/** React Hook：挂载时注册声明式镜头/轨道清单、卸载时自动清理。 */
export function useFilmManifest(manifest: FilmManifest | null | undefined): void {
  useLayoutEffect(() => {
    if (!manifest) return
    registerFilmManifest(manifest)
    return () => {
      clearFilmManifest(manifest)
    }
  }, [manifest])
}
