# 后端架构与目录归属

## 局部试片（2026-12-31）

`remotion/review.mjs` 负责可选的项目内试片、文字测量和实验复制。`render-shared.mjs` 的 `reviewRange` 仅渲染选中帧段。正式渲染的暂存副本跳过 `qa/.fm-review/`，保留已有 QA 资料。

## 预渲染与缓存（2026-12-31）

`render/service/PreviewMaster` 生成和核对正式编码凭据，`creation/service/ProjectFilmRenderService` 负责快照、版本提交和回滚。`project/api/ProjectCacheController` 只接收项目 ID，`ArtifactMaintenance` 在项目锁和 `ManagedPaths` 保护下统计、清理。

## 全局 Bot 与析境工具会话（2026-12-31）

- `creation/api/BotSessionController` 提供消息、SSE、投票、停止和撤权。`creation/service/BotSessions` 管理回合身份、上下文与终态，`BotEvents` 发送快照。`BotToolGrants` 通过 `project/store/LocalStateStore` 持久化工具授权。
- `BotTextEditor.runTools` 复用 `harness/client/NativeHarnesses` 的隔离执行与 `BotToolAdapter`。`BotSessionTools` 实现 `CodexTurnTools`，复用 `ToolPermissions` 和 `creation/store/PendingApprovalStore`。DSH 采用无工具模型桥。见[决策](../docs/decisions/2026-12-30-Bot工具会话与审批边界.md)。
- `BotSessionTools` 按工具字段调用 `common/LocalPrivacy` 校验参数。`BotToolAdapter` 负责受限会话的整条响应校验和一次格式纠偏。`BotSessions` 负责回合失败分类，分别生成用户提示和脱敏诊断。

## 环境源库（2026-12-30）

`project/api/EnvironmentSourceController` 处理宿主授权入口，`project/service/EnvironmentLibrary` 维护私有源和绑定，`EnvironmentChanges` 核对跟踪文件、重点路径及元数据，比较快照。`ProjectEnvironmentService` 负责有界核对、提取、索引与快照交换。`BotArchitecture` 投影挂载与刷新事实，并保留旧委托的只读查询。

## 环境勘景与透明回执（2026-12-29）

`project/service/ProjectEnvironmentService` 绑定私有授权、快照与抓拍，`EnvironmentSource` 处理限额和路径，`EnvironmentFacts` 生成事实文件。`creation/service/EnvironmentTools` 供父回合和析境共用。`BotArchitecture` 执行只读架构任务，`BotReceipt` 投影新旧账本，`common/LocalPrivacy` 处理宿主信息。抓拍桥在 `remotion/env-live-capture.mjs`。

## 2026-12-29 · 产物与项目统计

`common.ManagedPaths` 校验项目和数据目录下的受管路径。`render.service.RenderScratch` 管理本次渲染的私有副本，`project.service.ArtifactMaintenance` 对照 SQLite 检查恢复标记及超时暂存文件。`project.domain.ProjectMediaSummary` 由 `creation.service.CurrentMediaSummary` 实现，复用审片及轨道校验，保持项目模块单向依赖。

## 工作台权限（2026-12-29）

harness/domain/PermissionMode 定义线上的档位。harness/client/ToolPermissions 在各协议适配器内检查结构化操作，用 ApprovalHandler 请求表决。creation/store/PendingApprovalStore 实现该接口并绑定 ActiveProcessRegistry 的取消通知。creation/api/CreationController 提交表决，ApprovalInboxController 提供跨项目定位。harness 不依赖 creation。

## 长片制作（2026-12-28）

创作模块的 StillsBudgetController 只扣减活跃轮次额度。SourceDraftService 和 SourceTargetService 负责轮次释放。PreviewRenderController、PreviewRenderService 属于 render，复用 ProjectFilmRenderer 与项目操作锁，缓存不写版本。场景仓储在工作稿写回后更新阶段，正式 MP4 与版本快照在同一事务提交。

