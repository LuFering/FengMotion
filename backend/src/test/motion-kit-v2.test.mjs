/**
 * 动效组件包 kit v2 的纯函数测试（节拍、字幕、口播剪辑、版面几何），不起浏览器、不渲染。
 * kit 源码是 TypeScript、相对导入不带扩展名：这里注册一个只补 .ts/.tsx 扩展名的解析钩子，由 node 自带的类型擦除执行。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

registerHooks({
  resolve(spec, ctx, next) {
    if ((spec.startsWith('./') || spec.startsWith('../')) && !/\.[cm]?[jt]sx?$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
      for (const ext of ['.ts', '.tsx']) {
        const url = new URL(spec + ext, ctx.parentURL)
        if (existsSync(fileURLToPath(url))) return next(url.href, ctx)
      }
    }
    return next(spec, ctx)
  },
})

const here = path.dirname(fileURLToPath(import.meta.url))
const kit = path.resolve(here, '../../remotion/kit/v2')
const load = (name) => import(pathToFileURL(path.join(kit, name)).href)

const B = await load('beats.ts')
const C = await load('captions.ts')
const K = await load('cut.ts')
const G = await load('geometry.ts')
const P = await load('plan.ts')

/** 节奏有波动的歌：拍间隔在 440–560ms 之间摆动（按 BPM 累加会越往后越偏）。 */
function wobblyBeats() {
  const beatsMs = []
  let t = 480
  for (let i = 0; i < 160; i++) { beatsMs.push(Math.round(t)); t += 500 + 60 * Math.sin(i / 5) }
  return {
    version: 'beat-v1', status: 'ok', bpm: 120, firstBeatMs: 480, beatIntervalMs: 500,
    beatsMs, downbeatsMs: beatsMs.filter((_, i) => i % 4 === 0), durationMs: Math.round(t),
    segments: [
      { startMs: 0, endMs: 15000, kind: 'quiet', meanDb: -30 },
      { startMs: 15000, endMs: 40000, kind: 'rising', meanDb: -18 },
      { startMs: 40000, endMs: 62000, kind: 'climax', meanDb: -9 },
      { startMs: 62000, endMs: 70000, kind: 'quiet', meanDb: -34 },
      { startMs: 70000, endMs: Math.round(t), kind: 'falling', meanDb: -26 },
    ],
  }
}

test('beats: parseBeats 拦截秒当毫秒，status 非 ok 不给拍点', () => {
  assert.throws(() => B.parseBeats({ beatsMs: [0.5, 1, 1.5, 2, 2.5, 3], durationMs: 60000 }), /秒而不是毫秒/)
  assert.throws(() => B.parseBeats([1, 2, 3]), /需要节拍分析 JSON/)
  const none = B.parseBeats({ version: 'beat-v1', status: 'no_beat', bpm: 120, beatsMs: [500, 1000] })
  assert.deepEqual(none.beatsMs, [])
  assert.deepEqual(B.beatGrid(none), [])
  assert.deepEqual(B.cutsOnBeats(none, 30), [])
})

test('beats: 后端文件切点取真实拍点，默认提前 1–2 帧且全部在 ±2 帧内', () => {
  const beats = B.parseBeats(wobblyBeats())
  for (const fps of [25, 30, 60]) {
    const cuts = B.cutsOnBeats(beats, fps, { every: 2 })
    assert.ok(cuts.length > 60)
    const { within, offsets } = B.beatAlignment(cuts, beats, fps)
    assert.equal(within, 1, `fps=${fps} 有切点超出 ±2 帧`)
    assert.ok(offsets.every((o) => o <= 0 && o > -2.001), `fps=${fps} 切点应比拍点早 0–2 帧：${offsets.slice(0, 8)}`)
    assert.ok(cuts.every((f, i) => i === 0 || f > cuts[i - 1]), '切点严格递增')
  }
})

