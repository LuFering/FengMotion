# FengMotion 前后端 API 契约 · 总则

状态：**待评审冻结**（2026-10-23 重写，替代 PR #2 的三份局部契约）。
范围：前端全部八个视图 + 项目级工作台 + Agent 对话所需的数据与动作。
类型实体：`src/api/contracts.ts`（纯类型、零 import、零运行时）。
边界：只约定字段、状态、关联、端点与错误；**不含后端实现、不含 Agent 编排、不含 UI**。

---

## 1. 契约地图

| 文档 | 覆盖域 | 主要类型 |
|---|---|---|
| `README.md`（本文） | 通用约定、错误、分页、SSE、端点总表、跨域状态机 | `Page`、`ApiErrorDetail`、`Capabilities` |
| `project.md` | 项目、设置、时间线、产物列表；场景/分镜/镜头参数/版本端点已移除（2026-12-24） | `ProjectSummary`、`Scene`、`Timeline`、`WorkbenchArtifact` |
| [project-environment.md](project-environment.md) | 0.2.2 项目环境上下文注入（只读静态快照）：探测、挂载、同步、移除与隔离契约 | `ProjectEnvironmentItem`、`ProjectEnvironmentProbe` |
| [scene-edit-metadata.md](scene-edit-metadata.md) | 已实现的版本元素声明读取与文字写回，路径前缀为 `/api`；前端点选面板未限定实现 | `SceneEditMetadata` |
| [live-preview.md](live-preview.md) | 工程源码实时预览：预览服务脚本、已实现的后端进程管理接口 | `LivePreviewStatus` |
| [workbench-source.md](workbench-source.md) | 工作稿状态、AI 只改稿、源码目标校验和幂等确认出片 | `SourceState`、`SourceTarget`、`SourceRenderJob` |
| [backend-source-tools.md](backend-source-tools.md) | 单帧、恢复日志、历史只读预览、只读审阅记录（后台工作台作业已移除） | `SourceFrame`、`SourceRecovery` |
| [shot-candidates.md](shot-candidates.md) | 已移除（2026-12-24）：镜头候选稿隔离预览、显式确认提交与放弃，仅作历史记录 | — |
| [bots-ui.md](bots-ui.md) | Bot 页、项目派单与协作卡、SSE、轨道绑定、候选采用、全局名册、班底方案与试跑 | `Bot`、`BotRun`、`BotLaunch`、`ProjectBotTask`、`Roster` |
| `task.md` | 任务请求、任务实体、事件流、取消（重试、变更集、事件历史已移除） | `TaskRequest`、`AgentTask`、`TaskEvent` |
| `workflow.md` | 已移除（2026-12-24）：工作流定义与版本、运行、模板，仅作历史记录 | — |
| `workflow-project.md` | 项目创作上下文：工作稿文件读写、原文完整性 | `Draft` |
| `skill-package.md` | GitHub skill 包导入（固定 commit、只读落盘、不执行）与静态清点 | `SkillPackage`、`SkillInventory` |
| [skills.md](skills.md) | 技能直接驱动创作：导入即可用、请求 `skill` 字段（自动/指定/沿用/不用）、本轮技能标注、方向样帧与先对齐方向 | `AvailableSkill`、`skill`、`sketches` |
| `workflow-preset.md` | 从 skill 生成视频类型：映射生成与校验、审阅启用、落地到项目 | `WorkflowPreset`、`PresetMapping` |
| [skill-integration.md](skill-integration.md) | 技能通用接入说明：草稿保存、静态/环境检查、角色多选（按规划实现，后端并行开发） | `SkillIntegration`、`SkillIntegrationSpec` |
| [skill-workflow.md](skill-workflow.md) | 项目技能步骤运行：GET 状态、run/skip、requestId 身份与 409 语义；取消沿用 creation-jobs | `SkillWorkflowState`、`SkillWorkflowStep` |
| [workflow-editor-ui.md](workflow-editor-ui.md) | 工作流界面补充接口：生成预设草稿的后台作业、导入预检、节点执行能力；界面术语 | `MappingJob`、`NodeCapability` |
| `check.md` | 已移除（2026-12-24）：检查运行、问题项、证据、处理状态、结论派生，仅作历史记录 | — |
| `render.md` | 通用渲染/交付/验收端点已移除（2026-12-24）；保留技能自出成片登记，出片走 [workbench-source.md](workbench-source.md) 的 render-jobs | — |
| `asset.md` | 素材、五维状态、文件夹、分片上传 | `Asset`、`AssetFolder`、`UploadSession` |
| `library.md` | 特效库、参考片库、片段、收藏/集合（片型画像与 `/reference-shots` 已移除） | `FxTechnique`、`ReferenceVideo`、`ReferenceShot` |
| `agent.md` | 对话会话、消息、流式输出、任务关联 | `ChatSession`、`ChatMessage` |
| `settings.md` | 能力声明、应用设置、健康检查 | `Capabilities`、`AppSettings` |
| [frontend-cross-module.md](frontend-cross-module.md) | 前端内部跨模块契约（界面优化轮冻结）：写集划分、组件/hook 签名、跨组类名、存储键、帧/区域/时间段/草稿/跨库资源结构 | `DraftAttachment`、`TargetSnapshot`、`TimeSpan`、`DeliverableAsset` |

