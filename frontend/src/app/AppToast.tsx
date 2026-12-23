import { useEffect, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { onToast, toastDuration, toastPlacement, type ToastMessage } from '@/shared/lib/toast'

/**
 * 全局操作反馈与轻通知：
 * - 纯响应反馈统一居中展示于界面中上方（data-placement="top-center"）
 * - 带可执行按钮等待用户点击的通知展示于界面右下侧（data-placement="bottom-right"）
 * 悬停和键盘聚焦期间暂停自动关闭。
 */
export function AppToast() {
  const [message, setMessage] = useState<ToastMessage | null>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  useEffect(() => onToast(setMessage), [])
  useEffect(() => {
    if (!message || hovered || focused) return
    const timer = window.setTimeout(() => setMessage((current) => current?.id === message.id ? null : current), toastDuration(message))
    return () => window.clearTimeout(timer)
  }, [message, hovered, focused])
  const dismiss = () => { setMessage(null); setHovered(false); setFocused(false) }
  if (!message) return null
  const placement = toastPlacement(message)
  return <div className="fm-toast" data-placement={placement} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
    }}>
    <span className="fm-toast-text" role="status" aria-live="polite" aria-atomic="true">{message.text}</span>
    {message.action && <Button variant="ghost" size="sm" className="fm-toast-action"
      onClick={() => { const action = message.action; dismiss(); action?.run() }}>{message.action.label}</Button>}
    <Button variant="ghost" size="icon-sm" className="fm-toast-close" aria-label="关闭提示" onClick={dismiss}>
      <UiIcon icon={SemIcons.close} size="sm" />
    </Button>
  </div>
}
