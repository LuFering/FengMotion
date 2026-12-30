import { AgentNotice } from '@/features/bots/agents/AgentNotice'
import { useAgents } from '@/features/bots/agents/context'
import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { onToast, onToastDismiss, toastDuration, toastPlacement, type ToastMessage, type ToastPlacement } from '@/shared/lib/toast'

/**
 * 全局操作反馈与轻通知：
 * - 纯响应反馈统一居中展示于界面中上方（data-placement="top-center"）
 * - 带可执行按钮等待用户点击的通知展示于界面右下侧（data-placement="bottom-right"）
 * 两个定位区独立维护槽位，互不顶替；悬停和键盘聚焦期间暂停自动关闭。
 */
export function AppToast({ settingsOpen }: { settingsOpen: boolean }) {
  const { active, folded } = useAgents()
  const [slots, setSlots] = useState<Record<ToastPlacement, ToastMessage | null>>({
    'top-center': null,
    'bottom-right': null,
  })
  useEffect(() => onToast((next) => {
    const placement = toastPlacement(next)
    setSlots((current) => ({ ...current, [placement]: next }))
  }), [])
  useEffect(() => onToastDismiss((id) => {
    setSlots((current) => ({
      'top-center': current['top-center']?.id === id ? null : current['top-center'],
      'bottom-right': current['bottom-right']?.id === id ? null : current['bottom-right'],
    }))
  }), [])

  const clearSlot = (placement: ToastPlacement, id?: number) => {
    setSlots((current) => {
      const existing = current[placement]
      if (!existing || (id !== undefined && existing.id !== id)) return current
      return { ...current, [placement]: null }
    })
  }

  return (
    <>
      {slots['top-center'] && (
        <ToastSlot
          key={`top-center:${slots['top-center'].id}`}
          message={slots['top-center']}
          placement="top-center"
          onDismiss={(id) => clearSlot('top-center', id)}
        />
      )}
      <AgentNotice suspended={settingsOpen} />
      {!settingsOpen && (active?.phase !== 'approval' || folded) && slots['bottom-right'] && (
        <ToastSlot
          key={`bottom-right:${slots['bottom-right'].id}`}
          message={slots['bottom-right']}
          placement="bottom-right"
          onDismiss={(id) => clearSlot('bottom-right', id)}
        />
      )}
    </>
  )
}

function ToastSlot({ message, placement, onDismiss }: {
  message: ToastMessage
  placement: ToastPlacement
  onDismiss: (id: number) => void
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  useEffect(() => {
    if (hovered || focused) return
    const timer = window.setTimeout(() => onDismiss(message.id), toastDuration(message))
    return () => window.clearTimeout(timer)
  }, [message, hovered, focused, onDismiss])
  const dismiss = () => {
    setHovered(false)
    setFocused(false)
    onDismiss(message.id)
  }
  return (
    <div
      className="fm-toast"
      data-placement={placement}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      }}
    >
      <span className="fm-toast-text" role="status" aria-live="polite" aria-atomic="true">{message.text}</span>
      {message.action && (
        <Button
          variant="ghost"
          size="sm"
          className="fm-toast-action"
          onClick={() => { const action = message.action; dismiss(); action?.run() }}
        >
          {message.action.label}
        </Button>
      )}
      <Button variant="ghost" size="icon-sm" className="fm-toast-close" aria-label="关闭提示" onClick={dismiss}>
        <UiIcon icon={SemIcons.close} size="sm" />
      </Button>
    </div>
  )
}
