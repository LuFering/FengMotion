import { NoticeBanner } from '@/shared/components/fm/NoticeBanner'
import { useEffect, useMemo, useState } from 'react'
import { UiIcon, SemIcons } from '@/shared/icons/UiIcon'
import {
  Dialog,
  DialogContent,
  DialogHeader,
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

interface AssetRow { id: string; name: string; mimeType?: string; mediaType?: string }
interface VideoRow { id: string; title: string; segmentCount?: number }
interface SegmentRow { id: string; videoId: string; index: number; startMs: number; endMs: number; observation?: string }
interface TechniqueRow { id: string; name: string; categoryLabel?: string }

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`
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
  const [kind, setKind] = useState<'asset' | 'reference' | 'technique'>('asset')
  const [assets, setAssets] = useState<AssetRow[]>([])
  const [videos, setVideos] = useState<VideoRow[]>([])
  const [techniques, setTechniques] = useState<TechniqueRow[]>([])
  const [segments, setSegments] = useState<SegmentRow[]>([])
  const [activeVideo, setActiveVideo] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [segmentsLoading, setSegmentsLoading] = useState(false)

  /* 素材用途与说明 */
  const [purpose, setPurpose] = useState<'visual' | 'reference' | 'audio' | 'information'>('visual')
  const [note, setNote] = useState('')
  /* 参考片：借鉴什么 / 避开什么 */
  const [wants, setWants] = useState('')
  /* 默认留空而不是预填一句「不要使用原片的画面」：预填后用户再输一句就成了两句拼接，
     上下文里会重复。后端在没有 avoid 时也会自己写明「不要直接使用它的画面」。 */
  const [avoid, setAvoid] = useState('')
  /* 特效：照着做还是只作参考 */
  const [fxIntent, setFxIntent] = useState<'apply' | 'reference'>('reference')

  const api = studioHttpApi()

  useEffect(() => {
    if (!open) return
    let active = true
    setError('')
    setLoading(true)
    const load = async () => {
      try {
        if (kind === 'reference') {
          const list = await api.library.reference.listVideos()
          if (active) setVideos(list as VideoRow[])
        } else {
          let cursor: string | undefined
          const rows: (AssetRow | TechniqueRow)[] = []
          const cursors = new Set<string>()
          do {
            const page = kind === 'asset'
              ? await api.assets.list({ limit: 100, cursor })
              : await api.library.fx.listTechniques({ limit: 100, cursor })
            if (!active) return
            rows.push(...page.items)
            cursor = page.nextCursor ?? undefined
            if (cursor && cursors.has(cursor)) throw new Error('资源分页异常，请重新打开后再试')
            if (cursor) cursors.add(cursor)
          } while (cursor)
          if (active && kind === 'asset') setAssets(rows as AssetRow[])
          if (active && kind === 'technique') setTechniques(rows as TechniqueRow[])
        }
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [kind, open, api])

  /* 选中视频后再读它的片段：只有片段能表达「哪一段」 */
  useEffect(() => {
    setSegments([])
    if (!activeVideo || !open) { setSegmentsLoading(false); return }
    let active = true
    setError('')
    setSegmentsLoading(true)
    void api.library.reference.listSegments({ videoId: activeVideo })
      .then((rows) => { if (active) setSegments(rows as SegmentRow[]) })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)) })
      .finally(() => { if (active) setSegmentsLoading(false) })
    return () => { active = false }
  }, [activeVideo, open, api])

  const videoTitle = useMemo(
    () => videos.find((v) => v.id === activeVideo)?.title ?? '',
    [videos, activeVideo],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 200% 缩放 / 矮视口：弹窗整体是弹性列，高度封顶在视口内；列表区 min-h-0 flex-1 自己滚动，
          用途 / 说明输入框与底部操作不会被挤出屏幕。列表同时保留 max-h，正常缩放下不无限拉高 */}
      <DialogContent className="max-w-2xl max-h-[calc(100dvh-2rem)] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="t-head">从资源库引用</DialogTitle>
        </DialogHeader>

        {error && <NoticeBanner tone="error" title="资源读取失败" body={error} />}
        {/* 列表空着时由各列表自己画行骨架；这行提示只在「已有内容、正在刷新」时出现 */}
        {(loading || segmentsLoading) && (kind === 'asset' ? assets.length > 0 : kind === 'technique' ? techniques.length > 0 : videos.length > 0 && !(segmentsLoading && segments.length === 0)) && (
          <p role="status" className="t-meta text-muted-foreground shrink-0">正在读取资源…</p>
        )}

        <Tabs value={kind} onValueChange={(v) => { setKind(v as typeof kind); setActiveVideo('') }} className="min-h-0 flex-1 flex flex-col">
          <TabsList className="shrink-0">
            <TabsTrigger value="asset"><UiIcon icon={SemIcons.image} size="sm" /> 素材</TabsTrigger>
            <TabsTrigger value="reference"><UiIcon icon={SemIcons.film} size="sm" /> 参考片</TabsTrigger>
            <TabsTrigger value="technique"><UiIcon icon={SemIcons.star} size="sm" /> 特效</TabsTrigger>
          </TabsList>

          {/* 素材：先选用途，再选素材 */}
          <TabsContent value="asset" className="flex flex-col gap-3 min-h-0 flex-1">
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="t-meta">用途</span>
              <ToggleGroup type="single" value={purpose} onValueChange={(v) => v && setPurpose(v as typeof purpose)} className="flex-wrap">
                {ASSET_PURPOSES.map((p) => (
                  <ToggleGroupItem key={p.value} value={p.value} className="h-auto flex-col items-start gap-0 px-3 py-1.5">
                    <span className="t-body">{p.label}</span>
                    <span className="t-dim text-muted-foreground">{p.hint}</span>
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </div>
            <Input className="shrink-0" placeholder="补充说明（可选）" value={note} onChange={(e) => setNote(e.target.value)} />
            <ScrollArea className="min-h-0 flex-1 max-h-64">
              <div className="flex flex-col gap-1 pr-3">
                {loading && assets.length === 0 && <PickerRowsSkeleton rows={4} label="正在读取素材" />}
                {!loading && !error && assets.length === 0 && <p className="t-meta text-muted-foreground">素材库还没有内容</p>}
                {assets.map((a) => (
                  <Button key={a.id} disabled={loading || !!error} variant="ghost" className="h-auto justify-between px-2 py-2"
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
                      onOpenChange(false)
                    }}>
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="t-body truncate">{a.name}</span>
                      <span className="t-dim text-muted-foreground">{a.mimeType ?? a.mediaType ?? ''}</span>
                    </span>
                    <UiIcon icon={SemIcons.plus} className="size-3.5 shrink-0" />
                  </Button>
                ))}
              </div>
            </ScrollArea>
          </TabsContent>

          {/* 参考片：先选片，再选段 */}
          <TabsContent value="reference" className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
            <ScrollArea className="min-h-0 flex-1 max-h-40">
              <div className="flex flex-col gap-1 pr-3">
                {loading && videos.length === 0 && <PickerRowsSkeleton rows={3} lines={1} label="正在读取参考片" />}
                {!loading && !error && videos.length === 0 && <p className="t-meta text-muted-foreground">参考片库还没有内容</p>}
                {videos.map((v) => (
                  <Button key={v.id} variant={activeVideo === v.id ? 'secondary' : 'ghost'}
                    className="h-auto justify-between px-2 py-2" onClick={() => setActiveVideo(v.id)}>
                    <span className="t-body truncate">{v.title}</span>
                    <Badge variant="outline">{v.segmentCount ?? 0} 段</Badge>
                  </Button>
                ))}
              </div>
            </ScrollArea>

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
                      <Button key={s.id} disabled={segmentsLoading || s.videoId !== activeVideo || !!error} variant="ghost" className="h-auto justify-between px-2 py-2"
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
                          onOpenChange(false)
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
          <TabsContent value="technique" className="flex flex-col gap-3 min-h-0 flex-1">
            <div className="flex flex-col gap-1.5 shrink-0">
              <span className="t-meta">用法</span>
              <ToggleGroup type="single" value={fxIntent} onValueChange={(v) => v && setFxIntent(v as typeof fxIntent)}>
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
              <div className="flex flex-col gap-1 pr-3">
                {loading && techniques.length === 0 && <PickerRowsSkeleton rows={4} label="正在读取特效" />}
                {!loading && !error && techniques.length === 0 && <p className="t-meta text-muted-foreground">特效库还没有内容</p>}
                {techniques.map((t) => (
                  <Button key={t.id} disabled={loading || !!error} variant="ghost" className="h-auto justify-between px-2 py-2"
                    onClick={() => {
                      onAdd({
                        id: `technique:${t.id}`,
                        role: 'context',
                        kind: 'technique',
                        techniqueId: t.id,
                        intent: fxIntent,
                        label: t.name,
                      })
                      onOpenChange(false)
                    }}>
                    <span className="flex min-w-0 flex-col items-start">
                      <span className="t-body truncate">{t.name}</span>
                      <span className="t-dim text-muted-foreground">{t.categoryLabel ?? ''}</span>
                    </span>
                    <UiIcon icon={SemIcons.plus} className="size-3.5 shrink-0" />
                  </Button>
                ))}
              </div>
            </ScrollArea>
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
