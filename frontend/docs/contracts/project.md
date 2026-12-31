# 契约 · 项目与内容（Project / Timeline / Scene / Artifact）

## 近期作品与保存（2026-12-31）

首页按项目 `workState` 和任务状态展示行动提示。取 `scene.version` 与历史版本匹配后才使用该版 `artifactPath`。有成片且未偏好减弱动态时，鼠标悬停主卡可静音试看。无项目时隐藏统计。

桌面保存复用项目 `artifacts/content` 的 `renders/` 视频，不增加 HTTP 接口。保存结果由[桌面桥](../dev/桌面打包与更新.md)返回。浏览器端只报告下载发起。桌面正式出片通知的 `version` 用于定位对应版本行，不自动恢复或覆盖工作稿。

## 项目缓存与工作状态（2026-12-31）

| 请求 | 已实现行为 |
|---|---|
| `GET /api/projects/{projectId}/cache` | 只读统计可释放字节，`removedBytes` 为 0 |
| `DELETE /api/projects/{projectId}/cache` | 独占项目后重新核对并清理，`removedBytes` 为实际删除的文件大小之和 |

两者均返回禁止缓存的 JSON，`qaBytes`、`previewBytes` 和两者之和 `reclaimableBytes` 表示剩余可清理字节。仅包含数字轮次中非最近一轮的自检帧和联系表，以及超过 24 小时且非当前指纹的受管预览 MP4 和配套记录。保留快照、源码、素材、正式成片、链接和其他文件。项目不存在为 404，目录缺失、身份不符、占用或访问冲突为 409，源码不可读为 422。

已有正式版时，后续非纯问答的 `edited` 和旧 `completed` 均可使工作状态变为 `draft_dirty`，持久阶段 `stage` 保持 `done`。

## 制作后的阶段（2026-12-28）

已实现。工作稿有变更并写回时，仅将 idea 推进到 draft。正式 MP4 版本提交时推进到 done。后续修改不降低阶段，更新 updatedAt 和 etag。已归档项目不变。侧栏与项目列表共用构思、草稿、制作中、渲染中、已完成五种标签，实时活动可暂时覆盖标签。

状态：**待评审冻结**。类型：`ProjectSummary`、`ProjectDetail`、`ProjectSettings`、`Timeline`、`Scene`、`StoryboardEntry`、`ShotOverride`、`WorkbenchArtifact`、`ProjectVersion`。

> **已移除（2026-12-24）**：§4.3 场景列表、§4.4 场景详情、§5 分镜、§6 镜头参数、§7 的产物写入端点、§8 项目版本与恢复，对应后端接口与前端客户端方法已删除，仅作历史记录。版本列表、详情与恢复改走 `/projects/{projectId}/scene/versions`（见 [backend-source-tools.md](backend-source-tools.md)、[workbench-source.md](workbench-source.md)）；封面 `/projects/{projectId}/poster` 仍有效。

## 1. 边界

- 「项目」是创作目标与产物的容器；「场景」是具体内容单元；「产物」是可审阅的版本化文档；「版本」是可恢复的来源快照。
- 项目不持有执行状态：进度、卡在哪一步，一律由任务/检查/交付派生，不另存一份 `project.statusText`。
- 场景是通用层叫法。实现内部仍可能叫 shot/unit，但 API 字段只出现 `scene`。

## 2. ProjectSummary

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | 是 | 稳定 ID |
| `name` | string | 是 | 项目名 |
| `tagline` | string | 是 | 一句话简介，可为空串 |
| `stage` | `idea`/`draft`/`editing`/`rendering`/`done` | 是 | 项目阶段，人工可改；不由任务状态自动覆盖 |
| `genomeId` | string \| null | 是 | 片型画像 ID，未定为 null |
| `durationMs` | number | 是 | 当前成片时长；未排完为 0 |
| `targetDurationMs` | number | 否 | 目标时长；未定不出现 |
| `settings` | ProjectSettings | 否 | 当前服务的列表会携带画面规格，旧版未返回时工作台标注默认预览 |
| `workState` | ProjectWorkState | 否 | 由数据库最新作业、当前成片版本与工作稿入口文件实时派生，不覆写人工 `stage`；旧版可能缺省 |
| `counts` | ProjectCounts | 是 | `scenes`/`doneScenes`/`storyboardSegments`/`compositions`/`timelineClips` |
| `coverUrl` | string \| null | 是 | 封面；无封面为 null |
| `rootPath` | string | 是 | 项目根目录绝对路径 |
| `createdAt` / `updatedAt` | ISO 8601 | 是 | 时间 |
| `planned` | `true` | 否 | 仅本次会话有效、尚未落盘；UI 必须标注 |
| `etag` | string | 是 | 条件更新凭证 |
| `demo` | `true` | 否 | 演示数据 |

