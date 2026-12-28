import type { PlaybackClock } from './playbackClock'
import type { LiveCommand, LiveEvent } from './livePreviewProtocol'

type Command = LiveCommand extends infer C ? C extends { fm: 'live' } ? Omit<C, 'fm'> : never : never
interface Port {
  send: (command: Command) => void
  clock: PlaybackClock
  setFrame: (frame: number) => void
  fps: number
  frames: number
  muted: boolean
  repeat: boolean
  loop: { start: number; end: number } | null
}
type Phase = 'live' | 'playing' | 'scrubbing' | 'returning'

/** 只有当前出画的播放器能推进时钟。暂停后保留最后一帧，直到 iframe 确认本次定位。 */
export class HybridPlayback {
  private port!: Port
  private video: HTMLVideoElement | null = null
  private sequence = 0
  private audible = false
  private raf = 0
  private timer?: ReturnType<typeof setTimeout>
  private state: { phase: Phase; visible: boolean } = { phase: 'live', visible: false }
  private listeners = new Set<() => void>()
  snapshot = () => this.state
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => { this.listeners.delete(notify) }
  }
  private transition(phase: Phase, visible: boolean) {
    if (this.state.phase === phase && this.state.visible === visible) return
    this.state = { phase, visible }
    this.listeners.forEach(notify => notify())
  }
  update(port: Port) {
    this.port = port
    if (this.video) {
      this.video.loop = port.repeat && !port.loop
      this.video.muted = !this.audible || port.muted
    }
  }
  private frame(seconds: number) {
    return Math.min(this.port.frames - 1, Math.max(0, Math.round(seconds * this.port.fps)))
  }
  private stop() {
    clearTimeout(this.timer)
    if (this.raf) cancelAnimationFrame(this.raf)
    this.raf = 0
    this.audible = false
    if (this.video) {
      this.video.muted = true
      this.video.pause()
    }
    this.sequence++
  }
  private release() {
    this.stop()
    this.transition('live', false)
    this.port.send({ type: 'proxy', active: false, requestId: this.sequence })
  }
  detach = () => {
    if (this.state.phase !== 'live') {
      this.release()
      this.seek(this.port.clock.getTime())
    }
    this.video = null
  }
  mediaError = () => {
    const resume = this.state.phase === 'playing'
    this.detach()
    if (resume) this.port.send({ type: 'play' })
  }
  attach = (video: HTMLVideoElement | null) => {
    if (this.video === video) return
    this.detach()
    this.video = video
    if (video) video.muted = true
  }
  /** play() 先保持静音，等旧音源真正暂停、静音的回执才恢复用户音量。 */
  private acquire(phase: 'playing' | 'scrubbing', frame: number) {
    const v = this.video!
    this.stop()
    this.transition(phase, this.state.visible)
    this.port.send({ type: 'proxy', active: true, requestId: this.sequence })
    this.port.clock.setTime(frame / this.port.fps)
    if (Math.abs(v.currentTime - this.port.clock.getTime()) > 0.0001) v.currentTime = this.port.clock.getTime()
    else this.present()
  }
  play = () => {
    const { send, clock, loop, repeat } = this.port
    const v = this.video
    if (!v || v.readyState < 2 || v.error) {
      if (this.state.phase !== 'live') this.release()
      send({ type: 'play' })
      return
    }
    const t = clock.getTime()
    const target = loop && (t < loop.start || t >= loop.end) ? loop.start : !loop && v.ended && this.frame(t) === this.port.frames - 1 ? 0 : t
    this.acquire('playing', this.frame(target))
    v.loop = repeat && !loop
    const id = this.sequence
    const fallback = () => {
      if (id !== this.sequence) return
      const at = this.frame(clock.getTime())
      this.release()
      send({ type: 'seek', frame: at })
      send({ type: 'play' })
    }
    this.timer = setTimeout(fallback, 800)
    void v.play().catch(fallback)
  }
  // 等浏览器有可绘制的视频帧才遮住实时层。
  present = () => {
    const v = this.video
    const phase = this.state.phase
    if (!v || v.seeking || v.readyState < 2 || (phase !== 'playing' && phase !== 'scrubbing')) return
    this.transition(phase, true)
  }
  tick = () => {
    const v = this.video
    if (!v || this.state.phase !== 'playing' || v.paused) return
    const { clock, loop, fps } = this.port
    if (loop && (v.currentTime >= loop.end || v.currentTime < loop.start - 0.5 / fps)) {
      v.currentTime = this.frame(loop.start) / fps
    }
    clock.setTime(Math.min((this.port.frames - 1) / fps, v.currentTime))
  }
  running = () => {
    this.present()
    if (this.raf || this.state.phase !== 'playing') return
    const step = () => {
      this.tick()
      this.raf = this.state.phase === 'playing' && !this.video?.paused ? requestAnimationFrame(step) : 0
    }
    step()
  }
  ended = () => {
    if (this.state.phase !== 'playing') return
    if (this.port.loop) {
      this.port.clock.setTime(this.port.loop.start)
      this.play()
    } else this.pause()
  }
  pause = () => {
    if (this.state.phase === 'returning') return
    if (this.state.phase === 'live') this.port.send({ type: 'pause' })
    else {
      // pause() 会把解码时间推进到实际停住的位置，先冻结再取样，避免跨帧。
      this.video!.pause()
      this.seek(this.video!.currentTime)
    }
  }
  seek = (seconds: number) => {
    const { clock, fps, setFrame, send } = this.port
    const frame = this.frame(seconds)
    if (this.state.phase === 'live') {
      send({ type: 'seek', frame })
    } else {
      this.stop()
      this.transition('returning', this.state.visible)
      send({ type: 'seek', frame, requestId: this.sequence })
      this.timer = setTimeout(() => this.release(), 120)
    }
    clock.setTime(frame / fps)
    setFrame(frame)
  }
  scrub = (seconds: number) => {
    const v = this.video
    if (!v || v.error || (v.readyState < 2 && this.state.phase !== 'scrubbing')) {
      this.pause()
      this.seek(seconds)
      return
    }
    const frame = this.frame(seconds)
    if (this.state.phase !== 'scrubbing') this.acquire('scrubbing', frame)
    else {
      this.port.clock.setTime(frame / this.port.fps)
      v.currentTime = this.port.clock.getTime()
    }
  }
  endScrub = () => {
    if (this.state.phase === 'scrubbing') this.seek(this.port.clock.getTime())
  }
  receive = (event: LiveEvent) => {
    if (event.type === 'proxy-interact') this.pause()
    if (event.type === 'proxy-paused' && event.requestId === this.sequence && this.state.phase === 'playing') {
      clearTimeout(this.timer)
      this.audible = true
      this.video!.muted = this.port.muted
    }
    if (event.type === 'frame-presented' && this.state.phase === 'returning' &&
        event.requestId === this.sequence && event.frame === this.frame(this.port.clock.getTime())) this.release()
    return this.state.phase !== 'live'
  }
}
