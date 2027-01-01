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

/** 只在用户主动查阅时把未发送的草稿交给检索服务，供创作者浏览可选参考风格。 */
export function StyleReferences({ draft }: { draft: string; change?: (value: string) => void }) {
  const query = draft.trim().slice(0, 4000)
  if (!query) return null
  return <ReferenceList key={query} query={query} />
}

function ReferenceList({ query }: { query: string }) {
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
  return (
    <div className="flex max-h-24 min-w-0 flex-wrap items-center gap-1 overflow-y-auto px-2 py-1 text-[11px] text-muted-foreground">
      {!hits.length && <Button type="button" size="xs" variant="ghost" disabled={pending} onClick={read}>
        {pending ? '正在检索…' : '查看风格参考'}
      </Button>}
      <span role="status">{status}</span>
      {hits.map(hit => {
        const key = keyOf(hit)
        return <HintTooltip key={key} label={hit.text.slice(0, 90)}>
          <span className="inline-flex max-w-full items-center rounded-full border border-border px-2 py-0.5 text-[11px]">
            <span className="truncate">{labelOf(hit)}</span>
          </span>
        </HintTooltip>
      })}
      {!!hits.length && <span>如需特定画风，可直接在正文说明</span>}
    </div>
  )
}
