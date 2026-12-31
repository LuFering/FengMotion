# Bot 界面契约

全局 Bot 与析境的工具会话见第 2.3–2.4 节，其余手动制作搭档沿用第 1–4 节的创作会话。工作台自动派遣和直接委托由后端创作域承载，见第 5–6 节。决策见 [Bot 复用创作作业](../../../docs/decisions/2026-12-25-Bot复用创作作业.md)。
类型见 `src/features/bots/model/types.ts` 和 `projectTasks.ts`。

## 1. 数据与持久化

| 项 | 规则 |
|---|---|
| 存储 | SQLite 的 `bot_definitions` 为跨项目成员配置的权威来源。`localStorage` 的 `fengmotion:bots:v1` 保留缓存、会话索引、直接对话记录与采用历史。 |
| 运行记录 | 每个成员在每个项目按 `startedAt` 倒序独立保留最近 20 条。额外保留仍在运行、状态未知和已采用的原文，撤销删除沿用同一规则 |
| 镜头来源 | `BotRun.shot?` 含来源 `botId`、`runId`、从零起算的行序 `index` 与 `number`、`name`、`scene` 展示快照。仅保存在本机，缺失或无效时按普通运行读取 |
| 读取失败 | 损坏或版本不符时按空列表显示，并显示 `saveError` |
| 写入失败 | 内存态保留，显示「Bot 未能保存到本机：…」，下次成功写入后清除 |
| 草稿 | 分配草稿、发送中状态和报错只保存在当前浏览器窗口内存，按项目与 Bot 隔离。跨 Bot / 工作台页面切换保留，刷新或关闭窗口不承诺恢复 |
| 同步 | 启动读取 `GET /api/bot-members`。首次迁移旧成员，配置写入 `POST /api/bot-members/sync`。离线编辑按成员 ID 合并。旧修订冲突保留本机副本，重新读取服务端配置。线程字段不参与注册。 |
| 角色文案 | 保留成员原始字段。内置制作搭档的首屏展示专长和建议，点击建议只追加草稿。 |

## 2. 制作搭档运行链路（消费的已有接口）

1. `POST /api/projects/{projectId}/chat-sessions`，标题 `Bot · {name}`。
2. `POST /api/chat-sessions/{sessionId}/messages?projectId={projectId}`，正文为渲染后的指令；`outputMode=ask` 时带 `mode: 'ask'`。
3. `POST /api/projects/{projectId}/creation-jobs`，带 `requestId`、`sessionId`、`userMessageId`、`intent`、`outputMode`、引擎选择；`skill` 为 `auto` 时不带字段，否则原样传 `none` 或技能 id。
4. `GET /api/projects/{projectId}/creation-jobs/{requestId}` 轮询；刷新页面后对非终态记录接回。
5. 停止：`POST /api/projects/{projectId}/creation-jobs/{requestId}/cancel`，界面显示「正在停止…」直到终态。

第 1、2 步失败时不写运行记录。读取同一路径的每页历史也带当前 `projectId`，见[消息契约](agent.md)。读取失败时保留出错提示和重读入口，阻止发送。

**口语输入与提问卡**。时长可由项目提供，用户只需写自己的想法。首轮沿用角色模板，追问保留用户原话。只读 Bot 仅在提交创作作业的 `intent` 中补充交互规则，要求模型在用户想自己选或缺少关键决定时返回可点击的 `question-form`，其余情况直接交付正文。规则不写进会话消息、`BotRun.prompt` 或草稿。提问卡答案和改工作稿的作业原样提交。普通列表不自动转换成选项。

**追问**：首轮建会话后记入 `Bot.threads[projectId] = sessionId`（旧数据的单条 `thread` 读取时迁移）。同一项目、上一轮已结束时，后续发送跳过第 1 步，直接往该会话发原话（`turn: 'followup'`）。发消息返回会话不存在时，只清空当前项目的映射并保留草稿。「新对话」也只清空当前项目的映射，旧运行保留在头像下的项目任务记录里。

**运行记录新增字段**：`userText`（对话里显示的用户原话或输入摘要）、`turn`（`brief` / `followup`）、`phases`（运行中真实收到的阶段原文，去重，最多 12 条）。旧数据读取时补齐：`userText` 取 `prompt` 首行，`turn` 为 `brief`，`phases` 由 `phase` 推出。

## 2.1 手动稿件追加到项目方案

1. `GET /api/projects/{projectId}/workflow/drafts/decisions` 读正文与 `sha256`（文件不存在时为 `null`）。
2. 追加一节：`### {Bot 名} · {交付物} · {M月D日}`，正文含 time、author、source（Bot 与请求编号）、status 与结果原文；不改动已有内容，缺「## 记录」段时补上。
3. `PUT /api/projects/{projectId}/workflow/drafts/decisions`，`{ content, baseSha256 }`。

