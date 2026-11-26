import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'

let server
let display

before(async () => {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent' })
  display = await server.ssrLoadModule('/src/features/fx/model/fxDisplay.ts')
})

after(async () => { await server?.close() })

const t = (id, category) => ({ id, name: id, category, categoryLabel: '' })

test('分段顺序：运镜、转场、粒子在前，合成在最后，空段不出现', () => {
  const list = [t('c1', 'compositing'), t('s1', 'stylize'), t('p1', 'particles'), t('cam1', 'camera'), t('ty1', 'typography'), t('tr1', 'transition')]
  const groups = display.groupByCategory(list)
  assert.deepEqual(groups.map((g) => g.id), ['camera', 'transition', 'particles', 'typography', 'stylize', 'compositing'])
  assert.equal(groups.find((g) => g.id === 'camera').label, '运镜')
})

test('去前缀：只删紧跟大写或数字的类名前缀，不误删、不删成空串', () => {
  assert.equal(display.stripCategoryPrefix('TransitionBlinds', 'transition'), 'Blinds')
  assert.equal(display.stripCategoryPrefix('ParticleSnow', 'particles'), 'Snow')
  assert.equal(display.stripCategoryPrefix('Text3DFlip', 'typography'), '3DFlip')
  assert.equal(display.stripCategoryPrefix('Textures', 'typography'), 'Textures')
  assert.equal(display.stripCategoryPrefix('wipe-transitions', 'transition'), 'wipe-transitions')
  assert.equal(display.stripCategoryPrefix('TransitionBlinds', 'compositing'), 'TransitionBlinds')
  assert.equal(display.stripCategoryPrefix('Transition', 'transition'), 'Transition')
})

test('卡片标题：有短名时标题为短名、副名为原名；无短名时只显示原名', () => {
  assert.deepEqual(display.cardTitle({ name: 'ParticleSnow', category: 'particles' }, true), { title: '飘雪', original: 'Snow' })
  assert.deepEqual(display.cardTitle({ name: 'ParticleSnow', category: 'particles' }, false), { title: '飘雪', original: 'ParticleSnow' })
  assert.deepEqual(display.cardTitle({ name: 'wipe-transitions', category: 'transition' }, true), { title: 'Wipe Transitions', original: null })
  assert.deepEqual(display.cardTitle({ name: 'TextGlitch', category: 'typography' }, true), { title: 'Glitch', original: null })
})

test('短名对照表覆盖全部 10 个粒子与 10 个 remotion 转场', () => {
  const keys = Object.keys(display.SHORT_NAMES)
  assert.equal(keys.filter((k) => k.startsWith('Particle')).length, 10)
  assert.equal(keys.filter((k) => k.startsWith('Transition')).length, 10)
  assert.ok(Object.values(display.SHORT_NAMES).every((v) => v.trim().length > 0))
})

/* 2026-11-24 本机目录实测的全部转场 25 条、粒子 10 条 */
const REAL_TRANSITIONS = ['TransitionBlinds', 'TransitionBoxReveal', 'TransitionCircleWipe', 'TransitionDiagonalSlice', 'TransitionFlash', 'TransitionGlitch', 'TransitionLineSweep', 'TransitionLiquidMorph', 'TransitionShutter', 'TransitionZoomBlur', 'bottom-push-stack-wipe', 'card-flip-reveal', 'card-flock-tumble', 'circle-match-iris', 'gradient-transition', 'line-carry-transition', 'mosaic-reframe', 'page-turn-transitions', 'print-texture-transitions', 'shot-transitions', 'tear-streak-transitions', 'transition-hidden-cut', 'transition-travel', 'white-flash-logo-simplify-cut', 'wipe-transitions']
const REAL_PARTICLES = ['ParticleBubbles', 'ParticleConfetti', 'ParticleFireworks', 'ParticleLightning', 'ParticleMagneticField', 'ParticleSakura', 'ParticleShootingStars', 'ParticleSmoke', 'ParticleSnow', 'ParticleSparks']

