# ARCHITECTURE.md — 代码地图

本文只描述相对稳定的系统边界、目录职责与核心链路，帮助贡献者判断「一个改动应该落在哪里」。它不替代模块内的设计文档与源码注释；改动不熟悉的模块前，先读对应章节，再用符号搜索定位实现。

## 桌面设置（2026-12-27）

`features/settings/components/DesktopSettings.tsx` 消费 `shared/lib/desktopBridge.ts` 的可选能力。主进程负责原生选择、代理、迁移与凭据，随包后端管理模型和转写队列。前端只轮询进行中的下载。见[设置契约](docs/contracts/settings-ui.md)。

## 加载与交互边界

- **资源库往返**　`features/library/LibraryHeaderTabs.tsx` 在分包加载与实际页面中复用，按分区保留导入位置。`app/appLocation.ts` 区分创作来处和地址参数。`app/App.tsx` 核对项目与会话，向清单提供目标和容量。`features/assets/model/pendingDelivery.ts` 计算本次选择，`app/pendingDelivery.ts` 在写入草稿前重新校验。工作台负责展开对话与聚焦，用已有输入框接收直接引用。`features/assets/components/PendingAssets.tsx` 常驻入口、弹窗与焦点管理，首次打开时通过 `lazyView` 加载 `PendingList.tsx`，由清单查询素材详情、计算容量并处理选择。

- **局部搜索**　`shared/hooks/useSearchShortcut.ts` 接收页面的聚焦回调。项目页可先打开目录，工作流和三库直接聚焦。输入框、菜单与弹层自行处理按键。`shared/components/SearchField.tsx` 处理组字保护、清词与首项定位，结果选择和筛选仍由各页维护。
- **状态与反馈**　未开始的制作单元、项目和步骤共用 `shared/lib/status.ts` 的初始标签。工作流编辑器分别读取画布修改标记和本机文档同步状态。参考片与特效的操作提示经 `shared/lib/toast.ts` 发给 `app/AppToast.tsx`。非必要滚动和高亮读取 `shared/hooks/useReducedMotion.ts`。

- **资源库工具栏**　`features/library/LibraryHeaderTabs.tsx` 负责库切换、返回、待发送和导入。`LibraryToolbar.tsx` 排布范围、搜索、筛选、操作和结果提示。各库传入首项焦点目标并保留自己的数据、筛选与排序逻辑。特效与参考片段的选择由 `shared/pick-mode/` 维护，素材库沿用服务端分页与引用保护。

- **危险操作**　`shared/components/fm/DeleteDialog.tsx` 复用 `shared/ui/dialog.tsx` 的焦点循环，统一取消、归还焦点、防重复提交与失败提示。窄窗的素材详情把确认框挂到原生对话框内。各功能保留自己的业务操作，`useAssetActions.ts` 负责素材删除范围和逐项结果，工作流仍在删除前核对默认绑定。

- **发送快捷键**　`features/chat/model/imeEnter.ts` 提供发送键匹配与输入法守卫。`features/chat/hooks/composer/useSendShortcut.ts` 供首页、工作台、Bot 首轮与分配编辑器订阅设置并生成键帽提示。Bot 常规追问在 `leibox/useLeiBoxMount.ts` 内对 Shadow DOM 使用同一匹配规则。各入口自行判断当前能否发送。
- **模态与页签**　`shared/ui/dialog.tsx` 中的 `InlineDialog` 在场景编辑和参考片播放器内保留原有布局，复用 Radix 的焦点循环、Esc 和嵌套菜单处理。`app/AppShell.tsx` 在模态任务期间拦截全局搜索和侧栏快捷键。
- **交付读取**　`app/App.tsx` 在工作台和交付页共用项目列表的加载、失败重试与缺失提示。交付页保留导航指定的项目，项目切换时重新挂载 `features/creation/RenderDelivery.tsx`，由它独立管理版本读取和重试。

- **启动**　`index.html` 在模块到达前恢复主题、显示启动状态与重载入口。`src/main.tsx` 等待入口样式生效，桌面桥存在时并行调用 `initDesktopApiBase`，就绪后挂载 React。
- **页面与局部面板**　`app/App.tsx` 登记入口和预取映射，`shared/navigation/viewIntent.ts` 在短暂停留、指针按下或聚焦时通知应用壳预取。`shared/components/lazyView.tsx` 复用在途导入，管理局部 Suspense、错误边界和重试。工作台控制台、对话和时间线各自持有边界。详见[分区加载决策](../docs/decisions/2026-12-27-界面分区加载.md)。
- **项目数据**　应用壳持有 `useProjects`，工作流目录复用该列表。`features/project/ProjectsHome.tsx` 决定搜索范围，`features/project/hooks/useProjectSnapshots.ts` 复用摘要，分别核对版本和制作记录，按帧合并并轮询活跃项。成片交付订阅本地工作流就绪状态，独立读取场景、文件大小和编辑器试片。

