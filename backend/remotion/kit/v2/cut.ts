/**
 * 口播剪辑助手（纯函数，不依赖 remotion）：按逐字字幕剪掉语气词、压缩停顿，得到片段表，字幕跟着平移。
 *
 * 输入是后端生成的 public/captions/<资产名>.json（@remotion/captions 的 Caption[]，**毫秒**，中文逐字一条）。
 * 输出的 segments 交给 <TalkingCut> 拼接原片，captions 交给 <TikTokCaptions>：音画与字幕用同一张表，天然同步。
 *
 * 为什么不能只看「字与字之间的空隙」：实测后端逐字时间几乎首尾相接，停顿被并进了字的时长（带标点的字一律 400ms），
 * 而 ASR 时间戳本身约有 ±170ms 误差，常把静音算进下一个字的开头（实测 1.68–2.03s 的 350ms 静音被标成「我」的前半段）。
 * 所以这里：
 * 1. 每个字只保留「读音上限」（perUnitMs × 字数）以内的部分，超出的算停顿；
 * 2. 可选传入声学静音区间 `silences`（后端写在 public/analysis/<资产名>.silences.json，ffmpeg silencedetect 测得），
 *    **以声音为准**：字的读音区间和静音冲突时，扣掉静音那一段（字起点落在静音里就对齐到静音结束）。
 *
 * @example
 * const cut = buildTalkingCut(captions)                                  // 只靠字幕：去「嗯/呃」，停顿 >250ms 压到 120ms
 * const cut2 = buildTalkingCut(captions, {silences})                     // 加声学静音（useSilences 读后端文件），剪得更干净
 * // 成片口播时长：cut.durationMs（毫秒）→ film.config.json 的 durationInFrames = msToFrame(cut.durationMs, fps) + 片尾
 */
import {normalizeCaptions, speechEndMs, bareText, type Silence} from './captions'

/** 与 @remotion/captions 的 Caption 同构（这里不 import，便于纯函数测试）。 */
export type CutCaption = {text: string; startMs: number; endMs: number; timestampMs: number | null; confidence: number | null}

/** 一段保留下来的原片：原片 [srcStartMs, srcEndMs) 放到成片 [outStartMs, outEndMs)。 */
export type CutSegment = {srcStartMs: number; srcEndMs: number; outStartMs: number; outEndMs: number}

export type TalkingCutResult<C extends CutCaption = CutCaption> = {
  segments: CutSegment[]
  /** 平移到成片时间轴后的字幕（去掉了被剪的语气词）。 */
  captions: C[]
  /** 成片口播总时长（毫秒）。 */
  durationMs: number
  /** 被剪掉的字（排查用）。 */
  removed: C[]
  /** 剪掉的原片总时长（毫秒）与停顿处数，给回复 / 自检用。 */
  removedMs: number
  removedPauses: number
  /** 原片 → 成片时间换算；落在被剪区间里返回 null。 */
  mapMs: (srcMs: number) => number | null
}

export type TalkingCutOptions = {
  /** 要剪掉的语气词（去掉标点后整条字幕等于其中之一才剪）。默认 ['嗯', '呃', '额', '唔']（「啊」「呢」常是句中语气，默认不剪）。 */
  fillers?: string[]
  /** 多字口头禅（连续几条字幕拼起来等于它、且前后有句读或停顿才剪），默认 []；如 ['那个']。慎用「就是」这类常有实义的词。 */
  phraseFillers?: string[]
  /** 停顿超过它就压缩（毫秒），默认 250。 */
  maxGapMs?: number
  /** 压缩后每处停顿保留多长（毫秒），默认 120：完全贴死会显得喘不过气。 */
  keepGapMs?: number
  /** 每个字读音时长上限（毫秒），默认 320；超出部分视为停顿。 */
  perUnitMs?: number
  /** 声学静音区间（毫秒，可选），见文件头。冲突时以声音为准。 */
  silences?: Silence[]
  /** 开头第一个字前保留多少（毫秒），默认 80。 */
  leadInMs?: number
  /** 最后一个字读完后保留多少（毫秒），默认 250。 */
  tailMs?: number
  /** @deprecated 旧参数名，等同 keepGapMs × 0.5。 */
  padMs?: number
}

