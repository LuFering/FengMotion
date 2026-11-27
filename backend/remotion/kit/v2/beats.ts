/**
 * 节拍工具（纯函数，不依赖 remotion，可直接 node 测试）：节拍数据 → 落拍的帧号、段落角色、能量。
 *
 * 两种数据来源，同一套函数都能吃：
 * 1. **后端节拍文件**（首选）：上传音频后工程里有 `public/analysis/<资产名>.beats.json`（后端 beat-v1 完整结果：
 *    全部拍点、重拍、响度段落）。用 `useBeatAnalysis('analysis/<资产名>.beats.json')` 读，或把 JSON 交给 `parseBeats`。
 *    节奏有波动的歌拍间隔可差 ±20%（实测 379–574ms），这里切点一律取真实拍点，不按 BPM 累加。
 * 2. **手填**：只有 BPM 和首拍时（如用户口述、resources-in-use.md 里只列了前若干拍），
 *    写 `{bpm, firstBeatMs, durationMs}`（可再加已知的 beatsMs），本模块按首拍 + 间隔补全拍网格。
 *
 * **时间单位一律毫秒**：beatsMs、downbeatsMs、segments 的 startMs/endMs 都是毫秒；换帧统一用 msToFrame。
 * 传进来的拍点像是秒（整首歌的拍点都小于 600）时直接抛错，不会悄悄把切点全挤在开头。
 */

export type BeatSegment = {startMs: number; endMs: number; kind: 'quiet' | 'rising' | 'climax' | 'falling' | 'steady' | string; meanDb?: number}

export type BeatData = {
  /** 后端文件才有（beat-v1）；有它说明 beatsMs 是完整拍点，不再按间隔外推。 */
  version?: string
  /** ok 才有拍点；no_beat / no_audio / failed 时没有拍点。手填时不用写。 */
  status?: string
  bpm?: number | null
  firstBeatMs?: number | null
  beatIntervalMs?: number | null
  beatsMs?: number[] | null
  downbeatsMs?: number[] | null
  segments?: BeatSegment[] | null
  durationMs?: number | null
}

/** 段落在片中的角色（按响度推出），直接驱动动效强度。 */
export type SectionRole = 'intro' | 'build' | 'drop' | 'break' | 'outro'

export type Section = BeatSegment & {
  index: number
  /** 0–1：有 meanDb 时按全曲各段响度归一（最响 1、最静 0），否则按 kind 估。 */
  energy: number
  role: SectionRole
}

export function msToFrame(ms: number, fps: number): number {
  return Math.round((ms / 1000) * fps)
}

export function frameToMs(frame: number, fps: number): number {
  return (frame / fps) * 1000
}

const nums = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)).sort((a, b) => a - b) : []

function looksLikeSeconds(beatsMs: number[], durationMs: number | null | undefined): boolean {
  return beatsMs.length > 4 && beatsMs[beatsMs.length - 1] < 600 && (durationMs === null || durationMs === undefined || durationMs > 5000)
}

/**
 * 校验并规范化节拍 JSON（后端 beats.json 原文，或手填对象）。status 非 ok 时返回空拍点（不抛错），
 * 调用方据 `status` 决定还要不要卡点。
 *
 * @throws 不是对象，或拍点看起来是秒而不是毫秒
 * @example const beats = parseBeats(await (await fetch(staticFile('analysis/song.beats.json'))).json())
 */
export function parseBeats(input: unknown): BeatData {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('parseBeats：需要节拍分析 JSON（public/analysis/<资产名>.beats.json 的内容）')
  const raw = input as Record<string, unknown>
  const beatsMs = nums(raw.beatsMs)
  const durationMs = typeof raw.durationMs === 'number' ? raw.durationMs : null
  if (looksLikeSeconds(beatsMs, durationMs)) throw new Error('parseBeats：beatsMs 看起来是秒而不是毫秒；节拍数据单位是毫秒，请直接传 beats.json 原文')
  const status = typeof raw.status === 'string' ? raw.status : beatsMs.length || typeof raw.bpm === 'number' ? 'ok' : 'no_beat'
  const ok = status === 'ok'
  const segments: BeatSegment[] = Array.isArray(raw.segments)
    ? (raw.segments as Record<string, unknown>[])
        .filter((s) => typeof s?.startMs === 'number' && typeof s?.endMs === 'number')
        .map((s) => ({startMs: s.startMs as number, endMs: s.endMs as number, kind: String(s.kind ?? 'steady'),
          ...(typeof s.meanDb === 'number' ? {meanDb: s.meanDb} : {})}))
        .sort((a, b) => a.startMs - b.startMs)
    : []
  return {
    ...(typeof raw.version === 'string' ? {version: raw.version} : {}),
    status,
    bpm: ok && typeof raw.bpm === 'number' ? raw.bpm : null,
    firstBeatMs: ok ? (typeof raw.firstBeatMs === 'number' ? raw.firstBeatMs : beatsMs[0] ?? null) : null,
    beatIntervalMs: ok && typeof raw.beatIntervalMs === 'number' ? raw.beatIntervalMs : null,
    beatsMs: ok ? beatsMs : [],
    downbeatsMs: ok ? nums(raw.downbeatsMs) : [],
    segments,
    durationMs,
  }
}