test('小组：真实 25 条转场、10 条粒子全部归组，没有「其他」，每条只登记一次', () => {
  for (const [cat, names, ids] of [['transition', REAL_TRANSITIONS, ['wipe', 'flash', 'morph', 'motion']], ['particles', REAL_PARTICLES, ['celebrate', 'nature', 'energy']]]) {
    const subs = display.groupBySubgroup(names.map((n) => t(n, cat)), cat)
    assert.deepEqual(subs.map((s) => s.id), ids)
    assert.equal(subs.reduce((n, s) => n + s.items.length, 0), names.length)
    const registered = display.SUBGROUPS[cat].flatMap((d) => d.names)
    assert.equal(new Set(registered).size, registered.length, `${cat} 有重复登记`)
    assert.deepEqual([...registered].sort(), [...names].sort())
  }
})

test('小组：组内保持传入顺序，未登记条目进「其他」，无小组表的分类返回 null', () => {
  const subs = display.groupBySubgroup([t('ParticleSnow', 'particles'), t('ParticleNew', 'particles'), t('ParticleSakura', 'particles')], 'particles')
  assert.deepEqual(subs.map((s) => [s.id, s.items.map((i) => i.id)]), [['nature', ['ParticleSnow', 'ParticleSakura']], ['other', ['ParticleNew']]])
  assert.equal(subs.at(-1).label, '其他')
  assert.equal(display.groupBySubgroup([t('x', 'camera')], 'camera'), null)
})

const s = (id, sourceProject, categoryLabel) => ({ id, name: id, category: 'compositing', sourceProject, categoryLabel })

test('合成横排：按来源+子类分组，大组在前，同数保持首次出现顺序，空子类归到来源名下', () => {
  const rows = display.groupBySource([s('a', 'remotion-scenes', 'Logo'), s('b', 'video-shotcraft', 'opening'), s('c', 'video-shotcraft', 'opening'), s('d', 'lemo', ''), s('e', 'remotion-scenes', 'Logo'), s('f', 'remotion-scenes', 'UI')])
  assert.deepEqual(rows.map((r) => [r.label, r.items.map((i) => i.id)]), [['Logo', ['a', 'e']], ['opening', ['b', 'c']], ['lemo', ['d']], ['UI', ['f']]])
  assert.equal(rows[0].source, 'remotion-scenes')
})

test('段布局：合成搜索时平铺、不搜索时横排；转场为小组；墙面顺序与布局一致且不丢条目', () => {
  const comp = [s('a', 'p', 'X'), s('b', 'p', 'Y'), s('c', 'p', 'Y')]
  assert.equal(display.sectionLayout(comp, 'compositing', true).mode, 'flat')
  assert.equal(display.sectionLayout(comp, 'compositing', false).mode, 'rows')
  assert.equal(display.sectionLayout([t('TransitionFlash', 'transition')], 'transition', false).mode, 'sub')
  assert.equal(display.sectionLayout([t('x', 'camera')], 'camera', false).mode, 'flat')
  const groups = [{ id: 'transition', category: 'transition', items: [t('TransitionZoomBlur', 'transition'), t('TransitionBlinds', 'transition')] }, { id: 'compositing', category: 'compositing', items: comp }]
  assert.deepEqual(display.wallOrder(groups, false).map((i) => i.id), ['TransitionBlinds', 'TransitionZoomBlur', 'b', 'c', 'a'])
  assert.deepEqual(display.wallOrder(groups, true).map((i) => i.id), ['TransitionBlinds', 'TransitionZoomBlur', 'a', 'b', 'c'])
  /* 按细分类分的段（镜头 / 创作风格）没有 category：段内平铺，顺序不变 */
  assert.equal(display.sectionLayout(comp, undefined, false).mode, 'flat')
  assert.deepEqual(display.wallOrder([{ id: 'sub:游戏', items: comp }], false).map((i) => i.id), ['a', 'b', 'c'])
})

test('细分类分段：中文细分类优先、旧后端回落到来源原名、大组在前；合成横排也用中文细分类', () => {
  const k = (id, subcategoryLabel, categoryLabel) => ({ id, name: id, category: 'compositing', sourceProject: 'p', subcategoryLabel, categoryLabel })
  const groups = display.groupBySubcategory([k('a', '开场', 'opening'), k('b', '', 'rhythm'), k('c', '开场', 'opening'), k('d', '', '')])
  assert.deepEqual(groups.map((g) => [g.id, g.label, g.items.map((i) => i.id)]), [['sub:开场', '开场', ['a', 'c']], ['sub:rhythm', 'rhythm', ['b']], ['sub:未分类', '未分类', ['d']]])
  assert.equal(groups[0].category, undefined)
  assert.deepEqual(display.groupBySource([k('x', '主题动画', 'ThemeAnimations')]).map((r) => r.label), ['主题动画'])
})

