# 前端跨模块契约（界面优化轮 · 冻结版）

状态：**已冻结**（2026-11-25，界面优化 Phase 0-D）。适用于本轮 S1～S5 子任务并行期间；轮次结束后由主智能体评估解冻或升级。
性质：前端内部契约（组件 / hook / 类型 / 样式选择器 / 本地存储键），不涉及后端 HTTP；后端接口仍以本目录其他文档为准。
来源：本文所列定义均为**现状原样**，经 2026-11-25 只读盘点核对（文件:行号以盘点时为准，行号会漂移，以导出名为准）。

## 1. 冻结规则

1. **签名冻结**：下文「对外接口」中的导出名、参数、返回类型、Props 不得删除、改名或改变语义。确需扩充时只允许**新增可选字段**，且必须在交付报告「待主智能体接线项」中列出。
2. **类名冻结**：被其他组样式覆盖的 DOM 类名（§4）不得改名或改层级。
3. **存储键冻结**：§5 的 localStorage / sessionStorage 键名与值形状不得改。
4. **单位冻结**：界面内部时间一律**秒**；毫秒只出现在既有的参考片段字段（`startMs` / `endMs`、`PendingAsset.range`）。不得新增秒/毫秒混用点，换算只在既有边界函数内做。
5. 发现契约本身有缺陷：停在边界，写进报告，由主智能体裁决；不得自行改对方文件。

## 2. 写集划分（物理互斥）

| 组 | 独占可写 |
|---|---|
| 主智能体 | `src/app/**`、`src/shared/**`、`src/api/**`、`src/styles/**`、`src/index.css`、`src/main.tsx`、`features/creation/hooks/useAgentTasks.ts`、`features/creation/services/creationClient.ts`、仓库进度文档 |
| S1 起步与对话 | `features/home/**`、`features/project/**`、`features/chat/**`（含 `ConversationSidebar`、`SessionGroup*`、`useSessions`、`useDraftStore`，均实际位于 `features/chat/`）、`features/creation/services/creationEntry.ts`、`creationResources.ts`（`StartCreation.tsx`、`genomes.ts`、`start.css` 已于 2026-11-26 删除） |
| S2 工作台核心 | `features/workbench/` 中除 S3 所列以外的全部：`Workbench.tsx`、`components/{console,stage,timeline,topbar,rightpanel}/**`、其余顶层组件（含 `WorkbenchReview.tsx`、`SceneVersionPanel.tsx`、`ResourcePicker.tsx`）、`hooks/{submit,rightpanel,session,modify-target}/**`、`hooks/stage/**`（除 `useWorkbenchExport`）、`hooks/useSceneVersions.ts`、`hooks/useWorkbenchSplit.ts`、`model/**`、`services/**`（除 `workbenchReviewService`）、`styles/**`（除 `workbench-desk.css`） |
| S3 审阅精修交付 | `features/scene-editor/**`、`features/creation/RenderDelivery.tsx`、`features/workbench/components/{WorkbenchReviewDesk,WorkbenchPreviewCompare,TaskDetailWorkspace,TaskRecordPanel,BriefPanel,BriefDetailWorkspace}.tsx`、`features/workbench/hooks/review/**`、`hooks/stage/useWorkbenchExport.tsx`、`hooks/useWorkbenchReview.ts`、`services/workbenchReviewService.ts`、`styles/workbench-desk.css` |
| S4 工作流 | `features/workflow/**` |
| S5 资源与设置 | `features/assets/**`、`features/fx/**`、`features/reference/**`、`features/settings/**`、`features/harness/**` |

- S2 / S3 共用的样式（`workbench-review.css`、`workbench-studio.css`、`workbench/tray-composer.css`、`workbench-a2/right-island.css`）归 **S2 独占**；S3 需要改时提交改法，由主智能体转 S2 或合入时处理。
- `features/workbench/model/**` 归 S2，S3 只读。
- 全局样式入口 `src/index.css` 归主智能体：子任务新增需全局引入的 css 时提交接线诉求。
- 测试：各组可在 `tests/` 新增本组模块的 `*.test.mjs`；不得改其他组既有测试。

## 3. 对外接口（签名冻结）

### 3.1 S1 → S2（工作台右栏直接复用对话组件）
- 组件 Props：`chat/components/LeiBoxComposer`、`chat/components` 桶导出的 `ChatMessage` / `ChatSkeleton`、`AssistantTurnContent`、`MarkdownText`、`StreamedText`、~~`ProcessDrawer`~~（第四轮删除）、`conversation/ProcessToggle`、`conversation/LiveRunStatus`、~~`CreationProgress`~~（第四轮删除）、`RenderCard`、`bencho/ContextMeter`、`TargetSummaryPill`。
- Hook / 类型：`useSessionDraft`（`chat/hooks/useDraftStore`）、`SessionsState` / `Session`（`chat/hooks/useSessions`）、`ChatState`（`chat/hooks/useChat`）、`useScrollFollow`、`chat/model/draft/draftTypes` 全部导出（`DraftAttachment`、`TargetSnapshot`、`SessionDraft`）。
- 服务 / 模型：`chatStreamManager`、`chat/model/roundOutcomes`、`chat/services/roundOutcomeBackfill`、`chat/model/sendPlan`、`chat/model/sessionMapping`、`chat/model/sessionDisplay`、`chat/model/processSummary`、`project/projectRenderEvents`、`project` 的 `ProjectSummary` 与 `PROJECTS`。
- `creation/services/creationResources` 的导出（S2 有 3 处引用）。

### 3.2 S3 → S2
- `scene-editor/SceneEditorWorkspace` Props（由 S2 在 `Workbench.tsx` 挂载并传 `consoleHeader`）。
- `scene-editor/services/sceneEditorService`（`readDocumentsVersion`、`readDocuments`）与 `services/sceneRender`（`readEditorRenders`、`editorRenderVisuals`）导出。
- `hooks/useWorkbenchReview.ts`、`services/workbenchReviewService.ts` 导出（S2 监看区、底栏、`useProjectRender`、`useRealModify` 与 `api/studioApi.ts` 依赖）。
- `useWorkbenchExport` 返回值形状（`previewActions` 渲染在 S2 的 `WorkbenchProjectBar`）。

### 3.3 S2 → S3
- `WorkbenchProps`（`Workbench.tsx` 导出，S3 的 `hooks/review/*` 与 `useWorkbenchExport` 引用）：S2 只能新增可选字段。
- `model/stageVisual`、`model/versionIdentity`、`model/previewGeometry` 导出。

### 3.4 S4 → S2 / S3 / S1
- `workflowService` 及类型（`WorkflowDef`、`WorkflowRun`、`WfArtifact`、`evaluateGate`、`GATE_PRIMARY_KIND`）、`workflowTemplates`、`model/contentOutline` 依赖的工作流结构。

### 3.5 S5 → 全仓
- `harness`：`HARNESSES`、`useHarnesses`、`useHarnessSelection` 及模型可用性状态词。
- `assets`：`assetApiService`（`getFileURL`、`getThumbURL`、`importFiles`、`updateAsset`）、`myAssets`、`initLibrary`、`BUILTIN_ASSETS`。
- `assets/hooks/usePendingAssets`：`registerComposer`、`deliverToComposer`、`DeliverableAsset`、`PendingRefCard`、`PendingFxCard`、`PendingAsset`、`AssetPurpose`、`PURPOSE_LABEL`、`setAssetDragData`。修函数内部实现（如约第 130 行改用 `toast()`）不受限。
- `fx/model/fxTechniques`、`reference/model/referenceLibrary`（`REFERENCE_SEGMENTS`、`REFERENCE_VIDEOS`）。

