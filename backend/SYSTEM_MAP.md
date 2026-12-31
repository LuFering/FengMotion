# 后端体系地图

## 动作与字体试验（2026-12-31）

`ProjectDirectoryService` 提供可选入口，`remotion/review.mjs` 调用共享渲染器、FFmpeg 和 Chromium。`src/test/motion-kit.test.mjs` 覆盖局部渲染、实验隔离与缺失导出诊断。见[核验记录](docs/audits/2026-12-31-局部试片.md)。

## 创作恢复与交付（2026-12-31）

- `NativeHarnesses` 识别请求体超限，`AgentFailure` 映射错误，`SourceDraftService` 核对保稿结果。自检联系表沿用 `CreationProgressFrames`。
- `PreviewRenderService` 发布视频和可选凭据，`PreviewMaster` 核对正式快照与视频。项目缓存接口由 `ProjectCacheController` 和 `ArtifactMaintenance` 提供。

## Bot 会话（2026-12-31）

顶栏或 Bot 页 → `BotSessionController` → `BotSessions` → `BotTextEditor.runTools` → 原生动态工具或整条响应适配 → `BotSessionTools.invoke`。只读结果直接回传，其他操作经 `ToolPermissions` → `PendingApprovalStore` 等待投票。应用效果在同一通道认领和确认，环境操作在服务端核对私有授权后执行。SSE 复用 `BotEvents`，使用独立的会话作用域。

Codex 未确认工具隔离时终止。Claude 和 OpenCode 每次请求使用独立临时进程，DSH 使用无工具模型桥。受限适配器遇到混排指令时丢弃原文并请求一次重写，保留已完成的工具结果。回合失败时将分类提示写入 `error`，服务端按请求编号记录脱敏原因。

工作台过期提示 → 已授权的自动回合 → 项目、环境、指纹去重 → 写锁内复核 → 刷新 → 只读核对 → 灵动岛定位原回合。会话与绿灯分别写入私有 `bot-session`、`bot-tool-grant`，普通本机文档接口无法读写。详见[核验](docs/audits/2026-12-30-Bot工具会话与审批.md)。

## 全局环境源与析境（2026-12-30）

用户登记 → 私有 `environment-source-library` → 项目 `environment-grant` → 项目快照与事实索引。析境挂载只提交来源编号，刷新只解析本项目授权。删除来源先关闭总授权，再清理绑定。详见[决策](../docs/decisions/2026-12-30-环境源库与析境委派.md)。

## 环境授权与项目任务（2026-12-29）

环境控制器和工作台工具都根据项目与 `envId` 回查私有授权。详情见[环境契约](../frontend/docs/contracts/project-environment.md)。`BotTurn` 和直接委托均进入 `BotProjectTasks`。架构角色通过 `BotArchitecture` 执行，沿用 `BotEvents`、原项目存储与取消协议。析境只能整理环境文件与回执，指纹、候选采用和原始来源权限各自独立。

## 2026-12-29 · 桌面后端与产物

- Spring Boot 虚拟线程承接内嵌 Tomcat 与默认异步执行器。Hikari 保留 SQLite 每连接 10 秒等锁，空闲下限 1，最多 4 条连接。项目操作锁维持同项目排他。
- `ProcessOutput.redact` 由 `RedactingLayout` 和 `PreviewLogSink` 复用。`LivePreviewLauncher` 管理活跃路径和预览日志配额。
- `ManagedPaths` 检查项目与数据根。`RenderScratch` 为两个渲染器隔离临时目录。源码出片与元素编辑经 `ArtifactMaintenance.begin → SceneCommitVerifier → finish`，应用就绪时按项目核对未清标记。
- `ProjectQueryService → ProjectMediaSummary → CurrentMediaSummary` 按页关联当前历史版本和审片记录，经 `VideoTimeline` 聚合片段。见[摘要契约](../frontend/docs/contracts/project.md)与[核验记录](docs/audits/2026-12-29-后端运行时与产物.md)。

## 审批链路（2026-12-29）

CreateRequest 解析权限与只读意图。CreateAgentRunner 把本轮 ApprovalHandler 交给 NativeHarnesses 或 AcpSession。CreationProgressStore 将 PendingApprovalStore 的变化推送给同一会话的订阅者。审批接口不获取制作期间的项目操作锁。详见[决策记录](../docs/decisions/2026-12-28-工作台权限模式与实时审批.md)。

## 长片预览（2026-12-28）

工作台按源码指纹申请后台代理。ProjectOperationLock 让预热在创作、修改与正式出片时让位，PreviewRenderService 在发布缓存前复核指纹。创作工具通过本机内部接口扣减本轮额度。NativeHarnesses 的 retry 诊断经 CreationProgressStore 或 ChatReplyListener 实时送至订阅方。

### Bot 协作补充（2026-12-28）

成员目录、班底方案和只读试跑从 BotMemberController 进入 BotRegistry、BotTrial。BotTurn 按任务等待终态，BotProjectTasks 在派单快照中经 BotCopyContext 提取文稿事实，BotEvents 将可丢弃的预览与持久任务快照分开发送。工程改动仍由原 BotPatch 校验合入。

核对日期：**2026-11-23**。基于当前工作区源码、Controller、存储实现及本轮测试。持续核验见 [后端补齐台账](docs/audits/2026-11-23-backend-completion.md)，未接入的新产品能力另列。

[运行说明](README.md) · [目录架构](ARCHITECTURE.md) · [开发指南](DEVELOPMENT.md) · [本轮核对记录](docs/audits/2026-11-20-system-baseline.md) · [项目进度](../PROGRESS.md)

### 桌面能力补充（2026-12-27）

桌面单实例启动前复制校验素材库，成功后才指定 `fengmotion.asset.library-root`。随包后端通过桌面控制令牌接受模型管理。音视频入库经 AssetImportService → 提交后事件 → ImportSpeechQueue → SpeechTranscriber，串行写入逐字缓存。重启丢弃待处理队列，保留文件缓存。创作引用通过 ResourceContextBuilder 取摘录。配置和验证边界见[专项核验](docs/audits/2026-12-27-设置与本机能力.md)。

