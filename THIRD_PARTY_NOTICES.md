# 第三方许可与开源借鉴声明（Third-Party Notices）

本文件集中汇总 FengMotion 仓库内直接引入或适配的第三方开源组件许可声明，以及在架构、交互与视觉设计演进中获得灵感的开源与社区项目致谢。

---

## 一、第三方开源组件与许可

### 1. Bencho（MIT License）

以下交互动效组件源自或适配自 **Bencho**（<https://bencho.dev>），遵循 MIT License：

- `frontend/src/features/workbench/components/EyeTracker.tsx` 及 `frontend/src/features/workbench/styles/eye-tracker.css`
- `frontend/src/features/chat/components/Search.tsx` 及 `frontend/src/features/chat/styles/search.css`
- `frontend/src/features/chat/components/motion-blocks/Checklist.tsx` 及 `frontend/src/features/chat/components/motion-blocks/motion-blocks/checklist*.css`
- `frontend/src/features/chat/components/motion-blocks/ContextMeter.tsx` 及 `frontend/src/features/chat/components/motion-blocks/motion-blocks/context-meter.css`

上述组件的设计令牌均已映射到 FengMotion 自身主题变量体系。MIT License 全文如下（许可说明页：<https://bencho.dev/licence>）：

```text
MIT License

Copyright (c) Bencho contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### 2. LeiBox

以下嵌入式对话输入框兼容封装、预编译运行时脚本与弹性面板阻力动效参考并适配自 **LeiBox**：

- `frontend/src/features/chat/components/EmbeddedComposer.tsx`
- `frontend/src/features/chat/components/embedded-composer/`
- `frontend/src/features/chat/styles/components/embedded-composer.css`
- `frontend/public/embedded-composer/composer-engine.js`
- `frontend/src/shared/motion/elastic-panel-resize/`

说明：`frontend/public/embedded-composer/composer-engine.js` 内含的图标符号 `mail-x` / `MailX` 属于 Lucide 图标集，与第三方邮件客户端项目无关。该组件相关权利归其各自作者所有，使用与分发遵循上游原始条款。

### 3. 动效库、渲染资源与内置技能许可

仓库内其他第三方动效、字体与技能资源分别保留并遵循其原始许可文件：

- **Remotion Scenes**：[`frontend/src/fx-original/remotion-scenes/LICENSE`](frontend/src/fx-original/remotion-scenes/LICENSE)
- **Video Shotcraft**：[`frontend/src/fx-original/video-shotcraft/LICENSE`](frontend/src/fx-original/video-shotcraft/LICENSE)
- **GSAP**：[`frontend/public/editor-sources/token/GSAP-LICENSE.txt`](frontend/public/editor-sources/token/GSAP-LICENSE.txt)
- **内置创作技能许可**：
  - [`backend/src/main/builtin-skills/fm-cinema-3d/LICENSE-fengmotion-cinema3d.txt`](backend/src/main/builtin-skills/fm-cinema-3d/LICENSE-fengmotion-cinema3d.txt)
  - [`backend/src/main/builtin-skills/fm-music-video/LICENSE-song-video-director.txt`](backend/src/main/builtin-skills/fm-music-video/LICENSE-song-video-director.txt)
  - [`backend/src/main/builtin-skills/fm-promo-video/LICENSE-ai-promo-video-maker.txt`](backend/src/main/builtin-skills/fm-promo-video/LICENSE-ai-promo-video-maker.txt)
  - [`backend/src/main/builtin-skills/fm-talking-video/LICENSE-remotion-captions-kit.txt`](backend/src/main/builtin-skills/fm-talking-video/LICENSE-remotion-captions-kit.txt)
  - [`backend/src/main/builtin-skills/fm-talking-video/LICENSE-song-video-director.txt`](backend/src/main/builtin-skills/fm-talking-video/LICENSE-song-video-director.txt)

---

## 二、开源借鉴与设计致谢

在 FengMotion 的架构演进与桌面体验打磨过程中，我们在以下方向获得了来自开源与社区项目的启发；相关功能与模块均为 FengMotion 团队的独立实现：

| 项目 | 借鉴与启发方向 |
| --- | --- |
| **T3 Code** | 单轨 Thread / Turn 持久会话模型、运行中插话（`steerTurn`）、协议级中断（`interruptTurn`）、Turn Checkpoint / Diff / 回退与薄控制面约束 |
| **MailX** | 跨平台无边框 L 型一体画布外壳、浮岛主内容区、居中悬浮双栏设置对话框及紧凑圆角几何图标体系 |
| **OpenDesign** | 结构化提问卡片协议约定、文件改动折叠呈现、双栏设置布局参考与桌面 DSH 子进程 FD 回收实践 |
| **MuseDesk** | 暖纸本（Warm Folio）视觉层级、低饱和平面色板与分层 Studio Dock 底栏节奏 |
| **MotionHarness Studio** | 光学四角取景框、五边形播放头与影棚监看播控交互 |
| **OpenTake** | 桌面应用设置项分类与简洁导航结构参考 |
