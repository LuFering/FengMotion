import { formatClockRange, formatDuration } from '@/shared/lib/time'
import { LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { referenceReview } from '../model/referenceReview'
import type { LocalSegment, ServerVideo } from '../services/referenceApiService'

interface Props {
  videos: ServerVideo[]
  segments: LocalSegment[]
  current?: ServerVideo
  unavailable?: string
  onLocate: (filmId: string, segmentId?: string) => void
}

export function ReferenceSpecialist({ current, videos, segments, unavailable, onLocate }: Props) {
  const films = current ? [current] : videos
  const target = current ? current.title : '已载入片单 · ' + films.length + ' 部'
  return <LibraryAgent domain="reference" target={target} scope={[current, videos, segments]}
    unavailable={unavailable || (!films.length ? '导入参考片后即可检查标注。' : undefined)} inspect={() => {
      const { seconds, count, unknown, incomplete, unmarked, observations, suggestions } = referenceReview(films, segments)
      const duration = seconds > 0 ? '已知片长 ' + formatDuration(seconds) : ''
      const summary = [duration, unknown && unknown + ' 部片长未知', count + ' 个片段', films.some(f => f.demo) && '含演示片']
        .filter(Boolean).join(' · ')
      const detail = '打开参考片并暂停，保留原标注。'
      const findings = [
        { name: '观察', items: observations }, { name: '借鉴建议', items: suggestions },
      ].flatMap(({ name, items }) => {
        const first = items[0]
        const film = first && films.find(f => f.id === first.videoId)
        if (!film) return []
        const note = film.title + ' · ' + formatClockRange(first.start, first.end)
        return [{
          label: items.length + ' 段缺少' + name, note,
          action: { label: '定位', title: '定位第一段缺少' + name + '的片段', target: note, detail, run: () => onLocate(film.id, first.id) },
        }]
      })
      const first = unmarked[0]
      if (first) findings.unshift({
        label: unmarked.length + ' 部还没标记片段', note: first.title,
        action: { label: '定位', title: '定位第一部未标记的参考片', target: first.title, detail, run: () => onLocate(first.id) },
      })
      const note = incomplete ? '。' + incomplete + ' 部的片段数少于片单记录，仅检查已载入的片段。'
        : findings.length ? '' : '。观察和借鉴建议已填齐。'
      return { summary: summary + note, findings }
    }} />
}
