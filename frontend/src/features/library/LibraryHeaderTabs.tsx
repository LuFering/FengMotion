import { useContext, useLayoutEffect, useState } from 'react'
import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { LibraryTabHistory } from './libraryTabHistory'
import type { ViewId } from '@/shared/navigation/views'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import { usePendingDrawer } from '@/features/assets/hooks/usePendingDrawer'
import { usePendingAssets } from '@/features/assets/hooks/usePendingAssets'
import './library-tabs.css'

const TABS = [
  { id: 'assets', label: '我的素材', icon: SemIcons.image },
  { id: 'reference', label: '参考片库', icon: SemIcons.reference },
  { id: 'knowledge', label: '特效库', icon: SemIcons.fx },
  { id: 'environments', label: '环境', icon: SemIcons.layers },
] as const

/** 导入目标取自当前分区。窄窗收起次级动作的文字，保留名称与待发送数量。 */
export function LibraryHeaderTabs({
  active, onSwitch, importAction, specialist, onBack, backLabel = '返回首页',
}: {
  active: typeof TABS[number]['id']
  onSwitch?: (id: ViewId) => void
  importAction?: { label: string; onClick: () => void; disabled?: boolean; title?: string }
  specialist?: React.ReactNode
  onBack?: () => void
  backLabel?: string
}) {
  const history = useContext(LibraryTabHistory)
  const [from] = useState(history?.previous)
  const tabsRef = useSlidingIndicator({
    activeKey: active,
    initialSelector: from && from !== active ? `[data-library-tab="${from}"]` : undefined,
  })
  const remember = history?.remember
  useLayoutEffect(() => { remember?.(active) }, [active, remember])
  const openPending = usePendingDrawer()
  const { items: pendingItems } = usePendingAssets()
  return (
    <header className="lib-top">
      <h1>资源库</h1>
      <nav ref={tabsRef} className="lib-tabs fm-slide fm-slide-track" aria-label="资源库分区">
        <span className="fm-slide-thumb" aria-hidden="true" />
        {TABS.map((tab) => (
          <Button variant="ghost" size="sm" key={tab.id} type="button" className="lib-tab" data-library-tab={tab.id}
            aria-current={active === tab.id ? 'page' : undefined}
            onClick={() => { if (tab.id !== active) onSwitch?.(tab.id) }}>
            <UiIcon icon={tab.icon} size="sm" />
            {tab.label}
          </Button>
        ))}
      </nav>
      <div className="lib-top-right">
        {onBack && (
          <Button variant="ghost" size="sm" type="button" className="lib-back-btn" onClick={onBack}
            aria-label={backLabel} title={backLabel}>
            <UiIcon icon={SemIcons.back} size="sm" />
            <span>{backLabel}</span>
          </Button>
        )}
        {specialist}
        {openPending && (
          <Button variant="ghost" size="sm" type="button" className="lib-pending-btn" onClick={openPending}
            aria-label={pendingItems.length > 0 ? `待发送，${pendingItems.length} 个素材` : '待发送'}
            title="查看待发送，也可以把资源拖到这里">
            <UiIcon icon={SemIcons.pendingBox} size="sm" />
            <span>待发送</span>
            {pendingItems.length > 0 && <em className="num">{pendingItems.length}</em>}
          </Button>
        )}
        {importAction && (
          <Button size="sm" type="button" className="lib-import-btn" disabled={importAction.disabled}
            title={importAction.title ?? importAction.label} aria-label={importAction.label} onClick={importAction.onClick}>
            <UiIcon icon={active === 'knowledge' ? SemIcons.github : active === 'environments' ? SemIcons.plus : SemIcons.upload} size="sm" />
            <span>{importAction.label}</span>
          </Button>
        )}
      </div>
    </header>
  )
}
