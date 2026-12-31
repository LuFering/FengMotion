<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-masthead-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/hero-masthead-light.png">
    <img src="docs/assets/readme/hero-masthead-light.png" width="890" alt="FengMotion — 从一句话，到一条片子。">
  </picture>
</p>

<p align="center">
  <strong>简体中文</strong> &nbsp;·&nbsp; <a href="README.en.md">English</a>
</p>

<p align="center">
  <strong>基于 Remotion 的开源 AI 视频编辑器，支持多 Agent 协同与画布框选精修</strong>
</p>

<p align="center">
  通过多引擎 AI 代理（Codex / Claude Code / OpenCode / DeepSeek Harness）与可视化节点工作流，生成可编辑的多轨 Remotion 视频工程，支持画布直选精修、实时预览与渲染导出。
</p>

<p align="center">
  <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/cta-download-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/cta-download-light.svg">
      <img src="docs/assets/readme/cta-download-light.svg" width="404" alt="FengMotion Desktop — Download v0.2.3 for Desktop">
    </picture>
  </a>
</p>

<p align="center">
  <sub>macOS (arm64) · Windows (x64) · Linux (AppImage) · 内置裁剪版 Java 21 与 Remotion 渲染运行时 · 开箱即用</sub>
</p>

<p align="center">
  <a href="https://lufering.github.io/FengMotion/">官方网站</a> ·
  <a href="#官方宣传片">官方宣传片</a> ·
  <a href="#一句话开拍画布上直接精修">实时工作台</a> ·
  <a href="#全链路-ai-制片空间">制片空间</a> ·
  <a href="#made-with-fengmotion">短片作品</a> ·
  <a href="#架构与演进路线">架构与路线</a> ·
  <a href="#快速开始">快速开始</a>
</p>

<p align="center">
  <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3"><img src="https://img.shields.io/badge/release-v0.2.3-2563eb?style=flat-square&labelColor=1e2430" alt="Release v0.2.3"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-16a34a?style=flat-square&labelColor=1e2430" alt="License: Apache-2.0"></a>
  <a href="PROGRESS.md"><img src="https://img.shields.io/badge/status-active%20development-d97706?style=flat-square&labelColor=1e2430" alt="Status: Active Development"></a>
  <img src="https://img.shields.io/badge/data-local%20first-334155?style=flat-square&labelColor=1e2430" alt="Data: Local First">
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX-DO-e5a50a?style=flat-square&labelColor=1e2430" alt="LINUX DO"></a>
  <br>
  <img src="https://img.shields.io/badge/TypeScript-6-3178c6?style=flat-square&labelColor=1e2430&logo=typescript&logoColor=ffffff" alt="TypeScript 6">
  <img src="https://img.shields.io/badge/React-19-0891b2?style=flat-square&labelColor=1e2430&logo=react&logoColor=61dafb" alt="React 19">
  <img src="https://img.shields.io/badge/Remotion-4-2563eb?style=flat-square&labelColor=1e2430" alt="Remotion 4">
  <img src="https://img.shields.io/badge/Electron-45-47848f?style=flat-square&labelColor=1e2430&logo=electron&logoColor=9feaf9" alt="Electron 45">
  <img src="https://img.shields.io/badge/Java-21-4f46e5?style=flat-square&labelColor=1e2430" alt="Java 21">
  <img src="https://img.shields.io/badge/Agent-Multi--Harness-6d28d9?style=flat-square&labelColor=1e2430" alt="Agent Multi-Harness">
</p>

<br>

## 官方宣传片

<!-- 官方宣传片：Animated WebP 在 GitHub README 中打开即自动循环播放；如需补充有声原片，可在下方增加视频外链或 GitHub user-attachments 链接 -->

<p align="center">
  <img src="docs/assets/readme/official-showreel.webp" width="890" alt="FengMotion 官方宣传片 — 从一句话，到一条片子">
</p>

<p align="center">
  <sub>官方宣传片 · 60 秒自动循环播放</sub>
</p>

<br>

## 一句话开拍，画布上直接精修

