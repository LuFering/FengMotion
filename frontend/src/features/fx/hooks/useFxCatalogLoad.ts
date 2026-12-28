import type * as React from 'react'
import { useEffect, useState, useCallback } from 'react'
import { readFxCatalog, importLegacyFavorites } from '@/features/fx/services/fxApiService'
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
        const { techniques, favorites, recent } = await readFxCatalog()
        if (!alive) return
        setTechniques(techniques)
        setLib({ favorites, recent })
        setCatalogError(null)
        setCatalogLoading(false)

        const legacy = loadLibState()
        if (legacy.favorites.length) {
          const pending = legacy.favorites.filter(id => !favorites.includes(id))
          const pushed = await importLegacyFavorites(pending)
          const remaining = pending.filter(id => !pushed.includes(id))
          try {
            if (remaining.length) localStorage.setItem(LIB_KEY, JSON.stringify({ ...legacy, favorites: remaining }))
            else localStorage.removeItem(LIB_KEY)
          } catch { /* 保留旧数据，下次按服务端状态核对 */ }
          if (alive && pushed.length) setLib(prev => ({ ...prev, favorites: [...new Set([...prev.favorites, ...pushed])] }))
        }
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
