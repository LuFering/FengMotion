# ARCHITECTURE.md — 代码地图

本文只描述相对稳定的系统边界、目录职责与核心链路，帮助贡献者判断「一个改动应该落在哪里」。它不替代模块内的设计文档与源码注释；改动不熟悉的模块前，先读对应章节，再用符号搜索定位实现。

## 加载与交互边界

- **应用外壳**　App 按视图加载 Workbench 和 ProjectsHome。导航消息和场景文件校验分别在 app/navigationMessage、features/scene-editor/model/sceneFile。图标入口仍是 shared/icons/UiIcon，渲染器与映射分开。shared/hooks/useReducedMotion 同时订阅系统和应用设置。
- **构建与实时预览**　live-preview/harness/entry 挂载 LivePreview。chat/services/codeHighlighter 缓存已加载的语法。build/packAudioWorker 仅压缩媒体库的内联 Worker，仍由上游创建 Blob。依赖升级后运行 tests/production-modules.mjs。
- **对话与模型状态**　harness/hooks/useHarnesses 维护每个引擎的目录快照。chat/services/creationTurnsStore 按项目与请求合并取消操作，chat/model/speechSummary 只将上传解析结果转为简短提示。
- **创作与工作流**　project/model/projectList 提供项目列表和活动展示数据。workflow/components/tabNavigation 处理页签组焦点，WorkflowEditor 仅在进入画布时加载。useSourceSkillWorkflow 按项目和工作流身份校验异步回执。
- **工作台与引用**　workbench/model 中 homeTransfer、monitorStatus、timelineControls 分别负责首页交接、监看状态和时间线控制。hooks/stage/useStageTimeRange 处理选段，ResourcePicker 独立加载每页 40 项。

## 鸟瞰

FengMotion Desktop 是自然语言驱动的视频创作工作台（桌面优先）。当前前端已接入本地后端的项目、会话、创作任务、工作稿、渲染版本、资源与能力接口；真实状态和演示适配器并存，界面必须按来源区分，不能把演示运行当真实制作。

前端为 React + TypeScript + Vite 单页应用（`src/`）：

- 导航：首页 `Home`、我的创作 `ProjectsHome`（沿用 `conversation` 路由）、工作流 `Workflow`、自动化 Bot `Bots`（空白占位）、资源库入口、社区占位。
- 资源库：我的素材 `Assets`、参考片库 `RefLibrary`、特效库 `FxLibrary`。

  我的素材中 useAssetNavigation 管理会话位置，useAssetLoad 读取一页并保留勾选和详情，useAssetCollections 按需读取分类，model/assetPaging 为旧服务提供等价的本地筛选，model/pendingDelivery 维护清单投递规则。
- 项目内：制作工作台 `Workbench`、交付页 `RenderDelivery`，以及按需加载的场景编辑器。
- 工作流目录与编辑画布、真实交付信息均为 React 页面。`public/replica/` 中的 QC 示例仍作为明确标注、默认折叠的演示存在。

当前主线为需求沟通→制作工作稿→预览/出片→带目标修改→按版本导出。工作流定义和制作技能用途不同，界面不得把选中的制作技能伪装成已运行的可编辑工作流。

## 目录职责

| 路径 | 职责 |
|---|---|
| `src/` | 前端应用，按业务模块组织（对照后端按领域分包），见下方「src 目录」 |
| `public/` | 随构建发布的静态资源。`public/replica/` 为 iframe 过渡页，禁止继续在其中堆新功能 |
| `docs/` | `docs/contracts/` 前后端接口契约、`docs/dev/` 开发文档（规范、进度、日志、协议、决策记录） |
| `workflow-v0.1.1/` | 当前 Agent 创作管线、工具和模板 |
| `.claude/` | 维护者的本地 Agent 配置，协作者勿改 |
| `.github/` | PR / Issue 模板 |

## src 目录