test('beats: 手填 BPM + 首拍按间隔补全拍网格', () => {
  const grid = B.beatGrid({ bpm: 120, firstBeatMs: 300, durationMs: 10000 })
  assert.equal(grid[0], 300)
  assert.equal(grid[1], 800)
  assert.ok(grid.at(-1) <= 10000 && grid.at(-1) > 9000)
  assert.equal(B.beatHitRate(B.cutsOnBeats({ bpm: 120, firstBeatMs: 300, durationMs: 10000 }, 30), { bpm: 120, firstBeatMs: 300, durationMs: 10000 }, 30), 1)
})

test('beats: 段落角色 intro/build/drop/break/outro 与 sectionPlan 帧区间', () => {
  const beats = B.parseBeats(wobblyBeats())
  assert.deepEqual(B.sections(beats).map((s) => s.role), ['intro', 'build', 'drop', 'break', 'outro'])
  assert.equal(B.sectionAt(beats, 45000).role, 'drop')
  assert.ok(B.energyAt(beats, 45000) > B.energyAt(beats, 5000))
  const plan = B.sectionPlan(beats, 30)
  const drop = plan.find((s) => s.role === 'drop')
  assert.equal(drop.from, 1200)
  assert.equal(drop.durationInFrames, 660)
  assert.ok(plan.every((s, i) => i === 0 || s.from === plan[i - 1].from + plan[i - 1].durationInFrames), '段落首尾相接')
  const info = B.beatInfoAt(beats, B.msToFrame(beats.beatsMs[100], 30), 30)
  assert.equal(info.beatIndex, 100)
  assert.ok(info.pulse > 0.9)
})

/** 逐字字幕：「大家好，我是小明。今天聊聊降噪耳机」，句末停顿 900ms。 */
function sampleCaptions() {
  const text = ['大', '家', '好，', '我', '是', '小', '明。', '今', '天', '聊', '聊', '降', '噪', '耳', '机']
  let t = 200
  return text.map((ch, i) => {
    const startMs = t
    const endMs = t + 260
    t = endMs + (i === 6 ? 900 : 20)
    return { text: ch, startMs, endMs, timestampMs: startMs, confidence: 0.9 }
  })
}

test('captions: 字段名写错 / 秒当毫秒直接报中文错', () => {
  assert.throws(() => C.normalizeCaptions([{ text: '好', start: 0.1, end: 0.3 }]), /startMs \/ endMs/)
  assert.throws(() => C.normalizeCaptions(sampleCaptions().map((c) => ({ ...c, startMs: c.startMs / 1000, endMs: c.endMs / 1000 }))), /秒/)
  assert.throws(() => C.normalizeCaptions({ captions: [] }), /不是 Caption 数组/)
  assert.equal(C.normalizeCaptions(sampleCaptions()).length, 15)
})

test('captions: 句号必换页、关键词跨字匹配、phraseStartMs', () => {
  const caps = sampleCaptions()
  const pages = C.paginateCaptions(caps, { keywords: ['降噪耳机'] })
  assert.equal(pages.length, 2)
  assert.equal(pages[0].tokens.map((t) => t.text).join(''), '大家好，我是小明。')
  assert.deepEqual(pages[1].tokens.filter((t) => t.keyword).map((t) => t.text), ['降', '噪', '耳', '机'])
  assert.ok(pages[0].endMs <= pages[1].startMs, '页不重叠')
  assert.equal(C.pageAt(pages, caps[8].startMs + 10), pages[1])
  assert.equal(C.phraseStartMs(caps, '聊聊降噪'), caps[9].startMs)
  assert.equal(C.phraseStartMs(caps, '不存在'), null)
  assert.deepEqual(C.markKeywordUnits(['收', '入', '上', '百', '万'], ['百万']), [false, false, false, true, true])
})

test('captions: normalizeSilences 接受数组与后端文件格式，拦截秒', () => {
  assert.deepEqual(C.normalizeSilences({ version: 'silence-v1', silences: [{ startMs: 3000, endMs: 3600 }, { startMs: 100, endMs: 400 }] }),
    [{ startMs: 100, endMs: 400 }, { startMs: 3000, endMs: 3600 }])
  assert.throws(() => C.normalizeSilences([{ startMs: 1.2, endMs: 1.8 }, { startMs: 3, endMs: 3.5 }]), /秒/)
  assert.throws(() => C.normalizeSilences('x'), /startMs, endMs/)
})