八页与端点对照：

| 页面 | 读 | 写 |
|---|---|---|
| 首页 | 项目列表（最近）、片型、能力 | 创建项目、创建任务 |
| 我的创作 | 项目列表、项目详情 | 重命名、改阶段、删除 |
| 制作工作台 | 项目、时间线、场景、分镜、产物、版本、任务、检查 | 镜头参数、任务、取消、重试、恢复版本 |
| 工作流 | 模板、定义、运行 | 创建/保存定义、运行、取消 |
| 特效库 | 技法列表、详情、筛选面 | 复制配方（前端）、用于工作流（后续） |
| 参考片库 | 参考片、镜头段、十维分析、集合 | 收藏、最近、集合成员 |
| 我的素材 | 素材、文件夹、引用 | 导入、改名、标签、移动、删除、授权/审核 |
| 发布与验收 | 交付状态、渲染、检查、验收记录 | 渲染、检查、验收决定 |

---

## 2. 通用约定

### 2.1 基址与传输

- 基址：`http://127.0.0.1:<port>/api/v1`（桌面端由本地 Agent 服务提供；端口从设置读取，不写死在视图）。
- 编码：JSON UTF-8；文件走独立 URL，不把 base64 塞进 JSON。
- 方法语义：`GET` 只读、`POST` 创建/动作、`PATCH` 局部更新、`PUT` 整体替换（上传分片除外）、`DELETE` 删除。
- 异步动作（任务、渲染、检查、解析）返回 `202 Accepted` + 资源句柄，进度走 SSE 或轮询，不用长连接 HTTP 阻塞。

### 2.2 认证

- 桌面端本地服务：启动握手换取短期 token，请求头 `Authorization: Bearer <token>`。
- token 只放内存，**不进 localStorage**；过期返回 `401`，前端重新握手。
- 本地服务默认只监听 `127.0.0.1`，不暴露局域网。

### 2.3 成功响应

- 单资源：直接返回对象（不套 `{ data }`）。
- 列表：`Page<T>` = `{ items, nextCursor, total? }`。
- 删除：`204 No Content`。
- 异步动作：`202` + `TaskAcceptedResponse` / `RenderJob` / `CheckRun`。
- 空态：返回空数组 + `nextCursor: null`，不用 `null` 冒充「没有数据」。

### 2.4 错误

所有错误统一为：

```json
{ "error": { "code": "precondition_failed", "message": "项目已被其他窗口修改", "details": { "etag": "..." }, "requestId": "req_..." } }
```

