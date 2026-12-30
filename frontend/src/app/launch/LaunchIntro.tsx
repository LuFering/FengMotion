import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { EyeTracker } from '@/features/workbench/components/EyeTracker'
import { useReducedMotion } from '@/shared/hooks/useReducedMotion'
import { Button } from '@/shared/ui/button'
import { islandFace } from '../islandFace'
import { LightTrails, Mark } from './Artwork'
import { flyToIsland } from './flight'
import { nextPhase, type Phase, type Readiness } from './state'
import './launch.css'

type Props = { play: boolean; readiness: Readiness; onFinish: () => void }

export function LaunchIntro({ play, readiness, onFinish }: Props) {
  const layer = useRef<HTMLDivElement>(null)
  const reduce = useReducedMotion()
  const [previous, setPhase] = useState<Phase>(play ? 'compose' : 'still')
  const phase = nextPhase(previous, readiness, reduce, 'sync')
  if (phase !== previous) setPhase(phase)
  const [slow, setSlow] = useState(false)
  const failed = phase === 'failed'
  const skippable = readiness === 'ready' && phase !== 'finish'
  const still = phase === 'still' || failed || !play || reduce
  const skip = () => setPhase(nextPhase(phase, readiness, reduce, 'skip'))
  const awake = useEffectEvent(() => setPhase(nextPhase(phase, readiness, reduce, 'awake')))

  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 8_000)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    if (phase === 'compose') {
      const timer = window.setTimeout(awake, 2240)
      return () => clearTimeout(timer)
    }
    if (phase === 'fly') return flyToIsland(layer.current!, onFinish)
    if (phase === 'finish') {
      const timer = window.setTimeout(onFinish, 110)
      return () => clearTimeout(timer)
    }
  }, [phase, onFinish])

  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    // 主页的全局热键不能穿透启动层。Tab、回车和空格仍由原生按钮处理。
    event.stopPropagation()
    if (event.key === 'Escape' && !event.isComposing) skip()
  })
  useLayoutEffect(() => {
    window.addEventListener('keydown', handleKey, true)
    return () => window.removeEventListener('keydown', handleKey, true)
  }, [])

  const quit = window.fengmotion?.quitStartup
  const restart = window.fengmotion?.restartStartup
  return (
    <div ref={layer} className="fm-launch" data-phase={phase} data-still={still || undefined}
      role="dialog" aria-label="启动 FengMotion" aria-modal="true" onClick={skippable ? skip : undefined}>
      <div className="fm-launch-veil" aria-hidden="true">
        <div className="fm-launch-scene" />
        {!still && <LightTrails />}
        <div className="fm-launch-frame">
          <i /><i /><i /><i />
        </div>
        {!still && <div className="fm-launch-logo fm-island"><Mark /></div>}
        {still && <img className="fm-launch-static" src="./assets/brand/fengmotion-mark.png" alt="" />}
        <div className="fm-launch-word" />
        {phase === 'fly' && <div className="fm-launch-wake" />}
      </div>
      {!still && (
        <div className="fm-launch-bot fm-island" data-state="idle" data-expanded="false" aria-hidden="true">
          <div className="fm-island-core">
            <EyeTracker {...islandFace} within=".fm-launch" />
          </div>
        </div>
      )}
      <div className="fm-launch-status" role={failed ? 'alert' : 'status'}>
        {failed ? '启动未完成，请检查本地服务后重新打开 FengMotion。'
          : (still || phase === 'wait') && readiness !== 'ready'
            ? readiness === 'backend' ? '正在启动本地服务…' : '正在准备创作空间…'
            : null}
      </div>
      {skippable ? (
        <Button variant="ghost" className="fm-launch-skip" aria-keyshortcuts="Escape">跳过 <kbd>Esc</kbd></Button>
      ) : (failed || slow) && readiness !== 'ready' && (
        <div className="fm-launch-actions">
          {failed && <Button variant="outline" onClick={() => restart ? void restart() : location.reload()}>{restart ? '重新启动' : '重新加载'}</Button>}
          {quit && <Button onClick={() => void quit()}>退出 FengMotion</Button>}
        </div>
      )}
    </div>
  )
}