<table>
  <tr>
    <td width="36%" valign="middle">
      <p>不同于“抽卡式”黑盒生成，FengMotion 在本机产出<strong>真实、可读、可持续迭代的多轨 Remotion 工程</strong>。</p>
      <p>直接在画布上框选元素提修改意见，12 轨可调宽时间线与右侧思考过程树实时联动，每次改动都保留独立版本可回溯。</p>
      <p align="center">
        <a href="docs/assets/screenshots/v0.2.2/home-start.jpg"><img src="docs/assets/screenshots/v0.2.2/home-start.jpg" width="300" alt="FengMotion v0.2.2 启动首页 — 从一句话，到一条片子"></a><br>
        <sub><b>启动首页</b> · 一句话开拍，自由选模型与技能</sub>
      </p>
    </td>
    <td width="64%" valign="middle" align="center">
      <a href="docs/assets/screenshots/v0.2.2/workbench-whale.jpg"><img src="docs/assets/screenshots/v0.2.2/workbench-whale.jpg" width="560" alt="FengMotion v0.2.2 制作工作台：鲸鱼破水画布框选精修、12 轨时间线与右侧思考过程树"></a><br>
      <sub><b>实时工作台</b> · 画布框选精修 · 12 轨时间线 · 思考过程树实时同步</sub>
    </td>
  </tr>
</table>

<br>

## 全链路 AI 制片空间

`v0.2.2` 将日常做片所需的协作、编排、视觉资产与创作记录收进同一套桌面工作空间，遵循**「创作时专注作品，需要沟通时才进入 Bot」**的低干扰原则。点击任意截图可查看 2000px 原始高清画面。

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/global-bot-escape.jpg"><img src="docs/assets/screenshots/v0.2.2/global-bot-escape.jpg" width="430" alt="FengMotion v0.2.2 全局 Bot 欢迎页与顶栏离岗逃生图标"></a><br>
      <sub><b>全局 Bot 与创作搭档</b> · 按 <code>Ctrl / ⌘ + J</code> 跨界面调度、分级审批与可逆撤销；顶栏机器人离岗时留下绿色逃生图标</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/workflow-canvas.jpg"><img src="docs/assets/screenshots/v0.2.2/workflow-canvas.jpg" width="430" alt="FengMotion v0.2.2 可视化节点工作流画布"></a><br>
      <sub><b>可视化节点工作流</b> · 创作需求、素材参考、渲染与审片返工回路一图编排</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/fx-library.jpg"><img src="docs/assets/screenshots/v0.2.2/fx-library.jpg" width="430" alt="FengMotion v0.2.2 资源库特效库：210 组件、124 镜头、51 风格"></a><br>
      <sub><b>385+ 特效与镜头片库</b> · 210 组件特效 / 124 镜头 / 51 风格实时预览，支持析境环境注入</sub>
    </td>
    <td width="50%" valign="top" align="center">
      <a href="docs/assets/screenshots/v0.2.2/creation-studio.jpg"><img src="docs/assets/screenshots/v0.2.2/creation-studio.jpg" width="430" alt="FengMotion v0.2.2 我的创作：创作光场热力图、片场生物钟与接触印相"></a><br>
      <sub><b>我的创作与光场日志</b> · 16 周热力图、片场生物钟、接触印相与三套主题</sub>
    </td>
  </tr>
</table>

<br>

## Made with FengMotion

<!-- 作品集：4 支真实成片均采用自动循环动态 WebP（支持 16:9 横屏与 9:16 竖屏原比例展示） -->

<table>
  <tr>
    <td colspan="2" width="68%" valign="middle" align="center">
      <a href="docs/assets/readme/films/whale-breach.webp"><img src="docs/assets/readme/films/whale-breach.webp" width="560" alt="鲸鱼破水 — 写实自然光影与多轨浪花"></a><br>
      <sub><b>鲸鱼破水</b> · 写实光影与 12 轨自然动效（16:9）</sub>
    </td>
    <td rowspan="2" width="32%" valign="middle" align="center">
      <a href="docs/assets/readme/films/spark-noon-vertical.webp"><img src="docs/assets/readme/films/spark-noon-vertical.webp" width="276" alt="SPARK NOON 汽水广告 — 9:16 竖屏商业短片"></a><br>
      <sub><b>SPARK NOON 汽水</b> · 商业动效与飞溅粒子（9:16 竖屏）</sub>
    </td>
  </tr>
  <tr>
    <td width="34%" valign="top" align="center">
      <a href="docs/assets/readme/films/station-ticket.webp"><img src="docs/assets/readme/films/station-ticket.webp" width="272" alt="站台车票 — 2D 动漫叙事短片"></a><br>
      <sub><b>站台车票</b> · 2D 动漫叙事（16:9）</sub>
    </td>
    <td width="34%" valign="top" align="center">
      <a href="docs/assets/readme/films/deep-jellyfish.webp"><img src="docs/assets/readme/films/deep-jellyfish.webp" width="272" alt="深海萤水母 — 流体与荧光粒子短片"></a><br>
      <sub><b>深海萤水母</b> · 深海光影与粒子（16:9）</sub>
    </td>
  </tr>
