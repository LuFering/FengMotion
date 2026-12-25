# FengMotion 后端

基于 Java 21、Spring Boot 和 SQLite，为桌面端提供项目、对话、资源管理、AI 创作与视频渲染服务。项目整体介绍见[仓库首页](../README.md)。

## 后端开发入口

| 需要了解什么 | 从这里开始 |
|---|---|
| 完整运行体系、执行链路、接口、数据与已知缺口 | [SYSTEM_MAP.md](SYSTEM_MAP.md) |
| 新功能、优化、修复、文档和测试应该怎么开展 | [DEVELOPMENT.md](DEVELOPMENT.md) |
| 包职责、目录约定和模块依赖 | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 本轮源码盘点和实际测试结果 | [2026-11-20 体系基线](docs/audits/2026-11-20-system-baseline.md) |
| 跨前后端进度、桌面部署和后续优先级 | [PROGRESS.md](../PROGRESS.md) |

## 启动与检查

需要 Java 21、Maven，以及渲染所需的 Node.js。先在 `../frontend/` 执行 `npm install` 安装前端与渲染依赖，然后在本目录运行：

```bash
export FENGMOTION_REMOTION_DIR="$PWD/remotion"
export FENGMOTION_NODE_MODULES="$(cd ../frontend && pwd)/node_modules"
export FENGMOTION_WORKFLOW_DIR="$(cd ../frontend && pwd)/workflow-v0.1.1"
export FENGMOTION_LIVE_PREVIEW_DIR="$(cd ../frontend && pwd)/live-preview"
mvn spring-boot:run
```

后端默认监听本机 `127.0.0.1:8080`：

```bash
curl http://127.0.0.1:8080/api/health
mvn test
```

健康检查只说明服务已启动。对话和创作需要安装并配置至少一个可用引擎。DSH SDK 的补丁、provider 和模型需与本机配置一致。可选语义检索依赖对应的向量服务配置；没有配置或服务不可用时不能视为已经完成有效检索。

默认项目文件位于 `~/FengMotion/projects/`，数据库与上传文件位于 `~/.config/FengMotion/data/`。相关设置见 `src/main/resources/application.yml`。请勿将密钥或个人配置提交到仓库。

## 本机执行引擎

在终端分别运行 `dsh --version`、`codex --version`、`claude --version`、`opencode models`，按所选 CLI 的提示配置账号。桌面图标启动时会补查常见安装目录。可用 `fengmotion.harness.bin`（DSH）或 `fengmotion.harness.{codex,claude,opencode}-bin` 指定单个可执行文件，参数由后端固定。配置示例见[桌面环境模板](../desktop/scripts/fengmotion-env.template)。

Codex 启动和历史用量回查使用相同的配置目录。优先采用 `FENGMOTION_HARNESS_CODEX_HOME`，留空继承 `CODEX_HOME`，均未指定时使用 CLI 默认目录。

DSH 使用 `sdk` profile。`FENGMOTION_DSH_PATCH` 可指定本机补丁路径，显式空值关闭附加补丁。默认 `auto` 在 `DSH_HOME`（默认 `~/.dsh`）的 `profiles` 下依次检查 `desktop`、`sdk` 的 `cordis.patch.yml`。仅当没有桌面补丁且 SDK 配置不存在或为 `[]` 时，才考虑复用 `acp` 中仅包含模型配置的补丁。模型列表和强度由 SDK 实际读取。SDK 目录读取默认允许 15 秒，可通过 `FENGMOTION_DSH_CATALOG_TIMEOUT_MS` 调整。可以用 `FENGMOTION_HARNESS_PROVIDER` 和 `FENGMOTION_HARNESS_MODEL` 覆盖默认路由。修改补丁路径或默认路由后需重启后端。详见[四引擎配置决策](../docs/decisions/2026-12-26-四引擎本机配置.md)。

`GET /api/harnesses` 返回各引擎探测状态。OpenCode 通过 `acp` 子命令通信，需安装支持 ACP v1 会话配置的版本。读取模型选项可能新建短暂的本地引擎会话。运行时不自动同意权限弹窗，实际文件与命令权限仍受本机引擎策略影响。OpenCode 暂不开放只读提问与手动压缩。切换引擎时会向所选引擎补充同一项目会话中错过的近期可见对话。独立的技能整理、预设映射仍依赖 DSH。

## 源码实时预览

