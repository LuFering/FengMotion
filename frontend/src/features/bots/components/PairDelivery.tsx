import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useContext, useEffect, useRef, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { HintTooltip } from '@/shared/ui/tooltip'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '@/shared/ui/dialog'
import { replyColors, shotKey } from '../model/pair'
import { identity } from '../model/team'
import type { BotRun, ShotSource } from '../model/types'
import type { scriptShots } from '../model/botModel'
import { shotPreviewText } from './botFormat'
import { MemberFace } from './BotParts'
import { PairContext, type PairActions } from './pairContext'

export function PairShots({ pair, run, shots }: {
  pair: PairActions
  run: BotRun
  shots: NonNullable<ReturnType<typeof scriptShots>>
}) {
  const jump = pair.jump?.runId === run.id ? pair.jump : undefined
  const [selection, setSelection] = useState({ jump, index: jump?.index ?? 0, original: false })
  if (jump && jump !== selection.jump) setSelection({ jump, index: jump.index, original: false })
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (jump) selected.current?.scrollIntoView({ block: 'center' })
  }, [jump])
  const { index, original } = selection
  const scenesRef = useSlidingIndicator({ activeKey: index, deps: [shots] })
  const name = identity(pair.partner).name
  const result = pair.results.get(shotKey(run.id, index))
  const target = result?.run
  return (
    <section className="bt-delivery bt-pair-shots" data-preview={!original || undefined} aria-label="分镜脚本">
      <header>
        <strong>分镜脚本 · {shots.length} 镜</strong>
        <Button type="button" variant="ghost" size="xs" onClick={() => setSelection({ ...selection, original: !original })} aria-expanded={original}>
          {original ? '收起原文' : '查看原文'}
        </Button>
      </header>
      {!original && <>
        <div ref={scenesRef} className="fm-slide" role="group" aria-label="选择镜头">
          <span className="fm-slide-thumb" aria-hidden="true" />
          {shots.map((shot, i) => (
            <Button type="button" variant="ghost" key={i} className="bt-scene" ref={index === i ? selected : null}
              aria-pressed={index === i} onClick={() => setSelection({ ...selection, index: i })}>
              <small>{shotPreviewText(shot.number) || i + 1}</small>
              <span><b>{shotPreviewText(shot.scene)}</b><span>{shotPreviewText(shot.voice)}</span></span>
              <small>{pair.results.get(shotKey(run.id, i))?.adopted && <span className="bt-taken">已采用 · </span>}{shotPreviewText(shot.duration)}</small>
            </Button>
          ))}
        </div>
        <footer>
          <span>镜头 {shots[index]?.number || index + 1}</span>
          {target && (
            <Button type="button" variant="ghost" size="sm" className="bt-view-result"
              onClick={() => pair.locate({ runId: target.id, botId: target.botId, index })}>
              查看{pair.partner.deliverable || '成果'}<UiIcon icon={SemIcons.external} size="xs" />
            </Button>
          )}
          <HintTooltip label="在对方的输入框里准备这一镜，确认后发送" side="top">
            <Button type="button" variant="ghost" size="sm" className="bt-next bt-pass"
              disabled={pair.busy || !shots[index]} onClick={() => pair.pass(run, index)}>
              <MemberFace bot={pair.partner} size={24} />
              {pair.busy ? name + ' 正在忙' : '交给' + name}
              <UiIcon icon={SemIcons.chevronRight} size="xs" />
            </Button>
          </HintTooltip>
        </footer>
      </>}
    </section>
  )
}

export function ShotLink({ source }: { source: ShotSource }) {
  const pair = useContext(PairContext)
  const partner = pair?.partner.id === source.botId ? pair.partner : null
  const label = '来自' + source.name + ' · ' + shotPreviewText(source.number) + ' ' + shotPreviewText(source.scene)
  if (!pair || !partner) return <span className="bt-shot-label">{label}</span>
  return (
    <Button type="button" variant="ghost" size="sm" className="bt-source-link" onClick={() => pair.locate(source)}>
      <MemberFace bot={partner} size={24} /><span>{label}</span><UiIcon icon={SemIcons.external} size="xs" />
    </Button>
  )
}

export function VisualReference({ run, cover }: { run: BotRun; cover?: string }) {
  const colors = replyColors(run.reply ?? '')
  const [failed, setFailed] = useState<string>()
  const image = cover && cover !== failed ? cover : null
  if (!image && !colors.length) return null
  return (
    <figure className="bt-reference">
      {image && <Dialog>
        <DialogTrigger asChild>
          <Button type="button" variant="ghost" className="bt-cover" aria-label="放大项目封面">
            <img src={image} alt="项目封面" onError={() => setFailed(image)} />
            <UiIcon icon={SemIcons.fullscreen} size="sm" />
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-4xl" aria-describedby={undefined}>
          <DialogTitle>项目封面 · 参考</DialogTitle>
          <img src={image} alt="项目封面" className="w-full max-h-[76vh] object-contain" />
        </DialogContent>
      </Dialog>}
      <figcaption>
        {image && <span>项目封面 · 参考</span>}
        {!!colors.length && <span className="bt-swatches">
          方案配色
          {colors.map((color) => (
            <HintTooltip key={color} label={color}>
              <span tabIndex={0} role="img" aria-label={color} style={{ backgroundColor: color }} />
            </HintTooltip>
          ))}
        </span>}
      </figcaption>
    </figure>
  )
}
