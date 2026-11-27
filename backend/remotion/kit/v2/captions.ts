/**
 * 字幕纯函数（不依赖 remotion，可直接 node 测试）：校验、拆字、分页、关键词。
 *
 * 数据：后端把人声转写成 `public/captions/<资产名>.json`，格式是 @remotion/captions 的 Caption[]，
 * 时间一律**毫秒**（startMs / endMs）。中文逐字一条，标点粘在前一个字上（如「得，」）。
 * 读文件用 `useCaptions('captions/<资产名>.json')`（data.ts），组件 <TikTokCaptions> 直接吃 Caption[]，内部自己换帧——
 * 项目代码里不需要、也不应该自己做毫秒→帧的换算。
 *
 * 实测（29s 口播，136 字）：后端逐字时间几乎首尾相接，带标点的字一律 400ms——停顿被并进了前一个字的时长里。
 * 所以这里给每个字的「读音时长」设上限（perUnitMs），超出部分当停顿：高亮不会在停顿里一直亮着，停顿也能换页 / 被剪掉。
 */

/** 与 @remotion/captions 的 Caption 同构（这里不 import，便于纯函数测试）。 */
export type Caption = {text: string; startMs: number; endMs: number; timestampMs: number | null; confidence: number | null}

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/
const PUNCT = /[，,。.、；;：:！!？?…“”"'‘’（）()《》「」『』—\-·~～\s]/g
const SENTENCE_END = /[。！？!?…；;]\s*$/
const CLAUSE_END = /[，,、：:]\s*$/

/** 去掉标点和空白后的「读音字数」：中文按字；英文/数字一个词算 1（每 3 个字母约 1 拍）。 */
export function spokenLength(text: string): number {
  const t = text.replace(PUNCT, '')
  if (!t) return 0
  return CJK.test(t) ? Array.from(t).length : Math.max(1, Math.ceil(t.length / 3))
}

/** 比较用的纯文字（去掉全部标点与空白）。 */
export function bareText(text: string): string {
  return text.replace(PUNCT, '')
}

/**
 * 校验并规整字幕：丢掉空字、时间倒置的条目，按开始时间排序。
 *
 * @throws 不是数组；条目用了 start/end（秒）之类的字段而不是 startMs/endMs；时间看起来是秒而不是毫秒；没有有效字幕
 */
export function normalizeCaptions(data: unknown, file = '字幕'): Caption[] {
  if (!Array.isArray(data)) throw new Error(`${file} 不是 Caption 数组（应为 public/captions/<资产名>.json 的内容）`)
  const first = data.find((c) => c && typeof c === 'object') as Record<string, unknown> | undefined
  if (first && typeof first.startMs !== 'number' && (typeof first.start === 'number' || typeof first.startSec === 'number' || typeof first.from === 'number')) {
    throw new Error(`${file} 的条目需要 startMs / endMs（毫秒）字段；收到的是 start/end 之类的字段——不要自己改写后端字幕，直接用 useCaptions 读原文件`)
  }
  const out: Caption[] = []
  for (const c of data) {
    if (!c || typeof c.text !== 'string' || typeof c.startMs !== 'number' || typeof c.endMs !== 'number') continue
    if (!Number.isFinite(c.startMs) || !Number.isFinite(c.endMs) || c.endMs <= c.startMs || c.text.trim() === '') continue
    out.push({text: c.text, startMs: c.startMs, endMs: c.endMs, timestampMs: typeof c.timestampMs === 'number' ? c.timestampMs : c.startMs,
      confidence: typeof c.confidence === 'number' ? c.confidence : null})
  }
  if (!out.length) throw new Error(`${file} 里没有有效字幕（需要 text、startMs、endMs，且 endMs > startMs）`)
  out.sort((a, b) => a.startMs - b.startMs)
  /* 常见错误：把秒写进了 startMs/endMs（每个字至少几十毫秒，几十个字总长却只有几十） */
  const last = out[out.length - 1].endMs
  if (out.length > 3 && last < Math.max(120, out.length * 30)) {
    throw new Error(`${file} 的时间看起来是秒而不是毫秒（${out.length} 条字幕最后结束于 ${last}）：Caption 的 startMs / endMs 必须是毫秒`)
  }
  return out
}

/**
 * 把整句时间的字幕拆成逐字（中文）/ 逐词（其他）时间，时长按读音字数平均分；标点并到前一个字。
 * ASR 只给句级时间、用户上传 SRT、或手写示例时用。
 *
 * @example captionsFromSentences([{text: '今天聊聊降噪耳机', startMs: 0, endMs: 1800}])
 */
export function captionsFromSentences(sentences: {text: string; startMs: number; endMs: number}[]): Caption[] {
  const out: Caption[] = []
  for (const s of sentences) {
    const cjk = CJK.test(s.text)
    const units = cjk ? Array.from(s.text.replace(/\s+/g, '')) : s.text.split(/(?=\s)/).filter((w) => w.trim())
    const merged: string[] = []
    for (const u of units) {
      if (merged.length && spokenLength(u) === 0) merged[merged.length - 1] += u
      else merged.push(u)
    }
    const weights = merged.map((u) => Math.max(1, spokenLength(u)))
    const total = weights.reduce((a, b) => a + b, 0)
    let acc = 0
    merged.forEach((text, i) => {
      const startMs = Math.round(s.startMs + ((s.endMs - s.startMs) * acc) / total)
      acc += weights[i]
      const endMs = Math.round(s.startMs + ((s.endMs - s.startMs) * acc) / total)
      out.push({text: !cjk && i > 0 && !text.startsWith(' ') ? ` ${text}` : text, startMs, endMs, timestampMs: startMs, confidence: null})
    })
  }
  return out
}

/** 一个字（词）读音的结束时刻：不超过 startMs + 读音字数 × perUnitMs。 */
export function speechEndMs(c: Pick<Caption, 'text' | 'startMs' | 'endMs'>, perUnitMs = 320): number {
  return Math.max(c.startMs + 1, Math.min(c.endMs, c.startMs + Math.max(1, spokenLength(c.text)) * perUnitMs))
}

/** 分页后的一个字：fromMs–toMs 是它「正在读」的时间（已截到读音上限）。 */
export type CaptionToken = {text: string; fromMs: number; toMs: number; keyword: boolean}
export type CaptionPage = {startMs: number; endMs: number; tokens: CaptionToken[]}

export type PaginateOptions = {
  /** 每页最多读音字数，默认 12。 */
  maxChars?: number
  /** 停顿超过这么长就换页（毫秒），默认 450。 */
  breakOnSilenceMs?: number
  /** 每个字读音时长上限（毫秒），默认 320；超出部分视为停顿。 */
  perUnitMs?: number
  /** 页的最后一个字读完后多停留多久（毫秒），默认 300；不晚于下一页开始。 */
  lingerMs?: number
  /** 关键词：页内连续字拼起来包含它就标 keyword（逐字字幕也能匹配「上百万」这类多字词）。 */
  keywords?: string[]
}

/**
 * 分页：句末标点（。！？；）必换页；字数到上限换页；逗号处且已过半换页；停顿超过阈值换页。
 * 每个字的 toMs 截到读音上限，停顿期间不会有字一直「亮着」。
 *
 * @example paginateCaptions(captions, {keywords: ['上百万', '普通的家庭']})
 */
export function paginateCaptions(captions: Caption[], options: PaginateOptions = {}): CaptionPage[] {
  const maxChars = options.maxChars ?? 12
  const silence = options.breakOnSilenceMs ?? 450
  const perUnit = options.perUnitMs ?? 320
  const linger = options.lingerMs ?? 300
  const list = normalizeCaptions(captions)
  const pages: CaptionPage[] = []
  /* 1. 先按句号 / 长停顿断成整句（硬断点）；2. 句子超过 maxChars 再用 splitSentence 挑最好的断点，
     不在关键词、叠词（普普通通）、常用双字词（然后）中间断——上一版按字数硬切出了「普普通 / 通的小员工」。 */
  let cur: PageItem[] = []
  const flush = () => {
    if (!cur.length) return
    for (const tokens of splitSentence(cur, maxChars, options.keywords ?? [])) {
      pages.push({startMs: tokens[0].fromMs, endMs: tokens[tokens.length - 1].toMs, tokens})
    }
    cur = []
  }
  list.forEach((c, i) => {
    const len = spokenLength(c.text)
    const end = speechEndMs(c, perUnit)
    const next = list[i + 1]
    const gap = next ? next.startMs - end : Infinity
    if (len > 0) cur.push({tok: {text: c.text, fromMs: c.startMs, toMs: end, keyword: false}, len, gap, clause: false})
    else if (cur.length) { cur[cur.length - 1].tok.text += c.text; cur[cur.length - 1].gap = gap }
    const last = cur[cur.length - 1]
    const t = c.text.trim()
    if (last && CLAUSE_END.test(t)) last.clause = true
    if (!next || SENTENCE_END.test(t) || gap >= silence) flush()
  })
  flush()
  pages.forEach((p, i) => {
    const next = pages[i + 1]
    p.endMs = Math.max(p.startMs + 400, p.endMs + linger)
    if (next) p.endMs = Math.min(p.endMs, next.startMs)
  })
  if (options.keywords?.length) {
    for (const page of pages) {
      const marks = markKeywordUnits(page.tokens.map((t) => t.text), options.keywords)
      page.tokens.forEach((t, i) => { t.keyword = marks[i] })
    }
  }
  return pages
}

type PageItem = {tok: CaptionToken; len: number; gap: number; clause: boolean}

/** 不该放在页首的字（附着在前一个字上读）。 */
const BAD_PAGE_START = /^[的了着过们吗呢吧啊呀嘛么]/
/** 口播里高频的双字词：断在中间读起来像口吃。只是兜底小词表，不求全。 */
const COMMON_WORDS = new Set(['然后', '因为', '所以', '但是', '其实', '就是', '可能', '如果', '什么', '这样', '那样', '那么', '我们', '你们', '他们',
  '自己', '工作', '时候', '一个', '怎么', '觉得', '还是', '而且', '只是', '已经', '现在', '没有', '知道', '大家', '朋友', '家庭', '这些', '那些',
  '收入', '留言', '想法', '东西', '今天', '明天', '视频', '喜欢', '真的', '一下', '一些', '为什么', '不是'].filter((w) => w.length === 2))

/**
 * 在 units[m] 与 units[m+1] 之间断开（换页或换行）的代价，纯函数，分页与页内换行共用：
 * 逗号 / 停顿处便宜；关键词中间、叠词（普普|通通）中间、常用双字词（然|后）中间很贵；「的了呢」不放行首。
 */
export function breakCost(units: string[], m: number, opts: {gapMs?: number[]; clause?: boolean[]; keywords?: string[]; marks?: boolean[]} = {}): number {
  const bare = units.map((u) => bareText(u).toLowerCase())
  const marks = opts.marks ?? markKeywordUnits(units, opts.keywords ?? [])
  const n = units.length
  let c = 200 - Math.min(Math.max(opts.gapMs?.[m] ?? 0, 0), 400)
  if (opts.clause?.[m] || /[，,、；;：:]$/.test(units[m].trim())) c -= 500
  /* 关键词中间断开要比「多换一行」（约 1000 + 短行罚分）贵得多，否则窄行里会宁可切开关键词 */
  if (marks[m] && marks[m + 1]) c += 5000
  const a = bare[m] ?? '', b = bare[m + 1] ?? ''
  if (a && a === b) c += 1500
  if (m > 0 && m + 2 < n && bare[m - 1] === a && b === bare[m + 2]) c += 1500
  if (COMMON_WORDS.has(a.slice(-1) + b.slice(0, 1))) c += 600
  if (BAD_PAGE_START.test(b)) c += 400
  return c
}

/**
 * 把一串单位按「容量」分成若干组（动态规划，纯函数）：组数尽量少、各组接近等长、断点代价最低。
 * 分页用字数做长度、页内换行用实测像素宽度做长度。
 */
export function splitUnits(sizes: number[], capacity: number, cost: (m: number) => number): number[][] {
  const n = sizes.length
  const pre = [0]
  for (const v of sizes) pre.push(pre[pre.length - 1] + v)
  const total = pre[n]
  if (total <= capacity || n <= 1) return [Array.from({length: n}, (_, i) => i)]
  const target = total / Math.ceil(total / capacity)
  const minSize = Math.min(...sizes.filter((v) => v > 0), capacity) * 3
  const best = new Array<number>(n + 1).fill(Infinity)
  const prev = new Array<number>(n + 1).fill(-1)
  best[0] = 0
  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const len = pre[j] - pre[i]
      if (len > capacity && j - i > 1) break
      const short = len < minSize && !(i === 0 && j === n) ? 500 : 0
      const v = best[i] + 1000 + ((len - target) / capacity) ** 2 * 800 + short + (j < n ? cost(j - 1) : 0)
      if (v < best[j]) { best[j] = v; prev[j] = i }
    }
  }
  const out: number[][] = []
  for (let j = n; j > 0; j = prev[j]) out.unshift(Array.from({length: j - prev[j]}, (_, k) => prev[j] + k))
  return out
}