test('按分类分段的每段都带 category，供段内布局使用', () => {
  const groups = display.groupByCategory([t('TransitionFlash', 'transition'), t('x', 'camera')])
  assert.deepEqual(groups.map((g) => [g.id, g.category]), [['camera', 'camera'], ['transition', 'transition']])
})

test('对比台周期：取最长一条，未知时长忽略，全未知按 6 秒，限制在 1~20 秒', () => {
  assert.equal(display.compareCycleMs([90, 180, undefined]), 6000)
  assert.equal(display.compareCycleMs([undefined, undefined]), 6000)
  assert.equal(display.compareCycleMs([60]), 2000)
  assert.equal(display.compareCycleMs([10]), 1000)
  assert.equal(display.compareCycleMs([3000]), 20000)
  assert.equal(display.compareCycleMs([0, -5, Number.NaN, 120]), 4000)
  assert.equal(display.COMPARE_MIN, 2)
  assert.equal(display.COMPARE_MAX, 4)
})

test('分段：段内保持传入顺序，未登记的分类追加在最后，不丢条目', () => {
  const list = [t('b', 'transition'), t('x', 'unknown-kind'), t('a', 'transition')]
  const groups = display.groupByCategory(list)
  assert.deepEqual(groups.map((g) => g.id), ['transition', 'unknown-kind'])
  assert.deepEqual(groups[0].items.map((i) => i.id), ['b', 'a'])
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), 3)
})

test('详情标题：与卡片同一套短名 / 可读名，副名为英文名或原名', () => {
  assert.deepEqual(display.detailTitle({ name: 'TransitionBlinds', category: 'transition' }), { title: '百叶窗', sub: 'TransitionBlinds' })
  assert.deepEqual(display.detailTitle({ name: 'blur-slide', category: 'typography' }), { title: 'Blur Slide', sub: 'blur-slide' })
  assert.deepEqual(display.detailTitle({ name: '产品拆解', category: 'stylize', nameEn: 'Exploded Teardown' }), { title: '产品拆解', sub: 'Exploded Teardown' })
  assert.deepEqual(display.detailTitle({ name: 'Glow', category: 'lighting' }), { title: 'Glow', sub: null })
})

test('步骤拆分：源码注释 / 可调参数 / 使用 API 进技术细节，真步骤保留', () => {
  const r = display.splitSteps(['源码注释：ブラインド', '可调参数: startDelay、direction', '使用API：useCurrentFrame', '先铺底色', '  '])
  assert.deepEqual(r.steps, ['先铺底色'])
  assert.deepEqual(r.tech.map((x) => x.label), ['源码注释', '可调参数', '使用 API'])
  assert.equal(r.tech[1].value, 'startDelay、direction')
})

test('说明拆分：参数串挪进技术细节，普通句子原样', () => {
  const s = '标题逐词入场，y 0.38em→0 + blur 18→0 + opacity 0→1 同步收敛'
  assert.deepEqual(display.splitIntent(s), { intent: '标题逐词入场', tech: 'y 0.38em→0 + blur 18→0 + opacity 0→1 同步收敛' })
  assert.deepEqual(display.splitIntent('开源键盘逐层拆开，再合拢'), { intent: '开源键盘逐层拆开，再合拢', tech: null })
  assert.deepEqual(display.splitIntent('a→b，c→d'), { intent: null, tech: 'a→b，c→d' })
  assert.deepEqual(display.splitIntent('  '), { intent: null, tech: null })
})

test('详情定位行：组件特效用分类名，镜头 / 风格用细分类', () => {
  assert.equal(display.detailEyebrow({ kind: 'component', category: 'camera' }), '组件特效 · 运镜')
  assert.equal(display.detailEyebrow({ category: 'camera' }), '组件特效 · 运镜')
  assert.equal(display.detailEyebrow({ kind: 'shot', category: 'compositing', subcategoryLabel: '标题入场' }), '镜头 · 标题入场')
  assert.equal(display.detailEyebrow({ kind: 'style', category: 'stylize', subcategoryLabel: '', categoryLabel: '' }), '创作风格')
})