- 出片前的字幕边界检查由 `BotCaptionReflow` 整理引用轨与句子，`ProjectFilmRenderer.inspectCaptionBounds` 在隔离目录中调用 Remotion。`remotion/timeline.mjs` 在 Chromium 每帧测量匹配的文字范围，返回句子序号与越界帧区间。

- 工作流的项目摘要和模板提炼由 `creation/api/ProductionController` 路由到 `creation/service/ProductionService`。服务读取既有任务与版本记录。辅助技能由 `BotRegistry` 记录成员挂载，`BotHelpers` 在派单前复核版本和来源。

本文件描述当前代码组织，更新于 2026-11-20。整体进度和验证范围见 [PROGRESS.md](../PROGRESS.md)，专题与历史记录见 [docs/README.md](docs/README.md)。

完整的运行链路、接口/数据地图、并发边界与缺口见 [SYSTEM_MAP.md](SYSTEM_MAP.md)；后续功能、优化、文档和测试的开发方法见 [DEVELOPMENT.md](DEVELOPMENT.md)。本页继续维护目录和职责约定，避免重复充当接口规范。

## 桌面能力（2026-12-27）

`asset/api/AsrModelController` 受桌面启动令牌保护。模型互斥和缓存归 `asset/service/SpeechTranscriber`，入库事务提交后由 `ImportSpeechQueue` 预热。创作模块只读取可用摘录。首轮策略归 `ProjectCreationService`，编码策略归 `remotion/render-shared.mjs`。

## 运行边界

- 成员目录由 BotRegistry 在启动或首次读取时补齐。BotCopyContext 只投影受控快照字段，BotTextEditor 负责只读文稿执行，BotTrial 接受无项目的样本调用。任务阶段与计时进入持久快照，流式尾段仅经 BotEvents 发送。
- `BotMemberController` 通过 `BotRegistry` 将跨项目成员定义保存到 `bot_definitions` 的独立命名空间，旧项目成员继续按项目读取。轨道授权和已关闭的任务分别存放于 `project_bot_bindings` 的不同命名空间，任务候选仍归 `bot_tasks`。析木负责技能解读，工程派单能力清单保持五种。
- 工作台的工程委托在 `BotTurn` 回合锁内校验工具键。`BotProjectTasks` 在核对用户意图、工作稿及续答来源后，只在本回合已创建的工程任务中查重。不同键可以指向同一任务，停止、取回和采用沿用同一任务编号。
- 原生引擎的模型目录和速度选项由 `NativeHarnesses` 探测，经 `HarnessService.ModelEntry` 原样传给控制器。工作台创作请求把运行模式与模型一起传递，`CreationJobs` 保留请求选择用于重试。Codex 按轮指定服务等级，Claude 按运行模式隔离热进程。

- 精确元素由 `CreateRequest.SourceNote` 配对要求与 JSX，`SourceTargetService` 负责按文件检测冲突并重新解析候选。单处与多处共用副本、写锁、快照和取消检查。

- `CreationScope` 的多条批注可含画面区域。按原始帧的几何和时间检查每个子范围。`CreateRequest` 限制参考图和范围的组合，图片仍经现有创作作业的单图通道传递。精确源码修改仍由 `SourceTargetService` 单独执行。

- 多条轨道批注由 `CreationScope.Annotation` 表达指令与范围的对应关系。外层范围负责数量、同源、基线与去重检查。单条时间和片段约束复用已有校验。批注共同使用一个创作作业、工作稿基线和重试标识。

