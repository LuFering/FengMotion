import './local-documents.css'
import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { initDesktopApiBase } from '@/api'
import { initializeDocuments, documentsStatus, subscribeDocuments, flushLocalDocuments, downloadDocumentBackup, acknowledgeDocumentDifferences } from './localDocuments'
import { Button } from '@/shared/ui/button'

export function LocalDocumentsBoundary({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribeDocuments,documentsStatus,documentsStatus)
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{ let alive=true; void initDesktopApiBase().then(initializeDocuments).catch(e=>{if(alive)setError(e instanceof Error?e.message:'本机记录无法读取')});return()=>{alive=false} },[attempt])
  useEffect(()=>{ const warn=(e:BeforeUnloadEvent)=>{if(state.pending){e.preventDefault();e.returnValue=''}};window.addEventListener('beforeunload',warn);return()=>window.removeEventListener('beforeunload',warn) },[state.pending])
  // 不再阻塞整站首屏渲染（对齐 T3 Code 瞬开体验）：后端同步在后台进行，仅在同步中/出错/冲突时展示底部轻状态条
  const showBar = state.pending > 0 || Boolean(state.error || error) || state.conflicts > 0
  return (
    <>
      <Fragment key={state.epoch}>{children}</Fragment>
      {showBar && (
        <div className="fm-save-status" role="status">
          <span className="fm-save-status-text">
            {state.error || error
              ? `本机同步暂未完成（${state.error || error}），浏览器副本已保留。`
              : state.pending
                ? `正在保存 ${state.pending} 项记录…`
                : `已载入本机记录，${state.conflicts} 项浏览器旧记录已备份。`}
          </span>
          {(state.error || error || state.conflicts > 0) && (
            <div className="fm-save-status-actions">
              <Button variant="outline" size="sm" onClick={downloadDocumentBackup}>导出副本</Button>
              {state.conflicts > 0 && !(state.error || error) && (
                <Button size="sm" variant="ghost" onClick={acknowledgeDocumentDifferences}>知道了</Button>
              )}
              {(state.error || error) && (
                <Button size="sm" variant="outline" onClick={() => void flushLocalDocuments().catch(() => { setError(''); setAttempt((n) => n + 1) })}>重新核对</Button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  )
}
