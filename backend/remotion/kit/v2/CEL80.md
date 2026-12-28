# 80s 赛璐璐动画引擎（`cel80` + `<FilmPostCanvas preset="anime80s">`）

本模块将 `lemo:cel-anime-80s` 风格引擎封装为 `@fengmotion/kit` 原生导出，**直接 `import` 使用，严禁自己从零手写缩水版绘图函数或普通矢量剪纸插画**。

## 必须具备的 4 层质感（少一层即退化成现代扁平矢量）

1. **喷枪背景层（`color + emissive` 双画布对）**：用 `createSkylinePlate` / `createStreetPlate` / `smearPlate` / `createReflectPlate` / `createTallFarPlate` / `createTallNearPlate` 在加载时一次画好，逐帧只用 `drawLoopPlate` 做多层视差平移。
   - **需要无任何文字/无招牌字母时**：传 `{ showSignText: false }` 给 `createStreetPlate` / `createTallNearPlate`，灯牌位置改为纯粹发光霓虹几何框，既有满格霓虹色溢又不违背无字约束。
2. **平涂硬阴影赛璐璐角色（拍二 12fps 步进）**：人物头部直接使用 `drawHead80(ctx, pal, { view, expr, ph, wind, ... })`（支持 `'front' | 'q' | 'side'` 与 8 种表情；支持 `createCelPalette('night' | 'dawn' | 'backlit', customColors)` 生成原创角色色指定）；躯干/围巾/飘带用 `celDraw` + `celRibbon` + `celFlutter` + `celLimb` 绘制硬月牙阴影（`so`）、硬高光（`ho`）与彩色描线（禁用纯黑线与 shape 内渐变）。
3. **透过光与主体黑掩码**：画完人物后立即调用 `stampCelMask(emissiveCtx, ...)` 把赛璐璐主体以纯黑压进 `emissive`，防止背景霓虹辉光穿透人物；再用 `celRain` / `celSplashes` / `celFlare` / `celLamp` / `celTrail` / `celSpeedLines` 画前层光晕与速度感。
4. **WebGL2 录像带 + CRT 后期**：用 `<FilmPostCanvas preset="anime80s" ... />` 包裹双画布，自动执行 4 级高斯辉光、暖红胶片晕染（halation）、色度渗色、扫描线、RGB 光栅与暗角。

## 最小可运行骨架（英雄帧 → 全片同一底座）

```tsx
import { useMemo } from 'react'
import {
  FilmPostCanvas, createCelPalette, createSkylinePlate, createStreetPlate,
  smearPlate, createReflectPlate, drawLoopPlate, drawHead80,
  celRain, celSplashes, celFlare, celTrail, stampCelMask,
} from '@fengmotion/kit'

// 1. 组件外/useMemo 一次画好喷枪背景板（绝不逐帧重画整街楼群）
const useNightPlates = () => useMemo(() => {
  const sky = createSkylinePlate(3840, 560, 9, 'night')
  const st = smearPlate(createStreetPlate(4800, 700, 3, 'night', { showSignText: false }), 14, 8)
  const refl = createReflectPlate(st, 340, 0.85)
  return { sky, st, refl }
}, [])

// 2. 在 <FilmPostCanvas preset="anime80s" draw={(g, e, { frame, fps }) => { ... }} /> 内：
// - t = frame / fps；f12 = Math.floor(frame * 12 / fps)（角色动作与雨滴走 12fps，镜头/视差走全帧率防抖）
// - g/e 分层绘制远空渐变 → drawLoopPlate(sky) → drawLoopPlate(st) → 湿地路面与 drawLoopPlate(refl)
// - 在主角位置 drawHead80(g, nightPal, { view: 'q', ph: f12 / 12, wind: 0.75 }) + stampCelMask(e, ...)
// - 最后叠 celRain(g, e, f12) / celSplashes(g, f12, 760, 1060) / celFlare(e, ...)
```

## 题材与自检避坑

- **避开代码绘图硬雷区**：优先单人侧面/3/4 胸像 + 飘动发束/围巾 + 环境载具/窗框剪影 + 多层高速视差与光影扫过；避免“两人双手相握/撑伞/拿起并贴耳拨号”这类强手指接触交互。
- **英雄帧 Lookdev 先行**：先输出 1–2 张关键时刻英雄帧，核对「喷枪渐变暗部够深（不是一片灰紫）」「赛璐璐硬阴影和彩色描线清晰」「`emissive` 霓虹/车灯辉光透过感明显」「主角无不合设定的护目镜/耳麦（默认均已关闭）」，定稿后再铺开全片时间轴。
- **副歌绝不静止**：副歌段必须保持视差持续推进、发束围巾 12fps 飘动与扫光动态，严禁只让人物微幅上下浮动而背景锁死。
