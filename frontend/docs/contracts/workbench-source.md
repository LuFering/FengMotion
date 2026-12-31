# 工作台工作稿、精准修改与确认出片

## 按需试片、续做和版本对比（2026-12-31）

- 正式出片接回同一任务时，监看区显示实际进度并提供停止入口。短时反馈避开操作区。停止沿用已有任务取消请求，不重新提交出片。
- `review.mjs` 通过 CLI 接收时间段、文字或实验名。见[参数与输出](../../../backend/docs/audits/2026-12-31-局部试片.md)。结果不会进入正式成片列表。
- 末轮失败后可选择「在新会话续做」。读取已有项目原始要求、修正、保留说明和会话中的制作请求，按可用性带入工作稿指纹和可回看成片时长。新会话只预填草稿，附件和画面选区由用户按需添加，原会话保留。
- 两条视频在联动模式可选择「查看差异」。在共同时间内取最多 48 个时点，以 96 × 54 缩略图的 RGB 差值定位。允许取消或隐藏，短暂变化可能漏采。默认静音，每次至多试听一版。

## 自检、续做与出片（2026-12-31）

- `--stills` 默认输出长边最多 960 px 的 JPEG，质量 85，超过 250 KB 以质量 70 和八成尺寸再渲染一次。`--format png` 与原 `--stills-format png` 均可切换格式，`--full-res` 保留原始尺寸。多帧额外返回 `contactSheet` 与 `hint`，同目录的 `contact-sheet.jpg` 标注帧号和秒数，沿用单次截帧额度。进度画廊仍按原接口提供缩略图。
- 运行中的重试诊断在监看区显示自动重连。413 的恢复动作见[对话契约](agent.md)。正式渲染沿用同一版本提交和时间线接口，复用命中写入后端日志。

## 长片创作（2026-12-28）

- GET `/api/projects/{projectId}/workflow/film` 在配置和入口都存在、可读且通过路径检查时返回 ready。可选 latestSource 包含相对路径 file 与 ISO 时间 updatedAt。无可读源码时为空。未就绪时 sourceFiles 仍为空。
- POST `/api/internal/stills-budget/consume` 仅供创作工具传入 permit 和绝对项目路径 project。两端解析项目根软链接，内部控制目录不允许软链接。返回 ok、used、limit。额度用尽返回 ok=false，轮次失效、路径非法或不匹配返回 403 stills_budget_inactive。
- 创作进度 SSE 使用已有 diagnostic 事件和 diagnosticKind=retry。对话进度显示简短提示，顶栏只展示允许的状态码和次数。
- 发送前点击「查看风格参考」调用已有 retrieval/search，限定 capability、skill、technique，最多 9 条，显示去重的能力与技法。字面匹配单独标注。可在正文指定方向，或写入可撤销的独立行 `本轮排除风格：[technique:示例ID]`。排除行不参与检索文本，实际创作按 kind 和 id 过滤所有同源片段。续轮会结合项目上下文，绑定外部技能时可跳过通用检索。

## 工作台点名与轨道目标（2026-12-28）