| 响应 | 处理 |
|---|---|
| 200 | 记录 `BotAdoption`，任务状态变「已采用」 |
| 409 `draft_conflict` | 重新读取后追加，只重试一次；仍冲突提示「项目笔记刚被改过，请稍后再采用」 |
| 409 `project_busy` | 「项目正在制作，等这一轮结束再采用」 |
| 400 `workflow_not_initialized` | 「这个项目还没写下原始需求，先去工作台开始创作」 |

后端变更：工作稿白名单由两份扩为三份（`lookdev-brief`、`film-plan`、`decisions`），列表固定按此顺序。`prompt.original`、`corrections` 等只由后端写的文件仍返回 404。

## 2.2 任务状态

`taskStateOf(bot, projectId, runs, adoptions)` 只看该 Bot 在该项目的记录：无运行 `idle`；最近一轮未结束 `running`；最近一轮失败、状态未知或等补充 `attention`；最近一条完成结果晚于最近一次采用 `review`；否则有采用 `adopted`。

## 2.3 全局 Bot 与项目协作

2026-12-30 · [工具会话与审批边界](../../../docs/decisions/2026-12-30-Bot工具会话与审批边界.md)。顶栏、全局对话和析境直接发送用户原话。明确点名其他制作成员仍可转入其同项目草稿。全局对话沿用工作台模型选择，析境可单独选模型。项目与工作台会话在发出时固定。

| HTTP | 输入与返回 |
|---|---|
| `POST /api/bot-sessions` | 必填 `requestId,actor,text,harness,view,theme`，可选 `projectId,model,reasoningEffort,focusedEnv,directorSessionId,instruction,disabled,automaticFingerprint`。主体为 `global` 或 `environment`，析境必须有项目。正文限 12000 字。`disabled` 只可缩小工具范围。返回实际 `requestId`，重试可能带 `duplicate:true`。 |
| `GET /api/bot-sessions/stream?projectId=…` | 省略项目表示独立的应用对话。SSE 事件 `bot_session.snapshot` 带 `items` 和 `roster: {actor,tool}[]`，后者为此作用域的工具绿灯。断线只重读，不补发消息。 |
| `POST /api/bot-sessions/{requestId}/decision` | 用户提交 `{approvalId,decision,reason?}`。仅接受 `allow_once / allow_session / deny`，原因限 500 字。界面效果使用下节的认领协议。 |
| `POST /api/bot-sessions/{requestId}/stop` | 停止当前回合，取消待审请求。已经执行的工具不自动回滚。 |
| `POST /api/bot-sessions/revoke?projectId=…` | `{actor,tool}` 收回对应工具绿灯。没有直接创建绿灯的接口。 |

同一项目同一主体仅一个运行中回合，重复忙请求返回 `409 turn_busy`。非法主体、编号、参数或审批返回 `400`，已结算或过期票也可能返回 `409`。快照包含最近 36 条记录和仍在运行的回合，按创建时间排列。每条含 `requestId,actor,projectId,text,automatic,createdAt,state,steps` 及可选 `directorSessionId,thinking,approval,reply,error`。状态为 `running / done / failed / stopped / interrupted`。步骤为 `{tool,result?}`，结果带事实标记或错误码，过长的普通结果只展示标为截断的摘录。模型正文单列。服务重启遗留回合显示中断。下轮注入同主体同作用域最近八条已完成对话的限长摘要与来源引用。

回合失败时，`error` 是可直接展示的中文提示，区分 Codex 未确认工具隔离、模型超时、限流或容量不足、工具响应格式无效、调用次数用尽、来源或授权变化和其他连接或配置错误。前端保留已完成的工具结果和事实卡。用户停止仍为 `stopped`。诊断原因和分类仅记录在服务端，前端不按提示文本分支。

## 2.4 工具审批与界面确认

| 等级 | 能力 | 约束 |
|---|---|---|
| L0 | `app_state`、`projects_list`、`env_sources_list`、`env_project_list`、`env_diff`、`env_list / env_read / env_search` | 默认直通。应用和项目查询只给全局 Bot。环境原件须有当前项目有效授权。 |
| L1 | `app_navigate(view)`、`app_set_theme(theme)`、`app_settings(updates?)`、`project_open(projectId)`、`workbench_prefill_draft(projectId,text)` | 枚举页面与主题，预填限当前项目且保留现有草稿。析境只能预填。 |
| L2 | `project_create(name)`、`workbench_start_creation(projectId,text)`、`env_attach(sourceId,name?)`、`env_refresh(envId)`、`env_capture(envId,steps?)` | 创建与发起制作仅给全局 Bot，导演接手后仍受工作台审批。环境写入沿用宿主已授权的参数，禁止传入路径、任意地址和项目覆盖字段。 |