- 多轨修改沿用创作作业。由 `creation.domain.CreationScope` 校验片段范围，`ProjectCreationService` 复核工作稿与成片身份，`VideoTimeline` 读取出片清单。`remotion/timeline.mjs` 从真实序列提取轨道，工作台不另存一份可编辑轨道表。渲染与预览共用 `remotion/sequence-window.mjs`，在内存打包时补充序列声明时长。`remotion/clip-path.mjs` 供清单与工作台共用，处理重名路径和名称长度。
2026-11-28增量：`common.SkillRuntimeEnvironment`读取显式本机工具配置（不读取技能提供的任意命令），由`InstalledToolProbe`与`harness.client.LocalApiUrl`复用。`skill`负责条件核对及候选副本资源复制；`render`保留独立Remotion运行时，不将原生构建库误作平台渲染库。



后端是 Java 21 / Spring Boot 模块化单体，使用 SQLite，默认监听 `127.0.0.1:8080`，API 前缀为 `/api`。Java 负责业务编排与持久化，Node.js / Remotion 负责渲染，DSH 和本机原生引擎负责模型执行。

目录重构不更改 HTTP 路径、JSON 字段、数据库表、项目目录或配置名称。`/api/projects/{projectId}/workflow/*` 是已公开的路由，按职责由 `workflow.api` 和 `creation.api` 分别处理。

## 根目录

```text
backend/
├── src/main/java/com/fengmotion/server/   按业务职责划分的 Java 模块
├── src/main/resources/                  配置、建表 SQL、打进 JAR 的模型桥接资源
├── src/test/java/                       与生产包对应的单元和接口测试
├── src/test/                            Node.js 桥接插件测试
├── remotion/                            两类渲染入口及共用实现
├── dsh-plugin/                          独立于 JAR 的实时流桥接插件
├── docs/                                当前说明与历史记录索引
├── pom.xml
├── README.md
└── ARCHITECTURE.md
```

`target/`、`remotion/.cache/`、`remotion/.remotion/` 是已忽略的本机生成数据；它们不属于源码。`_wip/` 是已忽略的本机草稿目录，不参与编译或打包。本次不删除这些内容，也不改变桌面打包脚本引用的运行时目录。

## 业务模块

素材只读浏览由 asset/service/AssetLibraryService 协调。asset/store/AssetLibraryReader 负责带分页的 SQLite 查询和独立分类统计，asset/api/AssetResponses 按页装配引用。详见[素材分页决策](../docs/decisions/2026-12-23-素材库按页浏览.md)。

| 包 | 当前职责 | 关键入口 |
|---|---|---|
| `project` | 项目元数据、目录、工程配置、源码指纹、快照与恢复、同项目互斥 | `ProjectService`、`ProjectFilmConfig`、`ProjectSourceSnapshots`、`SceneVersionService` |
| `workflow` | 原始需求、纠正、工作稿和 Prompt-first 上下文 | `WorkflowProjectController`、`WorkflowProjectService`、`WorkflowDraftService` |
| `creation` | 异步创作请求、Agent 修改源码、资源上下文、参考检索、渲染与版本提交的编排 | `CreationController`、`CreationJobController`、`CreateAgentRunner`、`CreationReferenceService`、`ProjectCreationService`、`ProjectFilmRenderService`、`SceneElementEditService`、`CreationJobs` |
| `render` | Remotion 子进程适配、超时、进程清理、渲染输入输出 | `ProjectFilmRenderer`、`RemotionRenderer` |
| `artifact` | 项目产物读取、下载与路径边界 | `ArtifactController` |
| `task` | 原有场景数据修改/渲染任务、事件、取消和恢复 | `TaskService`、`ModifyTaskRunner`、`RenderTaskRunner` |
| `chat` | 会话、消息、回复生命周期、阶段流与会话归属 | `ChatTurns`、`ChatStreamService`、`CreationSessionBridge` |
| `harness` | 执行引擎、模型目录、SDK、原生及 ACP 进程适配 | `HarnessEngine`、`HarnessService`、`DshProfileDefaults`、`DshSdkSession`、`NativeHarnesses`、`AcpHarnesses`、`AcpSession` |
| `skill` | Skill 包导入、静态清单、文件引用和依赖识别 | `SkillPackageService`、`SkillInventoryScanner` |
| `preset` | Skill 映射、职责校验、预设生命周期及项目落地 | `WorkflowPresetService`、`PresetApplyService` |
| `asset` | 本机素材、导入去重、元数据缩略图、引用保护与文件夹 | `AssetService`、`AssetImportService`、`AssetMediaTypes`、`AssetFolderService` |
| `reference` | 参考视频、片段、集合与偏好 | `ReferenceVideoService` |
| `fx` | 特效技法、来源导入和能力候选 | `FxTechniqueService`、`FxCapabilityImporter` |
| `retrieval` | 语义索引、语料和召回结果 | `SemanticIndex`、`RetrievalCorpus` |
| `upload` | 会话附件的临时上传与读取 | `UploadService` |
| `system` | 健康与真实能力声明 | `SystemController` |
| `common` / `config` | 通用错误、分页、Spring 配置及数据库兼容迁移 | `ApiExceptionHandler`、`DatabaseMigration` |