function usable(beats: BeatData): boolean {
  return beats.status === undefined || beats.status === 'ok'
}

export function beatInterval(beats: BeatData): number | null {
  if (!usable(beats)) return null
  if (beats.beatIntervalMs && beats.beatIntervalMs > 0) return beats.beatIntervalMs
  if (beats.bpm && beats.bpm > 0) return 60000 / beats.bpm
  const list = beats.beatsMs ?? []
  if (list.length >= 2) {
    const gaps = list.slice(1).map((b, i) => b - list[i]).filter((g) => g > 0).sort((a, b) => a - b)
    if (gaps.length) return gaps[Math.floor(gaps.length / 2)]
  }
  return null
}

const gridCache = new WeakMap<BeatData, Map<string, number[]>>()
function cached(beats: BeatData, key: string, build: () => number[]): number[] {
  let m = gridCache.get(beats)
  if (!m) { m = new Map(); gridCache.set(beats, m) }
  let v = m.get(key)
  if (!v) { v = build(); m.set(key, v) }
  return v
}

function extend(listed: number[], start: number | null, step: number | null, endMs: number | null): number[] {
  const out = [...listed].filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (!step || step <= 0 || endMs === null) return out
  const base = out.length ? out[out.length - 1] + step : start
  if (base === null || base === undefined) return out
  for (let i = 0; base + i * step <= endMs + 0.5 && i < 100000; i++) out.push(Math.round(base + i * step))
  return out
}

/** 完整拍点（毫秒）。后端文件（有 version）原样用全部真实拍点；手填数据按首拍 + 间隔补到 durationMs。 */
export function beatGrid(beats: BeatData, durationMs?: number): number[] {
  if (!usable(beats)) return []
  const listed = nums(beats.beatsMs)
  if (looksLikeSeconds(listed, beats.durationMs)) throw new Error('beatsMs 看起来是秒而不是毫秒：节拍数据单位是毫秒')
  const end = durationMs ?? beats.durationMs ?? null
  if (beats.version && listed.length) return cached(beats, `b|full|${end}`, () => listed.filter((ms) => end === null || ms <= end))
  return cached(beats, `b|${end}`, () => extend(listed, beats.firstBeatMs ?? null, beatInterval(beats), end))
}

/** 重拍（小节第一拍，毫秒）。没有重拍数据时取每 4 拍的第 1 拍。 */
export function downbeatGrid(beats: BeatData, durationMs?: number): number[] {
  if (!usable(beats)) return []
  const end = durationMs ?? beats.durationMs ?? null
  return cached(beats, `d|${end}`, () => {
    const listed = nums(beats.downbeatsMs)
    const step = beatInterval(beats)
    if (listed.length) return beats.version ? listed.filter((ms) => end === null || ms <= end) : extend(listed, null, step ? step * 4 : null, end)
    return beatGrid(beats, durationMs).filter((_, i) => i % 4 === 0)
  })
}

/** 全部拍点的帧号（不提前；要提前用 cutsOnBeats 的 lead）。 */
export function beatFrames(beats: BeatData, fps: number, durationMs?: number): number[] {
  return dedupe(beatGrid(beats, durationMs).map((ms) => msToFrame(ms, fps)))
}

export type CutsOnBeatsOptions = {
  /** 每几拍切一次，默认 1。 */
  every?: number
  /** 从第几拍开始数（相位），默认 0。 */
  phase?: number
  /**
   * 最多提前几帧，默认 2：切点比真实拍点早 (lead−1, lead] 帧，即默认「提前 1–2 帧」——画面比声音早一点点，
   * 人眼感觉正好卡上，且始终在 ±2 帧对拍容差内。0 = 贴拍（四舍五入）。
   */
  lead?: number
  /** 只取这段音乐时间（毫秒）内的拍点：[fromMs, toMs)。 */
  fromMs?: number
  toMs?: number
  /** 只在重拍（小节第一拍）切。 */
  downbeatsOnly?: boolean
  /** 相邻切点最少间隔帧数，默认 4：太碎的切点丢掉，不会出现一两帧的闪镜。 */
  minGapFrames?: number
  durationMs?: number
}