test('cut: 长停顿被压缩、字幕平移到成片时间轴且与片段表一致', () => {
  const caps = sampleCaptions()
  const cut = K.buildTalkingCut(caps)
  assert.ok(cut.removedMs >= 600, `应剪掉句末停顿，实际 ${cut.removedMs}ms`)
  assert.equal(cut.removedPauses >= 1, true)
  assert.ok(cut.durationMs < caps.at(-1).endMs)
  for (const c of cut.captions) {
    const seg = cut.segments.find((s) => c.startMs >= s.outStartMs && c.startMs < s.outEndMs)
    assert.ok(seg, `字幕「${c.text}」落在某个片段里`)
  }
  const src = caps[10]
  assert.equal(cut.mapMs(src.startMs), cut.captions.find((c) => c.text === src.text && c.timestampMs !== undefined && Math.abs(c.startMs - cut.mapMs(src.startMs)) < 1)?.startMs)
  const frames = K.cutFrames(cut.segments, 30)
  assert.ok(frames.every((f, i) => i === 0 || f.from === frames[i - 1].from + frames[i - 1].durationInFrames), '片段首尾相接、无黑帧')
})

test('cut: 声学静音参与判断（冲突以声音为准）', () => {
  const caps = sampleCaptions()
  /* 「今天」之间有一段字幕看不出的静音 */
  const gapStart = caps[7].endMs - 10
  const withSil = K.buildTalkingCut(caps, { silences: [{ startMs: gapStart, endMs: gapStart + 500 }] })
  const without = K.buildTalkingCut(caps)
  assert.ok(withSil.removedMs > without.removedMs, '给了静音区间后应多剪掉该段')
})

test('geometry: toRatio 只收数字（比例 / 像素），字符串与 NaN 报中文错误并给改法', () => {
  assert.equal(G.toRatio(0.4, 1920, 0.5), 0.4)
  assert.equal(G.toRatio(960, 1920, 0.5), 0.5)
  assert.equal(G.toRatio(undefined, 1920, 0.5), 0.5)
  assert.equal(G.toRatio(null, 1920, 0.5), 0.5)
  /* N-FE-B 查明：height="140%" 参与运算 → NaN。现在字符串直接拦下，提示里带参数名和改法 */
  assert.throws(() => G.toRatio('44%', 1920, 0.5, 'ProductHero.maxHeight'), /ProductHero\.maxHeight.*只收数字.*0\.44/)
  assert.throws(() => G.toRatio('960px', 1920, 0.5, 'ProductHero.y'), /像素请直接写数字.*960/)
  assert.throws(() => G.toRatio('auto', 1920, 0.5), /只收数字.*不传这个参数/)
  assert.throws(() => G.toRatio(Number.NaN, 1920, 0.5, 'KeywordCard.y'), /KeywordCard\.y.*不是有效数字/)
  assert.throws(() => G.toRatio(Infinity, 1920, 0.5), /不是有效数字/)
})

test('geometry: 横屏人物裁 9:16 时焦点居中、不露边', () => {
  /* 1920×1080 → 1080×1920：放大到高 1920，宽 3413，焦点在原片 0.5 → 正中 */
  assert.deepEqual(G.coverPosition(1080, 1920, 1920, 1080, 0.5, 0.4), { x: 50, y: 50 })
  const left = G.coverPosition(1080, 1920, 1920, 1080, 0.3, 0.4)
  assert.ok(left.x > 20 && left.x < 30, `焦点偏左应往左平移：${left.x}`)
  assert.equal(G.coverPosition(1080, 1920, 1920, 1080, 0, 0.4).x, 0, '焦点在最左时夹到 0，不露黑边')
  assert.equal(G.coverPosition(1080, 1920, 1920, 1080, 1, 0.4).x, 100)
  /* 同比例时等于普通全屏 */
  assert.deepEqual(G.coverPosition(1920, 1080, 3840, 2160, 0.2, 0.9), { x: 50, y: 50 })
})