`ProjectDetail` = `ProjectSummary` + `settings`：

| `settings` 字段 | 类型 | 说明 |
|---|---|---|
| `width` / `height` | number | 画布尺寸（1920×1080） |
| `fps` | number | 帧率（30） |
| `targetDurationMs` | number | 目标时长 |
| `genomeId` | string \| null | 片型 |

| `workState` 字段 | 类型 | 说明 |
|---|---|---|
| `state` | `creating`/`rendering`/`awaiting_info`/`failed`/`draft_dirty`/`rendered`/`preview_ready`/`idle` | 派生运行/作品状态（优先反映活跃出片/创作作业，其次待确认/失败/待重出/已出片/可预览/未开始） |
| `hasWorktree` | boolean | 项目目录是否存在 `film.config.json`（单文件检查，不递归哈希源码） |
| `latestRenderVersion` | number | 当前成片版本号，未出片为 0 |
| `activeJobKind` | `creation`/`render` \| null | 当前活跃作业类型 |
| `activeJobPhase` | string \| null | 当前活跃作业阶段 |
| `lastTurnState` | string \| null | 最近一次创作/出片记录状态 |
| `lastActivityAt` | ISO 8601 | 取项目、创作记录、出片记录与当前版本更新时间中的最新值 |

### 当前后端摘要来源（2026-11-23）

列表与详情的 `durationMs`、画布及帧率读取数据库当前版本，不再始终返回 0 / 1920×1080 / 30。源码成片采用 `film.output.durationInFrames / fps`；旧场景采用合成总帧数规则。`fps` 保留小数，不把 29.97 截断为 29。无有效时序时返回时长 0，缺失画布使用初始值；不通过扫描 MP4 或执行源码来查询列表。列表批量读取当前版本，避免逐项目查询。

`counts.scenes` 读取当前镜头装配实例或旧场景数组，`compositions` 为已登记的当前源码合成数（0 或 1）。`storyboardSegments` 按当前 `shotTimeline.shots` 中含来源、起始帧和正帧数的编排段统计。普通场景、任务数和演示数据均不作为分镜规划。

`doneScenes` 以当前版本整片审阅为准。最后一条有效 `version-review` 决定为 `approved`，且项目、版本、视频摘要及已记录的源码摘要相符时，计入该版本全部场景。缺失、拒绝、过期或无法核对时为 0。当前没有逐场定稿协议。

`timelineClips` 汇总与当前版本产物路径和源码匹配的 `sequences` 清单各轨片段，忽略降级合成占位及可编辑草稿轨道。详情核对视频 SHA-256。列表按页批量查询版本与审片记录，不读视频正文，以文件大小和修改时间筛选清单，按视频与清单文件戳缓存摘要。历史清单缺文件戳且尚无核验缓存时，列表可能为 0。外部保留大小和时间替换视频需重新打开详情核验。

版本历史写入不覆盖已有同号记录；发现冲突返回 `409 scene_history_conflict`，当前版本递增与历史写入一同回滚。

## 3. 端点

### 3.1 列表

`GET /projects?stage=&q=&sort=updated_desc&cursor=&limit=`

- `q` 只匹配项目名与 tagline，不搜内容。
- `sort`：`updated_desc`（默认）/`updated_asc`/`name_asc`。
- 返回 `Page<ProjectSummary>`。
- 所有分页读取成功且项目总数为零时，「我的创作」显示零数据汇总。首次读取失败保留重试入口，刷新失败保留已有列表。

### 3.2 新建

`POST /projects` + `Idempotency-Key`：

```json
{ "name": "新片", "genomeId": "g-oral", "targetDurationMs": 180000, "width": 1080, "height": 1920, "fps": 30 }
```

- `width` / `height`（16–7680）与 `fps`（1–240）均为可选；省略时由工程实际规格或默认 1920×1080@30 回退。

- 成功 `201` + `ProjectDetail`。
- `name` 必填，最长 200 个 UTF-16 码元。侧栏和项目页新建时只提交去除首尾空白的名称。同一弹窗内以相同名称重试复用 `Idempotency-Key`，更名后提交使用新键。服务端在 24 小时内对同键同请求返回已有项目。
- `rootPath` 缺省时用 `workspaceRoot/slug(name)`，名称须至少含一个字母、数字或下划线（包括中文等 Unicode 文字）。目录重名时依次尝试 `-2` 到 `-1000`。显式指定的绝对路径已被占用，或自动避让次数耗尽时，返回 `409 conflict`。
- 落盘失败（权限/磁盘）返回 `500 internal_error`，**不得**返回 `planned: true` 冒充成功。
- 仅当后端明确处于「会话内草稿」模式时，才返回 `planned: true` 并在 UI 标注「仅本次会话有效」。