| 路径 | 职责 |
|---|---|
| `main.tsx`、`index.css` | 入口与全局样式（**token 的唯一事实来源是 `src/index.css`**） |
| `app/` | 入口组装（`App.tsx`）与应用壳：侧栏导航、资源库浮层、返回创作位置、跨库资源整批投递（`pendingDelivery.ts`）与全局通知（`AppToast.tsx`）；Ctrl K 检索的界面与纯逻辑在 `QuickSearch.tsx`、`quickSearchModel.ts`，项目封面与回退在 `ProjectThumb.tsx` |
| `features/<模块>/` | 业务模块：`chat` 对话、`workbench` 工作台、`scene-editor` 场景编辑器、`workflow` 工作流、`bots` 自动化 Bot（占位）、`assets` 素材、`fx` 特效库、`reference` 参考片库、`project` 项目、`creation` 创作任务、`home` 首页、`settings` 设置、`harness` 引擎。模块根目录放页面组件，内部按 `components/`、`hooks/`、`model/`（纯逻辑与类型）、`services/`、`styles/` 分。子目录按职责命名，不按「从哪个页面拆出来」命名（例如工作台 hooks 分 `session/`、`submit/`、`stage/`、`modify-target/`、`review/`）；不是 hook 的普通函数放 `services/` 或 `model/`，样式统一放 `styles/` |
| `api/` | 后端接口客户端，一个文件对应后端一个模块；`contracts.ts` 是契约类型的统一入口，内容按领域拆在 `api/types/` |
| `shared/` | 跨模块复用：`ui/`（shadcn）、`icons/`、`components/`、`navigation/`、`local-documents/`、`pick-mode/`、`lib/`、`vendor/` |
| `demo/` | 占位演示数据，见 `CLAUDE.md`「动手前必读」第 1 条 |
| `styles/` | 全局样式：token、品牌、图标、页面骨架 |
| `remotion/shims/`、`fx-original/` | Remotion 依赖替身；特效库原片快照（不参与类型检查） |

**依赖方向**：`features/` 可以引用 `api/`、`shared/` 和其他模块；`api/`、`shared/` 不引用 `features/`。只被一个模块用到的代码放进那个模块。

**样式引入顺序**：`index.css` 里各模块样式的引入顺序决定层叠，移动文件时只改路径、不调顺序。

## 核心链路与边界

- **工作流拖拽画布**由 `features/workflow/WorkflowEditor.tsx`、`components/editor/{EditorCanvas,SignalEdge,ReworkEdge,EditorRunDrawer}.tsx` 与 `model/graphLayout.ts` 组成：全幅画布搭配四角/底部悬浮微岛与按需浮层，通过 `spatialLayout` 支持剧场汇流 / 剪辑多轨 / 经典分层空间编排，复用 `canvasFrame.ts` 避让悬浮安全区。
- **工作流管理页**由 `features/workflow/Workflow.tsx`（`WorkflowHome`）承接活体蓝图展台 + 配方匣检视台，`components/WorkflowBlueprintStage.tsx` 以纯 SVG 按真实结构渲染自由创作 / 技能步骤 / 分阶段三类蓝图与配方匣结构剪影；新建页预设卡仍复用 `WorkflowGraphPreview`。
- **我的创作**由 `features/project/ProjectsHome.tsx` 承接默认「时光汇总」与按需「目录管理」双模式，`model/studioChronicle.ts` 负责本地自然日热力光场、24h 片场生物钟与画幅/阶段纯函数聚合，`components/StudioChronicleBoard.tsx` 渲染一体化聚合台并复用项目打开入口。
- 顶栏与设置的主题缩略图共用 `src/shared/components/fm/ThemePreview.tsx`，样片配色由 `src/styles/fm-components.css` 统一维护。
- **异常与恢复提示**由 `src/shared/components/fm/` 提供。无内容可展示时使用 `EmptyState` 或 `ErrorState`，保留原视图时使用 `NoticeBanner`，跨页同步状态使用其悬浮布局。操作组复用 `StateActions`，状态图标由 `src/shared/lib/status.ts` 定义，主题样式归入 `src/styles/fm-components.css`。
- **数据唯一入口**：视图不直接拼数据，一律经 `src/api/`（含 `studioApi`）；真实接口不可用时明确失败与恢复出口，不能自动改用演示；演示适配器使用处须显式标注。细则见 [前后端协议](docs/dev/前后端协议.md)。
- **范式层与通用层**：当前视频范式（场景/镜头等概念）是实现层，不是产品地基；通用层（项目、任务、产物、检查）不得反向依赖范式概念。既有约定以根目录 `AGENTS.md` 与 `frontend/AGENTS.md` 为准。
- **样式边界**：颜色/字体/间距/圆角只准引用 token；每页私有一套大 CSS 是已知待治理问题，迁移路线见开发进度 04 期。

## 事实来源速查

- 接口契约：[docs/contracts/](docs/contracts/README.md)
- 开发流程与规范：[docs/dev/](docs/dev/README.md)
- Agent 管线：`workflow-v0.1.1/README.md` 起读
- 给 AI 的工作约定：`CLAUDE.md`

### 工作台布局与时间线（2026-12-22）

