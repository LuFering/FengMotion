# 契约 · 对话（ChatSession / ChatMessage / Stream）

## 失败后的新会话（2026-12-31）

「在新会话续做」与原会话的 413 压缩续做可分别使用。新会话建立后仅预填可编辑文本，用户可更换引擎再发送。详见[续做与对比](workbench-source.md)。桌面任务通知可携带项目下的会话、消息或审批标识。

## 创作恢复与订阅终止（2026-12-31）

- 创作作业的 `errorCode=payload_too_large` 表示上游请求体或解压后的体积超限。保留 `draftKept` 的实际结果。明确的 413 立即结束本轮，其他可重试错误仍用 `diagnosticKind=retry`。
- 失败卡调用 `POST /api/projects/{projectId}/chat-sessions/{sessionId}/compact`。仅当前会话与引擎匹配且返回 `compacted=true` 时调用已有续做逻辑。失败、无会话或引擎不支持时显示原因。
- 已删除项目的任务流和创作进度流在建立前返回 404 JSON，已建立的 Bot 任务流发现项目消失时以 `not_found` 事件结束。客户端收到 404 或 `not_found` 后终止对应订阅与退避。

## 2026-12-30 · 全局 Bot 与析境

两者使用[独立工具会话](bots-ui.md#23-全局-bot-与项目协作)，共用 Harness 底层工具与审批等待接口。工作台用户消息、审批和创作会话保持原协议。导演只有当前项目授权原件的只读工具，委托析境限既有索引和只读建议。工作台的权限模式不会授予应用控制或环境写权限。

## 2026-12-30 · Bot 对话复用创作进度

制作搭档订阅现有创作进度流，复用项目和会话下与用户消息、请求标识匹配的作业。公开叙述随快照和增量更新，工具参数与思考段不拼入正文。只有作业的最终回复可作为文本稿件采用。实时工具审批沿用下方接口和本轮权限，区别于 Bot 页的应用操作绿灯。本次未新增或更改 HTTP 字段。

- 和工作台共用 `toolCalls`、`reasoningSegments`、`diagnostics`，依照 `textOffset` 与 `order` 排列正文和过程，以 `callId` 更新节点。工程委托的 `partial` 仅代表该委托的文字，不代表导演回合的工具调用。
- 回看时读取项目下的 `GET /api/chat-sessions/{sessionId}/messages`。助手回复的 `taskId` 对应触发作业的用户消息。先核对 `sessionId` 与 `render.requestId`，旧记录缺请求号时仅接受同轮正文唯一匹配的记录。任务清单、交付文件及诊断均取自实际消息。历史快照不提供审批操作。

## 2026-12-29 · 创作权限与交互审批

- `POST /api/projects/{projectId}/creation-jobs` 顶层可选 `permissionMode`。五个值依次为 `plan`（只读）、`approval_required`（逐次审批）、`auto_accept_edits`（自动接受项目内常规编辑）、`auto`（再放行白名单自检）、`full_access`（完全访问）。任务 `selection.permissionMode` 可回显本轮权限。引擎能力见[设置契约](settings-ui.md)。
- 缺省或 null 沿用服务端 `fengmotion.creation.default-permission-mode`，默认 `full_access`。旧 `outputMode=ask`、显式 `plan` 或最新指令明确要求先给方案时优先走只读，不执行渲染。要求先出方案的运行中插话返回 delivered=false，由工作台排入新回合，原任务仍按原权限继续。非法模式或交互模式缺少 requestId、sessionId 返回 400 `validation_error`。无法中途审批的引擎返回 409 `capability_unavailable`。
- `GET /api/projects/{projectId}/creation-progress?sessionId=…` 与同路径的 `/stream?sessionId=…` 支持原有 `/workflow/creation-progress` 前缀。快照含 `awaitingApproval` 和 `pendingApprovals[]`，每项含 approvalId、projectId、requestId、sessionId、kind（command / file_change / tool）、toolName、title、summary、detail、paths、command（可空）、createdAt、expiresAt。时间为 ISO 8601。新增和移除均推送 snapshot，空数组清除待审卡，重连跨过变更时返回全量快照。
- `POST /api/projects/{projectId}/creation-jobs/{requestId}/approvals/{approvalId}` 接受 `{"decision":"deny","reason":"请换一种方式"}`。decision 只能为 allow_once、allow_session、deny。可选 reason 最多 500 字。成功返回 204，非法值返回 400 validation_error，归属不符、重复、过期或已取消返回 409 conflict。allow_session 仅限当前 requestId，同工具的普通本地编辑可以复用，命令需匹配参数。默认 10 分钟自动拒绝，可配置 `fengmotion.creation.approval-timeout`，例如 PT10M。
- `GET /api/creation-approvals` 返回跨项目未决项数组，仅有 projectId、sessionId、requestId、approvalId。灵动岛按此定位，命令和路径只从本会话的快照读取。

### 2026-12-26 · 多引擎请求

### 2026-12-27 · 工作台运行模式与上下文

- `POST /api/projects/{projectId}/creation-jobs` 可在 `outputMode=draft|ask` 时带顶层 `executionMode`，需明确 `harness` 和 `model`。取值以[模型目录](settings-ui.md)为准。`ultracode` 与 `reasoningEffort` 互斥。组合非法返回 400 `validation_error`，模型支持情况在执行前复核。旧请求省略该字段时保留原行为。
- 任务的 `selection.executionMode` 回显请求值，供重试恢复。该字段不能证明服务商实际提供了加速。插话沿用已启动回合的配置。
- 会话路径 `/api/projects/{projectId}/chat-sessions/{sessionId}` 下的 `GET /context-usage?harness=…` 返回原生会话绑定和可选用量。有对应绑定且工程空闲时可 `POST /compact`，传递引擎及可用的模型和强度。压缩后刷新读数，聊天记录保留。无有效窗口与用量时不显示百分比。

### 2026-12-25 · 多引擎请求

聊天和创作请求可传 `harness`、`model`、`reasoningEffort`。取值见[引擎与模型参数](settings-ui.md)。显式无效选择禁止自动切换。ACP 在发送提示词前校验所选模型与强度，失败时结束本轮。ACP 的 `selection` 诊断来自会话最终回读，包含引擎、模型和引擎返回的可选思考强度。只读提问对 OpenCode 返回 409 `capability_unavailable`，手动压缩返回 409 `compact_unsupported`。

项目会话按引擎隔离原生绑定。切换引擎时，近期公开用户消息与助手答复可随项目上下文发给新引擎，最多 16 条，每条截取 1500 字符，排除当前用户消息、工具和思考内容。

创作作业的 `selection` 回显请求选择。创作助手历史的 `selection` 诊断只保存协议回读的实际参数。Codex 和 Claude Code 的入参不作为上游实际模型的证明。DSH 从请求头读取 provider、模型与强度，经过过滤和脱敏后保存。在同进程的同一会话省略请求头时，沿用上一次真实回读并标注来源。ACP 的上下文水位与计费用量分开，水位不会重复计入输入 token。

状态：**待评审冻结**。类型：`ChatSession`、`ChatMessage`、`ChatMessageCreateRequest`、`ChatStreamMessage`。
定位：工作台右栏的自然语言入口；对话可以只聊天，也可以触发任务。**对话不是任务状态源**。

## 1. 边界

- 定义会话、消息、流式回复、任务关联与附件引用。
- 不定义模型、prompt 模板、Agent 内部编排、工具调用细节。
- 消息文本只呈现给用户；**不得包含模型推理过程、内部工具日志、token 统计**。
- 任务状态仍以 `AgentTask` 为准；对话只记录「这条消息触发了哪个任务」。

## 2. 会话

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 会话 ID |
| `projectId` | string | 所属项目；对话不跨项目 |
| `title` | string | 标题；可由首条消息摘要生成 |
| `createdAt` / `updatedAt` | ISO 8601 | 时间 |
| `messageCount` | number | 消息数（分页展示用） |
| `demo` | `true`? | 演示数据 |

工作台从用户历史消息保留 `mode`。重试时若当前模式与原消息不同，提示先切回对应模式。只读讨论与制作请求见[工作台契约](workbench-source.md)。

端点：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/projects/{projectId}/chat-sessions?cursor=&limit=` | 会话列表（最近更新倒序，默认 50 条，每页 1–200 条） |
| POST | `/projects/{projectId}/chat-sessions` | 新建会话 |
| GET | `/chat-sessions/{sessionId}` | 会话详情 |
| DELETE | `/chat-sessions/{sessionId}` | 删除会话（消息软删除，可审计） |
| GET | `/chat-sessions/{sessionId}/messages?cursor=&limit=` | 历史消息（时间正序返回） |
| POST | `/chat-sessions/{sessionId}/messages` | 发送消息 |
| GET | `/chat-sessions/{sessionId}/stream` | SSE 回复流 |
| GET | `/projects/{projectId}/chat-sessions/{sessionId}/context-usage?harness=…` | 返回 `hasSession` 和可空的 `harness`、`promptTokens`、`cacheReadTokens`、`contextWindow`。 |
| POST | `/projects/{projectId}/chat-sessions/{sessionId}/compact` | 请求沿用当前选择的 `harness`、`model`、`reasoningEffort`。返回 `compacted`、`harness`、`message` 与可空的 `promptTokens`、`contextWindow`。 |

### 工作台手动压缩（2026-12-26）

- 现有接口不变。Codex 和 Claude 共用用量卡。菜单只打开卡片，用户点击卡内压缩操作才发起请求。要有匹配的原生会话，项目空闲时才可压缩。缺少 token 读数不等于没有会话。用量读取失败可以单独重试读取。
- 压缩期间后端持有项目操作锁，前端阻止重复提交。只接受同一项目、会话、引擎和消息数的结果。仅匹配引擎且 `compacted=true` 才显示成功，前后实测值均为正且有减少时显示差额。失败保留草稿，可手动重试。容量未知时不画百分比与容量条。

侧栏和「我的创作」新建项目时只创建空会话，不发送消息。首次创建会话未获确认时，前端保留项目 ID，不生成本地空草稿。点击「重试进入」先用 `limit=1` 读取该项目的会话，已有结果则复用，查到空列表才补建。列表读取失败可再次重试。当前会话创建接口没有服务端幂等保证，先读后建无法排除多客户端同时写入。

## 3. 消息

历史读取与发送共用 `GET / POST /chat-sessions/{sessionId}/messages`。两者都接受可选查询参数 `projectId`，表示调用方预期的项目。手动 Bot 每次读取、翻页和发送都带当前项目。服务端在读历史、回放幂等结果和追加消息前比对会话归属。项目不符与会话不存在均返回 404 `not_found`，不泄露所属项目，不写消息。省略该参数保持原有调用方式。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 消息 ID |
| `sessionId` | string | 所属会话 |
| `role` | `user`/`assistant`/`system` | 角色；`system` 只在内部使用，不下发展示 |
| `text` | string | 正文；Markdown 允许，渲染时防 XSS |
| `taskId` | string? | 该消息触发的任务 |
| `references` | AgentReference[]? | 结构化引用（场景/帧/区域/产物） |
| `attachments` | TaskAttachment[]? | 附件元信息 |
| `mode` | `"ask"`? | 用户消息的发送模式（2026-11-26 已实现）：`ask` 为只提问；修改工程与助手消息不出现 |
| `createdAt` | ISO 8601 | 时间 |
| `demo` | `true`? | 演示数据 |

`POST /chat-sessions/{sessionId}/messages`：

```json
{
  "text": "把开场字幕改成两行",
  "references": [{ "id": "scene:s01", "role": "target", "kind": "scene", "sceneId": "s01", "label": "s01 开场" }],
  "attachments": [],
  "constraints": { "preserveCamera": true, "preserveCaptions": false, "limitToSelection": false, "reuseExistingComponents": true }
}
```

返回 `202` + `{ message: ChatMessage, taskId?: string }`：

- 只是聊天：`taskId` 不出现，回复走 SSE。
- 触发任务：`taskId` 出现，消息与任务同时创建；任务状态通过 `/tasks/{taskId}/events` 订阅，不塞进对话流。
- 至多一个 `target` 引用；多个 target → `400 validation_error`。
- 空文本 + 无附件 → `400 validation_error`。
- 发送模式 `mode`（可选，2026-11-26 已实现，见 [frontend-cross-module §12.1](frontend-cross-module.md)）：缺省或 `"edit"` 为修改工程；`"ask"` 为只提问；其他值 → `400 validation_error`。`ask` 保存在用户消息上，历史接口读回；只在 `ask` 时并入幂等摘要。
  - 只提问这一轮强制只读：回复流照常在一次性源码副本里运行，提示要求只回答、不改文件；结束后副本**整份丢弃、不写回项目**（模型即使写了文件也不落盘），不比较指纹、不触发自动出片。助手消息的 `render` 固定为 `{ "state": "skipped", "message": "只提问，未修改工程" }`，按 §4 时序先写库再发 `render` 帧；这一轮失败时同样记这条结论。
  - 只读由后端保证，不依赖模型遵守提示；工作稿、实时预览读到的源码在这一轮前后一致。

## 4. 流式回复

`GET /chat-sessions/{sessionId}/stream`：

```
event: delta
data: {"type":"delta","messageId":"m2","delta":"好的，"}

event: completed
data: {"type":"completed","message":{"id":"m2","sessionId":"c1","role":"assistant","text":"好的，我会...","createdAt":"..."}}

event: task
data: {"type":"task","messageId":"m2","taskId":"t1"}

event: end
data: {"type":"end"}
```

- `delta` 默认追加文本；同一 `messageId` 按到达顺序拼接。可选 `replaceFrom` 为 UTF-16 字符偏移，表示从该位置替换尾部，用于重试或已提交段落修正流式临时文本。
- `completed` 给最终完整消息（以它为准，覆盖已拼接的文本）。
- Codex原生适配器识别`agentMessage.phase=final_answer`作为最终正文；公开`commentary`仍随delta进入过程说明，不再拼进最终回复重复展示。旧引擎不提供phase时沿用收集全部正文的兼容行为。
- DSH 多阶段的公开正文会依次保留，阶段内部允许无正文的连续工具调用。`status.phase=tool` 开始帧与消息的 `toolCalls[]` 可带 `textOffset`，标记调用发生时正文的 UTF-16 长度；实时和历史均按这些位置交替展示阶段正文与调用组。旧记录无偏移时保留原分区展示，不猜顺序。
- `done` 只表示整轮结束，不在首段阶段说明到达时提前发送。
- 思考按阶段分段：`reasoning` 帧在按阶段排正文时带 `textOffset`（发生时正文的 UTF-16 长度）与 `order`；`status.phase=tool` 开始帧与 `toolCalls[]` 也带同一套 `order`。同一正文位置上，思考与工具调用按 `order` 分先后（DSH 每一步是「思考 → 正文 → 工具」，这一步的思考与上一步的工具落在同一位置）。
- 落库消息与 `completed` 帧可带 `reasoningSegments: [{ textOffset, order, text }]`；`reasoning` 仍是整段拼接。旧消息没有分段，界面整块显示 `reasoning`；分段或工具缺 `order` 时同样不分段，不猜顺序。
- 过程诊断（2026-11-25 落库）：流里的 `diagnostic` 帧（`{ type:"diagnostic", kind, detail? }`，kind 为 `compaction` / `max-tokens` / `retry` / `interrupted` / `selection` / `permission` / `session_reset`）由后端按 kind 去重收集，同一种只留最后一条。落库消息与 `completed` 帧带 `diagnostics: [{ kind, detail? }]`；正常完成、停止、未完成都保存。没有诊断或旧消息时不出现该字段。前端读回时只认上述 kind，未知种类丢掉。
- 对话与制作 Agent 使用按工作块交流的指引：阶段开始前短述目标，完成、切换或遇阻时说明结果，同阶段可以连续调用工具，不要求逐工具旁白。规则写在项目 `AGENTS.md` 的「交流方式」一段（指引 v5，启动时自动升级带框架标记的旧项目）；工作目录的指引里没有这一段时，才拼进本轮消息兜底。模型内部推理仍与用户可见正文分离。
- 自动出片：会话属于项目、且这一轮改动了工程源码（`src/`、`public/`、`film.config.json`、`package.json`）时，后端在 `completed` 之后渲染一次，按顺序发 `render` 帧：`{ type:"render", state:"rendering", message }`，渲染期间每 15 秒一帧 `heartbeat`，最后 `state` 为 `rendered`（带 `version`、`artifactPath`）、`failed` 或 `skipped`（没有可用的 `film.config.json` 入口，或项目正在制作/渲染）。源码没变时不发。这一轮失败（非用户停止）时同样先渲染，`render` 帧在 `error` 之前。
- 出片结论落库（2026-11-26 已实现）：这一轮最终的出片结论随助手消息保存，历史接口 `GET …/messages` 的每条消息与 `completed` 帧的 `message` 里以 `render` 字段返回，形状与 `render` 帧相同（去掉 `type`）：`{ "state": "rendered" | "edited" | "failed" | "skipped", "version"?: 2, "artifactPath"?: "renders/….mp4", "message"?: "…" }`，没有的字段省略；没有结论（源码没变、只追问、旧消息）时不出现该字段。只存终态，`rendering` 不落库。`edited` 表示实时预览开着、只改了工作稿未出片。创作任务写入的助手回复另可带 `elapsedMs`（number，本轮 Agent 运行毫秒数，2026-12-06 已实现），前端用于过程折叠行的「用时」；旧消息没有该字段。
  - 对话流时序：回复先落库并发 `completed`（此时 `message` 里还没有 `render`），出片结束后后端**先**把结论补写到同一条消息，**再**发终态 `render` 帧；前端收到终态 `render` 帧后重读历史，一定已带 `render`。补写失败只记日志，帧照常下发。未完成的一轮（`error` 前已存下回复）同样补写。
  - 运行中插话（已实现，2026-12-06）：`POST /api/projects/{projectId}/creation-jobs/{requestId}/steer`，请求体 `{"text": "…"}`（非空、≤4000 字），响应 `{"delivered": boolean}`。`delivered=true` 表示已直接送进正在执行的引擎回合（Codex `turn/steer` 以当前回合 id 为前提；Claude Code 写入 `priority: "next"` 的用户消息），前端随后把这句话写入会话历史；`delivered=false` 表示本轮不在执行（排队中、已结束、正在停止或只提问轮），前端改为排队到本轮结束后发送。任务不存在仍按 `creation-jobs` 既有错误码返回。
  - 上传字幕结果（可选）。工作台只读取创作任务 `job.result.resources[]` 内 `kind=upload` 的 `speech`。来源为 `asr` 或 `user-srt` 时，可显示句数、字幕条数、没有检测到人声、模型暂不可用或失败。无音轨、缺字段或未知来源保持静默。摘要不代表成片已采用字幕。取消和重试针对创作任务，未提供单独控制转写的接口，也不因查看摘要拉取模型。
  - 创作任务（creation-jobs）保存的助手回复：出片成功带 `rendered`（`version`、`artifactPath`）；只改工作稿带 `edited`；Agent 改完、出片失败或被取消时回复照样保存并带 `failed`（`message` 说明原因）；`awaiting_info`（只追问、未改工程）不带 `render`。这类回复在 `completed` 之前就已带 `render`。
- `task` 可在 `completed` 前后出现；前端据 `taskId` 另开任务事件流。
- 流中错误：`event: error` + `ApiErrorDetail`；不得用半截文本冒充完成。
- 用户停止（2026-11-25）：`POST …/stream/stop` 关掉引擎进程后，最多等 5 秒，让这一轮把已输出的正文、工具调用、思考存成一条助手消息再返回 `{ stopped: true }`。这条消息带 `status: "stopped"`，正文不追加说明文字；流里只发 `stopped` 帧，不发 `completed`。什么都还没输出时不存。前端收到确认后保留界面上的半截回复、标「已停止」，再重读历史；没收到结果的工具调用显示「已停止」。正常完成或失败的消息不带 `status`。
- 一轮的运行与订阅分开：后端在自己的线程里跑一轮，每一帧带 `id`（这一轮内从 1 递增）存进缓冲；回复流请求只是订阅，先补发、再推后续，等待期间每 15 秒一帧 `heartbeat`。请求断开不影响这一轮，它照常跑完、落库、出片。没有前台时长、不再转后台（不再发 `background` 帧），只有一个 6 小时的防卡死兜底。
- 同一条用户消息只跑一次：再次订阅（含跑完之后）都是补发。可选查询参数：`attach=true` 只接上已有的一轮，没有就返回 409 `turn_not_running`，不新开；带 `Last-Event-ID` 时同样只接上；`rerun=true` 表示用户点了「重新执行」，上一轮跑完了也再跑一次。另一条消息的一轮还在跑时返回 409 `session_busy`。每个会话只保留最近一轮的缓冲，后端重启后清空。
- 没跑完的一轮（引擎失败、进程退出，用户主动停止除外）：已有正文或工具调用时存成一条回复，正文末尾标明「这一轮没有完成：原因」，先发 `completed` 再发 `error`。
- 断线重连：`Last-Event-ID` 为这一轮内的帧序号，从它之后补发。请求的序号早于缓冲里最早的一帧时返回 409 `turn_replay_expired`（实时缓冲已过期，结果从已保存的消息记录读）。
- 前端处理（2026-11-25）：`session_busy`、`turn_not_running`、`turn_replay_expired` 是终态码，报一次就停，不再重连；其余断线按传输抖动静默重连，用完重连次数才报错。`turn_replay_expired` 不当作失败：保留界面上已有的内容、结束流式态，强制重读一次历史。其他错误发生时回复已有正文、思考或工具调用，就保留并标失败，不删；`completed` 之后的 `error` 不改动这条回复。

## 5. 会话与任务的关系

- 一条用户消息最多触发一个任务；任务失败不删除消息。
- 任务的事件不回写对话文本（避免两份状态）；对话只显示「任务 #id · 进行中/失败」的引用卡片。
- 重试任务不新增对话消息；由任务页签发起。
- 删除会话不取消其任务；任务继续，但 UI 不再展示关联消息（服务端保留审计记录）。

## 6. 规则与边界

- 2026-11-28 原生引擎运行边界：Codex创作任务通过`runCreation`使用`workspaceWrite`文件沙箱，写入根指向本轮源码副本并保留原有临时目录；显式启用网络供本机渲染、素材与配音读取使用，不设置`dangerFullAccess`。该网络开关同时允许外部网络，并非仅回环白名单；普通问答`run`不应用此覆盖。HTML影片内部仍按`NativeFilm`的独立iframe策略隔离真实API与持久存储。策略传参和无模型浏览器探针已通过，完整制片复测继续。
- Agent 未连接：`503 agent_unavailable`；消息不落库（或落库标 `failed`），不得假装已发送。
- 不允许把模型思考过程、工具调用参数明文写进 `text`；只给结论与可观察动作。
- 附件必须先上传为 `Asset` 或上传会话，再以 `fileId` 引用；不在消息里传 base64。
- 已实现（2026-11-25）：`GET /api/uploads/{fileId}` 读回已上传的对话附件，**只放行** png / jpeg / webp / gif 四种栅格图片（按落盘扩展名定类型，带 `X-Content-Type-Options: nosniff`、`Cache-Control: private, max-age=30 天`）。非图片或文件不在返回 404 `not_found`，id 格式不对返回 400 `validation_error`，响应不含路径。前端用 `chat.attachmentUrl(fileId)` 拼完整地址给历史消息的图片缩略图；加载失败退回文件卡片。
- 对话历史是项目数据，跨项目不可见；不提供全局聊天列表。
- 演示模式的助手回复必须带 `demo: true`，并明确「演示模式，未连接 Agent」。
