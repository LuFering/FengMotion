# FengMotion 桌面应用

本目录维护 Electron 桌面壳、打包配置和安装脚本。应用界面与静态资源在 [frontend/](../frontend/README.md)，后端在 [backend/](../backend/README.md)。已有 Linux AppImage、Windows NSIS / portable 和 macOS DMG / ZIP 配置；2026-11-20 这轮安装态验证覆盖本机 Linux，其他平台不据此宣称已通过。实际发布资产以 [Releases](https://github.com/LuFering/FengMotion/releases) 为准。

## 最近本机更新

2026-11-28：已安装 Linux 用户级应用更新到集成源码 `dbef3ec`，前端、全部壳模块、JAR/JRE、Remotion/kit v2、live-preview、工作流、特效源码、转写工具和 Electron 同步。安装版使用独立配置与测试项目启动自带后端，新左栏与引用交互已查验；不是新的发行包或跨平台验收。当前日常桌面窗口显式连接开发后端8090，与浏览器共用一个后端，避免两个进程写同一份数据。详见[更新记录](../frontend/docs/dev/2026-11-28-本机开发与桌面更新.md)。

## 开发与打包

需要 Node.js、Java 21、Maven 和 jlink。先安装前端与桌面端各自的依赖：

```bash
cd frontend && npm install
cd ../desktop && npm install
```

在 `desktop/` 中执行：

```bash
npm run build:shell    # 编译 Electron 主进程与 preload
npm run resources      # 准备后端、Java、Remotion、工作流和媒体工具
npm run dist:linux     # 构建前端并打包 Linux AppImage
```

产物位于 `desktop/release/`。真实创作还需要 DSH、模型、Node.js 及渲染环境；构建通过不等于跨机器安装或成片质量已验收。详见[桌面打包与更新](../frontend/docs/dev/桌面打包与更新.md)。

当前轨道实现依赖 `resources/remotion/timeline.mjs`。更新已安装应用时，需要对齐前端、后端 JAR 与渲染脚本；`deploy-desktop.mjs --dist` 只部署前端，不会更新后端。每轮实际更新范围记入 [项目进度](../PROGRESS.md)。

## 目录

- `electron/`：窗口、系统集成、后端进程与更新。
- `scripts/`：构建、资源准备、图标、安装及部署脚本。
- `electron-builder.config.mjs`：桌面应用打包配置。
- `build/`、`release/`：本地生成的图标与安装包，不纳入版本控制。

## 实时预览运行时增量（2026-11-20）

资源准备脚本会将 `../frontend/live-preview/` 复制到 `electron/resources/live-preview/`，并把预览需要的 Player、esbuild、Babel、React/ReactDOM 显式放入与渲染共用的 `remotion/node_modules/`。Electron 启动 Java 时传入预览目录和共享依赖的绝对路径；发行包和本机安装脚本都包含预览目录。Node 可执行文件仍沿用 `fengmotion.remotion.node`，此次没有内置另一份 Node 或 Vite。

开发态只验证了壳构建、资源目录复制后的实际预览脚本启动和后端进程生命周期。完整安装包实测尚未完成。接口与配置见 [live-preview.md](../frontend/docs/contracts/live-preview.md)。

## 特效库预览源码（2026-11-25）

`render-fx-preview.mjs`（特效卡预览视频与导入 TSX 静帧）在打包态会到 `remotion/` 的兄弟目录 `fx-sources/` 找源码，找不到时退回开发态的 `frontend/` 路径，而安装后那条路径并不存在。因此资源准备脚本第 5 步把 `../frontend/src/fx-original/*`、`../frontend/src/remotion/shims`、`../frontend/public/textures` 分别拷到 `electron/resources/fx-sources/`、`fx-sources/shims`、`fx-sources/public/textures`，并在 `remotion/node_modules` 中补装 `@remotion/google-fonts`。

已验证：按这个布局读取场景清单，结果与开发态一致（328 条，指纹相同）；`npm run resources` 产出的 `remotion/` 与 `fx-sources/` 放到隔离目录后，常驻渲染进程能一次 bundle 全部 328 个场景，并渲染出组件特效与镜头各一条，画面正常。Linux AppImage（`npm run dist:linux`）启动后，经随包后端的 `/api/fx-techniques/previews` 接口插队渲染出同样两条，并能取回 mp4。

已知问题（既有，未修）：安装态没有能力库。桌面壳不传 `fengmotion.retrieval.capabilities-dir`，打包也不带仓库外的 `capabilities/`，所以特效库卡片列表为空；`dist/capability-assets` 被打进 `app.asar`，后端读不到海报。0.1.2 也一样。

未验证：安装态界面里的悬停预览（卡片列表为空）、导入静帧（`--stills`）、离线时的字体加载、Windows / macOS。

用临时目录实测安装包、不碰真实数据：Linux 下设置 `XDG_CONFIG_HOME=<临时目录>` 再启动 AppImage，`userData` 与后端数据目录都会落在那里。