- **工作台对话**　`features/chat/components/conversation/AiMessageBlock.tsx` 按对话顺序组合正文、思考和工具调用。`toolDisplay.tsx` 负责调用分组和动作摘要，`TaskList.tsx` 与 `WebSearchTrace.tsx` 负责增量展示和历史回看。`StreamedText.tsx` 与 `hooks/reply/useSmoothStreamText.ts` 控制末段正文的显示进度，`hooks/thread/useScrollFollow.ts` 管理对话阅读位置和贴底跟随。显示节奏不改变服务端事件或持久化内容。

- **角色空间**　`features/bots/components/useProjectTasks.ts` 在页面可见时共享项目任务轮询。`services/projectTasks.ts` 负责查询、停止、采用和响应身份校验，`model/projectTasks.ts` 负责成员归属、追问关联与状态映射。`ProjectTask.tsx` 显示工程任务与工作稿操作，手动任务继续沿用本机记录和项目方案。

- **工作台的成员进度**　`features/chat/model/botTrace.ts` 解析服务端保存的工具记录。执行摘要按任务编号合并状态，工具详情保留调用顺序。两处只展示已知能力与状态，不回显工具入参。

- **工作台输入区**　`workbench/components/RightPanel` 持有会话草稿、引用、排队与发送。`rightpanel/WorkbenchComposer` 用 React 和共享控件承载文字、快捷键、拖放及单行工具栏，不加载 LeiBox 脚本。`rightpanel/ProjectFiles` 按需查询当前项目的文件。`workbench/hooks/rightpanel/useComposerEngine` 将局部运行模式与当前模型组合。仅工作台向模型选择器传入运行模式回调。
- **顶栏创作动态**　`app/DynamicIsland.tsx` 负责标题栏单行交互与主岛宽度。`app/IslandSatellite.tsx` 负责右岛分合与悬停预览，`app/useIslandSwipe.ts` 处理横拖、触控板惯性与点击隔离。`app/islandActivity.ts` 负责状态映射、去重、排序和终态筛选，`app/useIslandActivities.ts` 负责窗口内订阅和完成提示过期，IslandCrew 与 useIslandCrew 负责按项目点名 Bot 与拖放文稿入口。Bot 身份与草稿规则统一放在 features/bots/model/members.ts。工作台工具阶段由 features/chat/services/botProgress.ts 从现有进度流解析。创作、出片客户端通过 `shared/lib/jobUpdates.ts` 转发已校验的回执。应用壳经导航守卫定位项目、会话、Bot 或工作流。观察通道不发请求、不存历史，也不负责取消或重试。
- **轨道样本**　`live-preview/harness/trackSamples.ts` 使用离屏画面单独登记片段，`capture.ts` 克隆单个图层，`audioPeaks.ts` 与成片混音共用解码算法。`features/workbench/model/trackSamples.ts` 仅装饰同项目、同指纹的渲染清单，`TimelineRows` 只展示各轨自身样本。

- **批注截图**　`features/chat/model/draft/draftPersistence.ts` 同步保存草稿元数据，`draftImages.ts` 负责区域绑定与迟到读取失效，`draftImageDb.ts` 串行读写独立的 IndexedDB。`draftStore.ts` 负责回填当前会话、按项目清理或全清。

- **批注单项操作**　`AnnotationDetails` 复用目标详情行，`useAnnotationItems` 协调重选和取消。`model/annotationItems.ts` 从当前草稿生成文字和快照，按最后一项同步主引用，只保留仍被引用的截图。单条区域使用 `workbenchTargetEvaluator` 核对目标、原帧及版本，`submitFilmCorrection` 发送前复查工作稿指纹。

- **精确元素批注**　`sourceNotes` 保存有序定位，复用 `timelineNotes` 的编号与解析。工作稿状态声明批量支持后，`useWorkbenchSubmit` 逐个解析元素，`submitFilmCorrection` 只提交一组 `sourceTargets`。