- `approval` 复用 `PendingApprovalStore.ApprovalRequest`。L1/L2 的 `detail` 是包含 `project,target,arguments` 的脱敏 JSON 字符串。等待上限五分钟。拒绝、超时返回工具错误，原回合可继续解释。单次票只消费一次。`allow_session` 在此接口中持久化到项目、主体和工具。全局代调 `env_*` 与析境共享环境授权。工作台权限模式独立。
- `kind: "client_effect"` 只用于已授权的应用效果。`toolName` 与 `detail` 分别为工具名和参数 JSON。窗口先提交 `decision:"claim"`，只有拿到 `{claimed:true,claim}` 的窗口可以执行。校验页面、项目和导演会话后，携带同一 `approvalId,claim` 回传 `allow_once` 或 `deny`。没有确认时向模型报告未确认。
- 页面与主题的撤销回调仅在执行窗口有效。按 `requestId` 保存最近 25 个有可撤销操作的回合，回合结束后点一次按执行逆序逐步恢复。若页面、项目或主题已经变化，跳过冲突及更早的同类操作，继续恢复其他状态。撤销记录消费一次，不写入历史快照。
- 项目名、环境别名、草稿及实拍标签可以使用与用户名相同的普通词或词义示例。服务端在审批前拒绝路径、`normalizedPath` 和凭据特征，返回工具错误 `invalid_arguments`。普通审批详情、模型上下文和历史仍做输出脱敏。
- 本机 `fengmotion:agent-access:v1` 保留未迁移专员策略、指派与至多 60 条本地操作摘要。旧全局绿灯不会迁入服务端。设置可禁用后续调用。用户手动菜单只允许页面、主题、设置、打开项目和显式引用草稿。其他制作成员继续使用现有项目和本地专员审批。
- 工作台检测到过期环境时，若已获刷新绿灯则传 `focusedEnv` 与 `automaticFingerprint`。服务端按项目、环境、当前指纹生成唯一请求编号，重查指纹和绿灯后刷新一次。随后只开放目标环境的只读工具。无绿灯时点击提示进入普通会话。

## 2.5 工作台 Bot 入口与返回位置

- 「编排」复用项目任务快照、班底操作及本机任务与采用记录。未连接班底时仍可分配本机任务和管理成员。顶栏的「在右侧编排中查看全部」与对话待看提示均进入编排。
- 「版本 → 执行日志」按项目合并服务端委托与本机运行。若创作作业的请求号与 Bot 运行相同，只保留可定位成员的 Bot 项。打开任务时带上项目和可用的成员、任务或运行标识。

- 工作台顶栏的 Bot 菜单按当前 `projectId` 展示手动分配的任务和本机采用快照，不按项目名猜测关联。任务列表每位成员最多一项，优先列出当前运行和需处理状态。历史会话已变化时只打开成员记录，不伪装成当前会话。
- `BotLaunch` 是 App 内一次性导航意图，包含项目、Bot 与目标视图；镜头和执行流入口还必须带 `runId`。Bot 页面再次校验成员、运行、项目、会话及分镜来源，校验失败不猜镜头，返回角色记录或普通对话。未知运行状态提供只读重查，不重复提交。
- 从工作台分配时先选项目成员，再打开可编辑确认卡。卡片显示交付物、负责人和「只回复」或「会修改工作稿」，首轮正文在卡片上方预览。关闭选人菜单或切换项目会结束这次分配意图。成员选择或查看卡片本身不会提交创作作业，用户确认后才沿用 Bot 的现有会话与创作作业链路。
- 已采用记录可预览全文，标准四列表格可切到仅口播。点击「放入草稿」只向当前工作台会话追加文字，绝不自动发送。若引用全文已在最新草稿中则不重复添加。没有对应的本机完成原文时只显示静态标题与采用时间。
- 离开 Bot 返回工作台时固定进入 Bot 菜单打开前的项目与会话，包括当时没有工作台会话的情况。Bot 后续新建的会话不能替代空会话位置。草稿与发送状态跨页面留在当前窗口内存，刷新或关闭窗口后不承诺恢复。
- `awaiting_info` 作业只有在 `ask` 模式下带非空普通回复正文时才在前端归为 `completed`，可查看和采用；`question-form` 或 `ask-question` 结构标记仍表示待补充。该兼容只处理前端 Bot 展示状态，不更改创作作业服务端状态。

上述本机配方入口沿用原存储，顶栏同时提供第 6 节的项目委托。`bots-workbench.test.mjs` 覆盖本机草稿发送竞态、空会话固定、镜头来源及采用记录模型；视图交互由 Chromium 回归核对，详见本台账 2026-12-25 项。

## 2.6 顶栏成员点名与待确认草稿

「创作搭档」在灵动岛左侧常驻。展开显示当前项目、全局 Bot 和成员列表。选中成员时，Bot 页原地切换对话，其他页面通过导航守卫进入 Bot 页。这里只切换对话，不创建成员、提交任务或自动指派。

- 常驻栏只投影现有实况和前端待处理操作。项目委托按 `projectId` 和名册 ID 匹配，本机对话按成员 ID 匹配。审批归属须同时匹配项目、会话和请求，缺少会话标识的工作流仍按项目和请求去重。全局 Bot 不占搭档位置，未指定成员的界面操作使用该界面图标。
- 同一成员只显示最需处理的一条。审批、待补充、待应用、异常排在执行和排队之前。初始历史、演示数据、已断开或取消的委托不点亮头像。完成状态沿用主岛的短时保留，悬停、键盘聚焦或展开名单期间可继续查看。
- 点头像或名单内的状态文字按原实况 ID 定位。点名单中的姓名进入对话。点本机审批角标仅恢复原卡片。窄窗切到其他项目实况时保留项目名。角标不保存问题正文，不创建额外任务流，不改变授权或代替用户作出决定。

