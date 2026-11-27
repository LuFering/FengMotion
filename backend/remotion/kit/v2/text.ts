/**
 * 文字切分（纯函数，不依赖 remotion）：中文没有空格，逐字动画与字幕都要先切成「单位」。
 *
 * 规则：汉字/假名/韩文每字一个单位；连续的英文字母、数字（含小数点、%、单位如 dB/mAh）合成一个单位；
 * 标点并到前一个单位上（不单独占一拍）；空格保留在下一个英文单词前面。
 *
 * @example splitCjk('降噪-42dB，续航36h') // ['降','噪','-42dB，','续','航','36h']
 */

const CJK = /[㐀-鿿豈-﫿぀-ヿ가-힯]/
const WORD = /[A-Za-z0-9À-ɏ]/
/** 开括号、开引号：跟后一个单位走。 */
const OPEN = /[（(「『《〈“‘]/
const PUNCT = /[，,。.、；;：:！!？?…"“”‘’（）()「」『』《》〈〉\-—~～·%°+＋\/]/

export function splitCjk(text: string): string[] {
  const out: string[] = []
  const chars = Array.from(text)
  let i = 0
  let pendingSpace = ''
  let open = ''
  while (i < chars.length) {
    const ch = chars[i]
    if (OPEN.test(ch)) { open += ch; i++; continue }
    if (/\s/.test(ch)) { pendingSpace = ' '; i++; continue }
    if (CJK.test(ch)) { out.push(open + ch); open = ''; pendingSpace = ''; i++; continue }
    /* 数字前的正负号、货币符号跟数字走 */
    if (WORD.test(ch) || (/[-+¥$€£]/.test(ch) && WORD.test(chars[i + 1] ?? ''))) {
      let w = ch
      i++
      while (i < chars.length && (WORD.test(chars[i]) || (/[.,]/.test(chars[i]) && /[0-9]/.test(chars[i + 1] ?? '')) || chars[i] === '%')) { w += chars[i]; i++ }
      out.push((pendingSpace && out.length ? pendingSpace : '') + open + w)
      open = ''
      pendingSpace = ''
      continue
    }
    if (PUNCT.test(ch) && out.length) { out[out.length - 1] += ch; i++; continue }
    out.push(open + ch)
    open = ''
    pendingSpace = ''
    i++
  }
  if (open) { if (out.length) out[out.length - 1] += open; else out.push(open) }
  return out
}

/**
 * 关键词命中：给一串单位（字幕 token / splitCjk 结果）标出哪些属于关键词，供强调色使用。
 * 比较时忽略标点与空格；一个关键词可以跨多个单位（如逐字字幕里的「百万」）。
 *
 * @example markKeywords(['收','入','上','百','万'], ['百万']) // [false,false,false,true,true]
 */
export function markKeywords(units: string[], keywords: string[] = []): boolean[] {
  const strip = (s: string) => s.replace(/[\s，,。.、；;：:！!？?…"“”‘’（）()「」『』]/g, '')
  const marks = units.map(() => false)
  const words = keywords.map(strip).filter(Boolean)
  if (!words.length) return marks
  /* 拼出整串，记录每个字符属于哪个单位 */
  let joined = ''
  const owner: number[] = []
  units.forEach((u, idx) => { for (const ch of Array.from(strip(u))) { joined += ch; owner.push(idx) } })
  const flat = Array.from(joined)
  for (const w of words) {
    const wc = Array.from(w)
    for (let i = 0; i + wc.length <= flat.length; i++) {
      let ok = true
      for (let k = 0; k < wc.length; k++) if (flat[i + k].toLowerCase() !== wc[k].toLowerCase()) { ok = false; break }
      if (ok) for (let k = 0; k < wc.length; k++) marks[owner[i + k]] = true
    }
  }
  return marks
}

/** 去掉句中标点（，。、；：），保留？！，字幕默认用。 */
export function stripClausePunctuation(text: string): string {
  return text.replace(/[，,。、；;：:]/g, '')
}
