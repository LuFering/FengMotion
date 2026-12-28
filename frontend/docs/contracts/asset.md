# 契约 · 素材（Asset / AssetFolder / Upload）

2026-12-27 · 启用导入自动转写后，音视频入库提交后按内容哈希排队，最多识别前 10 分钟。导入响应和去重规则不变。引用素材时可附带最多 1200 字符的缓存转写摘录。队列仅在进程内有效，重导入可补齐。模型操作见[设置契约](settings-ui.md)。

状态：**待评审冻结**。类型：`Asset`、`AssetFolder`、`UploadSession`、`AssetUpdateRequest`。
职责边界：只管理**真实文件**的索引与元数据；不负责镜头分析（参考片库），不负责技法定义（特效库）。

本轮界面实施口径与已核对的后端差异见 [素材界面契约](assets-ui.md)（2026-11-21）：当前本地内容端点、上传完成响应、批量逐项确认、范围计数与待发送语义。

2026-11-23数据安全补充：删除先提交素材记录事务，成功后才在独立写事务下复查内容共用者并清理文件；事务回滚保留文件，清理失败保留孤儿文件并记日志。导入与清理按SQLite写入资格串行，避免同内容重导入被旧清理删掉。哈希目录仅接受SHA-256，素材根/子路径链接拒绝。批量归属修改最多200项，同时保护原项目和目标项目删除准入。上传完成回执持久化后收尾失败可重试，不重复入库。

## 1. 五维状态

素材必须同时表达五个正交维度，禁止压成一个 `ready`：

| 维度 | 字段 | 取值 |
|---|---|---|
| 来源类型 | `sourceType` | `builtin` / `imported` / `generated` / `sample` |
| 处理状态 | `processingStatus` | `pending` / `processing` / `ready` / `failed` |
| 审核状态 | `reviewStatus` | `none` / `pending` / `needs_review` / `approved` / `rejected` |
| 可用状态 | `availability` | `enabled` / `disabled` / `deprecated` |
| 引用关系 | `refs` | `ResourceRef[]`（多值，不是状态） |
| 是否演示 | `demo` | `true` / 不出现（与上述五维**正交**，见 §1.2） |

- 新导入素材：`processingStatus = pending`、`reviewStatus = none`、`availability = enabled`。
- **授权状态是独立字段**（`licenseStatus`），审核只改审核，不推断授权；无可靠信息一律 `unknown`。
- `deprecated` 是终态；`disabled` 时禁止新增引用，已有引用保留。

### 1.1 审核状态语义与转换

五个值**不可互相压平**：

| 值 | 含义 | 初始值 | 允许的下一状态 |
|---|---|---|---|
| `none` | 从未提审 | **新导入素材的初始值** | → `pending` |
| `pending` | 已提审，未出结论 | — | → `approved` / `rejected` / `needs_review` |
| `needs_review` | 审过，结论是「需要修改后再提」 | — | → `pending`（修订后重提） / `rejected` |
| `approved` | 审核通过 | — | → `needs_review`（发现问题回溯） |
| `rejected` | 终局否定，不再采用 | — | → `pending`（修订后重提） |

- `pending` 是「还没审」，`needs_review` 是「审了、要求改」——二者不可互相压平。
- `rejected` 是终局否定，`needs_review` 是待修订。
- 非法转换（如 `none` → `approved`）必须 4xx 拒绝。
- 任何审核转换都**不改**`licenseStatus`。

### 1.2 文件来源与演示属性是两个维度

**不能用「文件是否真实存在」判断是不是演示数据。** 随应用分发的真实文件可以是 `sourceType=builtin`，同时其演示用途仍可标 `demo: true`。

- `sourceType=sample` 只留给**内容本身是编造/占位**的条目。
- **红线：演示条目的 `refs` 不得被包装成真实用户项目关系**，只能指向演示项目，且响应中可区分。

## 2. Asset

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 稳定 ID |
| `name` | string | 是 | 展示名（默认文件名，可改） |
| `mediaType` | `image`/`video`/`audio`/`font`/`doc` | 是 | 媒体类型 |
| `mimeType` | string | 是 | MIME |
| `sizeBytes` | number | 是 | 字节数（服务端实测，不信前端） |
| `sourceType` | 见 §1 | 是 | 来源 |
| `processingStatus` | 见 §1 | 是 | 处理状态 |
| `processingError` | string | 否 | 仅 failed 存在，写人话原因 |
| `reviewStatus` | 见 §1 | 是 | 审核 |
| `availability` | 见 §1 | 是 | 可用性 |
| `licenseStatus` | `allowed`/`attribution_required`/`restricted`/`unknown` | 是 | 授权 |
| `licenseDetails` | string | 否 | 授权说明/署名要求 |
| `width` / `height` | number | 否 | 图像/视频尺寸 |
| `durationMs` | number | 否 | 音视频时长 |
| `tags` | string[] | 是 | 标签 |
| `folderId` | string \| null | 是 | 文件夹；根为 null |
| `projectId` | string \| null | 是 | 归属项目（2026-11-23 新增）；null 为未归属。只有一个归属，「被哪些项目用到」仍记在 `refs`，两者互不推断 |
| `refs` | ResourceRef[] | 是 | 被谁引用 |
| `fileUrl` | string | 是 | 原文件 URL（短期签名） |
| `thumbnailUrl` | string | 否 | 缩略图 |
| `createdAt` / `updatedAt` | ISO 8601 | 是 | 时间 |
| `lastUsedAt` | ISO 8601 | 否 | 最近使用 |
| `etag` | string | 是 | 条件更新 |
| `demo` | `true` | 否 | 演示数据 |