制作模式下选择 `@成员` 生成可移除的目标标签。普通输入仍沿用原创作作业，显式点名先保存用户消息，再向[项目委托接口](bots-ui.md#63-成员联结与明确点名2026-12-28)单独派单。正文保留用户原话，不写整片纠偏记录。消息、顶栏与具体轨头共用项目 SSE。

轨头连接、顶栏与协作卡使用同一项目的成员标识和任务编号进入 Bot 页。返回时针对原项目恢复会话与片段，优先使用 `selection.timeRange.startMs`，并可按 Diff 的时间点跳转。选择放入工作台草稿只追加文字，仍需用户发送。任务阶段、计时、流式预览和名册服务见 [Bot 界面契约](bots-ui.md)。

显式引用和时间范围优先，其次取当前已核验片段的轨道、片段、起止毫秒与工作稿指纹。基线变化时保留输入并提示重选。多处批注须逐条派单，含上传附件的输入须移除附件或取消点名。精确元素和画面引用只给建议。运行中的回合不把指定成员请求转成普通插话。

## 工作台输入区（2026-12-27）

输入框在同一行提供素材、技能、文件、权限、上下文、模型与发送。项目文件通过 `GET /api/projects/{projectId}/artifacts` 读取 `rootPath` 与 `items[].path`。选取文件仅将相对路径写入本轮草稿，执行目录仍由服务端绑定。权限菜单提供规划（只读）、需要审批、自动接受编辑、自动、完全访问。规划对应 `ask`，其余对应 `draft`。禁用引擎不支持的档位，运行期间锁定选择。待审卡支持允许本次、本轮同类允许和拒绝，详见[对话契约](agent.md)。
## 桌面首轮创作与编码（2026-12-27）

随包后端只对没有历史创作状态且版本为零的普通首轮应用默认节奏。样帧模式等待用户确认，沿用 awaiting_info 和现有样张结论，禁止平台自动出片。直接首版仍遵守工作稿及技能停点。只读提问、技能步骤、局部改稿和续轮沿用原规则。编码模式仅影响 Remotion 视频编码，自动模式允许回退软件，静帧和 WebGL 选择不变。请求字段不变。
## 顶栏观察创作与手动出片（2026-12-27）

- 沿用现有接口。创作轮询核对项目、请求和传入的会话、用户消息身份后向本窗口转发。读取 `state`、`phase`、`queued`、`queueAhead`，排队不计时。制作读取 `startedAt`，旧记录回退 `createdAt`，渲染优先 `phaseStartedAt`。只读 `awaiting_info` 有正文且无提问卡或样图时显示已答复。工作稿更新和出片分别呈现。
- 手动出片 `accepted` 只显示已受理，`running` 用进入该状态的 `updatedAt` 计时，缺失时不显示时钟。正常轮询沿用原指纹核对，缺少成片路径、指纹过期或断线显示结果待确认。接回只读查询仅确认历史成片时显示“出片记录已更新”。观察者不改变请求、取消、重连或存储语义。
## 创作单读取（2026-12-27）

- 复用「项目要求」的 `prompt.original.md`、`corrections.md`、[已采用决定与原文完整性](workflow-project.md)读取逻辑。创作单显示原话摘要、可用的已采用决定及保留要求，修改历史在项目要求中展开。原文不存在与读取失败分开呈现。
- 本轮引用只取当前会话中的非目标引用。添加沿用资源选择器，切换创作单不发送输入框文字。关联画布只作导航，项目默认技能由 `workflow-binding` 决定。步骤读取见[技能步骤契约](skill-workflow.md)。
- 仅在当前工程版本可核对时提供版本定位。工作稿有未出片改动时单独提示，不把预览、步骤成果或上次运行当作工程版本。无新增接口或持久字段。

## 批注逐条调整（2026-12-25）

- 编辑、重选、删除只更新当前会话草稿，无新增请求字段。文字取自主输入框最新内容，编号缺失、乱序或无法区分首条前缀时保留原文并提示修复。删除最后一条须确认移除目标，保留通用文字和素材。
- 重选精确元素时校验项目、版本、工作稿和文件指纹。区域、片段、时间段可以在同一画面来源和版本内互换。允许选择原位置，拒绝占用其他编号的目标。确认前切换会话或取消不会改写原组。
- 组内顺序决定编号，最后一条负责主引用。删除后只保留仍被引用的截图。剩一处时去掉编号，精确元素走单条 `target`，区域、片段或时间段走对应的单条 `scope`。单条区域仍使用原帧的像素位置和截图，不发送批注拼图。刷新后优先恢复原图。缺图时禁止发送，可逐条重选。

## 多个精确元素（2026-12-25）

- 实时预览点选有源码位置的元素并填写要求。首条确认后，若 `GET /projects/{projectId}/source/state` 返回 `sourceTargetBatch: true`，点选下一处并输入要求即可在原确认行选择「追加」。单纯引用未填写要求的元素不会开启追加。截图区域与轨道批注不能加入精确元素组。
- `targetSnapshot.sourceNotes.entries` 依次保存项目、版本、工作稿指纹、源码位置、文件指纹及描述。首条另记批注前的文字前缀。主输入框在第二处开始编号，展开目标可核对顺序。草稿和前端重试标识不保存 JSX 正文。
- 发送时按主输入框最新的连续编号读取要求，重新检查能力与工作稿状态，逐个请求 `source/target` 并核对文件、行列、指纹和会话。任何一项失败都不会自动改为单目标或整片。单处沿用 `target`，多处走 [sourceTargets](frontend-cross-module.md#122-结构化修改范围-scope)。

## 区域与轨道联合批注（2026-12-25）

- 从带有版本和工作稿指纹的画面点选或框选区域后，可在同一预览里继续选择区域、片段或时间段。输入要求后选择「追加」，仍沿用主输入框的编号。实时预览中精确绑定源码的元素按上方协议提交。
- 每个区域保存选取时的原帧时间、像素矩形与画面尺寸。`targetSnapshot.noteImages` 按引用 ID 在草稿内保存图像，图片字符串总长度超过 8192 个字符时通过草稿的可选字段 `imageToken` 关联本机 IndexedDB，重试记录不重复保存截图。读取时核对项目、会话、版本、来源指纹、目标位置与原始截帧信息。标记只用于本机恢复，不随请求提交。成片信息晚到或切换预览时保留批注，提交前按原来源校验。重新加载后若截图缺失，保留文字与定位信息，提示重新选择，不以其他时刻的帧代替。
- 发送前校验每条引用并生成一张带编号和选框的 JPEG 参考图。只为区域分配图格，编号与主输入框一致，轨道要求仍占用自己的序号。成片与工作稿不可混用。接口见 [结构化修改范围](frontend-cross-module.md#122-结构化修改范围-scope)。

## 多条轨道批注（2026-12-25）

- 第一条有文字的批注保留原输入形式。继续选中片段或时间段，输入要求后可在原确认行选择「追加」。主输入框保留通用文字，其后每条用行首 `[1] ` 至 `[8] ` 依次标记，允许多行。引用详情按相同顺序列出目标。替换仍保留原文。
- 草稿 `targetSnapshot.timelineNotes` 保存同一来源的指纹与有序目标引用。首条另记原文前缀，以便首次编号。正常引用和播放定位沿用最后一处。主输入框是每条要求的最终来源，编号缺失、重复、乱序或要求为空均阻止发送。
- 手动发送时按 [§12.2](frontend-cross-module.md#122-结构化修改范围-scope) 编成一次 `scope.kind=annotations` 请求。逐项核对项目、版本、指纹与目标，任何一处失效都保留草稿。单条、画面和源码目标继续使用各自已有契约。

## 轨道批注（2026-12-25）

- 选中片段、拖选、调整边界及 I/O 标记只更新界面。点击「AI 修改」后回车确认，才写入当前会话草稿。已有局部目标先确认追加或替换。时间线取消选择不移除主输入框中已确认的引用。轨头显隐和静音沿用各自的确认操作。
- 片段沿用 `trackClip`。成片选区使用 `timeRange`，实时选区在草稿中另存 `liveRangeHash`，由工作稿预览提供时间，绑定项目和版本。发送时复核当前工作稿指纹、版本、时长和选区，不可用时保留草稿并阻止提交。
- 实时选区提交 `scope.timeRange.liveDurationMs`。该字段仅用于 `kind=timeRange`。服务端复核工作稿版本、指纹，并检查选区结束时间不大于客户端当前实时预览报告的时长。缺省时沿用原成片校验。前后端需同步更新以支持该字段。

## 画面批注与手动发送（2026-12-25）

- 本地草稿 `targetSnapshot.annotation` 记录标签。可定位的实时元素附带 `source`，仅保存工程标识、基线版本、工作稿和文件指纹、源码位置与描述。优先选择实例文字的写入位置。确认批注时不发起创作作业。
- 用户发送修改要求时复用 `POST /projects/{projectId}/source/target`，请求体为 `{ src, fileHash }`。复核工程、版本、两个指纹及当前会话和选区后，沿用已有 `target` 提交。冲突时保留草稿并提示重选。会话已切换则丢弃迟到的响应。
- 成片点选、拖框和缺少源码定位的实时区域沿用截帧，发送 `previewImage` 与 `scope.kind = region`、时刻和像素矩形。没有可用截帧时不提交。单个画面目标沿用原协议，追加多个区域见上方联合批注约定。

## 首轮起稿、项目画面规格与只读讨论（2026-12-24）

- 画面规格归位为项目设置：画布左下「画面规格」直接调用 `PATCH /api/projects/{projectId}`（带 `If-Match`）保存 `width / height / fps / targetDurationMs`，支持传 `null` 恢复默认，不再往对话输入框或聊天消息中拼接规格前缀文本。
- 后端 `ProjectCreationService` 在发起制作/讨论轮次时自动将项目已保存的画面规格注入 Agent 指令上下文（不污染用户消息和 `corrections.md`）。对尚未重打包的旧版后端返回 `400 validation_error` 时，前端先将 `targetDurationMs` 写入服务端，并将宽高与帧率暂存本机并提示用户。
- 输入框权限菜单提供「规划（只读）」模式：无会话时先创建并绑定服务端会话，`POST /chat-sessions/{sessionId}/messages` 携带 `mode: "ask"`，再将消息 ID、会话 ID 与 `outputMode: "ask"` 提交到 `POST /projects/{projectId}/creation-jobs`。只读期间拒绝直接提交源码修改目标，写入失败不降级为工程修改且保留草稿。预设的「先看分镜方案 / 按此方案制作」模板流程已移除。
- 异常与实时预览恢复边界：本地服务断开或版本/消息读取失败时，主画布展示专属恢复态而不显示空项目构图预览；工作稿存在但 `POST /live-preview` 失败时，无成片呈现「重启预览 / 直接生成成片」，有成片回看时明确标示所看版本是否未包含最新工作稿改动并提供「重启预览」；运行中 `POST /creation-jobs/{id}/steer` 返回 `delivered: false` 或失败时自动转入排队并显式通知用户。


更新：2026-11-23。实时预览的进程接口见 [live-preview.md](live-preview.md)。本文约定当前工作稿和成片版本之间的边界；不改变工作台布局。

## 工作稿状态

`GET /api/projects/{projectId}/source/state` 返回：

```json
{
  "projectId": "...",
  "version": 1,
  "sourceHash": "files=4;sha256=...",
  "renderedSourceHash": "files=4;sha256=...",
  "dirty": true,
  "status": "dirty",
  "operationBusy": false,
  "sourceTargetBatch": true,
  "artifactPath": "renders/project-....mp4"
}
```

`sourceHash` 来自工作区实际源码与素材，`renderedSourceHash` 来自当前已提交成片。`version` 为场景版本，无成片时为 `0`。`status` 为 `unrendered`、`clean`、`dirty` 或 `unknown`。旧版本缺少源码指纹时 `dirty` 为 `null`，不能假定已同步；空的新工程未出片时 `dirty` 为 `false`，写入源码后为 `true`。读接口不登记版本，不创建源码快照。

工作台在工程就绪或已有可回看的画面时查询，源码刷新、写回、撤销、制作或出片结束后重新读取。读取失败时清除旧状态并允许重试。只有与当前版本相符的明确 clean 才提示已同步。预览进程的撤销步数只表示本次进程可撤销的历史，不作为未出片判断。源码改回与成片相同的内容后，`dirty` 自动变为 `false`。渲染期间的新修改继续保留为工作稿。

## AI 修改只保存工作稿

工作台改稿作业可提交 `botDispatch: true`。该字段参与幂等，旧请求可省略。需同时提供 sessionId、userMessageId、requestId 和 outputMode=draft，不能带工作流或技能步骤。否则返回 400 validation_error。未知引擎返回 422 capability_unavailable。精确源码目标允许委托，只返回建议。明确拒绝时显示本次错误，禁止用同编号旧结果替代。送达不明时按原请求编号查询。见 [Bot 委托契约](bots-ui.md)。

现有 `POST /api/projects/{projectId}/creation-jobs` 增加：

```json
{
  "requestId": "unique-request-id",
  "intent": "把标题改短",
  "outputMode": "draft",
  "baseVersion": 1,
  "sourceHash": "files=4;sha256=..."
}
```

其他会话、消息、引擎、资源引用与取消字段沿用原契约。实时工作台发送 `outputMode: draft`；成功修改的终态为 `edited`，回复保存到原会话，`version`、`artifactPath` 为 `null`。没有源码改动仍返回 `awaiting_info`。任务恢复和同 ID 重试识别 `edited`，不会重新执行或补渲染。缺省及 `render` 保留原制作工作流行为；显式镜头首次制作不能混用 `draft`。

实时预览活跃期间，普通项目对话改动源码也延后出片；工作台的显式 `draft` 请求不依赖预览进程是否仍活跃。

显式 `draft` 请求的全工程修改也先在独立源码副本运行，保留工程指引作为上下文。候选只应用 `src/`、`public/`、`film.config.json` 和 `package.json`；写回时取得共享写入锁、复核原始工作稿指纹，普通异常回滚多文件变更，成功后清理临时副本及应用备份。Agent 失败、执行取消、基线变化或写入锁占用均不能将候选覆盖到原工作稿。该机制不等于操作系统沙箱，也不承诺断电时多文件原子提交。

## 结构化修改范围 scope（2026-12-25 更新）

`POST /api/projects/{projectId}/creation-jobs` 可选字段 `scope`，轨道片段与元素目标 `target` 互斥，形状与规则见 [frontend-cross-module §12.2](frontend-cross-module.md)：`{ kind: timeRange|trackClip|region|frame, baseVersion, clip?: {origin,trackId,trackName,clipId,clipName}, timeRange?: {startMs,endMs}, atMs?, region?: {x,y,width,height}, frameWidth?, frameHeight? }`。

- 只能与 `outputMode: draft` + `baseVersion` + `sourceHash` 一起用（同 `target`），`scope.baseVersion` 必须等于请求 `baseVersion`；镜头首次制作不能带。
- `kind=trackClip` 只带 `baseVersion`、`timeRange` 与 `clip`。来源 `live` 支持首版出片前的工作稿（版本 0），由前端核对当前采集结果，服务端校验结构、版本与指纹。来源 `film` 还要求当前版本成片的真实序列清单与源码、轨道、片段及时间一致，失配返回 `409 source_changed`。
- 同一清单内不同片段的轨道名、片段名及起止毫秒都相同时，工作台拦截引用和提交，提示先区分片段或父级名称。成片提交还由服务端复核，歧义返回 `409 source_changed`。不同 ID 仍需正常核验，不能凭 ID 猜测源码位置。
- 成片片段使用清单中的起止秒数分别四舍五入到毫秒。播放器容器时长的允许误差只用于匹配成片，不用于缩短片段。模型提示从毫秒还原最近的整数帧，结束帧不包含在选区内。普通时间段仍按覆盖的帧计算。
- 校验：`kind=timeRange` 需 `timeRange` 且 `0 ≤ startMs < endMs`；`region` / `frame` 需 `atMs`、`frameWidth`、`frameHeight`；`region` 宽高 > 0 且在画面内。除实时工作稿片段和带 `liveDurationMs` 的实时选区外，按当前版本校验 `endMs`、`atMs` 不超过已出片版本的实测片长（`output.durationInFrames / fps`，允许 1 帧误差），`frameWidth/Height` 与版本画面尺寸一致；版本规格读不到时不校验该上限，不拿默认值冒充。不合法 → `400 validation_error`；版本已变 → `409 version_conflict`。提交时与开始执行时都校验。
- 后端在用户原话之后追加结构化段落「## 本轮修改范围（结构化参数，后端已校验）」：范围类型、基准版本、起止秒/毫秒与换算帧号、截帧时间（`previewImage` 即该帧）、区域像素坐标，以及范围规则（只改范围内可见内容；不改影响范围外的共享常量/全局样式，确需改先说明并追问；范围内找不到对象就追问 `awaiting_info`，不猜；最终回复用一句画面语言说明改动范围）。项目指引 v10 在「最终回复」段加了同一句要求。
- `scope` 进入请求幂等摘要；作业结果原样回显为 `result.scope`。
- 前端保留用户原话，引用标签显示片段名和时间段。

## 创作作业 phase 取值（2026-11-26）

`GET /api/projects/{projectId}/creation-jobs/{requestId}` 的 `phase` 在 Agent 执行期间随实际动作推进，`state` 语义不变：

| phase | 含义 | 何时写入 |
|---|---|---|
| `accepted` | 已受理、尚未登记任务 | 排队中 |
| `analyzing` | Agent 读需求、查资料，尚未改工程 | 作业开始 |
| `editing` | Agent 正在写/改源码（含执行起步骨架脚本） | 第一次写文件类工具调用 |
| `checking` | Agent 正在渲染几帧静图自检 | 执行 `render-project.mjs --stills` |
| `rendering` | 后端正在渲染成片并登记版本 | Agent 结束且源码有改动 |
| `completed` / `edited` / `awaiting_info` / `failed` | 终态 | 同原契约 |

`editing` 与 `checking` 可在 Agent 执行期间多次往返。阶段只用于展示，是否改动工程仍以源码指纹为准。前端未识别的取值应按「执行中」处理（现有 `RightPanelThread` 对未知值显示「正在执行修改」，兼容）。

起步骨架带占位标记 `fengmotion:starter-placeholder` 时，工程配置读取返回 `film_entry_placeholder`（400），对话不会自动出片、创作作业以 `failed` 结束并带该说明；删掉标记写入画面后恢复正常。

## 解析精准源码目标

`POST /api/projects/{projectId}/source/target`

```json
{ "src": "src/Coffee.tsx:170:5", "fileHash": "预览读取时的文件指纹" }
```

行、列均从 `1` 开始。后端核对文件指纹，并用共享 Babel parser 按真实 JSX 节点定位，返回：

```json
{
  "projectId": "...",
  "baseVersion": 1,
  "sourceHash": "files=4;sha256=...",
  "target": {
    "file": "src/Coffee.tsx",
    "line": 170,
    "column": 5,
    "fileHash": "64位SHA-256",
    "code": "<Chars text={'原标题'} style={{fontSize:106}} />"
  }
}
```

解析入口兼容旧预览的 16 位截断 SHA-1 与 40 位完整 SHA-1，返回统一的完整 SHA-256；新预览服务的文件指纹也使用完整 SHA-256。实际修改请求只接受解析后返回的 64 位指纹。只能定位项目内 `.tsx` / `.jsx` 文件，拒绝绝对路径、路径穿越、符号链接、依赖目录及非 JSX 位置。单文件最多 1 MiB，目标 JSX 最多 32768 个 UTF-16 代码单元。

前端将返回的 `baseVersion`、`sourceHash`、`target` 原样加入 `draft` 制作请求。文字优先绑定实际传入文字的组件调用处，避免默认修改公共组件定义。提交前和开始执行时都复核；文件变化、源码原文不同或基线过期返回冲突，不能自动改用最新行号或全工程模式。

精准任务先复制已校验的源码及只读上下文，在独立副本运行现有 Agent。模型可自由改写选中 JSX 的结构、表达式与属性。写回前必须同时满足：

1. 选中 JSX 前后的源码完全保留，文件内其他内容不能改变；
2. 修改后的文件可解析，其他源码、配置和素材没有改动；
3. 工作稿仍与原基线一致，文件指纹及 JSX 原文仍匹配；
4. 取得与预览服务共享的短期写入锁，然后原子替换目标文件。

越界和无效候选只存在于副本中，失败后清理，不登记版本、不覆盖工作稿。需要新增导入、调整其他组件或全局风格时，应明确扩大修改范围后发起普通工作稿任务。该范围是源码 JSX；循环生成的多个运行时实例可能共用同一源码目标。独立副本是写回边界，不等于 Agent 的操作系统权限沙箱。

## 确认出片作业

`POST /api/projects/{projectId}/render-jobs` 返回 `202`：

```json
{
  "requestId": "unique-render-id",
  "baseVersion": 1,
  "sourceHash": "files=4;sha256=...",
  "prompt": "确认当前工作稿"
}
```

`GET /api/projects/{projectId}/render-jobs/{requestId}` 查询，`POST /api/projects/{projectId}/render-jobs/{requestId}/cancel` 取消出片。状态包括 `accepted`、`running`、`rendered`、`failed`、`cancelled`、`interrupted`。对象含 `projectId`、`requestId`、`state`、`result`、`errorCode`、`error`、`createdAt`、`updatedAt` 和可选的 `progressPercent`。成功 `result` 保留原 `FilmRenderResult` 字段并增加 `sourceHash`。

2026-12-26 起，`progressPercent` 为渲染器实际报告的 0 到 100 整数，仅在 `running` 且已取得进度时有效。其他状态、无样本或旧服务可返回空值或省略。前端核对项目和请求身份后显示，接回原作业重新读取，断线与结束时丢弃。100% 只表示进入保存阶段，必须以 `rendered` 和已核对的版本为准。遇到 `render_timeout` 时工作稿保留，可重新发起出片。

改稿重试与出片接回分别处理。只有同一会话、同一用户消息的创作请求明确为 `failed`、`interrupted` 或 `cancelled` 时，重试才为这次尝试分配新的任务 ID。状态不明时沿用原请求，防止断线后重复执行。

工作台按项目在 `sessionStorage` 暂存请求。刷新、恢复网络和手动接回只 GET 原请求，复用正在进行的轮询，不补发 POST。返回的项目和请求身份须一致。查询失败或核对结果指纹时断线保留身份，接回查询返回 404 或确认终态后清除。若出片后工作稿已变更，提示仍有新改动。队列满（`render_queue_full`）和已出片（`source_already_rendered`）作为操作提示处理。历史版可下载自身文件，修改前需先回到当前版或恢复。

版本和工作稿指纹在接单及执行时校验；源码复制前后与快照自身都必须等于请求指纹。开始渲染后只读这份快照，允许用户继续修改工作稿。提交仍使用场景版本条件更新，成功后保存视频、轨道和历史快照；渲染失败、取消或提交冲突不登记新版本，清理未提交产物。

同一项目、同一请求 ID、相同内容返回原作业或原成片；相同 ID 不同内容返回 `task_idempotency_conflict`。浏览器断开不会取消任务。前端保留未确认请求并在重连后查询原作业，不能因为超时另造 ID。服务重启后通过版本中的请求凭据恢复已提交但回执未保存的结果；没有提交证据的运行记录标记 `interrupted`，不自动重新渲染。

已登记请求的精确重放不依赖当前工作区是否仍可读取；新请求仍需通过项目及源码基线校验。取消排队请求立即持久化 `cancelled`，移出执行队列并释放项目名额；取消运行请求可能先返回 `running`，待执行收尾后查询终态。取消标记独立于线程中断位，渲染器吞掉中断也不能据此提交尚未登记的结果；已提交版本仍以真实成片为准。正常关闭将未执行队列记录为 `interrupted`，并中断运行任务收尾。

`POST /api/projects/{projectId}/workflow/render` 与同步 `POST /api/projects/{projectId}/renders` 已移除（2026-12-24），出片统一走上述带基线的后台作业；前端 `renderFilm()` 不再通过旧接口无条件重发。

## 冲突与维护

成功和业务错误响应均不缓存。重点错误码：`source_changed`、`version_conflict` / `scene_version_conflict`、`source_target_invalid`、`source_target_out_of_scope`、`source_busy`、`project_busy`、`task_idempotency_conflict`。收到冲突先读取当前状态并让用户核对，不能自动覆盖或扩大目标。

出片作业的 `errorCode`：`render_cancelled` 表示用户主动取消出片，作业终态为 `cancelled`，工作稿保持不变；前端 `sourceRender` 客户端此时抛出 `code: render_cancelled`，界面按轻提示处理（如「已取消出片，工作稿仍保留」），不当作失败、不显示错误态。`render_interrupted` 表示服务关闭导致出片中断，按失败提示并让用户核对工作稿后重新出片。

Java 精准写回和预览服务手动写回/撤销共用 `.fengmotion/source-write.lock/`。锁只在实际写入期间持有，不锁住模型生成或整片渲染。正常成功/失败均释放自己的锁；强杀恰好发生在写入期间时保留锁以避免覆盖。只有确认 `owner.json` 中的进程已退出且没有其他写入后，才可人工清理遗留锁；不要根据时间擅自抢锁。外部编辑器不参与此协议，仍须依靠文件指纹检查和用户核对。

历史源码恢复也持有该共享锁，直到恢复提交或失败回滚结束；预览编辑占锁时恢复返回 `source_busy`。显式draft、旧自动出片制作与项目聊天现均通过候选副本写回；精准JSX和旧文字接口也写恢复日志。只允许应用约定的源码/素材范围，不把工程外文件纳入回写。新增取帧与写入中断恢复见 [backend-source-tools.md](backend-source-tools.md)。

## 验证入口

后端：`ProjectDraftCreationTest`、`ProjectWorktreeApiTest`、`SourceRenderJobsTest`、`SourceTargetServiceTest`、`LivePreviewRuntimeTest`。前端：`source-render.test.mjs`、`source-write-guard.test.mjs`、`live-edit.test.mjs`。

真实出片验收仅对独立数据库/项目运行，包含一次真实 Agent 修改时使用 `--real-agent`：

```bash
FENGMOTION_ACCEPTANCE_API=http://127.0.0.1:18084/api \
FENGMOTION_ACCEPTANCE_REPORT=/tmp/workbench-source-acceptance.json \
node backend/src/test/workbench-source/acceptance.mjs --real-agent
```

脚本创建新项目，验证 v1 → 手动修改/撤销 → 过期目标拒绝 → 精准工作稿修改 → 热更新 → 确认出片 v2 → 请求重试不重复出片。不会改已有 coffee 项目。


### Q 轮完整对话出片入口补充（2026-11-27）

完整对话当前最近一次实质修改卡可调用同一 `render-jobs` 客户端，后续只提问不撤销该入口。首次状态未读到时禁用新出片，提交前再次读取工作稿；clean且有产物不重复创建版本。刷新遗留请求先只读查询终态并清理已完成身份，未完成可接回同一requestId。恢复到旧源码产物时比对返回sourceHash与当前工作稿，若稿已变更，不把旧片冒充当前稿成果，保留再次出片动作。导出按钮始终使用该卡对应artifactPath和版本，不替换成项目最新文件。

超时且后端明确 `draftKept=true` 时，当前失败卡也提供「从保留稿出片」，沿用上述状态/版本/指纹保护；未保稿不显示。该操作仅渲染保留稿，不再次启动AI；画面是否完整仍需确认。