/** 一句话超过 maxChars 时挑断点。 */
function splitSentence(items: PageItem[], maxChars: number, keywords: string[]): CaptionToken[][] {
  const units = items.map((x) => x.tok.text)
  const marks = markKeywordUnits(units, keywords)
  const opts = {gapMs: items.map((x) => x.gap), clause: items.map((x) => x.clause), marks}
  return splitUnits(items.map((x) => x.len), maxChars, (m) => breakCost(units, m, opts)).map((g) => g.map((i) => items[i].tok))
}

/**
 * 关键词命中：给一串单位（逐字字幕 / splitText 结果）标出哪些属于关键词。比较时忽略标点、空格与大小写；
 * 一个关键词可以跨多个单位（逐字字幕里的「上百万」）。
 *
 * @example markKeywordUnits(['收','入','上','百','万'], ['百万']) // [false,false,false,true,true]
 */
export function markKeywordUnits(units: string[], keywords: string[] = []): boolean[] {
  const marks = units.map(() => false)
  const words = keywords.map((k) => Array.from(bareText(k).toLowerCase())).filter((w) => w.length)
  if (!words.length) return marks
  const flat: string[] = []
  const owner: number[] = []
  units.forEach((u, idx) => { for (const ch of Array.from(bareText(u).toLowerCase())) { flat.push(ch); owner.push(idx) } })
  for (const w of words) {
    for (let i = 0; i + w.length <= flat.length; i++) {
      let ok = true
      for (let k = 0; k < w.length; k++) if (flat[i + k] !== w[k]) { ok = false; break }
      if (ok) for (let k = 0; k < w.length; k++) marks[owner[i + k]] = true
    }
  }
  return marks
}