| HTTP | code | 场景 |
|---|---|---|
| 400 | `validation_error` | 字段缺失/越界、必填输入未提供 |
| 404 | `not_found` | 资源不存在或已删除 |
| 409 | `conflict` | 唯一名冲突、删除被引用资源 |
| 412 | `precondition_failed` | `If-Match` 不匹配、版本已过期 |
| 415 | `unsupported_media_type` | 导入不支持的文件类型 |
| 413 | `payload_too_large` | 单文件/单请求超限 |
| 409 | `idempotency_conflict` | 同一 `Idempotency-Key` 携带不同请求体 |
| 422 | `capability_unavailable` | 解析 / ASR / 云渲染 / 检查执行未接入 |
| 503 | `agent_unavailable` | Agent 进程未连接（能力存在但当前不可用） |
| 429 | `rate_limited` | 超出并发/频率限制，`Retry-After` 给秒数 |
| 409 | `cancelled` | 对已取消对象继续操作 |
| 500 | `internal_error` | 未预期错误，必须带 `requestId` |

**铁律**：能力未接入返回 `capability_unavailable`，不得返回空数组或伪造成功；UI 必须按能力声明置灰并写一句人话。

### 2.5 分页、筛选、排序

- 游标分页：`?cursor=<opaque>&limit=50`；`limit` 上限 200。
- 列表筛选参数写在各域文档；未知参数忽略，非法枚举返回 `validation_error`。
- 排序默认按「最近更新倒序」；显式 `sort` 才改变。
- 不在服务端做跨域模糊聚合搜索；搜索按域提供 `q`，避免一个 `/search` 承担全部语义。

### 2.6 时间、时长、ID

- 时间点：ISO 8601 UTC 字符串（`2026-10-23T06:27:00Z`）。
- 时长/偏移：毫秒整数，字段名必须带 `Ms`（`durationMs`、`startMs`、`timecodeMs`）。
- 帧号：整数，从 0 开始；`frame` 与 `timecode` 同时出现时以帧为准，时间码仅供展示。
- ID：不透明字符串，客户端不得解析；跨实体引用只存 ID，不嵌套整对象。
- 空值：字段缺失表达「不适用/未产生」；不用空字符串、0 或 `null` 冒充未知。`null` 只用于「明确无此关联」。

### 2.7 并发与幂等

- 可变资源（项目、素材、工作流定义、产物、问题项、参考偏好）返回 `etag`。
- 更新必须带 `If-Match: <etag>`；不匹配返回 `412 precondition_failed`，前端提示「已被其他窗口修改」并刷新。
- 创建型 `POST`（任务、渲染、检查、上传、对话消息）接受 `Idempotency-Key`，24 小时内同 key 同 body 返回首次结果，不同 body 返回 `409 idempotency_conflict`。
- 删除被引用资源（素材被项目/工作流引用）返回 `409 conflict` 并列出引用方，不静默级联。

### 2.8 文件与 URL

- 返回短期签名 URL（默认 15 分钟），需要 `Range` 支持以便视频拖动。
- 缩略图与预览图独立 URL，不要求前端下载原文件再裁。
- 上传：`POST /assets/uploads` 建会话 → `PUT .../chunks/{index}` 逐片 → `POST .../complete` 生成 `Asset`；分片大小由会话返回，客户端不得自行假设。
- 上传进度必须是服务端已确认的字节数，不用前端假百分比。

### 2.9 SSE（任务与对话）

- `GET /tasks/{taskId}/events`、`GET /chat-sessions/{sessionId}/stream`。
- 请求头：`Accept: text/event-stream`；断线重连带 `Last-Event-ID: <seq>`。
- 每条消息：`id: <seq>` + `event: <type>` + `data: <JSON>`，JSON 形状见 `TaskStreamMessage` / `ChatStreamMessage`。
- 事件类型：`snapshot`（重连时首帧，含最近 200 条事件）、`event` / `delta` / `completed` / `task`、`end`、`error`。
- 服务端每 15 秒发一次注释心跳（`: ping`）；客户端 45 秒无消息则重连。
- 终态后服务端主动 `end` 并关闭连接；客户端不得把断线当作完成。

### 2.10 Demo 与能力

- `demo: true` 只出现在演示数据上；真实数据不返回该字段。
- `GET /capabilities` 是按钮可用性的唯一依据；能力为 `unavailable` 时动作必须置灰并标注原因。
- 演示数据不得驱动真实写操作；演示任务只推进可见状态，不写文件、不生成产物。

