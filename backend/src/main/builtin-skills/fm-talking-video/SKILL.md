---
name: 口播视频工作流
description: FengMotion 内置。把一段口播 / 访谈 / 自拍讲话视频剪成短视频并加字幕：必问平台画幅、字幕风格、是否剪语气词和停顿、是否加关键词卡 / 人名条 → 读后端转写的逐字字幕（startMs/endMs 是毫秒）→ 用组件包 TikTokCaptions / TalkingCut / KeywordCard / LowerThird / PortraitCrop 拼装 → 出片前自检（字幕可见、同步、避开原片烧录字幕与人脸、竖屏人物铺满）。用户上传了人物讲话视频、说「口播」「加字幕」「剪一下」「去掉嗯啊」时使用。
---

# 口播视频工作流（FengMotion 内置）

> 派生自 [BuzyOwl/song-video-director](https://github.com/BuzyOwl/song-video-director) 的 talking 模式与 talking/checks.md
> （MIT，commit ba4cb59）和 [Fats403/remotion-captions-kit](https://github.com/Fats403/remotion-captions-kit) 的字幕规则
> （MIT，commit d4dbfe6），按 FengMotion 环境改写：转写改用后端生成的字幕文件，剪辑改用组件包按字幕时间戳计算，
> 去掉 faster-whisper / MediaPipe / prep.py / compile.mjs / HyperFrames 等本环境做不到的步骤。
> 原许可见 `LICENSE-song-video-director.txt`、`LICENSE-remotion-captions-kit.txt`。

最高目标：**语气词和长停顿没了、节奏紧，字幕看得清、对得上嘴，画面不挡脸**。

## 0. 这个环境里能用什么、不能用什么（先读）

| 能用 | 不能用（不要尝试，也不要找替代安装） |
|---|---|
| 用户上传的视频（`public/uploads/`）与后端写好的字幕 `public/captions/<资产名>.json`（Caption[]）/ `.srt`，以及 `resources-in-use.md` 里的「人声」条目（全文、句子时间） | Python（prep.py / verify.py / render.py）、faster-whisper、VAD、MediaPipe 人脸检测 |
| `@fengmotion/kit` v2 口播组件（film.config.json `"kit": "v2"`）、`@remotion/media`、`@remotion/captions` | `npm install remotion-captions-kit`（项目不能装包；组件包里已有等价的 `TikTokCaptions`） |
| 提问卡、方向样张、本项目截帧命令（有次数上限） | HyperFrames、TTS 配音、AI 生图、自己用 ffmpeg 剪片 / 出片 |

- **字幕时间单位是毫秒**：Caption 的 `startMs` / `endMs` / `timestampMs` 都是**毫秒**。换帧一律用
  `msToFrame(ms, fps)`（= `Math.round(ms / 1000 * fps)`）。**绝不要**把毫秒当秒乘 fps——那样字幕会出现在几小时之后，
  整片看起来字幕「全透明」。
- **转写会听错字**：按用户给的文案或原片可读字幕校正字面，**时间不动**；没有证据不要凭近义词猜改原话。写明「转写不可用」时如实告诉用户，可以上传 .srt。
- **人脸位置靠你看**：没有人脸检测。先截 1–2 帧原片看人在哪、原片底部有没有烧录字幕、开头有没有人名条，再定布局。

## 1. 问询（第一轮，★出提问卡后停下）

先读 `resources-in-use.md`：视频多长、什么比例（宽×高）、人声全文。截原片第 1 秒和中间各一帧，看清人脸位置与
**原片自带的烧录字幕 / 人名条**。两三句话说出你的理解（「这是一段 xx 秒的横屏口播，讲的是……，画面底部已有烧录字幕」），
然后**一张**提问卡问下面这些（用户已答的跳过；**平台/画幅必须问**，不要默认横屏）：

| id | 问题 | 选项（推荐项放第一个并标「（推荐）」，按这段素材改写） |
|---|---|---|
| format | 发在哪里、什么画幅？ | 抖音/视频号/小红书 竖屏 9:16，人物居中铺满（推荐）/ 保持原画幅（写出原片比例）/ B 站横屏 16:9 |
| captions | 字幕什么风格？ | 逐字高亮大字幕，关键词变色（推荐）/ 整句白字黑边，底部常规 / 不加字幕 |
| burned | 原片已有烧录字幕时：新字幕怎么放？（只在看到烧录字幕时问） | 新字幕放到画面上方避开旧字幕（推荐）/ 用底条盖住旧字幕再放新的 / 不加新字幕 |
| trim | 剪掉语气词和长停顿吗？ | 剪掉「嗯 / 呃」和超过 0.15 秒的停顿，节奏紧凑（推荐）/ 只压缩长停顿，保留口癖 / 不剪，保持原样 |
| cards | 要不要关键词卡 / 人名条？ | 每 5–8 秒一个关键词大字卡 + 开头人名条（推荐，请填写姓名和身份）/ 只要关键词卡 / 都不要 |

最后一题开放补充（textarea，选填）：必须出现的文字、要校正的错字、品牌色。下面加一句
「也可以直接回复『直接做』，我按推荐方案开始。」用户回答后把决定写进 `decisions.md`，**同一轮做到出片**。

## 2. 读字幕、算剪辑

```tsx
import {useCaptions, buildTalkingCut, TalkingCut, TikTokCaptions, msToFrame} from '@fengmotion/kit'
const captions = useCaptions('captions/<资产名>.json')   // Caption[]，毫秒；加载期间自动挂起渲染
```

- 有静音文件时一起读：`const silences = useSilences('analysis/<资产名>.silences.json')`（声学静音区间，毫秒），传给
  `buildTalkingCut(..., {silences})`，剪辑点以真实声音为准；两个 hook 都返回 `null` 时先 `return null`。
- 剪语气词与停顿：`buildTalkingCut(captions, {silences, fillers: ['嗯','呃','额','唔'], phraseFillers: [], maxGapMs: 150, padMs: 60})`。
  「那个」「就是」常有实义，只在用户明确要剪时加进 `phraseFillers`。用户选「不剪」就不调用它，直接放原片。
- 返回的 `cut.captions` 已平移到成片时间轴，**字幕只用它**，不要再用原始 captions；`cut.durationMs` 就是口播总时长，
  `durationInFrames = msToFrame(cut.durationMs, fps)`（片头片尾另加的帧数要算进去）。
- 原片时间点（如人名条应出现在第 3 秒）换到成片：`cut.mapMs(3000)`。
- 剪辑点只在停顿里：不要手工剪在字中间；`padMs` 不要小于 40。

## 3. 拼装（组件包 v2，参数看源码注释）

| 画面 | 组件 | 要点 |
|---|---|---|
| 剪好的口播 | `TalkingCut` | `src="uploads/<文件名>"` + `segments={cut.segments}`；按当前画布自动铺满（cover），只需传 `focusX/focusY`（人脸中心，0–1，按你截的帧估），必要时 `zoom` 1.1–1.3；原片宽高不用填，也不要写死画布尺寸 |
| 不剪时铺满 | `PortraitCrop` | 同上，横屏人物做 9:16 时人物居中，不会只占一角 |
| 字幕 | `TikTokCaptions` | `captions={cut.captions}`、`platform="douyin"`（竖屏）、`keywords` 关键词变色；原片有烧录字幕时传 `avoid={{from: 0.8, to: 0.95}}`（按截帧实际位置填）或 `position="top"` |
| 关键词卡 | `KeywordCard` | 包在 `<Sequence from={msToFrame(该句 startMs, fps)} durationInFrames={…}>` 里；字在句子出口那一刻出现，不早于这句话 |
| 人名条 | `LowerThird` | `name` / `title` 只用用户给的；原片开头已有人名条时不要再叠一个 |
| 安全区 | `SafeArea` / `platform="douyin"` | 竖屏文字避开底部文案区与右侧按钮 |

- **一条字幕道、一条卡片道**：关键词卡放在字幕上方（默认 `y=0.3`），两者不重叠；任何文字都不压在脸上。
- 字号：竖屏 1080 宽字幕 ≥ 64px（组件默认值即可），不要为了塞字缩小字号——字多就分页。
- 声音来自 `TalkingCut` / `PortraitCrop` 里的视频本身，不要再另挂一份同一音频（会重音）。

## 4. 样帧（可选，与第 1 步同一轮）

照 AGENTS.md「方向样张」：`sketches/01/` 画 2–3 帧，同一句话在不同字幕风格 / 布局下的样子（人物铺满 + 字幕 + 关键词卡），
label 与提问卡 captions 选项一致。

## 5. 出片前自检（逐条核对）

截这几帧：第一句话说到一半、有关键词卡的那句中点、原片有烧录字幕的时刻、最后一句话。逐条打勾：

- [ ] **字幕可见**：截到的每一帧都能看到当前那句字幕（不是透明、不是在画外、颜色和背景有对比）。看不到首先查毫秒/秒混用。
- [ ] **同步**：截帧时刻字幕显示的就是这一时刻正在说的那句（对照 `cut.captions` 里这一帧附近的 `startMs`）。
- [ ] **避开烧录字幕与人脸**：新字幕、关键词卡、人名条都不压在原片字幕和脸上；两层字幕没有叠在一起。
- [ ] **竖屏人物铺满**：9:16 成片里人物在画面中部，不是缩在一角或上下大黑边。
- [ ] 画幅、时长与 `decisions.md` 一致；剪辑后没有切掉字头字尾（截剪辑点前后各一帧看口型）。
- [ ] 用户说「不要」的元素（人名条、关键词卡、某些字）确实没有出现；字幕错字已按用户文案校正。
- [ ] **看的是成片，不是代码**：以上每条都要在对应时刻截出的帧里亲眼确认（字幕挑有人说话的时刻，卡点 / 高潮挑那一段中间，结尾挑最后一帧）；有音乐或口播的，确认根 Composition 挂了 `<Audio>` 且引用 `public/uploads` 下那个文件。只读代码判断「应该没问题」的不算通过，最终回复里也不要写没截帧确认过的镜头、特效或字幕。后端出片前还会按秒试渲染整片，连续 1 秒以上几乎全黑会让你补一轮。

有一条不过就改，改完只重截那一帧。自检次数用完就停，在最终回复里如实写哪一条没确认。
回复里说「剪掉了多少秒 / 几个语气词」时用 `cut.removed` 与 `cut.durationMs` 的实际值。

## 常见素材问题的处理

- 原片已有烧录字幕时，先在几个说话时刻看清位置。保留原字幕或只保留新字幕二选一；需要新字幕时用合适裁切/遮挡处理旧字幕，不能让两层同时竞争，也不能为去字裁掉脸、头饰或话筒主体。
- 关键词卡按对应语义短暂出现，通常 2–3 秒后退出，不用一张卡横跨整段讲话；避开脸与头饰，长词按语义换行，不把最后一个字挤成一行。
- 转写有疑问时对照用户稿或原片字幕；没有证据不要擅自把「惊异」改成「惊讶」等近义词。抽查开头、中间和结尾的字音同步，静帧只能确认可见，不能证明音画已同步。

## 改版

用户给时间戳反馈：成片时间先用 `cut.segments` 换回原片时间，截那一帧看原因（字幕页、卡片道、焦点、剪辑点），
只改那一处。同一件事被否两次，用提问卡给 2–3 个具体选项让用户选。
