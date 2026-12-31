# FengMotion 桌面应用

## 保存项目成片（2026-12-31）

指定导出目录时自动避开同名文件，否则由系统保存对话框选取位置。主进程流式读取当前后端的项目成片，保存完成后回报文件名、大小并提供文件夹定位。取消和失败保留项目内成片。启用自动显示时沿用偏好，否则失焦时可按任务提醒偏好发送保存通知。任务通知可带回对应会话和回合，正式出片通知可定位到对应的版本行。

## 任务通知（2026-12-31）

设置 → 通用可关闭默认启用的任务提醒。主窗口失焦或最小化时，创作完成、需要回答或审批、任务中断会触发系统通知。点击后恢复窗口并打开项目。系统通知权限仍由操作系统管理。

## 2026-12-30 · v0.2.2 打包收口

- `prepare-backend-resources.mjs` 垫片校验路径修正为 `shims/three-mock.ts` 与 `shims/motion-blur-mock.ts`（与前端当前文件一致）。
- CI 环境（`CI=true`）或显式设置 `FENGMOTION_ALLOW_MISSING_CAPABILITIES=1` 且缺少仓库外 `capabilities/` 原文目录时，打印降级提示并跳过复制；`electron-builder.config.mjs` 仅在 `electron/resources/capabilities` 存在时打包该目录，避免三平台云端打包因外部私有目录缺失中断。

## 启动与首帧（2026-12-29）

主窗口与后端并行启动。`electron/launch.ts` 管理首帧显示、健康检查会话和退出回收。前端收到实际地址后才发业务请求，首页就绪后由真实顶栏接手。首次运行或设备较慢时，等待超过 8 秒可退出，失败后也可重启。外接 `FENGMOTION_API_BASE` 必须提供对应的健康检查。

壳构建包含 `electron/build/launch.cjs`。更新时同步复制整个壳构建目录与前端 `dist`。详见[桌面启动与首帧交接](../docs/decisions/2026-12-29-桌面启动与首帧交接.md)。

## 2026-12-29 · 随包 Java 21

随包默认启用 G1、64 MiB 初始堆、512 MiB 最大堆、192 MiB 元空间上限和 OOM 退出。可用 `FENGMOTION_JAVA_XMX=768m` 覆盖堆上限。开发态和随包态都读取 `JAVA_OPTS`，显式 GC、堆和元空间参数优先，支持引号括起空格，不执行 shell。外接后端自管。启动前 `backend.log` 达到 10 MiB 时替换上一份 `backend.log.1`，单次运行期间不轮转。

资源准备优先使用 JDK 21 的 jlink。仅在缺少工具时回退到独立 Java 21 运行时，复制运行文件和许可，拒绝指向发行版以外的链接。裁剪失败直接报错。详见[隔离实测](../backend/docs/audits/2026-12-29-后端运行时与产物.md)。

## 后台节流（2026-12-28）

主窗口显式启用 Chromium 后台节流。前端根据焦点和可见性暂停装饰动画、首页视频和实时画布播放，保留任务订阅。桌面并发偏好 0 表示自动，普通渲染默认单页，超过 60 秒的后台预览按 CPU 和内存使用 1–3 页。保留旧版 1–4 的用户上限。应用打包继续复制 Remotion 脚本与实时预览目录。