test('kit v2 只依赖渲染运行时里有的包', () => {
  const allowed = new Set(['react', 'remotion', '@remotion/captions', '@remotion/media-utils', 'three'])
  for (const file of readdirSync(kit).filter((f) => /\.tsx?$/.test(f))) {
    const src = readFileSync(path.join(kit, file), 'utf8')
    for (const [, spec] of src.matchAll(/from\s+'([^'.][^']*)'/g)) {
      const ok = allowed.has(spec) || spec.startsWith('three/examples/jsm/')
      assert.ok(ok, `${file} 导入了运行时没有的包 ${spec}`)
    }
  }
})

test('kit v2 index 导出的名字都存在于源文件', () => {
  const index = readFileSync(path.join(kit, 'index.ts'), 'utf8')
  for (const [, names, from] of index.matchAll(/export \{([^}]+)\} from '(\.\/[^']+)'/g)) {
    const file = ['.ts', '.tsx'].map((e) => path.join(kit, from + e)).find(existsSync)
    assert.ok(file, `${from} 不存在`)
    const src = readFileSync(file, 'utf8')
    for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
      assert.match(src, new RegExp(`export (const|function|class|let) ${name}\\b|export \\{[^}]*\\b${name}\\b`), `${from} 没有导出 ${name}`)
    }
  }
})

test('plan: checkFits 放不下报错不截断、片尾空画面给告警（RC9）', () => {
  /* 口播实测：剪完 27.852s，合成写死 720 帧@25fps = 28.8s → 片尾约 0.95s 黑屏 */
  const under = P.checkFits(27852, 720, 25, '口播剪辑')
  assert.equal(under.ok, true)
  assert.ok(under.underflowMs > 900)
  assert.match(under.message, /没有画面（会黑屏）.*697 帧/)
  /* 反过来：合成比内容短 → ok=false，提示最少要多少帧，不悄悄截掉 */
  const over = P.checkFits(27852, 600, 25, '口播剪辑')
  assert.equal(over.ok, false)
  assert.match(over.message, /会被截掉.*至少 697/)
  /* 刚好放下（差不到一帧）：无提示 */
  assert.deepEqual(P.checkFits(27852, 836, 30), { ok: true, overflowMs: 0, underflowMs: 15, message: null })
})

test('plan: coverageGaps 找出会黑屏的空档', () => {
  assert.deepEqual(P.coverageGaps([{ from: 0, durationInFrames: 60 }, { from: 90, durationInFrames: 30 }], 150), [{ from: 60, to: 90 }, { from: 120, to: 150 }])
  assert.deepEqual(P.coverageGaps([{ from: 0, durationInFrames: 150 }], 150), [])
})

test('cut: 片段表按成片 fps 换帧，与源片帧率无关（RC6）', () => {
  /* RC6：上一轮按源片 25fps 算 startFrom，Remotion 按成片 30fps 解释 → 声音从 0.833 倍处起播。
     kit 只收毫秒，换帧统一用成片 fps：原片第 13.38s → 30fps 下第 401 帧 */
  const segs = [
    { srcStartMs: 0, srcEndMs: 5280, outStartMs: 0, outEndMs: 5280 },
    { srcStartMs: 13380, srcEndMs: 21680, outStartMs: 5400, outEndMs: 13700 },
  ]
  const f30 = K.cutFrames(segs, 30)
  assert.equal(f30[1].startFrom, 401)
  assert.equal(f30[1].from, 162)
  assert.equal(f30[0].from + f30[0].durationInFrames <= f30[1].from, true)
  /* 同一张表换到 25fps，原片秒数不变（startFrom/fps 相同） */
  const f25 = K.cutFrames(segs, 25)
  assert.ok(Math.abs(f25[1].startFrom / 25 - f30[1].startFrom / 30) < 0.04)
})