新增后端工具见 [backend-source-tools.md](../frontend/docs/contracts/backend-source-tools.md)：按源码基线单帧取图、后台轨道/镜头作业、写入中断检查与恢复。同一SQLite的新后端实例通过操作系统文件锁互斥；旧版本不参与该协议，升级时仍须先停止旧实例。开发与自审记录见 [持续开发台账](docs/audits/2026-11-23-backend-completion.md)。
工作台的工作稿状态、精准目标和确认出片接口见 [workbench-source.md](../frontend/docs/contracts/workbench-source.md)。`outputMode: draft` 的 AI 请求只修改工作稿；`GET /source/state` 按真实指纹识别未出片改动；确认出片使用 `/render-jobs` 的基线校验、后台执行和请求幂等。精准修改在独立副本中完成，只允许写回经过复核的 JSX 范围。

`POST /api/projects/{id}/live-preview` 启动或复用本机 Node 预览，`GET` 查询，`DELETE` 停止。响应字段、错误和前端心跳约定见 [实时预览契约](../frontend/docs/contracts/live-preview.md)。稳定状态最多三个就绪预览，切换时允许一个临时启动进程；新进程就绪后才淘汰最久未心跳的旧预览，失败则保留旧预览。空闲超过十分钟自动回收。Agent 创作期间允许预览，预览不登记成片版本。

脚本与共享依赖由上面的环境变量定位，日志在数据目录的 `logs/live-preview/`。普通入口与镜头装配均可预览，后者使用与出片相同的装配函数生成内存入口，清单和源码变更会热更新。版本只读预览使用独立源码快照副本，禁止修改和撤销。`LivePreviewServiceTest` 验证生命周期，`LivePreviewApiTest` 使用真实Node协议夹具，`LivePreviewRuntimeTest` 验证打包、热更新、只读和写入保护（缺依赖时跳过）。

长期预览stdout/stderr每路默认最多保留8MiB，超出继续读取丢弃以免阻塞；非活动日志按40文件/128MiB/7天收尾。`fengmotion.live-preview.max-log-bytes` 可调单文件上限，详细边界见契约。缺依赖探测包含esbuild/Babel，文件存在不等于实际启动成功。

当前内容接口：`GET /projects/{id}/timeline`（不带path）读取已验证成片轨道；带path保持既有视频清单格式。`/poster?version=N`按视频内容缓存；项目列表真实时长与画布来自已提交版本，不执行模型或渲染。审核结论尚未聚合时明确不标通过。

依赖目录默认配置为空，开发态从 `frontend/live-preview/` 的同级 `node_modules/` 定位，不依赖启动命令的相对路径。查询时临时 HTTP 失败保留仍存活的进程；启动失败由握手流程返回原因，回收任务不抢先覆盖它。停止等待在共享锁外执行；关闭期间启动返回 `503 live_preview_stopping`，成功和业务错误响应均不缓存。

本机 Maven 未加入 PATH 时，可用以下命令复跑（路径是本开发机环境，不是运行依赖）：

```bash
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk
export PATH="$JAVA_HOME/bin:$PATH"
/home/lufering/.local/opt/apache-maven-3.9.11/bin/mvn -o \
  -Dtest=LivePreviewServiceTest,LivePreviewApiTest,LivePreviewRuntimeTest,ModuleLayoutTest test
```

运行时测试包含真实 Node 转发进程、父进程强杀、最新脚本热更新和缺少 `@babel/parser` 的失败信号。Linux 测试不能代替 Windows 安装态验证。

## 目录

| 目录 | 内容 |
| --- | --- |
| `src/main/java/` | 按项目、工作流上下文、创作、渲染、产物、对话等职责组织；详见 [架构地图](ARCHITECTURE.md) |
| `src/main/resources/` | 默认配置与数据库结构 |
| `src/test/` | 服务端测试 |
| `remotion/` | 视频渲染工程和脚本 |
| `dsh-plugin/` | DSH 对话流桥接插件 |
| `docs/` | [专题说明与历史记录索引](docs/README.md) |

持久化接口与 SQLite 实现同放各模块的 `store/`，数据库 Mapper 在 `store/mapper/`。创作执行在 `creation/`，原始需求与工作稿在 `workflow/`；对外 API 路径保持不变。

`target/` 与 `remotion/` 中的 `.cache/`、`.remotion/` 都是已忽略的本机生成数据，不是可复用业务代码。不要将数据库、缓存或 `_wip/` 草稿当成源码迁移。

## 当前边界

当前已有 AI 修改 Remotion 工程并渲染的路径。参考视频自动分析、完整视觉审片及渲染失败后的自动修复仍需完善；工作流图的部分节点只是界面快照。资源进入上下文不代表模型一定使用了资源，需结合项目记录与实际视频验证。

当前代码归属见 [ARCHITECTURE.md](ARCHITECTURE.md)。旧阶段的能力说明与验收记录见 [文档索引](docs/README.md)，不要将历史报告视为本次测试结果。

跨模块里程碑与最新验证范围见 [项目进度](../PROGRESS.md)。下一步重点是可编辑工程的元素绑定、轨道恢复后台化和产物生命周期；继续拆目录不是独立的完成标准。