`features/workbench/Workbench.tsx` 组合中央画面及右侧控制台，`hooks/useWorkbenchSplit.ts` 管理自适应宽度与手动偏好。`components/stage/WorkbenchMonitor.tsx` 决定当前视频和可用轨道，`MonitorTransport.tsx` 负责播放控制，`components/WorkbenchTimeline.tsx` 负责标尺、片带、轨道与选区。两者用 `model/timelineGroups.ts` 的同一主序列判定和片段边界。`components/console/WorkbenchConsole.tsx` 负责对话、版本、记录和窄窗抽屉。`components/timeline/TimelineHead.tsx` 组合播放控制、轨道工具与选区操作。`components/Filmstrip.tsx` 与 `components/timeline/TimelineRows.tsx` 通过 `hooks/useFilmstripFrames.ts` 顺序抽取成片帧，片带按 `timelineDisplay.ts` 计算的时间格布局，对话中的 `MessageFilmstrip.tsx` 共用抽帧组件。`hooks/useAudioPeaks.ts` 从成片解码并缓存混音的峰值与均方根，`components/timeline/AudioWaveform.tsx` 只绘制当前可见区间。单独音轨的清单只提供片段信息。工作台在顶层合并当前会话消息，`model/reviewCues.ts` 过滤带版本的引用并计算标尺上意见标签的避让。页头目录和标尺使用同一消息标识定位原话。消息预览通过 `features/chat/model/timecodeTokens.ts` 提取可定位区间。`rightpanel/FrameShortcut.tsx` 从监看器视频更新当前帧小图，实际引用仍经 `useFrameCapture` 写入目标快照。`model/timeRange.ts` 解析播控输入，`model/draftReferences.ts` 在草稿附件和工作台引用之间统一标识，删除参考素材时保留目标快照。

新工程由 `components/MonitorStageEmpty.tsx` 提供构图预览。`model/briefFormat.ts` 负责将用户确认的画幅写成草稿首行并保留已有正文。预览选择由当前项目和会话隔离，工作台只通过既有草稿接口写入文本。

### 工作台本地审阅（2026-10-29）

`features/workbench/services/workbenchReviewService.ts` 按项目保存本地原始需求、纠正与特别保留要求。`features/workbench/hooks/useWorkbenchReview.ts` 管理这几项与保存失败状态，项目菜单内的「创作要求」抽屉（`components/console/BriefDrawer.tsx`）读写它。旧的「看片意见」快照（`opinions`）自 2026-11-26（R6-G1）起不再写入，旧数据仍按原格式读入、不再增长。`WorkbenchPreviewCompare.tsx` 只比较现有真实文件。该链路不生成媒体，也不把用户标记当作检查运行。


### 工作台场景编辑器（2026-10-29）

`src/features/scene-editor/` 负责本机场景文档、属性面板、双引擎预览与导出，替换旧 `EditableShot` 标题覆盖层。`SceneDocument` 的图层描述通过同一个 `SceneComposition` 驱动 Remotion Player 与浏览器渲染器；素材复用 assetService 的 IndexedDB。HTML 引擎仅执行 `public/editor-sources/` 中已绑定、带原始 SHA-256 的源快照，元素修改作为独立覆盖记录，保留原 GSAP 时间轴。

`render.ts` 把真正生成的文件存入素材库，独立记录本机导出版本，再以 `origin: editor` 提供工作台预览；不制造工作流执行记录。HTML 支持工程包导出，尚不支持本机视频编码；这不是完整 Remotion Studio，也不导入任意 TSX 项目。

## 2026-11-26 结构变化

- 删除工作台「项目空间」栏及其组件：`features/workbench/components/{ProjectRail,RailDeck,ProjectArtifacts,RailProgress}.tsx`、`model/materialDeck.ts`、`styles/workbench/project-files.css`。
- 删除创作启动层：`features/creation/StartCreation.tsx`、`model/genomes.ts`、`styles/start.css`。
- 新增：`features/scene-editor/LazySceneEditorWorkspace.tsx`（工作台按需加载编辑器）、`features/workbench/{components/StepBackDialog.tsx,model/stepBackVersion.ts}`、`features/workflow/hooks/editor/canvasFrame.ts`、`features/assets/components/{AssetImportStatus,AssetName}.tsx`、`features/chat/model/draft/draftSync.ts`、`features/workbench/services/correctionRecordGuard.ts`、`features/workbench/hooks/review/reviewVisualMatch.ts`。
- `src/fx-original/**` 不参与 lint（`.oxlintrc.json` 的 `ignorePatterns`），仍参与构建按需加载。
- 第三轮新增：`shared/components/ErrorBoundary.tsx`（`main.tsx` 根节点与编辑器按需加载的错误兜底）、`features/chat/model/homeAutoSend.ts`（首页交接自动发送判定与闸门）、`features/workbench/model/{restoreFailure,monitorNotice}.ts`、`features/scene-editor/model/loadError.ts`。删除工作流 `autoRun` 入口（`fm-open-workflow-v1` 不再读取）。
- 第四轮新增：`features/chat/model/{creationTurn,threadItems}.ts`（创作任务回合与线程条目）、`features/chat/services/creationTurnsStore.ts` 与 `hooks/thread/useCreationTurns.ts`（对话页与工作台共用的创作任务订阅）、`features/chat/components/RenderCard.tsx`（成片卡）、`features/workbench/model/liveFallback.ts`（实时 / 成片回退判定）。删除 `CreationProgress`、`ProcessDrawer`、`WorkbenchAiContent`：工作台左栏改用对话页同一套消息组件。
- 第五轮收尾（R6-G1）：新增 `features/workbench/model/openingFrame.ts`（打开版本时的定位规则：首个有主体的帧 / 片长 40% 兜底 / 按播放回 0），`hooks/stage/useFirstContentFrame.ts` 改为按边缘占比判主体；顶栏「出片」成功后广播 `project-rendered`（`useProjectRender`），工作台据此回到跟随最新版本，监视器在实时 / 成片两种模式下从 0 自动播放。删除 `components/TaskDetailWorkspace.tsx` 与 `Workbench.tsx` 的 `canvasView` / `briefSection` / `_reviewTab` / 任务记录选择状态（画面区只有监视器），`useWorkbenchReview` 删 `record / resolve / reopen`，`useReviewContext` 删 `roundSummaries`；工作台只从 `useReviewOpinionLocate` 取 `refreshCurrentScene`（其中的意见回看函数已无调用方，留待后续清理）；样式删无引用的 `.wb-assistant-heading`、`.wb-console-session{,-label,-single}`。