## 3. 端点

### 3.1 列表

2026-12-23 已实现普通素材库的可定位分页，旧游标接口继续保留。

- GET /assets?view=library&page=1&limit=80&scope=all&term=&type=all&order=recent 返回 items（含 refs）、page、total、libraryTotal 与 mediaCounts（五种类型）。page 从 1 开始，超过末页回落到最后有效页，空库为第 1 页。limit 为 1 至 200。无效范围、页码、类型与排序返回 400 validation_error。
- scope 支持 all、favorites、recent、unassigned、imported、generated、builtin、review:pending、review:needs_review、license:unknown、license:restricted、refs:none，及 proj:、folder:、tag:、type: 加具体值。term 按名称、标签和授权说明做字面子串搜索。mediaCounts 在 scope 和 term 后、type 前计算。total 为当前筛选结果数，libraryTotal 为素材记录总数。
- order 支持 recent（最近导入）、used（最近使用）、name、duration、size。同值以创建时间与 ID 固定顺序。名称使用中文排序和数字顺序，SQLite 筛选后仅向服务内存读取匹配的 ID 与名称，详单和引用始终限本页。
- GET /assets/organization 返回 counts、projects、folders、tags。counts 包含 all、totalBytes、favorites、recent、unassigned、imported、generated、builtin、needsReview、pending、licenseUnknown、restricted、refsNone。totalBytes 按记录求和，仅用于浏览分类。设置页原件占用继续使用 facets 的 originalBytes。标签返回最多十组 name、count，不含收藏标记。

`GET /assets?mediaType=&sourceType=&folderId=&projectId=&q=&tags=&sort=recent&cursor=&limit=`

- `projectId=<id>` 只看归属该项目的素材；`projectId=unassigned` 只看未归属的素材；不传不限。

- `q` 匹配文件名与标签，不搜 OCR/台词。
- `sort`：`recent`（lastUsedAt 倒序，默认）/`name`/`size`/`created`。
- 返回 `Page<Asset>`；`refs` 在列表接口可省略（`?include=refs` 才返回），避免列表过重。
- `GET /assets/facets` 另返回 `projects: Record<projectId, number>`（只含至少有一条素材的项目）与 `unassigned: number`；口径同其他 facets，不受当前筛选影响。
- 自 2026-12-23 起，筛选面还返回 originalFiles（原文件数）与 originalBytes（原文件登记大小之和，64 位整数，单位字节）。total 保持素材记录数。服务按存储路径去重，不按文件名或大小合并，包含停用和处理中的素材；空库均为 0。只读数据库，不核验磁盘文件，不含缩略图或缓存。旧服务缺失这两个字段时不能用分页列表推算占用。

### 3.2 上传（浏览器/远程）

`POST /assets/uploads`：

```json
{ "fileName": "intro.mp4", "mimeType": "video/mp4", "sizeBytes": 104857600, "folderId": null, "projectId": null }
```

返回 `201` + `UploadSession`（含 `uploadId`、`chunkSizeBytes`、`expiresAt`）。

- 分片：`PUT /assets/uploads/{uploadId}/chunks/{index}`，`Content-Type: application/octet-stream`，`Content-Range` 标明范围。
- 完成：`POST /assets/uploads/{uploadId}/complete` → `201` + `Asset`（`processingStatus=pending`）。
- 取消：`DELETE /assets/uploads/{uploadId}`，已收分片清理。
- 超出 `sizeBytes` 或分片越界 → `400 validation_error`；类型不支持 → `415 unsupported_media_type`。
- 上传进度只认服务端 `receivedBytes`，前端不得自造百分比。
- 分片序号必须与起点及服务端分片大小对应，非末尾分片必须满片，声明总大小必须匹配会话；完全相同的分片重试返回已确认状态，不同内容返回409 `upload_chunk_conflict`。
- 会话和完成回执原子落盘，未过期会话在后端重启后可续传。合并后素材入库失败保留分片，可重试完成；成功完成请求重复提交返回同一素材。过期与取消清理分片及回执。
- 上传会话最大文件声明为100GiB；接口状态沿用 `created/uploading/completed`，只有素材入库且完成回执保存后才返回completed。

### 3.3 路径导入（桌面端）

```json
{ "filePath": "/Users/me/video-cut/token/assets/a1.jpg", "folderId": null }
```

