import type * as React from 'react'
import { Icon } from '@/features/reference/components/RefIcon'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'

export interface RefActionsProps {
  fileInputRef: React.RefObject<HTMLInputElement | null>
  panelOpen: boolean
  setBrowseOpen: React.Dispatch<React.SetStateAction<boolean>>
  setPanelOpen: React.Dispatch<React.SetStateAction<boolean>>
  specialist?: React.ReactNode
  onBackToList?: () => void
}

/**
 * 顶部放片单返回 + 片级动作：返回片单 · 导入视频（主）· 片库 · 分析面板开关。
 */
export function RefActions({ fileInputRef, panelOpen, setBrowseOpen, setPanelOpen, onBackToList, specialist }: RefActionsProps) {
  return (
    <div className="rfc-actions">
      {specialist}
      {onBackToList && (
        <HintTooltip label="返回参考片列表" side="bottom">
          <Button type="button" variant="ghost" className="rfc-gbtn" onClick={onBackToList} aria-label="返回片单">
            <Icon name="chevron-left" /><span>返回片单</span>
          </Button>
        </HintTooltip>
      )}
      <HintTooltip label="导入视频" side="bottom">
        <Button type="button" className="rfc-gbtn rfc-gbtn-primary" aria-label="导入视频" onClick={() => fileInputRef.current?.click()}>
          <Icon name="upload" /><span>导入视频</span>
        </Button>
      </HintTooltip>
      <HintTooltip label="片库" meta="搜索、筛选、收藏与集合" side="bottom">
        <Button type="button" variant="ghost" className="rfc-gbtn" aria-label="片库" onClick={() => setBrowseOpen(true)}>
          <Icon name="search" /><span>片库</span>
        </Button>
      </HintTooltip>
      <HintTooltip label={panelOpen ? '收起分析面板' : '展开分析面板'} side="bottom">
        <Button type="button" variant="ghost" className={`rfc-gbtn${panelOpen ? ' is-on' : ''}`}
          onClick={() => setPanelOpen((v) => !v)} aria-pressed={panelOpen} aria-label="分析">
          <Icon name="panel-right" /><span>分析</span>
        </Button>
      </HintTooltip>
    </div>
  )
}
