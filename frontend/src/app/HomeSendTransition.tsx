import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import './home-send-transition.css'

export interface HomeArrival {
  projectId: string
  sessionId: string
  origin: DOMRect
  text: string
  count: number
}

/**
 * 首页卸载与工作台首条消息挂载分属不同的提交。保留一张不可交互的草稿预览，
 * 从输入卡收拢到消息；无正文、慢上传或写入未完成时只交到输入区。
 */
export function HomeSendTransition({ arrival, onFinish }: { arrival: HomeArrival; onFinish: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const reduced = useReducedMotion()
  const { origin, text, count, sessionId } = arrival

  useLayoutEffect(() => {
    const card = ref.current
    if (!card || !origin.width || !card.animate || reduced) {
      onFinish()
      return
    }
    const started = performance.now()
    const animations: Animation[] = []
    let frame = 0
    let composerReady = 0
    let composerFrames = 0
    let earlyBubble: HTMLElement | null = null
    const compact = card.getBoundingClientRect()
    const surface = card.firstElementChild!
    const content = card.lastElementChild!
    const inset = (origin.width - compact.width) / 2
    // 只缩放底板，字形保持原比例。位移与透明度可以在工作台初始化占用主线程时继续播放。
    const centerX = origin.left + origin.width / 2
    const drift = Math.max(0, window.innerWidth / 2 - centerX)
    const lift = Math.min(60, Math.max(0, compact.top - 16))
    const gather = card.animate([
      { transform: `translate3d(${inset}px, 0, 0)` },
      { transform: `translate3d(${inset + drift}px, ${-lift}px, 0)` },
    ], { duration: 620, easing: 'cubic-bezier(.22,.6,.18,1)', fill: 'forwards' })
    const shrink = { duration: 250, easing: 'cubic-bezier(.2,.75,.2,1)' }
    animations.push(gather, surface.animate([
      { transform: `scale(${origin.width / compact.width}, ${origin.height / compact.height})` },
      { transform: 'none' },
    ], shrink))
    // 从输入区的第一行和右下角的发送按钮开始收拢，附件行存在时不猜测文字的高度。
    if (!count) {
      animations.push(content.firstElementChild!.animate([
        { transform: `translate(${-inset}px, ${31 - origin.height / 2}px)` },
        { transform: 'none' },
      ], shrink))
    }
    animations.push(content.lastElementChild!.animate([
      { transform: `translate(${inset - 8}px, ${origin.height / 2 - 30}px)` },
      { transform: 'rotate(45deg)' },
    ], shrink))

    const land = (target: HTMLElement, delivered: boolean) => {
      const end = target.getBoundingClientRect()
      if (!end.width || !end.height || end.bottom <= 0 || end.top >= window.innerHeight) return onFinish()
      const from = card.getBoundingClientRect()
      const dx = end.left + (end.width - compact.width) / 2 - compact.left
      const dy = end.top + (Math.min(end.height, 110) - compact.height) / 2 - compact.top
      const duration = Math.abs(end.left - from.left) > 360 ? 460 : 340
      const timing = { duration, easing: 'cubic-bezier(.32,.08,.18,1)', fill: 'forwards' } as const
      gather.cancel()
      const move = card.animate([
        { transform: `translate3d(${from.left - compact.left}px, ${from.top - compact.top}px, 0)` },
        { transform: `translate3d(${dx}px, ${dy}px, 0)` },
      ], timing)
      const fit = surface.animate([
        { transform: 'none' },
        { transform: `scale(${end.width / compact.width}, ${Math.min(end.height, 110) / compact.height})` },
      ], timing)
      const hideText = content.animate([{ opacity: 1 }, { opacity: 0 }],
        { delay: duration * .5, duration: duration * .36, fill: 'forwards' })
      card.dataset.to = delivered ? 'message' : 'composer'
      const fade = card.animate([{ opacity: 1 }, { opacity: 0 }], {
        delay: duration * .64, duration: duration * .36, fill: 'forwards',
      })
      animations.push(move, fit, hideText, fade)
      if (delivered) {
        animations.push(target.animate([{ opacity: 0 }, { opacity: 1 }], {
          delay: duration * .62, duration: duration * .38, fill: 'backwards',
        }))
      }
      fade.onfinish = onFinish
    }

    const seek = () => {
      // RAF 时间戳可能早于首次布局，不能把同步挂载所用的时间算到等待消息里。
      const now = performance.now()
      const panel = document.querySelector<HTMLElement>('#pane-flow .fw-panel')
      if (panel?.dataset.sessionId === sessionId) {
        const gathered = now - started >= shrink.duration
        const bubble = text && panel.querySelector<HTMLElement>('.wb-user-turn .cm-user')
        if (bubble && bubble.textContent?.trim().startsWith(text)) {
          if (gathered) return land(bubble, true)
          // 热启动时消息可能先于收拢动画出现，避免同时显示两份文字。
          if (earlyBubble !== bubble) {
            earlyBubble = bubble
            animations.push(bubble.animate([{ opacity: 0 }, { opacity: 0 }], { duration: shrink.duration, fill: 'forwards' }))
          }
        }
        const composer = panel.querySelector<HTMLElement>('.wb-compose-box')
        if (gathered && composer) {
          // 初始化占用主线程时至少给对话区两次绘制机会，再判断是否需要落到输入区。
          if (!composerReady) composerReady = now
          composerFrames++
          if (!text || (composerFrames > 2 && now - composerReady > 850)) return land(composer, false)
        }
      }
      frame = requestAnimationFrame(seek)
    }
    frame = requestAnimationFrame(seek)
    // 切页、交互、缩放、懒加载失败或隐藏窗口时都不能留下旧草稿。
    const timeout = window.setTimeout(onFinish, 2500)
    const events = ['pointerdown', 'keydown', 'resize', 'visibilitychange'] as const
    for (const event of events) window.addEventListener(event, onFinish, true)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timeout)
      for (const event of events) window.removeEventListener(event, onFinish, true)
      for (const animation of animations) animation.cancel()
    }
  }, [origin, text, count, reduced, sessionId, onFinish])

  return createPortal(
    <div className="hf-transfer" ref={ref} aria-hidden="true" inert
         style={{ left: origin.x, top: origin.y + origin.height / 2 - 24, maxWidth: origin.width }}>
      <div className="hf-transfer-paper" />
      <div className="hf-transfer-content">
        <span>{text || `${count} 个附件`}</span>
        <UiIcon icon={SemIcons.arrowUp} />
      </div>
    </div>,
    document.body,
  )
}