顶栏可按当前项目点名内置成员或自定义成员。只浏览未保存模板不会写入本机；拖放或粘贴普通文本并明确选择角色后，才准备对应成员的本机窗口草稿。首轮放入主输入项，已有会话沿用文字追问草稿。项目时长保留，原有文字和选填字段保留。正文不进入顶栏节点。运行中或正在发送的成员拒绝新投递，可直接改选其他成员。草稿经导航守卫进入原有任务确认卡，由用户编辑、确认、取消或发送。点名、投递和搜索只预填草稿。对服务端已经建立的委托，横向实况另提供明确的操作按钮。

拖入普通文本时锁定项目，悬停约 240ms 只预览成员。拖稿移到右岛并停留 480ms 可翻到下一组成员，提前移开取消，每次停留只翻一组。松手时才读取正文。明确横移并在已高亮的头像上松手可直接选人。原地松手、快速放下或粘贴都保留待选状态，未选成员前退出即丢弃这次临时文稿。忙碌校验按项目和成员隔离，进入任务卡前再次核验。忙碌时头像带时钟标记，松手保留该成员的焦点，仍可用方向键换人。

工作台工具回执按项目、会话、请求与 taskId 关联，成员按 botId 匹配内置模板或自定义配方。旧逐行字数工具保留专用语义。项目委托使用第 6 节的快照，运行状态优先于本机历史。相同父子委托只显示一份运行进度。

横向实况的「停止」按任务 ID 取消。「采用」要求当前仍为 delivered 且 sourceHash 相同。「忽略提醒」只隐藏本窗口的提示，候选仍可在成员页查看。未回答、没有文件选择要求且服务端提供 choices 的追问，按 previousTaskId 和 answer 续答。连接失效或状态变化时禁用写入。历史记录只提供定位。

## 3. 状态映射

| 作业 `state` | Bot 运行状态 | 语义键 |
|---|---|---|
| `edited` / `rendered` | `completed` | done |
| `awaiting_info` | `awaiting_info` 或有普通正文时恢复为 `completed` | waiting / done |
| `failed` / `interrupted` | `failed` | failed |
| `cancelled` | `cancelled` | idle |
| 其它 | `running` | running |
| 轮询抛出 `CreationOutcomeUnknown` | `unknown` | waiting |

Bot 派生状态优先级：运行中 > 上次失败 > 草稿 > 受阻（引擎不可用）> 就绪。引擎「检测中」不下结论。

## 4. 在线验收（2026-12-26）

前置条件为 JDK 21、当前代码构建的后端 JAR、可用的 Playwright Chromium 和已登录的 Codex。可用 `JAVA_HOME` 指定 JDK，Playwright 需可由 Node 解析。在 `frontend/` 执行以下命令。此测试会调用在线模型，常规 `tests/*.test.mjs` 不包含该脚本。

```bash
npm run build
node tests/bots-live.browser.mjs --live ../backend/target/fengmotion-server-*.jar
```

- 脚本在临时目录启动独立数据库和项目，使用随机回环端口及全新的浏览器上下文。测试结束关闭 Chromium 与后端，临时目录保留日志、截图和测试项目。模型选择只写入测试上下文。
- **已通过**。首轮输入「想给山里的茶园拍条春天采茶的小视频，茶篮上那根蓝丝带要拍到。」追问只提「茶篮上那个小细节」，核对新版旁白是否沿用。手动采用后让用户从晨雾与夕阳中选，核对作答后的旁白，再从执行流停止第五轮。采用前后与停止后分别核对项目笔记。
- **已查验**。脚本启动时检查模型目录，逐轮核对 Bot 运行及作业请求选择，并在正常结束时对照会话消息和作业正文。作业的 `selection` 只回显请求。此次另行核对隔离会话的五条 Codex `turn_context` 记录，均为指定模型和强度。
- **已通过**。双项目回归另测同一成员在灯塔项目新建独立对话，回到原项目后核对采用、作答和停止记录。该回归用真实 Codex 调用，按会话、项目和请求编号核对作业与消息，详见[核验记录](../../../backend/docs/audits/2026-12-26-Bot派遣核验.md)。
- **未执行**。用例覆盖用户明确要求选择的情况，未覆盖模型自主判断信息缺失、原生提问工具或其他引擎。

## 5. 工作台回合内派遣（P0-1）

