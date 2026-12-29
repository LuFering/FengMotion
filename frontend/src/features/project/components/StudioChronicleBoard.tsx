import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/shared/ui/button'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import { formatClock } from '@/shared/lib/time'
import type { ChronicleRange, ChronicleSummary, HeatmapCell } from '../model/studioChronicle'

type BoardTab = 'matrix' | 'breakdown'

const RANGE_OPTIONS: { value: ChronicleRange; label: string }[] = [
  { value: 90, label: '近 90 天' },
  { value: 30, label: '30 天' },
  { value: 7, label: '7 天' },
]

function formatCellDetail(cell: HeatmapCell): string {
  if (cell.count === 0) return `${cell.dayLabel} · 无制作记录`
  const names = cell.projects
    .slice(0, 2)
    .map((entry) => `《${entry.project.name}》`)
    .join('、')
  const more = cell.projects.length > 2 ? ` 等 ${cell.projects.length} 部` : ''
  const rendered = cell.renderedCount > 0 ? ` · 出片 ${cell.renderedCount} 版` : ''
  return `${cell.dayLabel} · ${cell.count} 轮迭代 · ${names}${more}${rendered}`
}

export function StudioChronicleBoard({
  summary,
  range,
  onRangeChange,
  onOpenProject,
  projectTotal,
  loading = false,
}: {
  summary: ChronicleSummary
  range: ChronicleRange
  onRangeChange: (next: ChronicleRange) => void
  onOpenProject: (id: string) => void
  projectTotal: number
  loading?: boolean
}) {
  const [tab, setTab] = useState<BoardTab>('matrix')
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [pinnedKey, setPinnedKey] = useState<string | null>(null)

  const tabsRef = useSlidingIndicator({ activeKey: tab })
  const rangeRef = useSlidingIndicator({ activeKey: range })
  const matrixRef = useRef<HTMLDivElement>(null)
  const allCells = summary.weeks.flat()
  const [cursor, setCursor] = useState<string | null>(null)
  const tabStop = allCells.find(cell => cell.key === cursor && !cell.isFuture)
    ?? allCells.find(cell => cell.isToday) ?? allCells.find(cell => !cell.isFuture)

  function navigateDates(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const grid = event.currentTarget
    const dates = Array.from(grid.querySelectorAll<HTMLButtonElement>('.pj-cell:enabled'))
    const index = dates.findIndex(date => date === event.target)
    if (index < 0) return
    // 每列是一周，日期按列从周一排至周日。
    const day = index % 7
    let next = index
    switch (event.key) {
      case 'ArrowLeft': next -= 7; break
      case 'ArrowRight': next += 7; break
      case 'ArrowUp': if (day > 0) next--; break
      case 'ArrowDown': if (day < 6) next++; break
      case 'Home': next -= day; break
      case 'End': next = Math.min(index + 6 - day, dates.length - 1); break
      case 'Escape':
        if (!pinnedKey) return
        setPinnedKey(null)
        event.stopPropagation()
        break
      default: return
    }
    event.preventDefault()
    dates[next]?.focus()
  }
  const activeCell = allCells.find((c) => c.key === (pinnedKey ?? hoveredKey)) ?? null
  const pinnedCell = pinnedKey ? (allCells.find((c) => c.key === pinnedKey) ?? null) : null

  const totalCount = Math.max(1, projectTotal)
  const donePct = (summary.renderedProjectCount / totalCount) * 100
  const editPct = (summary.editingProjectCount / totalCount) * 100
  const draftPct = (summary.draftProjectCount / totalCount) * 100

  const { circadian, aspects } = summary

  return (
    <section className="pj-board" aria-label="创作时间汇总" aria-busy={loading}>
      {/* 顶栏分段控制 */}
      <div className="pj-board-bar">
        <div ref={tabsRef} className="pj-seg fm-slide fm-slide-track" role="group" aria-label="汇总视角">
          <span className="fm-slide-thumb" aria-hidden="true" />
          <button
            type="button"
            className="pj-seg-btn"
            aria-pressed={tab === 'matrix'}
            onClick={() => setTab('matrix')}
          >
            创作光场
          </button>
          <button
            type="button"
            className="pj-seg-btn"
            aria-pressed={tab === 'breakdown'}
            onClick={() => { setTab('breakdown'); setPinnedKey(null); setHoveredKey(null) }}
          >
            画幅与阶段
          </button>
        </div>

        <div ref={rangeRef} className="pj-seg fm-slide fm-slide-track" role="group" aria-label="时间范围">
          <span className="fm-slide-thumb" aria-hidden="true" />
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className="pj-seg-btn"
              aria-pressed={range === opt.value}
              onClick={() => {
                setPinnedKey(null)
                onRangeChange(opt.value)
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 四项轻盈呼吸指标带 */}
      <div className="pj-metrics" role="list" aria-label="创作摘要指标">
        <div className="pj-metric" role="listitem">
          <span className="pj-metric-label">活跃天数</span>
          <strong className="pj-metric-val">
            <span>{loading ? '—' : summary.activeDays}</span>
            <small>天</small>
          </strong>
        </div>
        <div className="pj-metric" role="listitem">
          <span className="pj-metric-label">制作迭代</span>
          <strong className="pj-metric-val">
            <span>{loading ? '—' : summary.totalRuns}</span>
            <small>轮</small>
          </strong>
        </div>
        <div className="pj-metric" role="listitem">
          <span className="pj-metric-label">项目总时长</span>
          <strong className="pj-metric-val">
            <span>{summary.totalDurationSeconds > 0 ? formatClock(summary.totalDurationSeconds) : '—'}</span>
          </strong>
        </div>
        <div className="pj-metric" role="listitem">
          <span className="pj-metric-label">已定稿 / 总计</span>
          <strong className="pj-metric-val">
            <span>{summary.renderedProjectCount}</span>
            <small>/ {projectTotal} 部</small>
          </strong>
        </div>
      </div>

      {/* 主仪器双栏：左 16:11 电影帧格热力（或画幅阶段）| 右 24h 片场生物钟 */}
      <div className="pj-instrument" inert={loading}>
        <div className="pj-instrument-main">
          {tab === 'matrix' ? (
            <div className="pj-matrix-wrap">
              <div className="pj-matrix-head">
                <span>近 16 周</span>
                <div className="pj-legend" aria-hidden="true">
                  <span>少</span>
                  {[0, 1, 2, 3].map(level => <i key={level} className="pj-legend-cell" data-lv={level} />)}
                  <span>多</span>
                  <i className="pj-legend-cell" data-lv="4" />
                  <span>出片</span>
                </div>
              </div>
              <div className="pj-matrix-body">
                <div className="pj-weekdays" aria-hidden="true">
                  <span>一</span>
                  <span />
                  <span>三</span>
                  <span />
                  <span>五</span>
                  <span />
                  <span>日</span>
                </div>
                <div
                  className="pj-matrix-grid"
                  ref={matrixRef}
                  role="group"
                  aria-label="近 16 周创作热力光场"
                  onKeyDown={navigateDates}
                  onMouseLeave={() => setHoveredKey(null)}
                >
                  {summary.weeks.map((week, colIdx) => (
                    <div key={colIdx} className="pj-matrix-col">
                      {week.map((cell) => {
                        const isPinned = pinnedKey === cell.key
                        return (
                          <button
                            key={cell.key}
                            type="button"
                            className="pj-cell"
                            data-lv={cell.level}
                            data-rendered={cell.renderedCount > 0 || undefined}
                            data-outside={(!cell.inRange && !cell.isFuture) || undefined}
                            data-future={cell.isFuture || undefined}
                            data-today={cell.isToday || undefined}
                            data-pinned={isPinned || undefined}
                            disabled={cell.isFuture}
                            tabIndex={cell === tabStop ? 0 : -1}
                            aria-current={cell.isToday ? 'date' : undefined}
                            aria-label={formatCellDetail(cell)}
                            aria-pressed={isPinned}
                            onMouseEnter={() => setHoveredKey(cell.key)}
                            onFocus={() => { setCursor(cell.key); setHoveredKey(cell.key) }}
                            onBlur={() => setHoveredKey((prev) => (prev === cell.key ? null : prev))}
                            onClick={() => setPinnedKey((prev) => (prev === cell.key ? null : cell.key))}
                          />
                        )
                      })}
                    </div>
                  ))}
                </div>
              </div>

              <div className="pj-matrix-meta">
                <div className="pj-months" aria-hidden="true">
                  {summary.monthMarks.map((mark) => (
                    <span key={`${mark.col}-${mark.label}`} data-end={mark.col === summary.weeks.length - 1 || undefined} style={{ gridColumnStart: mark.col + 1 }}>
                      {mark.label}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="pj-breakdown">
              <div className="pj-dist-track" aria-hidden="true">
                {donePct > 0 && <span className="pj-dist-seg" data-tone="done" style={{ width: `${donePct}%` }} />}
                {editPct > 0 && <span className="pj-dist-seg" data-tone="edit" style={{ width: `${editPct}%` }} />}
                {draftPct > 0 && <span className="pj-dist-seg" data-tone="draft" style={{ width: `${draftPct}%` }} />}
              </div>

              <div className="pj-dist-grid">
                <div className="pj-dist-item">
                  <span className="pj-dist-name">
                    <i className="pj-dist-swatch" data-tone="done" />
                    已定稿成片
                  </span>
                  <strong className="pj-dist-num">{summary.renderedProjectCount}</strong>
                </div>
                <div className="pj-dist-item">
                  <span className="pj-dist-name">
                    <i className="pj-dist-swatch" data-tone="edit" />
                    制作打磨中
                  </span>
                  <strong className="pj-dist-num">{summary.editingProjectCount}</strong>
                </div>
                <div className="pj-dist-item">
                  <span className="pj-dist-name">
                    <i className="pj-dist-swatch" data-tone="draft" />
                    构思与草稿
                  </span>
                  <strong className="pj-dist-num">{summary.draftProjectCount}</strong>
                </div>
              </div>

              <div className="pj-ratio-row">
                <span className="pj-ratio-label">工程画幅</span>
                <div className="pj-ratio-chips">
                  <span className="pj-ratio-chip">
                    <i className="pj-ratio-frame pj-ratio-frame--wide" aria-hidden="true" />
                    横屏 · {aspects.widescreen}
                  </span>
                  <span className="pj-ratio-chip">
                    <i className="pj-ratio-frame pj-ratio-frame--tall" aria-hidden="true" />
                    竖屏 · {aspects.portrait}
                  </span>
                  <span className="pj-ratio-chip">
                    <i className="pj-ratio-frame pj-ratio-frame--sq" aria-hidden="true" />
                    方形 · {aspects.square}
                  </span>
                  {aspects.unknown > 0 && <span className="pj-ratio-chip">待确认 · {aspects.unknown}</span>}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 右侧：24h 片场生物钟（真实制作时段指纹） */}
        <div className="pj-circadian" aria-label="24 小时片场生物钟">
          <div className="pj-circadian-head">
            <span>片场生物钟</span>
            <span className="pj-mono-dim">近 {range} 天</span>
          </div>

          <div className="pj-clock-bars" aria-hidden="true">
            {circadian.hours.map((count, hour) => {
              const pct =
                circadian.enoughData && circadian.maxCount > 0
                  ? Math.max(10, Math.round((count / circadian.maxCount) * 100))
                  : 12
              const tier =
                !circadian.enoughData || count === 0
                  ? 'idle'
                  : count >= circadian.maxCount * 0.72
                    ? 'high'
                    : count >= circadian.maxCount * 0.36
                      ? 'mid'
                      : 'low'
              return (
                <span
                  key={hour}
                  className="pj-clock-bar"
                  data-tier={tier}
                  style={{ height: `${pct}%` }}
                  title={`${String(hour).padStart(2, '0')}:00 · ${count} 轮`}
                />
              )
            })}
          </div>

          <div className="pj-clock-axis" aria-hidden="true">
            <span>00h</span>
            <span>06h</span>
            <span>12h</span>
            <span>18h</span>
            <span>24h</span>
          </div>

          <div className="pj-persona">
            <strong className="pj-persona-title">{circadian.personaTitle}</strong>
            <span className="pj-persona-hint">{circadian.personaHint}</span>
          </div>
        </div>
      </div>

      <div className="pj-board-foot" inert={loading} data-pinned={pinnedCell ? true : undefined}>
        <span className="pj-foot-copy">
          {pinnedCell ? <><UiIcon icon={SemIcons.pin} size="xs" />{pinnedCell.dayLabel} · {pinnedCell.count} 轮制作 · {pinnedCell.projects.length} 部作品</>
            : activeCell ? formatCellDetail(activeCell) : tab === 'matrix' ? summary.scaleFootnote : '画幅和阶段统计包括全部项目'}
        </span>
        {pinnedCell ? (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="取消日期选中"
              onClick={() => {
                setPinnedKey(null)
                matrixRef.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus()
              }}
            >
              <UiIcon icon={SemIcons.close} size="xs" />
            </Button>
            {pinnedCell.projects.length > 0 && (
              <div className="pj-pin-links">
                {pinnedCell.projects.map((entry) => (
                  <Button
                    key={entry.project.id}
                    variant="outline"
                    size="xs"
                    className="pj-pin-btn"
                    title={entry.project.name}
                    onClick={() => onOpenProject(entry.project.id)}
                  >
                    <span>{entry.project.name}</span>
                    <small>{entry.count} 轮{entry.rendered && ' · 出片'}</small>
                    <UiIcon icon={SemIcons.forward} size="xs" />
                  </Button>
                ))}
              </div>
            )}
          </>
        ) : (
          <span className="pj-foot-note">
            {summary.partialHistory ? '部分项目历史未完整读取' : '仅统计本机制作记录'}
          </span>
        )}
      </div>
    </section>
  )
}
