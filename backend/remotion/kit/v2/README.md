# @fengmotion/kit v2 组件清单（N-SK-KIT）

> 用法：项目 `film.config.json` 写 `"kit": "v2"`（新项目默认 v2；旧项目不写即 v1，照旧渲染），代码里 `import {…} from '@fengmotion/kit'`。
> 三类片（口播 / 音乐短片 / 产品宣传）**先用这里的组件拼，不要从零手写**字幕、卡点、产品展示。
> 运行时依赖：remotion、react、@remotion/captions、@remotion/media-utils（都在渲染运行时里，项目里不需要安装）。没有 @remotion/layout-utils、@remotion/transitions，不要 import。
> 本目录发布后不再修改：组件要变就新增 v3。

## 0. 三条硬约定

1. **时间一律毫秒**：字幕 `startMs/endMs`、节拍 `beatsMs/downbeatsMs`、段落 `segments[].startMs/endMs`、静音区间都是毫秒。换帧只用 `msToFrame(ms, fps)`。把秒当毫秒（或反过来）时 kit 会直接报中文错误，不会悄悄渲染出全透明字幕或挤在开头的切点。
2. **尺寸参数只收数字**：位置/尺寸要么是「占画面比例」（0–1.5，如 `y={0.3}`、`maxHeight={0.42}`），要么是像素数字。传 `'44%'`、`'320px'`、`'auto'` 或 NaN 会直接报中文错误并给出改法（如「'44%' → 0.44」），不会悄悄算出 NaN。
3. **帧号一律按整片算**：`useBeat`、频谱、`ParticleBurst / Shockwave / DropFlash` 放在任何一层 `<Sequence>` 里都按整片时间取数，不用传偏移；`NativeFilm` 也用整片帧号换成毫秒。要在自己的组件里拿整片帧号用 `useFilmFrame()`。触发时刻优先写毫秒 `atMs`。
4. **画幅不用自己算**：所有组件按 `useVideoConfig()` 的实际输出宽高排版（竖屏/横屏/方形自动适配），不要在项目里写死 `{1728, 3072}` 之类的画布尺寸。

## 1. 数据文件约定（后端上传素材后自动写进工程 public/）

| 文件 | 内容 | 读法 |
|---|---|---|
| `public/captions/<资产名>.json` | 逐字字幕 Caption[]：`text, startMs, endMs, timestampMs, confidence` | `useCaptions('captions/<资产名>.json')` |
| `public/analysis/<资产名>.beats.json` | 节拍分析 beat-v1 完整结果：`bpm, firstBeatMs, beatIntervalMs, beatsMs, downbeatsMs, segments, durationMs, status` | `useBeatAnalysis('analysis/<资产名>.beats.json')` |
| `public/analysis/<资产名>.silences.json` | 声学静音区间 `{version, silences: [{startMs, endMs}]}`（ffmpeg silencedetect） | `useSilences('analysis/<资产名>.silences.json')` |

- `<资产名>` = 上传素材放进工程后的文件名去掉扩展名（resources-in-use.md 里每条素材都写了它对应的数据文件路径）。
- 路径写成相对 `public/` 的形式；误写 `public/captions/a.json` 也能识别。
- 三个 hook 加载期间挡住截帧（delayRender），读到并校验通过才出画；文件缺失或格式不对时渲染失败并给中文原因。返回 `null` 表示仍在加载，组件里先 `if (!data) return null`。
- 节拍文件只在测到拍点时才有；没有文件时用手填 `{bpm, firstBeatMs, durationMs}`（见 §3）。

## 2. 通用