### 3.6 主智能体 → 全部（壳层与共享层）
- 跳转只经 `App.tsx` 注入的回调（`onNavigate`、`onOpenWorkbench(sessionId?)`、`onBack`、`onSwitchProject`），子任务不得直接改 `view` 或写 `body` 视图类名。
- 项目会话选择规则（`App.tsx` 的 `sessionForProject`）：当前激活且属于该项目 → 该项目上次工作台会话 → 该项目最新一条。子任务不得另写「回退到最新一条」的逻辑覆盖用户当前会话。
- 侧栏选中归属：`shared/navigation/views.ts` 的 `navOwnerOf`。
- 轻提示使用 `shared/lib/toast.ts` 的 `toast(text, options?)`。参考片和特效也使用同一入口。普通回执在中上方，带操作的通知在右下方。两个位置独立计时，悬停或聚焦暂停关闭，超长正文可滚动。
- 项目目录、工作流与三库使用 `SearchField`。按 `/` 聚焦，Esc 清词，Enter 或 ↓ 聚焦首项。中文组字期间保留候选操作。目录页的版本条件与工作流分类独立于搜索词。
- 空 / 错 / 加载状态：`shared/components/fm/{EmptyState,ErrorState,LoadingState}`。`EmptyState` 的 `action` 为主动作，`secondary` 为次动作（灰阶），不要反过来用。
- 页面骨架按区域选择 `grid`、`list`、`workspace` 或 `preview`，小区域沿用 `inline`、`list-row` 或复用 `LoadingCaption`。等待 5 秒后补充说明，有可核对的计数才展示进度。分包由 `shared/components/lazyView` 在出错区域重试，预取不挂载页面，业务重试仍由数据所有者处理。鼠标停留 130 毫秒再预取，离开取消，按下或键盘聚焦立即预取。分包重试包括失败的样式。键盘重试时若用户已转移焦点，不抢焦点。目录没有指定会话时不逐项目扫描会话。恢复已有会话通过会话详情定位项目，无项目的会话深链可回退到逐项目查找。
- 三库分包占位与页面共用 `LibraryHeaderTabs`、`onBack` 和完整的 `backLabel`，不再次拼接返回文案。当前分区决定默认导入名称，暂无导入动作时保留等宽的非交互占位。`LibraryChoices` 允许按单项设置 `disabled`。
- 侧栏收起：`body.hm-nav-hidden`。窄于 1024px 由壳层自动收起；功能目录只有工作台全屏（`wb-fullscreen-active`）既有逻辑可以切换它。
- **工作台两个独立状态（Phase 1 后语义）**：`panelOpen` 只表示左侧控制台开合（setter 仍以 `setPanelOpen` 传给 S3 的 `useWorkbenchExport` 等，签名不变）；`immersive` 只表示用户显式进入的沉浸全屏。窄窗（≤ 900px）初始与跨过 900px 时由 S2 自动开合 `panelOpen`，**不会**进入 `immersive`。需要「把画面让出来」的功能调用 `setPanelOpen(false)`，不得自行挂全屏类名。
- **工作台全屏类名 `body.wb-fullscreen-active`**：只在用户于工作台**显式**进入沉浸全屏时挂载；窄窗自动收起右栏、面板初始收起等非用户意图的状态**不得**挂载（它会连带隐藏壳层把手与项目栏，用户没有出口）。离开工作台、切走视图或工作台卸载时必须清理，并恢复进入前的 `hm-nav-hidden` 状态。
- **左上角把手安全边距**：侧栏收起时左上角有「显示导航栏」把手。各页顶栏贴左的内容用 `padding-left: max(<原值>, var(--hm-edge-inset))` 让开它；侧栏可见或工作台全屏时该变量为 `0px`。

## 4. 被跨组覆盖的类名（不得改名）

| 类名 | 所属组件（所有者） | 覆盖方 |
|---|---|---|
| `.ctx-*` | `bencho/ContextMeter`（S1） | `workbench-a2/right-island.css`（S2） |
| `.lbx-host` | `LeiBoxComposer`（S1） | `workbench-a2/right-island.css`（S2） |
| `.wb-target-pill-wrap`、`.tp-hint`、`.wb-target-*` | `TargetSummaryPill`（S1） | `open-workbench/columns.css`（S2） |
| `.se-workspace`、`.se-body`、`.se-console`、`.se-main`、`.se-header` | scene-editor（S3） | `open-workbench/edit-mode.css`、`workbench-studio.css`（S2） |
| `#pane-flow .wb-a2`、`.open-workbench-layout[data-editor]`、`.wb-top-actions` | 工作台（S2） | `scene-editor/styles/scene-editor/refinements.css`、`header.css`（S3） |

## 5. 存储键（不得改）

| 键 | 存储 | 所有者 | 值 |
|---|---|---|---|
| `fengmotion:session-draft:v1:<projectId\|__global__>:<sessionId\|__draft__>` | local | S1 | `SessionDraft`（持久化时去掉 `rawFile`、`uploadId`、`previewUrl`、`uploading`、`progress`） |
| `fengmotion-draft-images` / `drafts` | IndexedDB | S1 | 关联上述草稿的可选字段 `imageToken`，每个草稿键一行，存放超出内联上限的区域截图及定位信息。详见[批注截图本机恢复](../../../docs/decisions/2026-12-25-批注截图本机恢复.md)。 |
| `fengmotion:active-session:v1` | local | S1 | 会话 id |
| `fengmotion:workbench-session:<projectId>` | local | 主智能体 | 会话 id，只写属于该项目的会话 |
| `fengmotion:nav-hidden` | local | 主智能体 | `'1' \| '0'`，只记宽屏下的手动选择 |
| ~~`fm-open-workflow-v1`~~ | local | 已下线 | 2026-11-26 按作者裁决删除读取方与 `autoRun` 链（写方此前已随遗留链下线），本键不再使用 |
| `fm-pending-sub:<projectId>`、`fm-correction-attempt:<projectId>` | session | S2 | 待处理提交与重试标识 |
| 待发送清单、参考片段 / 特效拖拽暂存、参考清单 outbox | local / session | S5（`AppShell` 与 S4 只读） | 见 `usePendingAssets.ts`、`refLibraryStore.ts`、`fxLibraryStore`、`workflow/model/editorStorage.ts` |

## 6. 跨模块数据结构（现状冻结 + 本轮规则）

### 6.1 草稿与附件
- 结构：`features/chat/model/draft/draftTypes.ts` 的 `DraftAttachment`、`TargetSnapshot`、`SessionDraft`。草稿身份只由存储键 `projectId:sessionId` 区分。
- 首页交接：`App.tsx` 的 `homeTransfer = { sessionId, draft, files: { file, kind }[], intent }`，由 `Conversation` 在 `sessionId === activeSessionId` 时一次性消费。
- 本轮规则：发送失败必须保留草稿；不得改 `draftKey` 格式。2026-11-26 作者裁决：首页点「开始」即视为显式发送，对话页消费交接后**自动发送一次**（附件就绪后才发；引擎不可用、附件失败或发送报错时停下并保留草稿与附件）。

### 6.2 画面帧 / 框选区域
- 结构：`api/studioApi.ts` 的 `AgentReference`，`kind: 'preview'`（`source: PreviewSource`、`timeSeconds?`、`bbox?: { x, y, w, h }`）；草稿侧为 `TargetSnapshot.bbox: [x, y, w, h]`。
- 坐标基准（现状即规则）：`bbox` 是相对**画面内容区**（已扣黑边，`model/previewGeometry.ts` 的 `containedMediaRect`）的 0～1 归一化值。新增任何区域代码必须走同一换算，不得用舞台坐标。
- 版本身份：引用随 `source.revision` / `TargetSnapshot.version` + `versionSeries`；同一版本号在不同 `versionSeries`（`editor:<sceneId>`、`workflow:<workflowId>`）之间不可比较（`model/versionIdentity.ts`）。

### 6.3 时间段选区
- 结构：`features/workbench/model/timeRange.ts` 的 `TimeSpan { start, end }`（秒，相对当前预览片段开头）；草稿侧 `TargetSnapshot.rangeSpan`。
- fps 来源顺序：实时 `live.fps`；成片 `timelineManifest.fps ?? referenceTimeline.fps ?? sceneFilmMeta.fps`。演示常量 `FILM_FPS = 30` 只能作为最后兜底，不得新增依赖。

### 6.4 修改提交
- 工作台：`useWorkbenchSubmit` 分流 → `submitFilmCorrection`（`POST /projects/{projectId}/creation-jobs`，`CreationInput`）或 `submitSceneModify`。我的创作：`sendToServerSteps` → `submitCreation`。
- 本轮规则：提交前界面展示的目标（项目、会话、版本、时间段、区域）必须与发出的载荷同源；载荷结构本轮不改。

