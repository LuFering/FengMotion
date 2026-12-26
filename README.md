<p align="center">
  <img src="docs/assets/showcase/header.webp" width="100%" alt="FengMotion · 本地 AI 视频创作工作台。封面取自《深海回声》。" />
</p>

<p align="center"><strong>用对话做视频，选中片段接着改。</strong></p>

<p align="center">
  <a href="#下载"><img src="docs/assets/showcase/download.svg" width="146" alt="下载桌面版" /></a><a href="#样片"><img src="docs/assets/showcase/watch.svg" width="119" alt="看样片" /></a>
</p>

## 样片

FengMotion 代码作品，每支节选 3 秒。

<p align="center">
  <img src="docs/assets/showcase/ticket-motion.webp" width="100%" alt="站台上，红围巾少年伸手去追一张车票。" />
</p>

<p align="center"><strong>站台</strong>　·　6 秒<br />风吹起围巾，车票从指间飞走。</p>

<br />

<p align="center">
  <img src="docs/assets/showcase/noon-motion.webp" width="336" alt="NOON 橙味饮料竖屏短片，橙片和冰块围绕罐身旋转。" />
</p>

<p align="center"><strong>NOON</strong>　·　8 秒 · 竖屏<br />橙片和冰块在罐身旁溅起水花。</p>

<br />

<p align="center">
  <img src="docs/assets/showcase/echo-motion.webp" width="100%" alt="深海中，一群发光的水母渐渐浮出暗处。" />
</p>

<p align="center"><strong>深海回声</strong>　·　15 秒<br />镜头拉远，成群的水母亮了起来。</p>

<p align="center"><a href="docs/assets/showcase/README.md">更多样片与制作记录 →</a></p>

## 从第一版到下一版

> 帮我做个极光下火车穿过雪山的视频。

第一版出来后，在时间线上选中列车入画的几秒，点「引用给 AI」。

> 极光加点紫色，火车再亮一点吧。

<p align="center">
  <img src="docs/assets/showcase/aurora.webp" width="100%" alt="极光列车工作台。右侧是改稿对话，下方是列车、山谷和夜空的时间线。" />
  <br />
  <sub>《极光列车》 · 开发版工作台实拍</sub>
</p>

在「实时」里看修改效果，满意后点「出片」。渲染成功后，新旧两版都可以回看。

## 下载

**[FengMotion v0.1.3](https://github.com/LuFering/FengMotion/releases/tag/v0.1.3)**　·　[版本记录](CHANGELOG.md)

| 系统与架构 | 桌面包 |
| --- | --- |
| Windows x64 | [安装版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe) · [便携版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe) |
| macOS ARM64 | [DMG](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg) · [ZIP](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip) |
| Linux x86_64 | [AppImage](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage) |

预览和渲染需要 Node.js，AI 创作需要 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) 和可用模型。[首次运行与配置](docs/getting-started.md)

## 界面画廊

以下是开发版实拍，使用测试项目和配置。v0.1.3 尚未包含这些界面。

### 工作流 · 从制作到审片

![触感主题，潮汐工作流中的制作、审片和交付节点，右侧打开了成片检查项。](docs/assets/showcase/workflow-tactile.png)

<p align="center">
  <img src="docs/assets/showcase/workflow-light.png" width="49%" alt="浅色主题的审片面板" />
  <img src="docs/assets/showcase/workflow-dark.png" width="49%" alt="深色主题的审片面板" />
  <br />
  <sub>《潮汐》工作流 · 触感、浅色与深色主题</sub>
</p>

### Bot · 把分镜任务交给创意编导

<p align="center">
  <a href="docs/assets/showcase/bot.png"><img src="docs/assets/showcase/bot-detail.png" width="684" alt="创意编导的分镜任务面板。点击查看宽屏界面。" /></a>
</p>

### 多引擎 · 选择模型和推理强度

<p align="center">
  <a href="docs/assets/showcase/engines.png"><img src="docs/assets/showcase/engines-detail.png" width="684" alt="模型设置局部，列出 Codex、DeepSeek Harness、Claude Code 和 OpenCode。点击查看全图。" /></a>
</p>

## 本地开发

Electron 承载 React 工作台，Java 后端调度 AI 修改本地 Remotion 工程，渲染后将版本信息记入 SQLite。

[启动](docs/getting-started.md#本地开发) · [前端](frontend/ARCHITECTURE.md) · [后端](backend/SYSTEM_MAP.md) · [打包](desktop/README.md) · [贡献](CONTRIBUTING.md)