`workspace` 的空占位包已经移除。原 `catalog` 的产物和渲染职责分别归入 `artifact`、`render`，不保留转发包。

## 包内分层

- `api`：HTTP 路由、参数和响应映射。请求类型有多个调用方时放在独立 `domain` 类型中，服务不依赖 Controller 的内部 record。
- `domain`：业务数据、约束和模块协作接口。
- `service`：用例、生命周期与跨能力编排。
- `store`：持久化接口和具体实现。同一包中保留 `XxxRepository` 与 `SqliteXxxRepository`，不再为单一实现加一层 `impl`。
- `store/mapper`：MyBatis SQL 与数据库行映射。
- `client`：外部进程、模型、网络和协议适配。没有实际需要时不强行创建所有层。

持久化混用 MyBatis / MyBatis-Plus 和 JDBC。`SqliteProjectSceneRepository`、`SqliteProjectPurgeRepository`、`CreationTaskStore`、`LocalStateStore`、语义索引和语义建议等仍直接使用 JDBC；`CreationStateStore` 保存项目内最近创作状态文件。建表也分布在 schema.sql、DatabaseMigration 和 LocalStateStore 初始化中，详见体系地图。目录迁移不顺便替换持久化技术。

## 协作边界

- `BotAssetRepair` 只扫描副本里的工程脚本与 public 图片，按本轮画面附件、用户指定路径或原件指纹核对输入。校验解码、大小与指纹后补回缺失位置。

- 工程委托由 `BotTurn` 绑定已校验的工作台会话，按每次派单捕获基线，`BotProjectTasks` 管理候选、持久状态与试渲。小字由 `BotCaptionReflow` 校验字幕与断点。小帧由 `BotAssetRepair` 核对素材授权与原图。白白经 `BotRenderRepair` 调用 `remotion/inspect-bot-compositions.mjs` 静态分析注册入口和合成，试渲使用既有工程渲染器。`BotTaskController` 提供项目派单、查询、停止、采用、缩略图与成员规则接口。父作业内采用共享父回合检查点，独立采用单独建立检查点。
- `BotRegistry` 负责成员、轨道与授权模式，`BotEvents` 合并变更并发送 SSE 快照。`BotTextEditor` 提供独立文本调用，`BotReview` 生成缩略图，`BotPatch` 核验文件范围并在新工作稿副本上合入。`LocalStateStore` 管理项目专表，项目清理同步删除三类记录。

- 工作台派遣的入口在 `creation.service.SourceDraftService` 和 `SourceTargetService`，`BotToolAdapter` 将受限 JSON 调用交给同一回合。每个允许派遣的父作业拥有一个 `BotTurn`，负责能力发现、任务键、状态和结果。内置 `SubtitleLineReport` 在独立虚拟线程执行字数核查。报告写在项目 `.fengmotion/bot-reports/`，与工作稿和渲染产物隔离。
- `harness.client.CodexTurnTools` 隔离原生工具协议。`NativeHarnesses` 只在本轮持有回调时处理调用，按线程和回合校验并沿用父作业的取消与活动流。热进程不保存任务权限。

