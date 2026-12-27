import { formatMediaTime } from '@/shared/lib/time'
import type { PlaybackClock } from '../../model/playbackClock'
import { clamp, playheadLabel } from './timelineDisplay'

/** 每段只登记两个边界。播放期间只有越过边界才更新片段，在反向寻帧时按相反顺序还原。 */
function trackHighlights(host: HTMLElement) {
  const events = Array.from(host.querySelectorAll<HTMLElement>('[data-live-from]')).flatMap(node => [
    { time: Number(node.dataset.liveFrom), node, active: true },
    { time: Number(node.dataset.liveTo), node, active: false },
  ]).sort((a, b) => a.time - b.time)
  let index = 0
  for (const event of events) if (event.active) event.node.removeAttribute('data-live')
  return (time: number) => {
    while (index < events.length && time >= events[index].time) {
      const event = events[index++]
      event.node.toggleAttribute('data-live', event.active)
    }
    while (index && time < events[index - 1].time) {
      const event = events[--index]
      event.node.toggleAttribute('data-live', !event.active)
    }
  }
}

/** 换轨、缩放、折叠或布局变化后重建引用。逐帧只移动合成层，不查找或测量 DOM。 */
export function bindTimelineProgress(host: HTMLElement, clock: PlaybackClock, viewStart: number, viewEnd: number,
  laneWidth: number, duration: number, fps?: number) {
  const span = viewEnd - viewStart
  if (!(span > 0)) return
  const heads = host.querySelectorAll<HTMLElement>('.wb-tl-playhead')
  const flag = host.querySelector<HTMLElement>('.wb-tl-playhead-flag')
  const ruler = host.querySelector<HTMLElement>('.wb-tl-ruler')
  const mix = host.querySelector<HTMLInputElement>('.wb-tl-mix-lane input')
  const highlight = trackHighlights(host)
  const labels = Array.from(host.querySelectorAll<HTMLElement>('.wb-tl-tick, .wb-tl-tick-half')).map(node => {
    const half = node.classList.contains('wb-tl-tick-half')
    const x = parseFloat((half ? node.parentElement! : node).style.left) * laneWidth / 100
    const width = (node.textContent?.length ?? 0) * 7 + 6
    const right = node.hasAttribute('data-last') ? x : x + width
    return { node, left: right - width, right }
  })
  const update = () => {
    const time = clock.getTime()
    const ratio = (time - viewStart) / span
    const visible = ratio >= 0 && ratio <= 1
    const transform = `translate3d(${ratio * laneWidth}px,0,0)`
    heads.forEach(head => {
      head.hidden = !visible || ratio === 0
      if (visible) head.style.transform = transform
    })
    const { label, edge, left, right } = playheadLabel(time, fps, duration, ratio * 100, laneWidth)
    if (flag) {
      flag.hidden = !visible
      if (visible) {
        flag.style.transform = transform
        if (flag.dataset.edge !== edge) flag.dataset.edge = edge
        if (flag.textContent !== label) flag.textContent = label
      }
    }
    for (const tick of labels) {
      tick.node.toggleAttribute('data-under', visible && tick.right > left - 4 && tick.left < right + 4)
    }
    ruler?.setAttribute('aria-valuenow', String(Math.min(time, duration)))
    ruler?.setAttribute('aria-valuetext', fps ? formatMediaTime(time) + '，' + label : formatMediaTime(time))
    if (mix) {
      const value = clamp(time, viewStart, viewEnd)
      mix.value = String(value)
      mix.setAttribute('aria-valuetext', formatMediaTime(value))
    }
    highlight(time)
  }
  update()
  return clock.subscribe(update)
}