/**
 * 每 N 拍一个切点（帧号，按音乐 0 秒起算、严格递增）。切点取真实拍点（不按 BPM 累加），默认提前 1–2 帧。
 * 音乐不是从第 0 帧开始放时（如 <Sequence from={30}><Audio/></Sequence>），切点要加上同样的偏移。
 *
 * @example cutsOnBeats(beats, fps, {every: 2, fromMs: 7000, toMs: 43500}) // 这一段每 2 拍一切
 * @example cutsOnBeats(beats, fps, {downbeatsOnly: true})                // 只在小节第一拍切
 */
export function cutsOnBeats(beats: BeatData, fps: number, options: CutsOnBeatsOptions = {}): number[] {
  const {every = 1, phase = 0, lead = 2, fromMs = -Infinity, toMs = Infinity, downbeatsOnly = false, minGapFrames = 4, durationMs} = options
  const grid = (downbeatsOnly ? downbeatGrid(beats, durationMs) : beatGrid(beats, durationMs)).filter((ms) => ms >= fromMs && ms < toMs)
  const step = Math.max(1, Math.round(every))
  const out: number[] = []
  grid.forEach((ms, i) => {
    if (i < phase || (i - phase) % step !== 0) return
    /* 按精确拍点时刻减 lead 再向上取整：切点比拍点早 (lead-1, lead] 帧，绝不晚于拍点，也不会因取整多提前半帧
       （先四舍五入再减时 lead=2 最多早 2.5 帧，超出 ±2 帧对拍容差）。lead=0 时按四舍五入。 */
    const exact = (ms / 1000) * fps
    const f = Math.max(0, lead > 0 ? Math.ceil(exact - lead - 1e-6) : Math.round(exact))
    if (out.length === 0 || f - out[out.length - 1] >= Math.max(1, minGapFrames)) out.push(f)
  })
  return out
}

const KIND_ENERGY: Record<string, number> = {quiet: 0.2, rising: 0.55, climax: 1, falling: 0.5, steady: 0.5}

/**
 * 全曲段落（含角色与 0–1 能量）。角色：最响的段 drop；开头/结尾不够响的 intro/outro；很静的 break；其余 build。
 */
export function sections(beats: BeatData): Section[] {
  const segs = beats.segments ?? []
  if (!segs.length) return []
  const withDb = segs.every((s) => typeof s.meanDb === 'number')
  /* 低于 -60dB 的是收尾静音，不参与归一（否则其余段的能量全挤在顶端） */
  const audible = withDb ? segs.map((s) => s.meanDb as number).filter((db) => db > -60) : []
  const hi = audible.length ? Math.max(...audible) : 0
  const lo = audible.length ? Math.min(...audible) : -60
  const span = Math.max(1, hi - lo)
  return segs.map((s, index) => {
    const energy = withDb
      ? ((s.meanDb as number) <= -60 ? 0 : Math.min(1, Math.max(0, ((s.meanDb as number) - lo) / span)))
      : KIND_ENERGY[s.kind] ?? 0.5
    let role: SectionRole
    if (energy >= 0.75) role = 'drop'
    else if (index === 0 && energy < 0.6) role = 'intro'
    else if (index === segs.length - 1 && energy < 0.6) role = 'outro'
    else if (energy < 0.35) role = 'break'
    else role = 'build'
    return {...s, index, energy, role}
  })
}

/**
 * 某个时刻（毫秒）所在段落：`{role: 'intro'|'build'|'drop'|'break'|'outro', energy, kind, startMs, endMs}`。
 * 超出范围取最近一段；没有段落数据时返回 null。
 *
 * @example const s = sectionAt(beats, frameToMs(frame, fps)); if (s?.role === 'drop') { … }
 */
export function sectionAt(beats: BeatData, ms: number): Section | null {
  const all = sections(beats)
  if (!all.length) return null
  return all.find((s) => ms >= s.startMs && ms < s.endMs) ?? (ms < all[0].startMs ? all[0] : all[all.length - 1])
}

/** 相邻同角色的段落合并成一大段；高潮里夹着的 ≤2.5s 小回落不打断高潮（找「真高潮在哪」时用）。 */
export function mergedSections(beats: BeatData, options: {gapToleranceMs?: number} = {}): Section[] {
  const tolerance = options.gapToleranceMs ?? 2500
  const out: Section[] = []
  for (const s of sections(beats)) {
    const last = out[out.length - 1]
    if (last && (last.role === s.role || (last.role === 'drop' && s.role !== 'drop' && s.endMs - s.startMs <= tolerance && s.energy >= 0.35))) {
      last.endMs = s.endMs
      last.energy = Math.max(last.energy, s.energy)
    } else out.push({...s})
  }
  return out.map((s, index) => ({...s, index}))
}