| 名称 | 参数 | 一句用法 |
|---|---|---|
| `msToFrame(ms, fps)` / `frameToMs(f, fps)` | — | 毫秒↔帧（四舍五入） |
| `useFilmFrame()` / `useSequenceWindow()` | — | 整片帧号 / 当前所在 Sequence 在整片里的 `{from, durationInFrames}`（嵌套 Sequence 里也对） |
| `checkFits(contentMs, frames, fps, label?)` / `coverageGaps(spans, total)` | — | 自检：内容放不放得下（放不下 `ok=false` 给中文改法，多出 0.5 秒以上提示会黑屏）/ 找出会黑屏的空档 |
| `SafeArea` | `platform?: 'generic'\|'douyin'`, `align?`, `padding?`, `direction?`, `gap?`, `debug?` | 内容放进安全区：竖屏抖音避开底部文案区与右侧按钮 |
| `safeAreaFor(width, height, platform?)` | — | 安全边距 `{top,right,bottom,left}`（像素），自己排版时用 |
| `NativeFilm` | `src`, `handler?='renderAt'`, `adapterScript?`, `assetOrigins?`, `readyTimeoutMs?`, `seekTimeoutMs?` | 在隔离 iframe 中逐帧驱动 public/native HTML；每帧必须 async seek 成功并完成绘制才继续 |
| `CenterGrid` | `columns?`, `gap?`, `widthRatio?`, `platform?` | 居中网格（功能卡、卖点并排） |
| `SceneSequence` / `sceneTimeline(scenes, transitionDuration)` | `scenes: {durationInFrames, transition?, children}[]`, `transition?: 'fade'\|'slide-left'\|'slide-right'\|'slide-up'\|'wipe-left'\|'wipe-right'\|'zoom'\|'none'`, `transitionDuration?` | 多镜头串联 + 转场；`sceneTimeline(...).total` 就是 Composition 时长 |
| `TextReveal` / `StaggerIn` | 同 v1 | 文字逐字入场 / 子元素依次入场 |
| `PALETTES`（neon / tech / clean / warm）, `FONT_SANS`, `FONT_NUMERIC`, `layoutGuide(w, h)` | — | 色板、中文字体（自带 Noto Sans SC 子集，OFL）、按画幅给的字号档 |
| `useKitFontsReady()` / `loadKitFonts()` | — | 字体加载完再出画，避免首帧回退字体 |
| `splitCjk(text)` / `markKeywords(units, keywords)` | — | 中文无空格分词（按字 + 英文/数字成词）；标出关键词所在单位 |

## 3. 音乐短片

| 名称 | 参数 | 一句用法 |
|---|---|---|
| `useBeatAnalysis(file)` | `'analysis/<资产名>.beats.json'` | 读后端节拍文件 → `BeatData`（完整真实拍点，不按 BPM 累加） |
| `parseBeats(json)` | 后端文件原文或手填 `{bpm, firstBeatMs, durationMs, beatsMs?}` | 校验 + 规整；拍点像秒时报错 |
| `beatGrid(beats, durationMs?)` / `downbeatGrid` / `beatFrames(beats, fps)` | — | 全部拍点（ms）/ 重拍 / 拍点帧号；手填数据按首拍 + 间隔补全 |
| `cutsOnBeats(beats, fps, opts)` | `every?=1`, `phase?=0`, `lead?=2`, `fromMs?`, `toMs?`, `downbeatsOnly?`, `minGapFrames?=4` | 切点帧号：每 N 拍一切，默认比拍点早 1–2 帧（视觉上正好卡上，且在 ±2 帧容差内） |
| `sections(beats)` / `sectionAt(beats, ms)` / `mergedSections(beats)` | — | 段落：`{startMs, endMs, role, energy}`，`role` 为 `intro / build / drop / break / outro` |
| `energyAt(beats, ms)` | — | 0–1 能量（段落交界平滑过渡），驱动动效强度 |
| `useBeat(beats)` | — | 当前帧 `{beatIndex, pulse(拍上 1→0), isDownbeat, section(角色), energy}`；按整片帧号算，放在 BeatCut 子镜头里也不用传偏移 |
| `clipBeats(beats, {fromMs, toMs})` | 毫秒 | 从长歌截一段做短片：节拍 / 段落平移到片段时间轴（片段第 0 毫秒 = 歌曲 fromMs），之后所有节拍组件直接用；区间非法（秒当毫秒、越界、倒序）报中文错误 |
| `SongClip` | `src`, `fromMs`, `toMs?`, `volume?`, `fadeInMs?=0`, `fadeOutMs?=600` | 播同一段歌：只写毫秒，内部按成片 fps 换算 trimBefore/trimAfter；截得比成片短时 console.warn |
| `BeatCut` | `beats`, `children: ReactNode[]`, `every?`, `fromMs?`, `toMs?`, `roles?: SectionRole[]`, `intro?`, `endFrame?` | 按拍轮换子镜头；`roles={['drop']}` 只在高潮段切 |
| `BeatPulse` | `beats`, `scale?=0.06`, `flash?=0.25`, `downbeatsOnly?` | 包一层：每拍轻放大 + 提亮，强度随段落能量 |
| `useSectionPlan(beats)` | — | 段落 → 帧区间列表 `{role, from, durationInFrames, energy}`，按段落排镜头用 |
| `beatHitRate(cuts, beats, fps)` / `beatAlignment(...)` | `tolerance?=2` | 出片自检：切点对拍率与每个切点的帧差 |
| `AudioSpectrum` / `AudioWaveform` / `EnergyRing` | `src`, `bars?`, `colors?`, `glow?`, `mirror?`, `width?`, `height?`, `songStartMs?` | 音频可视化（useAudioData + visualizeAudio），随音乐真实跳动；截歌时 `songStartMs` 填 SongClip 的 fromMs |
| `NeonGrid` / `Wireframe` / `ParticleBurst` / `Shockwave` | `color?`, `intensity?`（接 energy）, `pulse?`（接 useBeat().pulse）, `atMs?`（整片毫秒，推荐）/ `at?`（整片帧） | 霓虹几何：透视网格、线框体、粒子爆发、冲击波；后两者在触发时刻出现，都没给时报错 |
| `DropFlash` | `atMs`（整片毫秒，如 `drop.startMs`）或 `at`（整片帧）, `color?`, `shake?`, `flash?=0.85`, `children?` | 高潮「炸开」：白闪 + 冲击波 + 粒子 + 短促震屏，0.3 秒内退完不留白屏 |