### 3.3 详情

`GET /projects/{projectId}` → `ProjectDetail`；不存在 `404`。

### 3.4 更新

`PATCH /projects/{projectId}`，必须带 `If-Match: <etag>`；返回更新后的 `ProjectDetail`。

- 允许改：`name`、`tagline`、`stage`、`genomeId`、`targetDurationMs`（允许 `null` 清除）、`width`（16–7680 或 `null`）、`height`（16–7680 或 `null`）、`fps`（1–240 或 `null`）。未出现在请求体中的字段保持原值（不会把未设置的 `null` 覆盖为默认值）。
- 不允许改：`id`、`counts`、`durationMs`（由时间轴派生）、`rootPath`（改路径 = 新项目）。
- 重名不禁止（不同目录可同名），但同目录同名返回 `409`。
- 成功返回新 `etag`；`If-Match` 缺失返回 `412`（不是 428，保持错误码表最小）。

### 3.5 删除

`DELETE /projects/{projectId}`：

- 已落盘项目默认**归档**而非物理删除；`?purge=true` 才物理删除（需 UI 二次确认）。
- 物理删除取得项目独占准入；有排队/运行的创作、出片、聊天、旧任务、同步渲染、实时预览或其他已登记写操作时返回 `409 project_busy`。实时预览须先通过停止接口关闭；取消执行任务后仍需等线程退出。
- 删除期间的新任务、预览和已接入的写操作返回 `409 project_deleting`。旧任务表中残留的未完成记录仍可返回 `409 conflict`，当前响应不承诺 `details.blockingTasks` 字段。
- 删除前取得源码写入锁；其他写入或遗留锁存在时返回 `409 source_busy`。数据库失败保留目录并释放本次准入；成功删除也清理会话的消息幂等记录。
- 成功 `204`。

删除身份补充：根目录符号链接、损坏/不匹配身份标记拒绝；工作区根及其祖先、文件系统根与用户主目录不能因存在标记而获准删除。没有标记的旧项目仅在工作区子目录范围内兼容。项目删除后使用原创建幂等键重试返回409 `idempotency_result_deleted`，不会复活项目。

以上准入覆盖单个后端实例内的执行，不代表多个后端共享同一数据时具有跨进程全程互斥。归档仍只隐藏项目，不终止已有执行。

## 4. 时间线与场景

### 4.1 时间线

2026-12-25 嵌套序列补充。新采集的 Remotion 清单按每层的实际可见区间截取片段。`trimBefore` 调整子内容的局部时钟，父序列仍从 `from` 开始显示。子片段时长以声明时长与祖先剩余可见时间中较短者为准，未设时长时沿用祖先窗口。同层重叠且同名的场景片段从直接父级向上补到能区分的层级，如「左区 · 卡片 · 标签」。超过 80 个 UTF-16 码元时优先保留有区别的祖先及片段名称。引用时原样传递清单中的名称、ID 和范围。已保存的旧清单不自动重写。

音频清单按渲染时实际登记的音源和活跃帧合并。不同目录里的同名素材可拥有相同的显示名，引用时必须按片段 ID 区分。用于区分音源的内部标识不对外返回。

`GET /projects/{projectId}/timeline` → `Timeline`
- `durationMs` 是成片总时长，必须等于 `max(startMs + durationMs)`，不允许另算一套。
- `source`：`assembly` = 真实组装；`demo` = 演示数据。演示时间轴不得驱动渲染。
- 片段按 `startMs` 升序返回，同起点按 `track` 升序。

2026-11-23 后端实现：不带 `path` 时读取当前已提交版本与对应视频的指纹绑定清单，返回上述毫秒制 `Timeline`；带 `path` 时保留现有视频轨道清单格式（`schemaVersion:2`、`tracks`、秒制时间），两种路由不混用。没有版本的项目返回空时间线；已出片但清单缺失、视频被替换、来源指纹不一致时报明确错误，不执行隐藏的恢复或重渲染。