## 1. 系统定位

- 明确点名经 `BotTaskController` → `BotProjectTasks` → `CreationSessionAccess` 核对消息归属，使用现有隔离工作稿与候选交付管线。全局配置经 `BotMemberController` → `BotRegistry` → `BotEvents` 刷新已连接项目，解绑仅更新对应项目的名册。技能解读沿用 `SkillIntegrationController` 与 `SkillIntegrationService`，从请求读取析木选定的引擎与偏好。

- 工作台开启出片前审片后，白白以 `selection.beforeRender` 触发逐帧字幕检查。临时句表在渲染调用结束后清理，浏览器的句子序号由宿主映射回字幕轨。详见[量化验收](docs/audits/2026-12-28-工作台Bot协作.md)。

- 2026-12-26 多步技能从步骤页提交后，`SkillWorkflowService` 记录最初需求，`SourceDraftService` 在打开隔离副本前按需初始化项目。步骤完成登记产物，可渲染时由工作台单独提交出片。见[两步制作验收](docs/audits/2026-12-26-多步技能真实制作与渲染验收.md)。
- 工程派遣的同键重试由 BotTurn 处理。换键重试经 BotProjectTasks.start 核对授权、版本和指纹，再按有效输入与原问题在本回合复用任务。未确认的字幕选项不会各生成一条追问。重启后只从持久记录读取历史任务，不重放委托。

- 2026-12-28 工程委托经 BotProjectTasks → ProjectSourceSnapshots → RenderCheck → BotPatch 交付。重新合入经 SourceEditSession，写前由 SourceWriteGuard 复核。BotRegistry 与 BotEvents 共用项目范围。LocalStateStore 的 bot_tasks、bot_definitions、project_bot_bindings 按项目清理。见[工程派遣契约](../frontend/docs/contracts/bots-ui.md)。
- 2026-12-27 工作台改稿与只读讨论共用 `CreateRequest.engineSelection() → CreateAgentRunner → NativeHarnesses`。请求预检限定任务类型，原生适配器再按模型目录校验 `executionMode`。运行模式不修改项目路径、执行权限或全局引擎偏好。

- 2026-12-28 工作台改稿调用链为 SourceDraftService 或 SourceTargetService → CreateAgentRunner → NativeHarnesses 动态工具或 BotToolAdapter → BotTurn。精确目标仅交建议。字幕字数报告仍在回合内读取，见[派遣核验](docs/audits/2026-12-26-Bot派遣核验.md)。

- 2026-12-25 精确元素组由 `ProjectWorktreeService.State.sourceTargetBatch` 声明能力，经 `CreationJobs` 和 `ProjectCreationService` 复核后进入 `SourceTargetService`。一个作业内按原始顺序传递要求，按文件及源码顺序验证修改，整批写回。

- 2026-12-25 多区域与轨道批注复用创作作业。范围明细通过 `scope.items` 传入，参考图只在顶层 `previewImage` 中出现。成片区域按版本规格校验，实时区域按工作稿指纹与预览报告的时长校验。

- 2026-12-25 多条轨道批注走现有创作作业入口。`CreateRequest.validateOutputMode` 检查字段组合，`CreationScope` 校验范围并生成逐项说明，`ProjectCreationService.validateDraftRequest` 核对版本、工作稿指纹和每个成片片段清单。结果仍通过 `scope` 回显。

后端是 **Java 21 / Spring Boot 3.3.5 模块化单体**。一个 Java 服务对桌面提供 HTTP / SSE，管理 SQLite、项目文件和外部子进程。当前 Maven 版本为 0.1.2，主要依赖为 MyBatis-Plus 3.5.18、SQLite JDBC 3.45.1.0、Jackson 和 Lombok，见 [pom.xml](pom.xml)。

体系基线盘点：18 个一级包、284 个生产 Java 文件（含 package-info）、36 个 REST Controller、114 个方法级路由声明、25 张由源码创建的表、108 个 Java 测试类。以上数量是早前体系基线快照，不含后续实时预览增量。

实时预览增量：`render.api.LivePreviewController` 提供 `POST/GET/DELETE /api/projects/{id}/live-preview`；`LivePreviewService → LivePreviewLauncher → LivePreviewProcess` 管理当前工作稿预览 Node 进程。每项目复用一份请求、最多三份就绪预览，切换时允许单个临时启动进程，就绪后再淘汰旧预览。前端通过 POST 续期，闲置回收与后端退出会清理进程树；不访问场景版本仓储、不写源码。详情见 [实时预览契约](../frontend/docs/contracts/live-preview.md)。

```mermaid
flowchart LR
    UI[React / Electron] --> API[Spring HTTP / SSE]
    API --> Chat[chat 对话]
    API --> Creation[creation 源码创作]
    API --> Task[task 场景任务]
    API --> Libraries[素材 / 参考 / 技法 / Skill / 预设]
    Chat --> Creation
    Chat --> Harness[harness 引擎适配]
    Creation --> Harness
    Task --> Harness
    Creation --> Render[render 视频渲染]
    Task --> Render
    Harness --> Engines[DSH / Codex / Claude Code / OpenCode]
    Render --> Remotion[Node / Remotion / Chromium]
    API --> Stores[仓储与本地文档]
    Stores --> SQLite[(SQLite)]
    Creation --> Files[源码 / 快照 / 视频 / 轨道文件]
    Render --> Files
    Libraries --> Media[素材目录 / ffmpeg / ffprobe]
```

图表示主要业务流，不是完整 Java 依赖图。

### 启动顺序

