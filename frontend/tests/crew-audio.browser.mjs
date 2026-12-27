// 用浏览器原生音频解码验证连续测量。全程在内存内生成测试混音。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const { chromium } = createRequire(import.meta.url)('playwright')
const { outputFiles } = await build({
  stdin: {
    contents: `export { decodeAudioPeaks } from './live-preview/harness/audioPeaks'
               export { quietSpans } from './src/features/workbench/model/crewReview'`,
    resolveDir: fileURLToPath(new URL('..', import.meta.url)),
  },
  bundle: true, write: false, format: 'iife', globalName: 'audit',
})
const browser = await chromium.launch()
try {
  const page = await browser.newPage()
  await page.addScriptTag({ content: outputFiles[0].text })
  const pins = await page.evaluate(async () => {
    const ctx = new AudioContext()
    const rate = ctx.sampleRate
    await ctx.close()
    const data = new ArrayBuffer(44 + rate * 5 * 4)
    const header = new DataView(data)
    const label = (at, name) => new Uint8Array(data, at, name.length).set(new TextEncoder().encode(name))
    const int = (at, value) => header.setUint32(at, value, true)
    label(0, 'RIFF')
    int(4, data.byteLength - 8)
    label(8, 'WAVEfmt ')
    int(16, 16)
    header.setUint16(20, 1, true)
    header.setUint16(22, 2, true)
    int(24, rate)
    int(28, rate * 4)
    header.setUint16(32, 4, true)
    header.setUint16(34, 16, true)
    label(36, 'data')
    int(40, data.byteLength - 44)
    // 左声道静音。右声道第 1 秒正常，随后 3 秒静音，最后 1 秒达到满幅。
    for (let i = 0; i < rate * 5; i++) {
      const amp = i < rate ? 5000 : i < 4 * rate ? 0 : 32767
      header.setInt16(46 + 4 * i, i % 100 < 50 ? amp : -amp, true)
    }
    const url = URL.createObjectURL(new Blob([data], { type: 'audio/wav' }))
    try { return audit.quietSpans(await audit.decodeAudioPeaks(url)) }
    finally { URL.revokeObjectURL(url) }
  })
  assert.deepEqual(pins.map(p => [p.time, p.end]), [[1, 4], [4, 5]])
  assert.match(pins[0].text, /偏低/)
  assert.match(pins[1].text, /满幅/)
  console.log('Chromium 双声道连续音量检查已通过', pins)
} finally { await browser.close() }