### 6.5 跨库资源返回（2026-12-27）

- `App` 通过 `AppShell` 把返回位置和清单目标分开传递。页头与侧栏使用同一 `returnToCreation`。列表的项目焦点不指定会话，三库互切保留来路。
- `PendingAssetsDrawer` 用可选 `destination` 描述目标。工作台内的 `DeliverableAsset` 仍由 `registerComposer` / `deliverToComposer` 交给当前输入框。跨页添加经项目与会话校验后写入目标草稿，见[素材界面契约](assets-ui.md)。失败时保留清单。
- `WorkbenchProps` 可选 `pendingFocus`、`onPendingFocusConsumed` 只用于展开对话和聚焦。按项目、会话核对并消费一次，与首页自动发送分开。

## 7. 已知缺口（本轮不改，记入后续）

1. `AgentReference` / `TaskRequest` 两套定义并存（`api/studioApi.ts` 与 `api/types/task.ts`，`shotId` / `sceneId` 不一致，契约层缺 `preview`）。
2. `ComposerAttachment` 同名两套（`chat/model/composerAttachment.ts` 与 `chat/components/ComposerAttachments.tsx`）。
3. 区域引用未记录坐标基准与原始宽高；`bbox` 元组 / 对象两种形状。
4. 时间选区未记录 fps、帧号与 `visualId`；恢复选区时不核对是否同一预览与版本。
5. 提交载荷中时间段与区域只拼进 `intent` 文本，「我的创作」路径丢弃 `bbox`、时间截到整秒。
6. 草稿与 `homeTransfer` 缺 `projectId` / `schemaVersion`；附件为原始 `File`，刷新即失。
7. 跨库投递不带目标项目 / 会话，`toDeliverable` 丢 `params`、`range`、`fxVersion` 恒空。
8. 跳转协议：`fm-nav` 不带 `sessionId` 且不校验 origin；部分跳转绕过未保存守卫。
9. 待处理提交键只按项目区分，不按会话。
10. 一次提交只有一个可执行目标：`setTargetReference` 会替换其他 `role: 'target'` 引用，框选与时间段不能同时作为目标（界面与载荷一致，属设计约束，非缺陷；若要支持组合目标需先改载荷结构）。
11. 会话归档、置顶、改名只改前端本地状态，服务端暂无对应接口，刷新后丢失。
12. 同一条提交失败信息同时出现在输入框错误条、右上角提示与底部状态栏；「取消」以红色错误条呈现。待统一反馈取舍。
13. 会话标题：后端 `ChatStreamService.conversationHistory()` 给 prompt 加「以下是此会话历史…」前缀，引擎据此命名，`ChatReplyListener.onSessionTitle` 原样落库。前端 `adoptServerTitle` 已拒绝采用该前缀标题，但已被污染的历史标题与后端根因未处理。
14. ~~工作台「项目空间」栏不可达~~：2026-11-26 已按作者裁决下线（`ProjectRail`、`RailDeck`、`ProjectArtifacts`、`materialDeck`、`RailProgress` 及样式）。
15. `DeliverableAsset` 投递不带目标项目 / 会话（实测确认，见 §7 第 7 条）。

## 8. 本轮新增的共享约定（Phase 1～3 合入）

- `shared/lib/time.ts` 的 `formatMediaTime(seconds)`：媒体时间戳唯一写法 `mm:ss.mmm`；`workbench/model/previewGeometry` 保留同名转出。
- `shared/navigation` 的 `UnsavedEditor` 新增可选 `subject`（默认「工作流」）、`place`（默认「画布」），离开拦截弹窗据此显示「保存{subject}的更改？」「留在{place}」。
- `useWorkbenchExport.tsx` 新增导出 `downloadDeliverable()`（工作台顶栏与发布验收页共用的整片导出）。
- `features/workbench/hooks/review/reviewVisualMatch.ts`：审阅意见与画面的唯一匹配规则（序列、唯一性、文件指纹、生成时间）。
- `features/workbench/services/correctionRecordGuard.ts`：定向修改失败重发的审阅记录去重，标记存 `sessionStorage` 键 `fm-correction-recorded:<projectId>`。
- 引擎状态用词统一为 `features/harness` 的 `AVAILABILITY_LABEL`（已接入 / 未接入 / 配置有误 / 状态未知 / 检测中…）。

## 9. 第二轮打磨（2026-11-26）接口变化

- **下线**：快速开始自动运行链（`StartCreation`、`pendingLaunch`、`handleLaunch`、`RailProgress`），`WorkbenchProps` 删除 `launch`、`onDismissLaunch`、`onOpenWorkflowEditor`；`workflowRunning` 从各 hook 入参移除（含 `useRealModify`，第三轮一并删除，测试夹具已同步）。
- **新增**：`features/workbench/model/stepBackVersion.ts`（「回到上一版」判定，与版本面板 `canRestore` 同规则）；`features/scene-editor/LazySceneEditorWorkspace.tsx`（与 `SceneEditorWorkspace` 同 Props 的按需加载包装，工作台改用它）。
- **可选字段**：`LeiBoxComposer.engineStatusLabel?`、`ConversationProps.onOpenSettings?`（App 已接）；`SceneEditorWorkspace.consoleHeader?` 保留定义但调用方不再传。
- **类型改名**：`chat/components/ComposerAttachments.tsx` 的展示类型改名 `ComposerAttachmentView`（契约 §7 第 2 条已解决）。
- **共享层**：`UnitStatus` 定义移至 `shared/lib/status.ts`（`demo/productionData` 反向转出），通用层不再依赖演示数据。

## 10. 第三轮（2026-11-26）作者裁决

- 首页「开始」后直接发送（见 §6.1）；侧栏「社区」与设置「插件 / 实验室」保留为规划中入口；默认启动视图仍为首页。
- 删除：`fm-open-workflow-v1` 读取、`WorkflowEditor` / `EditorInnerProps` / `useEditorRun` 的 `autoRun`，`useRealModify` 的 `workflowRunning`。
- 新增共享：`shared/components/ErrorBoundary`（`fallback(error, reset)`），根节点（`main.tsx`）与 `LazySceneEditorWorkspace` 使用；局部兜底优先，根兜底只给「重试」（重新加载）。
- `useSendMessage` 的 `send` / `submit` 返回 `'started' | 'rejected' | 'skipped'`（原为 void，调用方可忽略）。
- 规划中入口用词：功能未做 =「规划中」，后端缺能力 =「尚未接入」，运行时不可用 =「暂不可用」，偏好已存但未被消费 =「暂未生效」。

## 11. 第四轮（2026-11-26）核心链路打通

- **一轮 AI 回复 = 一套渲染**：创作任务（`/creation-jobs`）与流式回复（`/stream`）在对话页和工作台左栏都用 `chat/components/conversation/AiMessageBlock` 渲染。线程条目由 `chat/model/threadItems.ts` 排列，运行中占位与最终回复同 key `turn:<用户消息 id>`，原地过渡。
- **创作任务订阅**：`chat/services/creationTurnsStore.ts` 按项目共享轮询，对话页与工作台经 `chat/hooks/thread/useCreationTurns.ts` 订阅同一份；停止调用 `POST /projects/{pid}/creation-jobs/{id}/cancel`；同一 `requestId` 的出片只通知一次 `notifyProjectRendered`。
- **成片卡** `chat/components/RenderCard.tsx`：`rendered`（可播放 + `vN · 时长 · 尺寸` +「在工作台打开」）、`edited`（「已改工作稿，还没出片」）、`failed`（写明原因）。结论来自创作任务结果或聊天流 `render` 帧；`api/streams/chatStream.ts` 的 `render.state` 新增 `edited`。
- **阶段文案**：`creationPhaseLabel` 读后端 `phase`：`analyzing` 读需求 / `editing` 写画面 / `checking` 截帧检查 / `rendering` 渲染视频（取值见 [workbench-source](workbench-source.md)）。
- **输入框**：对话页与工作台在请求受理时即清空草稿；没发出去时放回原话（用户已在输入新内容则不覆盖）。
- **删除**：`chat/components/CreationProgress.tsx`、`ProcessDrawer.tsx`、`workbench/components/rightpanel/WorkbenchAiContent.tsx`。
- **本机记录同步**（`shared/local-documents/localDocuments.ts`）：文档关联的项目在本机不存在（返回 404）时改为不挂项目保存，不再让启动停在「本机创作记录尚未载入」；写入发生在渲染期时，通知延后到微任务。
- **实时预览**：外壳按内容比较 `<Composition defaultProps>`（工程里写 `defaultProps={{}}` 不再无限重渲染）；工程代码加错误边界；有成片而实时未就绪/出错时监视器先放成片，见 [live-preview](live-preview.md)。

