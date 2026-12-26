# 首次运行与配置

[返回 FengMotion](../README.md) · [下载桌面版](../README.md#下载) · [本地开发](#本地开发)

## 桌面用户

在[发布页](https://github.com/LuFering/FengMotion/releases)选择与操作系统和处理器匹配的安装包。使用 Linux 时，在下载目录为 AppImage 添加执行权限。以下命令适用于 v0.1.3。

```bash
chmod +x FengMotion-0.1.3-x86_64.AppImage
./FengMotion-0.1.3-x86_64.AppImage
```

### 模型配置

桌面包包含后端和 Java 运行时。预览与渲染需要 Node.js，首次渲染可能联网下载 Chromium。

v0.1.3 通过 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/DeepSeek-Harness) 调用模型。先确认应用能找到 `dsh`，再按[后端配置](../backend/src/main/resources/application.yml)设置以下环境变量，重启应用后生效。

- `FENGMOTION_DSH_PATCH` 指向本机的 DSH 配置文件。
- `FENGMOTION_HARNESS_PROVIDER` 和 `FENGMOTION_HARNESS_MODEL` 分别指定配置中的服务商和模型。

## 本地开发

以下 Bash 命令启动 Spring Boot 后端和 Vite 前端。准备好 Git、Node.js 22.18+、npm、JDK 21、Maven、FFmpeg 和 ffprobe。构建 Electron 安装包另见[桌面开发指南](../desktop/README.md)。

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

### 测试与构建命令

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

完整的持续集成步骤见[构建与测试](../.github/workflows/checks.yml)。

## 常见问题

**我的项目存在哪里？**<br />
默认项目目录是 `~/FengMotion/projects/`，数据库与上传文件在 `~/.config/FengMotion/data/`。备份时请同时保留这两处。

**可以完全离线创作吗？**<br />
编辑和渲染在本机进行。使用远程模型时，需求和相关上下文会发送给配置的服务，请提前确认素材可以分享。

**为什么下载的视频还是旧版？**<br />
「实时」显示当前工作稿，「成片」播放已渲染的视频。如果还有未出片的改动，请先点「出片」，等新版本生成后再下载。

## 路线图与反馈

接下来会继续完善画面元素编辑、长任务恢复与渲染诊断。具体范围见[路线图](../ROADMAP.md)和[开发进度](../PROGRESS.md)。

欢迎通过 [Issues](https://github.com/LuFering/FengMotion/issues) 反馈问题，或按[贡献指南](../CONTRIBUTING.md)提交修改。分享截图和日志前请移除密钥和私人素材。