---

## 3. 端点总表

### 3.1 系统

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/health` | 服务健康与版本 |
| GET | `/capabilities` | 七项能力状态 |
| GET | `/settings` | 应用设置 |
| PATCH | `/settings` | 主题、工作区根目录、上次项目 |

### 3.2 项目与内容

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/projects` | 项目列表（筛选/搜索/排序） |
| POST | `/projects` | 新建项目（未落盘时 `planned: true`） |
| GET | `/projects/{projectId}` | 项目详情（含 settings） |
| PATCH | `/projects/{projectId}` | 改名、阶段、片型、目标时长 |
| DELETE | `/projects/{projectId}` | 删除项目（仅未落盘或用户确认后） |
| GET | `/projects/{projectId}/timeline` | 成片时间轴 |
| GET | `/projects/{projectId}/artifacts` | 工作台产物列表 |

已移除（2026-12-24）：`/scenes`、`/scenes/{sceneId}`、`/storyboard`、`/scenes/{sceneId}/override`，产物写入（`POST /artifacts`、`GET|PATCH /artifacts/{artifactId}`），以及 `/versions` 与 `/versions/{versionId}/restore`。版本列表、版本详情与恢复改走 `/projects/{projectId}/scene/versions`（含 `/{version}/restore`），见 [backend-source-tools.md](backend-source-tools.md) 与 [workbench-source.md](workbench-source.md)。

### 3.3 任务

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/projects/{projectId}/tasks` | 创建任务（modify/render/check/analyze/undo/redo/restore） |
| GET | `/projects/{projectId}/tasks` | 项目任务列表 |
| GET | `/tasks/{taskId}` | 任务详情 |
| POST | `/tasks/{taskId}/cancel` | 取消（仅 queued/running/building） |
| GET | `/tasks/{taskId}/events` | SSE 事件流 |
| GET | `/tasks/{taskId}/events/snapshot` | 事件快照（非流式，排查与补齐用） |

已移除（2026-12-24）：`/tasks/{taskId}/retry`、`/tasks/{taskId}/changes`、`/tasks/{taskId}/events/history`。任务事件只走 SSE `/tasks/{taskId}/events` 与快照 `/tasks/{taskId}/events/snapshot`。

### 3.4 工作流

已移除（2026-12-24）：`/workflows`、`/workflows/{workflowId}`（含 `/versions`、`/runs`）、`/workflow-runs/{runId}`、`/workflow-templates` 及前端客户端 `src/api/workflows.ts`。项目技能步骤运行见 [skill-workflow.md](skill-workflow.md)，制作与出片见 [workbench-source.md](workbench-source.md) 的 creation-jobs / render-jobs。

### 3.5 检查

已移除（2026-12-24）：`/checks`、`/checks/{checkRunId}`（含 `/findings`）、`/check-findings/{findingId}`、`/renders/{renderId}/checks` 及前端客户端 `src/api/checks.ts`。

### 3.6 渲染与交付

已移除（2026-12-24）：`/projects/{projectId}/renders`（同步出片）、`/renders/{renderId}`（含 `/cancel`）、`/projects/{projectId}/delivery`、`/renders/{renderId}/acceptance`、`/projects/{projectId}/acceptances` 及前端客户端 `src/api/renders.ts`；`POST /workflow/render` 一并移除。出片统一走 `POST /projects/{projectId}/render-jobs`（`GET /{requestId}` 查询、`POST /{requestId}/cancel` 取消），见 [workbench-source.md](workbench-source.md)；技能自出成片登记见 [render.md §1.3](render.md)。

### 3.7 素材

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/assets` | 素材列表（类型/来源/文件夹/标签/搜索） |
| POST | `/assets/uploads` | 创建上传会话 |
| PUT | `/assets/uploads/{uploadId}/chunks/{index}` | 上传分片 |
| POST | `/assets/uploads/{uploadId}/complete` | 完成上传，生成素材 |
| DELETE | `/assets/uploads/{uploadId}` | 取消上传 |
| POST | `/assets/import` | 按绝对路径导入（桌面端） |
| GET | `/assets/{assetId}` | 素材详情 |
| PATCH | `/assets/{assetId}` | 改名/标签/文件夹/授权/审核/可用性 |
| DELETE | `/assets/{assetId}` | 删除（被引用时 409） |
| POST | `/assets/batch-delete` | 批量删除 |
| GET | `/asset-folders` | 文件夹列表 |
| POST | `/asset-folders` | 新建文件夹 |
| PATCH | `/asset-folders/{folderId}` | 重命名 |
| DELETE | `/asset-folders/{folderId}` | 删除文件夹（素材移回根） |