- 工作台对话的执行摘要依据已成功的 `fm_bot_dispatch` 显示参与成员。按 taskId 合并同轮重复委托及后续状态，不同委托分别计数。第 6 节的三类工程任务显示成员、能力和该轮最后记录的状态。旧字数报告仍显示「小字 · 字幕检查」。仅查询成员或派遣失败时不标记参与。展开可看发现、委托、状态、取回、停止和采用的实际记录。历史消息不跟随回合结束后的手动采用更新，最新状态以当前项目的任务详情为准。
- 工作台 [creation-jobs](workbench-source.md) 改稿显式启用 `botDispatch`。Codex 新建与恢复线程均传 dynamicTools。Claude Code、OpenCode ACP、DSH 等可用整条 JSON 响应 `{"fm_bot":"fm_bot_list","arguments":{}}` 调用本轮工具。可兼容只包裹该对象的一层 json 代码围栏。只接受受支持的调用、无额外字段和尾随内容，最多 32 次交换。工具轨迹只记录宿主返回的标识、状态与错误码。普通提问、工作流与技能步骤不启用。精确源码目标在隔离工作区执行，禁止 Bot 直接采用。
- 服务端在 Codex 的 `item/tool/call` 中逐次核验线程、回合和本次委托作用域。客户端无需调用额外 HTTP 端点。工具调用记录沿用助手消息的 `toolCalls`，只记工具名和任务标识、状态或错误，不复制字幕正文。输入内容仍会随原始会话发送给选定模型。
- `fm_bot_list` 返回内置小字 `subtitle` 的能力 `subtitle.line_length.v1`。`fm_bot_dispatch` 接收 `botId`、`capability`、`key`、`text`、`maxChars`。每轮最多 8 个键，键须匹配 `[a-zA-Z0-9._-]{1,64}`。正文上限 16384 个 UTF-16 单元、256 行，每行限制为 1–200 个 Unicode 码点。保留行内空格、标点和中间空行，末尾换行不额外计行。
- `fm_bot_status`、`fm_bot_result`、`fm_bot_cancel` 必填本轮 `taskId`。状态为 `queued`、`running`、`cancelling`、`cancelled`、`delivered` 或 `failed`。已交付任务重复取消仍返回已交付。父回合取消或结束时停止未完成任务。进程重启不重放。 状态可传整数 `waitSeconds`（0–8，缺省立即返回，建议 5），结果可传 `untilReady:true` 等待最多 30 秒。两者均在回合锁外等待，中断唤醒。返回对象在 JS 沙箱被封成字符串时先 `JSON.parse`。
- 取回已交付结果时返回 `artifact`（项目相对路径）和已核对的 `report`，含输入指纹、父请求、会话、项目、成员、任务、能力、字数限制、每行字数及从 1 开始的超限行号。报告保存在 `.fengmotion/bot-reports/`，未接入视频版本。在线验收见[核验记录](../../../backend/docs/audits/2026-12-26-Bot派遣核验.md)。
- 同一轮同键同内容复用任务，换内容返回 `task_idempotency_conflict`。其余工具错误包括 `invalid_arguments`、`capability_unavailable`、`task_not_found`、`turn_closed`、`task_budget_exceeded`、`report_failed` 和 `report_unavailable`，通过原生工具结果返回。报告在取回时缺失或内容不符，返回 `report_unavailable`，不交付未经验证的文件。

## 6. 工作稿工程委托

使用同一工作台入口。工具键和预算与字数检查共用。工程类 `fm_bot_dispatch` 传 `{key,botId,capability,input}`，input 为对象，序列化上限 16384 个 UTF-16 单元，拒绝能力未声明的字段。项目、父请求、会话、版本和工作稿指纹由服务端绑定。

同键换内容仍返回 `task_idempotency_conflict`。不同键各占一个键名额，若同回合的项目、会话、父请求、成员、能力、版本、工作稿指纹、原问题及有效输入一致，则返回同一 taskId。先核对授权和续答，再比较默认行宽、public 相对路径等有效值。未获用户确认的猜选字幕轨会被移除。重复状态查询、取回和停止均指向同一任务。用户回答问题后会在新回合产生带 previousTaskId 的独立任务。

| 成员与能力 | input | 交付与约束 |
|---|---|---|
| 小羽 script / script.outline.v1 | text | 根据原稿整理分镜与口播，返回 copy。 |
| 阿墨 polish / copy.polish.v1 | text | 润色原稿，返回 copy。 |
| 白白 review / render.repair.v1 | entry、compositionId | 静态核对 registerRoot 与 Composition，只修正失效的 film.config.json 字段。多个目标需确认，动态注册无法判定时报错。交付入口、合成、帧号与变更文件。 |
| 小帧 visual / asset.repair.v1 | missing、replacement、expectedSha256 | public 下的 PNG、JPEG、GIF 图片。缺件、替代图与原件指纹由当前请求确认。可用本轮明确指定的画面附件。无唯一原件时返回问题和最多 12 个路径。交付 missing、replacement、match、sha256、referencedBy 和变更文件。 |
| 小字 subtitle / subtitle.reflow.v1 | track、maxChars（整数 2–80，默认 16） | staticFile 引用的 captions/ 句级 JSON 或 SRT。只允许变更换行，写入两种副本并替换引用。多轨或两行放不下时追问。 |

