import { useState } from 'react'
import { studioHttpApi } from '@/api'
import type { RetrievalHit } from '@/api/retrieval'
import { Button } from '@/shared/ui/button'
import { HintTooltip } from '@/shared/ui/tooltip'

const names: Record<string, string> = {
  'lemo-cel-anime-80s': '80 年代赛璐璐',
  CinematicVintage: '复古电影感',
  CinematicNoir: '黑色电影',
}
const keyOf = (hit: RetrievalHit) => hit.kind + ':' + hit.id
const labelOf = (hit: RetrievalHit) => names[hit.id.split(':').at(-1)!] ?? hit.id.split(':').at(-1)!
const excludedLine = /^本轮排除风格[：:] *\[((?:technique|capability):[\w.:/-]{1,160})\] *$/gm

/** 只在用户主动查阅时把未发送的草稿交给检索服务。排除项随可编辑原文发送，排队和重发也保留。 */
export function StyleReferences({ draft, change }: { draft: string; change: (value: string) => void }) {
  const query = draft.replace(excludedLine, '').trim().slice(0, 4000)
  if (!query) return null
  return <ReferenceList key={query} query={query} draft={draft} change={change} />
}

function ReferenceList({ query, draft, change }: { query: string; draft: string; change: (value: string) => void }) {
  const [hits, setHits] = useState<RetrievalHit[]>([])
  const [status, setStatus] = useState('')
  const [pending, setPending] = useState(false)
  const read = async () => {
    setPending(true)
    try {
      const result = await studioHttpApi().retrieval.search({ q: query, kinds: 'capability,skill,technique', limit: 9 })
      const choices = new Map<string, RetrievalHit>()
      for (const hit of result.hits) {
        if (!['capability', 'technique'].includes(hit.kind) || !/^[\w.:/-]{1,160}$/.test(hit.id)) continue
        if (!choices.has(keyOf(hit))) choices.set(keyOf(hit), hit)
      }
      setHits([...choices.values()])
      setStatus(choices.size ? (result.degraded ? '字面匹配' : '可选参考') : result.reason || '暂无匹配的风格')
    } catch {
      setStatus('暂时无法检索，可直接写明画风')
    } finally { setPending(false) }
  }
  const excluded = new Set([...draft.matchAll(excludedLine)].map(match => match[1]))
  return (
    <div className="flex max-h-24 min-w-0 flex-wrap items-center gap-1 overflow-y-auto px-2 py-1 text-[11px] text-muted-foreground">
      {!hits.length && <Button type="button" size="xs" variant="ghost" disabled={pending} onClick={read}>
        {pending ? '正在检索…' : '查看风格参考'}
      </Button>}
      <span role="status">{status}</span>
      {hits.map(hit => {
        const key = keyOf(hit)
        const removed = excluded.has(key)
        const label = (removed ? '恢复' : '排除') + labelOf(hit)
        return <HintTooltip key={key} label={label + ' · ' + hit.text.slice(0, 90)}>
          <Button type="button" variant="outline" size="xs" className="max-w-full rounded-full"
            aria-label={label} aria-pressed={removed}
            onClick={() => change(removed
              ? draft.replace(excludedLine, (line, id) => id === key ? '' : line).trimEnd()
              : draft.trimEnd() + '\n本轮排除风格：[' + key + ']')}>
            <span className={removed ? 'truncate line-through' : 'truncate'}>{labelOf(hit)}</span>{removed ? '↶' : '×'}
          </Button>
        </HintTooltip>
      })}
      {!!hits.length && <span>点击排除，或在正文指定画风</span>}
    </div>
  )
}
