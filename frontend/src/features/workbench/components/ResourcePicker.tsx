import { useSlidingIndicator } from '@/shared/hooks/useSlidingIndicator'
import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '@/shared/lib/errorMessage'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogDescription,
  DialogTitle,
} from '@/shared/ui/dialog'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/shared/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/shared/ui/toggle-group'
import { Button } from '@/shared/ui/button'
import { Input } from '@/shared/ui/input'
import { Badge } from '@/shared/ui/badge'
import { ScrollArea } from '@/shared/ui/scroll-area'
import { studioHttpApi } from '@/api'
import type { AgentReference } from '@/api/studioApi'

/**
 * 从资源库引用：把素材 / 参考片 / 特效交给 agent 时，顺手说清怎么用。
 *
 * 为什么必须在这里问用途：同一个素材，用户可能是要「放进画面」，
 * 也可能只是「参考它的风格」。只传一个 ID，agent 只能猜；
 * 猜错的结果是画面里出现了本不该出现的素材。参考片还要说清
 * 「看哪一段」与「借鉴什么、避开什么」，特效要说清「照着做」还是「只作参考」。
 *
 * 选完不会自动发送：只是把引用挂到这一轮的意见上，用户仍要写一句要求再提交。
 * 选资源不等于提要求，混在一起会让人不知道这轮到底让它干什么。
 */

/** 素材用途；与后端 ResourceContextBuilder 的取值一致。 */
const ASSET_PURPOSES = [
  { value: 'visual', label: '用作画面', hint: '应出现在成片里' },
  { value: 'reference', label: '仅参考风格', hint: '不要放进成片' },
  { value: 'audio', label: '用作音频', hint: '配乐或音效' },
  { value: 'information', label: '仅作资料', hint: '不要出现在画面' },
] as const

interface AssetRow { id: string; name: string; mimeType?: string; mediaType?: string; availability?: string; processingStatus?: string }
interface VideoRow { id: string; title: string; segmentCount?: number }
interface SegmentRow { id: string; videoId: string; index: number; startMs: number; endMs: number; observation?: string }
interface TechniqueRow { id: string; name: string; categoryLabel?: string; version?: string }

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
}

type PickerKind = 'asset' | 'reference' | 'technique'
interface PickerRequest { kind: PickerKind; search: string; cursors: string[] }
function firstPage(kind: PickerKind): PickerRequest { return { kind, search: '', cursors: [] } }
interface PickerPage {
  request: PickerRequest
  assets?: AssetRow[]
  videos?: VideoRow[]
  techniques?: TechniqueRow[]
  next?: string | null
  error?: string
}

/** 每次只读一页。翻页时保留上一页的高度，当前请求结束前禁止误选旧行。 */
function usePickerPage(open: boolean, request: PickerRequest) {
  const [page, setPage] = useState<PickerPage | null>(null)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    const { kind, cursors } = request
    const cursor = cursors.at(-1)
    const q = request.search.trim() || undefined
    const load = async (): Promise<PickerPage> => {
      const api = studioHttpApi()
      const limit = 40
      if (kind === 'reference') {
        const result = await api.library.referenceVideos.listVideos({ cursor, limit, q }, { signal })
        const next = result.nextCursor
        if (next && cursors.includes(next)) throw new Error('资源分页异常，请重新打开资源库。')
        return { request, videos: result.items as unknown as VideoRow[], next }
      }
      const result = kind === 'asset'
        ? await api.assets.list({ cursor, limit, q }, { signal })
        : await api.library.fx.listTechniques({ cursor, limit, q }, { signal })
      const next = result.nextCursor
      if (next && cursors.includes(next)) throw new Error('资源分页异常，请重新打开资源库。')
      return kind === 'asset'
        ? { request, assets: result.items as AssetRow[], next }
        : { request, techniques: result.items as TechniqueRow[], next }
    }
    const run = () => {
      void load().then(data => { if (!signal.aborted) setPage(data) })
        .catch(cause => {
          if (!signal.aborted) setPage({ request, error: errorMessage(cause, '暂时无法读取资源，请检查本机服务后重试。') })
        })
    }
    const debounce = q && !cursor ? window.setTimeout(run, 180) : null
    if (!debounce) run()
    return () => {
      if (debounce) window.clearTimeout(debounce)
      controller.abort()
    }
  }, [request, open])
  return page?.request.kind === request.kind ? page : null
}