- **画面与轨道联合批注**　`useFrameCapture` 登记选中时的图像和像素坐标，`timelineNotes` 与轨道共用编号和来源校验。`workbenchTargetEvaluator` 逐项复核原帧，`useWorkbenchSubmit` 调用 `model/annotationSheet.ts` 生成编号参考图，随后复查会话和目标是否变化。单个源码目标沿用独立路径。

- **多条轨道批注**　`model/timelineNotes.ts` 负责草稿追加、版本和重复目标检查，`timelineNoteText.ts` 解析主输入框中的编号与要求。`workbenchTargetEvaluator` 复用单条校验生成有序范围，`useWorkbenchSubmit` 读取用户最终编辑的要求，`submitFilmCorrection` 复核工作稿后按一个作业发送。

- **轨道批注**　`WorkbenchTimeline` 管理用户选中和画面联动高亮。`components/timeline/TimelineAnnotation` 按可见矩形定位，和画面共用 `AnnotationEditor`。确认后由 `WorkbenchMonitor` 调用 `useTimeRangeTarget` 固化目标，发送前由 `workbenchTargetEvaluator` 核对版本、来源及工作稿指纹。

- **画面批注**　`workbench/components/stage/AnnotationBar` 统一实时元素工具与成片属性窗的批注输入。`model/annotationPlacement` 计算锚点避让。`Workbench` 把元素定位或 `useFrameCapture` 的区域截图写入会话草稿，`hooks/submit/useWorkbenchSubmit` 在用户发送时复核源码目标。

- **工作台多轨**　`workbench/hooks/stage/useLivePreview` 采集实时序列，`hooks/modify-target/useTimelineManifest` 核对成片清单。`components/timeline/multitrackUpgrade` 决定轨道展示、轨头选段和拆分预填。`services/workbenchTargetEvaluator` 与 `submitFilmCorrection` 负责片段恢复、歧义检查、提交校验与回显核对。实时预览打包复用 `backend/remotion/sequence-window.mjs` 采集声明时长，工作台与成片共用 `backend/remotion/clip-path.mjs` 生成可区分的场景名称。