type Span = {s: number; e: number}

/** 区间减去若干区间（都按起点排好序）。 */
function subtract(span: Span, holes: Span[]): Span[] {
  let parts: Span[] = [span]
  for (const h of holes) {
    if (h.e <= span.s || h.s >= span.e) continue
    const next: Span[] = []
    for (const p of parts) {
      if (h.e <= p.s || h.s >= p.e) { next.push(p); continue }
      if (h.s > p.s) next.push({s: p.s, e: h.s})
      if (h.e < p.e) next.push({s: h.e, e: p.e})
    }
    parts = next
  }
  return parts.filter((p) => p.e - p.s >= 20)
}

export function buildTalkingCut<C extends CutCaption>(input: C[], options: TalkingCutOptions = {}): TalkingCutResult<C> {
  const {fillers = ['嗯', '呃', '额', '唔'], phraseFillers = [], maxGapMs = 250, perUnitMs = 320, leadInMs = 80, tailMs = 250} = options
  const keepGap = Math.min(options.keepGapMs ?? (options.padMs !== undefined ? options.padMs * 2 : 120), maxGapMs)
  normalizeCaptions(input)
  const caps = [...input].filter((c) => c && c.endMs > c.startMs && c.text.trim() !== '').sort((a, b) => a.startMs - b.startMs)
  const drop = new Array(caps.length).fill(false)
  const fillerSet = new Set(fillers.map(bareText))
  caps.forEach((c, i) => { if (fillerSet.has(bareText(c.text))) drop[i] = true })
  for (const phrase of phraseFillers) {
    const chars = Array.from(bareText(phrase))
    for (let i = 0; i + chars.length <= caps.length; i++) {
      const run = caps.slice(i, i + chars.length)
      if (run.map((c) => bareText(c.text)).join('') !== chars.join('')) continue
      const prev = caps[i - 1]
      const last = run[run.length - 1]
      const next = caps[i + chars.length]
      const before = !prev || /[，,。！？!?、]$/.test(prev.text.trim()) || run[0].startMs - speechEndMs(prev, perUnitMs) > 120
      const after = !next || /[，,。！？!?、]$/.test(last.text.trim()) || next.startMs - speechEndMs(last, perUnitMs) > 120
      if (before && after) for (let k = 0; k < chars.length; k++) drop[i + k] = true
    }
  }

  /* 1. 每个保留字的读音区间（截到读音上限、扣掉长静音）；被剪字的区间作为「不能跨过」的障碍 */
  const holes = (options.silences ?? []).filter((s) => s.endMs - s.startMs > maxGapMs).map((s) => ({s: s.startMs, e: s.endMs})).sort((a, b) => a.s - b.s)
  const speech: Span[] = []
  const speechOf: (Span | null)[] = []
  const blocks: Span[] = []
  caps.forEach((c, i) => {
    const span = {s: c.startMs, e: speechEndMs(c, perUnitMs)}
    if (drop[i]) { blocks.push(span); speechOf.push(null); return }
    const parts = subtract(span, holes)
    if (!parts.length) {
      /* 整个字都落在静音里（ASR 时间漂进了静音）：对齐到静音结束后的一小段 */
      const h = holes.find((x) => x.s <= span.s && x.e > span.s)
      const s = h ? h.e : span.s
      parts.push({s, e: s + Math.min(perUnitMs, Math.max(80, span.e - span.s))})
    }
    speech.push(...parts)
    speechOf.push(parts[0])
  })
  speech.sort((a, b) => a.s - b.s)
  if (!speech.length) {
    return {segments: [], captions: [], durationMs: 0, removed: caps.filter((_, i) => drop[i]), removedMs: 0, removedPauses: 0, mapMs: () => null}
  }

  /* 2. 相邻读音区间：间隔 ≤ maxGap 且中间没有被剪的字就连成一段；否则断开，断口两侧各留 keepGap/2 */
  const raw: Span[] = []
  let removedPauses = 0
  let cur = {...speech[0]}
  for (let i = 1; i < speech.length; i++) {
    const n = speech[i]
    const blocked = blocks.some((b) => b.s < n.s && b.e > cur.e - 1)
    const inHole = holes.some((h) => h.s >= cur.e - 1 && h.e <= n.s + 1)
    if (n.s - cur.e <= maxGapMs && !blocked && !inHole) { cur.e = Math.max(cur.e, n.e); continue }
    raw.push(cur)
    if (!blocked) removedPauses += 1
    cur = {...n}
  }
  raw.push(cur)

  const segs: Span[] = raw.map((r, i) => {
    const prev = raw[i - 1]
    const next = raw[i + 1]
    let s = i === 0 ? Math.max(0, r.s - leadInMs) : r.s - keepGap / 2
    let e = next ? r.e + keepGap / 2 : r.e + tailMs
    if (prev) s = Math.max(s, (prev.e + r.s) / 2)
    if (next) e = Math.min(e, (r.e + next.s) / 2)
    /* 余量不能吃进被剪的字 */
    for (const b of blocks) {
      if (b.e <= r.s && b.e > s) s = b.e
      if (b.s >= r.e && b.s < e) e = b.s
    }
    return {s, e}
  })
  /* 断口两侧几乎贴着（< 40ms）就并成一段，避免无意义的剪口 */
  const merged: Span[] = []
  for (const g of segs) {
    const last = merged[merged.length - 1]
    if (last && g.s - last.e < 40) last.e = Math.max(last.e, g.e)
    else merged.push({...g})
  }

  const segments: CutSegment[] = []
  let out = 0
  for (const g of merged) {
    const s = Math.round(g.s)
    const len = Math.max(1, Math.round(g.e) - s)
    segments.push({srcStartMs: s, srcEndMs: s + len, outStartMs: out, outEndMs: out + len})
    out += len
  }

  const segOf = (ms: number) => segments.find((g) => ms >= g.srcStartMs && ms <= g.srcEndMs)
  const mapMs = (srcMs: number): number | null => {
    const g = segOf(srcMs)
    return g ? g.outStartMs + (srcMs - g.srcStartMs) : null
  }

  /* 3. 字幕平移：起点用（以声音为准修正过的）读音起点；终点不越过所在片段 */
  const captions: C[] = []
  const removed: C[] = []
  let lastStart = -Infinity
  caps.forEach((c, i) => {
    const sp = speechOf[i]
    if (drop[i] || !sp) { removed.push(c); return }
    let g = segOf(sp.s)
    if (!g) g = segments.find((x) => x.srcStartMs >= sp.s && x.srcStartMs < sp.e + 50)
    if (!g) { removed.push(c); return }
    const srcStart = Math.max(sp.s, g.srcStartMs)
    const start = Math.max(lastStart, g.outStartMs + (srcStart - g.srcStartMs))
    const end = g.outStartMs + (Math.min(c.endMs, g.srcEndMs) - g.srcStartMs)
    lastStart = start
    captions.push({...c, startMs: Math.round(start), endMs: Math.round(Math.max(start + 1, end)), timestampMs: c.timestampMs === null ? null : Math.round(start)})
  })
  const total = Math.round(Math.max(caps[caps.length - 1].endMs, speech[speech.length - 1].e + tailMs) - Math.max(0, speech[0].s - leadInMs))
  return {segments, captions, durationMs: out, removed, removedMs: Math.max(0, total - out), removedPauses, mapMs}
}

/** 片段表换成帧：相邻段首尾相接（用累计取整，拼接处不丢帧、不重帧）。startFrom 是原片起始帧。 */
export function cutFrames(segments: CutSegment[], fps: number): {from: number; durationInFrames: number; startFrom: number}[] {
  const f = (ms: number) => Math.round((ms / 1000) * fps)
  return segments.map((s) => ({from: f(s.outStartMs), durationInFrames: Math.max(1, f(s.outEndMs) - f(s.outStartMs)), startFrom: f(s.srcStartMs)}))
}