1. Electron 的 [backend.ts](../desktop/electron/backend.ts) 定位 JRE/JAR、选择空闲端口，传入数据、渲染和媒体工具路径；日志写入桌面 userData 的 `backend.log`。
2. [FengMotionServerApplication](src/main/java/com/fengmotion/server/FengMotionServerApplication.java) 在 Spring 启动前用 [StartupDirectories](src/main/java/com/fengmotion/server/config/StartupDirectories.java) 创建数据与项目目录。
3. Spring 执行 [schema.sql](src/main/resources/schema.sql)，[DatabaseMigration](src/main/java/com/fengmotion/server/config/DatabaseMigration.java) 补旧库列、表和数据；`LocalStateStore` 另外创建 `local_documents`。
4. 启动逻辑还包括项目指引升级、技法导入、旧任务收尾和异步语义索引；启动不是纯只读操作。
5. 桌面等待 `/api/health`，通过 preload 把实际 API 地址传给前端；端口未必是 8080。

默认部署面向本机单人使用，没有全局 Spring Security 鉴权体系。CORS 不是认证或执行沙箱；模型工具和渲染源码依赖当前用户权限及外部引擎策略。

## 2. 模块职责和开发落点

| 模块 | 职责 | 主要入口 | 边界 |
|---|---|---|---|
| `project` | 项目、目录、归档/清除、工程版本、指纹、快照、互斥、本地文档 | `ProjectCreationCoordinator`、`SceneVersionService`、`ProjectSourceSnapshots`、`LocalStateStore` | 工程版本不等于工作流 revision |
| `workflow` | 原始需求、纠正、工作稿、Prompt-first 初始化 | `WorkflowProjectService`、`WorkflowDraftService`、`WorkflowToolRunner` | 不是通用节点图执行引擎 |
| `creation` | 源码创作请求、资源上下文、Agent、渲染编排、轨道恢复、版本化元素写回 | `CreationJobs`、`ProjectCreationService`、`CreateAgentRunner`、`ProjectFilmRenderService`、`ProjectTimelineService`、`SceneElementEditService` | 与 `task` 各有生命周期；元素写回只支持声明文字 |
| `render` | Remotion 子进程、超时、轨道保存和视频规格探测 | `ProjectFilmRenderer`、`RemotionRenderer`、`VideoTimeline`、`VideoTimelineProbe` | 渲染完成不自动等于工程版本提交 |
| `artifact` | 项目文件列表、上传、内容读取 | `ArtifactController` | 产物列表扫描文件系统，没有独立视频产物表 |
| `chat` | 会话/消息、幂等、回复流、停止、回复保存 | `ChatMessageService`、`ChatTurns`、`ChatStreamService`、`CreationSessionBridge` | 消息数据库与 SSE 内存帧不同 |
| `harness` | 引擎探测、模型目录、协议、独立文本模型调用 | `HarnessService`、`DshSdkSession`、`NativeHarnesses`、`DshDirectTextModel` | `HarnessEngine` 登记四个引擎。`DshProfileDefaults` 解析 SDK 本机路由，OpenCode 经 `AcpHarnesses → AcpSession`，Codex、Claude 保留各自协议 |
| `task` | 场景 JSON 渲染/修改、事件、取消和恢复 | `TaskRequestGuard`、`TaskService`、`RenderTaskRunner`、`ModifyTaskRunner`、`TaskRecovery` | 只支持已实现的 kind/scope |
| `asset` | 素材导入、哈希去重、分片上传、文件夹、引用保护、缩略图 | `AssetService`、`AssetImportService`、`AssetStorage`、`UploadSessionService` | 素材副本不同于项目产物 |
| `reference` | 参考片、人工切段、观察/推断、集合、偏好 | `ReferenceVideoService`、`ReferenceCollectionService` | 自动分析接口明确返回不可用 |
| `fx` | 特效目录、来源扫描、GitHub 导入、语义建议、用户状态 | `FxTechniqueService`、`FxCapabilityImporter`、`SemanticSuggestionService` | 技法条目不是已执行的组件 |
| `retrieval` | 文本收集、向量索引、语义/字面检索 | `RetrievalCorpus`、`SemanticIndex`、`EmbeddingProvider` | 字面降级不是语义命中或视频理解 |
| `skill` | 下载、受限解压、静态清单、来源与引用分析 | `SkillPackageService`、`SkillArchiveExtractor`、`SkillInventoryScanner` | 导入不执行包内脚本 |
| `preset` | 映射草稿、职责校验、启用/归档、项目落地 | `WorkflowPresetService`、`PresetMappingValidator`、`MappingResponsibilities`、`PresetApplyService` | 校验通过不证明全部语义正确 |
| `upload` | 对话附件验证、保存、解析 | `UploadService` | 与素材库上传不同 |
| `system` | 健康和能力声明 | `SystemController` | health 不是完整链路就绪证明 |
| `common` | 业务异常、错误映射、分页 | `ApiException`、`ApiExceptionHandler` | 不承载业务任务状态 |
| `config` | 启动目录、数据库兼容、CORS、静态资源 | `StartupDirectories`、`DatabaseMigration`、`WebConfig` | 需核对配置的实际调用点 |

### 依赖方向

`creation` 直接依赖资源域、`harness`、`project`、`render`、`retrieval`、`workflow`；`chat` 依赖 `creation`；`task` 依赖 `chat`、`harness`、`project`、`render`；`preset` 依赖 `creation`、`harness`、`project`、`skill`、`workflow`。

两个已有协作接口防止反向引用：

- [CreationSessionAccess](src/main/java/com/fengmotion/server/creation/domain/CreationSessionAccess.java) 由 `chat.service.CreationSessionBridge` 实现，创作通过接口校验会话归属并保存回复。
- [ProjectCreationActivity](src/main/java/com/fengmotion/server/project/domain/ProjectCreationActivity.java) 由 `CreationJobs` 实现，工作稿查询项目活动时无需引用创作实现。

包内 `api / domain / service / store / client` 是组织约定，不要求每个模块凑齐所有层。`retrieval` 仍扁平，`artifact` 文件逻辑在 Controller，`fx` 语义建议仓储位于 `service/semantic`。不能因文档写了分层就认为实现已全部分层。模块无环由 [ModuleLayoutTest](src/test/java/com/fengmotion/server/architecture/ModuleLayoutTest.java) 检查。

## 3. 六条主要链路

### 3.1 对话：消息先保存，回复独立运行