- **应用外壳**　App 按视图加载 Workbench 和 ProjectsHome。导航消息和场景文件校验分别在 app/navigationMessage、features/scene-editor/model/sceneFile。图标入口仍是 shared/icons/UiIcon，渲染器与映射分开。shared/hooks/useReducedMotion 同时订阅系统和应用设置。
- **构建与实时预览**　live-preview/harness/entry 挂载 LivePreview。chat/services/codeHighlighter 缓存已加载的语法。build/packAudioWorker 仅压缩媒体库的内联 Worker，仍由上游创建 Blob。依赖升级后运行 tests/production-modules.mjs。
- **对话与模型状态**　`harness/hooks/useHarnesses` 维护各引擎目录、单项重测和 ACP 模型选项。`harness/model/selection` 解析当前选择，`harness/hooks/useHarnessSelection` 保存全局模型。`chat/services/creationTurnsStore` 按项目与请求合并取消操作，`chat/model/speechSummary` 只将上传解析结果转为简短提示。
- **模型查找与切换**　`harness/hooks/useModelSearch` 为 `SearchField` 提供菜单内的键盘操作，`harness/model/harnesses` 的 `filterHarnessModels` 组合匹配目录字段。`harness/components/ModelCapsule` 和 `ReasoningSlider` 承载首页、工作台与 Bot 的两级菜单及强度滑轨。Bot 首轮、追问和资料卡由 `bots/Bots` 传入同一成员的选择与恢复回调。工作流保留紧凑的 `HarnessModelPicker`，与设置页共用 `HarnessEffort`。
- **首页发送**　`app/App` 并行准备工作台分包与创作会话，`app/HomeSendTransition` 仅显示短暂的草稿预览，根据 `workbench/components/RightPanel` 的会话标识定位消息或输入区。附件上传、草稿和自动发送仍由 `RightPanel` 管理，不等待动画结束。
- **首页模型选择**　`home/components/HomeComposer` 协调输入栏菜单和当前浏览的引擎，`home/components/HomeEnginePicker` 负责两级目录、搜索、键盘与强度选项，复用 `home/hooks/useHomeMorphMenu` 定位。仅在选用模型或调整强度时由 `home/Home` 写入全局选择。
- **创作与工作流**　project/model/projectList 提供项目列表和活动展示数据。workflow/components/tabNavigation 处理页签组焦点，WorkflowEditor 仅在进入画布时加载。工作流首页由 Workflow 管理目录和选择，components/WorkflowOverview 使用 model/graphLayout 绘制只读预览。components/import/SkillImportCenter 展示导入入口与包列表，components/editor/ProductionCanvas 与 components/ProductionStrip 共享 model/production 和 hooks/useProduction 的制片状态。useSourceSkillWorkflow 按项目和工作流身份校验异步回执。
- **成员配置与点名**　`features/bots/services/memberProfiles` 从 Bot 页提取共享定义并串行同步。导入卡片的 `ArchitectSettings` 和技能解读使用同一份析木设置。`WorkbenchTimeline` 只共享核验后的片段身份，`RightPanel` 保存可移除的成员标签，`submitFilmCorrection` 复核版本并在用户消息持久化后直接派单。未选定制片线时由顶栏菜单承载 `ProductionActions`。
- **项目 Bot 协作**　`features/bots/components/useProjectTasks` 订阅项目任务与班底，`crewContext` 在工作台共享连接及定位、草稿和采用操作。`ProjectBotMenu` 聚合项目委托与本机创作记录。`TrackCrew` 处理轨头和画布的成员选择、模板与规则，`CrewCards` 处理协作卡、追问、成员和点名。`useProjectTasks` 收到新任务时优先提交协作卡，历史快照和进度更新继续批处理。`live-preview/harness/audioPeaks` 每 100 毫秒汇总全部声道的均方根和接近满幅的采样比例，`workbench/model/crewReview` 按持续时间生成试听提示。原有 `model/workbench` 继续校验本机配方、会话和运行来源。
- **首页模型选择**　`home/components/HomeComposer` 协调输入栏菜单，失效提示可直接打开当前引擎目录。`ModelCapsule` 通过共享 `Popover` 处理避让、关闭和焦点归还，选择模型或强度时调用 `setHarnessSelection`。
- **创作与工作流**　project/model/projectList 提供项目列表和活动展示数据。shared/lib/tabNavigation 处理工作流和参考片库的页签组焦点，WorkflowEditor 仅在进入画布时加载。useSourceSkillWorkflow 按项目和工作流身份校验异步回执。
- **工作台 Bot 入口**　features/bots/components/ProjectBotMenu 只读取当前项目的本机任务与采用快照，任务行通过 model/workbench 的精确项目、Bot、会话和运行校验返回 Bot 对话、并肩镜头或执行流。采用稿通过 adoptedReference 取出全文或标准分镜口播，手动追加到当前工作台会话草稿；已包含相同引用时不重复添加。model/botDrafts 的确认草稿只存在当前窗口内存，页面切换保留，刷新不持久化。
- **工作台与引用**　workbench/model 中 homeTransfer、monitorStatus、timelineControls 分别负责首页交接、监看状态和时间线控制。hooks/stage/useStageTimeRange 处理选段，ResourcePicker 独立加载每页 40 项。

## 鸟瞰

FengMotion Desktop 是自然语言驱动的视频创作工作台（桌面优先）。当前前端已接入本地后端的项目、会话、创作任务、工作稿、渲染版本、资源与能力接口；真实状态和演示适配器并存，界面必须按来源区分，不能把演示运行当真实制作。

前端为 React + TypeScript + Vite 单页应用（`src/`）：

