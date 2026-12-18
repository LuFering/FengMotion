import type * as React from 'react'
import { GridDotsBlank } from '@untitledui/icons'
import { TopBarIconButton } from '@/features/workbench/components/topbar/TopBarIconButton'
import { MediaIcon } from '@/shared/icons/MediaIcon'
import { UiIcon } from '@/shared/icons/UiIcon'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuCheckboxItem } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { OverlayGuidesState } from '@/features/workbench/components/WorkbenchTopBar'

export interface TopBarToolsProps {
  aiModifyTargetCapability: CapabilityResult | undefined
  guidesMenuOpen: boolean
  isAnyMenuOpen: boolean
  isGuidesActive: boolean
  onReferenceFrame: () => void
  capturing: boolean
  onRegionHint: () => void
  onSaveFrame: () => void
  saveFrame: { disabled: boolean; reason: string }
  onToggleOverlayGuide: (key: keyof OverlayGuidesState) => void
  onToggleImmersive: () => void
  overlayGuides: OverlayGuidesState
  immersive: boolean
  hasTransport: boolean
  previewReady: boolean
  setGuidesMenuOpen: React.Dispatch<React.SetStateAction<boolean>>
  sourceNote: string | null
  sourceLive: boolean
  spec: string
  children?: React.ReactNode
}

/**
 * 黑色画面顶栏：左「引用画面 / 框选 / 截帧」，中为当前画面的真实来源，右为实测画幅与帧率，再接辅助线、全屏和元素。
 * 图标 + 短文字 + 无障碍名称；不能用时悬停写原因。
 */
export function TopBarTools({ aiModifyTargetCapability, guidesMenuOpen, isAnyMenuOpen, isGuidesActive, onReferenceFrame, capturing, onRegionHint, onSaveFrame, saveFrame, onToggleOverlayGuide, onToggleImmersive, overlayGuides, immersive, hasTransport, previewReady, setGuidesMenuOpen, sourceNote, sourceLive, spec, children }: TopBarToolsProps) {
  const targetBlocked = Boolean(aiModifyTargetCapability && !aiModifyTargetCapability.allowed)
  const targetReason = targetBlocked ? aiModifyTargetCapability?.reason || '当前画面不能作为修改目标' : '画面还在加载'
  const canTarget = previewReady && !targetBlocked && !capturing
  return (
    <div className="wb-topbar-tools" role="toolbar" aria-label="画面工具">
      <div className="wb-topbar-tool-group" role="group" aria-label="设为修改目标">
        <TopBarIconButton
          icon={<MediaIcon name="comment" size={18} />}
          label={capturing ? '正在截取当前帧' : '引用当前帧'}
          text={capturing ? '取帧中…' : '引用画面'}
          tooltip={capturing ? '正在截取当前帧…' : '引用画面：截下播放头这一帧，作为本轮修改目标'}
          disabled={!canTarget}
          disabledReason={capturing ? '正在截取当前帧…' : targetReason}
          onClick={onReferenceFrame}
          suppressTooltip={isAnyMenuOpen}
        />
        <TopBarIconButton
          icon={<UiIcon icon={GridDotsBlank} size="md" />}
          label="框选区域"
          text="框选"
          tooltip="框选区域：在画面上拖出一块，作为本轮修改目标"
          disabled={!canTarget}
          disabledReason={targetReason}
          onClick={onRegionHint}
          suppressTooltip={isAnyMenuOpen}
        />
        <TopBarIconButton
          icon={<MediaIcon name="camera" size={18} />}
          label="保存当前帧 (PNG)"
          text="截帧"
          tooltip="截帧：把当前帧存成 PNG 图片"
          disabled={saveFrame.disabled}
          disabledReason={saveFrame.reason}
          onClick={onSaveFrame}
          suppressTooltip={isAnyMenuOpen}
        />
      </div>

      {sourceNote && (
        <span className="wb-topbar-stage-note" data-live={sourceLive || undefined} title={sourceNote}>
          <i aria-hidden="true" />
          <span>{sourceNote}</span>
        </span>
      )}

      <span className="wb-topbar-stage-fill" aria-hidden="true" />

      {spec && <span className="wb-topbar-stage-spec" title="实测画幅 · 目标帧率">{spec}</span>}

      <div className="wb-topbar-tool-group" role="group" aria-label="查看画面">
        <DropdownMenu open={guidesMenuOpen} onOpenChange={setGuidesMenuOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className={`wb-topbar-icon-btn wb-topbar-guides-btn ${isGuidesActive ? 'wb-topbar-icon-btn-active' : ''}`}
                  disabled={!previewReady}
                  aria-label="辅助线（三分线、安全区、规格）"
                >
                  <MediaIcon name="thirdsGrid" size={18} />
                  {isGuidesActive && <span className="wb-topbar-active-dot" aria-hidden="true" />}
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            {!isAnyMenuOpen && (
              <TooltipContent side="bottom" sideOffset={6}>
                {previewReady ? '辅助线（三分线、安全区、规格）' : '画面还在加载'}
              </TooltipContent>
            )}
          </Tooltip>

          <DropdownMenuContent align="end" className="wb-topbar-menu">
            <DropdownMenuLabel className="wb-topbar-menu-label">画面辅助显示</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuCheckboxItem checked={overlayGuides.thirds} onCheckedChange={() => onToggleOverlayGuide('thirds')} className="wb-topbar-menu-check-item">
              <span>三分构图网格线</span>
              <span className="wb-topbar-check-state">{overlayGuides.thirds ? '开' : '关'}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={overlayGuides.safeArea} onCheckedChange={() => onToggleOverlayGuide('safeArea')} className="wb-topbar-menu-check-item">
              <span>安全区 (90% 动作 / 80% 标题)</span>
              <span className="wb-topbar-check-state">{overlayGuides.safeArea ? '开' : '关'}</span>
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem checked={overlayGuides.mediaFacts} onCheckedChange={() => onToggleOverlayGuide('mediaFacts')} className="wb-topbar-menu-check-item">
              <span>画面规格信息浮层</span>
              <span className="wb-topbar-check-state">{overlayGuides.mediaFacts ? '开' : '关'}</span>
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {!hasTransport && <TopBarIconButton
          icon={<MediaIcon name={immersive ? 'fullscreenExit' : 'fullscreen'} size={18} />}
          label={immersive ? '退出全屏' : '全屏'}
          tooltip={immersive ? '退出全屏 (Esc)' : '全屏查看画面（Esc 退出）'}
          active={immersive}
          onClick={onToggleImmersive}
          suppressTooltip={isAnyMenuOpen}
        />}
        {children}
      </div>
    </div>
  )
}
