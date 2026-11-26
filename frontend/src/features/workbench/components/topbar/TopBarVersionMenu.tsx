import type * as React from 'react'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuItem } from '@/shared/ui/dropdown-menu'
import { MediaIcon } from '@/shared/icons/MediaIcon'
import { versionItemLabel, versionSeriesOf } from '@/features/workbench/model/versionIdentity'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import type { StageVisual } from '@/features/workbench/model/stageVisual'

export interface TopBarVersionMenuProps {
  availableVisuals: StageVisual[]
  currentVersionLabel: string
  /** 不再在菜单表头展示（「最新」只标一次）；保留字段以免改调用方 */
  deliverableLead?: StageVisual | null | undefined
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
        <button
          type="button"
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
          <MediaIcon name="chevronDown" size={12} />
        </button>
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

        {/* 【回到当前工程版本】只跳到「当前工程版本对应的那条画面」。
            原先是跳 deliverableLead —— 它可能是工作流产物（另一条序列），
            也可能在「工程 v17、可下载画面仍是 v16」时把用户带到仍是历史的 v16。
            没有对应画面时如实说明「尚无对应画面」，不给会跳错的入口。 */}
        {(isHistorical || isOlderThanKnown) && (
          <>
            {projectVersionVisual ? (
              <DropdownMenuItem
                className="wb-topbar-menu-item wb-topbar-menu-item-jump"
                onClick={() => onSelectVisual(projectVersionVisual)}
              >
                {/* 命名必须与可信度一致：
                    权威时才能说「回到当前工程版本」；
                    非权威时那个数字只是「已知画面最高」，只能说「查看已知最新画面」。 */}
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
            /* 「最新」只在**权威工程版本**下才标，且必须是场景序列里版本号
               完全相等的那一条。两层限制缺一不可：
               · 版本号来自后端（authoritative）—— 否则只是「已知画面里最高」，
                 不能声称它就是当前工程版本；
               · 版本号相等 —— 工程已到 v17 但 v17 没渲出片时，列表里
                 没有任何一条等于 v17，于是谁都不标「最新」。
                 这是对的：把 v16 标成最新会让用户以为工程停在那里。 */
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
                {/* 一行只写「v3 · 13:06 · 最新」：版本号只出现一次，不再跟一个同义的「场景版本 v3」 */}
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
          className="wb-topbar-menu-item text-[var(--portal-menu-tx2)]"
          onClick={onOpenVersionHistory}
        >
          <span>查看完整版本历史 ›</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