```tsx
const beats = useBeatAnalysis('analysis/song.beats.json'); if (!beats) return null
const drop = sections(beats).find((s) => s.role === 'drop')
<Audio src={staticFile('uploads/song.mp3')} />
<BeatCut beats={beats} every={2}>{[<ShotA />, <ShotB />, <ShotC />]}</BeatCut>
{drop ? <DropFlash atMs={drop.startMs} /> : null}

// 长歌截 60–88 秒：节拍和声音用同一组毫秒，片长 = msToFrame(28000, fps)
const clip = clipBeats(beats, {fromMs: 60000, toMs: 88000})
<SongClip src="uploads/song.mp3" fromMs={60000} toMs={88000} />
<BeatCut beats={clip} every={1} roles={['drop']}>{shots}</BeatCut>
```

## 4. 口播

| 名称 | 参数 | 一句用法 |
|---|---|---|
| `useCaptions(file)` | `'captions/<资产名>.json'` | 读后端逐字字幕 Caption[]（毫秒）；字段名写错 / 秒当毫秒直接报错 |
| `useSilences(file)` | `'analysis/<资产名>.silences.json'` | 读声学静音区间，交给 buildTalkingCut 让剪辑以声音为准 |
| `buildTalkingCut(captions, opts)` | `fillers?`, `phraseFillers?`, `maxGapMs?=250`, `keepGapMs?=120`, `silences?`, `leadInMs?`, `tailMs?` | 剪掉长停顿与语气词 → `{segments, captions(已平移到成片), durationMs, removedMs, removedPauses, mapMs}` |
| `TalkingCut` | `src`, `segments`, `focusX?`, `focusY?`, `zoom?`, `volume?` | 按片段表无缝拼接原片，画面按 PortraitCrop 规则铺满；片段表比所在 Sequence 长时报中文错误（不悄悄截掉结尾），短 0.5 秒以上 console.warn 会黑屏 |
| `PortraitCrop` | `src`, `focusX?=0.5`, `focusY?=0.4`, `zoom?=1` | 任意比例素材铺满当前画布（cover）并让焦点（人脸）居中——横屏人物做 9:16 不会只占一角；原片宽高不用填 |
| `TikTokCaptions` | `captions`, `position?: 'bottom'\|'center'\|'top'`, `offsetY?`, `avoid?: {from, to}`, `platform?`, `keywords?`, `keywordColor?`, `highlightColor?`, `highlight?: 'color'\|'box'\|'none'`, `background?: 'none'\|'box'`, `strokeColor?`, `maxCharsPerPage?`, `maxLines?`, `offsetMs?` | 逐字字幕：按句号逗号分页、当前字高亮、关键词强调色、描边或底板、自动进安全区；`avoid` 避开原片烧录字幕 |
| `paginateCaptions(captions, opts)` / `pageAt(pages, ms)` | `maxChars?`, `breakOnSilenceMs?`, `keywords?` | 字幕分页（纯函数）：先按句号 / 长停顿断整句，长句再挑断点——不切关键词、叠词（普普通通）、常用词（然后），「的了呢」不放页首 |
| `splitUnits(sizes, capacity, cost)` / `breakCost(units, m, opts)` | — | 分页 / 换行共用的断点算法（纯函数），自己排中文多行文字时用 |
| `phraseStartMs(captions, '某句话')` | — | 找一句话开始的毫秒，配合 `cut.mapMs()` 放关键词卡 |
| `captionsFromSentences([...])` | — | 只有整句时间时拆成逐字 |
| `KeywordCard` | `text`, `sub?`, `accent?`, `y?=0.3`, `delay?`, `hold?`, `platform?` | 关键词大字卡（逐字弹入 + 下划线扫光），每 5–8 秒一个 |
| `LowerThird` | `name`, `title?`, `accent?`, `delay?`, `hold?`, `platform?` | 人名条，竖屏自动抬到字幕区之上 |