test('captions: 长句分页不切断叠词、常用词与关键词（口播实测「普普通 / 通」）', () => {
  const text = '其实呢自己只是一个普普通通的小员工然后按月领工资'
  const caps = Array.from(text).map((ch, i) => ({ text: ch, startMs: i * 200, endMs: i * 200 + 200, timestampMs: i * 200, confidence: null }))
  const pages = C.paginateCaptions(caps, { maxChars: 12, keywords: ['按月领工资'] })
  const joined = pages.map((p) => p.tokens.map((t) => t.text).join(''))
  assert.equal(joined.join(''), text, '分页不丢字')
  assert.ok(pages.every((p) => p.tokens.length <= 12), '每页不超过 maxChars')
  for (const word of ['普普通通', '然后', '按月领工资']) {
    assert.ok(joined.some((s) => s.includes(word)), `「${word}」不该被拆到两页：${joined.join(' / ')}`)
  }
  assert.ok(!joined.slice(1).some((s) => /^[的了呢]/.test(s)), '「的了呢」不放页首')
})

test('captions: 页内换行（按像素宽）不切常用词与关键词', () => {
  const units = Array.from('然后按月领工资其实看到')
  const groups = C.splitUnits(units.map(() => 100), 600, (m) => C.breakCost(units, m, { keywords: ['按月领工资'] }))
  const lines = groups.map((g) => g.map((i) => units[i]).join(''))
  assert.equal(lines.join(''), units.join(''))
  assert.ok(lines.some((l) => l.includes('按月领工资')), lines.join(' / '))
  assert.ok(lines.some((l) => l.includes('然后')), lines.join(' / '))
})

test('beats: clipBeats 把节拍与段落平移到片段时间轴，非法区间中文报错（RC6/RC13）', () => {
  const beats = B.parseBeats(wobblyBeats())
  const clip = B.clipBeats(beats, { fromMs: 20000, toMs: 50000 })
  assert.equal(clip.durationMs, 30000)
  assert.ok(clip.beatsMs.every((ms) => ms >= 0 && ms < 30000))
  assert.equal(clip.beatsMs[0], beats.beatsMs.find((ms) => ms >= 20000) - 20000)
  /* 切点在片段时间轴上仍全部落拍 */
  const cuts = B.cutsOnBeats(clip, 30, { every: 2 })
  assert.ok(B.beatHitRate(cuts, clip, 30) >= 0.9)
  assert.throws(() => B.clipBeats(beats, { fromMs: 20, toMs: 50 }), /秒而不是毫秒/)
  assert.throws(() => B.clipBeats(beats, { fromMs: 50000, toMs: 20000 }), /必须大于/)
  assert.throws(() => B.clipBeats(beats, { fromMs: 999999, toMs: 1000000 }), /超出了歌曲长度/)
})

test('geometry: calloutElbowY 标注压到产品框才抬高拐点，不重叠/不传 avoid 原样返回，抬到顶停在安全区', () => {
  const pods = { x0: 296, y0: 871, x1: 784, y1: 1194 }
  const text = { x0: 80, y0: 760, x1: 520, y1: 915 }
  // 不传 avoid：旧用法不变
  assert.equal(G.calloutElbowY(845, text, 690, 540, null, 24, 200), 845)
  // 产品片 36h 实测场景：说明文字压在左耳机上 → 文字底边抬到产品顶上方 gap 处
  const y = G.calloutElbowY(845, text, 690, 540, pods, 24, 200)
  assert.equal(y, 777)
  assert.ok(text.y1 + (y - 845) <= pods.y0 - 24)
  // 文字与引线都在产品外：不动
  assert.equal(G.calloutElbowY(400, { x0: 80, y0: 315, x1: 280, y1: 470 }, 290, 200, pods, 24, 200), 400)
  // 水平引线穿过产品框（文字不重叠）也要抬
  assert.ok(G.calloutElbowY(900, { x0: 820, y0: 815, x1: 1000, y1: 950 }, 500, 810, pods, 24, 200) < pods.y0)
  // 产品顶太高、抬不下：停在安全区 minY（文字顶 = minY），不出画
  const high = { x0: 296, y0: 250, x1: 784, y1: 900 }
  const yh = G.calloutElbowY(845, text, 690, 540, high, 24, 200)
  assert.equal(yh - (845 - 760), 200)
})