- `GET /api/projects/{projectId}/bot-tasks` 按更新时间倒序返回最近 100 项 `{items}`。包含 taskId、projectId、sessionId、requestId、botId、capability、baseVersion、sourceHash、state、summary、updatedAt。按阶段附加 question、field、choices、previousTaskId、error、changedFiles、frames、candidateHash、afterHash 或 checkpointId。按第 6.5 节公开需求、证据与相对引用，隐藏内部执行参数与私有快照路径。工具轨迹只保留标识、能力、状态和错误码。
- 状态从 queued 到 running。awaiting_info 只返回问题，下一轮 input.previousTaskId 需匹配项目、会话、能力、原指纹和版本，并带用户确认的答案。失败 failed，停止 cancelling → cancelled，重启后未完成任务 interrupted。无变化 unchanged。通过试渲的改动为 delivered，写回后为 applied。未改稿时父作业可为 awaiting_info，子任务状态单独读取。
- 工程查询与取回立即返回最近状态。未完成时继续查询，结束父回合会停止未完成的任务。本轮先 `fm_bot_result` 取回，明确授权后 `fm_bot_apply({taskId})` 才能写入。缺取回或确认返回 result_required、confirmation_required。只检查或要求先看候选不自动应用。已应用代表工作稿发生变更，出片另走 render-jobs。
- `POST /api/projects/{projectId}/bot-tasks/{id}/cancel` 停止排队或执行中的任务。已结束任务返回原状态。`POST …/{id}/apply` 接收 `{sourceHash}`，取项目写权，核对版本、原稿和候选后建立检查点。两者均返回本项目单项视图，重复采用不重放。异项目任务 404 task_not_found，忙碌 409 project_busy，输入过期或未交付 409 source_changed，候选损坏 422 snapshot_corrupt。同版工作稿变化后按内部文件清单对比。未涉及的改动保留。原字幕或替代图片被修改、删除，或同文件存在不相容的修改时，返回 409 merge_conflict 与 file。旧候选缺少基线时拒绝跨稿合入。合并副本需重新试渲并在写锁内再次核验。

### 6.1 项目成员与任务流

下表相对于 `/api/projects/{projectId}/bot-tasks`。任务视图隐藏 input、dispatch、patch、snapshot 和 previews，可能包含 role、botName、trackId、mode、manual、advisory、userMessageId、scope、selection、diff、pins、previewCount 或 copy。只读稿件和只建议候选返回 reviewed，不可采用。

| 方法与路径 | 输入和结果 |
|---|---|
| GET /stream | SSE 事件 bot_task.snapshot 带 {items,roster}。首次连接和变化后发送，慢连接合并中间变动，每 15 秒发送心跳注释。仅任务状态变化时复用当前连接的名册，重连或名册变动时重新读取。 |
| GET /crew | 返回 {members,architect,environment,bindings,helpers,detached?}。成员包括 botId、role、name、capability。helpers 列出挂载的辅助技能及其固定修订。 |
| POST /members | {id?,name,role,instruction,harness?,model?}。名称 1–32 字符，偏好最多 600 字符，role 复用五个注册职责。可继承当前引擎或指定 codex、claude、opencode、dsh-sdk。每项目最多 100 名自定义成员，返回 roster。 |
| POST /bindings | {trackId,botId,maxChars,mode,track?}。最多 200 条。行宽 2–80。advisory 只建议，review 人工采用，auto 仅适用于指定 captions/ 下 JSON 或 SRT 的字幕成员，返回 roster。 |
| POST /bindings/disconnect | `{trackId,botId?,taskIds?,keepBinding?}`。有绑定时须带当前成员，已改派返回 409 `binding_changed`。仅关闭结果可传 `keepBinding:true`。任务必须属于同一项目同一轨道，返回更新后的名册。 |
| POST 基路径 | {key,botId,trackId?,maxChars?,text?,harness?,model?,reasoningEffort?,selection?,scout?,previousTaskId?,answer?,mentionedBotId?,sessionId?,userMessageId?}。键格式沿用第 5 节，按项目幂等。selection 为不超过 1024 字符的对象，支持 atSeconds 和 span.start 选帧，不授予文件权限。返回任务视图。 |
| GET /{id}/previews | 按需返回至多三条 {frame,jpeg}，jpeg 为 Base64。无画面返回 404 preview_unavailable。 |

直接委托不创建主创作业。同项目直接派单时检查在途上限 8，超限返回 429 task_budget_exceeded。引擎任务和直接委托共用三个执行名额。参数错误返回 400 invalid_arguments，未注册成员返回 422 capability_unavailable。续答以 previousTaskId 和 answer 重新派单，复核项目、成员、会话、版本、原稿和选项。同一条追问只接受一次答复，同键重试返回原任务，重复使用不同请求答复返回 409 task_already_answered。自动采用前再次检查字幕路径、行宽与规则，成功后仅更新仍指向原字幕的绑定。

### 6.2 工作台与角色空间

