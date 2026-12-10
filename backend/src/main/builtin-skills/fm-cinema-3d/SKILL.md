---
name: 3D电影叙事工作流
description: FengMotion 内置。用 Three.js 真 3D PBR 空间摄影、强因果道具蒙太奇与 35mm 光学后处理制作电影感叙事短片或完整 MV（15 秒至 4 分钟）：片场复用（worlds/ + props/ + shots/）→ 英雄帧定调（Lookdev）→ 节拍卡点剪辑 → 暗景微距曝光与文字防裁切自检。用户追求实拍电影质感、强故事氛围、不想做 2D 简笔画或 PPT 时使用。
---

# 3D 电影叙事工作流（FengMotion 内置）

> 适用场景：电影感叙事 MV、情绪短片、实景空间氛围片（支持 15 秒高潮片段至 1–4 分钟完整长片）。
> 最高目标：**用真 3D 摄影机调度、物理光影与道具因果链讲故事**，绝不退化成 2D 简笔画、静态图平移或 PPT 卡片。

## 0. 这个环境里能用什么、不能用什么（先读）

| 能用 | 不能用（不要尝试，也不要找替代安装） |
|---|---|
| 共享运行时预装的 `three`（含 `examples/jsm/postprocessing/*`、`RoomEnvironment`、`Reflector`）与 `@fengmotion/kit` v2 光学/PBR 原语（详见 kit 目录 `CINEMA3D.md`） | `npm install`、`@remotion/three`、外部网络抓图、Python 脚本 |
| 用户上传音频（`public/uploads/`）、后端实测节拍 `public/analysis/<名>.beats.json` 及 `resources-in-use.md` 摘要 | 凭感觉编造 BPM 或手写固定帧数累加（会导致长片拍点漂移） |
| 本项目截帧自检命令（`render-project.mjs --stills`，支持硬件 GL 加速）与 `view_image` 亲眼核对 | 自己调平台渲染接口或编造未验证的镜头效果 |

- 渲染器初始化务必开启 `preserveDrawingBuffer: true`（推荐直接用 `createCinema3DEngine` + `createCinema3DPost`）。
- 如用户上传了音频，根 Composition 必须挂载 `<Audio src={staticFile('uploads/<文件名>')} />`；截取非 0 起点片段时用 `startFrom={Math.round(startSec * fps)}` 或 `<SongClip>` 对齐。

## 1. 题材与视觉定调（信息不全时短问，明确要求直接做则直接推进）

- 结合歌词/曲风/用户描述确定 **主世界基调**（不预设单一暗黑雨夜，可按题材自由选择日落公路、雨夜街头、复古室内、雪夜列车、晨光咖啡馆、霓虹都市等）。
- 完整长片（≥ 45 秒）优先采用 **「英雄帧定调 → 按幕施工」**：先搭主片场并截 2–3 张高潮英雄帧确认光影质感，再按音乐段落（前奏 / 主歌 / 预副歌 / 副歌 / 桥段 / 尾声）铺开全片。

## 2. 长片架构铁律：「片场复用（Set + Props + Shot）」

- **短片（≤ 20 秒）**：拆 5–6 个强因果独立镜头，景别跨度明显（宽景建立 + 10–30cm 道具微距 + 浅景深特写）。
- **完整长片（≥ 30 秒至 4 分钟）**：**严禁每镜从零写一次性几何体**，必须按三层组织源码：
  1. `src/worlds/`：**2–4 个高密度常驻 3D 主片场**（例如外景街道/车站、交通工具内饰、室内房间），在单 `WebGLRenderer` 内复用，切镜只切换可见场景与灯光情绪，不反复销毁重建 `WebGLContext`；
  2. `src/props/`：**3–5 个贯穿全片的核心叙事道具**（如手写便条、钥匙、硬币、电话、车灯、杯盏、窗帘），靠物理状态变化推进因果；
  3. `src/shots/`：按实测节拍数组编排分镜，每镜专注调度机位、焦段（24–35mm 宽景 vs 85–100mm 微距）、灯光色温变化与道具动画。
- **性能守恒**：`Reflector` 水面/镜面反射仅在地面入镜的镜头开启，避免微距特写多渲一倍场景。

## 3. 反低模与叙事工艺底线（详见 kit 目录 `CINEMA3D.md`）

1. **绝不硬拼圆柱+球体假人**：用第一人称环境框景（车窗/方向盘、门框、桌台）+ 道具物理动作（拾起、投币、按键、拉紧电话线、开灯）表现人的在场与情绪。
2. **拒绝纯色方块与低边数棱锥**：曲面分段 ≥ 24–36；近景英雄道具必须带 PBR 贴图或 `CanvasTexture` 纹理细节，直接复用 `@fengmotion/kit` 预置 PBR 原语（`createWetAsphaltFloor`、`createBrushedMetalMaterial`、`createCityFacadeMaterial`、`createNeonSignBox`、`createRainSystem`、`createPaperNoteMesh`、`createLitCurtainWindow`、`createRetroDisplay`、`createRainyGlassMaterial`、`createBokehTexture`）。
3. **重拍切镜与情绪起伏**：所有镜头切点严格对齐实测拍点数组；安静段慢推静观，高潮段提速切镜并抬高冷暖光比，尾声用纯画面意象收束（除非用户要求，不在画面强印无关数字或大字字幕）。

## 4. 出片前自检（每幕必抽帧亲眼看图）

使用 `render-project.mjs --stills` 覆盖开场、各幕代表镜头、暗景微距、高潮切点及结尾帧（必要时抽 0.2s–0.4s 连续动作条），用 `view_image` 逐项核对：

- [ ] **暗景与微距曝光**：深色金属、硬币、按键等微距必须有 0.3–1.2m 近距主光或轮廓光，严禁主体黑成一团；
- [ ] **高光与过曝控制**：灯箱、顶灯、纸张不烧白，光晕克制有电影层次；
- [ ] **文字与边界**：道具上的文字、数码屏无右缘裁切、无错位遮挡，不含用户未要求的多余文字；
- [ ] **景别与连贯性**：相邻镜头景别或机位有清晰跳跃，贯穿道具空间位置前后呼应；
- [ ] **音画规格**：`<Audio>` 正确挂载，时长、画幅、帧率与用户要求一致，尾帧不黑屏。

发现任一问题立刻针对性修该镜或片场灯光，重截对应帧确认后再交付。