- **第一版语义：通过路径选择后「复制入库」**，不是长期引用原文件。
  - 「复制入库」= 文件本体复制进应用管理目录，之后原文件移动/删除不影响素材。
  - 「长期引用原文件」= 不复制，素材指向外部路径，原文件失效则素材失效。**当前不支持。**
  - 两者是不同能力；不做后者不等于前者永远不做，将来可加 `mode: "copy" | "reference"`。
- 已实现本地复制导入：仅接受回环地址请求，`fengmotion.asset.import-roots` 配置允许的根目录（多目录用系统路径分隔符连接，默认项目工作区）；不允许符号链接或越界路径。
- 仅本地服务允许；服务端必须校验路径在白名单根目录内，越界返回 `403`（`details.reason=path_not_allowed`）。
- 成功201，重复导入200，响应与普通上传一致为 `{asset,deduped}`；文件不存在404。可选 `projectId` 指定归属，入库受项目删除准入保护。

### 3.4 详情/更新/删除

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/assets/{assetId}` | 详情（含 refs） |
| POST | `/assets/batch-get` | 只读查询，发送 `{ ids: string[] }`，返回 `{ items: Asset[] }`，不展开 refs |
| PATCH | `/assets/{assetId}` | 改名/标签/文件夹/授权/审核/可用性，带 `If-Match` |
| POST | `/assets/batch-update` | `{ ids: [], folderId?: string \| null, addTags?: string[], removeTags?: string[], projectId?: string \| null }`；部分失败返回 `207` + 逐项结果 |
| DELETE | `/assets/{assetId}` | 删除；被引用返回 `409` + 引用方 |
| POST | `/assets/batch-delete` | `{ ids: [] }`；部分失败返回 `207` + 逐项结果 |

- 批量读取按原始数组校验 1 至 200 个非空 ID，空白值和 null 均返回 `400 validation_error`。按首次出现顺序去重，缺失项略过，全部缺失返回 `200` 和空 items。处理中、失败、停用及弃用记录照常返回，调用方按各自状态决定能否使用。
- 删除前检查引用：任一 `refs` 非空 → `409 conflict`，`details.refs` 列出项目/工作流/场景/参考片。
- 批量更新（`POST /assets/batch-update`）：
  - `folderId`：省略表示不改文件夹；`""`（空串）表示移回根目录；非空字符串表示移入目标文件夹（目标文件夹不存在时 `404 not_found`）。
  - `projectId`：同为三态 —— 省略不改；`""` 改为未归属；非空归属该项目。单条 `PATCH` 规则相同。目标项目不存在或已归档时 `404 not_found`，整批不执行。只改其他字段时归属保持不变。
  - `addTags` / `removeTags`：在每条素材原有标签基础上做集合并/差，保留收藏星标 `'★'` 除非显式出现在 `removeTags`。
  - 返回 `{ results: [{ id, ok, asset?, error? }] }`，全部成功 `200`，部分失败 `207`。
- `availability=deprecated` 只能由显式请求设置，且不可逆；重复设置幂等。
- `reviewStatus=approved` 要求 `processingStatus=ready`，否则 `409 conflict`。
- 审核状态转换必须符合 §1.1 的转换表；非法转换（如 `none` → `approved`）返回 `409 conflict` + `details.from`/`details.to`。
- 改名不改 `id`、不改文件本体。

### 3.5 文件夹

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/asset-folders` | 列表（含素材计数 `assetCount`） |
| POST | `/asset-folders` | `{ name }`；同名 `409` |
| PATCH | `/asset-folders/{folderId}` | 重命名 |
| DELETE | `/asset-folders/{folderId}` | 删除；素材移回根，不级联删除 |

## 4. 文件访问

- `fileUrl`/`thumbnailUrl` 为短期签名 URL（默认 15 分钟），支持 `Range`。
- 前端不得把 URL 持久化；过期后重新 `GET /assets/{id}` 换取。
- 禁止把文件内容 base64 内联进 JSON。

## 5. 规则与边界

- 普通视频导入后**不自动**成为「已解析参考片」；需要用户显式发起解析（见 `library.md`）。
- 内置素材（`sourceType=builtin`）删除后不恢复；`builtin` 不可改为 `imported`。
- 生成结果（`sourceType=generated`）必须记录来源任务 `refs(kind=task)`，不能悬空。
- 素材文件本体是工作区级的，只存一份；**归属**（`projectId`）用来整理收纳，至多一个，可改可清空。其他项目使用它仍通过 `refs` 引用，不复制文件。（2026-11-23 起替代「素材不属于单个项目」）
- 上传（`POST /assets` 的 `projectId` 表单字段、`POST /assets/uploads` 的 `projectId`）可直接归属到项目；分片上传在建会话时就校验项目，不等传完才报错。
- 导入命中去重时：已有素材未归属则补上本次的项目；已归属别的项目则保持原归属，不被改走。
- 物理删除项目（`DELETE /projects/{id}?purge=true`）时，其素材变回未归属并更换 `etag`，素材不删除；归档项目不改变归属，但归档项目不能再接收新的归属。
- 生成结果自动归属到来源项目：**未实现**，当前后端没有写入 `sourceType=generated` 素材的流程，接入时再补。
- 列表空态返回空数组，不用 404。
