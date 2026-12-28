import { useMemo, useState } from 'react'
import type * as React from 'react'
import type { ViewId } from '@/shared/navigation/views'
import { LibraryHeaderTabs } from '@/features/library/LibraryHeaderTabs'
import { EmptyState } from '@/shared/components/fm/EmptyState'
import type { AnalysisGate } from '../hooks/useAnalysisGate'
import { SearchField } from '@/shared/components/SearchField'
import { MenuSelect } from '@/shared/components/MenuSelect'
import type { LocalSegment, ServerVideo } from '@/features/reference/services/referenceApiService'
import type { StoredLibrary } from '@/features/reference/model/refLibraryStore'
import type { BrowseTab } from '@/features/reference/model/refBrowse'
import type { ReferenceStatus } from '@/features/reference/model/referenceLibrary'
import { Icon } from '@/features/reference/components/RefIcon'
import '@/features/reference/styles/reference/list-view.css'

const STATUS_LABEL: Record<ReferenceStatus, string> = {
  analyzed: '已分析',
  partial: '部分分析',
  pending: '待分析',
}

/** 片段静帧：与后端演示数据约定一致，public/reference/shots/{segmentId}.webp。 */
function segStill(segmentId: string): string {
  return `./reference/shots/${segmentId}.webp`
}

/** 时长文本（原型 fmtDur）：秒级写「3 秒」，分钟级写「2 分 00 秒」。 */
function fmtDurText(sec: number): string {
  const whole = Math.max(0, Math.round(sec))
  const m = Math.floor(whole / 60)
  const r = whole % 60
  return m > 0 ? `${m} 分 ${String(r).padStart(2, '0')} 秒` : `${r} 秒`
}

