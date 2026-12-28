/**
 * FengMotion 动效组件包 v2（导入名 `@fengmotion/kit`）——三类片（口播 / 音乐短片 / 产品宣传）用成熟组件拼，不从零手写。
 *
 * 依赖 remotion、react，以及渲染运行时自带的 @remotion/captions、@remotion/media-utils（项目里不需要安装）。
 * 自带中文字体 Noto Sans SC 子集（OFL，见 fonts/OFL.txt）。
 * 本目录发布后不再修改：组件要变就新增 v3，旧项目继续按 film.config.json 的 kit 版本渲染。
 *
 * **时间单位**：字幕（Caption.startMs/endMs）与节拍（beatsMs）都是毫秒，换帧用 msToFrame(ms, fps)。
 * 完整清单与用法见同目录 README.md。
 *
 * | 类别 | 组件 / 函数 |
 * |---|---|
 * | 通用 | SafeArea / safeAreaFor（douyin 竖屏安全区）、CenterGrid、SceneSequence / sceneTimeline、TextReveal、StaggerIn、PALETTES、FONT_SANS |
 * | 口播 | useCaptions、TikTokCaptions、buildTalkingCut、TalkingCut、PortraitCrop、KeywordCard、LowerThird、splitCjk |
 * | 数据 | useCaptions（public/captions/<资产名>.json）、useBeatAnalysis（public/analysis/<资产名>.beats.json）、useSilences（public/analysis/<资产名>.silences.json） |
 * | 音乐 | parseBeats / beatGrid / beatFrames / cutsOnBeats / sections / sectionAt / sectionPlan（段落角色 intro/build/drop/break/outro）/ energyAt / beatHitRate、useBeat、useSectionPlan、BeatCut（roles）、BeatPulse、AudioSpectrum、AudioWaveform、EnergyRing、NeonGrid、Wireframe、ParticleBurst、Shockwave、DropFlash |
 * | 产品 | ProductHero、SpecCallout、PriceEndCard / endCardFrames、LogoReveal（whiteToAlpha）、FeatureCard、CountUp、BarChart、LineChart |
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
export {LogoReveal, WhiteKeyFilter} from './LogoReveal'
export type {LogoRevealProps} from './LogoReveal'
export {FeatureCard} from './FeatureCard'
export type {FeatureCardProps} from './FeatureCard'
export {SceneSequence, sceneTimeline, transitionStyle} from './Transitions'
export type {SceneSequenceProps, SceneSpec, TransitionKind} from './Transitions'
export {SafeArea, CenterGrid, safeAreaFor} from './SafeArea'
export type {SafeAreaProps, CenterGridProps, SafePlatform, SafeInsets} from './SafeArea'
export {layoutGuide, progressAt, isCjk, FONT_SANS, FONT_NUMERIC, PALETTES} from './theme'
export type {Palette, SpringOptions} from './theme'
export {loadKitFonts, kitFontStatus, useKitFontsReady, KIT_FONT_FAMILY} from './fonts'
export {measureTextWidth} from './measure'
export {toRatio, coverPosition, calloutElbowY} from './geometry'
export type {Rect} from './geometry'
/* 整片时间（嵌套 Sequence 里拿整片帧号，RC13）与长度 / 空档自检（RC9） */
export {useSequenceWindow, useFilmFrame} from './film'
export type {FilmWindow} from './film'
export {planShots, coverageGaps, checkFits} from './plan'
export type {ShotSpan, PlanShotsInput, FitCheck} from './plan'
export {splitCjk, markKeywords, stripClausePunctuation} from './text'

/* 原生 HTML / Canvas / DOM 页面：sandbox iframe + async postMessage seek。 */
export {NativeFilm} from './NativeFilm'
export type {NativeFilmProps} from './NativeFilm'
export {buildNativePageDocument} from './native-page-bridge'
export type {NativePageHandler, NativePageTimeUnit, NativePageBridgeOptions} from './native-page-bridge'

/* 双画布 WebGL2 光学后处理（scene + emissive 4 级高斯辉光 / 胶片晕染 / 80s OVA 质感）。 */
export {FilmPostCanvas} from './FilmPostCanvas'
export type {FilmPostCanvasProps, FilmPostFrameInfo} from './FilmPostCanvas'
export {createFilmPost, resolveFilmPostOptions, FILM_POST_PRESETS} from './film-post'
export type {FilmPostEngine, FilmPostOptions, FilmPostPreset} from './film-post'

/* 80s 赛璐璐动画引擎（LemoLab cel-anime-80s 可复用内核：平涂硬阴影、喷枪双画布背景板、透过光与 80s 头部模型）。 */
export {
  CEL80_W,
  CEL80_H,
  CEL80_TAU,
  CEL80_LWK,
  celCanvas,
  celPath,
  celPoly,
  celDraw,
  celLine,
  celRibbon,
  celFlutter,
  celLimb,
  celHex,
  celMix,
  celRgba,
  celRng,
  celHash,
  celAirbrush,
  celVgrad,
  CEL80_BASE_PALETTE,
  CEL80_LIGHTS,
  createCelPalette,
  CEL80_PALETTES,
} from './cel80-core'
export type {CelPoint, CelStyle, CelColorSwatch, CelPalette, CelTimeOfDay} from './cel80-core'
export {
  CEL80_NEON,
  celNeonText,
  celNeonRect,
  createStreetPlate,
  createSkylinePlate,
  smearPlate,
  createReflectPlate,
  drawLoopPlate,
  createTallFarPlate,
  createTallNearPlate,
  celRain,
  celSplashes,
  celSpeedLines,
  celFlare,
  celLamp,
  celTrail,
  stampCelMask,
} from './cel80-bg'
export type {CelPlate, StreetPlateOptions} from './cel80-bg'
export {CEL80_EXPR, drawHead80} from './cel80-head'
export type {CelHeadView, CelExprName, CelExprSpec, Head80Options} from './cel80-head'