轨道片段 ID 由轨道 ID 与片段 ID 组合生成，避免不同轨道同名冲突。视频/图形/图片可关联实际场景条目；音频或未建立场景关系的片段 `sceneId:null`（客户端类型接入时须允许null），不能伪造场景。`durationMs` 保留权威成片总时长，最后没有可采集对象时可能大于片段末尾；不要为凑满时长编造空白片段。

### 4.2 项目当前轨道

`GET /projects/{projectId}/tracks` → `{ projectId, tracks[] }`（2026-11-28 起 `已实现`，只读）

```json
{ "projectId": "…", "tracks": [
  { "id": "picture", "name": "画面", "kind": "shape", "ordinal": 0, "origin": "project",
    "clips": [ { "id": "c1", "name": "开场", "kind": "shape", "startMs": 0, "durationMs": 4000 } ] }
] }
```

- **与 4.1 的区别**：这里返回的是**项目当前状态**，随编辑变化；4.1 返回的是某一版成片的结构。两者不互相替代，也不应互相推断。
- `kind` 取值与渲染采集同源：`shape`、`text`、`audio`、`video`、`image`。
- `origin`：`project` 表示由项目自身建立；`backfill` 表示由历史成片回填，仅作历史参考，不代表当前编辑状态。
- 项目创建时只建立一条基础画面轨（`id: "picture"`），**不预设轨道数量**；字幕、音乐等轨道随实际内容出现。用这个接口判断「有没有轨」时，一条基础轨就表示"项目已具备时间线"，而不是"这支片只有一条轨"。
- 尚未建立轨道的旧项目返回空数组，客户端应据此区分「旧数据未回填」与「项目确实无轨」。

### 4.3 场景列表（已移除，2026-12-24）

`GET /projects/{projectId}/scenes` → `Scene[]`（场景数量有限，不分页；超过 500 才改分页）

| 字段 | 说明 |
|---|---|
| `index` | 从 1 开始，展示序号；重排后允许变化 |
| `startMs` | 在成片时间轴上的起点；`inTimeline=false` 时为 null |
| `status` | `done`/`running`/`waiting`/`failed`/`idle`/`untracked`，与全站状态色一一对应 |
| `timingKnown` | false = 时长是估算，UI 标「未实测」 |
| `compositionUrl` | 合成页 URL；无合成文件为 null |
| `storyboardId` | 关联分镜段；无关联为 null |

场景状态是**派生值**：`done` 需要该场景在时间轴中且无未处理 blocker；`running` 来自活动任务；`waiting` 来自 Gate/待确认；`failed` 来自任务失败或检查 blocker；`untracked` = 分镜里有、实现里没有。

当前只读实现从已验证的成片视觉轨道生成场景列表及详情。镜头装配保留声明的镜头ID，旧场景轨道保留可对应的原ID，普通Remotion片段使用稳定组合ID；不声称这是任意DOM元素。实测时间 `timingKnown:true`；审核/Gate未聚合前 `status:idle`，附“已渲染不代表已通过审查”的说明。列表返回数组，详情不存在返回404，均 `no-store`；分镜、override及审核状态不在本次读取实现中。

封面 `/projects/{id}/poster?version=N` 按该版视频SHA-256缓存，原视频替换后不能沿用旧封面；输出 `ETag` 与 `Cache-Control:no-cache`。抽帧采用临时文件，路径/缓存链接拒绝，失败不发布半图，抽帧期间项目不允许物理删除。

工作台「版本」列表沿用该 GET 接口。列表项有 `artifactPath` 且第一次进入可见区时才按项目 ID 和版本号取图。同一屏的多个版本独立降级，缺图仅显示影片图标，不借用其他版本封面。是否能回看、对比或恢复仍分别由成片路径和源码快照决定。未新增字段或端点。

### 4.4 场景详情（已移除，2026-12-24）

`GET /projects/{projectId}/scenes/{sceneId}` → `Scene` + 可选 `storyboard`（分镜段对象）。

## 5. 分镜（已移除，2026-12-24）

`GET /projects/{projectId}/storyboard` → `StoryboardEntry[]`

- 分镜是**规划**，不是实现；分镜段数与场景数可以不等。
- `timecode` / `duration` 保留原始文本（如 `00:12–00:19`、`7s`），不在这里解析成毫秒；需要数值时用场景的 `startMs`/`durationMs`。
- 分镜表是只读来源（来自脚本文件）；改分镜 = 改源文件后重新导入，不走 PATCH。

2026-11-23 当前实现支持根目录 `storyboard.json`，优先于 `shot-plan.json`。前者形状为 `{"schemaVersion":"1.0","type":"storyboard","entries":[{"id":"s1","segment":"开场","timecode":"00:12–00:19","duration":"约7s","narration":"原文","visual":"杯子","motion":"推进","transition":"切","act":"第一幕"}]}`，原文本逐字保留；未填写的可选说明返回空串，不推测。

