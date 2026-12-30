# 项目环境上下文注入 API 契约（0.2.2）

**已查验**　2026-12-30，环境源库、快照差异、静态快照、授权源直查、析境事实索引与本机多状态连拍。
前缀：`/api/projects/{projectId}/environments`（响应头 `Cache-Control: no-store`）。

## 1. 数据模型

工作台「编排」通过 `listProjectEnvironments` 读取当前项目，展示名称、环境类型、`fileCount` 和 `liveCaptures`。每张抓拍的 `imageStaticPath` 相对于项目的 `public/` 目录，缩略图与文件预览使用项目产物内容地址。引用写入项目相对路径，管理操作沿用环境注入弹窗。切换项目或卸载时取消请求。

### `ProjectEnvironmentItem`
| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | `string` | 环境快照 ID（`^[a-z0-9][a-z0-9_-]{0,47}$`） |
| `name` | `string` | 显示名称 |
| `kind` | `'product-ui' \| 'figma' \| 'blender' \| 'codebase' \| 'custom'` | 生效的环境适配器类型 |
| `detectedKind` | `EnvironmentKind` | 自动探测类型 |
| `displaySource` | `string` | 脱敏来源展示（不含系统用户名与完整绝对路径） |
| `liveUrl` | `string \| null` | 本机回环活体地址（可选，仅允许 `127.0.0.1` / `localhost` / `::1`） |
| `note` | `string` | 用户填写的展示重点，仅在环境管理中保留 |
| `includePaths` | `string[]` | 用户优先纳入的相对子路径 |
| `maxFiles` | `number` | 提取文件数上限（10–120，默认 60） |
| `fileCount` | `number` | 已提取文件数 |
| `totalBytes` | `number` | 快照总字节数（上限 1.5 MB） |
| `manifestPath` | `string` | 相对项目根的导览清单路径（`environment/<id>/ENV_MANIFEST.md`） |
| `summary` | `string` | 提取摘要 |
| `designTokens` | `string[]` | 解析出的 CSS / Figma Token 预览（最多 40 项） |
| `assets` | `EnvironmentAssetEntry[]` | 自动提取到 `public/env-assets/<id>/` 的可上屏 Logo/图标/预览图（最多 16 个） |
| `liveCaptures` | `EnvironmentLiveCapture[]` | 二阶段活体抓拍的高清截图与 DOM 几何树列表（最多保留 8 组） |
| `capabilities` | `Record<string, unknown>` | 环境能力信息（如 `factIndex`、`liveCaptureCount`、`blenderCli`、`liveCaptureAvailable`） |
| `warnings` | `string[]` | 限制或缺失能力提示（如未安装本机 Blender CLI） |
| `createdAt` / `syncedAt` | `string` | ISO-8601 时间戳 |

### 同步状态与差异

- 列表项还含 `sourceId`（可空）、`sourceFingerprint`（可空）、`syncStatus` 和 `staleReason`。旧授权可独立使用，缺少指纹时提示刷新。已核对一致为 `fresh`，当前指纹变化为 `stale`，来源不可用为 `source_missing`，核对慢或队列繁忙为 `checking`（保留 `sourceId`、刷新与补拍入口），无项目授权为 `unlinked`。
- 核对先覆盖已抽取的文本与资产（最多 136 项，内容摘要总预算 10 MiB），再采样重点路径与全局元数据（分别最多 4096 与 14000 项，深度上限 40，排除忽略目录和符号链接）。列表使用 4 条专用工作线程和有界队列，共享 400 毫秒等待预算，后续轮询可读取迟到结果。过期时返回当前指纹用于自动去重。未抽取且未采样的文件仍可能漏报，可手动刷新。
- 刷新返回的 `refreshDiff` 同步写入事实索引，含 `authority:"fact"`、`previousSyncedAt`、`syncedAt`、`hasChanges`。六组 `addedFiles / modifiedFiles / removedFiles / addedRoutes / addedComponents / addedAssets` 均为 `{count,samples:string[]}`，排序后最多展示 12 条。按实际纳入的文本及资产快照比较内容，排除生成索引和实拍。路由和组件取自静态提取结果，不能代表完整仓库差异。

## 2. 端点清单

全局端点以 `/api/environment-sources` 为前缀，响应不含宿主路径。来源视图包括 `sourceId,name,kind,detectedKind,displaySource,defaultLiveUrl,defaultIncludePaths,defaultMaxFiles,note,createdAt,updatedAt,available,attachedProjectIds`。

| 方法 | 相对路径 | 请求与响应 |
| --- | --- | --- |
| GET | 根 | `200 {items}` |
| POST | `/probe` | 用户提交 `{sourcePath,kind?}` 得到探测结果，不授权 |
| POST | 根 | 用户提交 `{sourcePath,kind?,name?,defaultLiveUrl?,defaultIncludePaths?,defaultMaxFiles?,note?}`，返回 201 与来源视图。重复路径返回 409 |
| PATCH | `/{sourceId}` | 更新名称、备注和三个默认值，返回 200 与来源视图。仅影响以后挂载，更换路径须重新登记 |
| DELETE | `/{sourceId}` | 204，撤销全部关联绑定，保留项目副本和历史记录 |

项目端点沿用 `/api` 前缀。

