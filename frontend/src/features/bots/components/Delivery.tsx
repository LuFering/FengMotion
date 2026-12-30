import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { PairContext } from './pairContext'
import { PairShots, VisualReference } from './PairDelivery'
import { useContext, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { shotPreviewText } from './botFormat'
import { scriptShots } from '../model/botModel'
import { polishedCopy } from '../model/team'
import type { Bot, BotRun } from '../model/types'

/** 只对能识别的标准成稿提供预览，原始消息一直保留在工作台消息组件中。 */
export function Delivery({ bot, run }: { bot: Bot; run: BotRun }) {
  const pair = useContext(PairContext)
  const [index, setIndex] = useState(0)
  const [original, setOriginal] = useState(false)
  const shots = bot.templateId === 'script' && run.reply ? scriptShots(run.reply) : null
  const shotsRef = useSlidingIndicator({ activeKey: index, deps: [shots?.length] })
  const copy = bot.templateId === 'polish' && run.reply && run.inputs.draft ? polishedCopy(run.reply) : null
  if (pair && shots) return <PairShots pair={pair} run={run} shots={shots} />
  if (pair && bot.templateId === 'visual') return <VisualReference run={run} cover={pair.cover} />
  if (!shots && !copy) return null
  const selected = shots?.[index]
  return (
    <section className="bt-delivery" data-preview={!original || undefined} aria-label="交付预览">
      <header>
        <strong>{bot.deliverable}{shots && ' · ' + shots.length + ' 镜'}</strong>
        <Button type="button" variant="ghost" size="xs" onClick={() => setOriginal(!original)} aria-expanded={original}>
          {original ? '收起原文' : '查看原文'}
        </Button>
      </header>
      {!original && shots && selected && (
        <>
          <div ref={shotsRef} className="bt-shots fm-slide" role="group" aria-label="选择镜头">
            <span className="fm-slide-thumb" aria-hidden="true" />
            {shots.map((shot, i) => (
              <Button type="button" variant="ghost" key={i} className="bt-shot" aria-pressed={i === index} onClick={() => setIndex(i)}>
                <span><b>{shotPreviewText(shot.number)}{i === index && <UiIcon icon={SemIcons.check} size="xs" />}</b>{shotPreviewText(shot.duration)}</span>
                <span>{shotPreviewText(shot.scene)}</span>
              </Button>
            ))}
          </div>
          <div className="bt-shot-detail" aria-live="polite">
            <p><small>画面</small>{shotPreviewText(selected.scene)}</p>
            <p><small>口播</small>{shotPreviewText(selected.voice)}</p>
          </div>
        </>
      )}
      {!original && copy && <div className="bt-shot-detail">
        <p><small>原稿</small>{run.inputs.draft}</p>
        <p><small>润色后</small>{copy}</p>
      </div>}
    </section>
  )
}
