import type { ViewId } from '@/shared/navigation/views'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { usePendingDrawer } from '@/features/assets/hooks/usePendingDrawer'
import { usePendingAssets } from '@/features/assets/hooks/usePendingAssets'
import './library-tabs.css'

const TABS: { id: Extract<ViewId, 'assets' | 'reference' | 'knowledge'>; label: string }[] = [
  { id: 'assets', label: '我的素材' },
  { id: 'reference', label: '参考片库' },
  { id: 'knowledge', label: '特效库' },
]

/** 资源库三页共用的顶栏导航（对齐原型 shots/library.png / reference-1440.png / fx-1440.png）。 */
export function LibraryHeaderTabs({
  active,
  onSwitch,
  rightSlot,
  onBack,
  backLabel = '返回首页',
}: {
  active: Extract<ViewId, 'assets' | 'reference' | 'knowledge'>
  onSwitch?: (id: ViewId) => void
  rightSlot?: React.ReactNode
  onBack?: () => void
  backLabel?: string
}) {
  const openPending = usePendingDrawer()
  const { items: pendingItems } = usePendingAssets()
  return (
    <header className="lib-top">
      <nav className="lib-tabs" aria-label="资源库分区">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            className="lib-tab"
            aria-current={active === tab.id ? 'page' : undefined}
            data-on={active === tab.id || undefined}
            onClick={() => {
              if (tab.id !== active) onSwitch?.(tab.id)
            }}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="lib-top-right">
        {openPending && (
          <button
            type="button"
            className="lib-pending-btn"
            onClick={openPending}
            aria-label={pendingItems.length > 0 ? `待发送，${pendingItems.length} 个素材` : '待发送'}
            title="查看待发送，也可以把资源拖到这里"
          >
            <svg className="ui-icon" aria-hidden="true"><use href="./assets/paba-icons.svg#send-box" /></svg>
            <span>待发送</span>
            {pendingItems.length > 0 && <em className="num">{pendingItems.length}</em>}
          </button>
        )}
        {rightSlot}
        {onBack && (
          <button type="button" className="lib-back-btn" onClick={onBack}>
            <UiIcon icon={SemIcons.back} size="xs" />
            <span>{backLabel}</span>
          </button>
        )}
      </div>
    </header>
  )
}
