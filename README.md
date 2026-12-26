<p align="center">
  <a href="docs/assets/showcase/workbench.webp"><img src="docs/assets/showcase/desk.webp" width="100%" alt="FengMotion 桌面 AI 视频创作工作台。开发版正在播放《极光列车》第三版，时间线停在第 6 秒，右侧是改稿对话。" /></a>
</p>

<p align="center"><strong>用对话做视频，框选画面告诉 AI 改哪里。</strong><br />
<sub>工作台为开发版实拍 · 当前下载版本为 v0.1.3</sub></p>

<p align="center">
  <a href="#下载"><img src="docs/assets/showcase/download.svg" width="146" alt="下载桌面版" /></a><a href="#样片"><img src="docs/assets/showcase/watch.svg" width="119" alt="看样片" /></a>
</p>

## 《极光列车》是怎么改的

> 帮我做个极光下火车穿过雪山的视频。

**框选画面。** 在第 6 秒框住天空，写下「让这段极光慢一点，往山顶靠近」。按回车，批注就会带着选区和时间点进入对话框。

<p align="center">
  <img src="docs/assets/showcase/annotation.webp" width="100%" alt="框选极光后写下批注「让这段极光慢一点，往山顶靠近。」" />
</p>

**对比成片。** 这个项目之前改过车灯。联动播放已有的两版，左边是第一版，右边是第三版，车头灯照得更远。

![《极光列车》同步对比，左边是第一版，右边是第三版。](docs/assets/showcase/compare.webp)

## 样片

用 FengMotion 代码制作的两支短片，各取 3 秒原速播放。

<img src="docs/assets/showcase/ticket-motion.webp" width="100%" alt="《站台》横屏动画，红围巾少年追着风里的车票。" />

<p align="center"><strong>站台</strong>　·　6 秒<br />列车还没进站，车票先飞出了手心。</p>

<p align="center">
  <a href="docs/assets/showcase/noon-motion.webp"><picture>
    <source media="(max-width: 680px)" srcset="docs/assets/showcase/noon-motion.webp" />
    <img src="docs/assets/showcase/noon-wide.webp" width="100%" alt="NOON 竖屏产品短片，冰块和橙片围绕罐身旋转。点击查看独立竖屏动图。" />
  </picture></a>
</p>

<p align="center"><strong>NOON</strong>　·　8 秒<br />罐身一转，橙片和冰块落进水里。</p>

<p align="center"><a href="docs/assets/showcase/README.md">看《深海回声》和制作记录 →</a></p>

## 下载

**[FengMotion v0.1.3](https://github.com/LuFering/FengMotion/releases/tag/v0.1.3)**　·　[版本记录](CHANGELOG.md)

| 系统与架构 | 桌面包 |
| --- | --- |
| Windows x64 | [安装版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe) · [便携版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe) |
| macOS ARM64 | [DMG](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg) · [ZIP](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip) |
| Linux x86_64 | [AppImage](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage) |

**首次运行**　安装 Node.js，按[配置指南](docs/getting-started.md)接入 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) 和模型。

新建项目，描述画面和时长。在「实时」里看工作稿，满意后点「出片」渲染视频。

## 开发版画廊

以下界面来自各功能分支，尚未随 v0.1.3 发布。

### 在画布上审片

《潮汐》从创作需求走到成片。点开审片节点，边看视频边核对镜头、声音和节奏。

![触感主题下的《潮汐》工作流，画布右侧打开了审片面板。](docs/assets/showcase/workflow.webp)

<p align="center">
  <img src="docs/assets/showcase/light.webp" width="49%" alt="浅色主题下的审片和交付节点" />
  <img src="docs/assets/showcase/dark.webp" width="49%" alt="深色主题下的审片和交付节点" />
</p>

### 把想法交给分镜 Bot

给创意编导一段画面描述，选择「只回复」，先讨论分镜，保留现有工作稿。

<p align="center"><a href="docs/assets/showcase/bot-live.webp"><img src="docs/assets/showcase/bot-task.webp" width="648" alt="给创意编导小羽准备春茶短片的分镜任务，等待确认分配。" /></a></p>

### 选择创作引擎

在「AI 与模型」里查看本机检测到的引擎，选择默认模型和思考强度。

<p align="center"><a href="docs/assets/showcase/settings.webp"><img src="docs/assets/showcase/models.webp" width="648" alt="模型设置实拍，列出 DeepSeek Harness、Codex、Claude Code 和 OpenCode。" /></a></p>

## 本地开发

Electron 承载 React 工作台，Java 后端调度 AI 修改本地 Remotion 工程，渲染后将版本信息记入 SQLite。

[启动与测试](docs/getting-started.md#本地开发) · [前端](frontend/ARCHITECTURE.md) · [后端](backend/SYSTEM_MAP.md) · [打包](desktop/README.md) · [贡献](CONTRIBUTING.md)
