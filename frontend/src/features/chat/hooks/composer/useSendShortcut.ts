import { useSyncExternalStore, type KeyboardEvent } from 'react'
import { loadSettings, subscribeSettings } from '@/features/settings/model/settings-model'
import { matchesSendKey } from '@/features/chat/model/imeEnter'
import { useImeGuard } from './useImeGuard'

/** 每个编辑器独立跟踪组字，快捷键提示和实际提交共用同一个设置快照。 */
export function useSendShortcut() {
  const ime = useImeGuard()
  const sendKey = useSyncExternalStore(subscribeSettings, () => loadSettings().sendKey, () => 'enter' as const)
  const modifier = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const shortcut = sendKey === 'mod-enter' ? [modifier, 'Enter'] : 'Enter'

  function onSendKeyDown(event: KeyboardEvent, submit: () => void) {
    if (event.defaultPrevented || !matchesSendKey(event, sendKey) || ime.isImeEnter(event)) return
    event.preventDefault()
    if (!event.repeat) submit()
  }

  return { compositionProps: ime.compositionProps, sendKey, modifier, shortcut, onSendKeyDown }
}
