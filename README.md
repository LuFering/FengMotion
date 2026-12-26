<p align="center">
  <picture>
    <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/assets/showcase/compact-dark.png" />
    <source media="(max-width: 600px)" srcset="docs/assets/showcase/compact-light.png" />
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/title-dark.png" />
    <img src="docs/assets/showcase/title-light.png" width="100%" alt="FengMotion · 本地 AI 视频创作工作台。从一句话，到一条片子。" />
  </picture>
  <br />
  <a href="#下载"><img src="docs/assets/showcase/download.svg" width="143" alt="下载桌面版" /></a><a href="#样片"><img src="docs/assets/showcase/watch.svg" width="124" alt="观看样片" /></a>
</p>

<p align="center">
  <a href="docs/assets/showcase/sunrise.webp"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/sunrise-dark.webp" />
    <img src="docs/assets/showcase/sunrise-light.webp" width="100%" alt="《日出》在工作台里播放，太阳从山谷升起，飞鸟掠过日轮，时间线随画面前进。" />
  </picture></a>
  <br />
  <sub>《日出》 · 5 秒 · 开发版工作台实拍</sub>
</p>

## 直接在画面上改

在 FengMotion 里写下想法，AI 会用代码生成视频。比如要改《极光列车》里的天空，就在第 6 秒框住极光，写下你的要求。

> 让极光慢一点，往山顶靠近。

<p align="center">
  <a href="docs/assets/showcase/train.webp"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/annotate-dark.webp" />
    <img src="docs/assets/showcase/annotate-light.webp" width="100%" alt="在极光上框选一块区域，输入修改要求。点击查看批注加入对话框后的完整工作台。" />
  </picture></a>
</p>

按回车，把选区、时间点和批注一起带进对话框。发送后，在「实时」里预览改动，满意再点「出片」。

## 样片

用 FengMotion 制作，各节选 3 秒。

<p align="center">
  <img src="docs/assets/showcase/ticket-motion.webp" width="100%" alt="夕阳下，少年的车票被风吹向站台外。" />
  <br />
  <sub><strong>站台</strong>　·　横屏动画　·　6 秒</sub>
</p>

<p align="center">
  <img src="docs/assets/showcase/noon-motion.webp" width="342" alt="橙片与冰块落进水里，橙色饮料罐随着水花转动。" />
  <br />
  <sub><strong>NOON</strong>　·　竖屏广告　·　8 秒</sub>
</p>

<p align="center"><a href="docs/assets/showcase/README.md">看《深海回声》与制作记录 →</a></p>

## 下载

**[FengMotion v0.1.3](https://github.com/LuFering/FengMotion/releases/tag/v0.1.3)**　·　[版本记录](CHANGELOG.md)

| 系统与架构 | 桌面包 |
| --- | --- |
| Windows x64 | [安装版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe) · [便携版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe) |
| macOS ARM64 | [DMG](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg) · [ZIP](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip) |
| Linux x86_64 | [AppImage](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage) |

**首次运行**　安装 Node.js，按[配置指南](docs/getting-started.md)接入 [DeepSeek Harness](https://github.com/deepseek-ai/DeepSeek-Harness) 和模型。

新建项目，试着写下第一条需求。

> 做一支 5 秒的日出动画。太阳从群山后升起，晨光洒进松林，一群鸟飞过天空。

## 开发版画廊

在《潮汐》的审片节点，边看成片，边核对镜头、声音和节奏。文中界面来自开发分支，部分功能尚未随 v0.1.3 发布。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/canvas-dark.webp" />
    <img src="docs/assets/showcase/canvas-light.webp" width="100%" alt="《潮汐》工作流画布，右侧打开了审片与修改面板。" />
  </picture>
</p>

<details>
<summary>切换主题看同一个工作流</summary>

![纸感主题下的完整工作流与审片面板。](docs/assets/showcase/canvas-paper.webp)

<p align="center">
  <img src="docs/assets/showcase/canvas-light.webp" width="49%" alt="浅色主题" />
  <img src="docs/assets/showcase/canvas-dark.webp" width="49%" alt="深色主题" />
</p>

</details>

<details>
<summary>给 Bot 分配分镜任务</summary>

选择「设计分镜」，把春茶短片的想法交给创意编导。用「只回复」讨论分镜，保留当前工作稿。

<p align="center"><a href="docs/assets/showcase/bot-live.webp"><img src="docs/assets/showcase/bot-task.webp" width="648" alt="创意编导小羽的分镜任务确认页" /></a></p>

</details>

<details>
<summary>选择本机引擎和模型</summary>

在「AI 与模型」中查看可用引擎，选择默认模型和思考强度。

<p align="center"><a href="docs/assets/showcase/settings.webp"><img src="docs/assets/showcase/models.webp" width="648" alt="DeepSeek Harness、Codex、Claude Code 和 OpenCode 的本机设置" /></a></p>

</details>

## 本地开发

Electron 承载 React 工作台，Java 后端调度 AI 修改本地 Remotion 工程，渲染后将版本信息记入 SQLite。

[启动与测试](docs/getting-started.md#本地开发) · [前端](frontend/ARCHITECTURE.md) · [后端](backend/SYSTEM_MAP.md) · [打包](desktop/README.md) · [贡献](CONTRIBUTING.md)