/* 真 3D 电影摄影引擎与 35mm 光学后处理（Three.js PBR 环境反射 + 高阈值 Bloom + 平滑水平拉丝/Halation/ACES）。 */
export {CINEMA3D_PRESETS, resolveCinema3DOptions, mulberry32} from './cinema3d-presets'
export type {Cinema3DPreset, Cinema3DPostOptions} from './cinema3d-presets'
export {createCinema3DEngine, createCinema3DPost, createBokehTexture, createRainyGlassMaterial} from './cinema3d'
export type {Cinema3DEngine, Cinema3DPostPipeline} from './cinema3d'
export {
  createWetAsphaltFloor,
  createBrushedMetalMaterial,
  createCityFacadeMaterial,
  createNeonSignBox,
  createRainSystem,
  createPaperNoteMesh,
  createLitCurtainWindow,
  createRetroDisplay,
} from './cinema3d-materials'
export type {
  WetAsphaltFloorOptions,
  WetAsphaltFloor,
  BrushedMetalOptions,
  CityFacadeOptions,
  NeonSignBoxOptions,
  RainSystemOptions,
  RainSystem,
  PaperNoteOptions,
  LitCurtainWindow,
  RetroDisplay,
} from './cinema3d-materials'

/* 口播 */
export {TikTokCaptions} from './TikTokCaptions'
export type {TikTokCaptionsProps, CaptionPosition} from './TikTokCaptions'
export {normalizeCaptions, captionsFromSentences, paginateCaptions, pageAt, phraseStartMs, markKeywordUnits, normalizeSilences, spokenLength, speechEndMs} from './captions'
export type {Caption, CaptionPage, CaptionToken, PaginateOptions, Silence} from './captions'
export {useCaptions, useBeatAnalysis, useSilences, usePublicJson, resolvePublic} from './load'
export {buildTalkingCut, cutFrames} from './cut'
export type {CutCaption, CutSegment, TalkingCutResult, TalkingCutOptions} from './cut'
export {TalkingCut, PortraitCrop, KeywordCard, LowerThird} from './Talking'
export type {TalkingCutProps, PortraitCropProps, KeywordCardProps, LowerThirdProps} from './Talking'

/* 音乐 */
export {msToFrame, frameToMs, parseBeats, beatInterval, beatGrid, downbeatGrid, beatFrames, cutsOnBeats, sections, sectionAt, mergedSections, sectionPlan, energyAt, beatInfoAt, beatHitRate, beatAlignment, clipBeats} from './beats'
export type {BeatData, BeatSegment, BeatInfo, CutsOnBeatsOptions, SectionRole, Section, SectionSpan} from './beats'
export {useBeat, useSectionPlan, BeatCut, BeatPulse, SongClip} from './Beat'
export type {BeatCutProps, BeatPulseProps, SongClipProps} from './Beat'
export {AudioSpectrum, AudioWaveform, EnergyRing, useSpectrum} from './AudioViz'
export type {AudioSpectrumProps, AudioWaveformProps, EnergyRingProps} from './AudioViz'
export {NeonGrid, Wireframe, ParticleBurst, Shockwave, DropFlash} from './Neon'
export type {NeonGridProps, WireframeProps, ParticleBurstProps, ShockwaveProps, DropFlashProps} from './Neon'

/* 产品 */
export {ProductHero, SpecCallout, PriceEndCard, endCardFrames, splitSpecValue} from './Product'
export type {ProductHeroProps, SpecCalloutProps, PriceEndCardProps} from './Product'

/* 框架无关的命中框注册表与声明式镜头/轨道清单 */
export {
  HIT_REGIONS_PROP,
  normalizeHitRegion,
  registerHitRegions,
  clearHitRegions,
  createHitCollector,
  projectPoint3D,
  rectFromProjectedPoints,
} from './hitRegions'
export { useHitRegions } from './HitRegionsHook'
export type {
  HitRect,
  HitRegionKind,
  HitSpace,
  HitRegion,
  NormalizedHitRegion,
  HitRegionSnapshot,
  HitRegionHost,
} from './hitRegions'
export {
  FILM_MANIFEST_PROP,
  FILM_MANIFEST_EVENT,
  defineFilmManifest,
  manifestToNativeTimeline,
  manifestShotSlices,
  registerFilmManifest,
  clearFilmManifest,
} from './manifest'
export { useFilmManifest } from './ManifestHook'
export type {
  FilmShotKind,
  FilmShotSpec,
  FilmManifestInput,
  NormalizedFilmShot,
  FilmManifest,
  ShotSlice,
} from './manifest'

/** 本包版本，与目录名一致。 */
export const KIT_VERSION = 'v2'