- 同轮需要修复入口时先委托白白，再委托字幕或补图。依赖修复配置的候选返回 `entryTaskId`。未先采用对应配置时返回 409 `entry_repair_required`，不写文件。候选清单不包含借用的配置，合入时复核配置内容并再次试渲。
- 白白收到 `selection.beforeRender=true` 后，在常规抽样之外对有引用的字幕做逐帧布局检查。任务 `beforeRender` 标识该次检查。`captionFrames` 记录收到测量数据的帧数，`captionWarning` 提示覆盖缺口。越界钉沿用 `kind=subtitle` 和秒制左闭右开区间。可解码的成片混音在浏览器本地逐声道测量，不上传原始音频。

- 同一项目的工作台、工作流、成员页和顶栏共用一个订阅。断线后回读 GET 清单，暂停采用并按 1–30 秒退避重连。最后一个订阅者离开后跟踪运行中的任务，空闲 1.5 秒释放。顶栏、轨头和对话卡读取同一快照，按项目、会话和 userMessageId 归属消息。
- 轨道可选成员和规则，班底模板只填空闲轨道。画布选区可附带文字与帧位置，选区指纹过期返回 source_changed。字幕核验优先抽取实际断行处。自定义角色可被 fm_bot_list 发现。轨道成员列表优先使用跨项目定义，保留旧项目成员。
- 待答卡按 choices 提交续答。已答状态由同项目、会话、成员、能力的 previousTaskId 推导。采用后工作台刷新工作稿和预览。出片前审片按项目临时开启，跟随续答，确认时重新读取版本与工作稿指纹。
- 黑帧和低细节提示来自抽样。字幕提示基于实际引用的字幕文件、每行 16 字与两行规则。成片低音量和近满幅提示仅在有对应成片音频数据时生成。每个问题钉有独立标识，定位时将该条时间、问题与轨道放入主创草稿。字幕派修传 selection.reviewTaskId 和从零开始的 pinIndex，不带 trackId 或 previousTaskId，后端核对项目、成片版本和工作稿指纹，按记录中的字幕路径委托小字。过期返回 409 source_changed，索引无效返回 400 invalid_arguments。

### 6.3 成员、联结与明确点名（2026-12-28）

- `POST /api/bot-members/sync` 接收 `{members, removed, revision?, recipes?}`，返回 `{saved:true, revision}`。成员执行字段为 `{id, name, role, instruction, harness?, model?, reasoningEffort?}`。`recipes` 按成员标识保存可编辑的头像、输入项、指令、偏好等定义，排除 `threads` 和任务内容。写入带服务端修订号，旧客户端可省略。
- 析木单列在 `roster.architect`，不进入五种工程执行器的派单清单。GitHub 导入直达「设置 → Bot 与权限 → 轨道编排」中的析木，模型与思考强度沿用普通成员的跟随规则。解读偏好保留原配方的占位符，编辑和发送解读反馈时仅使用可见文字。
- 时间范围与折叠组始终使用分类图标，汇总数字按已联结轨道去重。具体轨道只有持久绑定、执行中、未答追问、待采用交付或待看建议才展示联结。任务依据精确 `trackId` 匹配。已采用、停止、失败、已答复、无改动和已关闭的单次任务不保留头像。
- 断开会撤销该轨绑定，将本次关闭的任务 ID 放入项目的 `detached` 列表，保留最近 100 个。顶栏仍能核对任务和候选，停止运行另用取消接口。已断开或规则已变的任务不再沿用旧规则自动合入。
- 显式点名的派单要求 `mentionedBotId === botId`，`sessionId` 和 `userMessageId` 匹配本项目的用户消息。正文 `text` 最多 8000 字符。选区含 `selection.sourceHash`，可含 `clipId` 和毫秒 `timeRange`，片段必须携带顶层 `trackId`。点名与续答互斥，续答沿用原会话及选区。未经持久授权的点名默认人工采用。

### 6.4 角色首页与成员服务（2026-12-28）

- `GET /api/bot-members` 返回 `{revision,members}`，成员可含 `recipe`。服务启动或首次读取补齐五位制作成员及析木、析境，缺少详细配方时用内置表单补齐显示字段。首屏不要求先打开 Bot 页。全局配置独立于项目轨道和挂载关系。
- `GET /api/bot-members/presets` 读取 `{revision,items}`。设置中的默认方案编辑器通过同路径 POST 提交完整的三套 `{name,maxChars,mode,roles}`，按分类配置成员，空字符串表示跳过。`POST /api/projects/{projectId}/bot-tasks/bindings/free` 接收绑定数组，返回名册和 `assigned`。服务端跳过已有绑定和占用中的轨道。`POST .../bot-tasks/helpers` 可传 `{botId,skillId,revision,remove:true}` 卸载。
- `POST /api/bot-members/trial` 接收 `{name,instruction,text,harness,model?,reasoningEffort?}`，返回 `{engine,model,elapsedMs,text}`。样本限 1200 字符。使用独立只读模型调用，不创建项目任务。参数错误为 400 `invalid_arguments`，并发超限为 429 `trial_busy`，没有有效输出为 422 `trial_failed`。
- 文稿派单采用 `script.outline.v1` 和 `copy.polish.v1`，兼容 `polish.copy.v1`。受控上下文含项目名、规格、创作约束、工作稿摘要、素材总数和至多 64 项上传清单。支持时附带当前帧和 PNG 或 JPEG 文件，图像总数上限 4。原始上下文不进入公开任务快照。
- `bot_task.snapshot` 仍是完整快照。任务附带 `engine`、`model`、`startedAt`（Unix 毫秒）、`elapsedMs` 和 `phase`。`bot_task.preview` 的 `{taskId,text}` 只替换运行中任务的临时尾段，允许丢弃，终态以快照为准。取消和重连不改变原工程采用契约。
- 首屏沿用居中角色和一体式输入框。已有委派时直接展示中央时间线，标识「工作台派遣」「轨道委派」「直接对话」。工作台可带 `projectId`、`registryId`、`taskId` 和 `trackId` 定位任务或配置。返回携带来源会话、轨道、片段、秒数及可选草稿，不会自动发送。没有项目时仅开放成员、方案、技能和试跑。