- 导航：首页 `Home`、我的创作 `ProjectsHome`（沿用 `conversation` 路由）、工作流 `Workflow`、Bot 创作 `Bots`（`BotWorkspace` 单人和双栏布局、`PairDelivery` 与 `model/pair.ts` 分镜交接和方案定位、`BotTaskList` 项目成员浮层、`model/team.ts` 成员身份与交接草稿、`BotBrief` 首轮提问、`Assignment` 任务确认、`BotThread` 轻对话、`BotOverview` 角色概览与项目任务、`BotHandoff` 多人交接与内容预览、`BotProfile` 资料编辑，以上三者与 `BotExecution` 共用页面内右栏，执行流复用工作台 `RightPanelThread` 的消息线程与实时执行流、`Delivery` 成稿预览、`BotManuscript` 按需读稿）、资源库入口、社区占位。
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
| `app/` | 入口组装（`App.tsx`）与应用壳：侧栏导航、资源库浮层、返回创作位置、跨库资源整批投递（`pendingDelivery.ts`）、全站统一悬浮注释桥接（`GlobalTooltipBridge.tsx` / `globalTooltipModel.ts`）与全局通知（`AppToast.tsx`）；Ctrl K 检索的界面与纯逻辑在 `QuickSearch.tsx`、`quickSearchModel.ts`，项目封面与回退在 `ProjectThumb.tsx` |
| `features/<模块>/` | 业务模块：`chat` 对话、`workbench` 工作台、`scene-editor` 场景编辑器、`workflow` 工作流、`bots` 项目委托、成员和本机创作配方、`assets` 素材、`fx` 特效库、`reference` 参考片库、`project` 项目、`creation` 创作任务、`home` 首页、`settings` 设置、`harness` 引擎。模块根目录放页面组件，内部按 `components/`、`hooks/`、`model/`（纯逻辑与类型）、`services/`、`styles/` 分。子目录按职责命名，不按「从哪个页面拆出来」命名（例如工作台 hooks 分 `session/`、`submit/`、`stage/`、`modify-target/`、`review/`）；不是 hook 的普通函数放 `services/` 或 `model/`，样式统一放 `styles/` |
| `api/` | 后端接口客户端，一个文件对应后端一个模块；`contracts.ts` 是契约类型的统一入口，内容按领域拆在 `api/types/` |
| `shared/` | 跨模块复用：`ui/`（shadcn）、`icons/`、`components/`、`navigation/`、`local-documents/`、`pick-mode/`、`lib/`、`vendor/` |
| `demo/` | 占位演示数据，见 `CLAUDE.md`「动手前必读」第 1 条 |
| `styles/` | 全局样式：token、品牌、图标、页面骨架 |
| `remotion/shims/`、`fx-original/` | Remotion 依赖替身；特效库原片快照（不参与类型检查） |

**依赖方向**：`features/` 可以引用 `api/`、`shared/` 和其他模块；`api/`、`shared/` 不引用 `features/`。只被一个模块用到的代码放进那个模块。

**样式引入顺序**：`index.css` 里各模块样式的引入顺序决定层叠，移动文件时只改路径、不调顺序。

## 核心链路与边界

- **工作流拖拽画布**由 `features/workflow/WorkflowEditor.tsx`、`components/editor/{EditorCanvas,SignalEdge,ReworkEdge,EditorRunDrawer}.tsx` 与 `model/graphLayout.ts` 组成：全幅画布搭配四角/底部悬浮微岛与按需浮层，通过 `spatialLayout` 支持剧场汇流 / 剪辑多轨 / 经典分层空间编排，复用 `canvasFrame.ts` 避让悬浮安全区。
- **工作流管理页**由 `features/workflow/Workflow.tsx` 提供项目定位、选中项摘要、工作流列表与新建入口。无图技能引用由 `WorkflowEditor.tsx` 分流到技能概览或步骤编辑器。步骤输入由 `model/sourceSkillInputs.ts` 按步骤身份隔离，`services/workflow/renderEvidence.ts` 负责制作输入比较、上游渲染定位与文件可读性校验。
- **我的创作**由 `features/project/ProjectsHome.tsx` 承接默认「时光汇总」与按需「目录管理」双模式，`model/studioChronicle.ts` 负责本地自然日热力光场、24h 片场生物钟与画幅/阶段纯函数聚合，`components/StudioChronicleBoard.tsx` 渲染一体化聚合台并复用项目打开入口。`model/localTimePhase.ts` 解析设备本地时段，`model/windowScene.ts` 负责按本地时钟选景与单项偏好持久化。`components/WindowScenePicker.tsx` 提供整幅背景单选，`components/ChronicleAmbientBackdrop.tsx` 管理画布尺寸、主题和动画生命周期，`components/windowLight.ts` 绘制风动枝叶与透光斑，`components/scenery.ts` 绘制雨雪和灯晕。