### 3.8 知识库

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/fx-techniques` | 特效列表（分类/执行类型/实现/输入/复杂度/搜索） |
| GET | `/fx-techniques/facets` | 筛选面与计数 |
| GET | `/fx-techniques/{techniqueId}` | 特效详情 |
| GET | `/reference-videos` | 参考片列表 |
| GET | `/reference-videos/{videoId}` | 参考片详情 |
| POST | `/reference-videos/{videoId}/analyze` | 发起解析（能力未接则 422） |
| GET | `/reference-videos/{videoId}/segments` | 该参考片的片段列表（完整数组） |
| POST | `/reference-videos/{videoId}/segments` | 新增片段（`startMs` / `endMs` / `tags`） |
| GET | `/reference-segments?videoId=&status=&tag=&q=&cursor=` | 跨视频的片段列表（分页） |
| PATCH | `/reference-segments/{segmentId}` | 改起止 / 标签 / 观察 / 建议 |
| DELETE | `/reference-segments/{segmentId}` | 删除片段（不删视频） |
| GET | `/reference-collections` | 集合列表 |
| POST | `/reference-collections` | 新建集合 |
| PATCH | `/reference-collections/{collectionId}` | 改名/备注/成员 |
| DELETE | `/reference-collections/{collectionId}` | 删除集合 |
| GET | `/reference-preferences` | 收藏/最近/成员关系 |
| PATCH | `/reference-preferences` | 更新偏好 |

已移除（2026-12-24）：`/genomes`、`/genomes/{genomeId}`、`/reference-shots`、`/reference-shots/{shotId}` 及前端客户端 `library.genomes`、`library.referenceShots`。参考片段统一走 `/reference-segments` 与 `/reference-videos/{videoId}/segments`。

### 3.9 对话

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/projects/{projectId}/chat-sessions` | 项目会话列表 |
| POST | `/projects/{projectId}/chat-sessions` | 新建会话 |
| GET | `/chat-sessions/{sessionId}` | 会话详情 |
| DELETE | `/chat-sessions/{sessionId}` | 删除会话 |
| GET | `/chat-sessions/{sessionId}/messages` | 消息历史（游标） |
| POST | `/chat-sessions/{sessionId}/messages` | 发送消息（可触发任务） |
| GET | `/chat-sessions/{sessionId}/stream` | SSE 回复流 |

---

## 4. 跨域状态机

> 4.2–4.4 对应的 `/workflows`、`/checks`、`/renders` 端点已移除（2026-12-24），这三节仅作历史设计记录；实际出片状态见 [workbench-source.md](workbench-source.md)「确认出片作业」。

### 4.1 任务（唯一执行状态源）

```
queued ──► running ──► building ──► completed
   │          │            │
   ├──────────┴────────────┴──► failed
   └──────────┴────────────┴──► cancelled
```

- `building` 是 `running` 的子阶段，不是独立终态。
- 任务状态由 `WorkflowRun` 派生，映射见 `task.md` §4；任何页面不得各存一份。

### 4.2 工作流运行

`pending → running → succeeded | failed | cancelled`，终态不可回退。

### 4.3 检查

`running → completed | failed | cancelled`；结论是派生值，不落库：

```
无 run / 未完成            → not_run
completed 且无 blocker/major → passed
completed 且有 blocker/major → failed
```

### 4.4 渲染与交付

