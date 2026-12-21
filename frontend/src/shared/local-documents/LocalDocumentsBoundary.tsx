import './local-documents.css'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { initDesktopApiBase } from '@/api'
import { initializeDocuments, documentsStatus, subscribeDocuments, flushLocalDocuments, downloadDocumentBackup, acknowledgeDocumentDifferences } from './localDocuments'
import { Button } from '@/shared/ui/button'

function sanitizeSyncError(raw: string): string {
  const text = raw.trim()
  if (!text) return '本机记录暂无法同步'
  if (/(?:is not a function|cannot read propert|typeerror|referenceerror|syntaxerror|unexpected token)/i.test(text)) {
    return '本机服务响应异常'
  }
  return text
}

export function LocalDocumentsBoundary({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribeDocuments,documentsStatus,documentsStatus)
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{ let alive=true; void initDesktopApiBase().then(initializeDocuments).catch(e=>{console.warn('[local-documents] sync failed:', e); if(alive)setError(sanitizeSyncError(e instanceof Error?e.message:'本机记录无法读取'))});return()=>{alive=false} },[attempt])
  useEffect(()=>{ const warn=(e:BeforeUnloadEvent)=>{if(state.pending){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn) },[state.pending])
  // 不再阻塞整站首屏渲染（对齐 T3 Code 瞬开体验）：后端同步在后台进行，仅在同步中/出错/冲突时展示底部轻状态条
  const displayError = state.error ? sanitizeSyncError(state.error) : error
  const showBar = state.pending > 0 || Boolean(displayError) || state.conflicts > 0
  return (
    <>
      {children}
      {showBar && (
        <div className="fm-save-status" role="status">
          <span className="fm-save-status-text">
            {displayError
              ? `本机同步暂未完成（${displayError}），浏览器副本已保留。`
              : state.pending
                ? `正在保存 ${state.pending} 项记录…`
                : `已载入本机记录，${state.conflicts} 项浏览器旧记录已备份。`}
          </span>
          {(displayError || state.conflicts > 0) && (
            <div className="fm-save-status-actions">
              <Button variant="outline" size="sm" onClick={downloadDocumentBackup}>导出副本</Button>
              {state.conflicts > 0 && !displayError && (
                <Button size="sm" variant="ghost" onClick={acknowledgeDocumentDifferences}>知道了</Button>
              )}
              {displayError && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (error || !state.ready) {
                      setError('')
                      setAttempt((n) => n + 1)
                      return
                    }
                    void flushLocalDocuments().catch(() => {
                      setError('')
                      setAttempt((n) => n + 1)
                    })
                  }}
                >
                  重新核对
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
