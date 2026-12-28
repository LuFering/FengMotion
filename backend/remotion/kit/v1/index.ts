/**
 * FengMotion 动效组件包 v1（导入名 `@fengmotion/kit`）。
 *
 * 只依赖 remotion 与 react；随渲染运行时提供，项目里不需要安装。
 * 本目录发布后不再修改：组件要变就新增 v2，旧项目继续按 film.config.json 的 kit 版本渲染。
 *
 * | 组件 | 用途 |
 * |---|---|
 * | CountUp / formatNumber | 数字滚动：整数、小数、%、千分位、万/亿，等宽不抖、不裁切 |
 * | BarChart | 柱状图：逐根生长、柱顶数字同步滚动、高亮某一根、网格/基线 |
 * | LineChart | 折线图：从左到右画出、数据点与数值依次出现 |
 * | TextReveal | 文字入场：按字（中文默认）/按词/按行，上浮、淡入、模糊、遮罩 |
 * | StaggerIn | 子元素依次入场（卡片、列表、图标组） |
 * | LogoReveal | Logo 入场：图片（staticFile）和/或文字标，弹出/缩放/遮罩/擦除 |
 * | FeatureCard | 功能卡片：图标位 + 标题 + 描述 |
 * | SceneSequence / sceneTimeline | 多镜头串联 + 转场（淡入淡出、推移、擦除、缩放） |
 * | SafeArea / CenterGrid / layoutGuide | 16:9 与 9:16 安全区、居中网格、字号建议 |
 */
export {CountUp, formatNumber} from './CountUp'
export type {CountUpProps, NumberFormat, CnUnit} from './CountUp'
export {BarChart} from './BarChart'
export type {BarChartProps, BarDatum} from './BarChart'
export {LineChart} from './LineChart'
export type {LineChartProps, LinePoint} from './LineChart'
export {TextReveal} from './TextReveal'
export type {TextRevealProps} from './TextReveal'
export {StaggerIn} from './StaggerIn'
export type {StaggerInProps} from './StaggerIn'
export {LogoReveal} from './LogoReveal'
export type {LogoRevealProps} from './LogoReveal'
export {FeatureCard} from './FeatureCard'
export type {FeatureCardProps} from './FeatureCard'
export {SceneSequence, sceneTimeline, transitionStyle} from './Transitions'
export type {SceneSequenceProps, SceneSpec, TransitionKind} from './Transitions'
export {SafeArea, CenterGrid} from './SafeArea'
export type {SafeAreaProps, CenterGridProps} from './SafeArea'
export {layoutGuide, progressAt, FONT_SANS, FONT_NUMERIC} from './theme'

/** 本包版本，与目录名一致。 */
export const KIT_VERSION = 'v1'