```mermaid
sequenceDiagram
    participant UI as 前端
    participant API as 消息/流接口
    participant Turns as ChatTurns
    participant Stream as ChatStreamService
    participant Engine as 引擎子进程
    participant Store as 消息仓储
    UI->>API: POST messages + Idempotency-Key
    API->>Store: 保存用户消息
    UI->>API: GET stream
    API->>Turns: open(sessionId, messageKey, mode)
    Turns->>Stream: 独立线程执行
    Stream->>Engine: 初始化 / 续接 / prompt
    Engine-->>Stream: 正文、工具、推理、用量
    Stream-->>Turns: SSE 帧缓冲
    Turns-->>UI: id + 帧 / 心跳
    Stream->>Store: 保存助手回复
    Stream-->>Turns: completed
    Stream->>Stream: 工程变化则尝试自动渲染
    Stream-->>Turns: 渲染结果 / end
```

- `START / ATTACH / RERUN` 区分新执行、仅订阅和明确重跑；`Last-Event-ID` 补发内存轮次中的帧。
- 断开 SSE 不等于停止 Agent；停止走会话 `/stop`，关闭登记的引擎进程。
- 每会话仅保留最近一轮帧缓冲；最终消息存 SQLite。重启后缓冲丢失，ATTACH 不自动重跑。
- DSH 经 `DshRpcTransport → DshTurnReader → DshTurnEvents`；`ChatReplyListener` 汇总，`ChatReplyStore` 在事务中取写锁、追加消息并更新会话。
- DSH 可续接外部持久会话；原生引擎使用各自协议和历史上下文，不能假定其续接语义相同。
- `ChatTurnRender` 比较源码指纹并尝试出片；助手 completed 不等于视频已渲染完成。
- `DshNarration` / 项目 `AGENTS.md` 约束按阶段说正文，不能把工具记录伪装成模型叙述。

源码：[ChatStreamController](src/main/java/com/fengmotion/server/chat/api/ChatStreamController.java)、[ChatTurns](src/main/java/com/fengmotion/server/chat/service/ChatTurns.java)、[ChatStreamService](src/main/java/com/fengmotion/server/chat/service/ChatStreamService.java)。Controller 注释中“不发 delta”“只校验 Last-Event-ID”已落后于实现，以方法和测试为准。

### 3.2 源码创作：请求 → Agent → 快照 → 渲染 → 版本

主要异步入口 `POST /projects/{projectId}/creation-jobs` 返回 202；`POST /workflow/create` 是仍保留的同步入口，两者进入 `ProjectCreationService`。

1. `CreationJobs` 校验请求身份及项目/会话/用户消息归属，保存 `local_documents[creation-request]`，再进入线程池。
2. `ProjectCreationService` 获取项目锁，检查 requestId 指纹、baseVersion 和截图，再追加纠正；完成的相同请求返回已有结果，身份复用于不同输入则拒绝。
3. `ResourceContextBuilder` 将资源 ID 转为路径/范围/用途；`CreateAgentRunner` 读取需求、纠正、Skill 指引，检索参考并调用引擎。
4. 资源沿用仅限同会话；省略引用与显式 `[]` 不同。源码指纹未变返回 `awaiting_info`，它只证明未改工程，不能断言模型在追问。
5. 工程变化后，`ProjectFilmRenderService` 捕获快照，从快照读取配置并渲染，再写视频旁的轨道清单。
6. `commitWithSnapshot` 按期望版本更新当前场景和历史；冲突清理本次未提交的视频与轨道。
7. 保存结果、助手回复和资源证据；回复写回失败可重试同步。`usageVerified=false` 不能被解释成已采用资源。

后端不通用执行前端节点图。图编排见 [workflowExecution.ts](../frontend/src/features/workflow/services/workflowExecution.ts)，图/版本/运行记录由本地文档服务保存，制作节点调用上述入口。

### 3.3 场景任务

`POST /projects/{projectId}/tasks → TaskRequestGuard → TaskService → RenderTaskRunner / ModifyTaskRunner`。

- `render` 接受 `film.scenes`，输出视频与轨道；单纯渲染任务不自动提交场景版本。
- `modify` 读取服务端当前 film，由 `ModelModifyPlanner` 生成方案、`ModifyPlanApplier` 校验；渲染后条件提交版本。
- 当前只支持 render / modify；修改范围 project / scene 已实现，selection 显式拒绝，不静默改成全片。
- 修改冲突保留并登记视频及轨道，但不成为当前版本；取消路径清理已渲染却不再需要的产物。
- 任务/事件成对持久化，事件 SSE 按数据库 seq 补发；`TaskRecovery` 收尾能确认 owner 已退出的遗留任务，不自动重执行。

### 3.4 轨道与历史恢复

- `GET /timeline?path=...` 检查路径、结构、artifactPath 和视频 SHA-256。
- `POST /timeline/recover` 同步执行，项目锁内查询目标视频最新匹配版本；源码片核对快照并逐帧采集，场景片按原规则重建，再用 ffprobe 核对规格。
- 不可靠、超限或不完整清单不能开放精确片段修改；清单仅描述时间，不含元素命中或属性回写协议。
- `SceneVersionService.restore` 恢复工程并新增版本；源码恢复有备份/暂存和提交失败还原，但没有跨文件系统与 SQLite 的统一原子事务，强杀中断仍需恢复方案。
- `SceneEditMetadataService` 按指定版本校验源码快照并读取 `src/editable-elements.json`，当前只接受 `text`。无可用声明返回原因，不启动渲染或写工程；声明不证明实际画面几何。
- `SceneElementEditService` 在项目锁内从独立源码快照渲染，只修改 `properties.text`。渲染和工作区基线复核通过后同步声明并提交 `element_edit` 版本；旧快照和旧视频保持原样，提交失败回滚本次声明修改并清理新产物。见 [元素声明契约](../frontend/docs/contracts/scene-edit-metadata.md)。

### 3.5 Skill → 预设 → 项目

`GitHub archive → SkillArchiveExtractor → SkillInventoryScanner → skill_packages`；导入只做受限解压与静态分析。

