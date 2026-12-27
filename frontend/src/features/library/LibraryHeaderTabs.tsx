import { useViewIntent } from '@/shared/navigation/viewIntent'
import type { ViewId } from '@/shared/navigation/views'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Button } from '@/shared/ui/button'
import { usePendingDrawer } from '@/features/assets/hooks/usePendingDrawer'
import { usePendingAssets } from '@/features/assets/hooks/usePendingAssets'
import './library-tabs.css'

const TABS = [
  { id: 'assets', label: '我的素材', icon: SemIcons.image },
  { id: 'reference', label: '参考片库', icon: SemIcons.reference },
  { id: 'knowledge', label: '特效库', icon: SemIcons.fx },
] as const

const IMPORT_LABEL = { assets: '导入素材', reference: '导入参考片', knowledge: '导入来源' }

/** 导入目标取自当前分区。窄窗收起次级动作的文字，保留名称与待发送数量。 */
export function LibraryHeaderTabs({
  active, onSwitch, importAction, onBack, backLabel = '返回首页',
}: {
  active: typeof TABS[number]['id']
  onSwitch?: (id: ViewId) => void
  importAction?: { label?: string; onClick: () => void; disabled?: boolean; title?: string }
  onBack?: () => void
  backLabel?: string
}) {
  const importLabel = importAction?.label ?? IMPORT_LABEL[active]
  const importContent = (
    <>
      <UiIcon icon={active === 'knowledge' ? SemIcons.github : SemIcons.upload} size="sm" />
      <span>{importLabel}</span>
    </>
  )
  const intent = useViewIntent()
  const openPending = usePendingDrawer()
  const { items: pendingItems } = usePendingAssets()
  return (
    <header className="lib-top">
      <h1>资源库</h1>
      <nav className="lib-tabs" aria-label="资源库分区">
        {TABS.map((tab) => (
          <Button variant="ghost" size="sm" key={tab.id} type="button" className="lib-tab" {...intent(tab.id)}
            aria-current={active === tab.id ? 'page' : undefined}
            onClick={() => { if (tab.id !== active) onSwitch?.(tab.id) }}>
            <UiIcon icon={tab.icon} size="sm" />
            {tab.label}
          </Button>
        ))}
      </nav>
      <div className="lib-top-right">
        {onBack && (
          <HintTooltip label={backLabel} side="bottom">
            <Button variant="ghost" size="sm" type="button" className="lib-back-btn" onClick={onBack}
              aria-label={backLabel}>
              <UiIcon icon={SemIcons.back} size="sm" />
              <span>{backLabel}</span>
            </Button>
          </HintTooltip>
        )}
        {openPending && (
          <HintTooltip label="查看待发送清单" side="bottom">
            <Button variant="ghost" size="sm" type="button" className="lib-pending-btn" onClick={openPending}
              aria-label={pendingItems.length > 0 ? `待发送，${pendingItems.length} 个素材` : '待发送'}>
              <UiIcon icon={SemIcons.pendingBox} size="sm" />
              <span>待发送</span>
              {pendingItems.length > 0 && <em className="num">{pendingItems.length}</em>}
            </Button>
          </HintTooltip>
        )}
        {/* 加载、空库或读取失败时保留导入动作的宽度，避免返回和待发送在点击前移位。 */}
        {importAction ? (
          <HintTooltip label={importAction.title ?? importLabel} side="bottom">
            <Button size="sm" type="button" className="lib-import-slot lib-import-btn" disabled={importAction.disabled}
              aria-label={importLabel} onClick={importAction.onClick}>
              {importContent}
            </Button>
          </HintTooltip>
        ) : <span className="lib-import-slot" aria-hidden="true">{importContent}</span>}
      </div>
    </header>
  )
}