本目录维护 Electron 桌面壳、打包配置和安装脚本。应用界面与静态资源在 [frontend/](../frontend/README.md)，后端在 [backend/](../backend/README.md)。已有 Linux AppImage、Windows NSIS / portable 和 macOS DMG / ZIP 配置；2026-11-20 这轮安装态验证覆盖本机 Linux，其他平台不据此宣称已通过。实际发布资产以 [Releases](https://github.com/LuFering/FengMotion/releases) 为准。

## 桌面偏好（2026-12-27，源码）

主进程通过 `electron/preferences.ts` 读写用户数据目录的 `desktop-preferences.json`。窗口关闭行为与导出偏好即时生效。默认关窗退出，启用托盘后可从托盘恢复或退出。选择导出目录后，同名视频自动加序号，下载成功才定位文件。

网络支持跟随系统、直连或不带账号密码的 HTTP、HTTPS、SOCKS5。重启时应用到更新、连接测试、GitHub、语义检索和模型下载。第三方 CLI 如何处理代理环境变量由各工具决定。见[网络与迁移](../docs/decisions/2026-12-27-桌面网络与素材迁移.md)。

随包后端可设置 DSH_HOME、新项目首轮创作节奏、硬件编码自动选择或仅软件，以及导入音视频时在后台转写前十分钟。手动下载和删除模型即时执行，其余重启生效。

随包后端在启动时应用新工程目录、CLI 与 CODEX_HOME、Chrome、素材处理 FFmpeg、单轮超时、渲染并发、ASR 按需下载和服务凭据。已有项目不搬迁。素材库可选择新父目录，下次启动先复制到新的 FengMotion-library 子目录，逐文件校验后切换并保留原库。启动前可取消计划。外接后端沿用其自身配置。凭据由 Electron safeStorage 加密，拒绝 Linux 明文后备。已有凭据环境变量优先，密钥在随包后端及其继承环境的子进程中可用。使用桌面保存的 DashScope 密钥时，检索地址固定为 DashScope 官方接口。详见[桌面偏好与凭据](../docs/decisions/2026-12-27-桌面偏好与凭据.md)。

构建使用 `npm run build:shell`，回归使用 `node --test scripts/*.test.mjs`。本轮未更新安装版。

## 最近本机更新

2026-12-26 · 三分支集成（`feat/workflow-editor` + `feat/bot-employee` + `feat/multi-harness`）与 无边框一体化顶栏源码已合入本地集成分支 `feat/desktop-integrated-v0.2.1`。新增 `electron/window-chrome.ts`（Linux 读取 GTK `button-layout` 与双击偏好、Windows 右置 46px 按钮、macOS `titleBarStyle: 'hidden'`），隐藏系统原生顶部横栏并将窗口控制与拖拽融入 `AppTitleBar`。默认启动器改为不再自动探测覆盖 8090 旧后端，仅在显式指定 `FENGMOTION_API_BASE` 时连接外部后端，否则启动随包最新后端。Linux 本机验证范围以本轮交付摘要为准；Windows / macOS 安装包未执行。

2026-12-17 · Linux 用户级 v0.2.0 安装已同步界面精修。默认启动器与版本启动器均指向本次更新的安装目录。保留已打开的窗口，保存工作后完全退出并重新打开即可使用新版。只替换了前端资源，未重打安装包。

回滚时先退出 v0.2.0，在此版本的安装目录 `app/` 下用 `mv -T --exchange --no-copy dist dist.backup-20261217-033915-pre-polish` 对调新旧资源，再打开应用。此命令使用本机 GNU `mv` 的目录交换功能，不涉及用户配置或项目数据。

本次随包后端已将 `/api/capability-assets/` 映射到 `resources/capabilities/`。即使启动器提示缺少单独的 `capability-assets` 目录，安装版仍已通过 51 张风格封面的逐张解码检查。下方 2026-11-25 关于缺少能力库的记录仅描述当时的构建。

2026-11-29技能画布展示返修：只更新前端dist，开发与安装4055项文件核对一致。后端/壳未更换，已打开桌面需重载；跨平台与桌面窗口独立启动本轮未验证。


2026-11-28来源技能步骤画布：本机安装dist/JAR已更新，原生运行时资源沿用前轮；用户共享技能工具保持。日常桌面仍连接同一8090数据。工作流另存新版，原v4视频/源码/历史不变。独立桌面重启和跨平台本轮未执行，详见[步骤台账](../frontend/docs/dev/2026-11-28-技能步骤画布与执行.md)。

2026-11-28技能重导入：Linux本机可通过`fengmotion.skill-runtime.config`配置共享Python/原生Node/浏览器/字体目录；默认读取用户目录下`.local/share/FengMotion/skill-runtime/runtime.json`。该环境独立于原始skill包及影片快照，不内置进跨平台发行包。本次只验证现有Linux配置；其他机器缺配置时如实显示缺项。已更新本机安装dist/JAR/原生接入工具并核对哈希；桌面窗口本轮未单独重启。详见[技能重新导入核验](../backend/docs/audits/2026-11-28-skill-reimport.md)。



2026-11-28 R10：源码`b200f45`已更新本机开发态及Linux用户级安装，包含原生影片桥与完整构建依赖；实际安装Electron自带后端已用独立数据验证。三片验收继续，未公开发布。见[R10部署记录](../frontend/docs/dev/2026-11-28-R10本机开发与桌面更新.md)。

2026-11-28 R10 源码准备：原生影片桥、接入工具随 `remotion/kit` 打包，运行依赖补入与开发态同版的 GSAP、Tailwind 编译/扫描、真实产品组件及其 CSS/字体依赖，供导入的 React 产品影片编辑后重建使用。此条是资源准备改动；本轮桌面安装更新及三片出片验收仍待完成。

2026-11-28：已安装 Linux 用户级应用更新到集成源码 `dbef3ec`，前端、全部壳模块、JAR/JRE、Remotion/kit v2、live-preview、工作流、特效源码、转写工具和 Electron 同步。安装版使用独立配置与测试项目启动自带后端，新左栏与引用交互已查验；不是新的发行包或跨平台验收。当前日常桌面窗口显式连接开发后端8090，与浏览器共用一个后端，避免两个进程写同一份数据。详见[更新记录](../frontend/docs/dev/2026-11-28-本机开发与桌面更新.md)。

## 开发与打包

需要 Node.js、Java 21 和 Maven，推荐使用包含 jlink 的 JDK 21。先安装前端与桌面端各自的依赖：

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

资源准备时核对 `resources/remotion/` 下的 `timeline.mjs`、`clip-path.mjs` 和 `sequence-window.mjs`。预览与渲染共用序列时长采集脚本。更新已安装应用时，需要对齐前端、后端 JAR 与渲染脚本；`deploy-desktop.mjs --dist` 只部署前端，不会更新后端。每轮实际更新范围记入 [项目进度](../PROGRESS.md)。

## 引擎 CLI 的发现与启动（2026-12-26）

从桌面图标启动时，应用拿到的 PATH 与终端不同（macOS GUI 会话通常只有系统目录，Linux 桌面会话往往不含 `~/.local/bin`、nvm，Windows 只继承注册表里的 PATH），后端因此可能找不到已安装的引擎。桌面壳在启动后端前调用 [electron/harness-cli.ts](electron/harness-cli.ts) 做一次纯文件探测，不运行任何命令：

- **登记的引擎**：`dsh`、`codex`、`claude`、`opencode`，分别对应后端的 `--fengmotion.harness.bin / codex-bin / claude-bin / opencode-bin`。
- **查找顺序**：先看命令是否已在继承的 PATH 上；不在时依次查 `$XDG_BIN_HOME`、`~/.local/bin`、`~/.opencode/bin`、`~/.npm-global/bin`、Homebrew（`/opt/homebrew/bin`、`/home/linuxbrew/.linuxbrew/bin`）、`/usr/local/bin`、`/usr/bin`、`/opt/npm-global/bin`、mise / asdf 的 shims、nvm 各版本目录（新版本优先）；Windows 查 `%APPDATA%\npm`、`%USERPROFILE%\.opencode\bin` 与 `%USERPROFILE%\.local\bin`。
- **优先只补 PATH**：把确实放有引擎命令的目录追加到后端 PATH 的末尾，不改变已有命令的解析顺序；命令已可解析时什么都不改。
- **显式配置优先**：通过环境变量或 `SPRING_APPLICATION_JSON` 指定了某个引擎的可执行文件时，该引擎不做自动发现，桌面壳不传覆盖参数。变量名可用 `FENGMOTION_HARNESS_BIN`、`FENGMOTION_HARNESS_CODEX_BIN`、`FENGMOTION_HARNESS_CLAUDE_BIN`、`FENGMOTION_HARNESS_OPENCODE_BIN`，写入 `~/.config/FengMotion/env` 即可（见 [fengmotion-env.template](scripts/fengmotion-env.template)）。桌面端同时接受 Spring 规范写法（连字符直接去掉，如 `FENGMOTION_HARNESS_CODEXBIN`）；后端对下划线写法的识别为推断，依据是 Spring Boot 3.3.5 的 `SystemEnvironmentPropertyMapper` 含旧式名称转换，本轮未实际运行后端验证。
- **例外**：Windows 上 npm 生成的 `.cmd` / `.bat` 包装脚本无法由后端按命令名启动，此时才传入 `--fengmotion.harness.<引擎>-bin=<完整路径>`；`.exe` 仍只补 PATH。
- **Node 依赖**：`codex` 等命令是 `#!/usr/bin/env node` 脚本。PATH 上没有 `node` 时，在 Homebrew、volta、nvm、`%ProgramFiles%\nodejs`、`NVM_SYMLINK`、Volta 等位置查找并补入其目录；仍找不到则在壳日志里提醒。
- **安全**：候选目录必须是绝对路径、真实目录，类 Unix 平台上须属于当前用户或 root 且不可被其他用户写入，否则跳过并记日志。路径中的空格按单个参数原样传递，不做引号拼接。某个引擎缺失只记录一条提醒，不影响其他引擎。
- **日志**：定位结果与提醒以 `[harness]` 前缀输出到桌面壳的控制台。

Codex 配置目录优先使用 `FENGMOTION_HARNESS_CODEX_HOME`，留空继承 `CODEX_HOME`。DSH 默认从 `DSH_HOME` 下的 profile 读取本机路由，也可显式指定 `FENGMOTION_DSH_PATCH`、`FENGMOTION_HARNESS_PROVIDER` 和 `FENGMOTION_HARNESS_MODEL`，见[后端配置](../backend/README.md)。前端暂未开放的引擎不参与桌面查找。

已通过 Linux 下 `npm run build:shell` 和 `node --test scripts/harness-cli.test.mjs`。10 项测试覆盖 macOS、Linux、Windows 路径布局、显式配置优先、nvm、Node 依赖、不可信目录与带空格路径。macOS / Windows 实机、桌面图标启动、打包与安装未执行。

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

## 原生产品影片构建依赖（2026-11-28）

`prepare-backend-resources.mjs` 为 `resources/remotion/package.json` 显式写入以下直接依赖，现用包逐个读取 `frontend/node_modules/<包名>/package.json` 的精确版本。旧工程仍可能使用的 `@untitledui/icons` 已从前端移除，运行包单独沿用原锁文件的 `0.0.23`。

- 构建入口：已有的 `esbuild`、`react`、`react-dom`，以及 `gsap`、`@tailwindcss/node`、`@tailwindcss/oxide`。
- 真实产品组件 imports：`@untitledui/icons`、`class-variance-authority`、`cn`、`media-icons`、`radix-ui`。
- 产品 CSS imports：`tailwindcss`、`tw-animate-css`、`shadcn`（`shadcn/tailwind.css`）、`@fontsource-variable/geist`（本地字体）。

这些依赖由资源准备阶段的 npm 安装解析传递依赖和当前目标平台的原生包（包括 Tailwind 扫描器）；不把产品或上游技能源码复制进 kit，也不为影片安装 Vite、Playwright 等未用到的工具。静态发布页已将 JS、CSS 与字体打包，播放或渲染成片本身不再解析这组构建包；修改保留源码后重新构建仍需要它们。

本轮已通过（Linux x64 隔离技术夹具）：15 个直接依赖从独立安装目录解析；原生适配器构建复制的保留稿，6 个真实产品组件进入 bundle，CSS 经 Tailwind 编译且 5 份本地字体文件齐全；修改夹具的保留 CSS 后再次重建，发布 CSS 更新且 JS 不变。技术验证不代表影片质量验收。

窄测试可单独执行 `node --test desktop/scripts/prepare-backend-resources.test.mjs`（仓库根目录），只核验依赖清单与版本。本轮该测试 4 项、桌面壳编译与文档同步检查均已通过；全资源构建、桌面部署及 Windows / macOS 验证未执行。已安装桌面尚未据此更新。


## 通用技能与检索原文资源（2026-11-28）

资源准备第5步同步capabilities完整源库（排除.git/node_modules/.cache），包含风格说明、镜头卡、组件和共享依赖及许可；来源用FENGMOTION_CAPABILITIES_DIR或工作区capabilities。桌面启动明确传入该根，避免只有索引/海报而无原文。原生自定义驱动与timeline文件随remotion/kit复制。运行状态和本机安装记录以PROGRESS为准。

### 标题栏中的更新进度

`electron/updater.ts` 经既有状态通道转发真实下载百分比，忽略非数值与重复整数。发现版本后仍需用户在标题栏实况或设置中确认下载，下载完成沿用原有重启生效流程。开发态不主动检查更新。