```tsx
const captions = useCaptions('captions/talk.json'); const silences = useSilences('analysis/talk.silences.json')
if (!captions || !silences) return null
const cut = buildTalkingCut(captions, {silences})   // durationInFrames = msToFrame(cut.durationMs, fps)
<TalkingCut src="uploads/talk.mp4" segments={cut.segments} focusX={0.5} focusY={0.38} />
<TikTokCaptions captions={cut.captions} platform="douyin" keywords={['百万']} />
```

## 5. 产品宣传

| 名称 | 参数 | 一句用法 |
|---|---|---|
| `ProductHero` | `src`, `maxWidth?`, `maxHeight?`（占画面比例）, `x?`, `y?`, `enter?`, `float?`, `rotate?`, `shadow?`, `glow?`, `whiteToAlpha?` | 产品图完整居中（contain，绝不裁主体）+ 柔光投影 + 轻漂浮 |
| `SpecCallout` | `value`（如 `'-42dB'`）, `label`, `anchor: {x, y}`（占画面比例）, `side?`, `length?`, `rise?`, `delay?`, `avoid?: {x0, y0, x1, y1}`（产品框，占画面比例：说明或引线会压到它时拐点自动抬到产品顶上方） | 参数标注：引线从产品上的点画出 + 数字滚动；`side` 一侧放不下自动翻到另一侧，两侧都不够就收窄按词折行；说明字带半透明深底，压在产品上也看得清。产品图建议 `maxWidth` ≤ 0.65 给标注留位置 |
| `PriceEndCard` / `endCardFrames(fps)` | `name`, `price`, `logo?`, `product?`, `originalPrice?`, `priceLabel?`, `tagline?`, `cta?`, `background?`, `whiteToAlpha?` | 结尾卡：入场约 1 秒后静止停留 ≥1.5 秒，自带背景不黑屏；Sequence 时长用 `endCardFrames(fps)` |
| `LogoReveal` | `src?`, `text?`, `effect?: 'pop'\|'scale'\|'mask'\|'wipe'`, `size?`, `whiteToAlpha?`, `blend?`, `plate?: 'auto'\|'light'\|'dark'\|'none'` | Logo 入场；白底 logo 打开 `whiteToAlpha`（深色背景）或 `blend='multiply'`（浅色背景）；`plate='auto'`（默认）检测到深色字标（深色像素 >20%）自动垫浅色底板，深色背景上不会看不见 |
| `FeatureCard` / `CountUp` / `BarChart` / `LineChart` | 同 v1 | 功能卡、数字滚动、柱状/折线图 |