### 6.5 透明回执与析境

**已查验**　2026-12-30。挂载、刷新与补拍由第 2.3–2.4 节工具会话执行。挂载返回来源及文件、路由、组件和资产概览，刷新返回[结构化差异](project-environment.md)，补拍返回新图片及依据。对话中可继续要求补拍或引用变更预填导演草稿。工具事实与模型回复分开显示。旧项目任务的回执保留原有只读投影。

**已查验**　2026-12-29。项目任务列表、直接派单响应、`bot_task.snapshot` 和主 Harness 的 `fm_bot_result` 复用同一只读投影。工作台只允许按本轮任务 ID 取回结果，`fm_bot_status` 和工具执行日志保留简略状态。旧记录读取时按可用字段补齐，无法追溯的正文为空字符串，无引用时返回空数组。

| 字段 | 约束 |
|---|---|
| `upstreamInput` | 对象，`requirement` 为脱敏需求，可含委托原文 `text`、`baseVersion`、`sourceHash`、目标文件、轨道、`skillId`、`envId`、`manifestPath`、`syncedAt`、页面地址和声明步骤。续答保留原始需求和 `previousTaskId`。 |
| `evidence` | 字符串数组，含来源文件与行号、实拍页面或 DOM、试渲帧和核对依据。 |
| `downstreamArtifacts` | 字符串数组，含项目相对路径或 `bot-tasks/<id>#diff`、`#pins`、`#copy` 等回执内定位。 |
| `authority` | `fact` 表示事实或核验记录，`advisory` 表示独立建议或文稿，`candidate_patch` 表示工程候选。采用仍需符合原有状态、确认和指纹规则。 |

- `roster.environment`（析境）与 `roster.architect`（析木）均在架构类，不能绑定轨道或写入视频源码。析木可由主回合通过 `skill.inspect.v1` 和 `input.skillId` 读取接入核验结果。
- 工作台点名及 `fm_bot_dispatch` 的 `env.scout.v1` 仅接受 `envId,mode,text`。无歧义时可自动选择目标，多来源无法唯一匹配时返回 `awaiting_info`。`index` 只查已有事实，`advisory` 仅向该环境的只读工具提问。旧派单接口拒绝 `attach / refresh / capture`。工作台不能通过委托取得环境写入权。
- 工作台和析境的原件读取共用 [env_list、env_read、env_search](project-environment.md)，不接收项目根路径。用户手动连拍仍使用环境 HTTP 接口。旧任务按 `taskId` 定位，新会话按 `requestId` 定位。

### 6.6 从审片标记到字幕候选（2026-12-30）

- 沿用第 6 节委托接口。仅从已完成且允许委托的审片报告中读取带文件的字幕标记。传 `botId=subtitle` 和 `selection.{reviewTaskId,pinIndex,atSeconds,sourceHash}`，不混传 `trackId`。摘要依次取报告的 `afterHash`、`candidateHash`、`sourceHash`。时间只用于定位，处理对象是报告所指的完整字幕文件。已绑定文件直接回到原轨头，保留由服务端跟随新文件的连接关系。
- 一次审片同一文件共用派单键，已失败、取消或中断才用上次任务身份重试。核对项目、报告、文件、版本和摘要，兼容没有 `selection.sourceHash` 但任务摘要相符的旧记录。追问按既有 `previousTaskId` 和会话链跟进。
- `diff` 只展示回执提供的断行样例，切换时定位原画面。写入工作稿须再次审批。拒绝、锁轨、连接或候选变化时终止原操作，不对写入承诺前端撤销。
- 析境的实拍引用仅写入相应环境的提问草稿。素材检查限当前可见数据，缺内容指纹的素材不参与查重。参考片和工作流检查只定位已载入对象，未接入批量写标签、改笔记或保存图补丁。

## 7. 后续规划

旧对话和采用稿暂不自动迁移。后台事件触发、全片逐帧检查与真实引擎性能基准另行评估。见[工作台协作决策](../../../docs/decisions/2026-12-28-工作台Bot协作.md)。