const MEDIA = {
  image: { icon: SemIcons.image, label: '图片' },
  video: { icon: SemIcons.film, label: '视频' },
  audio: { icon: SemIcons.audio, label: '音频' },
  font: { icon: SemIcons.text, label: '字体' },
  doc: { icon: SemIcons.file, label: '文档' },
}

function assetUnavailable(asset: AssetRow) {
  if (asset.availability === 'disabled') return '已停用'
  if (asset.availability === 'deprecated') return '已弃用'
  if (asset.processingStatus === 'failed') return '处理失败'
  if (asset.processingStatus && asset.processingStatus !== 'ready') return '处理中'
  return null
}

export function ResourcePicker({
  open,
  onOpenChange,
  onAdd,
}: {
  open: boolean
  onOpenChange: (next: boolean) => void
  /** 用户确认一项资源后回调；调用方负责去重与挂到引用列表 */
  onAdd: (ref: AgentReference) => void
}) {
  const [request, setRequest] = useState(() => firstPage('asset'))
  const { kind, cursors, search } = request
  const tabsRef = useSlidingIndicator({ activeKey: kind })
  const assetRows = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const [activeVideo, setActiveVideo] = useState('')
  const [segmentPage, setSegmentPage] = useState<{ request: PickerRequest; videoId: string; items: SegmentRow[]; error?: string } | null>(null)
  const page = usePickerPage(open, request)
  const loading = page?.request !== request
  const assets = page?.assets ?? []
  const videos = page?.videos
  const videosRef = useSlidingIndicator({ activeKey: activeVideo, deps: [videos] })
  const techniques = page?.techniques ?? []
  const selected = segmentPage?.videoId === activeVideo && segmentPage.request === request ? segmentPage : null
  const segments = selected?.items ?? []
  const segmentsLoading = Boolean(activeVideo && !selected)
  const error = loading ? null : page?.error || selected?.error
  const retry = () => setRequest(prev => ({ ...prev }))
  const find = (value: string) => setRequest({ kind, search: value, cursors: [] })
  useEffect(() => {
    if (!loading) assetRows.current?.closest('[data-slot="scroll-area-viewport"]')?.scrollTo(0, 0)
  }, [loading, page])

  /* 素材用途与说明 */
  const [purpose, setPurpose] = useState<'visual' | 'reference' | 'audio' | 'information'>('visual')
  const purposeRef = useSlidingIndicator({ activeKey: purpose })
  const [note, setNote] = useState('')
  /* 参考片：借鉴什么 / 避开什么 */
  const [wants, setWants] = useState('')
  /* 默认留空而不是预填一句「不要使用原片的画面」：预填后用户再输一句就成了两句拼接，
     上下文里会重复。后端在没有 avoid 时也会自己写明「不要直接使用它的画面」。 */
  const [avoid, setAvoid] = useState('')
  /* 特效：照着做还是只作参考 */
  const [fxIntent, setFxIntent] = useState<'apply' | 'reference'>('reference')
  const intentRef = useSlidingIndicator({ activeKey: fxIntent })

  // 视频切换后仅使用当前请求的片段，避免短暂出现另一条视频的可点击片段。
  useEffect(() => {
    if (!activeVideo || !open || kind !== 'reference') return
    const controller = new AbortController()
    const { signal } = controller
    void studioHttpApi().library.reference.listSegments({ videoId: activeVideo }, { signal })
      .then((rows) => {
        if (!signal.aborted) setSegmentPage({ request, videoId: activeVideo, items: rows })
      })
      .catch(cause => {
        if (!signal.aborted) setSegmentPage({ request, videoId: activeVideo, items: [],
          error: errorMessage(cause, '暂时无法读取片段，请稍后重试。') })
      })
    return () => { controller.abort() }
  }, [activeVideo, open, request, kind])

  const videoTitle = useMemo(
    () => videos?.find((v) => v.id === activeVideo)?.title ?? '',
    [videos, activeVideo],
  )
  const pageControls = (cursors.length || page?.next || loading) ? (
    <div role="group" aria-label="资源分页" className="wb-resource-pager">
      <Button type="button" size="sm" variant="ghost" disabled={!cursors.length || loading}
        onClick={() => {
          if (kind === 'reference') setActiveVideo('')
          setRequest({ ...request, cursors: cursors.slice(0, -1) })
        }}><UiIcon icon={SemIcons.chevronLeft} size="xs" />上一页</Button>
      <span className="t-meta num" role="status">{loading ? '正在读取…' : '第 ' + (cursors.length + 1) + ' 页'}</span>
      <Button type="button" size="sm" variant="ghost" disabled={!page?.next || loading || !!error}
        onClick={() => {
          if (!page?.next) return
          if (kind === 'reference') setActiveVideo('')
          setRequest({ ...request, cursors: [...cursors, page.next] })
        }}>下一页<UiIcon icon={SemIcons.chevronRight} size="xs" /></Button>
    </div>
  ) : null

  const close = () => {
    setActiveVideo('')
    setRequest(firstPage(kind))
    onOpenChange(false)
  }
  return (
    <Dialog open={open} onOpenChange={next => next ? onOpenChange(true) : close()}>
      {/* 200% 缩放 / 矮视口：弹窗整体是弹性列，高度封顶在视口内；列表区 min-h-0 flex-1 自己滚动，
          用途 / 说明输入框与底部操作不会被挤出屏幕。列表同时保留 max-h，正常缩放下不无限拉高 */}
      <DialogContent className="wb-resource-picker max-w-2xl max-h-[calc(100dvh-2rem)] overflow-hidden flex flex-col"
        onEscapeKeyDown={event => {
          if (event.isComposing) { event.preventDefault(); return }
          if (search && document.activeElement === searchInput.current) {
            event.preventDefault()
            find('')
          }
        }}>
        <DialogHeader className="wb-resource-header">
          <DialogTitle className="t-head">从资源库引用</DialogTitle>
          <DialogDescription className="wb-resource-subtitle">选中的资源会附到本轮草稿，发送时一并交给 AI。</DialogDescription>
        </DialogHeader>

        {error && <NoticeBanner tone="error" title="资源读取失败" body={error}
          action={{ label: '重试', icon: 'refresh', onClick: retry }} />}

        <Tabs value={kind} onValueChange={(v) => { setRequest(firstPage(v as PickerKind)); setActiveVideo('') }} className="min-h-0 flex-1 flex flex-col">
          <TabsList ref={tabsRef} className="shrink-0 fm-slide fm-slide-track">
            <span className="fm-slide-thumb" aria-hidden="true" />
            <TabsTrigger value="asset"><UiIcon icon={SemIcons.image} size="sm" /> 素材</TabsTrigger>
            <TabsTrigger value="reference"><UiIcon icon={SemIcons.film} size="sm" /> 参考片</TabsTrigger>
            <TabsTrigger value="technique"><UiIcon icon={SemIcons.star} size="sm" /> 特效</TabsTrigger>
          </TabsList>

          {/* 素材：先选用途，再选素材 */}
          <TabsContent value="asset" className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
            <div className="wb-resource-section shrink-0">
              <div className="wb-resource-label-row">
                <span className="wb-resource-label">引用用途</span>
                <span className="wb-resource-hint">{ASSET_PURPOSES.find(item => item.value === purpose)?.hint}</span>
              </div>
              <ToggleGroup ref={purposeRef} aria-label="用途" className="wb-resource-uses fm-slide fm-slide-track" type="single" value={purpose} onValueChange={(v) => v && setPurpose(v as typeof purpose)}>
                <span className="fm-slide-thumb" aria-hidden="true" />
                {ASSET_PURPOSES.map((p) => (
                  <ToggleGroupItem key={p.value} value={p.value} title={p.hint}>
                    <UiIcon icon={SemIcons.check} size="xs" />{p.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <div className="wb-resource-filters shrink-0">
              <div className="wb-resource-search">
                <UiIcon icon={SemIcons.search} size="sm" />
                <Input ref={searchInput} type="search" aria-label="搜索素材" placeholder="搜索素材名称或标签" value={search}
                  onChange={event => find(event.target.value)} />
              </div>
              <Input className="wb-resource-note" aria-label="补充说明" placeholder="补充说明（可选）" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <ScrollArea className="min-h-0 flex-1 max-h-64">
              <div ref={assetRows} className="wb-resource-rows" aria-busy={loading}>
                {loading && assets.length === 0 && <PickerRowsSkeleton rows={4} label="正在读取素材" />}
                {!loading && !error && assets.length === 0 && (
                  <div className="wb-resource-empty">
                    <span className="wb-resource-empty-ico" aria-hidden="true"><UiIcon icon={search.trim() ? SemIcons.search : SemIcons.library} size="md" /></span>
                    <p>{search.trim() ? '没有匹配的素材' : '素材库还没有内容'}</p>
                    <span>{search.trim() ? '换个关键词试试，或清空搜索查看全部。' : '可在「资源库」上传图片、视频或音频，或直接点「+」上传本地文件。'}</span>
                  </div>
                )}
                {assets.map((a) => {
                  const unavailable = assetUnavailable(a)
                  const media = MEDIA[a.mediaType as keyof typeof MEDIA] ?? MEDIA.doc
                  return (
                    <Button key={a.id} disabled={loading || !!error || !!unavailable} data-unavailable={!!unavailable} variant="ghost" className="wb-resource-row"
                      title={a.name}
                      onClick={() => {
                        onAdd({
                          id: `asset:${a.id}`,
                          role: 'context',
                          kind: 'asset',
                          assetId: a.id,
                          purpose,
                          ...(note.trim() ? { note: note.trim() } : {}),
                          label: a.name,
                        })
                        close()
                      }}>
                      <span className="wb-resource-type"><UiIcon icon={media.icon} size="sm" /></span>
                      <span className="wb-resource-title">{a.name}</span>
                      <span className="wb-resource-meta">{unavailable ?? media.label}</span>
                      {!unavailable && <UiIcon icon={SemIcons.plus} size="sm" />}
                    </Button>
                  )
                })}
              </div>
            </ScrollArea>
            {pageControls}
          </TabsContent>

          {/* 参考片：先选片，再选段 */}
          <TabsContent value="reference" className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
            <div className="wb-resource-filters shrink-0">
              <div className="wb-resource-search">
                <UiIcon icon={SemIcons.search} size="sm" />
                <Input type="search" aria-label="搜索参考片" placeholder="搜索参考片名称或标签" value={search}
                  onChange={(event) => { setActiveVideo(''); find(event.target.value) }} />
              </div>
            </div>
            <ScrollArea className="min-h-0 flex-1 max-h-40">
              <div ref={videosRef} className="wb-resource-videos fm-slide flex flex-col gap-1 p-1.5">
                <span className="fm-slide-thumb" aria-hidden="true" />
                {loading && !videos?.length && <PickerRowsSkeleton rows={3} lines={1} label="正在读取参考片" />}
                {!loading && !error && !videos?.length && (
                  <div className="wb-resource-empty">
                    <span className="wb-resource-empty-ico" aria-hidden="true"><UiIcon icon={search.trim() ? SemIcons.search : SemIcons.film} size="md" /></span>
                    <p>{search.trim() ? '没有匹配的参考片' : '参考片库还没有内容'}</p>
                    <span>{search.trim() ? '换个关键词试试，或清空搜索查看全部。' : '在「资源库 → 参考片」导入样片并切片后，可在这里按段引用。'}</span>
                  </div>
                )}
                {videos?.map((v) => (
                  <Button key={v.id} aria-pressed={activeVideo === v.id} disabled={loading} variant="ghost"
                    className="h-auto justify-between px-2 py-2" onClick={() => setActiveVideo(v.id)}>
                    <span className="t-body max-w-full truncate">{v.title}</span>
                    <Badge variant="outline">{v.segmentCount ?? 0} 段</Badge>
                  </Button>
                ))}
              </div>
            </ScrollArea>
            {pageControls}

            {activeVideo && (
              <>
                <span className="t-meta shrink-0">要看哪一段</span>
                <ScrollArea className="min-h-0 flex-1 max-h-40">
                  <div className="flex flex-col gap-1 pr-3">
                    {segmentsLoading && segments.length === 0 && <PickerRowsSkeleton rows={3} label="正在读取片段" />}
                    {!segmentsLoading && !error && segments.length === 0 && (
                      <p className="t-meta text-muted-foreground">这条参考片还没有切片段，请先在参考片库切出一段。</p>
                    )}
                    {segments.map((s) => (
                      <Button key={s.id} disabled={loading || segmentsLoading || s.videoId !== activeVideo || !!error} variant="ghost" className="h-auto justify-between px-2 py-2"
                        onClick={() => {
                          onAdd({
                            id: `reference:${s.id}`,
                            role: 'context',
                            kind: 'reference',
                            segmentId: s.id,
                            videoId: s.videoId,
                            startMs: s.startMs,
                            endMs: s.endMs,
                            ...(wants.trim() ? { wants: wants.trim() } : {}),
                            ...(avoid.trim() ? { avoid: avoid.trim() } : {}),
                            label: `${videoTitle} · 第 ${s.index + 1} 段`,
                          })
                          close()
                        }}>
                        <span className="flex min-w-0 flex-col items-start">
                          <span className="t-body num">第 {s.index + 1} 段 · {seconds(s.startMs)}–{seconds(s.endMs)}</span>
                          {s.observation && <span className="t-dim truncate text-muted-foreground">{s.observation.slice(0, 40)}…</span>}
                        </span>
                        <UiIcon icon={SemIcons.plus} className="size-3.5 shrink-0" />
                      </Button>
                    ))}
                  </div>
                </ScrollArea>
              </>
            )}

            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="t-meta">借鉴什么</span>
              <Input placeholder="例如：运镜节奏、转场方式" value={wants} onChange={(e) => setWants(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="t-meta">要避开什么</span>
              <Input placeholder="例如：不要使用原片画面" value={avoid} onChange={(e) => setAvoid(e.target.value)} />
            </div>
          </TabsContent>

          {/* 特效：照着做 or 只作参考 */}
          <TabsContent value="technique" className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="t-meta">用法</span>
              <ToggleGroup ref={intentRef} className="fm-slide fm-slide-track" type="single" value={fxIntent} onValueChange={(v) => v && setFxIntent(v as typeof fxIntent)}>
                <span className="fm-slide-thumb" aria-hidden="true" />
                <ToggleGroupItem value="reference" className="h-auto flex-col items-start gap-0 px-3 py-1.5">
                  <span className="t-body">只作技法参考</span>
                  <span className="t-dim text-muted-foreground">不要求完全照做</span>
                </ToggleGroupItem>
                <ToggleGroupItem value="apply" className="h-auto flex-col items-start gap-0 px-3 py-1.5">
                  <span className="t-body">按这种技法实现</span>
                  <span className="t-dim text-muted-foreground">画面要真的做出来</span>
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
            <ScrollArea className="min-h-0 flex-1 max-h-64">
              <div className="flex flex-col gap-1 p-1.5">
                {loading && techniques.length === 0 && <PickerRowsSkeleton rows={4} label="正在读取特效" />}
                {!loading && !error && techniques.length === 0 && (
                  <div className="wb-resource-empty">
                    <span className="wb-resource-empty-ico" aria-hidden="true"><UiIcon icon={SemIcons.star} size="md" /></span>
                    <p>特效库还没有内容</p>
                    <span>可在「资源库 → 特效库」导入或浏览可用特效技法。</span>
                  </div>
                )}
                {techniques.map((t) => (
                  <Button key={t.id} disabled={loading || !!error} variant="ghost" className="h-auto justify-between px-2 py-2"
                    onClick={() => {
                      onAdd({
                        id: `technique:${t.id}`,
                        role: 'context',
                        kind: 'technique',
                        techniqueId: t.id,
                        ...(t.version ? { version: t.version, techniqueVersion: t.version } : {}),
                        intent: fxIntent,
                        label: t.name,
                      })
                      close()
                    }}>
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="t-body max-w-full truncate">{t.name}</span>
                      <span className="t-dim text-muted-foreground">{t.categoryLabel ?? ''}</span>
                    </span>
                    <UiIcon icon={SemIcons.plus} className="size-3.5 shrink-0" />
                  </Button>
                ))}
              </div>
            </ScrollArea>
            {pageControls}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 资源列表的行骨架：直接用与真实行相同的 ghost Button（h-auto px-2 py-2）和 t-body / t-dim 两行，
 * 行高由同字号的文字行撑起（色块 inline-block + 零宽空格），列表读完不跳。
 */
function PickerRowsSkeleton({ rows, lines = 2, label }: { rows: number; lines?: 1 | 2; label: string }) {
  const bar = (width: string) => (
    <><span className="fm-skeleton-line" style={{ display: 'inline-block', verticalAlign: 'middle', width, height: '0.7em' }} />{'​'}</>
  )
  return (
    <div className="flex flex-col gap-1" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <Button key={i} type="button" variant="ghost" tabIndex={-1} aria-hidden="true"
          className="pointer-events-none h-auto justify-between px-2 py-2">
          <span className="flex min-w-0 flex-1 flex-col items-start">
            <span className="t-body w-full text-left">{bar(`${[62, 48, 56, 40][i % 4]}%`)}</span>
            {lines === 2 && <span className="t-dim w-full text-left">{bar('28%')}</span>}
          </span>
        </Button>
      ))}
    </div>
  )
}
