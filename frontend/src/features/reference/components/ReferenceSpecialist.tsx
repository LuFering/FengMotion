import { formatSelectionRange, formatDuration } from '@/shared/lib/time'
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

function Range({ duration, segment }: { duration: number; segment: LocalSegment }) {
  const { start, end } = segment
  if (!(start >= 0 && end > start && duration >= end)) return null
  return <i className="library-agent-range" aria-hidden="true">
    <i style={{ marginLeft: start / duration * 100 + '%', width: (end - start) / duration * 100 + '%' }} />
  </i>
}

export function ReferenceSpecialist({ current, videos, segments, unavailable, onLocate }: Props) {
  const films = current ? [current] : videos
  const target = current ? current.title : '已载入片单 · ' + films.length + ' 部'
  return <LibraryAgent domain="reference" target={target} scope={[current, videos, segments]}
    unavailable={unavailable || (!films.length ? '导入参考片后即可检查标注。' : undefined)} inspect={() => {
      const { seconds, count, unknown, incomplete, unmarked, gaps } = referenceReview(films, segments)
      const duration = seconds > 0 ? '已知片长 ' + formatDuration(seconds) : ''
      const summary = [duration, unknown && unknown + ' 部片长未知', count + ' 个片段', films.some(f => f.demo) && '含演示片']
        .filter(Boolean).join(' · ')
      const detail = '打开参考片并暂停，保留原标注。'
      const findings = films.map(film => {
        const items = gaps.get(film.id)
        if (!items) {
          if (!unmarked.includes(film)) return null
          return {
            label: film.title, note: '还没标记片段',
            action: { label: '定位', title: '定位未标记的参考片「' + film.title + '」', target: film.title, detail, run: () => onLocate(film.id) },
          }
        }
        return {
          label: (current ? '' : film.title + ' · ') + items.length + ' 段待补充',
          objects: items.map(({ segment, missing }) => {
            const range = formatSelectionRange(segment.start, segment.end)
            const note = '缺少' + missing.join('、')
            const marker = '片段 ' + (segment.index + 1)
            const name = [film.title, marker, range].join(' · ')
            return {
              id: segment.id, label: range, note: marker + ' · ' + note,
              visual: <Range duration={film.durationMs / 1000} segment={segment} />,
              action: { label: '定位', title: '定位' + name + '，' + note, target: name, detail, run: () => onLocate(film.id, segment.id) },
            }
          }),
        }
      }).filter(item => item !== null)
      const note = incomplete ? '。' + incomplete + ' 部的片段数少于片单记录，仅检查已载入的片段。'
        : findings.length ? '' : '。观察和借鉴建议已填齐。'
      return { summary: summary + note, findings }
    }} />
}
