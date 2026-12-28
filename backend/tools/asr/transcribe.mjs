#!/usr/bin/env node
/**
 * FengMotion 本地离线转写（由后端调用，不进渲染运行时）。
 *
 * 用法：
 *   node transcribe.mjs --wav <16k 单声道 wav> --model <FireRedASR2-CTC 目录> --vad <silero_vad_v5.onnx>
 *                       --out <结果 json> [--threads 2]
 *
 * 流程（参数均为 2026-11-27 实测定下）：
 *   1. silero-vad v5 分段（单段最长 15 秒），间隔 < 0.25 秒的相邻段先合并（VAD 会把一个字切成两半）；
 *   2. 每段前后各补 0.3 秒原音、段尾再垫 0.5 秒静音后交给 FireRedASR2-CTC —— 不补边时
 *      开头的「可能」会被识别成「能」；
 *   3. 模型给逐字时间戳但不给标点：按停顿推断标点（lib.mjs punctuateByPauses）；
 *   4. 输出 @remotion/captions 的 Caption[] 与按句切分结果；VAD 语音占比过低判为无语音。
 *
 * 结果写文件而不是 stdout：长音频的 JSON 可能很大，管道读写互等会卡住。
 * 出错时退出码非 0，stderr 末行是一行 JSON {"error": "..."}。
 */
import { writeFileSync, renameSync, existsSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { cleanToken, mergeSubwords, punctuateByPauses, toCaptions, toSentences, isNoSpeech, meaningfulCount, ownedWindowSec, mergeCloseSegments } from './lib.mjs'

const require = createRequire(import.meta.url)
const SR = 16000
const PAD_SEC = 0.3
const TAIL_SEC = 0.5
export const TOOL_VERSION = 'asr-tool-v3'

function args(argv) {
  const out = {}
  for (let i = 2; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    out[key.slice(2)] = argv[i + 1]
    i++
  }
  return out
}

function need(opts, key) {
  const value = opts[key]
  if (!value) throw new Error(`缺少参数 --${key}`)
  return value
}

function requireFile(file) {
  if (!existsSync(file)) throw new Error(`文件不存在：${path.basename(file)}`)
  return file
}

async function main() {
  const opts = args(process.argv)
  const wavPath = requireFile(need(opts, 'wav'))
  const modelDir = need(opts, 'model')
  const vadModel = requireFile(need(opts, 'vad'))
  const outFile = need(opts, 'out')
  const threads = Math.max(1, Math.min(8, Number(opts.threads || 2)))

  const sherpa = require('sherpa-onnx-node')
  const t0 = Date.now()
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: SR, featureDim: 80 },
    modelConfig: {
      fireRedAsrCtc: { model: requireFile(path.join(modelDir, 'model.int8.onnx')) },
      tokens: requireFile(path.join(modelDir, 'tokens.txt')), numThreads: threads, provider: 'cpu', debug: 0,
    },
  })
  const loadMs = Date.now() - t0

  const wave = sherpa.readWave(wavPath)
  if (wave.sampleRate !== SR) throw new Error(`需要 16kHz 单声道 wav，实际 ${wave.sampleRate}Hz`)
  const all = wave.samples
  const vad = new sherpa.Vad({
    sileroVad: { model: vadModel, threshold: 0.5, minSpeechDuration: 0.25, minSilenceDuration: 0.3,
      maxSpeechDuration: 15, windowSize: 512 },
    sampleRate: SR, numThreads: 1, provider: 'cpu', debug: 0,
  }, 60)
  const segments = []
  const drain = () => {
    while (!vad.isEmpty()) {
      const s = vad.front(false)
      segments.push({ start: s.start, len: s.samples.length })
      vad.pop()
    }
  }
  for (let i = 0; i + 512 <= all.length; i += 512) { vad.acceptWaveform(all.subarray(i, i + 512)); drain() }
  vad.flush(); drain()

  const t1 = Date.now()
  const raw = []
  // 语音占比按 VAD 原始段算；识别按合并后的段跑（缝太短时 VAD 会把一个字切成两半）
  const speechSamples = segments.reduce((sum, s) => sum + s.len, 0)
  const units = mergeCloseSegments(segments, SR)
  for (let k = 0; k < units.length; k++) {
    const seg = units[k]
    // 补边重叠处的字只归一段，避免相邻段重复识别同一个字
    const [ownLo, ownHi] = ownedWindowSec(units, k, SR)
    const pad = Math.round(PAD_SEC * SR)
    const a = Math.max(0, seg.start - pad)
    const b = Math.min(all.length, seg.start + seg.len + pad)
    // 语音紧贴文件开头时前面没有原音可补：用静音补足，否则首字会被吞掉
    const lead = Math.max(0, pad - seg.start)
    const buffer = new Float32Array(lead + (b - a) + Math.round(TAIL_SEC * SR))
    buffer.set(all.subarray(a, b), lead)
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: SR, samples: buffer })
    recognizer.decode(stream)
    const r = recognizer.getResult(stream)
    const offset = (a - lead) / SR
    const segmentEndSec = b / SR
    ;(r.tokens || []).forEach((text, i) => {
      const ts = Array.isArray(r.timestamps) ? r.timestamps[i] : undefined
      const clean = cleanToken(text)
      if (!clean || !Number.isFinite(ts)) return
      const startSec = Math.max(0, ts + offset)
      if (startSec < ownLo || startSec >= ownHi) return
      raw.push({ text: clean, startSec, segmentEndSec })
    })
  }
  raw.sort((x, y) => x.startSec - y.startSec)
  const tokens = punctuateByPauses(mergeSubwords(raw))
  const asrMs = Date.now() - t1

  const captions = toCaptions(tokens)
  const speechSec = speechSamples / SR
  const speechRatio = all.length ? speechSamples / all.length : 0
  const noSpeech = isNoSpeech(speechRatio, speechSec, meaningfulCount(captions))
  const result = {
    tool: TOOL_VERSION,
    status: noSpeech ? 'no_speech' : 'ok',
    language: 'zh',
    durationMs: Math.round(all.length / SR * 1000),
    speechMs: Math.round(speechSec * 1000),
    speechRatio: Math.round(speechRatio * 1000) / 1000,
    punctuated: false,
    speechSegments: segments.map((s) => ({ startMs: Math.round(s.start / SR * 1000), endMs: Math.round((s.start + s.len) / SR * 1000) })),
    text: noSpeech ? '' : captions.map((c) => c.text).join('').trim(),
    captions: noSpeech ? [] : captions,
    sentences: noSpeech ? [] : toSentences(captions),
    elapsedMs: { load: loadMs, recognize: asrMs },
  }
  const temporary = `${outFile}.tmp-${process.pid}`
  writeFileSync(temporary, JSON.stringify(result))
  renameSync(temporary, outFile)
}

main().catch((error) => {
  process.stderr.write(JSON.stringify({ error: String(error?.message ?? error) }) + '\n')
  process.exit(1)
})