- **工作流管理页**由 `features/workflow/Workflow.tsx`（`WorkflowHome`）承接活体蓝图展台 + 配方匣检视台，`components/WorkflowBlueprintStage.tsx` 以纯 SVG 按真实结构渲染自由创作 / 技能步骤 / 分阶段三类蓝图与配方匣结构剪影；新建页预设卡仍复用 `WorkflowGraphPreview`。
- **我的创作**由 `features/project/ProjectsHome.tsx` 承接默认「时光汇总」与按需「目录管理」双模式。`styles/projects-home.css` 按容器宽高安排概览和近期作品的分区，`ProjectsHome` 在目录结果区保存和恢复滚动位置。`model/studioChronicle.ts` 负责本地自然日热力光场、24h 片场生物钟与画幅/阶段纯函数聚合，`components/StudioChronicleBoard.tsx` 渲染一体化聚合台并复用项目打开入口。`model/localTimePhase.ts` 解析设备本地时段，`model/windowScene.ts` 负责按本地时钟选景与单项偏好持久化。`components/WindowScenePicker.tsx` 提供整幅背景单选，`components/ChronicleAmbientBackdrop.tsx` 管理画布尺寸、主题和动画生命周期，`components/windowLight.ts` 绘制风动枝叶与透光斑，`components/scenery.ts` 绘制雨雪和灯晕。
- **新建项目**由 `app/App.tsx` 统一接收侧栏与项目页的请求。`features/project/components/NewProjectDialog.tsx` 负责名称输入、确认和重试，`hooks/useProjects.ts` 提供默认名、创建互斥和项目复用。`features/chat/hooks/sessions/useSessionCreate.ts` 负责准备首个对话，由 App 在进入工作台时激活。首页发送仍走独立的草稿交接流程。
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

### 工作台布局与时间线（2026-12-28）

工作稿监视器始终由 `useLivePreview.ts` 持有同一个 `PlaybackClock`。工作台核对当前版本和工作稿指纹，`hooks/stage/usePreviewRender.ts` 负责复用成片、预热与按请求撤销。它只提供播放源。切层时序、音频互斥和帧回执归 `model/hybridPlayback.ts`。由 `MonitorVisual.tsx` 传入播放源，`LiveStage.tsx` 在常驻 iframe 上方放透明于指针事件的视频。探针接住首击，时间线继续使用实时工程轨道。协议见[预览契约](docs/contracts/live-preview.md)。

`live-preview/harness/layers.tsx` 在离屏帧识别组件、模块和独立标题。`hooks/stage/useLivePreview.ts` 合并序列与采样时段，`model/timelineGroups.ts` 负责分类、计数与折叠点选。`live-preview/harness/probe.ts` 保留真实节点和源码链，只在点选或打开暂停帧列表时测量遮挡。`LiveEditBar` 展示该点的命中栈与组件路径，`SpanElements` 复用当前帧和区间列表。轨道位置不会改写 JSX 顺序。

工作台的左右分隔条共用 `shared/components/PanelDivider.tsx`，负责指针捕获、键盘和弹性反馈。`shared/lib/panelWidths.ts` 集中定义展开下限与画布保留宽度。`app/NavigationDivider.tsx` 保存导航偏好，其他页面保留拖动折叠。`useWorkbenchSplit` 只按窗口与容器余量限制对话宽度，手动偏好仅在当前工作台生效。
**右栏创作单（2026-12-27）**　`components/ConsoleChrome.tsx` 提供对话、版本、创作单三个文字页签和独立的记录图标，以及版本与记录共享的页头和加载态。`components/console/WorkbenchConsole.tsx` 控制切换，查看创作单期间保持对话挂载。`components/console/CreatorSheet.tsx` 展示步骤、已登记成果、创作要求和引用，复用 `useProjectBrief`、版本面板和资源选择器。

`SceneVersionPanel.tsx` 在列表项首次可见时通过 `posterUrl` 取当前项目对应版本的封面。封面不可用时保留版本操作。制作记录由 `console/RecordPanel.tsx` 按原有顺序展示，`console/BriefDrawer.tsx` 区分项目原文与可编辑的本机保留项。`console/console.css` 管理资料页和对话空态，`styles/open-workbench/topbar-tabs.css` 按页签组实际可用宽度调整图标和文字。

`Workbench.tsx` 订阅本机文档同步并读取绑定与台账。`model/creatorSheet.ts` 核对项目和修订、选择当前步骤、过滤成果，`hooks/review/useWorkflowDecisions.ts` 只采用明确绑定的工作流。`features/workflow/Workflow.tsx` 的 `WorkflowLaunch` 可携带步骤定位信息，`SourceSkillWorkflowEditor.tsx` 再核对身份后展开详情。工作台与编辑器共用 `features/workflow/components/ArtifactPreview.tsx`。

`features/workbench/Workbench.tsx` 组合中央画面及右侧控制台。顶栏、监看器、时间线和控制台各有独立的 React.memo 边界。逐帧位置经播放器时钟直接下发。`hooks/useWorkbenchSplit.ts` 记录手动宽度并按容器约束展示，双击分隔条恢复自适应。`components/console/WorkbenchConsole.tsx` 负责对话、版本、记录、创作单和窄窗抽屉。`hooks/review/useSceneRefresh.ts` 在提交渲染成功后重读当前场景并刷新版本列表。