```tsx
<ProductHero src="uploads/pods.png" />
<SpecCallout value="-42dB" label="主动降噪" anchor={{x: 0.55, y: 0.4}} delay={20} />
<Sequence from={total - endCardFrames(fps)} durationInFrames={endCardFrames(fps)}>
  <PriceEndCard logo="uploads/logo.png" product="uploads/pods.png" name="Pods Air" price="¥399" cta="立即抢购" />
</Sequence>
```

## 6. 原生 HTML / Canvas / DOM / GSAP 页面

`NativeFilm` 保留源页面的Canvas/DOM/真实组件和GSAP镜头，只负责逐帧推进时间、等待绘制和输出像素。
源码位于`src/native/<name>/source/`，浏览器运行文件位于`public/native/<name>/`，均进入源码指纹和版本快照。

先根据原技能生成可浏览HTML，或者给工具原构建入口：

```bash
FENGMOTION_NODE_MODULES=<共享运行依赖目录> node <运行时>/kit/v2/native-adapter.mjs \
  --project . --source <原生工程目录> --name music-mv --html index.html --profile music-mv --audio uploads/master.wav
# React/GSAP原工程尚需构建时追加：--build-entry build.mjs --build-output dist
```

工具不改根Composition/film.config，不安装依赖。原生构建在`.cache/native-build`暂存，用共享依赖完成；
只有制作源码和构建输出复制入快照范围。保留源码会获得当前用户写权限，导入包自身仍保持只读。
后续修改直接以`src/native/<name>/source`作为`--source`重建；同主题保留自定义adapter、wrapper和音轨，完整同步发布树并移除旧文件。
从另一份外部源码替换已有主题时必须显式`--update`；构建失败保留原发布内容。profile、HTML入口、音轨及资源origin变化需先明确调整清单与适配器。

构建依赖只预检build-entry可达模块；浏览器模块由真实构建器解析，缺包明确报错。可以重复`--require <包名>`增加已知直接依赖；
Guizang默认starter已实证需要esbuild、React、React DOM、GSAP，附带渲染工具所需Playwright/Three不会被误列为当前构建的必需项。
接入真实产品组件还应核对其JS/CSS/字体依赖，FengMotion产品影片的桌面清单见`desktop/README.md`。

| profile | 原生时间入口 | 单位 | 就绪信号 |
|---|---|---|---|
| music-mv | renderAt | 秒 | sceneReady |
| wallstreet-seek | seek | 秒 | ready |
| wallstreet-renderAt | renderAt | 秒 | ready |
| guizang | seek | 秒 | __filmReady |
| custom | 必须给handler/time-unit | 明确seconds或milliseconds | 存在的ready/sceneReady/__filmReady等Promise |

工具生成`NativeScene.tsx`、`adapter.ts`及来源适配清单，创作方把NativeScene放进现有Composition。手动写时例如：

```tsx
import {NativeFilm} from '@fengmotion/kit'
import {Audio, staticFile} from 'remotion'
export const Scene = () => <>
  <NativeFilm src="native/movie/index.html" handler="seek" timeUnit="seconds" />
  <Audio src={staticFile('uploads/master.wav')} />
</>
```

平台输入按frame/fps换算为毫秒，再按显式timeUnit传给原函数，不能凭函数名猜单位。每帧等待异步seek和浏览器绘制；
Player合并待处理跳帧，正式渲染仍逐帧等待。缺handler、readiness拒绝、seek拒绝/超时均明确失败。

iframe只开`allow-scripts`，没有`allow-same-origin`；本地存储为易失隔离存储。静态fetch通过父桥校验，只读本项目public静态前缀，
禁止真实API和跨源fetch。CDN字体/脚本需要`--asset-origin <origin>`或NativeFilm的assetOrigins；推荐将许可允许的资源本地化。
渲染bundle服务与实时预览仅对有效public文件开放CORS，控制接口不开放。iframe内audio/video/WebAudio静音，最终母带必须显式挂Audio。
原技能合成的音乐、旁白和动作音效应先混为真实母带，记录来源和许可。

Wallstreet原仓不附带字体，其ready会等待MiSans、阿里妈妈数黑体、Bebas Neue和Montserrat等原配字体；按源README准备许可允许的字体并记录出处，缺字体不能声称就绪。
桥对本项目静态图片的动态src设置匿名CORS，避免opaque iframe内Canvas取像素被污染；不开放同源权限或第三方无CORS资源。

