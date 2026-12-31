# 契约 · 设置界面与现有后端

## 桌面任务提醒（2026-12-31）

设置 → 通用 → 创作任务提醒读取桌面偏好 `taskNotifications`，缺省开启。受信任页面只发送项目 ID 与 `ready`、`attention`、`failed`，由主进程检查偏好、窗口焦点与系统支持并生成固定文案。点击恢复窗口，通过 `onOpenProject` 打开项目。浏览器无桌面 IPC，保留原有自选的网页完成提醒。

## 2026-12-30 · Bot 与权限

- 从设置分区或「打开 Bot 设置」进入总览。专员设置按界面域定位，任务成员用既有注册标识定位。打开设置不切换项目、不新建成员、不发起制作。检查更新仍定位「关于与诊断」。
- 全局 Bot 六类动作与五位专员的权限、专员说明和 Harness 调用开关读取同一个 ActionRegistry。原有本机键、授权范围、项目绿灯和审计摘要保持独立，通用设置的导入及恢复默认不授予 Bot 权限。修改权限会使旧审批失效。
- 模型、解读偏好和默认轨道方案使用[原成员与方案接口](bots-ui.md)。预览成员首次保存时沿用同一标识。全局方案只在设置中写入，项目中按已有修订预览、选择和应用。普通项目指派仍在 Bot 协作页。

## 2026-12-29 · 默认权限和能力探测

AI 设置保存本机偏好 defaultPermissionMode，默认 full_access。历史草稿 query 迁移到 plan，modify 采用默认权限。显式选择按草稿保留，切换引擎不自动扩大授权。

`GET /api/harnesses` 的 capabilities 保留 readOnlyPlan，新增 permissionModes 字符串数组和 interactiveApproval 布尔值。Codex、Claude Code、OpenCode 支持[五档权限](agent.md)，交互审批面向协议上报的请求。DSH 只声明 plan、full_access 和 interactiveApproval=false。旧后端缺少声明时只提供完全访问和 readOnlyPlan 允许的规划。

## 2026-12-28 · 渲染并发

桌面偏好 concurrency 允许 0（自动）或 1–4（显式上限）。桥接调用 set 传数值。自动模式启动后端时清空 FENGMOTION_RENDER_CONCURRENCY，普通渲染沿用单页，长片代理按剩余资源分配 1–3 页。已有值优先保留，切换需重启。

2026-12-26。配合 [settings.md](settings.md)。以下接口相对于 `/api`。

### 引擎与模型参数

- `GET /harnesses` 返回 `items`。每项含 `checkedAt`、`stale`、可选 `reasonCode`、`note` 和 `capabilities.readOnlyPlan`。规范 ID 为 `dsh-sdk`、`codex`、`claude`、`opencode`。Antigravity CLI 仅为不可选占位，旧选择需用户改选。旧值 `deepseek` 映射到 `dsh-sdk`。目录可读不保证模型调用成功。检测失败时保留上次的目录供查阅，过期目录不能用于提交。
- 2026-12-27 起，模型目录条目可含 `executionModes` 字符串数组。Codex、Claude 返回 `standard` 及本机探测到的可选 `fast`，Claude 支持工作流与超高强度时还可返回 `ultracode`。字段缺失或为空时隐藏运行模式，不推断型号。此选择只在工作台当前项目、会话和模型范围生效，不写入全局偏好。账号权限与计费以服务商实际响应为准。
- `GET /harnesses` 返回 `items`。每项含 `checkedAt`、`stale`、可选 `reasonCode`、`note` 和 `capabilities.readOnlyPlan`。规范 ID 为 `dsh-sdk`、`codex`、`claude`、`opencode`、`agy`。旧值 `deepseek` 映射到 `dsh-sdk`。目录可读不保证模型调用成功。检测失败时保留上次的目录供查阅，过期目录不能用于提交。
2026-12-27。配合 [settings.md](settings.md)。以下接口相对于 `/api`。

### 引擎与模型参数

- `GET /harnesses` 返回 `items`。每项含 `checkedAt`、`stale`、可选 `reasonCode`、`note` 和 `capabilities.readOnlyPlan`。规范 ID 为 `dsh-sdk`、`codex`、`claude`、`opencode`、`agy`。设置页隐藏占位的 `agy`。旧值 `deepseek` 映射到 `dsh-sdk`。目录可读不保证模型调用成功。检测失败时保留上次的目录供查阅，过期目录不能用于提交。
- `GET /harnesses?refresh=true&harnessId=opencode` 强制重测指定引擎，仍返回全表。省略 ID 刷新全部。未知 ID 返回 404 `not_found`。
- `GET /harnesses/{id}/models` 返回 `items`，条目含 `id`、`label`、`isDefault` 和可选 `reasoningEfforts`。用户选中 ACP 模型后，调用 `POST /harnesses/{id}/options`，请求体为 `{"model":"provider/model"}`，同形返回。只读取 ID 匹配项的强度列表。省略表示尚未确认，空数组表示没有可选档位。
- 参数预检使用临时工作目录，不发送提示词。非 ACP 或参数错误返回 400 `validation_error`，协议读取失败返回 502 `capability_unavailable`。运行时仍需在实际会话校验。
- OpenCode 参数预检的 ACP 会话单独计时，默认 15 秒，取通用探测时限、OpenCode 目录时限和 10 秒三者中的最大值。与目录探测各用一次完整时限。
- 参数读取中或失败时，界面不将上次保留的强度作为可用选项。显式强度必须得到当前模型的确认。仅在引擎可用、目录就绪、当前模型已返回强度列表且不含所选值时，才显示「强度失效」。此时首页保留草稿，禁用发送和回车提交，允许重新选择或恢复默认强度。等待确认时仍可排队发送。
- 当前选择保存在 `fengmotion:engine-selection`，字段为 `harness`、可选 `model` 和 `reasoningEffort`。首页和工作台共用当前选择。`fengmotion:settings` 保存设置页默认值和导出预设，当前选择缺失时才回退到默认值。修改设置页的引擎、模型或强度会同步整组当前选择。Bot 可跟随全局，手动改选时固定到该 Bot。
- 刷新后立即发送会等待目标目录与显式强度确认。撤回发送保留草稿，不中断其他视图的请求。422、502、503 均按探测失败处理，有旧目录时只供查阅。清单端点 404 才视为未实现。
- DSH 补丁不存在时 `reasonCode=patch_missing`，默认路由缺失或默认模型不在目录中时为 `misconfigured`，SDK 未返回目录时为 `catalog_unavailable`。均禁止提交。

## 1. 数据来源（实测）

| 数据 | 来源 | 说明 |
|---|---|---|
| 全部偏好 | 本机 `localStorage`：`fengmotion:settings` | `GET/PATCH /settings` 后端未实现（返回 404）；设置不跨设备、不上传 |
| 能力状态 | `GET /capabilities` | Agent 为 demo 时禁止真实发送。其余情况按各引擎的实时状态、目录及模型声明判断 |
| 界面、对话与引擎选择 | 本机 `localStorage`：`fengmotion:settings` | `GET/PATCH /settings` 后端未实现（返回 404）；设置不跨设备、不上传 |
| 能力状态 | `GET /capabilities` | 按钮可用性唯一依据 |
| 引擎清单 | `GET /harnesses`（`?refresh=true` 强制重测） | 兼容旧 ID `deepseek` |
| 模型清单 | `GET /harnesses/{id}/models` | 默认模型字段实测为 `isDefault` |
| 素材统计 | GET /assets/facets | total 为记录数，originalFiles 和 originalBytes 为按路径去重的原文件数与登记大小。缺少两个新增字段时仅展示项数，字段矛盾时提示重试 |

## 2. 显示规则

- **模型**：已保存模型在清单里→显示 `label`；不在清单里→显示「`<id>` · 不在列表中」并提示重新选择；**不得静默改写**已保存的 `model`。清单为空（读取失败）时显示「选择模型」。
- 缺少真实能力时隐藏对应操作。
- **破坏性操作**（清空旧素材索引、恢复默认设置）一律页内二次确认，写明影响；不使用浏览器原生 `confirm`。
- **焦点**：打开时落在当前分区导航项；Esc 关闭。

## 3. 需要后端补的（本轮不做）