/** 一段落在成片里的帧区间（按音乐 0 秒起算）。 */
export type SectionSpan = {role: SectionRole; energy: number; startMs: number; endMs: number; from: number; durationInFrames: number}

/**
 * 段落排镜头用：合并后的段落（mergedSections）换成帧区间。没有段落数据时返回 []。
 *
 * @example sectionPlan(beats, fps).map((s) => <Sequence from={s.from} durationInFrames={s.durationInFrames}>{s.role === 'drop' ? <Climax /> : <Calm />}</Sequence>)
 */
export function sectionPlan(beats: BeatData, fps: number): SectionSpan[] {
  return mergedSections(beats)
    .map((s) => {
      const from = msToFrame(s.startMs, fps)
      return {role: s.role, energy: s.energy, startMs: s.startMs, endMs: s.endMs, from, durationInFrames: msToFrame(s.endMs, fps) - from}
    })
    .filter((s) => s.durationInFrames > 0)
}

/** 某时刻能量 0–1；段落交界处在 smoothMs 内线性过渡。没有段落数据时 0.5。 */
export function energyAt(beats: BeatData, ms: number, smoothMs = 400): number {
  const all = sections(beats)
  if (!all.length) return 0.5
  const cur = sectionAt(beats, ms) as Section
  const half = smoothMs / 2
  const prev = all[cur.index - 1]
  const next = all[cur.index + 1]
  if (prev && ms - cur.startMs < half && ms >= cur.startMs) return prev.energy + (cur.energy - prev.energy) * ((ms - cur.startMs + half) / smoothMs)
  if (next && cur.endMs - ms < half && ms < cur.endMs) return cur.energy + (next.energy - cur.energy) * ((ms - (cur.endMs - half)) / smoothMs)
  return cur.energy
}

export type BeatInfo = {
  beatIndex: number
  beatMs: number | null
  /** 距上一拍的帧数。 */
  sinceBeat: number
  /** 拍上 1 → 衰减到 0。 */
  pulse: number
  isDownbeat: boolean
  /** 段落角色 intro/build/drop/break/outro；没有段落数据时 'build'。 */
  section: SectionRole
  energy: number
}

/** 某一帧（按音乐 0 秒起算）的节拍状态。组件里用 useBeat。 */
export function beatInfoAt(beats: BeatData, frame: number, fps: number, options: {decayBeats?: number; durationMs?: number} = {}): BeatInfo {
  const ms = frameToMs(frame, fps)
  const grid = beatGrid(beats, options.durationMs)
  let lo = 0, hi = grid.length - 1, idx = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (msToFrame(grid[mid], fps) <= frame) { idx = mid; lo = mid + 1 } else hi = mid - 1
  }
  const interval = beatInterval(beats) ?? 500
  const decayFrames = Math.max(2, ((options.decayBeats ?? 0.35) * interval / 1000) * fps)
  const beatMs = idx >= 0 ? grid[idx] : null
  const since = beatMs === null ? Infinity : frame - msToFrame(beatMs, fps)
  const pulse = since === Infinity ? 0 : Math.pow(Math.max(0, 1 - since / decayFrames), 2)
  const downs = downbeatGrid(beats, options.durationMs)
  const isDownbeat = beatMs !== null && downs.some((d) => Math.abs(d - beatMs) <= interval * 0.25)
  return {beatIndex: idx, beatMs, sinceBeat: since === Infinity ? 0 : since, pulse, isDownbeat,
    section: sectionAt(beats, ms)?.role ?? 'build', energy: energyAt(beats, ms)}
}

/** 切点对拍率：|切点 − 最近拍点帧| ≤ tolerance 的比例。出片自检用。 */
export function beatHitRate(cutFrames: number[], beats: BeatData, fps: number, tolerance = 2, durationMs?: number): number {
  if (!cutFrames.length) return 1
  return beatAlignment(cutFrames, beats, fps, tolerance, durationMs).within
}

/**
 * 切点对拍明细：每个切点到最近真实拍点的帧差（负数 = 比拍点早，提前 1 帧应为 -1 左右）。
 *
 * @returns within：|差| ≤ tolerance 的比例；offsets：每个切点的帧差（保留两位小数）
 */
