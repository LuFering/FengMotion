# 真 3D 电影空间与强因果蒙太奇参考（`@fengmotion/kit` v2）

> 适用场景：**电影感叙事 MV、情绪短片、空间氛围片、产品/建筑实景摄影感**。
> 当用户要求「有故事、有电影感、不像 PPT 或简笔画」时，优先走 **Three.js 真 3D PBR 空间摄影 + 强因果道具蒙太奇**，并直接复用下方 `@fengmotion/kit` 预置 PBR 原语，避免手写纯色低模积木。

## 1. 一行调用的 3D 电影光学与 PBR 场景原语（均从 `@fengmotion/kit` 导出）

| 能力 | 函数 / 组件 | 作用 |
|---|---|---|
| 3D 渲染与环境反射 | `createCinema3DEngine(canvas, w, h)` | 自动开 `preserveDrawingBuffer: true` + `NoToneMapping` + `RoomEnvironment` PBR 微环境反射 |
| 35mm 光学后处理 | `createCinema3DPost(renderer, scene, camera, w, h, 'noirRain' \| 'goldenFilm' \| 'cleanCinema')` | HalfFloat 4×MSAA + 高阈值 Bloom（防烧白）+ 17 点平滑水平拉丝 + 35mm Halation + ACES + 青暗暖亮 Split-Toning + 细颗粒 + 2.39:1 宽银幕黑边 |
| 真实水洼倒影路面 | `createWetAsphaltFloor({ width, depth, reflectorResolution: 768 })` | 底层真实 `Reflector` 镜面反射 + 上层程序化骨料/水洼 `alphaMap/roughnessMap/bumpMap` 湿柏油路 |
| 拉丝金属材质 | `createBrushedMetalMaterial({ color, metalness, roughness })` | 带微拉丝纹与使用划痕的 PBR 金属，替代死黑/哑光纯色块 |
| 都市建筑立面 | `createCityFacadeMaterial(seed, { litRatio, emissiveIntensity })` | 带楼层檐线、水渍、细密十字窗格与随机拉帘的暖冷建筑贴图 |
| 立体霓虹灯箱 | `createNeonSignBox(text, { color, glowColor, vertical, bracketSide })` | 带金属外壳、双横支架与溢光点光源的 3D 霓虹灯箱（禁止悬空平涂矩形） |
| 3D 分层雨丝 | `createRainSystem({ count, xRange, zRange, color, opacity })` | 确定性雨丝，支持冷蓝背景雨 + 暖金光锥逆光雨双层叠加（`rain.update(sec)`） |
| 3D 折痕手写纸条 | `createPaperNoteMesh({ headline, subtext, width, height })` | 带真实 3D 十字折痕起伏、雨水暗痕与清晰钢笔手写字（已压亮度防过曝） |
| 布艺窗帘暖窗 | `createLitCurtainWindow(w, h)` | 带窗帘剪影、外凸窗框窗台与 `setLit(0~1)` 可控暖光的远景情绪主窗 |
| 复古实时数码屏 | `createRetroDisplay(w, h, initialText)` | `setText(str, active, blink)` 实时更新拨号号码、车站时钟、倒计时、状态字 |
| 动态雨珠玻璃 / 散景 | `createRainyGlassMaterial()`、`createBokehTexture()`、`mulberry32(seed)` | 前景滑落雨珠折射 Shader、镜头球差大光圈散景 Sprite 与确定性伪随机 |

## 2. 四条反低模 / 反空镜铁律（血泪实测结论）

1. **严禁把 `Shot01.ts`–`Shot06.ts` 写成 2 行转发壳子去共用同一个正面中景微移！**
   - 每个独立镜头必须拥有**独立的机位、焦段（24–35mm 宽景 vs 85–100mm 微距特写）、独立布景/打光密度**；至少 3 个镜头是真正独立的近景/微距场景（例如：前景框景车厢/门框、10–30cm 俯拍台面道具微距、85mm 浅景深窗外大光圈 Bokeh 特写），而不是对着同一个正面站台或街景左右微移 6 遍。
2. **严禁低模纯色积木（6 边棱锥充当伞、纯色长方体充当列车、无文字发光点充当电话按键）！**
   - 曲面建模分段数 ≥ 24–36（雨伞/听筒/硬币/车轮绝不用 6 边棱锥）；
   - 任何近景/特写里的英雄道具（电话按键、纸条、车票、表盘、硬币、窗帘）必须使用 **CanvasTexture 高清文字/纹理贴图或上面的 PBR 原语**，绝不用无纹理色块糊弄。
   - **绝不硬拼圆柱+球体假人**。用第一人称环境框景（方向盘/仪表盘/雨刮、门框、窗框）+ 具体道具物理状态变化（硬币滑入、按键逐个下压、车灯横扫、线缆斜拉出画）暗示人的在场与情绪。
3. **强因果紧凑蒙太奇与长片「片场复用」范式**：
   - **短片（15 秒左右）**：拆 5–6 个镜头，前后镜靠具体物证与空间因果咬合，切点卡准真实音频拍点；可选在 2.39:1 底部黑边内放置克制字幕，不遮挡电影画面。
   - **完整长片（≥ 30 秒至 4 分钟）**：严禁每镜从零写一次性几何体。先建 **2–4 个高密度常驻 3D 主片场（`src/worlds/`）** + **3–5 个贯穿全片的核心道具（`src/props/`）**，所有分镜（`src/shots/`）复用同一个 `WebGLRenderer` 与常驻片场，仅调度摄影机、焦段、灯光色温与道具状态变化；方向确认后先出 2–3 张英雄帧（Lookdev）锁定质感，再按幕（每幕 30–45 秒）推进。
4. **看图自检必须审「质感、曝光与文字」，不能只看「不黑屏」**：
   - 每镜（或长片每幕核心镜头）抽 1 帧高潮画面亲眼检查，发现以下任一项立刻重写该镜再复验：
     - **暗景/微距欠曝**：深色金属/硬币/按键等微距特写必须配 1 盏 0.3–1.2m 近距主光或金属轮廓光（`intensity: 2–5`），绝不让主体隐没在纯黑阴影里；
     - **过曝烧白**：顶灯/灯箱/纸张压低聚光灯到 `1.5–2.2`，给顶灯加金属下打灯罩；
     - **文字裁切**：检查数码屏、标牌与字幕右缘/底缘是否被裁切或遮挡；
     - **低模与雷同构图**：发现低边数多边形、纯色大方块、无纹理道具，或超过 2 个镜头只是微调同一正面机位时，立刻补细节或换景别。
