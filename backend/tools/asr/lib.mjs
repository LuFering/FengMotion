/**
 * 转写结果整理（纯函数，不依赖 sherpa-onnx 原生包，便于单测）。
 *
 * 输入是 VAD 分段识别后的逐字 token（秒级起点），输出 @remotion/captions 的 Caption[]：
 * {text, startMs, endMs, timestampMs, confidence}。中文按字一个 Caption，英文按词一个 Caption
 * （以空格开头，与 Remotion 的分词约定一致），标点挂在前一个字上。
 *
 * 标点：FireRedASR2-CTC 不出标点，可商用的标点模型在 sherpa-onnx 里没有现成接口（见 docs/decisions
 * 转写选型），这里按停顿推断 —— 段内停顿较长处加逗号/句号、VAD 段尾加句号。它只是断句提示，
 * 字面以用户文案为准。
 */

/** 句末标点：遇到即断句。 */
const SENTENCE_END = /[。！？!?…]$/u
/** 句内停顿标点：句子过长时可以在这里断。 */
const CLAUSE_END = /[，,、；;：:]$/u
/** 单字没有可靠时长：最多持续这么久，不把后面的停顿算进字里。 */
const MAX_TOKEN_MS = 400
/** 句子超过这么长就在逗号处再切一刀：SRT 一条字幕不宜超过一屏（实测 6 秒阈值会出 9.6 秒的长句）。 */
const MAX_SENTENCE_MS = 2000
/** 相邻两字起点间隔达到这么久视为停顿（2026-11-27 实测：字间多为 0.10–0.30 s，停顿 0.40–0.72 s）。
    段内停顿只加逗号：实测停顿常落在半句中间（「是不是 / 收入」），按长停顿加句号会断错句。 */
export const COMMA_GAP_SEC = 0.38

/**
 * 清洗模型 token：去掉 <sil> 之类的特殊符号；BPE 词首记号 ▁ 换成空格。
 *
 * @param {string} raw 模型输出的 token
 * @returns {string} 清洗后的文本；不该进字幕时为空串
 */
export function cleanToken(raw) {
  if (typeof raw !== 'string') return ''
  if (/^<[^>]*>$/.test(raw.trim())) return ''
  return raw.replace(/▁/g, ' ')
}

/**
 * 合并英文子词：词中片段（不以空格开头、且前一个也是英文）并进前一个 token，起点取词首。
 *
 * @param {{text: string, startSec: number, segmentEndSec: number}[]} tokens 已清洗、按时间排序
 */
export function mergeSubwords(tokens) {
  const out = []
  for (const t of tokens) {
    if (!t.text) continue
    const prev = out[out.length - 1]
    const continuation = /^[A-Za-z0-9']/.test(t.text) && prev && /[A-Za-z0-9']$/.test(prev.text)
      && prev.segmentEndSec === t.segmentEndSec
    if (continuation) prev.text += t.text
    else out.push({ ...t })
  }
  return out
}

/**
 * 按停顿推断标点（不改入参）：段内停顿 ≥ {@link COMMA_GAP_SEC} 加逗号，VAD 段尾与全文末尾加句号。
 *
 * @param {{text: string, startSec: number, segmentEndSec: number}[]} tokens
 */
export function punctuateByPauses(tokens) {
  const out = tokens.map((t) => ({ ...t }))
  for (let i = 0; i < out.length; i++) {
    const t = out[i]
    const next = out[i + 1]
    let mark = ''
    if (!next || next.segmentEndSec !== t.segmentEndSec) mark = '。'
    else if (next.startSec - t.startSec >= COMMA_GAP_SEC) mark = '，'
    if (mark && !/[\p{P}]$/u.test(t.text)) t.text += mark
  }
  return out
}

/**
 * 逐字 token → Caption[]。
 *
 * @param {{text: string, startSec: number, segmentEndSec: number}[]} tokens 已按时间排序
 * @returns {{text: string, startMs: number, endMs: number, timestampMs: number, confidence: null}[]}
 */
export function toCaptions(tokens) {
  const captions = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const text = t.text
    if (!text || !text.trim()) continue
    const startMs = Math.max(0, Math.round(t.startSec * 1000))
    const next = tokens[i + 1]
    const segmentEndMs = Math.round(t.segmentEndSec * 1000)
    const limit = next && next.segmentEndSec === t.segmentEndSec ? Math.round(next.startSec * 1000) : segmentEndMs
    let endMs = Math.min(limit, startMs + MAX_TOKEN_MS)
    if (endMs <= startMs) endMs = startMs + 40
    // 模型不给逐字概率：confidence 按 Caption 类型保留 null
    captions.push({ text, startMs, endMs, timestampMs: startMs, confidence: null })
  }
  return captions
}

