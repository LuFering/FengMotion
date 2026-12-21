import { useMemo, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { Button } from '@/shared/ui/button'
import type { SequenceEntry, SequenceTrack } from '../../model/sequenceManifest'
import { sceneIndexAt } from '../../model/timelineGroups'
import { pageComments, type TimelineReview } from '../../model/reviewCues'
import { Filmstrip } from '../Filmstrip'
import { TimelineViews } from './TimelineHead'
import { displayClip, playbackClock } from './timelineDisplay'

const PAGE_SIZE = 4

/** 与时间线共享已核对的主序列。每页用一个解码器按各镜头中点取帧。 */
export function Storyboard({ review, track, src, duration, currentTime, disabled, onSeek, onReference, onClose }: {
  review?: TimelineReview
  track: SequenceTrack
  src: string
  duration: number
  currentTime: number
  disabled: boolean
  onSeek: (time: number) => void
  onReference?: (clip: SequenceEntry, track: SequenceTrack) => void
  onClose: () => void
}) {
  const active = sceneIndexAt(track, currentTime)
  const activePage = Math.floor(Math.max(0, active) / PAGE_SIZE)
  const [browse, setBrowse] = useState<{ page: number; active: number } | null>(null)
  // 手动翻页不改播放位置。播放或外部跳转进入下一镜时，自动跟回当前页。
  if (browse && browse.active !== active) setBrowse(null)
  const page = browse?.page ?? activePage
  const pages = Math.ceil(track.clips.length / PAGE_SIZE)
  const current = Math.min(page, pages - 1)
  const offset = current * PAGE_SIZE
  const sequence = useMemo(() => ({ ...track, clips: track.clips.slice(offset, offset + PAGE_SIZE) }), [track, offset])
  const notes = useMemo(() => pageComments(review?.cues ?? [], sequence.clips, offset), [review?.cues, sequence, offset])
  return (
    <div className="wb-board" role="region" aria-label="分镜浏览" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose() }
    }}>
      <div className="wb-board-head">
        <TimelineViews board onSwitch={onClose} />
        <span>{track.clips.length} 个镜头</span>
        {pages > 1 && <div className="wb-board-pages">
          <Button variant="ghost" size="icon-xs" aria-label="上一页分镜" disabled={current === 0} onClick={() => setBrowse({ page: current - 1, active })}>
            <UiIcon icon={SemIcons.chevronLeft} size="sm" />
          </Button>
          {current + 1} / {pages}
          <Button variant="ghost" size="icon-xs" aria-label="下一页分镜" disabled={current === pages - 1} onClick={() => setBrowse({ page: current + 1, active })}>
            <UiIcon icon={SemIcons.chevronRight} size="sm" />
          </Button>
        </div>}
      </div>
      <Filmstrip key={offset} src={src} duration={duration} sequence={sequence} sampleCount={PAGE_SIZE}
        className="wb-board-grid" renderSample={(canvas, i) => {
          const clip = sequence.clips[i]
          const index = offset + i
          const name = displayClip(clip, index + 1).name
          const number = String(index + 1).padStart(2, '0')
          return (
            <span className="wb-board-cell" key={clip.id} data-current={active === index || undefined}>
              <Button variant="ghost" type="button" disabled={disabled} aria-pressed={active === index}
                aria-label={`定位镜头 ${number} ${name}`} className="wb-board-image" onClick={() => onSeek(clip.start)}>
                {canvas}
                <span className="wb-board-number">{number}</span>
                <span className="wb-board-length">{clip.duration.toFixed(1)}s</span>
                <span className="wb-board-missing">帧不可用</span>
              </Button>
              <span className="wb-board-caption">
                <span><b title={name}>{name}</b><small>{playbackClock(clip.start)}</small></span>
                {onReference && <Button variant="ghost" size="xs" disabled={disabled} aria-label={`引用镜头 ${number} ${name}`}
                  onClick={() => { onSeek(clip.start); onReference(clip, track) }}>
                  <UiIcon icon={SemIcons.frameRef} size="sm" />引用
                </Button>}
              </span>
            </span>
          )
        }} />
      {review && notes.length > 0 && <div className="wb-board-notes">
        {notes.map(({ cue, label, time }) => (
          <Button variant="ghost" type="button" size="xs" disabled={disabled} key={cue.time}
            title={cue.text} aria-label={`镜头 ${label}，查看第 ${cue.round} 轮对话`}
            onClick={() => { onSeek(time); review.onReveal(cue.messageId) }}>
            <UiIcon icon={SemIcons.chat} size="xs" />
            <b>镜头 {label}</b><span>{cue.text || `第 ${cue.round} 轮`}</span>
            <UiIcon icon={SemIcons.chevronRight} size="sm" />
          </Button>
        ))}
      </div>}
    </div>
  )
}