1. `workflow` 只保留需求与工作稿，不拥有执行队列、渲染器或版本恢复。
2. 创作服务依赖 `CreationSessionAccess`，由 `chat.service.CreationSessionBridge` 实现会话/消息校验及幂等回复写入；创作模块不直接访问聊天仓储。
3. 工作稿通过 `ProjectCreationActivity` 查询是否有排队或执行中的创作，接口由创作队列实现，不依赖队列具体类。
4. 工程指纹由 `project.service.ProjectSourceFingerprint` 计算，快照和版本恢复不依赖 Agent 实现。
5. 预设专用的校验错误处理放在 `preset.api`，通用错误处理不反向依赖业务模块。
6. 业务包依赖应保持无环。`ModuleLayoutTest` 检查源码包路径、禁用旧 `store.impl` 层，并检测业务包引用环。

## 两种渲染与两种任务

视频轨道按产物保存在视频旁的隐藏文件 `.<视频文件名>.sequences.json`，由 `render.service.VideoTimeline` 做结构、路径、视频 SHA-256 校验与原子写入。两种渲染路径均在登记视频前保存清单，取消或丢弃产物时同时清理；清单不再依赖项目根目录的同名文件。

`creation.service.ProjectTimelineService` 提供 `GET /api/projects/{projectId}/timeline?path=...` 与 `POST /api/projects/{projectId}/timeline/recover`。恢复只读对应历史版本：源码片核对快照指纹后逐帧采集，场景片按旧版渲染的帧舍入规则重建，再通过 ffprobe 核对视频帧率、时长与帧数。恢复不重渲视频、不改工程或数据库版本。没有可靠来源的外部视频仅显示成片轨；采集不完整或超限时保留成片后备轨，禁止把它当精确片段修改目标。

轨道恢复经 `ProjectSceneRepository.findLatestVersionByArtifact` 查询项目与产物路径对应的最新快照，SQL 使用 `ORDER BY version DESC LIMIT 1`。历史列表接口保持不变；恢复路径不再加载并解析整个项目的历史 JSON。

`RemotionRenderer` 调用 `remotion/render.mjs`，处理已有场景数据；`ProjectFilmRenderer` 调用 `remotion/render-project.mjs`，处理项目源码入口。两者共享 `render-shared.mjs`，目前仍有调用方，不能作为重复实现删除。

实时预览也归入 `render`：`LivePreviewController` 提供启动/查询/停止接口，`LivePreviewService` 管理每项目会话、并发启动复用、三个就绪预览和单个临时启动名额、空闲回收；`LivePreviewLauncher` 解析共享运行时与日志路径；`LivePreviewProcess` 处理首行就绪信号、HTTP 健康检查与进程树终止。启动握手、HTTP 检查及停止等待都在共享状态锁外进行，启动中的失败只由启动流程解析；新预览就绪后才淘汰旧的。预览依赖项目配置但不提交工程版本、不阻塞 Agent 创作。协议见 [live-preview.md](../frontend/docs/contracts/live-preview.md)。

`task` 保留场景修改和渲染任务，`creation` 保留自由源码创作请求。两者有不同的请求、事件和恢复语义，本次只整理归属，不合并状态机或改写历史记录。

`ProjectCreationService` 编排工程修改、任务幂等、项目互斥和创作状态；`ProjectFilmRenderService` 专门负责工程配置校验、源码快照、Remotion 执行、版本快照提交、冲突产物清理与源码文件列表。两者共用原来的项目版本与渲染服务，不改变 `/film` 的响应契约。

`CreateAgentRunner` 负责创作准备、Agent 会话、源码改动判定和进度；`CreationReferenceService` 承担检索候选选择、检索状态解释和 `retrieval-log.md` 追加。检索失败与字面匹配降级的提示、检索日志格式和写入位置保持不变。

