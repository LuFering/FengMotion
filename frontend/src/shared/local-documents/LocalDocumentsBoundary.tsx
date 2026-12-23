import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { initDesktopApiBase } from '@/api'
import { initializeDocuments, documentsStatus, subscribeDocuments, flushLocalDocuments, downloadDocumentBackup, acknowledgeDocumentDifferences } from './localDocuments'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'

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
  const initError = state.ready ? '' : (state.initError ? sanitizeSyncError(state.initError) : error)
  const displayError = state.error ? sanitizeSyncError(state.error) : initError
  const retrySync = () => {
    const reconnect = () => {
      setError('')
      setAttempt((n) => n + 1)
    }
    if (error || !state.ready) reconnect()
    else void flushLocalDocuments().catch(reconnect)
  }
  const backup = { label: '导出副本', icon: 'download' as const, onClick: downloadDocumentBackup }
  return (
    <>
      {children}
      {displayError ? (
        <NoticeBanner variant="floating" tone="warn" role="alert" title="本机同步暂未完成"
          collapsible={!state.ready && !state.pending && !state.conflicts && !state.error && !!initError}
          meta={<><UiIcon icon={SemIcons.shield} size="sm" />浏览器副本已保留</>}
          body={displayError} secondary={backup}
          action={{ label: '重新核对', icon: 'refresh', onClick: retrySync }} />
      ) : state.pending || state.conflicts ? (
        <NoticeBanner variant="floating" tone="info"
          title={state.pending ? `正在保存 ${state.pending} 项记录…` : '已载入本机记录'}
          body={state.conflicts > 0 ? `${state.conflicts} 项浏览器旧记录已备份。` : undefined}
          secondary={state.conflicts > 0 ? backup : undefined}
          action={state.conflicts > 0 ? { label: '知道了', onClick: acknowledgeDocumentDifferences } : undefined} />
      ) : null}
    </>
  )
}
