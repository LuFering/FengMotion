# 项目环境上下文注入 API 契约（0.2.2）

状态：**已实现（第一阶段：只读静态快照注入）**
前缀：`/api/projects/{projectId}/environments`（响应头 `Cache-Control: no-store`）。

## 1. 数据模型

### `ProjectEnvironmentItem`
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 环境快照 ID（`^[a-z0-9][a-z0-9_-]{0,47}$`） |
| `name` | `string` | 显示名称 |
| `kind` | `'product-ui' \| 'blender' \| 'codebase' \| 'custom'` | 生效的环境适配器类型 |
| `detectedKind` | `EnvironmentKind` | 自动探测类型 |
| `displaySource` | `string` | 脱敏来源展示（不含系统用户名与完整绝对路径） |
| `note` | `string` | 用户填写的展示重点说明 |
| `includePaths` | `string[]` | 用户优先纳入的相对子路径 |
| `maxFiles` | `number` | 提取文件数上限（10–120，默认 60） |
| `fileCount` | `number` | 已提取文件数 |
| `totalBytes` | `number` | 快照总字节数（上限 1.5 MB） |
| `manifestPath` | `string` | 相对项目根的导览清单路径（`environment/<id>/ENV_MANIFEST.md`） |
| `summary` | `string` | 提取摘要 |
| `designTokens` | `string[]` | `product-ui` 解析出的 CSS 变量预览（最多 40 项） |
| `capabilities` | `Record<string, unknown>` | 环境能力信息（如 `blenderCli`、`blendFileCount`、`designTokenExtraction`） |
| `warnings` | `string[]` | 限制或缺失能力提示（如未安装本机 Blender CLI） |
| `createdAt` / `syncedAt` | `string` | ISO-8601 时间戳 |

## 2. 端点清单

| 方法 | 路径 | 请求体 | 响应 |
| --- | --- | --- | --- |
| `GET` | `/projects/{projectId}/environments` | — | `200 { items: ProjectEnvironmentItem[] }` |
| `POST` | `/projects/{projectId}/environments/probe` | `{ sourcePath, kind? }` | `200 ProjectEnvironmentProbe` |
| `POST` | `/projects/{projectId}/environments` | `{ sourcePath, name?, kind?, note?, includePaths?, maxFiles? }` | `201 ProjectEnvironmentItem` |
| `POST` | `/projects/{projectId}/environments/{envId}/refresh` | `{}` | `200 ProjectEnvironmentItem` |
| `DELETE` | `/projects/{projectId}/environments/{envId}` | — | `204 No Content` |

## 3. 安全与隔离边界

- 快照写入 `<projectRoot>/environment/<envId>/`，索引写入 `<projectRoot>/.fengmotion/environments/index.json`；
- `environment/` 被 `ProjectSourceLayout` 和 `backend/remotion/render-shared.mjs` `SKIP_DIRS` 排除，不影响源码指纹与打包速度；
- 禁止注入系统根目录、项目自身与符号链接路径；对外 `displaySource` 与 `ENV_MANIFEST.md` 不泄露 OS 用户名与完整绝对路径；
- 创作执行时由 `CreateAgentRunner` 同步生成只读 `environment-in-use.md` 并注入首轮、只读与续轮上下文提示。
