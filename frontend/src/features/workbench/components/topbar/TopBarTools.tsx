import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/shared/ui/button'
import { TopBarIconButton } from '@/features/workbench/components/topbar/TopBarIconButton'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuCheckboxItem } from '@/shared/ui/dropdown-menu'
import { Tooltip, TooltipTrigger, TooltipContent } from '@/shared/ui/tooltip'
import type { CapabilityResult } from '@/features/workbench/services/workbenchCapabilityEvaluator'
import type { OverlayGuidesState } from '@/features/workbench/components/WorkbenchTopBar'

export interface TopBarToolsProps {
  aiModifyTargetCapability: CapabilityResult | undefined
  onReferenceFrame: () => void
  capturing: boolean
  onSaveFrame: () => void | Promise<void>
  /** 实时模式下保存当前帧的可选回调（如调用 live.capture(live.frame) 并下载 PNG） */
  onSaveLiveFrame?: () => void | Promise<void>
  liveFrame: boolean
  onToggleOverlayGuide: (key: keyof OverlayGuidesState) => void
  onToggleImmersive: () => void
  overlayGuides: OverlayGuidesState
  immersive: boolean
  hasTransport: boolean
  previewReady: boolean
  children?: ReactNode
}

/** 画面工具只在打开面板时挂载。 */
export function TopBarTools({ aiModifyTargetCapability, onReferenceFrame, capturing, onSaveFrame, onSaveLiveFrame, liveFrame, onToggleOverlayGuide, onToggleImmersive, overlayGuides, immersive, hasTransport, previewReady, children }: TopBarToolsProps) {
  const [guidesMenuOpen, setGuidesMenuOpen] = useState(false)
  const [savingLiveFrame, setSavingLiveFrame] = useState(false)
  const mountedRef = useRef(true)
  useEffect(() => () => { mountedRef.current = false }, [])

  const isGuidesActive = overlayGuides.safeArea || overlayGuides.thirds || overlayGuides.mediaFacts
  const saveFrame = liveFrame
    ? onSaveLiveFrame
      ? {
          disabled: !previewReady || savingLiveFrame || capturing,
          reason: savingLiveFrame || capturing ? '正在截取当前帧…' : '画面还在加载',
        }
      : { disabled: true, reason: '实时画面由工程渲染，切到成片后才能截帧' }
    : { disabled: !previewReady, reason: '画面还在加载' }
  const handleSaveFrame = () => {
    if (liveFrame) {
      if (!onSaveLiveFrame || savingLiveFrame) return
      setSavingLiveFrame(true)
      Promise.resolve(onSaveLiveFrame()).finally(() => {
        if (mountedRef.current) setSavingLiveFrame(false)
      })
      return
    }
    onSaveFrame()
  }
  const targetBlocked = Boolean(aiModifyTargetCapability && !aiModifyTargetCapability.allowed)
  const targetReason = targetBlocked ? aiModifyTargetCapability?.reason || '当前画面不能作为修改目标' : '画面还在加载'
  const canTarget = previewReady && !targetBlocked && !capturing
  return (
    <div className="wb-topbar-stage-tools" role="toolbar" aria-label="画面工具">
      <div className="wb-topbar-tool-group" role="group" aria-label="设为修改目标">
        <TopBarIconButton
          icon={<UiIcon icon={SemIcons.frameRef} size="md" />}
          label={capturing ? '正在截取当前帧' : '引用当前帧'}
          text={capturing ? '取帧中' : '引用当前帧'}
          tooltip={capturing ? '正在截取当前帧…' : '引用画面：截下播放头这一帧，作为本轮修改目标'}
          disabled={!canTarget}
          disabledReason={capturing ? '正在截取当前帧…' : targetReason}
          onClick={onReferenceFrame}
          suppressTooltip={guidesMenuOpen}
        />
        <TopBarIconButton
          icon={<UiIcon icon={SemIcons.camera} size="md" />}
          label="保存当前帧 (PNG)"
          text={savingLiveFrame ? '保存中' : '保存当前帧'}
          tooltip={savingLiveFrame ? '正在保存当前帧…' : '截帧：把当前帧存成 PNG 图片'}
          disabled={saveFrame.disabled}
          disabledReason={saveFrame.reason}
          onClick={handleSaveFrame}
          suppressTooltip={guidesMenuOpen}
        />
      </div>

      <div className="wb-topbar-tool-group" role="group" aria-label="查看画面">
        <DropdownMenu open={guidesMenuOpen} onOpenChange={setGuidesMenuOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className={`wb-topbar-icon-btn wb-topbar-guides-btn ${isGuidesActive ? 'wb-topbar-icon-btn-active' : ''}`.trim()}
                  disabled={!previewReady}
                  aria-label="辅助线（三分线、安全区、规格）"
                >
                  <UiIcon icon={SemIcons.thirdsGuides} size="md" />
                  {isGuidesActive && <span className="wb-topbar-active-dot" aria-hidden="true" />}
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            {!guidesMenuOpen && (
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
          icon={<UiIcon icon={immersive ? SemIcons.fullscreenExit : SemIcons.fullscreen} size="md" />}
          label={immersive ? '退出全屏' : '全屏'}
          tooltip={immersive ? '退出全屏 (Esc)' : '全屏查看画面（Esc 退出）'}
          active={immersive}
          onClick={onToggleImmersive}
          suppressTooltip={guidesMenuOpen}
        />}
        {children}
      </div>
    </div>
  )
}