```
渲染：queued → running → completed | failed | cancelled
交付：unassembled → assembling → deliverable → delivered
                    ↘ missing / acceptance_failed
```

- `deliverable` 必须同时满足：时间轴已组装、渲染完成、检查结论不是 `failed`/`not_run`、验收未拒绝。
- `missing` 必须带 `missing[]` 逐项说明缺什么；不能只给一个状态词。

### 4.5 资源五维（素材/特效/参考片）

```
处理：pending → processing → ready | failed（failed 可重试回 pending）
审核：none → pending → approved | rejected（rejected 修订后可重提）
可用：enabled ⇄ disabled；enabled|disabled → deprecated（终态）
引用：任意时刻增删；disabled/deprecated 禁止新增引用，保留历史引用
```

非法组合（必须 4xx 或 UI 置灰）：未 `ready` 就 `approved`；`deprecated` 回 `enabled`；`disabled` 时新增引用。

---

## 5. 版本与变更流程

1. 本目录文档 + `src/api/contracts.ts` 是同一份契约的两个视图，必须同步改；只改一处视为未完成。
2. 兼容变更（加可选字段、加枚举值、加端点）走 PR + 双人复核；破坏性变更必须新开 `/api/v2` 并给迁移期。
3. 已冻结字段不直接改义：新增字段或枚举值，旧值标 `@deprecated` 并写明替代项。
4. 实现跟不上契约时，先让适配器保持 Demo 标注，不私自改契约迁就实现。
5. 冲突（前端可呈现性 vs 后端可实现性）不私下改口径，上报用户裁决。

---

## 6. 现状与目标态差距

| 现状 | 目标态 | 迁移期 |
|---|---|---|
| `studioApi` 只有任务/版本六个方法 | 本契约 60+ 端点 | 按域分 PR 接入，视图不动 |
| 任务类型在 `studioApi.ts` 内定义，`mock: true` | `src/api/contracts.ts` 单一来源，`demo: true` | 接入第一个真实端点时切换 |
| 项目数据来自 `src/features/project/model/projects.ts` 常量 | `GET /projects` | 02 期 |
| 场景/分镜来自 `src/demo/productionData.ts`，时长用秒 | `GET /scenes` 已移除（2026-12-24），不再接入 | — |
| 镜头参数存 localStorage | `PUT /scenes/{id}/override` 已移除（2026-12-24），不再接入 | — |
| 素材存 IndexedDB，无服务端 | `/assets` + 分片上传 | 04-A 期 |
| 参考片收藏/集合存 localStorage | `/reference-preferences` | 04-C 期 |
| 工作流/发布与验收/项目总览是 iframe 复刻 | 同一 API 数据源 | 05/06 期 |
| 对话是本地 useState | `/chat-sessions` + SSE | 03 期 |
| 能力写死在 `studioAdapter` | `GET /capabilities` | 接入时 |

字段单位差异（迁移时统一在适配器层转换，不在视图里换算）：

| 现值 | 契约值 |
|---|---|
| `ProjectSummary.duration`（秒） | `durationMs` |
| `Unit.duration` / `start`（秒） | `Scene.durationMs` / `startMs` |
| `ReferenceShot.start` / `end`（秒） | `startMs` / `endMs` |
| `MyAsset.createdAt`（毫秒数） | ISO 8601 |
| `TaskEvent.mock` | `demo` |

---

## 7. 冻结前必须确认

1. 项目根目录是否允许前端直接传绝对路径（`rootPath` / `AssetImportRequest.filePath`）——本地桌面端可以，远程后端不可以。
2. 文件 URL 用短期签名还是本地 `file://` 代理——影响 Electron 与浏览器两种运行形态。
3. 检查运行由渲染完成自动触发，还是只允许用户显式发起——影响 `delivery` 的 `missing` 判定。
4. 验收人 `decidedBy` 的取值：本地用户 ID 还是系统账户 ID。
5. 工作流定义的 `projectId` 是否允许多项目复用同一份定义（当前类型允许 `null` = 全局模板）。

- [检索原文与辅助能力采用](retrieval-source.md)：主工作流下的原文/源码读取、采用记录与运行资源。