`POST mappings → PresetMappingPrompt → DshPresetMappingModel / DshDirectTextModel → PresetMappingValidator → workflow_presets[draft]`。

映射调用不创建工具型 Agent。生成、编辑、启用均校验结构/职责；状态 draft → active → archived，来源绑定 commit。`PresetApplyService` 获取项目锁、检查在途创作，把指引与候选源码落入项目，保护用户已修改的工作稿。详见 [Skill 契约](../frontend/docs/contracts/skill-package.md)、[预设契约](../frontend/docs/contracts/workflow-preset.md)。

2026-12-26 导入清单的「生成工作流」调用 `SkillIntegrationController.generate`。服务读取当前修订，优先复用已有说明，再按包内声明、`SkillSourceGuide` 或文本模型整理，写入草稿并检查。前端只用已就绪的视频步骤创建固定版本的工作流。项目绑定与实际制作独立提交。

2026-11-28 增量：源Skill可直接创建工作流并通过`/projects/{id}/workflow-binding`明确绑定；请求省略skill时严格使用绑定来源，单轮覆盖不改默认。读取/制作均校验workflow仍存在且归属本项目，失效明确拒绝。原生HTML页面通过kit v2 NativeFilm保留Canvas/DOM/GSAP，并由既有渲染/快照/版本链提交；详细接口见[技能契约§11](../frontend/docs/contracts/skills.md)。

### 3.6 素材、参考、技法与检索

普通浏览从 GET /api/assets?view=library 进入 AssetLibraryService，AssetLibraryReader 先按范围统计分面再取页内 ID。AssetService.lookup 与 ResourceRefService.forAssets 在同一事务内按页合并。GET /api/assets/organization 供展开分类时使用。旧列表仍按游标响应。

- `asset` 将原文件复制入素材库，按哈希去重，ffmpeg/ffprobe 生成缩略图与元数据；引用关系约束删除。
- `reference` 复用素材，维护切段、观察/推断和偏好；自动 `/analyze` 返回不可用。
- `fx` 按来源适配器扫描技法/组件，记录来源和许可；模型语义建议必须对应真实候选。
- `retrieval` 在 SQLite 保存文本与向量，应用内算相似度；HTTP 200 仍需读取 status/degraded/usable。字面降级需要可用索引原文。
- `upload` 管对话附件；`asset/uploads` 管素材分片。分片会话元数据在内存、文件在磁盘，不能承诺服务重启后续传。

### 3.7 实时工作稿与确认出片

`ProjectFilmRenderer` 从渲染进程的 stderr 读取进度。经 `ProjectFilmRenderService` 传回 `SourceRenderJobs` 的运行中任务，查询返回 `progressPercent`。进度只在内存中保存，重启后仍以版本提交凭据和原作业记录恢复终态。创作与出片均按项目、请求和状态记日志。

`GET /source/state` 读取当前工程指纹及已提交成片基线。实时工作台的 `creation-jobs` 请求携带 `outputMode: draft`；成功修改为 `edited`，不调用渲染器。选中元素时通过 `POST /source/target` 解析实际 JSX，并在制作请求中携带源码原文和文件指纹；精准 Agent 候选只允许修改目标 JSX，在副本验证后使用短期跨进程锁写回。

确认出片通过 `POST /render-jobs` 受理，要求 `requestId`、`baseVersion` 和 `sourceHash`。后台冻结和复核快照，渲染期间后续修改继续留在工作稿。成片与轨道条件提交为新版本；请求重试、取消和服务重启的语义见 [workbench-source.md](../frontend/docs/contracts/workbench-source.md)。

2026-11-23 续轮统一工作稿、旧制作、镜头首次制作及项目聊天的候选副本写回；精准JSX和旧文字接口也使用带恢复日志的写回。新增 `/source/frame`、`/source/recovery` 和版本只读实时预览，详见 [源码工具契约](../frontend/docs/contracts/backend-source-tools.md)。普通与镜头装配工程均可实时预览，装配入口由共享脚本在内存生成。

### 3.8 当前内容与封面

`ProjectContentService`（creation）把当前版本对应的已验证视频轨道转成毫秒制Timeline；`/timeline`不带path走当前内容，带path保留原轨道接口。读取不自动恢复清单或渲染。`ProjectPosterController`迁至render.api，HTTP路径不变；按视频SHA-256缓存、临时抽帧发布、ETag重验证及项目活动准入保护。项目列表/详情的时长与画布独立从数据库当前版本批量读取，不扫描全片。

`VersionReviewService`只读查询版本级本地审阅历史（内部`version-review`命名空间，经`GET /projects/{projectId}/scene/versions/{version}/reviews`）；无记录返回`unreviewed`，视频变更返回`stale`，新版不继承。

## 4. 当前接口索引

以下均以 `/api` 为前缀，覆盖当前 Controller 路由族。请求字段以链接源码为准，前端契约可能包含尚未实现的设计。

