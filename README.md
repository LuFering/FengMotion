<p align="center">
  <img src="docs/assets/showcase/header.webp" width="100%" alt="FengMotion" />
</p>

<p align="center">
  <strong>从一句话，到一条片子。</strong><br />
  本地 AI 视频工作台，出片后还能改。
</p>

<p align="center">
  <a href="#下载"><img src="docs/assets/showcase/download.svg" width="186" alt="下载桌面版 v0.1.3" /></a>
</p>

<p align="center">
  <a href="#样片">样片</a> · <a href="#快速开始">快速开始</a> · <a href="#界面画廊">画廊</a> · <a href="#本地开发">本地开发</a>
</p>

<p align="center">
  <img src="docs/assets/showcase/sail.png" alt="深色工作台中，一艘白帆船驶过海面。下方是日出、帆船和灯塔的时间线，右侧是创作对话。" width="100%" />
  <br />
  <sub>工作台开发版 · 海岸短片第 3 秒，白帆入画。</sub>
</p>

## 样片

三支用 FengMotion 代码制作的真实成片，各节选 3 秒。左侧是 16:9 的水母与站台动画，右侧是 9:16 的 NOON 饮料短片。

<p align="center">
  <img src="docs/assets/showcase/films.gif" width="100%" alt="三支成片各截取 3 秒。左上是深海中发光的水母，左下是站台上飞走的车票，右侧是橙味饮料 NOON 的竖屏短片。" />
  <br />
  <sub><a href="docs/assets/showcase/echo.webp">深海回声</a>　/　<a href="docs/assets/showcase/ticket.webp">站台动画</a>　/　<a href="docs/assets/showcase/noon.webp">NOON</a> · 点击查看单帧</sub>
</p>

### 从工作稿到成片

<p align="center">
  <img src="docs/assets/showcase/abyss.gif" width="49%" alt="深海信号。橙色潜航器穿过水母群，一头鲸从深海中游来。" />
  <img src="docs/assets/showcase/eclipse.gif" width="49%" alt="日冕观测。月球掠过太阳，日冕在全食时显现。" />
  <br />
  <sub>深海信号 · Abyss　 /　 日冕观测 · Eclipse</sub>
</p>

两支 9 秒短片来自 FengMotion 的 Remotion 测试工程。《深海信号》的初稿经人工调整后出片，《日冕观测》直接用了 AI 写出的工程。[查看素材来源与导出记录](docs/assets/showcase/README.md)

## 快速开始

