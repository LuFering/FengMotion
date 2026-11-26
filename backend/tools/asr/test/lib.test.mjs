import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanToken, mergeSubwords, punctuateByPauses, toCaptions, toSentences, isNoSpeech, meaningfulCount, mergeCloseSegments, ownedWindowSec } from '../lib.mjs'

const tok = (text, startSec, segmentEndSec = 10) => ({ text, startSec, segmentEndSec })

test('token 清洗：去掉 <sil> 等特殊符号，▁ 换成空格', () => {
  assert.equal(cleanToken('<sil>'), '')
  assert.equal(cleanToken('<unk>'), '')
  assert.equal(cleanToken('▁HELLO'), ' HELLO')
  assert.equal(cleanToken('好'), '好')
  assert.equal(cleanToken(undefined), '')
})

test('英文子词并进词首，中文不合并，跨段不合并', () => {
  const out = mergeSubwords([tok(' AB', 1), tok('OUT', 1.1), tok('好', 1.3), tok(' OK', 1.5, 10), tok('AY', 1.6, 20)])
  assert.deepEqual(out.map((t) => t.text), [' ABOUT', '好', ' OK', 'AY'])
  assert.equal(out[0].startSec, 1)
})

test('按停顿加标点：段内停顿 ≥0.38 秒逗号（长停顿也只是逗号）、段尾句号，不改入参', () => {
  const tokens = [tok('甲', 0), tok('乙', 0.2), tok('丙', 0.6), tok('丁', 1.3), tok('戊', 1.5), tok('己', 3, 4)]
  const out = punctuateByPauses(tokens)
  assert.deepEqual(out.map((t) => t.text), ['甲', '乙，', '丙，', '丁', '戊。', '己。'])
  assert.equal(tokens[1].text, '乙')
})

test('Caption：取到下一个字起点但最长 400ms，字段齐全，confidence 为 null', () => {
  const caps = toCaptions([tok('可', 0.06, 1.0), tok('能', 0.18, 1.0), tok('啊', 5.0, 5.2)])
  assert.deepEqual(caps[0], { text: '可', startMs: 60, endMs: 180, timestampMs: 60, confidence: null })
  assert.equal(caps[1].endMs, 580)
  assert.equal(caps[2].endMs, 5200)
})

test('Caption：空白 token 丢弃', () => {
  assert.equal(toCaptions([tok(' ', 1, 2), tok('好', 1.2, 2)]).length, 1)
})

test('断句：句末标点断、长停顿断、超过 2 秒在逗号处断', () => {
  const caps = [
    { text: '甲', startMs: 0, endMs: 200 }, { text: '乙。', startMs: 200, endMs: 400 },
    { text: '丙', startMs: 1500, endMs: 1700 },
    { text: '丁', startMs: 1700, endMs: 1900 },
  ]
  const s = toSentences(caps)
  assert.deepEqual(s.map((x) => x.text), ['甲乙。', '丙丁'])
  assert.deepEqual([s[1].startMs, s[1].endMs, s[1].firstCaption, s[1].lastCaption], [1500, 1900, 2, 3])
  const long = Array.from({ length: 40 }, (_, i) => ({ text: i === 35 ? '字，' : '字', startMs: i * 200, endMs: i * 200 + 200 }))
  assert.deepEqual(toSentences(long).map((x) => x.lastCaption), [35, 39])
})

test('无语音判定：音乐语音占比低、语音太短、有效字太少', () => {
  assert.equal(isNoSpeech(0, 0, 0), true)
  assert.equal(isNoSpeech(0.9, 0.5, 2), true)
  assert.equal(isNoSpeech(0.6, 10, 3), true)
  assert.equal(isNoSpeech(0.983, 28.4, 130), false)
})

test('有效字数去掉标点与单字语气词', () => {
  assert.equal(meaningfulCount([{ text: '嗯，' }, { text: '啊' }, { text: '好。' }, { text: '，' }]), 1)
})

test('VAD 段合并：缝 < 0.25 秒并成一段（一个字被切两半），长缝不并，合并后不超过 30 秒，不改入参', () => {
  const SR = 16000
  // 实测：0–26.396 s 与 26.462–28.832 s 只隔 66 ms
  const segs = [{ start: 0, len: 422336 }, { start: 423392, len: 37920 }, { start: 480000, len: 16000 }]
  const out = mergeCloseSegments(segs, SR)
  assert.deepEqual(out, [{ start: 0, len: 461312 }, { start: 480000, len: 16000 }])
  assert.equal(segs[0].len, 422336)
  const long = [{ start: 0, len: 29 * SR }, { start: 29 * SR + 100, len: 2 * SR }]
  assert.equal(mergeCloseSegments(long, SR).length, 2)
  assert.deepEqual(mergeCloseSegments([], SR), [])
})

test('段归属窗口：以相邻段间隙中点为界，首段左开、末段右开', () => {
  const SR = 10
  const segs = [{ start: 0, len: 10 }, { start: 20, len: 10 }, { start: 40, len: 10 }]
  assert.deepEqual(ownedWindowSec(segs, 0, SR), [-Infinity, 1.5])
  assert.deepEqual(ownedWindowSec(segs, 1, SR), [1.5, 3.5])
  assert.deepEqual(ownedWindowSec(segs, 2, SR), [3.5, Infinity])
  assert.deepEqual(ownedWindowSec([{ start: 0, len: 5 }], 0, SR), [-Infinity, Infinity])
})