test('film-post: 双画布光学后处理预设与覆盖解析正确且不篡改原预设', async () => {
  const FP = await load('film-post.ts')
  assert.ok(FP.FILM_POST_PRESETS.cinema.bloom > 0)
  assert.ok(FP.FILM_POST_PRESETS.anime80s.scan > 0)
  assert.equal(FP.FILM_POST_PRESETS.cinema.scan, 0)
  const custom = FP.resolveFilmPostOptions('anime80s', { bloom: 1.15, tint: [1, 0.9, 0.85] })
  assert.equal(custom.bloom, 1.15)
  assert.deepEqual(custom.tint, [1, 0.9, 0.85])
  assert.notEqual(FP.FILM_POST_PRESETS.anime80s.bloom, 1.15)
  custom.shadowTint[0] = 0.99
  assert.notEqual(FP.FILM_POST_PRESETS.anime80s.shadowTint[0], 0.99)
})

test('cinema3d-presets: 3D 电影预设解析、覆盖隔离与确定性 mulberry32 正确', async () => {
  const C3 = await load('cinema3d-presets.ts')
  assert.ok(C3.CINEMA3D_PRESETS.noirRain.bloomThreshold >= 0.8)
  assert.equal(C3.CINEMA3D_PRESETS.cleanCinema.letterbox, 0)
  const merged = C3.resolveCinema3DOptions('noirRain', { exposure: 1.25, shadowTint: [0.8, 0.9, 1.1] })
  assert.equal(merged.exposure, 1.25)
  assert.notEqual(C3.CINEMA3D_PRESETS.noirRain.exposure, 1.25)
  merged.shadowTint[0] = 0.5
  assert.notEqual(C3.CINEMA3D_PRESETS.noirRain.shadowTint[0], 0.5)
  const r1 = C3.mulberry32(42)
  const r2 = C3.mulberry32(42)
  assert.deepEqual([r1(), r1(), r1()], [r2(), r2(), r2()])
})

test('cel80: 色指定派生隔离、夜景防粉红皮肤与飘带/肢体数学点集正确', async () => {
  const Core = await load('cel80-core.ts')
  const Head = await load('cel80-head.ts')
  const nightDefault = Core.createCelPalette('night')
  assert.equal(nightDefault.skin.f, '#e9c9c4')

  const originalScarf = Core.CEL80_BASE_PALETTE.scarf.f
  const custom = Core.createCelPalette('dawn', {
    scarf: { f: '#f5b041', s: '#b9770e', h: '#fdebd0', l: '#5d3a04' },
  })
  assert.notEqual(custom.scarf.f, originalScarf)
  assert.equal(Core.CEL80_BASE_PALETTE.scarf.f, originalScarf)

  const a = Core.celRng(9)
  const b = Core.celRng(9)
  assert.deepEqual([a(), a(), a()], [b(), b(), b()])

  const spine = Core.celFlutter(0, 0, Math.PI, 200, 10, 12, 1, 0.5)
  const ribbon = Core.celRibbon(spine, (u) => (1 - u) * 30 + 2)
  assert.equal(spine.length, 10)
  assert.equal(ribbon.length, 20)
  assert.equal(Core.celLimb([0, 0], [100, 0], 24, 16).length, 10)
  assert.ok(Head.CEL80_EXPR.determined && Head.CEL80_EXPR.closed)
})