/**
 * Caption[] → 句子（按句末标点断；过长的句子在逗号处再断；跨段的长停顿也断）。
 *
 * @returns {{text: string, startMs: number, endMs: number, firstCaption: number, lastCaption: number}[]}
 */
export function toSentences(captions) {
  const sentences = []
  let start = 0
  const flush = (end) => {
    if (end < start) return
    const part = captions.slice(start, end + 1)
    sentences.push({ text: part.map((c) => c.text).join('').trim(), startMs: part[0].startMs,
      endMs: part[part.length - 1].endMs, firstCaption: start, lastCaption: end })
    start = end + 1
  }
  for (let i = 0; i < captions.length; i++) {
    const c = captions[i]
    const next = captions[i + 1]
    const gap = next ? next.startMs - c.endMs : 0
    const long = c.endMs - captions[start].startMs >= MAX_SENTENCE_MS
    if (!next || SENTENCE_END.test(c.text) || gap >= 600 || (long && CLAUSE_END.test(c.text))) flush(i)
  }
  return sentences
}

/** 相邻 VAD 段间隔短于这么久就合并：这不是真停顿，而是 VAD 把一个字切成了两半
    （2026-11-27 实测 silero-vad v5 在 26.40–26.46 s 只留 66 ms 缝，「爸」被前后两段各识别一次）。 */
export const MERGE_GAP_SEC = 0.25
/** 合并后单段最长：FireRedASR2-CTC 对长段没有硬限制，但过长的段内存与耗时都上升。 */
export const MERGE_MAX_SEC = 30

/**
 * 合并间隔过短的相邻 VAD 段（不改入参）。
 *
 * @param {{start: number, len: number}[]} segments 按时间排序的段（采样点）
 * @param {number} sampleRate 采样率
 * @returns {{start: number, len: number}[]}
 */
export function mergeCloseSegments(segments, sampleRate) {
  const out = []
  const maxGap = MERGE_GAP_SEC * sampleRate
  const maxLen = MERGE_MAX_SEC * sampleRate
  for (const seg of segments) {
    const prev = out[out.length - 1]
    if (prev) {
      const gap = seg.start - (prev.start + prev.len)
      const merged = seg.start + seg.len - prev.start
      if (gap < maxGap && merged <= maxLen) {
        prev.len = merged
        continue
      }
    }
    out.push({ start: seg.start, len: seg.len })
  }
  return out
}

/**
 * 某个 VAD 段「拥有」的时间窗（秒，左闭右开）：以相邻段间隙的中点为界。
 *
 * 每段识别前会前后各补一点原音（防吞首尾字），相邻两段离得近时补边互相重叠，
 * 重叠处的字会被两段各识别一次（2026-11-27 实测 silero-vad v5 出现「爸。爸。妈。妈」）。
 * 每个字只保留在拥有它起点的那一段里。
 *
 * @param {{start: number, len: number}[]} segments 按时间排序的段（采样点）
 * @param {number} index 段下标
 * @param {number} sampleRate 采样率
 * @returns {[number, number]} [lo, hi]；首段 lo 为 -Infinity，末段 hi 为 Infinity
 */
export function ownedWindowSec(segments, index, sampleRate) {
  const seg = segments[index]
  const prev = segments[index - 1]
  const next = segments[index + 1]
  const lo = prev ? (prev.start + prev.len + seg.start) / 2 / sampleRate : -Infinity
  const hi = next ? (seg.start + seg.len + next.start) / 2 / sampleRate : Infinity
  return [lo, hi]
}

/**
 * 无语音判定：VAD 语音占比低、或识别出的有效字太少，都视为没有人声（音乐、环境声）。
 * 实测（2026-11-27）：91 秒纯音乐语音占比 0.000，29 秒口播 0.983。
 *
 * @param {number} speechRatio VAD 语音占比 0–1
 * @param {number} speechSec VAD 语音总时长（秒）
 * @param {number} meaningful 去掉标点与语气词后的有效字数
 */
export function isNoSpeech(speechRatio, speechSec, meaningful) {
  if (speechSec < 1.0) return true
  if (speechRatio < 0.15) return true
  return meaningful < Math.max(3, speechSec * 0.8)
}

/** 有效字数：去掉标点与单字语气词（嗯、啊、呃……）。 */
export function meaningfulCount(captions) {
  return captions.filter((c) => {
    const core = c.text.replace(/[\p{P}\p{S}\s]/gu, '')
    return core && !/^[嗯啊呃哦唔噢哎诶]$/u.test(core)
  }).length
}