export function beatAlignment(cutFrames: number[], beats: BeatData, fps: number, tolerance = 2, durationMs?: number): {within: number; offsets: number[]} {
  const exact = beatGrid(beats, durationMs).map((ms) => (ms / 1000) * fps)
  if (!cutFrames.length || !exact.length) return {within: 0, offsets: []}
  const offsets = cutFrames.map((f) => {
    let best = Infinity
    for (const b of exact) if (Math.abs(f - b) < Math.abs(best)) best = f - b
    return Math.round(best * 100) / 100
  })
  return {within: offsets.filter((o) => Math.abs(o) <= tolerance).length / offsets.length, offsets}
}

function dedupe(frames: number[]): number[] {
  const out: number[] = []
  for (const f of [...frames].sort((a, b) => a - b)) if (out[out.length - 1] !== f) out.push(f)
  return out
}

/**
 * 从整首歌里截一段做短片：把节拍数据平移到「片段时间轴」（片段第 0 毫秒 = 歌曲 fromMs），之后 BeatCut、sections、energyAt、
 * useBeat 都直接用返回值，**不用再自己加减偏移**（RC6 / RC13：上一轮手写帧号偏移，切点落段外、声音错位）。
 * 声音用 <SongClip src fromMs toMs /> 播同一段（内部按成片 fps 换算），两边都只写毫秒。
 *
 * 区间非法时抛中文错误：说清哪个参数、歌有多长、怎么改。
 *
 * @example
 * const beats = useBeatAnalysis('analysis/song.beats.json'); if (!beats) return null
 * const clip = clipBeats(beats, {fromMs: 60000, toMs: 90000})   // 片长 = msToFrame(clip.durationMs, fps)
 * <SongClip src="uploads/song.mp3" fromMs={60000} toMs={90000} />
 * <BeatCut beats={clip} every={2}>{shots}</BeatCut>
 */
export function clipBeats(beats: BeatData, range: {fromMs: number; toMs?: number}): BeatData {
  const total = typeof beats.durationMs === 'number' && beats.durationMs > 0 ? beats.durationMs : null
  const {fromMs} = range
  const toMs = range.toMs ?? total ?? NaN
  const sec = (ms: number) => `${(ms / 1000).toFixed(2)} 秒`
  if (!Number.isFinite(fromMs) || fromMs < 0) throw new Error(`clipBeats 的 fromMs 要是 ≥0 的毫秒数，收到 ${fromMs}。例：从第 60 秒开始写 fromMs: 60000。`)
  if (!Number.isFinite(toMs)) throw new Error('clipBeats 需要 toMs（毫秒）：节拍数据里没有歌曲总长，没法默认截到结尾。')
  if (fromMs > 0 && fromMs < 1000 && toMs < 1000) throw new Error(`clipBeats 的区间 ${fromMs}–${toMs} 看起来是秒而不是毫秒；60 秒请写 60000。`)
  if (toMs <= fromMs) throw new Error(`clipBeats 的 toMs（${sec(toMs)}）必须大于 fromMs（${sec(fromMs)}）。`)
  if (total !== null && fromMs >= total) throw new Error(`clipBeats 的 fromMs（${sec(fromMs)}）超出了歌曲长度（${sec(total)}），请把起点放在 0–${total} 毫秒之间。`)
  const end = total !== null ? Math.min(toMs, total) : toMs
  const inRange = (ms: number) => ms >= fromMs && ms < end
  const shift = (list: number[] | null | undefined) => (list ? list.filter(inRange).map((ms) => Math.round(ms - fromMs)) : list)
  const segments = beats.segments
    ? beats.segments.filter((s) => s.endMs > fromMs && s.startMs < end)
      .map((s) => ({...s, startMs: Math.max(0, s.startMs - fromMs), endMs: Math.min(end, s.endMs) - fromMs}))
    : beats.segments
  /* 手填数据（没有 beatsMs）：首拍按间隔推到片段里第一拍 */
  let firstBeatMs = beats.firstBeatMs ?? null
  if (!beats.beatsMs?.length && typeof firstBeatMs === 'number' && typeof beats.beatIntervalMs === 'number' && beats.beatIntervalMs > 0) {
    const k = Math.max(0, Math.ceil((fromMs - firstBeatMs) / beats.beatIntervalMs))
    firstBeatMs = firstBeatMs + k * beats.beatIntervalMs - fromMs
  } else if (beats.beatsMs?.length) {
    const first = beats.beatsMs.find(inRange)
    firstBeatMs = first === undefined ? null : first - fromMs
  }
  return {...beats, beatsMs: shift(beats.beatsMs), downbeatsMs: shift(beats.downbeatsMs), segments, firstBeatMs, durationMs: Math.round(end - fromMs)}
}