工作台实时引用检测`data-fengmotion-native-film`，用后台source/frame取真实画面，不能把iframe空壳克隆为黑图。
每次适配须真实验首/中/尾、异步失败、快速跳帧和音轨。`backend/src/test/native-film.browser.test.mjs`为显式启用的真实Chromium回归；
技术fixture和上游样板通过不代表最终三片质量已验收。

### 原生时间线元数据

原生页面在readiness完成后暴露`window.fengmotionTimeline`对象或返回该对象的异步函数。数据须来自实际渲染所用的分段/字幕时间结构：

```js
window.fengmotionTimeline = {
  schemaVersion: 1, timeUnit: 'seconds', durationSeconds: 10,
  tracks: [{id: 'shots', name: '场景', clips: [
    {id: 'opening', name: '开场', kind: 'shape', start: 0, duration: 4},
    {id: 'result', name: '结果', kind: 'shape', start: 4, duration: 6},
  ]}],
}
```

类型为`shape/text/image/video/audio`，每条轨及其片段使用唯一稳定ID，同轨按时间排序且不重叠；最多60轨/400片段，元数据不超过256KiB。
桥等待声明完成，校验时长、范围、身份后登记到SequenceManager，实时和正式渲染使用同一来源。声明错误明确失败；没有声明时保留覆盖全片的“原生画面（未提供分段）”。
标题、Canvas人物和内部DOM不会自动变成独立可直接编辑的图层。轨道片段可用于定位/引用真实时间范围，修改仍通过确认后的AI请求。
最终根Audio由真实渲染音频注册采集；母带中的音效/配乐不拆成虚构独立轨。


### 通用页面驱动（不按仓库名称分派）

新技能使用独立JSON驱动说明：

```json
{"schemaVersion":1,"seek":{"path":"movie.drawFrame","timeUnit":"seconds"},"ready":{"path":"movie.boot","kind":"promise"}}
```

`native-adapter.mjs --project . --source <页面目录> --name <主题> --driver-file <JSON路径>`生成NativeScene和持久化driver；旧profile继续兼容。接入说明的版本格式会规范化为NativeFilm内部`{handler,timeUnit,readiness:{path,type}}`。
仅解析安全的全局自有属性路径，不执行字符串表达式或原型链getter；明确等待Promise或调用就绪函数，保留异步seek及错误传播。同一文件的driver不能与旧handler/timeUnit混用。缺就绪、拒绝、超时和非法路径均明确失败。

已用未知命名的movie.drawFrame和stage.paint在Chromium及短MP4实测秒/毫秒与异步驱动；这验证驱动能力，不表示任意skill自动完整兼容。原生timeline声明、画面元素映射和声音仍各自验证。

### 本机共享技能工具（2026-11-28）

原生构建依赖优先级为显式`--node-modules`、`FENGMOTION_SKILL_NODE_MODULES`、平台`FENGMOTION_NODE_MODULES`。平台Remotion渲染仍用原平台目录；不要把只含上游构建工具的目录交给Remotion。修改现有影片时以`src/native/<name>/source`重建；外部`--source --update`明确替换保留源码，不是合并补丁。构建缓存目录是可丢弃暂存信息，不作为版本产物身份。

### 框架无关的命中框与声明式镜头清单

- `hitRegions.ts`：`normalizeHitRegion`、`registerHitRegions`、`clearHitRegions`、`createHitCollector`、`useHitRegions`、`projectPoint3D`、`rectFromProjectedPoints`。任意非 DOM 渲染层（Canvas2D、WebGL/Three.js、PixiJS、p5 等）在绘图循环把物体 2D 包围盒挂到宿主元素 `__fmHitRegions` 上，工作台预览探针即可穿透全屏画布悬停、点选、显示遮挡层级并回传源码坐标。
- `manifest.ts`：`defineFilmManifest`、`manifestToNativeTimeline`、`manifestShotSlices`、`registerFilmManifest`、`clearFilmManifest`、`useFilmManifest`。声明式定义镜头起止帧、轨道归属与 `contentKey`/`files`，供工作台时间线即时出轨及 `shot-proxy-cache.mjs`（`film.shots.json`）按镜头增量代理渲染缓存。