| 方法 | 路径 | 请求体 | 响应 |
| --- | --- | --- | --- |
| `GET` | `/projects/{projectId}/environments` | — | `200 { items: ProjectEnvironmentItem[] }` |
| `POST` | `/projects/{projectId}/environments/probe` | `{ sourcePath, kind? }` | `200 ProjectEnvironmentProbe` |
| `POST` | `/projects/{projectId}/environments` | `{ sourcePath, name?, kind?, note?, includePaths?, maxFiles?, liveUrl?, saveToLibrary? }` | `201 ProjectEnvironmentItem` |
| `POST` | `/projects/{projectId}/environments/attach` | `{sourceId,name?,liveUrl?,note?}`，额外字段拒绝，同源重复挂载返回已有项 | `200 ProjectEnvironmentItem` |
| `POST` | `/projects/{projectId}/environments/{envId}/refresh` | `{}` | `200 ProjectEnvironmentItem` |
| `POST` | `/projects/{projectId}/environments/{envId}/capture` | `{ url?, label?, theme?, width?, height?, steps? }` | `200 ProjectEnvironmentItem` |
| `POST` | `…/{envId}/env_list` | `{subdir?,maxEntries?}` | `{envId,truncated,entries:[{relativePath,kind}]}` |
| `POST` | `…/{envId}/env_read` | `{relativePath,startLine?,endLine?}` | `{envId,truncated,relativePath,startLine,endLine,content}` |
| `POST` | `…/{envId}/env_search` | `{query,subdir?,maxHits?}` | `{envId,truncated,hits:[{relativePath,line,snippet}]}` |
| `GET` | `…/{envId}/facts` | — | `{index,interactions}`，尚未整理时为 `{}` |
| `GET` | `…/{envId}/captures/{captureId}` | — | `image/png`，限当前绑定中已登记的截图 |
| `DELETE` | `/projects/{projectId}/environments/{envId}` | — | `204 No Content` |

## 3. 只读穿透与授权

`…` 代表本页前缀。HTTP 绑定来自路径，工具参数额外必填 `envId`，项目由当前回合固定。三种工具共用后端权限和限额。

- `env_list` 只列一层，默认 60 条，最多 200 条。`kind` 为 `directory` 或 `file`。省略 `subdir` 从授权根开始。单文件授权仅允许该文件。
- `env_read` 以 1 起算，含首尾行，最多返回 200 行或 32 KiB。超长单行也截断。只查看文件前 512 KiB。
- `env_search` 按区分大小写的文本匹配，关键词最多 160 字符，默认 20 条，最多 60 条。单次遍历至多 32 层、14,000 项、12 MiB 文本，每个文件至多扫描 512 KiB。遇到限额检查 `truncated`。
- `saveToLibrary` 省略时维持旧接口语义。显式保存或挂载时，项目授权通过 `sourceId` 解析宿主源库。普通本机文档接口不能访问两个私有命名空间。授权有效时 `env_read` 还可读取当前环境的 `manifestPath`。
- 独立注入时把规范化源位置写入宿主私有 SQLite 授权，按项目和环境 ID 绑定。项目索引 `.fengmotion/environments/index.json` 仅保留展示信息与引用。删除环境同步撤销授权。旧快照或复制到另一项目的索引仍可列出，重新注入后才能直查、刷新、整理或连拍。
- 每次核对项目归属、授权和真实路径，拒绝绝对路径、父级跳转、符号链接、隐藏文件、凭据与私钥，跳过依赖和构建产物。输出使用相对路径或 `~`。无效参数返回 400 `invalid_arguments`，授权或访问越界返回 403 `environment_denied`，缺失项目或环境返回 404。

## 4. 事实与抓拍

注入、挂载与刷新时按重点路径和文件数选材并建立事实索引。`env.scout.v1` 的 `index` 仅读取已有索引。两个文件位于 `environment/<envId>/files/`，均标 `authority: "fact"`。清单与 `environment-in-use.md` 只挂事实和引用。用户偏好、分镜、文案与动效建议留在独立回执中。[项目派单契约](bots-ui.md#65-透明回执与析境)列出工具会话、只读委派与历史任务状态。

| 文件 | 内容 |
|---|---|
| `env-fact-index.json` | `sources` 记录相对来源、截断或不可读提示。`topology` 记录 `route / component / import` 的名称、相对文件和行号，最多 400 条。`assets` 映射原件与 `public/env-assets/<envId>/` 下的资源。 |
| `interaction-map.json` | `states` 按抓拍顺序给出标签、主题、页面位置、截图和 DOM 引用。同批相邻画面用 `from` 与 `actions` 关联。`controls` 含语义名、角色和 CSS 像素坐标 `rect{x,y,w,h}`。 |

省略 `steps` 保留原单页抓拍。传数组时限 1–12 步、最多 8 张、最后一步为 `capture`。默认 1440 × 900，范围 320–2560 × 240–1600。每项只接收对应字段。

```json
{
  "steps": [
    {"action":"capture","label":"首页"},
    {"action":"hover","selector":"#nav"},
    {"action":"click","selector":"#library"},
    {"action":"theme","theme":"light"},
    {"action":"wait","ms":300},
    {"action":"capture","label":"素材库"}
  ]
}
```

选择器限 200 字符，主题为 `dark / light / tactile`，等待 0–3000 ms，标签最多 60 字符。脚本总时限 38 秒，宿主进程上限 45 秒。每个环境保留最近 8 组 PNG 和 DOM。批次在临时目录完成后登记。抓拍失败返回 `invalid_steps`、`forbidden_url`、`browser_unavailable`、`capture_timeout` 或 `capture_failed` 等错误。

仅允许回环 HTTP(S) 同源页面。隔离浏览器资料，CDP 只放行 GET/HEAD，拦截表单和下载。仅选择可信的本机只读页面。若业务以 GET 写入，或画面在 Canvas、图片中绘有敏感信息，请先在源页面屏蔽。P2 的多机位预览与变更差异检测未执行。
