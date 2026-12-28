import type * as React from 'react'
import { useEffect, useState, useCallback } from 'react'
import { listTechniques, importLegacyFavorites, loadUserState } from '@/features/fx/services/fxApiService'
import { loadLibState, LIB_KEY, type FxLibState } from '@/features/fx/model/fxLibraryStore'
import type { FxTechnique } from '@/features/fx/model/fxTechniques'

export interface UseFxCatalogLoadArgs {
  setCatalogError: React.Dispatch<React.SetStateAction<string | null>>
  setCatalogLoading: React.Dispatch<React.SetStateAction<boolean>>
  setLib: React.Dispatch<React.SetStateAction<FxLibState>>
  setTechniques: React.Dispatch<React.SetStateAction<FxTechnique[]>>
}

/** 进入技法库时载入技法目录和用户的收藏、最近浏览，并维护加载中与读取失败状态。 */
export function useFxCatalogLoad({ setCatalogError, setCatalogLoading, setLib, setTechniques }: UseFxCatalogLoadArgs) {
  const [attempt, setAttempt] = useState(0)
  const reload = useCallback(() => { setCatalogLoading(true); setCatalogError(null); setAttempt(n => n + 1) }, [setCatalogLoading, setCatalogError])
  /* 首次加载：拉技法目录与用户状态。
     旧版收藏存在 localStorage，先批量推到服务端再清空本地标记 ——
     用户收藏过的技法不该因为换存储而消失。 */
  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const list = await listTechniques()
        if (!alive) return
        setTechniques(list)
        setCatalogError(null)

        const legacy = loadLibState()
        if (legacy.favorites.length > 0) {
          const pushed = await importLegacyFavorites(legacy.favorites)
          if (pushed > 0) {
            // 推成功才清本地，失败时保留，下次再试。
            try {
              localStorage.removeItem(LIB_KEY)
            } catch {
              /* 清不掉也不影响使用 */
            }
          }
        }
        const state = await loadUserState()
        if (!alive) return
        setLib({ favorites: [...state.favorited], recent: state.recent })
      } catch (error) {
        if (!alive) return
        setCatalogError(error instanceof Error && error.message ? error.message : '读取特效库失败')
      } finally {
        if (alive) setCatalogLoading(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [attempt, setCatalogError, setCatalogLoading, setLib, setTechniques])
  return { reload }
}
