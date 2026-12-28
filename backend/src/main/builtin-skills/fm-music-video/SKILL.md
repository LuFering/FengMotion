---
name: 音乐短片工作流
description: FengMotion 内置。用一首歌 / 一段音乐做卡点视频、MV、音乐可视化、歌词视频：五问（用途平台、时长、风格、要不要文字/歌词、高潮处理）→ 读后端节拍分析 → 按段落能量排镜头（高潮最强）→ 用组件包节拍工具切点（提前 1–2 帧）→ 样帧选一 → 出片前自检（对拍率、能量曲线、无多余文字、音轨存在）。用户上传了音频、说「用这首歌」「卡点」「MV」「音乐视频」时使用。
---

# 音乐短片工作流（FengMotion 内置）

> 派生自 [BuzyOwl/song-video-director](https://github.com/BuzyOwl/song-video-director) 的 music 模式与 craft/timing
> （MIT，commit ba4cb59），按 FengMotion 环境改写：节拍改用后端分析结果，去掉 song_facts.py / film_gate.py /
> 人声分离 / AI 视频片段 / 独立评审子代理等本环境做不到的步骤；支持 `@fengmotion/kit` v2 与预装 `three` 真 3D 电影摄影管线。原许可见 `LICENSE-song-video-director.txt`。

最高目标：**画面跟着音乐呼吸**——安静处安静，高潮处炸开；切点看起来正好落在拍上。

## 0. 这个环境里能用什么、不能用什么（先读）

| 能用 | 不能用（不要尝试，也不要找替代安装） |
|---|---|
| 用户上传的音频（`public/uploads/`），后端写好的节拍文件 `public/analysis/<资产名>.beats.json`（完整拍点、重拍、段落，毫秒），以及 `resources-in-use.md` 里的**节拍条目**摘要 | Python（song_facts.py / film_gate.py / doctor.py 都不存在）、librosa、人声分离 |
| `@fengmotion/kit` v2 节拍工具、可视化组件、80s 赛璐璐 2D 动画引擎（`<FilmPostCanvas preset="anime80s">` 与 `cel80` 系列 `createStreetPlate` / `createSkylinePlate` / `drawHead80` / `celDraw`，见 kit 目录 `CEL80.md`）与 3D 电影光学管线（`createCinema3DEngine`、`createCinema3DPost`、`createRainyGlassMaterial`、`createBokehTexture`，见 kit 目录 `CINEMA3D.md`），及预装 `three`（含 `three/examples/jsm/postprocessing/*`、`Reflector`、`RoomEnvironment`） | p5 / `@remotion/three`、AI 视频片段、生图 |
| Canvas2D / SVG / CSS 几何与粒子，或 Three.js 真 3D PBR 空间摄影 + 强因果道具蒙太奇 | Whisper 逐词对齐（有人声的歌可用上传 `.srt`/`.lrc` 或关键词） |
| 提问卡、方向样张、本项目截帧命令 | 自己用 ffmpeg 混音 / mux、上传 YouTube、写 `~/.video-director/` |

- **你听不到音乐**。节奏、段落、高潮只看节拍文件（或 `resources-in-use.md` 的节拍条目），不按经验或用户口述猜 BPM。
  写明「没有检测到稳定节拍」时不要编造节拍：大切换放在段落变化处，其余按画面节奏。
- **音轨必须挂上**：成片的声音只来自工程里的 `<Audio>`，没有 `<Audio>` 就是静音片。

## 1. 关键需求对齐（信息不全时用提问卡；已明确或说「直接做」时可直接推进）

先读 `resources-in-use.md`：确认音频已在 `public/uploads/`，记下 BPM、段落和总时长。两三句话说出你听到的
「这首歌」（按节拍条目：多快、几段、高潮大约在第几秒），然后**一张**提问卡问下面五题（用户已答的跳过）：

| id | 问题 | 选项（推荐项放第一个并标「（推荐）」，按这首歌改写） |
|---|---|---|
| format | 发在哪里、什么画幅？ | 抖音/视频号竖屏 9:16（推荐）/ B 站/官网横屏 16:9 / 方形 1:1 |
| duration | 用多长？ | 截取高潮前后约 30 秒（推荐，写出具体区间如「0:42–1:12」）/ 前 15 秒 / 整首（写出总时长） |
| style | 什么感觉？ | 3 个针对这首歌的方向（如「霓虹几何：网格+线框随拍跳」「频谱可视化：环形能量随音量」「大字卡点：每小节一句」），与样帧 label 一致 |
| text | 画面上要不要文字 / 歌词？ | 不要任何文字（推荐纯音乐时）/ 只放歌名和作者 / 关键词随拍闪现（请填写）/ 逐句歌词（请提供歌词文本） |
| climax | 高潮怎么处理？ | 炸开：白闪+冲击波+粒子+轻震屏（推荐）/ 骤停半拍再重击 / 慢动作放大，不加闪光 |

最后一题开放补充（textarea，选填）。下面加一句「也可以直接回复『直接做』，我按推荐方案开始。」
用户回答后把决定写进 `decisions.md`，**同一轮做到出片**。

## 2. 读节拍、定段落能量

**优先读后端写好的节拍文件**（完整真实拍点，毫秒）。`resources-in-use.md` 每条音频都写了它对应的数据文件路径：

```tsx
import {useBeatAnalysis, sections, msToFrame} from '@fengmotion/kit'
const beats = useBeatAnalysis('analysis/<资产名>.beats.json')   // 加载期间自动挂起渲染
if (!beats) return null
```

- 段落：`sections(beats)` → `{startMs, endMs, role, energy}`，`role` 是 `intro / build / drop / break / outro`（`drop` = 高潮）。
  按帧排镜头用 `useSectionPlan(beats)` → `{role, from, durationInFrames, energy}`。
- **没有 `.beats.json`**（`resources-in-use.md` 写了节拍但没写文件路径）时，才手填，**注意单位**：条目写的是**秒**，要 ×1000：
  `const beats = parseBeats({bpm: 128, firstBeatMs: 420, durationMs: 182000})`，`beatGrid(beats)` 按首拍 + 间隔补全。
- 截取区间不从 0 开始时（如只做 0:60–1:28）：**不要自己写 `<Audio startFrom=…>` 或手算帧偏移**（源素材与成片帧率不同时会越播越错位）。
  节拍用 `const clip = clipBeats(beats, {fromMs: 60000, toMs: 88000})`，之后所有节拍组件、`sections`、`BeatCut` 都传 `clip`（片段第 0 毫秒 = 歌曲 fromMs）；
  声音用 `<SongClip src="uploads/<文件名>" fromMs={60000} toMs={88000} />`；频谱 / 波形 / 能量环传 `songStartMs={60000}` 与声音对齐。
  片长 = `msToFrame(toMs - fromMs, fps)`。

## 3. 镜头表（写进 `decisions.md` 再动手）

每段一行：`区间 · 段落(intro/build/drop/break/outro) · 能量 0–1 · 画面 · 动效强度 · 切换方式`（段落与能量直接抄 `sections(beats)` 的结果）。

- **按 BPM 定切点密度**：< 75 BPM 在乐句（4–8 小节）上切；75–110 在小节（重拍）上切；> 110 可以在拍上切。
- **能量曲线**：安静段画面少动、元素少；渐强段逐步加元素和速度；**高潮段最强**（最快的切、最亮的颜色、`DropFlash`）；
  回落段收。不要全片一个强度。用 `energyAt(beats, ms)` / `useBeat(beats).energy` 驱动强度，而不是写死。
- **钩子**：前 1.5 秒要有一个抓眼的画面，标题（如有）落在第一个重拍上。
- **重复要成长**：第二次副歌沿用第一次的母题，但换镜头、换揭示方式，不原样重放。长于30秒时，镜头表至少包含可辨认的景别或构图变化（如近景轮廓、纵深隧道、偏心阵列）；不能把一个居中物体持续旋转90秒当成有段落的MV。
- **电影感真 3D 叙事长片模式**：当曲风偏实拍电影/氛围故事 MV 且片长 ≥ 30 秒时，按 `CINEMA3D.md` 采用「片场复用」结构（建 2–4 个常驻 3D 主片场 `src/worlds/` + 3–5 个贯穿道具 `src/props/`，用 `src/shots/` 调度机位与灯光），先做 2–3 张英雄帧（Lookdev）锁定质感，再按幕（主歌/副歌/桥段/尾声）逐幕抽帧核查暗部曝光、景别跨度与文字裁切。
- **先保主体再加装饰**：优先使用 `Wireframe` 等已验证组件；用户说“主体不见”时先截图确认完整轮廓出现，别用白点、光晕或满屏实心色块替代。连续两轮同一形态失败时改用已验证的组件，不复制错误画法。
- **静止必须有意**：长停顿时也保留一点呼吸（颗粒、光晕、缓慢漂移），完全冻结的画面看起来像 bug。

## 4. 切点与拼装（组件包 v2，参数看源码注释）

| 用途 | 组件 / 函数 | 要点 |
|---|---|---|
| 切点帧号 | `cutsOnBeats(beats, fps, {every, lead, downbeatsOnly, fromMs, toMs})` | 默认 `lead: 2` 即切点提前 1–2 帧，看起来正好在拍上；不要自己 `Math.round(sec*fps)` 再晚几帧 |
| 按拍轮换镜头 | `BeatCut` | `children` 是镜头数组，按 `every` 拍轮换；`roles={['drop']}` 只在高潮段快切，其余段落保持镜头 |
| 按段落排镜头 | `useSectionPlan(beats)` | 每段一个 `<Sequence from={s.from} durationInFrames={s.durationInFrames}>`，强度按 `s.energy` |
| 随拍脉冲 | `useBeat(beats)` → `pulse`、`section`、`energy`；`BeatPulse` | 缩放/亮度随 `pulse` 衰减，强度乘 `energy` |
| 高潮 | `DropFlash at={高潮帧}` | `at` = `msToFrame(sections(beats).find(s => s.role === 'drop').startMs, fps)`；没有 `drop` 段就用能量最高的段 |
| 可视化 | `AudioSpectrum` / `AudioWaveform` / `EnergyRing` | `src="uploads/<文件名>"`（public/ 相对路径，组件内部解析），与 `<Audio>` 是同一个文件 |
| 几何/动画/3D | `NeonGrid` / `Wireframe` / `ParticleBurst` / `Shockwave`、80s 赛璐璐 2D 动画引擎（`<FilmPostCanvas preset="anime80s">` + `cel80`，直接 `import` 使用不重写缩水版，详见 `CEL80.md`）或真 3D 电影摄影（`createCinema3DEngine` / `createCinema3DPost`，详见 `CINEMA3D.md`） | 按曲风选用，优先复用 kit 引擎 |
| 毫秒↔帧 | `msToFrame` / `frameToMs` | 所有时间都过这两个函数，不要混用秒和毫秒 |
| 安全区 | `SafeArea` | 竖屏有文字时包住文字 |

**音轨**：在根 Composition 里挂 remotion 的 `<Audio src={staticFile('uploads/<文件名>')} />`（只挂一次；remotion 自带的 `<Audio>` 要 `staticFile`，组件包的组件直接收 `'uploads/<文件名>'`），
`durationInFrames` 不超过音频剩余长度。写完 `grep -rn "<Audio" src/` 确认它在。

## 5. 样帧选一（与第 1 步同一轮）

照 AGENTS.md「方向样张」：`sketches/01/` 画 3 帧，每帧是一个方向的**高潮画面**（不是最好看的那一帧，
而是最难做的那一帧），label 与提问卡 style 选项一致。用户点选会发来 `[sketch — <id>]`。

## 6. 出片前自检（逐条核对）

截这几帧：开场第 1 秒、第一个切点的前一帧和当帧、高潮起点当帧和 +3 帧、安静段中点、最后一帧。逐条打勾：

- [ ] **对拍率**：在代码里用 `beatHitRate(切点帧号数组, beats, fps)` 算一遍，切点落在拍上（容差 ±2 帧）的比例 ≥ 80%；
      不到就检查是否混用了秒/毫秒、截取时是否所有节拍调用都用了 `clipBeats` 的结果。把数字写进 `decisions.md`。
- [ ] **段落能量曲线**：高潮段的动效强度（切点密度、闪光、粒子）明显高于其他段；安静段明显更静。
- [ ] **主体确实画出来了**：在高潮与安静段的成片帧里，确认镜头表里的线条、图形或图片可见；只有底色或渐变时先查主体是否漏画，不要只提亮背景。手写 SVG 时，`polygon points` 用坐标对，路径命令用 `path d`；嵌套 `Sequence` 内核对局部帧号。有意只保留柔光或留白时在 `decisions.md` 记下时段与理由，不为过检查添加用户不要的元素。
- [ ] **没有用户不要的文字**：用户选了「不要任何文字」时，画面上没有任何字（包括四角读数、水印、调试文字）。
- [ ] **音轨存在**：`src/` 里有 `<Audio>`，指向 `public/uploads/` 里真实存在的文件；音频起点与拍点偏移一致。
- [ ] 画幅、时长与 `decisions.md` 一致；最后一帧不是黑屏（结尾在拍上收住或渐暗到有内容的画面）。
- [ ] **看的是成片，不是代码**：画面项要在对应时刻截出的帧里亲眼确认；音轨与对拍率按上面的代码和数据核对，静帧不能证明声音存在或动画节奏正确。最终回复里不要写没确认过的镜头、特效或字幕。

有一条不过就改，改完只重截那一帧；若有未确认项，在最终回复里如实说明。
**回复里说的切点提前几帧、对拍率多少，必须是代码里的实际值**，不要凭印象写。

## 改版

用户给时间戳反馈（「0:12 那里不对」）：换算成帧号找到对应镜头，截那一帧看清原因（时机、强度、画面），
只改那一段。同一件事被否两次，用提问卡给 2–3 个具体选项让用户选。