| 路由族 | 方法 / 动作 | 源码 |
|---|---|---|
| `/health`、`/capabilities` | GET | [system/api](src/main/java/com/fengmotion/server/system/api) |
| `/harnesses`、`/{harnessId}/models`、`/{harnessId}/options` | 列表和目录 GET，支持单项重测，ACP 模型参数用 POST | [harness/api](src/main/java/com/fengmotion/server/harness/api) |
| `/projects`、`/{id}` | POST / GET / PATCH / DELETE；删除含归档与 purge | [ProjectController](src/main/java/com/fengmotion/server/project/api/ProjectController.java) |
| `/projects/{projectId}/scene`、`/scene/versions` | GET 当前/历史；GET `/versions/{version}`；POST `/versions/{version}/restore` | [project/api](src/main/java/com/fengmotion/server/project/api) |
| `/projects/{projectId}/scene/versions/{version}/edit-metadata` | GET 版本绑定的元素声明或仅可预览原因 | [SceneVersionController](src/main/java/com/fengmotion/server/project/api/SceneVersionController.java) |
| `/projects/{projectId}/scene/versions/{version}/edit` | POST 带 `baseVersion` / `sourceHash` 的文字元素修改，渲染并提交新版本 | [SceneElementEditController](src/main/java/com/fengmotion/server/creation/api/SceneElementEditController.java) |
| `/projects/{projectId}/poster` | GET，指定 version；视频指纹缓存与ETag | [ProjectPosterController](src/main/java/com/fengmotion/server/render/api/ProjectPosterController.java) |
| `/local-documents` | GET；PUT `/{namespace}/{id}` | [LocalStateController](src/main/java/com/fengmotion/server/project/api/LocalStateController.java) |
| `/projects/{projectId}/chat-sessions` | GET / POST | [ChatSessionController](src/main/java/com/fengmotion/server/chat/api/ChatSessionController.java) |
| `/chat-sessions/{sessionId}` | GET / DELETE；POST `/stop`；GET / POST `/messages`；GET `/stream` | [chat/api](src/main/java/com/fengmotion/server/chat/api) |
| `/projects/{projectId}/workflow` | GET；POST `/init`、`/corrections` | [WorkflowProjectController](src/main/java/com/fengmotion/server/workflow/api/WorkflowProjectController.java) |
| 同上 `/drafts` | GET 列表；GET / PUT `/{name}` | [WorkflowDraftController](src/main/java/com/fengmotion/server/workflow/api/WorkflowDraftController.java) |
| 同上 `/film`、`/create` | GET 配置；POST 同步创作 | [CreationController](src/main/java/com/fengmotion/server/creation/api/CreationController.java) |
| 同上 `/creation`、`/creation-progress`、`/creation-rounds`、`/unsaved-replies`、`/preview-image-capability` | GET；另有 POST `/creation/{requestId}/sync-reply` | [CreationController](src/main/java/com/fengmotion/server/creation/api/CreationController.java) |
| `/projects/{projectId}/creation-jobs` | POST / GET；GET `/{id}`、`/{id}/resources`；POST `/{id}/cancel` | [CreationJobController](src/main/java/com/fengmotion/server/creation/api/CreationJobController.java) |
| `/projects/{projectId}/timeline` | GET；POST `/recover` | [ProjectTimelineController](src/main/java/com/fengmotion/server/creation/api/ProjectTimelineController.java) |
| `/projects/{projectId}/tasks`、`/tasks/{taskId}` | POST / GET 项目任务；GET 任务；POST `/cancel`；GET `/events`、`/events/snapshot` | [task/api](src/main/java/com/fengmotion/server/task/api) |
| `/projects/{projectId}/artifacts` | GET / POST；GET `/content?path=...` | [ArtifactController](src/main/java/com/fengmotion/server/artifact/api/ArtifactController.java) |
| `/assets` | GET / POST；GET `/facets`；POST `/import`、`/batch-get`、`/batch-delete`；GET / PATCH / DELETE `/{assetId}`；GET `/{assetId}/content`、`/thumbnail` | [AssetController](src/main/java/com/fengmotion/server/asset/api/AssetController.java) |
| `/asset-folders` | GET / POST；PATCH / DELETE `/{folderId}` | [AssetFolderController](src/main/java/com/fengmotion/server/asset/api/AssetFolderController.java) |
| `/assets/uploads` | POST；GET / DELETE `/{uploadId}`；PUT `/{uploadId}/chunks/{index}`；POST `/{uploadId}/complete` | [AssetUploadController](src/main/java/com/fengmotion/server/asset/api/AssetUploadController.java) |
| `/reference-videos` | GET / POST；GET / PATCH / DELETE `/{videoId}`；GET / POST `/{videoId}/segments`；POST `/{videoId}/analyze`（未实现） | [ReferenceVideoController](src/main/java/com/fengmotion/server/reference/api/ReferenceVideoController.java) |
| `/reference-segments`、`/reference-collections`、`/reference-preferences` | 片段 GET / PATCH / DELETE；集合 GET / POST / PATCH / DELETE；偏好 GET / PATCH | [reference/api](src/main/java/com/fengmotion/server/reference/api) |
| `/fx-techniques` | GET 列表、`/facets`、`/{techniqueId}`；PATCH `/{techniqueId}/state`；POST `/github/import`；GET `/{id}/semantic-suggestions` | [fx/api](src/main/java/com/fengmotion/server/fx/api) |
| `/retrieval/search` | GET q / kinds / limit | [RetrievalController](src/main/java/com/fengmotion/server/retrieval/RetrievalController.java) |
| `/skills/{id}/integration` | GET 当前与历史，PUT 草稿，POST `/generate`、`/prepare`、`/check` | [SkillIntegrationController](src/main/java/com/fengmotion/server/skill/api/SkillIntegrationController.java) |
| `/skill-packages` | POST `/import`；GET 列表 / `/{id}`；DELETE `/{id}` | [SkillPackageController](src/main/java/com/fengmotion/server/skill/api/SkillPackageController.java) |
| `/skill-packages/{packageId}/mappings`、`/workflow-presets` | POST 生成；GET 列表 / `/{id}`；PUT `/{id}/mapping`；POST `/{id}/activate`；DELETE `/{id}` 归档 | [WorkflowPresetController](src/main/java/com/fengmotion/server/preset/api/WorkflowPresetController.java) |
| `/projects/{projectId}/workflow/preset` | GET / POST | [ProjectPresetController](src/main/java/com/fengmotion/server/preset/api/ProjectPresetController.java) |
| `/uploads` | POST 对话附件 | [UploadController](src/main/java/com/fengmotion/server/upload/api/UploadController.java) |

另有 `WebConfig` 挂载 `/api/capability-assets/**` 静态资源。当前没有自动生成的 OpenAPI 作为统一事实来源。

### 错误与能力声明

- 可预期失败一般是 `{error:{code,message,requestId}}`；映射错误有专用 advice，SSE 前置失败手写 JSON，流中失败写事件。
- `ApiExceptionHandler` 只覆盖指定异常，不能认为 ResponseStatusException 等全部返回同一信封。
- requestId 多在错误处新建，还不是贯穿 HTTP/Agent/渲染/数据库的 traceId。
- 前端 `ApiError` 把不认识的专用 code 放在 `details.rawCode`；新增错误分支需联动客户端。
- `/capabilities` 除 agent 探测外，仍固定返回部分 unavailable（含 previewVideo），实际已有视频内容路由。`preview-image-capability` 是接口支持声明，不是所有模型的图像能力探测。