没有storyboard.json时，可读取现有workflow-v0.1.1的 `shot-plan` 1.0：按镜头captionIds提取字幕文本、eventIds提取画面事件说明；无原始时间码文本时明确展示 `起帧–止帧 frames @ fps`，不伪称来自手写时间码。只作读取结构/引用校验，不等于连续性或视觉审片通过。没有两种文件返回空数组；文件损坏/链接/重复ID/无效引用返回422 `storyboard_invalid`，不降级到模板或成片。文件上限1MiB、条目上限500；响应 `no-store`、ETag文件哈希、X-Storyboard-Source标明来源。当前不自动解析自由格式film-plan.md。

## 6. 镜头参数（ShotOverride）（已移除，2026-12-24）

`GET /projects/{projectId}/scenes/{sceneId}/override` → `ShotOverride`；未保存过返回 404（不是空对象）。

`PUT /projects/{projectId}/scenes/{sceneId}/override`，带 `If-Match`（首次保存不需要）：

```json
{
  "settings": {
    "title": "Token 是什么",
    "subtitle": "黄仁勋两小时反复提的那个词",
    "accent": "#3B8CF8",
    "fontScale": 1,
    "motion": "rise",
    "align": "left",
    "durationSeconds": 6
  }
}
```

- 保存成功返回新 `etag`。
- `durationSeconds` 是**视图内的展示时长**，不改时间轴；与 `Scene.durationMs` 冲突时以时间轴为准，UI 必须提示。
- 参数只影响字幕/版式，不得改变场景内容的渲染结果（那是任务的事）。

## 7. 项目文件（ProjectArtifact）

工作台「文件」和「编排」通过 `src/api/artifacts.ts` 读取当前项目的磁盘文件。旧版文档产物 `WorkbenchArtifact` 的 `status`、`version`、`body` 不适用于这份清单。

| 端点 | 读取约定 |
|---|---|
| `GET /projects/{projectId}/artifacts` | 返回 `{ items, rootPath }`。条目包含 `path`、`name`、`sizeBytes`、`kind`、`modifiedAt`。按修改时间倒序，同一时间按路径排序。略过隐藏项和依赖目录，最多 200 项。无项目目录时清单为空。 |
| `GET /projects/{projectId}/artifacts/content?path=` | 通过 `contentUrl` 按清单中的相对路径逐段编码，返回文件内容。图片、音视频交给浏览器，Markdown、代码和纯文本按字节流预览前 512 KB。下载获取完整文件。 |

工作台文件页只读，搜索、分类和数量均以本次清单为准。优先匹配规范化后的完整路径，其次是路径后缀，再尝试唯一文件名。遇到歧义或未命中时允许复制原路径，不将对话中未确认的路径直接交给内容接口。引用仅向草稿追加相对路径，不自动发送。场景编辑器另有 multipart 上传能力，文件页不调用该接口。

## 8. 项目版本与恢复（已移除，2026-12-24）

替代：`GET /projects/{projectId}/scene/versions` 列表、`GET …/scene/versions/{version}` 详情、`POST …/scene/versions/{version}/restore` 恢复，见 [backend-source-tools.md](backend-source-tools.md)。

`GET /projects/{projectId}/versions` → `ProjectVersion[]`

- `restorable=false` 的来源（旧成片、分镜草稿）**禁止**显示可用恢复按钮；只能查看。
- `kind`：`render`（成片）/`storyboard`（分镜）/`snapshot`（代码快照）。

`POST /projects/{projectId}/versions/{versionId}/restore` + `Idempotency-Key`：

- `restorable=false` → `422 capability_unavailable`（只读来源），不是 500。
- 成功 `202` + `TaskAcceptedResponse`（`task.kind = restore`）；恢复本身是异步任务，完成后才改项目内容。
- 恢复不删除当前版本；当前版本自动成为新的可恢复快照。

## 9. 规则与边界

- 项目阶段是人工判断，不与任务状态自动同步；「渲染中」可由后端建议，但必须用户可见可改。
- 场景状态派生自任务/检查，不允许前端自己拼；任何页面读同一份派生结果。
- 演示数据必须带 `demo: true`，且 `planned: true` 的项目不得参与渲染/检查。
- 删除场景/分镜不在本期契约内（01–06 期不做内容删除）。
- 产物与版本的区别：产物是**可审阅文档**，版本是**可恢复快照**，不得互相冒充。