- **A2 追加（工作台与对话页同一套发送）**：
  - 回复流唯一实现 `chat/services/serverReplyStream.ts` 的 `startReplyStream(input)`。对话页 `useServerReply` 注入本页状态（`sinks`），工作台提问分支只接提示；工作台原先自写的 `chat.stream` 处理已删除。
  - 工作台提问引用改由 `workbench/model/queryReferences.ts` 的 `queryReferencesFor(references, projectId, targetLabel?)` 生成：全部转为 `context`，`workflow_modify` 改为 `workflow_query`，按 kind 加标签去重，缺工程引用时才补一条。发出后不再提示「已就……发起提问」。
  - 输入框：`LeiBoxComposer` 因 `canStop` 翻转重建时，受控模式下以 `draft` 为准，不再读 textarea 残留。工作台以 `onUserInput` 作为「用户在输入」的唯一依据，程序化写入不再让守卫失效。
  - 工作台线程删除消息流中间的 `wb-ctxmeter` 用量条，用量只出现在 AI 回合操作条（与对话页一致）。`useThreadMessages` 只返回 `messages`。
  - 会话标题：`sessionMapping` 新增 `isWrappedPromptTitle`、`usableServerTitle`（`useSessionMeta` 改为转出），列表与详情同步遇到包装语标题时按「未命名对话」显示。
  - 消息 `render` 字段：契约类型 `ChatMessageRender`（`state: rendered|edited|failed|skipped`、`version?`、`artifactPath?`、`message?`、`elapsedMs?` 本轮耗时毫秒）由 `toViewMessage` 读入，`skipped` 不带。两处线程在实时结论缺失时用 `creationTurn.outcomeFromStoredRender` 兜底挂成片卡。
  - 成片卡视频：加载元数据后跳到 40% 处作封面，首次播放从 0 开始，仍使用原生 `<video controls>`。

## 12. 第五轮（2026-11-26）工作台功能打通与重排：冻结接口

本节由主智能体在派工前冻结，前后端子代理按此实现；如必须改动，先停下说明。

### 12.1 发送语义

- 对话页与工作台只有两种模式：**修改工程**（默认，高亮）与**只提问**（用户显式选择）。不再存在「两个都不高亮的普通对话」状态。
- 修改工程：现有路径（创作任务或回复流，Agent 可以改工程）。工作台的所有修改一律 `outputMode:'draft'` + `baseVersion` + `sourceHash`，先进工作稿，不再直接出片、不再把未出片改动一起打包。
- 只提问：发消息时请求体带 `mode: "ask"`（`POST /api/chat-sessions/{id}/messages`，字段可选，缺省等于修改）。后端对这一轮**强制只读**：Agent 被告知只回答；即使写了文件也不落到项目（在一次性副本里运行或结束后丢弃改动），不触发自动出片，`render` 结论为 `skipped`（message：「只提问，未修改工程」）。用户消息上保留 `mode`，历史接口读回。

首页交接和工作台排队在接收用户输入时保存引擎、模型与强度，派发前重新验证。失败保留队首并暂停。失败作业重试使用作业的请求选择。历史作业若没有选择记录，需要在新发送前确认当前选择。Bot 和工作流通过共享预检等待模型目录和显式强度就绪。

### 12.2 结构化修改范围 `scope`

**工作稿单帧与单区域（2026-12-28 已实现）**　`POST /projects/{projectId}/creation-jobs` 的顶层 `scope` 可使用下列结构。单帧将 `kind` 改成 `frame` 并去掉 `region`。

```json
{
  "kind": "region", "baseVersion": 0, "atMs": 500,
  "frameWidth": 960, "frameHeight": 540,
  "region": { "x": 240, "y": 135, "width": 480, "height": 270 },
  "live": { "liveDurationMs": 2000 }
}
```

- 工作台随请求发送 `outputMode=draft`、同一 `baseVersion`、工作稿 `sourceHash` 和原帧 `previewImage`。首次出片前版本为 0，限实时目标。成片不带 `live`。
- `live.liveDurationMs` 为正整数，`0 ≤ atMs ≤ liveDurationMs`。坐标基于当前预览的原始像素，矩形须完全落在画面内。实时帧或区域不能混入时间段、片段或批注列表。单帧只能作为独立目标。实时区域也可用作多条批注的子项。
- 工作台用 `worktree:<projectId>` 标识实时画面。取帧期间变化、恢复后截图缺失或基线失配时阻止提交。发送前重读工作稿。后端在受理与执行时复核基线，版本与指纹冲突分别返回 `409 version_conflict` 和 `409 source_changed`。