## 5. 数据体系与事实来源

### SQLite 的 25 张表

| 归属 | 表 | 内容 |
|---|---|---|
| 项目 | `projects`、`project_idempotency` | 元数据、根目录、ETag、创建幂等 |
| 会话 | `chat_sessions`、`chat_messages`、`chat_message_idempotency` | 外部会话绑定、消息及工具/推理/用量/产物字段、幂等 |
| 场景任务 | `tasks`、`task_events` | 状态、产物、owner、事件 seq |
| 源码创作 | `workflow_creation_tasks` | requestId、输入指纹、会话/消息、阶段与结果 |
| 版本 | `project_scenes`、`project_scene_versions` | 当前版本和历史 film；可为场景数据或 project-render 描述 |
| 素材 | `assets`、`asset_folders`、`resource_refs` | 文件元数据、文件夹、资源使用关系 |
| 特效 | `fx_techniques`、`fx_user_state`、`fx_semantic_suggestions` | 技法、收藏等用户状态、语义建议 |
| 参考 | `reference_videos`、`reference_segments`、`reference_collections`、`reference_collection_members`、`reference_preferences` | 参考片、切段、集合、偏好 |
| 检索 | `semantic_index` | 文本、内容哈希、模型标识和向量 BLOB |
| Skill/预设 | `skill_packages`、`workflow_presets` | 固定来源包清单和映射 |
| 通用文档 | `local_documents` | 带 revision 的工作流/运行/审阅/编辑器/创作请求 |

23 张表在 schema.sql 和 DatabaseMigration 中都有创建语句；project_idempotency 由迁移创建；local_documents 由 LocalStateStore.init 创建。没有 Flyway/Liquibase 版本迁移目录。

存储是混合实现：大部分实体走 MyBatis；`SqliteProjectSceneRepository`、`SqliteProjectPurgeRepository`、`CreationTaskStore`、`LocalStateStore`、语义索引和语义建议等直接用 JDBC。旧注释“业务读写统一由 MyBatis 执行”不准确。

### local_documents 的八种 namespace

| namespace | 写入方 / 语义 |
|---|---|
| `workflow`、`workflow-run`、`workflow-version` | 前端图定义、运行记录、不可覆盖定义快照 |
| `review`、`editor-document`、`editor-render` | 前端审阅、编辑文档、试片 |
| `creation-request`、`resource-evidence` | 后端创作请求及证据，公共写接口不允许 |

主键 `(namespace, document_id)`；expectedRevision 条件更新，相同内容可幂等重试。workflow-version 已存在且内容不同则拒绝。公共列表排除后端创作请求/资源证据；存储内部 list() 仍读全部文档，扩展时需考虑过滤和分页。

### 文件系统

```text
应用数据目录（默认 ~/.config/FengMotion/data）
├── fengmotion.db
├── library/assets/<哈希分桶>/original.<ext>、thumb.webp
├── library/.uploads/                     素材分片
├── uploads/                              对话附件
└── skill-packages/                       来源包副本

项目根目录（projects.root_path）
├── AGENTS.md                             项目指引
├── prompt.original.md、corrections.md     原文与追加意见
├── lookdev-brief.md、film-plan.md         工作稿
├── resources-in-use.md、retrieval-log.md  资源上下文与检索记录
├── skill-guide.md、creation-state.json   方法指引与最近创作状态
├── src/、public/、film.config.json、package.json
├── renders/
│   ├── <视频文件>
│   └── .<视频文件名>.sequences.json       绑定视频哈希的旁车清单
└── .fengmotion/
    ├── source-snapshots/<ID>/             源码/素材快照及 source.sha256
    ├── restore-backups/<ID>/              工程恢复备份
    ├── preset.json、skill-sources/        应用预设及候选源码
    └── posters/                          封面缓存
```

文件存在不代表有对应工程版本。源码快照目前包括 src、public、film.config.json、package.json，不包括外部绝对路径、网络资源和共享 node_modules；固定快照不保证动态/外部输入完全可重现。

### 内存与外部状态

| 状态 | 持有者 | 重启后 |
|---|---|---|
| 最近轮次 SSE 帧 | `ChatTurns` | 丢失；已保存消息仍在 |
| 活跃引擎进程/停止位 | `ChatStreamService` | 进程控制信息失效；外部引擎会话单独持久化 |
| 创作线程/取消位/在途项目 | `CreationJobs` | 请求文档仍在，可识别 interrupted；线程不恢复 |
| 阶段正文 | `CreationProgressStore` | 丢失；项目/会话内实时投影，最多 12,000 字符 |
| 场景任务句柄 | `TaskService` | 历史/事件仍在，已退出 owner 可被收尾 |
| 项目锁 | `ProjectOperationLock` | 仅本 JVM 有效，外部编辑不受保护 |
| 分片会话 | `UploadSessionService` | 会话/分片/完成回执落盘；重启可续传和重放，过期清理 |
| 探测缓存 | `HarnessService` | 可重新探测，不是业务结果 |

DSH 的 provider 配置与外部会话属于本机引擎；只备份 SQLite 不能备份全部项目、模型配置和引擎会话。

## 6. 并发、事务与失败边界

| 路径 | 调度 / 互斥 | 持久化与失败语义 |
|---|---|---|
| 对话 | 4并发；单会话轮次保护 | 消息事务；有限帧回放；失败候选不应用，已应用源码不因后续停止撤销 |
| 创作作业 | 2 worker + 20 等待队列；在途项目登记；项目锁 | 请求文档/任务表；队列满保存 failed；取消中断线程 |
| 场景任务 | 2 worker + 20等待队列 | 任务/事件事务、终态不可重开、独立取消与owner恢复 |
| 同步创作/轨道恢复 | 请求线程；源码路径使用项目锁 | 耗时可能超过普通客户端超时，不属于后台队列 |
| 启动索引 | Spring @Async | 失败不阻塞应用，响应区分降级 |
| 场景任务 SSE | 每订阅一个 scheduled pump | 数据库 seq 回放；断连释放 pump |