`components/stage/WorkbenchMonitor.tsx` 区分实时、预渲染和正式成片。`hooks/stage/useLivePreview.ts` 和 `components/StageFrame.tsx` 分别向 `model/playbackClock.ts` 发布实时和视频位置。`components/WorkbenchTimeline.tsx` 管理标尺、轨道和选区。`components/timeline/TimelineHead.tsx` 组合 `MonitorTransport.tsx` 与轨道工具，`TimelineLocator.tsx` 精调已选区间，`TimelineAnnotation.tsx` 在选区旁提供批注与操作。`timelineProgress.ts` 按已排序的起止边界更新活动片段，同步播放头和无障碍数值。`model/timelineGroups.ts` 统一片段边界与缺省帧率。`model/nativeTimelineIdentity.ts` 核对上次出片能否用作缩略帧。

`services/videoFrameDecoder.ts` 按地址复用离屏视频，供 `hooks/useFilmstripFrames.ts`、`hooks/stage/useFirstContentFrame.ts` 和 `components/timeline/HoverFrame.tsx` 串行取帧。胶片带和对话共用缩略帧。`hooks/useAudioPeaks.ts` 解码成片混音，`components/timeline/AudioWaveform.tsx` 绘制静态波形并用裁剪展示已播放部分。没有峰值的轨道沿用类型纹样。

`model/reviewCues.ts` 过滤带版本的引用并计算标尺上意见标签的避让。页头目录和标尺共用消息标识。`features/chat/model/timecodeTokens.ts` 提取消息可定位区间。`rightpanel/FrameShortcut.tsx` 提供帧引用，`useFrameCapture` 向草稿写入目标快照。`model/draftReferences.ts` 统一草稿附件和工作台引用的标识。`model/timeRange.ts` 解析时间，选区和对话共用 `shared/lib/time.ts` 的 `formatSelectionRange`。

新工程由 `components/MonitorStageEmpty.tsx` 展示画幅选择、起稿入口与真实制作进度。`model/briefFormat.ts` 负责画幅、尺寸和时长的换算，规格通过项目 PATCH 独立保存。`hooks/stage/useStageVisuals.ts` 过滤演示运行和非本项目产物，内容大纲与监看器共用同一批运行数据。已移除演示产物详情和旧链接入口。

`useWorktreeState` 负责读取工作稿指纹，`hooks/stage/useProjectRender.ts` 负责出片、取消和重连。`api/sourceRender.ts` 按项目复用正在查询的请求，使用标签页存储保留请求身份。工作台顶栏按工作稿、当前查看版本与真实成片决定主操作，对话区回显轮次结果。

`api/sourceRender.ts` 按项目发布当前请求的运行进度，顶栏、画面状态行和对话区共用这一份数据。`live-preview/preview-events.mjs` 在工程代码之外监听首次构建、热重载及断线。`hooks/stage/useLivePreview.ts` 核对消息来源并维护播放状态，`components/stage/LiveStage.tsx` 在画面挂载期间等待就绪。画面和时间线按 `model/liveFallback.ts` 的判断一起回到成片。

### 工作台本地审阅（2026-10-29）

`features/workbench/services/workbenchReviewService.ts` 按项目保存本地原始需求、纠正与特别保留要求。`features/workbench/hooks/useWorkbenchReview.ts` 管理这几项与保存失败状态，项目菜单内的「创作要求」抽屉（`components/console/BriefDrawer.tsx`）读写它。旧的「看片意见」快照（`opinions`）自 2026-11-26（R6-G1）起不再写入，旧数据仍按原格式读入、不再增长。`WorkbenchPreviewCompare.tsx` 只比较现有真实文件。该链路不生成媒体，也不把用户标记当作检查运行。


### 工作台场景编辑器（2026-10-29）

`src/features/scene-editor/` 负责本机场景文档、属性面板、双引擎预览与导出，替换旧 `EditableShot` 标题覆盖层。`SceneDocument` 的图层描述通过同一个 `SceneComposition` 驱动 Remotion Player 与浏览器渲染器；素材复用 assetService 的 IndexedDB。HTML 引擎仅执行 `public/editor-sources/` 中已绑定、带原始 SHA-256 的源快照，元素修改作为独立覆盖记录，保留原 GSAP 时间轴。