test('hitRegions: norm/px 归一化、越界裁切、收集器挂载与 3D 投影转矩形', async () => {
  const HR = await load('hitRegions.ts')
  // px 归一化 + 边界裁切
  const px = HR.normalizeHitRegion(
    { id: 'cup', label: '咖啡杯', unit: 'px', rect: { x: 960, y: 540, w: 384, h: 216 }, kind: 'prop', src: 'src/business.ts:40:3' },
    { width: 1920, height: 1080 },
  )
  assert.ok(Math.abs(px.rect.x - 0.5) < 1e-6 && Math.abs(px.rect.y - 0.5) < 1e-6)
  assert.ok(Math.abs(px.rect.w - 0.2) < 1e-6 && Math.abs(px.rect.h - 0.2) < 1e-6)
  assert.equal(px.z, 0)
  assert.equal(px.src, 'src/business.ts:40:3')

  // 无效输入过滤
  assert.equal(HR.normalizeHitRegion({ id: '', label: 'x', rect: { x: 0, y: 0, w: 0.2, h: 0.2 } }), null)
  assert.equal(HR.normalizeHitRegion({ id: 'z', label: '零面积', rect: { x: 0.2, y: 0.2, w: 0, h: 0.1 } }), null)
  assert.equal(HR.normalizeHitRegion({ id: 'oob', label: '越界', rect: { x: 1.5, y: 0, w: 0.2, h: 0.2 } }), null)

  // createHitCollector + commit + clear
  const host = {}
  const collector = HR.createHitCollector(12, { width: 1000, height: 1000 })
  collector.add({ id: 'box', label: '纸箱', unit: 'px', rect: { x: 100, y: 200, w: 300, h: 400 }, z: 2 })
  collector.commit(host)
  assert.equal(host[HR.HIT_REGIONS_PROP].frame, 12)
  assert.equal(host[HR.HIT_REGIONS_PROP].regions.length, 1)
  const boxRect = host[HR.HIT_REGIONS_PROP].regions[0].rect
  assert.ok(Math.abs(boxRect.x - 0.1) < 1e-6 && Math.abs(boxRect.y - 0.2) < 1e-6)
  assert.ok(Math.abs(boxRect.w - 0.3) < 1e-6 && Math.abs(boxRect.h - 0.4) < 1e-6)
  HR.clearHitRegions(host)
  assert.equal(host[HR.HIT_REGIONS_PROP], undefined)

  // 3D NDC -> 2D Rect
  const rect3d = HR.rectFromProjectedPoints([
    HR.projectPoint3D(-0.5, 0.5),
    HR.projectPoint3D(0.5, -0.5),
  ])
  assert.deepEqual(rect3d, { x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
})

test('manifest: defineFilmManifest 自动排帧、校验报错、NativeTimeline 转换与切片', async () => {
  const MF = await load('manifest.ts')
  const manifest = MF.defineFilmManifest({
    fps: 30,
    width: 1920,
    height: 1080,
    shots: [
      { id: 'intro', label: '开场', durationInFrames: 60, track: { id: 'shots', name: '镜头' }, contentKey: 'v1' },
      { id: 'body', label: '正片', durationInFrames: 90, track: { id: 'shots', name: '镜头' }, contentKey: 'v2' },
      { id: 'bgm', label: '配乐', from: 0, durationInFrames: 150, track: '配乐', kind: 'audio' },
    ],
  })
  assert.equal(manifest.durationInFrames, 150)
  assert.equal(manifest.shots[1].from, 60)
  assert.equal(manifest.shots[1].to, 150)

  const timeline = MF.manifestToNativeTimeline(manifest)
  assert.equal(timeline.schemaVersion, 1)
  assert.equal(timeline.timeUnit, 'seconds')
  assert.equal(timeline.tracks.length, 2)
  assert.equal(timeline.tracks[0].clips.length, 2)

  const slices = MF.manifestShotSlices(manifest)
  assert.deepEqual(slices.map((s) => [s.id, s.from, s.to]), [['intro', 0, 60], ['body', 60, 150]])

  // 重复 id / 非法时长报错
  assert.throws(() => MF.defineFilmManifest({
    fps: 30, width: 1920, height: 1080,
    shots: [
      { id: 'dup', label: 'a', durationInFrames: 30 },
      { id: 'dup', label: 'b', durationInFrames: 30 },
    ],
  }), /重复镜头 id/)
  assert.throws(() => MF.defineFilmManifest({
    fps: 30, width: 1920, height: 1080, durationInFrames: 50,
    shots: [{ id: 'over', label: '超界', durationInFrames: 60 }],
  }), /越界/)
})