`asset.service.AssetService` 负责用户记录、审核/授权约束、引用检查、删除及查询；`AssetImportService` 负责流式复制、哈希去重、文件修复和元数据/缩略图落盘；`AssetMediaTypes` 集中 MIME、扩展名与媒体类型判断。`AssetService` 的导入入口和结果 DTO 保持兼容；独立的导入服务承接数据库事务，不改素材表或文件目录格式。

`render.service.ProjectFilmRenderer` 读取渲染进程的帧数和进度，执行总时限、停滞与取消检查。`creation.service.ProjectFilmRenderService` 将进度回传给 `SourceRenderJobs`，后者仅在运行期间向工作台提供可选百分比。重启后仍按版本凭据确认最终结果。详见[工作台任务恢复与出片进度](../docs/decisions/2026-12-26-工作台任务恢复与出片进度.md)。

## 聊天回复与 DSH 事件流

工作台源码编辑新增：`project.service.ProjectWorktreeService` 按工作区和当前版本指纹返回 dirty 状态；`creation.service.SourceRenderJobs` 持久化显式出片请求，调用 `ProjectFilmRenderService.renderGuarded` 冻结并复核源码快照；版本中的请求凭据用于回执恢复。`SourceTargetService` 通过 `render.service.SourceTargetInspector` 的共享 Babel 解析器定位 JSX，运行副本并校验写回范围。`SourceWriteGuard` 与预览服务的同协议锁协调短期写入。类型和错误见 [工作台源码契约](../frontend/docs/contracts/workbench-source.md)。

`chat.service.ChatStreamService` 保留一轮回复的编排：引擎和模型选择、会话续接、执行中进程登记、停止、失败收尾与自动渲染。流式输出和保存由同包内的组件承担：

| 组件 | 职责 |
|---|---|
| `ChatReplyListener` | 把引擎事件归集成回复正文、工具记录、推理时间线、任务清单、用量与交付文件 |
| `ChatSseWriter` | 保持 SSE 事件名称和 JSON 字段，写帧并刷新当前请求的响应缓冲 |
| `ChatReplyStore` | 在事务内获取写锁、追加回复并刷新会话时间；空附加字段仍存为 `null` |
| `ChatTurnTiming` | 记录启动、握手、首个正文增量和整轮耗时 |

`harness.client.DshSdkSession` 保留原有公开构造方法、`initialize`、`resume`、`prompt` 及嵌套的 `Listener`、`Outcome`、`InlineImage` 类型；调用方不需要迁移。内部按协议职责拆分：

| 组件 | 职责 |
|---|---|
| `DshRpcTransport` | JSON-RPC 请求与回执匹配、交错通知缓存、插件增量队列；不接管进程关闭 |
| `DshTurnReader` | 单轮读取循环、心跳、前台截止交接、硬超时和 idle 前的增量排空 |
| `DshTurnEvents` | 会话过滤、协议与插件事件解释、推理去重、单轮结果累计 |

上下文分档累加器仍由 `DshSdkSession` 持有并跨轮复用；单轮事件状态随每次 `prompt` 新建。进程和输入输出流仍由 `DshProcess` 统一管理，回复结束由原编排方关闭进程。取消登记、后台收集、正文与工具的阶段顺序、历史回放字段及未完成回复的保存语义保持原样。

## 验证和后续边界

2026-11-23后端续轮新增边界组件：`ProjectSourceLayout`统一源码范围，`SourceEditSession`与恢复日志负责候选应用及异常保护；`ProjectContentService`读取已验证成片内容，`ProjectPosterController`位于render避免项目与渲染循环依赖。`PreviewLogSink`为常驻预览有界读取输出；`ProcessOutput`约束短命工具结果读取；`JsonInputConfig`限制隐式整数截断和重复JSON字段。`AssetFileCleanup`仅在删除事务提交后取得新写事务、复核共用者并清理文件，导入在内容复制/哈希之后取得相同数据库写入资格。最新范围和证据见持续台账，不能把这些组件视为完整审核/交付产品的替代品。