开发时必须保持：

1. 项目、会话、消息、请求 ID、工程版本和工作流 revision 各有身份，不能互换。
2. 修改提交校验基线，版本单调递增，恢复也新增版本。
3. 收到资源、执行工具、保存回复、渲染成功和提交版本分别是独立事实。
4. 文件与数据库不共享事务；依赖备份、清理和状态回读。不要用长数据库事务包住模型/渲染调用。
5. 项目活动准入为单JVM机制；Node/Java短期写回使用共享文件锁，同库新后端由OS租约限制。外部编辑器不遵守协议时不能承诺互斥。
6. 项目清除通过 `ProjectOperationLock.beginDeletion` 与活动租约互斥，覆盖创作/出片队列、聊天、旧任务、同步创作/恢复、预览及已接入的写操作；活动在受理前取得、执行和清理结束后释放。旧 tasks 持久化检查继续保留。该准入是单后端实例内机制，不是跨进程执行锁。

## 7. 配置与部署

配置分布在 [application.yml](src/main/resources/application.yml)、Java 的 @Value 默认值、[HarnessProperties](src/main/java/com/fengmotion/server/harness/config/HarnessProperties.java)、桌面启动参数和打包脚本中。

| 配置组 | 当前关键项 | 注意点 |
|---|---|---|
| 服务/目录 | loopback；data-dir、workspace-root、upload-root | 启动初始化读取Spring解析的目录与SQLite URL，创建目录并持数据库租约至Bean关闭结束 |
| 渲染 | project-dir、node-modules、browser、node。场景 600 秒，源码默认至少 900 秒 | 源码初始时限取配置值与 300 秒加帧预算的较大值。启用帧预算且已识别帧数时，最近 60 秒百分比仍在增长的未完成任务可延长一次，总时限最多为初始值的两倍。连续无输出 180 秒仍触发卡死保护。stdout 为结果 JSON，stderr 为进度与诊断 |
| 创作 | workflow.dir；agent-timeout-seconds 默认 1200 | 初始化工具的 node/timeout 另有默认值 |
| 对话 | bin/profile/patch/provider/model、探测缓存 | 当前 ChatStreamService.turnBudget 为 6 小时，旧 turn-timeout/background-budget 配置不是该入口实际上限 |
| 映射 | mapping-timeout-ms 默认 120000；独立 provider/model | 默认沿用 harness，独立文本调用不走 Agent 会话 |
| 检索 | enabled、capabilities-dir、embedding key/endpoint/timeout | enabled 控制启动建索引；测试还需清空 key，避免继承环境调用外部服务 |
| 素材 | library-root、ffmpeg、ffprobe | 路径与二进制来源要覆盖安装态 |
| Skill | root、解压文件/字节上限 | 不执行包内脚本 |
| 文档 | local-documents.max-bytes 默认 16,000,000 | 按UTF-8字节检查，版本号不可为负 |
| Web | cors.allowed-origins、fx.assets-dir | fengmotion://app 跨域与静态素材映射需同时核对 |

必须分别记录“源码已改”“已安装桌面更新”“公开 Release”。`mvn test` 不打新 JAR，`deploy-desktop.mjs --dist` 不更新后端；运行中覆盖 JAR 不等于重启。渲染脚本部署须一起包含 `timeline.mjs`、名称处理模块 `clip-path.mjs`、预览与渲染共用的 `sequence-window.mjs` 和匹配版本的依赖。

## 8. 已确认缺口与开发切入点

以下是源码盘点结果，不是本轮修复项或全部漏洞审计结论。

| 问题 | 当前依据 | 后续切入 |
|---|---|---|
| 编辑保护范围 | 工作稿、旧制作、项目聊天均经候选副本；精准和文字接口写回使用恢复日志 | 不把受控写回当作OS沙箱；异常外部修改需人工核对 |
| 任务机制分散 | ChatTurns、CreationJobs、TaskService 和同步恢复分别处理 | 先定义共同状态语义，再抽复用；不直接合并历史表 |
| 生命周期覆盖边界 | purge 已与主要任务队列、聊天、预览和同步写操作共享准入 | 新增长操作必须持活动租约；继续核对其他短写接口与跨进程运行规则 |
| 路径规则 | 产物、素材、附件、源码及预览写回拒绝链接逃逸；渲染输出目录拒绝链接 | 不支持敌意外部进程持续替换文件路径 |
| 列表加载成本 | 创作任务定向限量；公共文档/page键集分页；项目摘要批量读取当前版本 | 旧文档数组接口为兼容仍全量，需要客户端迁移 |
| 项目摘要 | 当前版本帧数/帧率/画布、场景与当前合成数已接入 | 审核、规划、轨道汇总及内容详情仍需完善 |
| 内存/线程边界 | 聊天4并发；回放有单轮容量及已完成32轮保留；任务有队列上限 | 超限明确拒绝或过期，不能自动重跑 |
| 配置/能力/注释漂移 | 固定能力声明、旧超时字段、过时流说明 | 校对实际行为、客户端消费和文档 |
| 多资源一致性 | 文件、版本、任务、状态文件分开保存 | 故障注入、补偿与中断恢复，不用“有事务”概括全链路 |
| 初始化分散 | schema、迁移、LocalStateStore 各有建表 | 在不破坏旧库的前提下统一迁移入口 |

建议后续任务从“用户问题 → 权威数据 → 执行入口 → 提交点 → 失败恢复 → 测试与文档”展开，具体模板和验证矩阵见 [DEVELOPMENT.md](DEVELOPMENT.md)。


2026-11-28：通用技能说明与辅助检索的新增入口见[架构补充](ARCHITECTURE.md#通用技能与辅助检索2026-11-28)，契约见[接入说明](../frontend/docs/contracts/skill-integration.md)与[检索原文](../frontend/docs/contracts/retrieval-source.md)。