/** 时钟（原型 fmtClock）：整秒「0:10」，时间轴范围「0:00–0:05」。 */
function fmtClock(sec: number): string {
  const s = Math.round(Math.max(0, sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

/** 片段叠层在条带里的纵向排布（原型 segmentPlacement）：时间重叠的片段分到不同行。 */
function segmentPlacement(segments: LocalSegment[]): Array<React.CSSProperties> {
  const ends: number[] = []
  const rows = segments.map((seg) => {
    const free = ends.findIndex((end) => end <= seg.start)
    const row = free === -1 ? ends.length : free
    ends[row] = seg.end
    return row
  })
  return rows.map((row) => {
    if (ends.length === 1) return {}
    const height = 100 / ends.length
    return { top: `${row * height}%`, height: `${height}%`, bottom: 'auto', borderLeft: 0 }
  })
}

function ReferencePoster({ video, fallback }: { video: ServerVideo; fallback?: string }) {
  const [unavailable, setUnavailable] = useState<string[]>([])
  const poster = [video.thumbnailUrl, video.frames?.[0], fallback].find(src => src && !unavailable.includes(src))
  return (
    <>
      {poster ? (
        <img key={poster} src={poster} alt="" loading="lazy" onError={() => setUnavailable(prev => [...prev, poster])} />
      ) : (
        <span className="rf-poster-ph"><Icon name="film" /><span>{video.fileUrl ? '尚无封面' : '暂无预览'}</span></span>
      )}
      {video.demo && <span className="rf-demo-tag">演示</span>}
      {!video.fileUrl && poster && <span className="rf-still-tag">只有静帧</span>}
      <span className="rf-open-hint" aria-hidden="true">
        <Icon name={video.fileUrl ? 'play' : 'film'} />
        {video.fileUrl ? '打开参考片' : '查看片段'}
      </span>
    </>
  )
}

/** 摄影观察与模型推断区分展示，指针和键盘共享片段详情。 */
function ReferenceStrip({ video: v, segments: filmSegs, hits, favorites, onOpenFilm, onOpenSegment }: {
  video: ServerVideo
  segments: LocalSegment[]
  hits: Set<string> | null
  favorites: Set<string>
  onOpenFilm: RefFilmListViewProps['onOpenFilm']
  onOpenSegment: RefFilmListViewProps['onOpenSegment']
}) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const selected = filmSegs.find(seg => seg.id === (hoveredId ?? focusedId))
  const index = selected ? filmSegs.indexOf(selected) : -1
  const duration = Math.max(v.durationMs / 1000 || 0, filmSegs.reduce((end, seg) => Math.max(end, seg.end), 1))
  const frames = v.frames ?? []
  const placements = segmentPlacement(filmSegs)
  const [stKey] = filmStatus(filmSegs)
  return (
    <>
      <div className={`rf-strip${frames.length ? '' : ' stills'}`} role="group" aria-label={`「${v.title}」的片段`}>
        {frames.length > 0 ? (
          <div className="rf-frames">
            {frames.map((src, index) => (
              <img onError={hideMissingFrame} key={`${src}-${index}`} src={src} alt="" loading="lazy" draggable={false} />
            ))}
          </div>
        ) : filmSegs.length > 0 ? (
          <div className="rf-frames stills">
            {filmSegs.map((seg) => (
              <img
                key={seg.id}
                src={segStill(seg.id)}
                onError={hideMissingFrame}
                alt=""
                loading="lazy"
                style={{ left: `${(seg.start / duration) * 100}%`, width: `${((seg.end - seg.start) / duration) * 100}%` }}
                draggable={false}
              />
            ))}
          </div>
        ) : null}

        {filmSegs.map((seg, index) => {
          const no = String(index + 1).padStart(2, '0')
          const off = Boolean(hits && !hits.has(seg.id))
          const label = `片段 ${no} · ${fmtClock(seg.start)}–${fmtClock(seg.end)}`
          const fav = favorites.has(seg.id)
          return (
            <button
              key={seg.id}
              type="button"
              className={`rf-seg${off ? ' off' : ''}`}
              style={{
                left: `${(seg.start / duration) * 100}%`,
                width: `${((seg.end - seg.start) / duration) * 100}%`,
                ...placements[index],
              }}
              aria-label={`${label}，${STATUS_LABEL[seg.status]}`}
              title={`${label} · ${STATUS_LABEL[seg.status]}`}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setFocusedId(seg.id)}
              onBlur={() => setFocusedId(null)}
              onClick={() => onOpenSegment(v.id, seg.id)}
            >
              <span className="lab num">
                <b>{no}</b>
                <span>{fmtClock(seg.start)}–{fmtClock(seg.end)}</span>
              </span>
              {seg.status !== 'analyzed' && stKey === 'partial' && (
                <span className="st" data-st={seg.status}>{STATUS_LABEL[seg.status]}</span>
              )}
              {fav && <span className="fv"><Icon name="star-fill" className="ui-icon" /></span>}
            </button>
          )
        })}

        {filmSegs.length === 0 && (
          <button type="button" className="rf-none" onClick={() => onOpenFilm(v.id)}>
            打开参考片
          </button>
        )}
      </div>

      <div className="rf-readout">
        {selected ? (
          <>
            <span className="rf-readout-time">{String(index + 1).padStart(2, '0')} · {fmtClock(selected.start)}–{fmtClock(selected.end)}</span>
            <span className="rf-readout-status">{STATUS_LABEL[selected.status]}</span>
            {selected.observation && <span className="rf-observation" title={selected.observation}>{selected.observation}</span>}
          </>
        ) : (
          <>
            {hits && filmSegs.length > 0 && <span className="rf-match">匹配 {hits.size}/{filmSegs.length} 段</span>}
            {(v.tags?.length ?? 0) > 0 && <p className="rf-tags">{v.tags.map((t) => <span key={t}>{t}</span>)}</p>}
          </>
        )}
      </div>
    </>
  )
}

function hideMissingFrame(event: React.SyntheticEvent<HTMLImageElement>) {
  // 保留时间轴宽度，避免缺帧时其余静帧与片段热区错位。
  event.currentTarget.style.visibility = 'hidden'
}

export interface RefFilmListViewProps {
  notice?: React.ReactNode
  segmentsReady?: boolean
  preferencesReady?: boolean
  analysisGate: AnalysisGate
  videos: ServerVideo[]
  segments: LocalSegment[]
  stored: StoredLibrary
  query: string
  setQuery: (q: string) => void
  tab: BrowseTab
  setTab: (t: BrowseTab) => void
  fileInputRef: React.RefObject<HTMLInputElement | null>
  onPickFiles: React.ChangeEventHandler<HTMLInputElement>
  importing: { name: string; total: number; done: number } | null
  onOpenFilm: (filmId: string) => void
  onOpenSegment: (filmId: string, segmentId: string) => void
  onSwitchLibrary?: (id: ViewId) => void
  onBack?: () => void
  backLabel?: string
}

/**
 * 参考片库默认片单视图（对齐原型 reference-1440.png，源码 ui-proposals/fengmotion-opus-library-2026-12-15/src/reference.js）：
 * 每部参考片一行——左侧封面，右侧标题 / 时长·来源·段数 / 描述 / 胶片条（8 帧或片段静帧 + 按时间比例摆放的片段层）/ 标签。
 * 工具栏：参考片计数 · 搜索 · 范围分段（全部 / 收藏 / 最近浏览）· 分析状态与运镜筛选 · 能力说明 · 导入参考片。
 */
export function RefFilmListView({
  notice, segmentsReady = true, preferencesReady = true,
  analysisGate,
  videos,
  segments,
  stored,
  query,
  setQuery,
  tab,
  setTab,
  fileInputRef,
  onPickFiles,
  importing,
  onOpenFilm,
  onOpenSegment,
  onSwitchLibrary,
  onBack,
  backLabel,
}: RefFilmListViewProps) {
  const [status, setStatus] = useState<'all' | ReferenceStatus>('all')
  const [move, setMove] = useState('all')
  const q = query.trim().toLowerCase()
  const validIds = useMemo(() => new Set(segments.map(segment => segment.id)), [segments])
  const favSet = useMemo(() => new Set((stored.favorites ?? []).filter(id => validIds.has(id))), [stored.favorites, validIds])
  const recentOrder = useMemo(() => new Map((stored.recent ?? []).filter(id => validIds.has(id)).map((id, i) => [id, i])), [stored.recent, validIds])

  const segsByVideo = useMemo(() => {
    const map = new Map<string, LocalSegment[]>()
    for (const s of segments) {
      const arr = map.get(s.videoId)
      if (arr) arr.push(s)
      else map.set(s.videoId, [s])
    }
    for (const arr of map.values()) arr.sort((a, b) => a.start - b.start || a.index - b.index)
    return map
  }, [segments])

  /* 运镜选项：只列出已分析片段里实际出现过的值（与原型一致） */
  const moves = useMemo(() => {
    const set = new Set<string>()
    for (const s of segments) {
      const m = s.analysis.cameraMove
      if (s.status !== 'pending' && m && !m.pending && m.value) set.add(m.value)
    }
    return [...set]
  }, [segments])

  const segOk = (s: LocalSegment, videoMatches: boolean): boolean => {
    if (tab === 'favorites' && !favSet.has(s.id)) return false
    if (tab === 'recent' && !recentOrder.has(s.id)) return false
    if (status !== 'all' && s.status !== status) return false
    if (move !== 'all') {
      const cm = s.analysis.cameraMove
      if (!cm || cm.pending || cm.value !== move) return false
    }
    return !q || videoMatches || [...(s.tags ?? []), s.observation, s.suggestion].join(' ').toLowerCase().includes(q)
  }

  const plain = tab === 'all' && status === 'all' && move === 'all' && !q
  const films = videos
    .map((v) => {
      const videoMatches = !q || [v.title, v.description, ...(v.tags ?? [])].join(' ').toLowerCase().includes(q)
      const allSegments = segsByVideo.get(v.id) ?? []
      const hits = plain ? allSegments : allSegments.filter(seg => segOk(seg, videoMatches))
      const recent = tab === 'recent' ? hits.reduce((rank, seg) => Math.min(rank, recentOrder.get(seg.id) ?? Infinity), Infinity) : 0
      return { v, hits, recent, videoMatches }
    })
    .filter(({ v, hits, videoMatches }) =>
      hits.length > 0 || (videoMatches && tab === 'all' && status === 'all' && move === 'all' && !segsByVideo.has(v.id)),
    )
  if (tab === 'recent') films.sort((a, b) => a.recent - b.recent)
  const hitCount = films.reduce((n, f) => n + f.hits.length, 0)
  const clearAll = () => { setQuery(''); setTab('all'); setStatus('all'); setMove('all') }

  const statusOptions = [
    { value: 'all', label: '分析状态' },
    { value: 'analyzed', label: STATUS_LABEL.analyzed },
    { value: 'partial', label: STATUS_LABEL.partial },
    { value: 'pending', label: STATUS_LABEL.pending },
  ]
  const moveOptions = [{ value: 'all', label: '运镜' }, ...moves.map((m) => ({ value: m, label: m }))]

  return (
    <div className="rf-page rf-listpage">
      <LibraryHeaderTabs active="reference" onSwitch={onSwitchLibrary} onBack={onBack} backLabel={backLabel}
        importAction={{ label: importing ? '导入中…' : '导入参考片', disabled: Boolean(importing), onClick: () => fileInputRef.current?.click() }} />
      <input ref={fileInputRef} type="file" accept="video/*" multiple hidden onChange={onPickFiles} />

      {notice}
      <div className="rf-tools">
        <span className="rf-scope">
          <b>参考片</b>
          <span className="num">{films.length} 部 · {segmentsReady ? plain ? segments.length : hitCount : '—'} 段</span>
        </span>

        <div className="rf-search">
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder="搜索片名、标签、观察"
            ariaLabel="搜索参考片"
            onClear={() => setQuery('')}
          />
        </div>

        <div className="rf-tabs" role="group" aria-label="范围">
          {([
            { id: 'all', label: '全部' },
            { id: 'favorites', label: '收藏', count: favSet.size },
            { id: 'recent', label: '最近浏览', count: recentOrder.size },
          ] as const).map((item) => (
            <button
              key={item.id}
              type="button"
              className="rf-tab"
              disabled={item.id !== 'all' && (!preferencesReady || !segmentsReady)}
              aria-pressed={tab === item.id}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              {'count' in item && <em className="num">{preferencesReady && segmentsReady ? item.count : '—'}</em>}
            </button>
          ))}
        </div>

        <MenuSelect
          className="rf-sel"
          label=""
          quiet
          align="start"
          ariaLabel="分析状态"
          value={status}
          onChange={(v) => setStatus(v as 'all' | ReferenceStatus)}
          options={statusOptions}
        />
        {moves.length > 0 && (
          <MenuSelect
            className="rf-sel"
            label=""
            quiet
            align="start"
            ariaLabel="运镜"
            value={move}
            onChange={setMove}
            options={moveOptions}
          />
        )}
        {!plain && (
          <button type="button" className="rf-clear" onClick={clearAll}>清除筛选</button>
        )}

        <div className="rf-tools-right">
          {importing && (
            <span className="rf-importing num" role="status">
              导入 {importing.done}/{importing.total} · {importing.name}
            </span>
          )}
          {!analysisGate.enabled && (
            <span className="rf-cap" title={analysisGate.reason}>
              <span className="dot" aria-hidden="true" />
              <span>{analysisGate.reason || '参考片解析未接入'}</span>
            </span>
          )}
        </div>
      </div>

      <main className="rf-scroll">
        {films.length === 0 ? (
          <EmptyState icon="search" title="没有符合条件的参考片"
            body="试试其他片名、标签或片段观察，也可以清除筛选查看全部参考片。"
            action={{ label: '清除筛选', onClick: clearAll }} />
        ) : (
          <div className="rf-films">
            {films.map(({ v, hits }) => {
              const filmSegs = segsByVideo.get(v.id) ?? []
              const [stKey, stLabel] = filmStatus(filmSegs)
              const hitSet = plain ? null : new Set(hits.map((s) => s.id))
              const seconds = v.durationMs / 1000
              return (
                <article key={v.id} className="rf-film" data-vid={v.id}>
                  <button
                    type="button"
                    className="rf-poster"
                    aria-label={`打开「${v.title}」`}
                    onClick={() => onOpenFilm(v.id)}
                  >
                    <ReferencePoster video={v} fallback={filmSegs[0] ? segStill(filmSegs[0].id) : undefined} />
                    {seconds > 0 && <span className="rf-dur num">{fmtClock(seconds)}</span>}
                  </button>

                  <div className="rf-b">
                    <div className="rf-h">
                      <h3 title={v.title}>{v.title}</h3>
                      <span className="rf-meta num">{seconds > 0 ? fmtDurText(seconds) : '时长未知'} · {v.source} · {segmentsReady ? filmSegs.length : '—'} 段</span>
                      <span className="rf-state" data-status={stKey}>
                        <span className="dot" data-s={stKey === 'analyzed' ? 'done' : stKey === 'partial' ? 'waiting' : undefined} aria-hidden="true" />
                        {segmentsReady ? stLabel : '片段暂未同步'}
                      </span>
                    </div>

                    {v.description && <p className="rf-d">{v.description}</p>}

                    {segmentsReady && <ReferenceStrip video={v} segments={filmSegs} hits={hitSet} favorites={favSet}
                      onOpenFilm={onOpenFilm} onOpenSegment={onOpenSegment} />}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>
    </div>
  )
}

/** 影片级状态（原型 filmStatus）：所有片段已分析 = 已分析，全部待分析 = 待分析，其余 = 部分分析。 */
function filmStatus(segs: LocalSegment[]): [ReferenceStatus | 'empty', string] {
  if (segs.length === 0) return ['empty', '还没有片段']
  if (segs.every((s) => s.status === 'analyzed')) return ['analyzed', STATUS_LABEL.analyzed]
  if (segs.every((s) => s.status === 'pending')) return ['pending', STATUS_LABEL.pending]
  return ['partial', STATUS_LABEL.partial]
}