目录修改后运行 `mvn clean package`，以避免旧包编译产物造成重复 Bean；再用独立数据库做启动和路由检查。测试覆盖原有 API、会话归属、幂等、取消、草稿冲突、渲染超时及版本恢复，以及工程渲染的快照、提交与冲突清理、创作检索状态和证据日志；回执间通知不丢失、跨会话隔离、后台交接、推理去重、回复字段往返与事务回滚。

渲染缓存迁移、常驻引擎进程和统一任务运行时仍需单独设计与验收；本轮拆分不引入这些行为变化。

## 2026-12-26 工作流绑定与文档保护

`ProjectWorkflowBindingService` 在项目配置锁内检查预期旧绑定。`LocalStateController` 在项目操作准入范围内通过 `project.domain.WorkflowBindingReferenceGuard` 核对删除或迁移，`creation.service.ProjectWorkflowBindingDocumentGuard` 负责读取实际绑定。项目模块保持对创作模块的单向依赖边界。

## 2026-11-28 源技能工作流绑定与原生影片桥

`creation.service.ProjectWorkflowBindingService`/对应Controller保存独立项目默认来源凭据，检查已同步工作流定义和catalog；`SkillBrief`消费绑定，`ProjectSkillChoiceService`给UI回显。`SourceDraftService`通过ObjectProvider延迟核验绑定，避免CreationJobs装配环；无新package反向依赖。

`ProjectOperationLock.acquireIdleConfiguration`原子拒绝已接受的活动再取得配置锁，绑定/旧预设应用不抢排队出片锁；已有制作准入保持原路径。

`remotion/kit/v2/NativeFilm.tsx`及`native-page-bridge.ts`驱动隔离HTML/Canvas/DOM/GSAP页面，`native-adapter.mjs`保留源码和运行输出并生成明确profile的包装组件。正式渲染、源码快照和版本提交仍走既有Composition管线；`render-shared.mjs`的只读bundle服务仅对public资源开放CORS。第三方技能原文在用户导入包中，不把上游AGPL/BUSL代码合进平台kit。


## 通用技能与辅助检索（2026-11-28）

`skill/service/SkillSourceGuide` 只读取清单内的入口及相对链接 Markdown，为 Remotion 创作指南匹配来源位置，或为无工具文本模型提供带行号的原文。生成、保存和检查由 `SkillIntegrationService` 协调，工作流与制作作业仍由各自模块显式创建。

`skill/SkillIntegrationService`与Validator、DraftModel负责只读包旁的独立接入说明；模型只有文本整理权限。`creation/SkillStepProgress`和RuntimeService负责项目进度/技术检查，绑定固定说明修订。`retrieval/ImportedSkillCorpus`、SourceService与Configuration负责辅助技能语料和真实来源文本读取，`creation-tools/library.mjs`为所有创作引擎提供search/read/use。`common/InstalledToolProbe`只执行固定环境探针。依赖仍保持creation→skill/retrieval，skill通过事件通知retrieval，模块无环测试覆盖。

## 来源技能步骤执行（2026-11-28）

2026-12-26 更新。步骤台账的 `originalBrief` 通过 `StepContext` 传入制作作业。核实请求身份后，`SourceDraftService` 仅在缺少原文时复用 `WorkflowToolRunner.initPromptFirstProject`，随后打开候选副本。查询、跳过、版本冲突均不触发项目初始化。

`creation.skillworkflow`内API/domain/service负责固定接入步骤的运行记录、跳过与受控成果，仍属于creation域；作业执行复用CreationJobs，SourceDraftService在候选副本中带入StepInputs、核对StepWriteGuard并暂存本轮报告。步骤服务按真实作业终态登记，不以临时目录路径、mtime或旧视频推断完成。`allowedWrites`来自独立接入说明，源包仍只读。
