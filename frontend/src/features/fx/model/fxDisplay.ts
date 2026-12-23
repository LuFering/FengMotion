import { categoryLabel } from '@/features/fx/model/fxFilters'
import { FX_CATEGORIES, FX_KINDS, type FxCategory, type FxKind, type FxTechnique } from '@/features/fx/model/fxTechniques'

/**
 * 来源库自带的二级分类（`ThemeAnimations`、`camera` 这类目录名）。
 * 与中文分类相同或为空时返回 null，界面就不再重复写一遍。
 * 见 docs/contracts/fx-library-ui.md §2。
 */
export function sourceCategory(t: Pick<FxTechnique, 'category' | 'categoryLabel'>): string | null {
  const raw = t.categoryLabel?.trim()
  if (!raw || raw === categoryLabel(t.category)) return null
  /* `camera` 之于「运镜」只是同一分类的英文标识，再写一遍是重复 */
  const norm = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, '')
  if (norm(raw) === norm(t.category)) return null
  return raw
}

/* 分组模式下段标题已经写了分类，同一段里的「Transition / Particle / Text」前缀是重复信息。
   只删前缀、不翻译；前缀后必须紧跟大写字母或数字，`Textures` 这类不会被误删。 */
const CATEGORY_PREFIX: Partial<Record<FxCategory, RegExp>> = {
  transition: /^Transition(?=[A-Z0-9])/,
  particles: /^Particle(?=[A-Z0-9])/,
  typography: /^Text(?=[A-Z0-9])/,
}

export function stripCategoryPrefix(name: string, category: FxCategory): string {
  const re = CATEGORY_PREFIX[category]
  if (!re) return name
  const rest = name.replace(re, '')
  return rest || name
}

/**
 * 前端对照表：来源只给了英文文件名、又没有用途说明的条目，补一个中文短名方便认。
 * 不是来源数据，界面上原名始终保留；后端补 `displayName` 后以后端为准（契约 §5）。
 */
export const SHORT_NAMES: Record<string, string> = {
  ParticleBubbles: '气泡', ParticleConfetti: '彩纸', ParticleFireworks: '烟花', ParticleLightning: '闪电',
  ParticleMagneticField: '磁场', ParticleSakura: '樱花', ParticleShootingStars: '流星', ParticleSmoke: '烟雾',
  ParticleSnow: '飘雪', ParticleSparks: '火花',
  TransitionBlinds: '百叶窗', TransitionBoxReveal: '方块揭示', TransitionCircleWipe: '圆形擦除',
  TransitionDiagonalSlice: '斜切', TransitionFlash: '闪白', TransitionGlitch: '故障', TransitionLineSweep: '扫线',
  TransitionLiquidMorph: '液态变形', TransitionShutter: '快门', TransitionZoomBlur: '缩放模糊',
}

/* 常见缩写：转成可读标题时整体大写，不写成「3d」「Ui」 */
const ACRONYMS = new Set(['2d', '3d', 'ab', 'ai', 'css', 'fx', 'gl', 'hdr', 'lut', 'rgb', 'svg', 'ui', 'ux', 'vfx'])

/**
 * 把文件名式的原名（`basic-3d-scene`、`crash_zoom`、`MagneticField`）转成能读的标题：
 * 连字符 / 下划线换空格，驼峰拆词，词首大写，常见缩写全大写。
 * 已含中文或空格的名字视为已经是展示名，原样返回。只改显示，不改数据，原名仍在悬停提示和详情里。
 */