</table>

<p align="center">
  <sub>更多官方与社区短片持续上新 · 欢迎在 <a href="https://github.com/LuFering/FengMotion/issues">Issues</a> 分享你的作品</sub>
</p>

<br>

## 架构与演进路线

FengMotion 将应用内总控、专精 AI 员工与代码级视频导演拆分为三层，既保证开放创造力，又守住宿主机安全与事实边界：

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/readme/architecture-light.svg">
    <img src="docs/assets/readme/architecture-light.svg" width="890" alt="FengMotion 三层 AI 协同架构与四步可控创作闭环">
  </picture>
</p>

| 阶段 | 状态 | 核心方向 |
| --- | --- | --- |
| **v0.2.3** | **已发布** | 桌面端静默自动检查更新、灵动岛轻提醒、三主题详情弹窗（Markdown 日志 / 进度 / 下载后 3 秒自动重启）与跨平台更新通道分流 |
| **v0.2.2** | **已发布** | 三层 Bot 交互底座、Muse 式单流对话与审批、顶栏机器人与首页彩蛋、可调宽时间线与文件面板、环境注入与透明回执、三套主题与冷启动片头、三平台安装包 |
| **v0.2.4 ~ v0.3.0** | **演进中** | 让全局 Bot 与子 Bot 解绑前端规则壳、直连底层 Harness 原生工具循环；跨项目环境源库与变更自动托管；多帧参考片理解与自动视觉审片返工闭环；五档权限与外部 Skill 打磨 |
| **v1.0** | **远期候选** | 在契约与 SQLite 表结构稳定后将后端单切演进至 TypeScript Monorepo，共享前后端契约并复用内置 Node.js，移除随包 JRE 以大幅瘦身安装包 |

<br>

## 快速开始

**下载 v0.2.3 桌面应用** &nbsp;—&nbsp; [macOS (Apple Silicon)][dmg] &nbsp;·&nbsp; [Windows 安装版 (x64)][setup] &nbsp;·&nbsp; [Windows 便携版][portable] &nbsp;·&nbsp; [Linux (AppImage)][linux] &nbsp;·&nbsp; [全部版本][release]

1. **安装应用** — 下载对应系统的桌面客户端（安装包已内置 Java 21 运行时与 Remotion 渲染依赖），并在本机备好常用 AI 编程引擎（如 Codex CLI 或 Claude Code）。
2. **连接引擎** — 打开应用「设置」，自动检测并选择本机引擎、模型与权限档位。
3. **写下第一句** — 在首页描述想法、拖入素材或授权外部环境目录，即刻进入工作台预览与逐帧精修。

> 所有素材、源码工程与成片始终保存在你的本机；AI 创作由你自配的引擎与模型服务驱动。

<br>

<details>
<summary>本地开发与源码启动</summary>

<br>

准备 **Node.js 22.18+**、**JDK 21**、**Maven** 与 **FFmpeg**，在仓库根目录分两个终端启动前后端（完整说明见 [开发文档](docs/DEVELOPMENT.md)）：

```bash
# 终端一：安装依赖并启动本地后端
npm --prefix frontend ci
export FENGMOTION_NODE="$(command -v node)"
export FENGMOTION_REMOTION_DIR="$PWD/backend/remotion"
export FENGMOTION_NODE_MODULES="$PWD/frontend/node_modules"
export FENGMOTION_WORKFLOW_DIR="$PWD/frontend/workflow-v0.1.1"
export FENGMOTION_LIVE_PREVIEW_DIR="$PWD/frontend/live-preview"
cd backend && mvn spring-boot:run \
  -Dspring-boot.run.arguments="--fengmotion.data-dir=$HOME/FengMotion-dev/data --fengmotion.workspace-root=$HOME/FengMotion-dev/projects"
```

