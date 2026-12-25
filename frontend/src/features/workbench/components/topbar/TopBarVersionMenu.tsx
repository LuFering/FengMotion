import type * as React from 'react'
import { Button } from '@/shared/ui/button'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { versionItemLabel, versionSeriesOf } from '@/features/workbench/model/versionIdentity'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'

export interface TopBarVersionMenuProps {
  availableVisuals: StageVisual[]
  currentVersionLabel: string
  hasVersion: boolean
  isHistorical: boolean
  isOlderThanKnown: boolean
  onOpenVersionHistory: () => void
  onSelectVisual: (visual: StageVisual) => void
  projectVersionAuthoritative: boolean | undefined
  projectVersionNumber: number | null | undefined
  projectVersionVisual: StageVisual | null | undefined
  setVersionMenuOpen: React.Dispatch<React.SetStateAction<boolean>>
  versionMenuOpen: boolean
  viewedPreview: StageVisual | null
}

/** 工作台顶栏的版本菜单：列出可切换的画面并勾出正在播放的那一项（试片不在场景序列里也补进来），「最新」只在列表里标一次。 */
export function TopBarVersionMenu({ availableVisuals, currentVersionLabel, hasVersion, isHistorical, isOlderThanKnown, onOpenVersionHistory, onSelectVisual, projectVersionAuthoritative, projectVersionNumber, projectVersionVisual, setVersionMenuOpen, versionMenuOpen, viewedPreview }: TopBarVersionMenuProps) {
  /* 正在播放的画面（例如编辑器试片）可能不在场景版本列表里：补到最前，否则菜单里找不到当前项、也就没有勾。 */
  const listed = viewedPreview && !availableVisuals.some((v) => v.id === viewedPreview.id)
    ? [viewedPreview, ...availableVisuals]
    : availableVisuals
  return (
    <DropdownMenu open={versionMenuOpen} onOpenChange={setVersionMenuOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="wb-topbar-version-pill"
          data-historical={isHistorical || undefined}
          data-empty={!hasVersion || undefined}
          disabled={!hasVersion}
          aria-label={hasVersion ? `当前版本 ${currentVersionLabel}` : '还没有版本'}
          title={hasVersion ? undefined : '还没有出片，没有可切换的版本'}
        >
          {isHistorical && (
            <span className="wb-topbar-version-hist-tag">历史</span>
          )}
          <span className="wb-topbar-version-name">
            {currentVersionLabel}
          </span>
          <UiIcon icon={SemIcons.chevronDown} size="xs" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="wb-topbar-menu">
        <DropdownMenuLabel className="wb-topbar-menu-label">
          <span>版本清单</span>
        </DropdownMenuLabel>
        {/* 版本标识只留一处：「最新」只标在列表里那一条上，表头不再重复「最新可下载 vN」「当前工程版本 vN」。
            工程版本读不到权威值时才单独说一句 —— 那是真实的不确定，不能省。 */}
        {!projectVersionAuthoritative && (
          <div className="wb-topbar-version-project" data-authoritative="no">
            <span>{typeof projectVersionNumber === 'number'
              ? `工程版本未能确认（已知画面最高 v${projectVersionNumber}）`
              : '工程版本未能确认'}</span>
          </div>
        )}
        <DropdownMenuSeparator />

        {/* 【回到当前工程版本】只跳到「当前工程版本对应的那条画面」。 */}
        {(isHistorical || isOlderThanKnown) && (
          <>
            {projectVersionVisual ? (
              <DropdownMenuItem
                className="wb-topbar-menu-item wb-topbar-menu-item-jump"
                onClick={() => onSelectVisual(projectVersionVisual)}
              >
                {isHistorical ? (
                  <span>回到当前工程版本 (v{projectVersionNumber})</span>
                ) : (
                  <span>查看已知最新画面 (v{projectVersionNumber})</span>
                )}
              </DropdownMenuItem>
            ) : (
              <div className="wb-topbar-menu-item wb-topbar-menu-item-note">
                <span>
                  {isHistorical
                    ? `当前工程版本 v${projectVersionNumber} 还没有渲染出的画面，暂无可跳转的版本`
                    : `已知最新画面 v${projectVersionNumber} 不可跳转（工程版本未能确认）`}
                </span>
              </div>
            )}
            <DropdownMenuSeparator />
          </>
        )}

        {/* 版本列表 */}
        <div className="wb-topbar-version-list">
          {listed.map((visual) => {
            const isCurrent = viewedPreview?.id === visual.id
            const isLead = projectVersionAuthoritative === true
              && versionSeriesOf(visual) === 'scene'
              && typeof projectVersionNumber === 'number'
              && visual.revision === projectVersionNumber
            const dateStr = visual.createdAt
              ? new Date(visual.createdAt).toLocaleTimeString('zh-CN', {
                  hour: '2-digit',
                  minute: '2-digit',
                })
              : ''

            return (
              <DropdownMenuItem
                key={visual.id}
                className="wb-topbar-menu-item"
                data-current={isCurrent || undefined}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => onSelectVisual(visual)}
              >
                <div className="wb-topbar-item-info">
                  <span className="wb-topbar-item-version">
                    {[versionItemLabel(visual), dateStr, isLead ? '最新' : ''].filter(Boolean).join(' · ')}
                  </span>
                </div>
                {isCurrent && (
                  <UiIcon icon={SemIcons.check} size="sm" className="ml-auto text-[var(--acc-fg,var(--acc))]" />
                )}
              </DropdownMenuItem>
            )
          })}
        </div>

        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="wb-topbar-menu-item wb-topbar-menu-item-muted"
          onClick={onOpenVersionHistory}
        >
          <span>查看完整版本历史 ›</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