export function readableName(raw: string): string {
  const name = raw.trim()
  if (!name || /[㐀-鿿]/.test(name) || /\s/.test(name)) return name
  const words = name
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim()
    .split(/\s+/)
  return words
    .map((w) => ACRONYMS.has(w.toLowerCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
}

/**
 * 卡片标题：有中文短名时标题用短名、副名写原名（分组时去前缀）；
 * 没有短名时标题是原名转成的可读形式（分组时先去前缀），不再重复副名——原名放在悬停提示里。
 */
export function cardTitle(t: Pick<FxTechnique, 'name' | 'category'>, grouped: boolean): { title: string; original: string | null } {
  const original = grouped ? stripCategoryPrefix(t.name, t.category) : t.name
  const short = SHORT_NAMES[t.name]
  return short ? { title: short, original } : { title: readableName(original), original: null }
}

/**
 * 详情标题：与卡片同一套（中文短名 / 可读原名），不再直接显示 `TransitionBlinds`、`blur-slide`。
 * 副名优先用来源给的英文名（创作风格），否则在标题改写过时写原名，方便对照源码。
 */
export function detailTitle(t: Pick<FxTechnique, 'name' | 'category' | 'nameEn'>): { title: string; sub: string | null } {
  const { title } = cardTitle(t, false)
  const sub = t.nameEn?.trim() || (title !== t.name ? t.name : null)
  return { title, sub: sub && sub !== title ? sub : null }
}

/**
 * 详情右栏顶部的定位行：「组件特效 · 转场」「镜头 · 标题入场」。
 * 组件特效用分类名；镜头 / 创作风格的分类对用户没有意义，用细分类。
 */
export function detailEyebrow(t: Pick<FxTechnique, 'kind' | 'category' | 'subcategoryLabel' | 'categoryLabel'>): string {
  const kindId = t.kind ?? 'component'
  const kind = FX_KINDS.find((k) => k.id === kindId)?.label ?? ''
  const sub = kindId === 'component' ? categoryLabel(t.category) : (t.subcategoryLabel?.trim() || t.categoryLabel?.trim() || '')
  return [kind, sub].filter(Boolean).join(' · ')
}

/* 导入器从源码里抽出的「步骤」，其实是元数据：放进技术细节，不当成「怎么做」 */
const TECH_STEP = /^(源码注释|可调参数|使用\s*API|依赖组件|源码位置)\s*[:：]\s*/

export function splitSteps(steps: readonly string[]): { steps: string[]; tech: { label: string; value: string }[] } {
  const out: string[] = []
  const tech: { label: string; value: string }[] = []
  for (const raw of steps) {
    const s = raw.trim()
    const m = s.match(TECH_STEP)
    if (m) {
      const value = s.slice(m[0].length).trim()
      if (value) tech.push({ label: m[1].replace(/\s+/g, ' ').replace('使用API', '使用 API'), value })
    } else if (s) out.push(s)
  }
  return { steps: out, tech }
}

/**
 * 一句话说明里混着动效参数时（`标题逐词入场，y 0.38em→0 + blur 18→0 …`），
 * 只把第一个分句当说明，其余放进技术细节。两个以上箭头才算参数串，普通句子原样返回。
 */
export function splitIntent(raw: string | undefined | null): { intent: string | null; tech: string | null } {
  const s = raw?.trim()
  if (!s) return { intent: null, tech: null }
  const arrows = (s.match(/→|->/g) ?? []).length
  if (arrows < 2) return { intent: s, tech: null }
  const m = s.match(/^(.+?)[，,；;：:]\s*(.+)$/)
  if (!m || /→|->/.test(m[1])) return { intent: null, tech: s }
  return { intent: m[1].trim(), tech: m[2].trim() }
}

export interface FxGroup {
  /** 分段锚点 id：按分类时是分类 id，按细分类时是 `sub:<名>` */
  id: string
  label: string
  items: FxTechnique[]
  /** 按分类分段时的分类；按细分类分段（镜头 / 创作风格）时为空，段内平铺 */
  category?: FxCategory
  /** 「全部」视图按类型分段时的类型：段尾给「查看全部」，点了切到该类型页签 */
  kind?: FxKind
  /** 没有搜索词时段内只露前几张（概览），其余到类型页签里看 */
  preview?: number
}

/** 「全部」视图每类先露的张数：宽屏两行 */
export const KIND_PREVIEW = 10

/**
 * 「全部」视图按类型分段：组件特效 / 镜头 / 创作风格。
 * 之前「全部」按分类分段，镜头卡大多落进「合成」、51 个风格全在「风格化」，
 * 和标题行的类型页签说的是两套话（2026-11-25 界面打磨）。
 */
export function groupByKind(list: FxTechnique[], preview?: number): FxGroup[] {
  /* 段内顺序和切到该类型页签后的墙面一致（组件特效按 WALL_ORDER：转场、粒子在前，合成最后；
     镜头 / 风格按细分类条数），概览露出的前几张因此是各类的代表，不是 172 张合成里的头几张背景 */
  /* 段内保持调用方传入的顺序（与原型 library.png / fx-1440.png 的示例顺序一致） */
  const order = (_kind: FxKind, items: FxTechnique[]) => items
  const groups = FX_KINDS
    .map((k) => ({ id: `kind:${k.id}`, kind: k.id, label: k.label, items: order(k.id, list.filter((t) => (t.kind ?? 'component') === k.id)), preview }))
    .filter((g) => g.items.length > 0)
  /* 只有一类时没有「概览」可言：全部露出，不再需要「查看全部」跳到同一批内容（R2-C2） */
  return groups.length === 1 ? groups.map((g) => ({ ...g, preview: undefined })) : groups
}

/**
 * 卡片副行的短用途：取描述第一个分句（句号、逗号、分号、破折号之前），超长截断。
 * 来源描述常是「情绪运镜两式——bullet-time 冻结环绕、pull-back…」，整句塞进一行只剩半截；
 * 完整描述仍在悬停提示和详情里。
 */
export function shortIntent(raw: string | undefined | null, max = 14): string | null {
  const s = raw?.trim()
  if (!s) return null
  /* 对齐原型 shortIntent：只在句读与破折号处断句，超长保留 max 字再加省略号 */
  const head = s.split(/[，。；——]/)[0]?.trim() || s
  return head.length > max ? `${head.slice(0, max)}…` : head
}

/** 细分类显示名：后端映射过的中文名优先，旧后端没返回时用来源原名 */
export function subcategoryOf(t: Pick<FxTechnique, 'subcategoryLabel' | 'categoryLabel'>): string {
  return t.subcategoryLabel?.trim() || t.categoryLabel?.trim() || '未分类'
}

/**
 * 镜头 / 创作风格按细分类分段：它们的「分类」字段对用户没有意义
 * （51 个风格都是风格化，镜头卡大多落进合成），真正能用来找的是来源自带的子类。
 * 段按条数从多到少，条数相同保持首次出现顺序。
 */
export function groupBySubcategory(list: FxTechnique[]): FxGroup[] {
  const buckets = new Map<string, FxGroup>()
  for (const t of list) {
    const label = subcategoryOf(t)
    const b = buckets.get(label)
    if (b) b.items.push(t)
    else buckets.set(label, { id: `sub:${label}`, label, items: [t] })
  }
  return [...buckets.values()]
    .map((b, i) => ({ b, i }))
    .sort((x, y) => y.b.items.length - x.b.items.length || x.i - y.i)
    .map(({ b }) => b)
}

/**
 * 墙上分段的顺序（第四轮 §1）：小而精、按效果找的类在前，
 * 293 条的「合成」放最后，免得一进来就是一大片看不出结构的卡。
 * 只影响分段顺序；分类下拉仍按 FX_CATEGORIES。
 */
export const WALL_ORDER: FxCategory[] = ['camera', 'transition', 'particles', 'typography', 'lighting', 'stylize', 'compositing']

/**
 * 「按分类」时的分段：按 WALL_ORDER 的顺序，段内保持传入顺序，空段不出现。
 * 未登记的分类追加在最后，不丢条目。见契约 §6。
 */
export function groupByCategory(list: FxTechnique[]): FxGroup[] {
  const buckets = new Map<FxCategory, FxTechnique[]>()
  for (const t of list) {
    const arr = buckets.get(t.category)
    if (arr) arr.push(t)
    else buckets.set(t.category, [t])
  }
  const labels = new Map(FX_CATEGORIES.map((c) => [c.id, c.label]))
  const order = [...WALL_ORDER, ...FX_CATEGORIES.map((c) => c.id).filter((id) => !WALL_ORDER.includes(id))]
  const known = new Set(order)
  const groups: FxGroup[] = order
    .filter((id) => buckets.has(id))
    .map((id) => ({ id, category: id, label: labels.get(id) ?? categoryLabel(id), items: buckets.get(id) ?? [] }))
  for (const [id, items] of buckets) {
    if (!known.has(id)) groups.push({ id, category: id, label: categoryLabel(id), items })
  }
  return groups
}

export interface FxSubgroupDef {
  id: string
  label: string
  names: readonly string[]
}

/**
 * 转场按机制、粒子按氛围分的小组（第四轮 §2）。
 * 这是前端按名称归的类，不来自来源数据，界面上要注明；后端补了对应字段后以后端为准。
 * 按 `name` 登记（目录里 name 唯一）；未登记的条目落进「其他」，不丢。
 */
export const SUBGROUPS: Partial<Record<FxCategory, readonly FxSubgroupDef[]>> = {
  transition: [
    { id: 'wipe', label: '擦除', names: ['TransitionBlinds', 'TransitionBoxReveal', 'TransitionCircleWipe', 'TransitionDiagonalSlice', 'TransitionLineSweep', 'TransitionShutter', 'circle-match-iris', 'wipe-transitions', 'print-texture-transitions'] },
    { id: 'flash', label: '闪切', names: ['TransitionFlash', 'TransitionGlitch', 'transition-hidden-cut', 'tear-streak-transitions', 'white-flash-logo-simplify-cut'] },
    { id: 'morph', label: '形变', names: ['TransitionLiquidMorph', 'card-flip-reveal', 'card-flock-tumble', 'mosaic-reframe', 'page-turn-transitions', 'gradient-transition'] },
    { id: 'motion', label: '运动', names: ['TransitionZoomBlur', 'transition-travel', 'bottom-push-stack-wipe', 'shot-transitions', 'line-carry-transition'] },
  ],
  particles: [
    { id: 'celebrate', label: '庆祝', names: ['ParticleConfetti', 'ParticleFireworks', 'ParticleBubbles'] },
    { id: 'nature', label: '自然', names: ['ParticleSakura', 'ParticleSnow', 'ParticleSmoke'] },
    { id: 'energy', label: '能量', names: ['ParticleLightning', 'ParticleSparks', 'ParticleMagneticField', 'ParticleShootingStars'] },
  ],
}

export interface FxSubgroup<T> {
  id: string
  label: string
  items: T[]
}

/**
 * 段内小组：该分类没有小组表时返回 null（按原样平铺）。
 * 小组按表中顺序、组内保持传入顺序，空组不出现，未登记的条目收进最后的「其他」。
 */
export function groupBySubgroup<T extends Pick<FxTechnique, 'name'>>(items: T[], category: FxCategory): FxSubgroup<T>[] | null {
  const defs = SUBGROUPS[category]
  if (!defs) return null
  const index = new Map<string, string>()
  for (const d of defs) for (const n of d.names) index.set(n, d.id)
  const buckets = new Map<string, T[]>()
  const rest: T[] = []
  for (const t of items) {
    const id = index.get(t.name)
    if (!id) { rest.push(t); continue }
    const arr = buckets.get(id)
    if (arr) arr.push(t)
    else buckets.set(id, [t])
  }
  const out: FxSubgroup<T>[] = defs
    .filter((d) => buckets.has(d.id))
    .map((d) => ({ id: d.id, label: d.label, items: buckets.get(d.id) ?? [] }))
  if (rest.length > 0) out.push({ id: 'other', label: '其他', items: rest })
  return out
}

/**
 * 合成按来源子类分组（第四轮 §3）：键为「来源项目 + 子类」，标题用来源原名、不翻译。
 * 组按条数从多到少，条数相同保持首次出现顺序；组内保持传入顺序。子类为空的归到来源名下。
 */
export function groupBySource<T extends Pick<FxTechnique, 'sourceProject' | 'categoryLabel' | 'subcategoryLabel'>>(items: T[]): (FxSubgroup<T> & { source: string })[] {
  const buckets = new Map<string, { id: string; label: string; source: string; items: T[] }>()
  for (const t of items) {
    const source = t.sourceProject?.trim() || '未知来源'
    /* 后端映射过的中文细分类优先（ThemeAnimations → 主题动画） */
    const sub = t.subcategoryLabel?.trim() || t.categoryLabel?.trim() || ''
    const id = `${source}:${sub}`
    const b = buckets.get(id)
    if (b) b.items.push(t)
    else buckets.set(id, { id, label: sub || source, source, items: [t] })
  }
  return [...buckets.values()]
    .map((b, i) => ({ b, i }))
    .sort((x, y) => y.b.items.length - x.b.items.length || x.i - y.i)
    .map(({ b }) => b)
}

export type FxSectionLayout<T> =
  | { mode: 'flat'; parts: null }
  | { mode: 'sub'; parts: FxSubgroup<T>[] }
  | { mode: 'rows'; parts: (FxSubgroup<T> & { source: string })[] }

/**
 * 分段内的布局，墙面渲染与详情的上一条/下一条共用，保证两边顺序一致：
 * 转场 / 粒子按小组；合成在没有搜索词时按来源子类横排，一搜索就退回平铺，结果不被分组拆散。
 */
export function sectionLayout<T extends Pick<FxTechnique, 'name' | 'sourceProject' | 'categoryLabel' | 'subcategoryLabel'>>(items: T[], category: FxCategory | undefined, searching: boolean): FxSectionLayout<T> {
  if (!category) return { mode: 'flat', parts: null }
  if (category === 'compositing') return searching ? { mode: 'flat', parts: null } : { mode: 'rows', parts: groupBySource(items) }
  const subs = groupBySubgroup(items, category)
  return subs ? { mode: 'sub', parts: subs } : { mode: 'flat', parts: null }
}

/** 按段布局展开后的实际墙面顺序 */
export function wallOrder<T extends Pick<FxTechnique, 'name' | 'sourceProject' | 'categoryLabel' | 'subcategoryLabel'>>(groups: { id: string; category?: FxCategory; preview?: number; items: T[] }[], searching: boolean): T[] {
  return groups.flatMap((g) => {
    /* 概览段只露前几张，详情翻页也只翻墙上看得到的 */
    if (g.preview && !searching) return g.items.slice(0, g.preview)
    const layout = sectionLayout(g.items, g.category, searching)
    return layout.parts ? layout.parts.flatMap((p) => p.items) : g.items
  })
}

/** 对比台一次放几条（第四轮 §4）：少于 2 条没得比，多于 4 条每路画面太小 */
export const COMPARE_MIN = 2
export const COMPARE_MAX = 4

/**
 * 对比台的同步周期：以已知最长的一条为一轮，每轮所有路同时回到起点，
 * 短的在一轮内自己循环。还没读到任何时长时先按 6 秒；限制在 1~20 秒。
 */
export function compareCycleMs(frames: (number | undefined)[], fps = 30): number {
  const known = frames.filter((f): f is number => typeof f === 'number' && Number.isFinite(f) && f > 0)
  if (known.length === 0) return 6000
  return Math.min(20000, Math.max(1000, Math.round((Math.max(...known) / fps) * 1000)))
}

/** GitHub 等仓库地址只显示 `host/owner/repo`；完整地址留给 href 与 title。 */
export function shortSourceUrl(url: string): string {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    const parts = u.pathname.split('/').filter(Boolean)
    return parts.length >= 2 ? `${host}/${parts[0]}/${parts[1]}` : `${host}${u.pathname === '/' ? '' : u.pathname}`
  } catch {
    return url
  }
}

/** 分区在滚动区内的锚点 id；FxContent 渲染分组时用同一个函数。 */
export const sectionAnchorId = (id: string) => `fx-sec-${id}`