```bash
# 终端二：启动前端工作台（默认 http://localhost:5173）
npm --prefix frontend run dev
```

</details>

<details>
<summary>模块组成与项目文档</summary>

<br>

- **模块组成**：[`frontend/`](frontend/ARCHITECTURE.md)（React 19 · TypeScript 6 · Vite 工作台与实时预览）、[`backend/`](backend/SYSTEM_MAP.md)（Java 21 · Spring Boot · SQLite 与 Remotion 渲染调度）、[`desktop/`](desktop/README.md)（Electron 45 桌面壳与多端打包）。
- **核心文档**：[官方网站](https://lufering.github.io/FengMotion/) · [开发文档](docs/DEVELOPMENT.md) · [三层架构蓝图](docs/decisions/2026-12-30-全局Bot与子Bot及Harness三层架构蓝图.md) · [路线图](ROADMAP.md) · [项目进度](PROGRESS.md) · [版本记录](CHANGELOG.md) · [参与贡献](CONTRIBUTING.md)
- **素材与许可**：截图来源见 [拍摄记录](docs/assets/screenshots/README.md)；开源借鉴与第三方组件许可见 [开源借鉴与许可说明](#开源借鉴与许可说明) 及 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

</details>

<br>

## 开源借鉴与许可说明

**项目开源许可**

FengMotion 原创代码基于 **[Apache License 2.0](LICENSE)** 开源发布（`Copyright 2026 FengMotion Contributors`）。本许可证仅适用于 FengMotion 原创源码，不授予「FengMotion」品牌或商标使用权；仓库引用的第三方依赖与内置资源（含 **Remotion 4**、**GSAP** 及下方组件）均遵循其各自原始许可。

**开源借鉴与设计致谢**

FengMotion 在架构演进与桌面体验打磨中借鉴了以下开源与社区项目的设计理念，相关模块均为本项目独立实现：

- **T3 Code**：单轨 Thread / Turn 持久会话、运行中插话与协议级中断、Turn Checkpoint / 回退及薄控制面模型。
- **MailX**：无边框 L 型一体画布外壳、浮岛主内容区、居中双栏设置对话框与圆角几何图标体系。
- **OpenDesign**：结构化提问卡片协议、文件改动折叠展示与桌面 DSH 进程资源回收经验。
- **MuseDesk**：暖纸本（Warm Folio）层级配色、低饱和色板与分层底栏节奏。
- **MotionHarness Studio**：光学四角取景框、五边形播放头与影棚监看播控交互。
- **OpenTake**：桌面设置项分类与精简导航结构。

**第三方组件与开源许可**

仓库内直接引入或适配的第三方组件与资源均遵循其各自原始许可，包括 **Bencho**（MIT License）、**LeiBox**（嵌入式输入框兼容封装与弹性面板动效）、**Remotion Scenes**、**Video Shotcraft**、**GSAP** 及内置技能资源。完整组件清单与许可条款请参阅 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 与 [docs/DEVELOPMENT.md#许可说明](docs/DEVELOPMENT.md#许可说明)。

<br>

---

<p align="center">
  <sub>
    <strong>FengMotion</strong> · 从一句话，到一条片子<br>
    <a href="https://lufering.github.io/FengMotion/">官方网站</a> ·
    <a href="https://github.com/LuFering/FengMotion/releases/tag/v0.2.3">Releases</a> ·
    <a href="docs/DEVELOPMENT.md">开发文档</a> ·
    <a href="CONTRIBUTING.md">参与贡献</a> ·
    <a href="LICENSE">Apache-2.0</a> ·
    <a href="https://github.com/LuFering/FengMotion/issues">问题反馈</a> ·
    <a href="https://linux.do/">LINUX DO</a>
  </sub>
</p>

[release]: https://github.com/LuFering/FengMotion/releases/tag/v0.2.3
[dmg]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-mac-arm64.dmg
[setup]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-setup.exe
[portable]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-win-x64-portable.exe
[linux]: https://github.com/LuFering/FengMotion/releases/download/v0.2.3/FengMotion-0.2.3-x86_64.AppImage
