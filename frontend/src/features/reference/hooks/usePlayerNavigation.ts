import type * as React from 'react'
import { touchRecent, type ServerVideo, type LocalSegment } from '@/features/reference/services/referenceApiService'
import { segmentsOf } from '@/features/reference/model/refBrowse'
import { useEffect } from 'react'
import type { ReferenceSegment } from '@/features/reference/model/referenceLibrary'

export interface UsePlayerNavigationArgs {
  browseOpen: boolean
  collMenuOpen: boolean
  film: ServerVideo
  filmId: string
  filmSegments: ReferenceSegment[]
  hasVideo: boolean
  mediaError: string | null
  playing: boolean
  segmentByIdMap: Map<string, LocalSegment>
  segmentIndex: number
  segments: LocalSegment[]
  setCollMenuOpen: React.Dispatch<React.SetStateAction<boolean>>
  setFilmId: React.Dispatch<React.SetStateAction<string>>
  setPlaying: React.Dispatch<React.SetStateAction<boolean>>
  setPos: React.Dispatch<React.SetStateAction<number>>
  setSegmentId: React.Dispatch<React.SetStateAction<string>>
  videoRef: React.RefObject<HTMLVideoElement | null>
  videos: ServerVideo[]
  disabled?: boolean
}

/** 参考片库的片段播放与切换：选片、选片段、前后步进、播放暂停同步与键盘操作。 */
export function usePlayerNavigation({ browseOpen, collMenuOpen, film, filmId, filmSegments, hasVideo, mediaError, playing, segmentByIdMap, segmentIndex, segments, setCollMenuOpen, setFilmId, setPlaying, setPos, setSegmentId, videoRef, videos, disabled }: UsePlayerNavigationArgs) {
  const selectSegment = (id: string, seek = true) => {
    const seg = segmentByIdMap.get(id)
    if (!seg) return
    const nextFilm = videos.find((v) => v.id === seg.videoId)
    setPlaying(!!nextFilm?.fileUrl)
    if (seek && seg.videoId === filmId && videoRef.current) videoRef.current.currentTime = seg.start + 0.01
    if (seg.videoId !== filmId) setFilmId(seg.videoId)
    setSegmentId(id)
    if (seek) setPos(seg.start + 0.01)
    // 记一次浏览（服务端）；失败不打断用户。
    void touchRecent(id)
  }

  const selectFilm = (id: string) => {
    const first = segmentsOf(segments, id)[0]
    setPlaying(!!videos.find((v) => v.id === id)?.fileUrl)
    setFilmId(id)
    if (first) setSegmentId(first.id)
    setPos(0)
  }

  /* 只有本机真有文件（fileUrl 非空）的参考片才进可播放列表 ——
     没有文件的条目显示「仅静帧」，不假装能播。 */
  const playableFilms = videos.filter((v) => v.fileUrl && v.id !== mediaError)
  const advanceFilm = () => {
    // film 在数据到达前可能不存在（加载中会先返回上面的分支，但这里仍要防御）。
    if (playableFilms.length === 0 || !film) return
    const index = playableFilms.findIndex((v) => v.id === film.id)
    selectFilm(playableFilms[(index + 1) % playableFilms.length].id)
  }

  const stepSegment = (delta: number) => {
    const next = filmSegments[Math.min(filmSegments.length - 1, Math.max(0, segmentIndex + delta))]
    if (next) selectSegment(next.id)
  }

  /* 播放头由真实 video 的 currentTime 驱动；打开片库或离开页面时暂停解码。 */
  useEffect(() => {
    let active = true
    const syncPlayback = () => {
      const el = videoRef.current
      if (!el) return
      if (!disabled && playing && !browseOpen && !document.hidden && hasVideo) {
        void el.play().catch((error: unknown) => { if (active && el === videoRef.current && !(error instanceof DOMException && error.name === 'AbortError')) setPlaying(false) })
      } else el.pause()
    }
    syncPlayback()
    document.addEventListener('visibilitychange', syncPlayback)
    return () => { active = false; document.removeEventListener('visibilitychange', syncPlayback) }
  }, [disabled, playing, browseOpen, hasVideo, film?.id, videoRef, setPlaying])

  /** 只改本地播放位置（不写服务端），先暂停；范围夹在 0 ~ 视频时长 */
  const seekLocal = (sec: number) => {
    const total = (film?.durationMs ?? 0) / 1000
    const t = Math.round(Math.max(0, Math.min(total, sec)) * 10) / 10
    setPlaying(false)
    if (videoRef.current) videoRef.current.currentTime = t
    setPos(t)
  }

  /* 键盘：空格播放/暂停、←/→ 切片段、, / . 精细定位、[ / ] 片段起止、Esc 关集合菜单（输入框内不劫持）。 */
  useEffect(() => {
    if (disabled || browseOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !(e.target instanceof Element)) return
      const t = e.target
      /* 下拉菜单打开时方向键与 Esc 归菜单，不切片段、不顺手关掉片库 */
      if (t.closest('input, select, textarea, [contenteditable=true], [role="dialog"], [role="alertdialog"], [role="menu"], [role="slider"]')) return
      if (e.key === 'Escape') {
        if (collMenuOpen) setCollMenuOpen(false)
        return
      }
      if (t.closest('[role="tab"]') || (e.key === ' ' && t.closest('button, a[href], [role="button"]'))) return
      if (e.key === ' ' && hasVideo) {
        e.preventDefault()
        setPlaying((p) => !p)
      } else if (e.key === 'ArrowRight') stepSegment(1)
      else if (e.key === 'ArrowLeft') stepSegment(-1)
      else if (hasVideo && (e.code === 'Comma' || e.code === 'Period')) {
        /* 精细定位：, / . 退进 0.1 秒（Shift 1 秒），与时间轴把手同一步进。
           参考片没有帧率字段，不编帧号；先暂停，定位后画面停在目标位置 */
        e.preventDefault()
        seekLocal((videoRef.current?.currentTime ?? 0) + (e.code === 'Comma' ? -1 : 1) * (e.shiftKey ? 1 : 0.1))
      } else if (hasVideo && (e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        /* [ / ] 跳到当前片段起点 / 终点，复核首尾画面 */
        const seg = filmSegments[segmentIndex]
        if (!seg) return
        e.preventDefault()
        seekLocal(e.code === 'BracketLeft' ? seg.start : seg.end)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return { playableFilms, advanceFilm, stepSegment, selectFilm, selectSegment }
}
