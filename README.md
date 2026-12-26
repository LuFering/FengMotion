<div align="center">

<img src="frontend/public/assets/brand/fengmotion-mark.png" alt="" width="84" />

# FengMotion

**用一句话做出第一版，选中画面继续改。**

FengMotion 是本地运行的 AI 视频创作桌面应用。AI 把你的描述写成可编辑的 Remotion 工程，你可以预览、修改，再渲染出新版本。

[下载安装](#下载安装) · [做一条短片](#做一条短片) · [本地开发](#本地开发) · [项目主页](https://lufering.github.io/FengMotion/) · [反馈问题](https://github.com/LuFering/FengMotion/issues)

</div>

<p align="center">
  <img src="docs/assets/screenshots/workbench-coffee.png" alt="咖啡科普短片的工作台，预览中显示柱状图，时间线上选中了第 3 至 11 秒的片段" width="1100" />
  <br />
  <sub>30 秒咖啡科普短片 · 选中第 3 至 11 秒，点击「引用给 AI」，把修改意见和片段一起发出。</sub>
</p>

## 下载安装

[**v0.1.3 发布页**](https://github.com/LuFering/FengMotion/releases/tag/v0.1.3) 提供以下桌面包。其他版本见 [全部发布记录](https://github.com/LuFering/FengMotion/releases)。

| 系统 | 下载 |
| --- | --- |
| Windows · x64 | [安装程序](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-setup.exe) · [便携版](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-win-x64-portable.exe) |
| macOS · Apple 芯片 | [DMG](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.dmg) · [ZIP](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-mac-arm64.zip) |
| Linux · x86_64 | [AppImage](https://github.com/LuFering/FengMotion/releases/download/v0.1.3/FengMotion-0.1.3-x86_64.AppImage) |

在 Linux 上，进入下载目录后执行以下命令。

```bash
chmod +x FengMotion-0.1.3-x86_64.AppImage
./FengMotion-0.1.3-x86_64.AppImage
```

### 首次创作前的准备

- **预览与渲染**需要 Node.js。桌面包自带 Java 运行时和后端，首次渲染可能需要联网下载 Chromium。
- **AI 对话与创作**需要安装 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/DeepSeek-Harness)，配置可用的模型服务。请确认应用能找到 `dsh`，并核对 [后端配置](backend/src/main/resources/application.yml) 中的 `fengmotion.harness`。用 `FENGMOTION_DSH_PATCH` 指定本机配置文件，通过 `FENGMOTION_HARNESS_PROVIDER` 和 `FENGMOTION_HARNESS_MODEL` 指定匹配的服务商和模型。

工程、素材和成片保存在本机。使用远程模型时，创作请求及相关上下文会发送到所配置的服务。请先确认素材可以分享。

## 做一条短片

新建项目，试着输入这段需求。你也可以带上自己的图片、视频或参考片段。

> 做一条 30 秒的横屏短片，介绍手冲咖啡。开头用特写展示咖啡豆，中段用动画演示注水，结尾用一张卡片总结步骤。用米白底和深棕色大字。

拿到第一版后，按修改目标选择操作。

| 想改什么 | 在工作台里怎么做 |
| --- | --- |
| 标题太小 | 在当前版本切到「实时」，点选标题。如果工具栏提供「字号与排版」，调大字号并查看效果。只有能定位到可写源码的属性支持直接修改。 |
| 注水动画太快 | 在时间线上选中对应片段，点「引用给 AI」，补充“把注水动作放慢两秒，保留开场和结尾”。也可以框选画面区域，说明要改的位置。 |
| 想保留改前和改后两个版本 | 实时编辑先写入工作稿。看到「有未出片的改动」时，点「出片」。渲染成功后再从版本菜单回看上一版。 |

**「实时」显示当前工程，「成片」播放已渲染的视频。** 如果改过的标题还没出现在成片里，先检查工作稿是否已出片。了解更多可查看[实时预览](frontend/docs/contracts/live-preview.md)和[工作稿与版本](frontend/docs/contracts/workbench-source.md)。

## 本地开发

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

## 参与开发

从 `main` 创建主题分支，提交前按[贡献指南](CONTRIBUTING.md)说明改动和验证范围。`feat/*` 分支包含开发中的工作。核对安装包行为时，请查看[对应版本的源码](https://github.com/LuFering/FengMotion/tree/v0.1.3)和[版本记录](CHANGELOG.md)。

| 方向 | 入口 |
| --- | --- |
| 工作台、时间线与资源库 | [React / TypeScript 前端](frontend/ARCHITECTURE.md) · [接口契约](frontend/docs/contracts/README.md) |
| 项目、AI 创作与渲染 | [Java / Spring Boot / SQLite 后端](backend/README.md) · [系统地图](backend/SYSTEM_MAP.md) |
| 桌面窗口与打包 | [Electron 桌面壳](desktop/README.md) |
| 创作方法、模板与工具 | [工作流说明](frontend/workflow-v0.1.1/README.md) |

查看[开发进度](PROGRESS.md)和[路线图](ROADMAP.md)，或在 [Issues](https://github.com/LuFering/FengMotion/issues) 分享案例、报告问题。反馈时请附上版本、系统、复现步骤及相关时间点，分享日志和截图前请移除密钥与私人素材。
