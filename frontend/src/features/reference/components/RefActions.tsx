import type * as React from 'react'
import { Icon } from '@/features/reference/components/RefIcon'

export interface RefActionsProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>
  panelOpen: boolean
  setBrowseOpen: React.Dispatch<React.SetStateAction<boolean>>
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  onBackToList?: () => void
}

/**
 * 顶部放片单返回 + 片级动作：返回片单 · 导入视频（主）· 片库 · 分析面板开关。
 */
export function RefActions({ fileInputRef, panelOpen, setBrowseOpen, setPanelOpen, onBackToList }: RefActionsProps) {
  return (
    <div className="rfc-actions">
      {onBackToList && (
        <button type="button" className="rfc-gbtn" onClick={onBackToList} title="返回参考片列表">
          <Icon name="chevron-left" /> 返回片单
        </button>
      )}
      <button type="button" className="rfc-gbtn rfc-gbtn-primary" onClick={() => fileInputRef.current?.click()}>
        <Icon name="upload" /> 导入视频
      </button>
      <button type="button" className="rfc-gbtn" onClick={() => setBrowseOpen(true)} title="片库：搜索、筛选、收藏与集合">
        <Icon name="search" /> 片库
      </button>
      <button
        type="button"
        className={`rfc-gbtn${panelOpen ? ' is-on' : ''}`}
        onClick={() => setPanelOpen((v) => !v)}
        aria-pressed={panelOpen}
        title={panelOpen ? '收起分析面板' : '展开分析面板'}
      >
        <Icon name="panel-right" /> 分析
      </button>
    </div>
  )
}