`render.ts` 把真正生成的文件存入素材库，独立记录本机导出版本，再以 `origin: editor` 提供工作台预览；不制造工作流执行记录。HTML 支持工程包导出，尚不支持本机视频编码；这不是完整 Remotion Studio，也不导入任意 TSX 项目。

## 2026-11-26 结构变化

- 删除工作台「项目空间」栏及其组件：`features/workbench/components/{ProjectRail,RailDeck,ProjectArtifacts,RailProgress}.tsx`、`model/materialDeck.ts`、`styles/workbench/project-files.css`。
- 删除创作启动层：`features/creation/StartCreation.tsx`、`model/genomes.ts`、`styles/start.css`。
- 新增：`features/scene-editor/LazySceneEditorWorkspace.tsx`（工作台按需加载编辑器）、`features/workbench/{components/StepBackDialog.tsx,model/stepBackVersion.ts}`、`features/workflow/hooks/editor/canvasFrame.ts`、`features/assets/components/{AssetImportStatus,AssetName}.tsx`、`features/chat/model/draft/draftSync.ts`、`features/workbench/services/correctionRecordGuard.ts`。
- `src/fx-original/**` 不参与 lint（`.oxlintrc.json` 的 `ignorePatterns`），仍参与构建按需加载。
- 第三轮新增：`shared/components/ErrorBoundary.tsx`（`main.tsx` 根节点与编辑器按需加载的错误兜底）、`features/chat/model/homeAutoSend.ts`（首页交接自动发送判定与闸门）、`features/workbench/model/{restoreFailure,monitorNotice}.ts`、`features/scene-editor/model/loadError.ts`。删除工作流 `autoRun` 入口（`fm-open-workflow-v1` 不再读取）。
- 第四轮新增：`features/chat/model/{creationTurn,threadItems}.ts`（创作任务回合与线程条目）、`features/chat/services/creationTurnsStore.ts` 与 `hooks/thread/useCreationTurns.ts`（对话页与工作台共用的创作任务订阅）、`features/chat/components/RenderCard.tsx`（成片卡）、`features/workbench/model/liveFallback.ts`（实时 / 成片回退判定）。删除 `CreationProgress`、`ProcessDrawer`、`WorkbenchAiContent`：工作台左栏改用对话页同一套消息组件。
- 第五轮收尾（R6-G1）：新增 `features/workbench/model/openingFrame.ts`（打开版本时的定位规则：首个有主体的帧 / 片长 40% 兜底 / 按播放回 0），`hooks/stage/useFirstContentFrame.ts` 改为按边缘占比判主体；顶栏「出片」成功后广播 `project-rendered`（`useProjectRender`），工作台据此回到跟随最新版本，监视器在实时 / 成片两种模式下从 0 自动播放。删除 `components/TaskDetailWorkspace.tsx` 与 `Workbench.tsx` 的 `canvasView` / `briefSection` / `_reviewTab` / 任务记录选择状态（画面区只有监视器），`useWorkbenchReview` 删 `record / resolve / reopen`，`useReviewContext` 删 `roundSummaries`；提交后重读场景现已收口为 `hooks/review/useSceneRefresh.ts`；样式删无引用的 `.wb-assistant-heading`、`.wb-console-session{,-label,-single}`。


## 2026-11-27 前端体验升级结构

- `app/AppToast.tsx` 统一通知生命周期（阅读时长、悬停/焦点暂停、关闭）；`app/pendingDelivery.ts` 负责跨库到指定会话草稿的整批去重与容量检查，界面不自动发送。
- `app/LibraryDrawer.tsx` 复用共享 Popover 负责资源入口定位与键盘；`App.tsx` 保存返回创作的位置并处理跨库投递。
- `app/QuickSearch.tsx` 渲染 Ctrl K 弹窗并管理键盘、输入法与焦点回收，排序、过滤、索引移动和时间格式放在可单测的 `app/quickSearchModel.ts`；检索范围只含项目与页面。
- `features/settings/components/DesktopSettings.tsx` 借助 `shared/lib/desktopBridge.ts` 读取桌面状态，渲染各分区的桌面行。主进程管理系统凭据、磁盘扫描和启动参数，网页与旧壳按实际桥接能力显示。
- `features/settings/model/notifications.ts` 按真实事件、焦点与权限分发通知。服务诊断在 `SettingsDiagnostics.tsx`，播放记忆由 `features/workbench/model/playbackPreferences.ts` 独立维护。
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
