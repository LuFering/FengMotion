# 本地开发与版本说明

本文件汇总 FengMotion 的版本基线、源码启动步骤、环境变量、仓库结构以及当前验证范围。普通桌面用户请直接参考 [主 README](../README.md#快速开始)。

## 版本与发布基线

| 范围 | 版本 | 说明 |
| :--- | :--- | :--- |
| **GitHub 公开版** | [v0.1.3][release] | 发布于 2026-11-24，提供 macOS arm64（[DMG][dmg] / [ZIP][mac]）、Windows x64（[安装版][setup] / [便携版][portable]）与 Linux x86_64（[AppImage][linux]）。 |
| **当前源码** | `0.2.2` | 位于 [前端](../frontend/package.json) 与 [桌面端](../desktop/package.json)，尚未公开发布。首页展示的新版工作台需从源码启动体验。 |
| **本地后端服务** | `0.1.3` | 对应 [Maven 配置](../backend/pom.xml)，启动后可通过 `GET /api/health` 查验运行状态与版本号。 |

> **设置入口差异**：公开版 `v0.1.3` 的引擎配置入口为「设置 → AI 与模型」，当前开发源码入口为「设置 → AI 引擎」。首次执行 Remotion 渲染时可能需要自动下载 Chromium。

## 从源码启动工作台（Linux / Bash）

准备环境：Node.js 22.18+、npm、JDK 21、Maven；媒体元信息解析与缩略图提取需要 `ffmpeg` 与 `ffprobe`。

当前集成开发分支为 [`release/v0.2.2`](https://github.com/LuFering/FengMotion/tree/release/v0.2.2)。以下命令会将开发数据与测试项目隔离保存在 `~/FengMotion-dev/`，不影响日常项目。

**终端一：安装前端依赖并启动本地后端**

```bash
npm --prefix frontend ci

export FENGMOTION_NODE="$(command -v node)"
export FENGMOTION_REMOTION_DIR="$PWD/backend/remotion"
export FENGMOTION_NODE_MODULES="$PWD/frontend/node_modules"
export FENGMOTION_WORKFLOW_DIR="$PWD/frontend/workflow-v0.1.1"
export FENGMOTION_LIVE_PREVIEW_DIR="$PWD/frontend/live-preview"
dev="$HOME/FengMotion-dev"

cd backend
mvn spring-boot:run \
  -Dspring-boot.run.arguments="--fengmotion.data-dir=$dev/data --fengmotion.workspace-root=$dev/projects"
```

**终端二：确认健康检查通过后启动前端**

```bash
curl -fsS http://127.0.0.1:8080/api/health
npm --prefix frontend run dev
```

浏览器打开 `http://localhost:5173/`（若端口被占用，以 Vite 终端输出为准）。健康检查仅确认后端就绪；启用 AI 创作还需按 [本机执行引擎说明](../backend/README.md#本机执行引擎) 配置并登录引擎。桌面端打包与构建请参考 [桌面端文档](../desktop/README.md)。

## 端口、路径与环境变量

- 后端默认监听 `127.0.0.1:8080`。若通过 `FENGMOTION_PORT` 修改端口，启动前端前需同步设置 `VITE_FENGMOTION_API_BASE`（默认 `http://127.0.0.1:8080/api`，需保留末尾 `/api`）。
- Electron 桌面壳会为随包后端自动分配端口并注入给前端。
- `FENGMOTION_NODE`：Node.js 可执行文件路径。
- `FENGMOTION_NODE_MODULES`：指向 `frontend/node_modules/`。
- `FENGMOTION_REMOTION_DIR`：指向渲染与截帧脚本目录 `backend/remotion/`。
- `FENGMOTION_LIVE_PREVIEW_DIR`：指向实时预览服务目录 `frontend/live-preview/`。
- `FENGMOTION_WORKFLOW_DIR`：指向工作流与创作资源目录 `frontend/workflow-v0.1.1/`。

更多配置项见 [后端配置](../backend/src/main/resources/application.yml) 与 [前端 API 配置](../frontend/src/api/config.ts)。

## 仓库目录与模块入口

| 目录 | 职责与核心入口 |
| :--- | :--- |
| [`frontend/`](../frontend/) | React 19、TypeScript、Vite。[架构说明](../frontend/ARCHITECTURE.md) · [工作台与资源库](../frontend/src/features/) · [实时预览](../frontend/live-preview/) · [工作流资源](../frontend/workflow-v0.1.1/README.md) · [接口契约](../frontend/docs/contracts/README.md) |
| [`backend/`](../backend/) | Java 21、Spring Boot、SQLite。[系统地图](../backend/SYSTEM_MAP.md) · [后端架构](../backend/ARCHITECTURE.md) · [引擎接入](../backend/src/main/java/com/fengmotion/server/harness/) · [渲染与截帧](../backend/remotion/README.md) · [DSH 插件](../backend/dsh-plugin/) |
| [`desktop/`](../desktop/) | Electron 桌面壳与打包发布。[桌面端说明](../desktop/README.md) · [主进程与窗口](../desktop/electron/) · [构建脚本](../desktop/scripts/) |
| [`docs/`](../docs/) | [工程决策](decisions/README.md) · [展示素材](assets/) · [截图拍摄记录](assets/screenshots/README.md) |
| [`scripts/`](../scripts/) | 仓库与文档同步检查（`node scripts/verify-docs-sync.mjs --working-tree`） |
| [`.github/`](../.github/) | [构建、测试与发布工作流](../.github/workflows/) |

## 当前能力与验证边界

- **工作稿与出片**：[工作稿机制](../frontend/docs/contracts/workbench-source.md)支持先预览再出片；原地改字依赖文字可定位到可写源码，框选引用依赖截帧成功；出片成功后保存独立 MP4、源码快照与轨道清单，缺少快照的旧版仅支持回看。
- **多引擎联调**：[2026-12-26 Linux 联调记录](../backend/docs/audits/2026-12-26-四引擎参数与出片.md)已覆盖 Codex、Claude Code、OpenCode、DeepSeek Harness 四种引擎的文字回复，以及 Codex 与 OpenCode 的预览、出片与下载；独立技能整理与预设映射目前仍依赖 DeepSeek Harness。
- **项目规划与变更**：完整进展请查阅 [产品设计](../PRODUCT.md)、[项目进度](../PROGRESS.md)、[版本记录](../CHANGELOG.md) 与 [路线图](../ROADMAP.md)。

## 许可说明

FengMotion 原创代码基于根目录 [Apache License 2.0](../LICENSE) 开源发布（`Copyright 2026 FengMotion Contributors`）。该许可证仅适用于 FengMotion 原创源码，第三方运行时依赖（如 **Remotion 4**、**GSAP**）与仓库内置第三方组件均遵循其各自原始许可。开源借鉴致谢与第三方组件完整许可条款统一集中维护在根目录 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) 与 [README · 开源借鉴与许可说明](../README.md#开源借鉴与许可说明) 中。仓库内主要第三方动效/组件许可如下：

- **Bencho**（MIT License）与 **LeiBox**（嵌入式输入框兼容封装与弹性面板动效）：详见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)
- [Remotion Scenes LICENSE](../frontend/src/fx-original/remotion-scenes/LICENSE)
- [Video Shotcraft LICENSE](../frontend/src/fx-original/video-shotcraft/LICENSE)
- [GSAP LICENSE](../frontend/public/editor-sources/token/GSAP-LICENSE.txt)

[release]: https://github.com/LuFering/FengMotion/releases/tag/v0.1.3
[dmg]: https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg
[mac]: https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip
[setup]: https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe
[portable]: https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe
[linux]: https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage
