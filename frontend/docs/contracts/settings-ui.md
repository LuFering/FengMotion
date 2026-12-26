# 契约 · 设置界面与现有后端

2026-12-26。配合 [settings.md](settings.md)。以下接口相对于 `/api`。

### 引擎与模型参数

- `GET /harnesses` 返回 `items`。每项含 `checkedAt`、`stale`、可选 `reasonCode`、`note` 和 `capabilities.readOnlyPlan`。规范 ID 为 `dsh-sdk`、`codex`、`claude`、`opencode`。Antigravity CLI 仅为不可选占位，旧选择需用户改选。旧值 `deepseek` 映射到 `dsh-sdk`。目录可读不保证模型调用成功。检测失败时保留上次的目录供查阅，过期目录不能用于提交。
- 2026-12-27 起，模型目录条目可含 `executionModes` 字符串数组。Codex、Claude 返回 `standard` 及本机探测到的可选 `fast`，Claude 支持工作流与超高强度时还可返回 `ultracode`。字段缺失或为空时隐藏运行模式，不推断型号。此选择只在工作台当前项目、会话和模型范围生效，不写入全局偏好。账号权限与计费以服务商实际响应为准。
- `GET /harnesses` 返回 `items`。每项含 `checkedAt`、`stale`、可选 `reasonCode`、`note` 和 `capabilities.readOnlyPlan`。规范 ID 为 `dsh-sdk`、`codex`、`claude`、`opencode`、`agy`。旧值 `deepseek` 映射到 `dsh-sdk`。目录可读不保证模型调用成功。检测失败时保留上次的目录供查阅，过期目录不能用于提交。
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
| 引擎清单 | `GET /harnesses`（`?refresh=true` 强制重测） | 兼容旧 ID `deepseek` |
| 模型清单 | `GET /harnesses/{id}/models` | 默认模型字段实测为 `isDefault` |
| 素材统计 | GET /assets/facets | total 为记录数，originalFiles 和 originalBytes 为按路径去重的原文件数与登记大小。缺少两个新增字段时仅展示项数，字段矛盾时提示重试 |

## 2. 显示规则

- **模型**：已保存模型在清单里→显示 `label`；不在清单里→显示「`<id>` · 不在列表中」并提示重新选择；**不得静默改写**已保存的 `model`。清单为空（读取失败）时显示「选择模型」。
- **未接入分区**：导航中归到「尚未接入」小标签下；页面写明原因，不放开关。
- **破坏性操作**（清空旧素材索引、恢复默认设置）一律页内二次确认，写明影响；不使用浏览器原生 `confirm`。
- **焦点**：打开时落在当前分区导航项；Esc 关闭。

## 3. 需要后端补的（本轮不做）

| 需求 | 现状 | 建议 |
|---|---|---|
| 设置服务端持久化 | 404 | 实现 `GET/PATCH /settings`（theme、workspaceRoot、lastProjectId），前端保留本机为缓存 |
| 模型失效通知 | 前端比对 | 引擎模型下线时在 `/harnesses/{id}/models` 标 `deprecated`，前端据此提示 |


## 2026-11-27 前端体验补充

本轮仍未新增后端设置接口。`saveSettings` 现在返回布尔结果：成功写入本机存储才返回 true；失败时 App 保留本次内存状态，设置窗显示“尚未保存”与重试。备份导入遇到设置或模型偏好存储失败会明确抛错，并恢复本次已写入的旧值；不能提示已导入。

搜索同时选择匹配的内容分区；无结果在右侧显示空态。主题/壁纸支持方向键与首尾键，未选择过的自定义图片不因方向键移动就弹出系统文件选择器。关闭设置后焦点回原入口，原入口在窄窗已隐藏时回导航恢复按钮。

## 2026-12-23 · 设置页重构与创作预设补全

- 导航重建为 **通用 / 外观 / 创作预设 / AI 与模型 / 数据与存储** + 底部 **关于与更新**，彻底移除启动页、只读快捷键表、壁纸全家桶与「插件 / 实验室」空壳。
- **通用**：消费 `/api/health`、`/api/capabilities` 与 `fengmotion:api-config:v1`（自定义后端地址与 15/30/60s 超时），持久化实时生效的 `sendKey`、`followUpBehavior` 与 `notifyOnComplete`。
- **外观**：三主题、`followSystemTheme` 跟随系统明暗、`fontScale` 界面字号、`timelineDensity` 工作台时间线默认密度与 `reduceMotion`。
- **创作预设**：4 套一键场景规格预设包、`aspectRatio` / `targetDuration` / `fps` / `resolution` 默认规格，以及接通工作台播放器的 `previewLoop` / `loopSelectionByDefault` / `previewMuted` / `timeDisplay`。
- **AI 与模型**：引擎版本、能力标签、`reasoningEffort` 默认思考强度、`directorPrompt` 全局导演风格预设与 `autoExpandThinking`。
- **数据与存储 / 关于**：素材去重统计、预设配置包（v2）导出与预览导入、草稿与工作台布局缓存清理、仅在 `hasLegacyData()` 为真时展示旧索引清理，以及桌面端 `updateStatus` / `downloadUpdate`。