## 2026-11-27 前端体验升级结构

- `app/AppToast.tsx` 统一通知生命周期（阅读时长、悬停/焦点暂停、关闭）；`app/pendingDelivery.ts` 负责跨库到指定会话草稿的整批去重与容量检查，界面不自动发送。
- `app/LibraryDrawer.tsx` 复用共享 Popover 负责资源入口定位与键盘；`App.tsx` 保存返回创作的位置并处理跨库投递。
- `app/QuickSearch.tsx` 渲染 Ctrl K 弹窗并管理键盘、输入法与焦点回收，排序、过滤、索引移动和时间格式放在可单测的 `app/quickSearchModel.ts`；检索范围只含项目与页面。
- `features/settings/model/choiceKey.ts` 统一外观选项键盘交互；设置持久化明确返回成功/失败供壳层与设置窗呈现。

- 本轮新增 `features/home/model/homeDraft.ts`（首页页内附件与文字/目录恢复）、`features/chat/hooks/thread/useShippableVersions.ts`（历史改稿的后续出片事实）、`features/creation/styles/delivery.css`（真实成片交付布局）。原跨模块类型与HTTP接口保持兼容。

## 2026-11-28 外部技能项目绑定与原生画面

- `api/projectWorkflowBindings.ts` 负责明确项目绑定接口和变更通知；`features/workflow/hooks/useProjectWorkflowBinding.ts` 给工作流编辑器与工作台提供同一份默认绑定状态。
- `workflowProjectBinding.ts` 负责显式保存、同步、应用与失败后回读；`WorkflowProjectApplication.tsx` 展示待选项目、应用/替换/重试和去创作。`WorkflowDef.sourceSkillId/sourceSkillMeta` 保存完整来源身份，原preset映射仍可选。
- `features/skills/model/skillChoice.ts` 将待发送技能按会话/首页项目持久化，读取错误与来源不可用独立呈现；选择器与后端默认绑定一致。
- `features/workbench/model/restoredFrameCapture.ts` 核验成片草稿的跨刷新图像与像素目标；`api/sourceRender.ts` 的原生页面取帧前后复核源码指纹。`live-preview/harness/capture.ts` 不克隆原生iframe空壳，交由受控后台渲染真实帧。
- Vite缓存按检出分离，避免共享node_modules的并行服务互相使预构建哈希失效。


## 技能接入说明（2026-11-28）

`api/skillIntegrations.ts`封装说明/修订/条件检查/项目技术检查；`workflow/components/import/SkillIntegrationPanel`编辑独立说明，`WorkflowSkillConnection`展示完整步骤及项目检索采用记录。`sourceIntegrationRevision`固定项目绑定语义，不能从图节点数推断skill完成度。

### 来源技能步骤编辑器（2026-11-28）

WorkflowEditor将固定接入说明的直接来源技能交给SourceSkillWorkflowEditor；sourceSkillDefinition负责存储投影，sourceSkillGraph负责画布布局，useSourceSkillWorkflow负责真实操作/恢复，sourceSkillRequests保留请求身份。普通预设图执行器保持独立，skill-step拒绝误入通用create执行。成果查看走skillWorkflow域API，不执行上游HTML。

2026-11-29展示返修：`SourceStepCard`复用普通workflow节点表面，`sourceStepPresentation`仅生成可读显示标签/产物类型；原文本及步骤ID保持不变。`sourceSkillGraph`以邻近折行显示原顺序，详情和目录交互不进入制作请求链。