**多元素精确修改（2026-12-25）**　`POST /projects/{projectId}/creation-jobs` 可在顶层发送有序的 `sourceTargets: Array<{ instruction: string, target: SourceTarget }>`。每个 `target` 都取自 [源码目标解析](workbench-source.md#解析精准源码目标)，含 `file/line/column/fileHash/code`。单处仍用顶层 `target`。

- 只接受 `outputMode=draft` 且带同一 `baseVersion` 和 `sourceHash`。2–8 项，每项要求非空，最多 2000 个 UTF-16 代码单元，控制字符限换行、回车和制表符。与 `target`、`scope`、`previewImage`、`filmFormat` 及 `skillStep` 互斥。形状错误返回 `validation_error`。
- 逐项检查原 JSX 与文件指纹。同文件内的目标须互不相交，父子嵌套和重复均返回 `source_target_invalid`。基线变化返回 `version_conflict` 或 `source_changed`。校验候选时禁止改变目标前后及间隙、未选文件与素材，越界返回 `source_target_out_of_scope`。整组共用一次作业与快照提交，不自动渲染。

**画面区域与轨道联合批注（2026-12-25）**　`annotations.items[].scope` 支持画面区域。以下示例是一条实时区域子项，成片区域省略 `live`。

```json
{
  "instruction": "把右边圆点改成金色",
  "scope": {
    "kind": "region", "baseVersion": 3,
    "atMs": 1100, "frameWidth": 1920, "frameHeight": 1080,
    "region": { "x": 1290, "y": 260, "width": 170, "height": 170 },
    "live": { "liveDurationMs": 2000 }
  }
}
```

- 组合中存在区域时，顶层 `previewImage` 必填。前端传一张 JPEG 参考图，按原条目编号标识各图格。例子中若第 2 项是轨道，第 1、3 项是区域，则图格标为 `[1]`、`[3]`。所有坐标均相对原画面左上角，单位为视频像素。子项和 `result.scope` 不包含图片数据。纯轨道组合不传图片。
- 区域时间必须在画面时长内，像素框不可越界。所有区域的原帧尺寸必须一致。同毫秒、同像素区域不能重复。实时区域使用 `live.liveDurationMs`，实时选区使用 `timeRange.liveDurationMs`，同组报告时长保持一致。单独区域的实时字段见上方单帧与单区域约定。

**多条轨道批注（2026-12-25）**　创作作业仍使用 `outputMode=draft`、`baseVersion`、`sourceHash` 和同一个请求标识。通用文字与编号正文保存在原消息中。例子中的两条批注来自同一版成片。

```json
{
  "kind": "annotations",
  "baseVersion": 3,
  "items": [
    { "instruction": "标题淡入", "scope": { "kind": "trackClip", "baseVersion": 3, "clip": { "origin": "film", "trackId": "t1", "trackName": "文字", "clipId": "c1", "clipName": "标题" }, "timeRange": { "startMs": 0, "endMs": 900 } } },
    { "instruction": "结尾减速", "scope": { "kind": "timeRange", "baseVersion": 3, "timeRange": { "startMs": 2000, "endMs": 3000 } } }
  ]
}
```

- 仅含 `kind/baseVersion/items`。2–8 项，要求非空且每项最多 2000 个 UTF-16 代码单元。子范围只允许 `trackClip`、`timeRange`、`region`，与外层及请求共用基线。禁止嵌套和同时传入 `target`。图片规则见上方联合批注。
- 整组同源。实时片段用 `origin=live`，实时选区带 `liveDurationMs`。成片片段用 `origin=film`，成片选区省略实时总时长。禁止同轨同片段或重复毫秒区间的两条时间段。单片段与时间段可重叠。
- 形状错误返回 400 `validation_error`，版本或指纹冲突返回 409 `version_conflict` 或 `source_changed`。服务端按顺序生成一份范围说明，结果在 `result.scope` 中保留原顺序。每条单独校验，整组只提交一次。

**单个目标**

2026-12-25 起，工作台选中轨道片段时使用下列结构。仅用于 `draft`，请求顶层必须同时带有相同的 `baseVersion` 与当前 `sourceHash`。

```json
{
  "kind": "trackClip",
  "baseVersion": 2,
  "timeRange": { "startMs": 0, "endMs": 2000 },
  "clip": { "origin": "film", "trackId": "track-2", "trackName": "标题", "clipId": "title-1", "clipName": "主标题" }
}
```

`origin` 为 `film` 或 `live`。四个身份字段均为必填非空字符串，不能含控制字符。轨道 ID、轨道名、片段 ID、片段名长度上限依次为 512、160、1024、256。禁止同时传元素目标、区域、帧时间或画面尺寸。时间段使用毫秒，开始包含、结束不包含。工作稿与成片的核验差异见[工作稿契约](workbench-source.md)。

创作任务请求 `POST /api/projects/{pid}/creation-jobs` 新增可选字段 `scope`（轨道片段与元素目标 `target` 互斥）：

```json
{
  "kind": "timeRange | region | frame",
  "baseVersion": 3,
  "timeRange": { "startMs": 1039, "endMs": 2113 },
  "atMs": 1500,
  "region": { "x": 640, "y": 300, "width": 420, "height": 260 },
  "frameWidth": 1920,
  "frameHeight": 1080
}
```

- `timeRange` 用于 `kind=timeRange`，仅实时工作稿选区可多带 `liveDurationMs`（实时预览报告的总毫秒数，允许基线版本 0，需满足 `endMs ≤ liveDurationMs`，不用旧成片的时长或帧率，仍校验工程版本与源码指纹）；`atMs` 是截帧所在的播放头时间（`region` / `frame` 必填）；`region` 用视频像素坐标（以真实画面可见矩形换算，已去掉留黑与缩放），`kind=region` 必填；`frameWidth/Height` 在 `region` / `frame` 时必填。
- 后端校验：`0 ≤ startMs < endMs`、成片目标不超过该版本片长（允许 1 帧误差）；`region` 在画面内且宽高 > 0；`baseVersion` 与当前版本一致（沿用现有校验）。不合法返回 `400 validation_error`。
- 后端把 `scope` 以结构化段落写进 Agent 提示：只改范围内看得到的内容；不要改会影响范围外的共享常量/全局样式（确需改时先说明并追问）；范围内找不到用户说的对象时追问（`awaiting_info`），不猜。截图（`previewImage`）对应 `atMs` 那一帧。
- 结果中原样回显 `scope`（`result.scope`），便于前端核对实际执行范围。

### 12.4 前端实现说明（F3，2026-11-26）

- **两态判定唯一来源** `chat/model/sendPlan.ts`：`resolveSendPlan` 返回 `ask | modify | blocked`，无显式选择即 `modify`；`selectedComposeMode`（胶囊高亮）、`messageModeFor`（请求体 `mode`）、`composerPlaceholderFor`（占位词）同源。对话页 `useSendMessage` 与工作台 `useWorkbenchSubmit` 都只调它。会话层 `sendMessage(..., { mode })` 透传到 `ChatMessageCreateRequest.mode`。
- **请求批准 / 占位词**：官方输入框包没有对应挂载参数（权限可见性在挂载桥里写死三项全开，`placeholder` 未透传），由包装层 `chat/components/leibox/leiboxOverrides.ts` 在 Shadow DOM 内隐藏权限下拉、替换占位词；官方包未改。
- **单一目标源**：输入区只显示目标快照（`draft.targetSnapshot`）这一颗胶囊，无快照即「vN 整片」；提交时无快照一律按整片（不认只存在于引用列表里的目标）。引用条不再列 `role=target`，「引用资源 / 清空引用」并入「+」菜单。发送后保留目标快照。
- **全部走草稿**：`submitFilmCorrection` 恒 `outputMode:'draft'` + 工作稿 `baseVersion` + `sourceHash`（读 `GET /projects/{pid}/source/state`，元素目标沿用其自带值）；读不到工作稿状态即拦下。
- **scope 组装** `workbench/services/workbenchTargetEvaluator.ts` 的 `buildCreationScope`：时间段 → `timeRange` 毫秒；帧 / 框选优先取 F2 截帧登记 `model/frameCapture.ts` 的 `frameCaptureFor(target.id)`（`atMs`、视频像素 `region`、`frameWidth/Height`，与 `previewImage` 同一帧）；仅旧成片引用查不到登记时退回引用的 `timeSeconds` + 归一化 `bbox` × 视频 `videoWidth/Height`。缺必填字段明确报错，不发残缺范围。
- **旧选区不复活**：`targetStillApplies` 核对项目 / 视频 id / 版本，草稿恢复或切版本不符即作废目标、复位范围并提示。拖选时间段时无可用视频即撤掉选区并报错（不再静默返回）。
- **回显核对**：`scopeDiffers(sent, result.scope)` 不一致时在结论提示后追加「实际修改范围与所选不同」；后端不回显时不判。
- **停止文案**：`creationClient` 对 `cancelled` 不再转述后端「已写入的工程更改仍保留」，改为「已停止制作，本轮没有出片；工作稿是否有改动请以顶栏的工作稿状态为准」。

### 12.3 前端写集（本轮）

- 发送与目标：`workbench/hooks/submit/**`、`workbench/services/submit*.ts`、`workbench/model/workbenchTargetEvaluator.ts`、时间段目标 hook、工作台输入区（`RightPanel.tsx` 输入框部分、`ComposeContextBar`、`ReferenceChips`）、`chat/model/sendPlan.ts` 等发送判定、`api/**` 类型。
- 左栏：`ConsoleChrome`、控制台页签与各面板、`RightPanelThread`、成片卡紧凑样式、工具记录路径显示。
- 右侧：顶栏、画面区、时间线、对比、窄窗布局、截帧与框选。
- `Workbench.tsx` 是组合根：各组只做最小的属性接线改动，改前重读文件。

### 12.5 截帧 / 框选产出字段（F2，2026-11-26）

工作台「引用当前帧」与「框选区域」在实时、成片两种画面下都截**当前播放头**那一帧，产出一份 `FrameCapture`（`workbench/model/frameCapture.ts`）：

```json
{
  "kind": "region",
  "atMs": 1500,
  "frameWidth": 1920,
  "frameHeight": 1080,
  "region": { "x": 480, "y": 324, "width": 672, "height": 432 },
  "image": "data:image/jpeg;base64,…",
  "source": "film"
}
```

- `atMs`：截到那一帧的播放头毫秒（成片取暂停并解码后的 `video.currentTime`；实时取预览窗口回报的实际帧号 ÷ fps）。`kind=frame` 时没有 `region`。
- `frameWidth/frameHeight`：画面原尺寸（视频像素；实时为 composition 宽高）。`region` 为视频像素整数矩形，已按真实画面可见矩形换算（扣掉留黑、缩放，窗口变化后按当时的矩形重新量），夹在画面内，宽高 ≥ 1。
- `image` 保存同一帧的 JPEG（长边最多 1600），后端精确取帧使用原始尺寸 PNG。
- **交给发送层**（不新增接口，沿用现有目标接口）：`setTargetReference` 挂 `kind:'preview'` 目标（`timeSeconds = atMs/1000`、归一化 `bbox`）；`capturedPreview.current = { id, image, capture }`（id 与目标引用同值，评估器按 id 认图）；`targetSnapshot.previewImage = image`、`targetSnapshot.references[0].capture` = 去掉 `image` 的上述字段；另按目标 id 登记，发送层用 `frameCaptureFor(id)` / `scopeFromCapture(c)` 取（只留最近 8 次）。
- **实时预览截帧消息**（`livePreviewProtocol.ts`，纯新增、向后兼容）：工作台 → 预览窗口 `{ fm:'live', type:'capture', requestId, frame? }`（给了 `frame` 先暂停并跳到该帧）；预览窗口 → 工作台 `{ fm:'live', type:'capture-result', requestId, ok, image?, width?, height?, frame, message? }`。外壳实现见 `live-preview/harness/capture.ts`（画面节点按计算样式克隆进 SVG foreignObject 再画到 canvas；同源图片 / canvas / 视频先转 data URL，同源 `@font-face` 内联，跨域字体回退系统字体）。外壳 4 秒无响应或回报 `requiresSourceFrame` 时，工作台通过 [source/frame](backend-source-tools.md) 按同帧取 PNG。请求取消或预览关闭时不再取帧。
- 截不到图（媒体未就绪、跨域、旧外壳）一律不挂目标并如实提示，不再出现「实时画面挂了目标却无图被拦」。

### 12.6 上传文件引用 `kind:'upload'`（第七轮 H1，2026-11-26）

用户随消息上传的图片 / 视频 / 音频进入成片。沿用 `POST /api/uploads` 拿到的 `fileId`，在创作请求（`POST /projects/{pid}/creation-jobs`）的 `references` 里追加：

```json
{ "id": "upload:<fileId>", "role": "context", "kind": "upload", "fileId": "<fileId>", "name": "logo.png", "purpose": "visual", "label": "logo.png" }
```

- `purpose`：`visual`（必须出现在画面里）/ `audio`（必须进成片）/ `reference`（仅参考，不进成片）/ `information`（仅资料）。缺省或 `unspecified`：音频按 `audio`，图片/视频按 `visual`。
- **校验（不合法一律 400 `reference_invalid`，不静默跳过）**：缺 `fileId`、格式不对、文件不存在；类型只收 PNG/JPEG/WebP/GIF、MP4/MOV/WebM、MP3/WAV/M4A（按上传时由 MIME 推出的落盘扩展名，并核对文件头；不收 SVG）；单个 ≤ 64MB、合计 ≤ 256MB、≤ 6 个；同一 `fileId` 不能引用两次；图片不能用作 `audio`、音频不能用作 `visual`。
- **落点（已实现）**：执行时复制进本轮 Agent 实际工作的那份副本——草稿/整片走 `SourceEditSession`，目标修改走 `SourceTargetService` 的候选副本。`visual`/`audio` 进 `public/uploads/<安全文件名>`（只保留 ASCII 字母数字与 `._-`，取不出时为 `upload-<fileId 前 8 位>`），随 Agent 的改动写回工程，进入源码指纹与版本快照；`reference`/`information` 进副本的 `reference-uploads/`（不在源码清单内，不写回、不进版本）。同内容已在目录里则复用该文件，同名不同内容加 `-2`、`-3` 后缀，不覆盖已有文件；目录为符号链接或路径越界时 500 `upload_place_failed`。
- **Agent 看到什么**：`resources-in-use.md`（副本根目录）与本轮指令的资源段落写明文件名、类型、宽高（图片读文件头，音视频经已配置的 ffprobe；读不到就不写）、时长、大小、用途，以及用法 `staticFile('uploads/xxx.png')` + `<Img>` / `<OffthreadVideo>` / `<Audio>`；`visual` 明确要求画面里出现的是文件本身、不得重画或拉伸。
- **只多出附件不算改动**：Agent 没改代码时副本只比原稿多了附件，按 `awaiting_info` 处理，不写回、不出片。
- **幂等**：附件随 `references` 进入前端 `creationFingerprint` 与后端 `computeFingerprint`；同一 `requestId` 重放命中任务幂等，不再执行、不重复复制（即便再次放置也因同内容复用而不产生新文件）。
- **对话流 `/stream`**：消息 `attachments` 里带 `fileId` 的附件在本轮副本打开后同样放置，说明追加在指令末尾；放不进的（类型不支持、已被清理）不报错，写进说明让 Agent 如实告诉用户。`mode=ask` 时一律放进不写回的 `reference-uploads/`，只供查看。原有 inline 图片照旧。
- **前端**：首页 / 对话的已上传附件由 `uploadReferencesOf`（`chat/model/sendRequest.ts`）转成上述引用；还在上传或上传失败的拦住发送并提示。工作台输入框「+」→「上传图片 / 视频 / 音频」，上传完成后作为引用加入引用条，上传中拦住发送。

## 13. 制作排队与过程画面（第七轮 H3，2026-11-26，已实现）

### 13.1 任务视图新增字段（`GET /projects/{pid}/creation-jobs[/{rid}]`）

`state` 语义不变（accepted / running / cancelling / 终态）。只在任务执行中（内存里还有句柄）给出，终态任务四项都为 `null`，旧前端忽略即可：

| 字段 | 类型 | 含义 |
|---|---|---|
| `queued` | boolean \| null | 已受理、还没有执行线程（全局 2 并发，跨项目一起排） |
| `queueAhead` | number \| null | 排在前面、同样还没开跑的任务数；`queued=true` 时给出 |
| `startedAt` | ISO 时间 \| null | 真正开跑的时间；排队时为 null |
| `progressFrame` | `{ pass, frame, updatedAt, etag, label?, key? }` \| null | 最近一次过程画面元信息（Remotion 自检帧 `pass` 为 `qa/passes/NN` 目录号、`label=null`；外部技能样图/角色图 `pass=0` 且带中文 `label` 与任务内安全 `key`） |
| `progressFrames` | `ProgressFrameMeta[]` \| null | 本轮已产出的最近过程画廊（最新在前，最多 12 张）；非运行或无图时为 null |

### 13.2 `GET /projects/{pid}/creation-jobs/{rid}/progress-frame`

- 默认返回该任务工作副本中最新的一张过程画面（扫描白名单：`qa/passes/<数字>/frame-<数字>.png`、`sketches/`、`mv/`、`previews/`、`renders/`、`covers/`、`out/`、`evidence/` 及根目录角色表/联系表/分镜图/预览图，按修改时间只往前走），缩放到宽 ≤ 640 的 PNG。
- 可选查询参数 `frame=<key>` 按任务内存白名单标识读取指定过程图（不接受文件路径或越界字符）。
- 有帧 200，带 `ETag` / `Last-Modified` / `X-Progress-Pass` / `X-Progress-Frame`，`If-None-Match` 命中 304；在跑但还没有帧 204；任务已结束或不存在 404 `progress_frame_unavailable`。
- 不跟随符号链接，真实路径必须在工作副本内；任务结束即丢弃缓存，之后一律 404。

### 13.3 前端

- `jobToTurn` 折算 `queued` / `queueAhead` / `runStartedAt` / `frame`；头部文案 `creationRunLabel`：「排队中 · 前面还有 N 个」/「排队中 · 下一个就是你」，排队时计时不走、按钮为「取消排队」。
- `CreationRunPanel`（对话页 full、工作台左栏 compact）：图片地址带 `etag`，随共享轮询更新，etag 不变不重下；新帧加载完淡入，失败保留旧帧；下方「第 N 轮检查 · 刚刚」。制作超过 10 分钟显示一句如实提示（渲染阶段「正在把画面逐帧渲染成视频，片子越长越久……」，其余「这一轮做得比较久……」；第九轮 N-FE-A 起不再写死「10–20 分钟」）。

### 13.4 第九轮 N-FE-A 新增（2026-11-27，已实现）

| 字段 | 类型 | 含义 |
|---|---|---|
| `phaseStartedAt` | ISO 时间 \| null | 当前阶段（`phase`）开始的时间，后端时间；只在执行中、非排队时给出。前端「正在渲染视频」从这里计时，不含 Agent 写代码时间 |
| `narration` | string \| null | 这一轮 Agent 边做边说的过程叙述。Agent 结束后即可读到（渲染阶段继续显示），任务终态时随记录落盘，刷新 / 重启后仍在；旧任务为 null |

- **计时约定（对话页与工作台共用）**：开跑计时用 `startedAt`，阶段计时用 `phaseStartedAt`，都是后端时间，不用页面打开时间（前端 `creationTimerStart`）。
- **后台关闭导致中断**：任务记 `interrupted`（不再记成 `cancelled`），`error` 统一为「后台重启，这次制作中断了，本轮没有出片；工作稿已保留，可以点「重新出片」再来一次。」；`cancelled` 只表示用户自己点了停止。
- **样帧轮收尾**：改了项目文件、但没有出片入口、只产出方向样帧的轮次按 `awaiting_info` 收尾（带样帧与技能），不再进渲染、不因 `film.config.json` 失败。
- **前端**：创作轮结束后在回复下挂默认收起的「查看制作过程」；失败卡（最后一轮、无任务在跑）带「重新出片」；轮询读到 2xx 空体按 requestId 重读，连续 5 次读不到按「结果未知」提示，不再抛 JS 异常。
- **失败说法（前端按 `error` 原文分类，待后端补 `errorCode`）**：超时（含被包成「无法启动创作 agent：等待 Agent 完成超时（N 秒）」的回合超时）→「这一轮做了 N 分钟还没完成，已自动停下」；渲染失败、Agent 启动失败 / 无响应、中途出错、后台重启、用户停止各一句；原文只进悬停提示。失败卡按钮「用同样的要求重试」（原样重发）。创作失败且任务挂在本条消息时，输入框下方不再重复显示同一错误。对话里不展示 token 用量。

## 14. 上传音频节拍分析（第八轮 J3，2026-11-26，已实现）

### 14.1 何时分析

- `kind:'upload'` 引用解析时（`UploadReferences.resolve`），对**音频文件（任何用途）**与**用途为 `visual` 的视频**的音轨做节拍分析；图片不分析。
- 实现：`asset/service/AudioBeatAnalyzer`。用已配置的 ffmpeg（`fengmotion.asset.ffmpeg`）解码为 11025 Hz 单声道 PCM（只取前 10 分钟，超过时标 `partial`），在 Java 内做谱通量起音检测、自相关估速度、动态规划跟拍、采样级精修、4/4 重拍与响度分段，不引入额外依赖。
- 缓存：按文件 sha256 + 算法版本（`beat-v1`）缓存在内存与数据目录 `cache/audio-analysis/`；失败结果不缓存。
- 失败不影响创作：解码超时（30 秒）、ffmpeg 不可用、无音轨都只返回带原因的状态，不抛错、不拦请求。

### 14.2 Agent 看到什么（`resources-in-use.md` 该上传条目追加）

- `ok`：「节拍：约 N BPM（置信度高/中/低）· 首拍 x.xx 秒 · 平均拍间隔」、逐拍秒数（最多列前 64 个，其余给规律）、重拍 / 小节起点（4/4 假设；重音不明显时注明「按首拍起算，属推断」）、每拍帧数 @30fps、响度段落（安静 / 渐强 / 高潮 / 渐弱 / 平稳），以及用法建议（切点放在拍点帧上，用 `Math.round(beatSec * fps)` 换帧，不要固定帧数累加）。
- `no_beat` / `no_audio` / `failed`（仅音频文件写）：明说没有节拍数据及原因，要求不要假设或编造 BPM。

### 14.3 接口可见（`GET /projects/{pid}/creation-jobs/{rid}/resources` 与任务结果的 `resources`）

`resolved[]` 中 `kind:'upload'` 的条目新增可选字段 `beats`（没有分析时字段不出现，旧前端忽略即可）：

| 字段 | 类型 | 含义 |
|---|---|---|
| `status` | `ok` \| `no_beat` \| `no_audio` \| `failed` | 分析结果 |
| `reason` | string? | 非 `ok` 时的中文原因 |
| `durationMs` / `loudnessDb` | number? | 分析时长、整体响度（dBFS） |
| `bpm` / `confidence` | number? / `high`\|`medium`\|`low`? | 速度与置信度 |
| `firstBeatMs` / `beatIntervalMs` / `beatCount` | number? | 首拍、平均拍间隔、拍点总数 |
| `beatsMs` / `downbeatsMs` | number[]? | 前 64 个拍点、前 32 个重拍（毫秒） |
| `segments` | `{startMs,endMs,kind,meanDb}[]`? | 响度段落，`kind` ∈ quiet / rising / climax / falling / steady |

上传接口 `POST/GET /uploads` 本轮不变。

## 15. 自检硬上限与需求核对（第八轮 J2，2026-11-26，已实现）

### 15.1 截帧自检硬上限（`backend/remotion/render-project.mjs --stills`）

- 后端在 Agent 开工前往工作副本写 `.fengmotion/stills-budget.json`（`{limit, used}`）：新建 / 整片推进默认 6 次，修改类（`outputMode=draft`、带 `scope`、带 `target`）默认 3 次；系统属性 / 环境变量 `fengmotion.stills.limit`（`FENGMOTION_STILLS_LIMIT`）、`fengmotion.stills.edit-limit`（`FENGMOTION_STILLS_EDIT_LIMIT`）可改。
- 每调用一次（参数合法后）计一次；成功结果附 `stillsBudget: {used, limit, remaining}`。用完时不出帧，退出码 **3**，stdout 结果 `{ok:false, code:'stills_budget_exhausted', error:'…自检次数已用完…', used, limit}`，stderr 同样一行中文提示。
- 计数文件在 `.fengmotion/` 下：不进源码指纹、不随写回进入项目。文件缺失但有 `prompt.original.md` 时按默认上限重建，已用次数取 `qa/passes/NN` 目录数（删文件换不回额度）；没有原文的独立工程（如 kit 演示）不限次数。
- 新增 `--meta-only true`：只打包、选合成，返回 `durationInFrames / width / height / fps`，不渲染帧（需求核对用）。

### 15.2 需求提取与核对（后端，确定性，不调用模型）

- 来源按时间顺序：`prompt.original.md` 正文（去模板标题、引用说明、占位）→ `corrections.md` 的「- 用户原话：」→ 本轮意图。
- 提取（保守，宁缺勿错）：「」“”『』里的文字；万/亿、百分比、分数、时刻（未加引号的普通数字不提）；时长须有「10 秒的 / 时长 10 秒」类上下文且同一段只有一个值；画幅只认常见比例或竖屏/横屏/方形，自相矛盾不提。时长、画幅取最新来源。
- 写进工作副本 `qa/requirements.json`，并在给 Agent 的指令里列成「必须满足的具体项」。
- Agent 完成且改了工程后、出片前核对：文字 / 数值在源码清单内文本文件里查找（NFKC 全半角统一、去空白、去注释；120万 也认 1200000 / 1,200,000）；时长 / 画幅对照合成实际规格（镜头装配取配置，普通工程走 `--meta-only`）。找不到记「未找到」（只说明源码里没有这串字，不代表检查过画面）；只出现在较早来源、之后有新要求的文字记「无法自动核对」；读不到规格时时长 / 画幅记「无法自动核对」，不阻断出片。
- 有「未找到」时把清单回灌给 Agent 补一轮（**最多一次**，同一副本、沿用剩余自检额度），再核对后如实出片。
- 只改工作稿（`outputMode=draft`）的轮次不做核对。

### 15.3 任务结果新增字段（`GET /projects/{pid}/creation-jobs[/{rid}]` 的 `result`）

仅在这一轮做过核对时出现；旧前端忽略即可。

| 字段 | 类型 | 含义 |
|---|---|---|
| `checks.total` / `checks.passed` | number | 项数 / 已满足项数 |
| `checks.missing` | string[] | 未找到项的标签（如 `「用户已写下 120 万篇笔记」`） |
| `checks.unverifiable` | string[] | 无法自动核对项的标签 |
| `checks.items[]` | `{kind, label, status, detail}` | `kind` ∈ text / number / duration / aspect，第九轮 N-SK-FLOW 起另有 audio / captions / excluded / `duration_kept`（片长不变）/ `frames`（黑屏与空镜抽样检查、字幕截帧确认）；`status` ∈ passed / missing / unverifiable；`detail` 中文说明（如「实际 10.0 秒（300 帧 @ 30 fps）」「第 70–86 秒的抽样画面几乎全黑」）。前端逐项展示 `label/detail`；生成失败原因须按 `kind` 区分，未知类别不能当成缺画面文字。低细节疑似空镜与缺帧为 `unverifiable`，详见 [skills.md §9.4](skills.md#94-第二批修复n-sk-flow指引-v16) |
| `checks.followUp` | boolean | 是否已回灌补过一轮 |
| `stillsUsed` | number? | 本轮工作副本里截帧自检实际用掉的次数（读不到时不出现） |

### 15.4 前端

- `creationTurn.parseRequirementChecks` 规范化（计数以逐项为准，形状不对或无项 → 不显示），出片结论只在有核对时带 `checks` 键。
- 成片卡（对话页 full、工作台 compact）底部一行：「需求核对 6/7 · 缺：「…」」（`failed`）/「需求核对全部通过」（`done`）/「需求核对 n/m · k 项无法自动核对」（`idle`），状态点走 `status.ts` 且带文字，「查看全部」展开逐项清单。
- P 轮补充：`frames` 失败直接显示画面检查 `detail`，音轨、字幕与片长保持项分别说明；未知类别回退自身标签与说明，不再拼成「画面文字里没有…」。
- 第九轮 N-FE-A 起：未满足项（`missing`）的白话原因直接列在核对行下（不用点开）——文字「缺：画面文字里没有「…」」、数值「缺：画面文字里没有数字 …」、时长 / 画幅「时长不对：要 X，实际 Y」（实际值取 `detail` 里「实际 …」）；`passed / total < 0.8` 且有缺失时，核对行上方醒目提示「这一版可能没达到你的要求」。

## 16. 口播逐字转写与用户字幕（第九轮 L3，2026-11-27，已实现）

### 16.1 何时转写、写到哪里

- 创作请求里 `kind:'upload'` 的引用：音频且用途 `audio`、视频且用途 `visual` 时，后端在本地离线转写音轨（`asset/service/SpeechTranscriber` → `backend/tools/asr/transcribe.mjs`，FireRedASR2-CTC + silero-vad v5，选型与许可见 `docs/decisions/2026-11-27-口播转写模型选型与许可.md`）。仅参考 / 仅资料不转写。
- 有人声时写进工作副本（随源码进版本）：`public/captions/<资产名>.json`（`@remotion/captions` 的 `Caption[]`：`{text,startMs,endMs,timestampMs,confidence}`，中文一字一条，`confidence` 为 `null`）与 `public/captions/<资产名>.srt`（句子级）。`<资产名>` 与 `public/uploads/<资产名>.<扩展名>` 一致。
- （第九轮 N-SK-KIT）同一类进成片附件还会写 `public/analysis/<资产名>.beats.json`（测到拍点时；后端 beat-v1 完整结果：全部拍点、重拍、段落，毫秒）与 `public/analysis/<资产名>.silences.json`（有人声且静音检测成功时；`{version, noiseDb, minSilenceMs, silences:[{startMs,endMs}]}`）。写失败只记日志，不影响本轮。资源证据接口返回结构不变；`resources-in-use.md` 追加这两个文件的路径与 kit v2 读取写法（`useBeatAnalysis` / `useSilences`）。
- 纯音乐 / 环境声判为 `no_speech`，不写字幕文件；无音轨为 `no_audio`，不写也不提示。
- 用户上传 `.srt`：不跑模型，直接解析（每条字幕一个 Caption，`confidence: 1.0`，去掉 `<i>` 等标签与 `{\an8}` 样式码），原文件作资料放 `reference-uploads/`，解析结果同样写进 `public/captions/<资产名>.json/.srt`。非 UTF-8、无有效条目、超 2MB 或超 5000 条时拒绝该引用（`400`，中文原因）。
- 缓存：按 sha256 + 格式版本（`asr-v3`）+ 模型名缓存在内存与数据目录 `cache/transcripts/`；`capability_unavailable` 与 `failed` 不缓存。

### 16.2 模型未就绪（不阻塞创作）

- 模型不进安装包。首次需要时后台调 `tools/asr/fetch-models.mjs` 下载到 `fengmotion.asr.models-dir`（默认数据目录 `models/asr/`），逐文件核对 sha256；本次结果为 `capability_unavailable`，`reason` 写明「已在后台开始下载 / 正在下载 / 下载失败（原因）/ 转写工具缺失 / 依赖未安装」。创作照常进行。
- 配置：`fengmotion.asr.tool-dir`（桌面打包态由主进程传 `resources/asr`）、`models-dir`、`auto-download`（默认 true）、`threads`（2）、`timeout-seconds`（300）。

### 16.3 Agent 看到什么（`resources-in-use.md` 该上传条目追加）

- `ok`：字数与句数、全文（最多 500 字）、两个字幕文件路径、经实测可用的读取写法 `const r = await fetch(staticFile('captions/<资产名>.json')); const captions = await r.json();`（配合 `delayRender` / `continueRender`）、前 20 句的起止秒、「时间以此为准，不要自己编时间戳；字面按用户文案校正」。用户 SRT 另注明「只有整句起止，没有逐字时间」。
- `no_speech`：明说没有人声，不要编台词或字幕时间。
- `capability_unavailable` / `failed`：写明原因，要求不要自编时间戳并如实告诉用户（可改为上传 `.srt`）。

### 16.4 接口可见（`GET /projects/{pid}/creation-jobs/{rid}/resources` 与任务结果的 `resources`）

`resolved[]` 中 `kind:'upload'` 的条目新增可选字段 `speech`（没有转写结果时字段不出现，旧前端忽略即可）：

| 字段 | 类型 | 含义 |
|---|---|---|
| `status` | `ok` \| `no_speech` \| `no_audio` \| `capability_unavailable` \| `failed` | 结果 |
| `reason` | string? | 非 `ok` 时的中文原因 |
| `source` | `asr` \| `user-srt` | 本地转写 / 用户上传的 SRT |
| `durationMs` / `speechRatio` | number? | 音频时长（SRT 为末条结束）、语音占比（SRT 无） |
| `captionCount` / `sentenceCount` | number? | Caption 条数、句数 |
| `text` | string? | 全文（超 500 字截断） |
| `captionsPath` / `srtPath` | string? | 工程内字幕文件（相对工作目录）；没写出时不出现 |
| `sentences` | `{text,startMs,endMs,firstCaption,lastCaption}[]`? | 前 20 句 |

上传接口 `POST /uploads` 的允许扩展名新增 `srt`（浏览器给 `application/x-subrip`、`text/plain` 或不给 MIME 都按扩展名落成 `.srt`）；创作引用白名单新增「SRT 字幕」，用途固定为 `information`。不提供静音区间、节拍等其它 JSON 导出。

> 2026-11-27 第九轮集成：对话页消费创作任务的 `errorCode` / `draftKept`（见 [skills.md §9.4](skills.md)）判定失败文案与「继续这一轮」，无码时退回按 `error` 原文判定。


## 2026-11-28 体验升级兼容增量

- `RenderDelivery` 可选 `onOpenWorkbench?: () => void` 用于无整片时返回当前项目工作台；App提供回调。
- `RenderCard` 可选 `shippedIn?: { revision: number } | null`：版本有值显示随后出片，null表示已确认无后续片，undefined表示无法判定。`shippedInVersion`仅接收同项目场景版本，时间/回退/缺artifact边界不跨越。
- `PendingAssetsDrawer` 可选 `targetLabel`，投递仍以同步boolean决定是否清单清理。新增壳层写指定会话草稿路径只添加资源，不发消息、不触发AI。
- 首页 `homeDraft` 的File与用途只在本页内存恢复；sessionStorage仅存文字和目录。共享控件原props保持兼容。

## 2026-11-28 持久成片指认与原生页面截图补充

成片帧/框选草稿刷新后，工作台可从targetSnapshot恢复图像与结构化capture，但必须同时匹配projectId、visualId、scene版本、已确认标记、目标id、时刻与归一化/像素区域；缺图、来源不明或任一不符时拒绝恢复，不自动改为整片。实时工作稿可在版本不变时变更，跨刷新不盲目恢复live截图。

NativeFilm实时画面走后端source/frame精确取帧，前后核对源码指纹；图像不再由iframe空壳的SVG克隆产生。见[live-preview](live-preview.md)。