/** 某时刻（毫秒）显示哪一页；不在任何页里时为 null。 */
export function pageAt(pages: CaptionPage[], ms: number): CaptionPage | null {
  let lo = 0
  let hi = pages.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (pages[mid].startMs > ms) hi = mid - 1
    else if (pages[mid].endMs <= ms) lo = mid + 1
    else return pages[mid]
  }
  return null
}

/**
 * 在逐字字幕里找一句话开始的时间（毫秒，忽略标点）；找不到返回 null。放关键词卡、配合口播出图时用。
 *
 * @example const ms = phraseStartMs(captions, '普通的小员工'); if (ms !== null) <Sequence from={msToFrame(cut.mapMs(ms) ?? 0, fps)}>…
 */
export function phraseStartMs(captions: Caption[], phrase: string, fromMs = -Infinity): number | null {
  const target = Array.from(bareText(phrase))
  if (!target.length) return null
  const flat: string[] = []
  const owner: number[] = []
  captions.forEach((c, i) => { if (c.startMs >= fromMs) for (const ch of Array.from(bareText(c.text))) { flat.push(ch); owner.push(i) } })
  for (let i = 0; i + target.length <= flat.length; i++) {
    let ok = true
    for (let k = 0; k < target.length; k++) if (flat[i + k] !== target[k]) { ok = false; break }
    if (ok) return captions[owner[i]].startMs
  }
  return null
}

/** 声学静音区间（毫秒）。后端写在 `public/analysis/<资产名>.silences.json`。 */
export type Silence = {startMs: number; endMs: number}

/**
 * 校验静音区间：接受 Silence[]，或后端文件 `{version, silences: Silence[]}`。
 *
 * @throws 格式不对，或看起来是秒
 */
export function normalizeSilences(data: unknown, file = '静音区间'): Silence[] {
  const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as {silences?: unknown}).silences) ? (data as {silences: unknown[]}).silences : null
  if (!list) throw new Error(`${file} 需要 [{startMs, endMs}]（毫秒）或 {silences: [...]}`)
  const out = list
    .filter((s): s is Silence => !!s && typeof (s as Silence).startMs === 'number' && typeof (s as Silence).endMs === 'number' && (s as Silence).endMs > (s as Silence).startMs)
    .map((s) => ({startMs: s.startMs, endMs: s.endMs}))
    .sort((a, b) => a.startMs - b.startMs)
  if (out.length > 1 && out[out.length - 1].endMs < 200) throw new Error(`${file} 的时间看起来是秒而不是毫秒`)
  return out
}