[下载桌面版](#下载)，准备 Node.js 和 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/DeepSeek-Harness)，并[配置模型](#模型配置)。新建项目后，可以从这条需求开始。

> 做个九秒短片，三个镜头依次拍日出、帆船、灯塔，配海浪声。

**先看节奏，再改细节。** 在时间线上选中帆船出现的片段，点「引用给 AI」，再补一句“让船在画面中央多停一秒，结尾仍然留给灯塔”。如果只想改画面的一角，可以直接框选区域。

<p align="center">
  <img src="docs/assets/screenshots/workbench-coffee.png" width="49%" alt="咖啡短片中选中第 3 至 11 秒，准备引用给 AI" />
  <img src="docs/assets/showcase/aurora.webp" width="49%" alt="极光列车工作台中，用户要求只调亮车头灯，对话栏保留了修改记录" />
  <br />
  <sub>咖啡短片选段　/　极光列车改稿（开发版）</sub>
</p>

**改标题时，切到「实时」。** 点选当前工程里的标题，能定位到可写源码时，就能直接调整文字、字号或颜色。遇到只读属性，可以把修改要求交给 AI。

**满意后点「出片」。** 实时修改先保存到工作稿，渲染成功后才新增成片版本。切回「成片」看导出效果，也可以从版本菜单回看上一版。

## 下载

[v0.1.3 发布页](https://github.com/LuFering/FengMotion/releases/tag/v0.1.3) · [其他版本](https://github.com/LuFering/FengMotion/releases) · [更新记录](CHANGELOG.md)

| 系统与架构 | 桌面包 |
| --- | --- |
| Windows x64 | [安装版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe) · [便携版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe) |
| macOS ARM64 | [DMG](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg) · [ZIP](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip) |
| Linux x86_64 | [AppImage](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage) |

<details>
<summary>Linux 上如何启动 AppImage？</summary>

在下载目录执行以下命令。

```bash
chmod +x FengMotion-0.1.3-x86_64.AppImage
./FengMotion-0.1.3-x86_64.AppImage
```

</details>

### 模型配置

桌面包包含后端和 Java 运行时。预览与渲染需要 Node.js，首次渲染可能联网下载 Chromium。

v0.1.3 通过 DSH 调用模型。先确认应用能找到 `dsh`，再按[后端配置](backend/src/main/resources/application.yml)设置以下环境变量，重启应用后生效。

- `FENGMOTION_DSH_PATCH` 指向本机的 DSH 配置文件。
- `FENGMOTION_HARNESS_PROVIDER` 和 `FENGMOTION_HARNESS_MODEL` 分别指定配置中的服务商和模型。

## 界面画廊

以下是**开发分支**的实际运行截图，使用测试项目和配置。v0.1.3 安装包不包含这些新界面。点击图片可以查看原图。

<p align="center">
  <img src="docs/assets/showcase/bot.png" width="49%" alt="Bot 角色页显示创意编导的分镜脚本任务" />
  <img src="docs/assets/showcase/engines.png" width="49%" alt="AI 与模型设置页列出 Codex、DeepSeek Harness、Claude Code 和 OpenCode" />
  <br />
  <sub>Bot 角色与任务　/　多引擎与模型设置</sub>
</p>

<p align="center">
  <img src="docs/assets/showcase/workflow-light.png" width="32%" alt="浅色主题的工作流编辑台" />
  <img src="docs/assets/showcase/workflow-dark.png" width="32%" alt="深色主题的工作流编辑台" />
  <img src="docs/assets/showcase/workflow-tactile.png" width="32%" alt="触感主题的工作流编辑台" />
  <br />
  <sub>月升动画工作流 · 浅色、深色与触感主题</sub>
</p>

## 工程如何运转

[Electron 桌面壳](desktop/README.md)启动本机服务。[React 工作台](frontend/ARCHITECTURE.md)接收需求和素材，[Java 后端](backend/SYSTEM_MAP.md)调度创作任务，用 SQLite 记录项目和版本。

1. **写稿**　Agent 可根据需求和[工作流模板](frontend/workflow-v0.1.1/README.md)修改本地 Remotion 工程。
2. **预览**　[实时预览服务](frontend/docs/contracts/live-preview.md)运行工作稿。修改写回源码后，可以停在同一帧查看变化。
3. **渲染**　确认出片后，后端调用 Remotion 生成视频，保存源码快照并登记[成片版本](frontend/docs/contracts/workbench-source.md)。

## 本地开发

<details>
<summary><strong>启动前后端</strong> · Node.js 22.18+ 与 JDK 21</summary>

以下 Bash 命令启动 Spring Boot 后端和 Vite 前端。准备好 Git、Node.js 22.18+、npm、JDK 21、Maven、FFmpeg 和 ffprobe。构建 Electron 安装包另见[桌面开发指南](desktop/README.md)。

**1. 获取源码并安装前端和渲染依赖**

```bash
git clone https://github.com/LuFering/FengMotion.git
cd FengMotion
npm --prefix frontend ci
```

**2. 在仓库根目录启动后端**

默认项目目录为 `~/FengMotion/projects/`，数据库与上传文件在 `~/.config/FengMotion/data/`。开发服务和桌面应用默认共用这些数据，启动前请退出使用同一数据库的实例。

```bash
export FENGMOTION_NODE="$(command -v node)"
export FENGMOTION_REMOTION_DIR="$PWD/backend/remotion"
export FENGMOTION_NODE_MODULES="$PWD/frontend/node_modules"
export FENGMOTION_LIVE_PREVIEW_DIR="$PWD/frontend/live-preview"
export FENGMOTION_WORKFLOW_DIR="$PWD/frontend/workflow-v0.1.1"
(cd backend && mvn spring-boot:run)
```

**3. 在另一个终端进入仓库根目录，检查后端并启动前端**

```bash
curl --fail http://127.0.0.1:8080/api/health
npm --prefix frontend run dev
```

打开 Vite 输出的地址，通常是 `http://localhost:5173`。健康检查只验证后端可访问。若 AI 无法响应，先检查 DSH 和模型配置。若实时预览无法启动，检查 Node.js 路径、前端依赖和预览目录。

</details>

<details>
<summary>测试与构建命令</summary>

在仓库根目录执行。以下后端命令沿用 CI 的独立测试目录。

```bash
(cd frontend && node --test tests/*.test.mjs && npm run build)
(cd backend && node --test src/test/*.test.mjs && mvn clean package \
  -Dfengmotion.data-dir=./target/ci/data \
  -Dfengmotion.workspace-root=./target/ci/projects \
  -Dfengmotion.retrieval.enabled=false -Dfengmotion.retrieval.embedding.api-key=)
npm --prefix desktop ci
npm --prefix desktop run build:shell
```

完整的持续集成步骤见[构建与测试](.github/workflows/checks.yml)。

</details>

## 常见问题

**我的项目存在哪里？**<br />
默认项目目录是 `~/FengMotion/projects/`，数据库与上传文件在 `~/.config/FengMotion/data/`。备份时请同时保留这两处。

**可以完全离线创作吗？**<br />
编辑和渲染在本机进行。使用远程模型时，需求和相关上下文会发送给配置的服务，请提前确认素材可以分享。

**为什么下载的视频还是旧版？**<br />
「实时」显示当前工作稿，「成片」播放已渲染的视频。如果还有未出片的改动，请先点「出片」，等新版本生成后再下载。

## 路线图与反馈

接下来会继续完善画面元素编辑、长任务恢复与渲染诊断。具体范围见[路线图](ROADMAP.md)和[开发进度](PROGRESS.md)。

欢迎从 `main` 创建主题分支，按[贡献指南](CONTRIBUTING.md)提交修改。报告问题时请附上系统、版本、复现步骤和相关时间点，并移除截图与日志中的密钥和私人素材。

<p align="center">
  <a href="https://lufering.github.io/FengMotion/">项目主页</a> · <a href="https://github.com/LuFering/FengMotion/issues">反馈问题</a> · <a href="#下载">下载桌面版</a>
</p>
