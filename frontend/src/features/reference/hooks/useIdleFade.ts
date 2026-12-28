import type * as React from 'react'
import { useEffect } from 'react'

export interface UseIdleFadeArgs {
  setIdle: React.Dispatch<React.SetStateAction<boolean>>
}

/** 参考片库播放时的闲置检测，用于让界面控件在无操作时淡出。 */
export function useIdleFade({ setIdle }: UseIdleFadeArgs) {
  /** 影院态控件闲置淡出：3 秒无鼠标/键盘活动后淡出头部与操作控件，活动即恢复 */
  useEffect(() => {
    let timer = 0
    const arm = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setIdle(true), 3000)
    }
    const wake = () => {
      setIdle(false)
      arm()
    }
    arm()
    /* 点击、滚轮、键盘焦点也算活动：只认 mousemove 时，触控板轻点或 Tab 进来
       会落在已淡出（pointer-events:none）的按钮上，看起来像「点不动」。 */
    const events = ['mousemove', 'pointerdown', 'wheel', 'keydown', 'focusin'] as const
    for (const e of events) window.addEventListener(e, wake, { passive: true })
    return () => {
      window.clearTimeout(timer)
      for (const e of events) window.removeEventListener(e, wake)
    }
  }, [setIdle])
  return {  }
}