| 需求 | 现状 | 建议 |
|---|---|---|
| 设置服务端持久化 | 404 | 实现 `GET/PATCH /settings`（theme、workspaceRoot、lastProjectId），前端保留本机为缓存 |
| 模型失效通知 | 前端比对 | 引擎模型下线时在 `/harnesses/{id}/models` 标 `deprecated`，前端据此提示 |


## 4. 全局偏好与诊断（2026-12-27）

- `fengmotion:settings` 与 v2 备份共用白名单。保留三主题、系统跟随、字号、减弱动效、发送与排队、引擎模型强度和过程展开。启动项 `startup` 取 home、projects 或 last，显式深链优先。旧包内创作规格、导演说明和播放字段被忽略，工作台记忆与密钥不参与备份。
- `notifyOnComplete` 默认关闭。仅在通知获准且窗口失焦时触发，`notificationSound` 交由系统通知设置处理。按项目版本去重成片，长回合阈值 60 秒，工作流以交付节点 awaiting_review 为准。测试按钮延迟三秒，仍检查焦点。
- 关于与诊断读取 health、capabilities 与本机超时。仅开发浏览器可编辑地址。随包后端的 preload 提供 diagnosticPaths 与 openDiagnostic，后者只接受 data 或 log。外接后端不猜测本机路径。

## 5. 桌面本机偏好（2026-12-27）

- 新壳提供可选的 `desktopSettings(action, key?, value?)` 与 `diskUsage(clear?)`。设置按 `read / set / pick / reset / open / secret / test` 分派，路径仅由系统选择器产生。浏览器与旧壳没有此桥，不展示桌面行。外接后端只开放桌面窗口、导出与打包态更新偏好。
- 快照区分下次启动的 `workspace` 与当前统计用的 `activeWorkspace`。模型文件状态 `ready` 表示识别模型、词表和 VAD 文件非空，无法读取时为 null。实际转写能力仍以服务报告为准。
- `github` 与 `dashscope` 只返回 empty、env、configured 或 locked。连接测试使用固定服务地址，不接受前端提供的 URL。偏好备份、导入及重置仅处理网页偏好，不包含桌面路径、可执行文件或凭据。
- `diskUsage` 返回以字节计的 projects、cache、models 与 removed。读取合并在途扫描，清理独占执行，仅在用户二次确认后传 true。素材去重统计沿用 `/assets/facets`。

## 6. 桌面网络、存储与模型管理（2026-12-27）

- 随包后端的桌面快照增加 `pace`（direct 或 sketch）、`encoding`（auto 或 software）、`transcribeImports`、`dshHome`、`proxyMode`（system、direct、custom）和不含账号密码的 `proxy`。写代理时向 `set` 传键 proxy，值为 system、direct 或 HTTP、HTTPS、SOCKS5 地址。这些偏好重启生效。
- `library` 表示当前库。对 library 执行 pick 经原生确认生成 `pendingLibrary`，reset 只取消待迁移计划。旧壳没有该字段时隐藏迁移操作。
- 可选桥 `asrModels(action)` 只允许 status、download、delete。主进程请求随包后端 `POST /desktop/asr/{action}`，无请求体，带每次启动新生成的 `X-FengMotion-Desktop` 请求头。令牌不返回网页。操作即时生效，返回四个布尔值 `ready`、`downloading`、`failed`、`canDownload`，分别表示文件齐全、正在下载、上次下载失败、下载工具可用。查询不会启动下载。下载在后台执行，重复请求复用正在进行的下载。下载中每两秒查询一次，删除需确认。
- 未授权返回 403 `forbidden`，未知操作返回 400 `validation_error`，资源占用返回 409 `asr_busy`，工具缺失或文件操作失败返回 503 `capability_unavailable`。异步失败通过状态报告。删除只处理模型、词表和 VAD 文件，保留已有转写。

### 2026-12-28 · 桌面更新状态

可选桥 `onUpdateStatus` 继续发送字符串。发现版本后用户可在横向实况或设置中调用 `downloadUpdate()`。下载期间新增「正在下载更新 N%」消息，N 为 0–100 的整数。界面复用设置状态与外环，取消重复的浮动更新通知。旧壳缺少进度消息时不估计百分比。
