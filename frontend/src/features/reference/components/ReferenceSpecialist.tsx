import { formatSelectionRange, formatDuration } from '@/shared/lib/time'
import { SemIcons, UiIcon } from '@/shared/icons/UiIcon'
import { InspectionAction, InspectionItems, LibraryAgent } from '@/features/bots/components/LibraryAgent'
import { referenceReview } from '../model/referenceReview'
import type { LocalSegment, ServerVideo } from '../services/referenceApiService'

interface Props {
  videos: ServerVideo[]
  segments: LocalSegment[]
  current?: ServerVideo
  filtered?: boolean
  unavailable?: string
  onLocate: (filmId: string, segmentId?: string) => void
}

export function ReferenceSpecialist({ current, videos, segments, filtered, unavailable, onLocate }: Props) {
  const films = current ? [current] : videos
  const target = current ? current.title : (filtered ? '当前筛选 · ' : '已载入片单 · ') + films.length + ' 部'
  // 筛选会生成新数组，用有序的片段和影片引用判断检查时的对象是否仍在眼前。
  const scope = filtered ? [filtered, ...videos, ...segments] : [current, videos, segments]
  return <LibraryAgent domain="reference" target={target} scope={scope}
    unavailable={unavailable || (!films.length ? filtered ? '没有匹配的片段' : '导入参考片后即可检查标注。' : undefined)} inspect={() => {
      const { seconds, count, unknown, incomplete, unmarked, gaps } = referenceReview(films, segments)
      const duration = seconds > 0 ? formatDuration(seconds) : ''
      const summary = [filtered ? '当前筛选' : duration, unknown && unknown + ' 部片长未知', count + ' 段', films.some(f => f.demo) && '含演示',
        !filtered && incomplete && incomplete + ' 部仅查已载入片段', (!incomplete || filtered) && !gaps.size && !unmarked.length && '标注齐全'].filter(Boolean).join(' · ')
      const detail = '打开参考片并暂停，保留原标注。'
      const output = films.map(film => {
        const items = gaps.get(film.id)
        if (!items) {
          if (!unmarked.includes(film)) return null
          return <InspectionAction key={film.id} ids={['film:' + film.id]} label={'定位未标记的参考片「' + film.title + '」'}
            target={film.title} detail={detail} run={() => onLocate(film.id)}>
            <UiIcon icon={SemIcons.film} size="sm" /><span>{film.title}</span>未分段
          </InspectionAction>
        }
        const length = film.durationMs / 1000
        return <div key={film.id} className="library-agent-film">
          <div className="library-agent-track">
            {!current && <strong>{film.title}</strong>}
            <small>待补 {items.length} 段</small>
            {length > 0 && Number.isFinite(length) && <i className="library-agent-ruler" aria-hidden="true">
              {items.map(({ segment: { id, start, end } }) => start >= 0 && end > start && end <= length &&
                <i key={id} data-agent-object={id} style={{ left: start / length * 100 + '%', width: (end - start) / length * 100 + '%' }} />)}
            </i>}
          </div>
          <div className="library-agent-markers">
            <InspectionItems items={items} limit={6} render={({ segment, missing }) => {
              const range = formatSelectionRange(segment.start, segment.end)
              const note = '缺少' + missing.join('、')
              const name = [film.title, '片段 ' + (segment.index + 1), range].join(' · ')
              return <InspectionAction key={segment.id} ids={[segment.id]} label={'定位' + name + '，' + note} target={name}
                hint={range} meta={note} detail={detail} run={() => onLocate(film.id, segment.id)}>
                <b>{String(segment.index + 1).padStart(2, '0')}</b>{missing.join(' / ').replace('借鉴建议', '建议')}
              </InspectionAction>
            }} />
          </div>
        </div>
      }).filter(item => item !== null)
      return { summary, output: output.length ? output : undefined }
    }} />
}
