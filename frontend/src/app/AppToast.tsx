import { useEffect, useState } from 'react'
import { XClose } from '@untitledui/icons'
import { Button } from '@/shared/ui/button'
import { UiIcon } from '@/shared/icons/UiIcon'
import { onToast, toastDuration, type ToastMessage } from '@/shared/lib/toast'

/** 全局操作反馈：长提示可读，悬停和键盘操作时不会自动消失。 */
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
  return <div className="fm-toast" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
    onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
    }}>
    <span className="fm-toast-text" role="status" aria-live="polite" aria-atomic="true">{message.text}</span>
    {message.action && <Button variant="ghost" size="sm" className="fm-toast-action"
      onClick={() => { const action = message.action; dismiss(); action?.run() }}>{message.action.label}</Button>}
    <Button variant="ghost" size="icon-sm" className="fm-toast-close" aria-label="关闭提示" onClick={dismiss}>
      <UiIcon icon={XClose} size="sm" />
    </Button>
  </div>
}
