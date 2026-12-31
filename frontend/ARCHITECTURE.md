# ARCHITECTURE.md — 代码地图

## 续做和版本对照（2026-12-31）

`WorkbenchConsole` 读取项目要求和会话记录，`model/recoveryText` 生成可编辑文本。`WorkbenchPreviewCompare` 按需调用 `model/visualSamples` 做浏览器本地比较。`useWorkbenchExport` 将桌面受管成片交给 `desktopBridge`，其他下载沿用浏览器路径。`ProjectsHome` 复用当前版本记录展示作品。

## 创作恢复与窗口外提醒（2026-12-31）

`RightPanel` 连接失败卡与会话压缩，`WorkbenchMonitor` 展示实时重连。`creationTurnsStore` 跟踪运行中的会话，`settings/model/notifications` 去重并转交桌面桥。`App` 处理通知导航。`ProjectsHome` 仅在项目菜单展开时查询缓存。`live-preview/server.mjs` 管理编译诊断文件。

## 环境源库与析境（2026-12-31）

- `features/library/EnvironmentLibrary` 与 `LibraryHeaderTabs` 承载来源登记和管理，工作台 `EnvironmentInjectDialog` 复用 `api/projectEnvironments` 挂载、刷新或单独注入。
- `features/bots/agents/useBotSessions` 提交原话、订阅会话与投票，`sessionEffects` 只消费已认领的白名单效果。`components/SessionTurn` 展示折叠过程、审批与模型正文，`EnvironmentDelivery` 附事实、实拍、补拍和预填入口。
- `useBotSessions` 在执行窗口按回合保存界面撤销回调。`sessionEffects.undoTurn` 逆序恢复主题和页面，逐步核对状态并跳过与手动修改冲突的操作。
- 工作台 `EnvironmentInjectDialog` 的入口检查当前项目来源，按授权提示或自动请求刷新。列表核对中保留源绑定与操作。
- `AgentProvider` 传递当前项目提示和任务定位，`app/DynamicIsland` 只负责短提示和入口。

## Bot 对话（2026-12-30）

- `features/bots/model/dialogue` 按项目、本机成员和工程名册身份组装消息，区分运行与任务标识，校验引用和可预演的秒数。`components/Dialogue` 复用提问、回复、流式文字和审批落点，全局指令与项目委托各自保留执行入口。
- `components/ProjectDialogue` 负责阅读位置与深链。`RunReply` 与工作台共用 `chat/model/threadItems` 的 `creationThreadMessage` 和 `AiMessageBlock`，按同一顺序显示正文、思考段、工具树、搜索与交付。通过 `finalContent` 和 `actions` 放入稿件阅读器与采用操作。实时审批交给 `TurnApprovals`，清单使用 `ChecklistDrawer`。
- `components/useBotThread` 中的 `useBotReplies` 按可见会话读取历史。`model/conversation` 核对会话、用户消息与作业请求，合并历史和当前稿件。`services/botRunner` 将已核验作业同步到 `creationTurnsStore`，沿用原来的提交、停止和终态处理。`PartnerContext` 仅传当前回合身份与短状态给 `useIslandActivities`，不保存增量正文。
- `components/ConversationTask` 处理工程委托的追问、样例对照与工作稿采用。`Manuscript` 在识别到标准脚本时展示分镜。动作申请的 `entryKey` 只用于将审批定位到消息，不参与授权或写入持久审计记录。

## 子 Bot 与创作对象（2026-12-30）

- `features/bots/components/TaskPreview` 在应用壳提供临时预览上下文。`taskPreviewContext` 只传项目与任务标识，区分指针和键盘来源，离开或卸载即释放。`PartnerPresence`、`IslandRail` 和 `ProjectBotMenu` 使用已有任务流，工作台核对当前项目、版本及已知源码摘要后再标出原对象。
- `features/workbench/model/reviewPreview` 匹配回执样例与审片时间范围，按两份原文的换行点对齐短句。`TimelineRuler`、`ReviewHandoff` 与 `TimelineRows` 共用临时预览，播放头与已选标记独立保存。
- `features/workbench/model/crewReview` 给时间线标记附上原审片任务和序号。`WorkbenchTimeline` 管理展开、回到轨头和定位，`components/timeline/ReviewHandoff` 只呈现原标记及对应回执。文件范围、幂等和续答匹配在 `features/bots/model/reviewHandoff`，与 `CrewCards` 共用。委托和采用都经过 `useProjectTasks` 与既有审批网关。
- `features/bots/components/TrackCrew` 负责所在轨道的派单与连接。`ScoutPanel` 和 `bots/model/scout` 负责实拍来源与引用，`EnvironmentDesk` 按项目和环境保存提问。
- `features/bots/components/LibraryAgent` 在域内工具栏展开检查条，画布和放映模式沿用浮层。检查结果只在本视图监听对象指向和焦点，预览与执行分开，提交前重新比对范围。素材、参考片、工作流域各自提供检查逻辑、范围快照和定位方法，界面检查不写入工程。

## Bot 设置与项目协作（2026-12-30）

`features/settings/components/SettingsBotSection` 使用现有设置窗口分区和 `features/bots/agents` 的授权状态。应用入口通过 `BotSettingsTarget` 定位专员和成员，权限管理与原项目导航分开。成员预览由 `AgentProvider` 共享。`BotModelSettings` 与 `bots/model/memberPreferences` 负责模型和析木偏好，`bots/components/TrackPresets` 分离跨项目默认方案与本项目空闲轨道应用。

## 环境勘景与透明回执（2026-12-29）

`features/bots/components/EnvironmentDesk` 负责项目选景与提问，和工作台 `EnvironmentInjectDialog` 共用 `ScoutPanel` 与 `useScoutOrder`。任务归 `projectTaskStream`，灵动岛按 `registryId` 与 `taskId` 定位。各成员卡片复用 `TaskReceipt`，`model/scout` 负责步骤约束与事实更新判断。只读接口和抓拍 DTO 在 `api/projectEnvironments.ts`。

## 工作台审批（2026-12-29）

settings-model 提供默认权限，useDraftStore 迁移旧意图，harness/model/selection 校验引擎支持范围。WorkbenchComposer 选择权限，creationTurnsStore 从会话快照还原待审项，RightPanelThread 挂载 ApprovalCard。useIslandActivities 读取跨项目索引，由 App 和 Workbench 打开会话并定位审批卡。

## 工作稿代理与风格参考（2026-12-28）

工作台 usePreviewRender 通过 api/previewRender 调度代理，api/previewRenderSignals 观察已有请求并更新灵动岛。HybridPlayback 管理实时播放器与代理的声音、时钟和同帧交接。首页和工作台共用 features/creation/StyleReferences，按需请求真实检索接口。

本文只描述相对稳定的系统边界、目录职责与核心链路，帮助贡献者判断「一个改动应该落在哪里」。它不替代模块内的设计文档与源码注释；改动不熟悉的模块前，先读对应章节，再用符号搜索定位实现。

## 桌面设置（2026-12-27）

`features/settings/components/DesktopSettings.tsx` 消费 `shared/lib/desktopBridge.ts` 的可选能力。主进程负责原生选择、代理、迁移与凭据，随包后端管理模型和转写队列。前端只轮询进行中的下载。见[设置契约](docs/contracts/settings-ui.md)。

## 加载与交互边界

- **工作台对话**　`features/chat/components/conversation/AiMessageBlock.tsx` 按对话顺序组合正文、思考和工具调用。`toolDisplay.tsx` 负责调用分组和动作摘要，`TaskList.tsx` 与 `WebSearchTrace.tsx` 负责增量展示和历史回看。`StreamedText.tsx` 与 `hooks/reply/useSmoothStreamText.ts` 控制末段正文的显示进度，`hooks/thread/useScrollFollow.ts` 管理对话阅读位置和贴底跟随。显示节奏不改变服务端事件或持久化内容。

- **项目专员**　ProjectDesk 管理委托、草稿与引用。ProjectDialogue 组合对话与委托，工作台仍使用 CrewCards。projectTaskStream 为同一项目共享 SSE，crewTracks 只复用已核验时间线。

- **工作台的成员进度**　`features/chat/model/botTrace.ts` 解析服务端保存的工具记录。执行摘要按任务编号合并状态，工具详情保留调用顺序。两处只展示已知能力与状态，不回显工具入参。

- **工作台输入区**　`workbench/components/RightPanel` 持有会话草稿、引用、排队与发送。`rightpanel/WorkbenchComposer` 用 React 和共享控件承载文字、快捷键、拖放及单行工具栏，不加载 嵌入式输入框 脚本。`rightpanel/ProjectFiles` 按需查询当前项目的文件。`workbench/hooks/rightpanel/useComposerEngine` 将局部运行模式与当前模型组合。`rightpanel/WorkbenchModelCapsule` 负责引擎与模型两级浏览、跨引擎搜索和运行模式选择。`rightpanel/ReasoningSlider` 用共享滑轨呈现当前模型的推理档位。
- **顶栏创作动态**　`app/AppShell.tsx` 持有唯一的 `useIslandActivities`。创作、出片与 `shared/lib/islandSignals.ts` 发布已有回执，`features/bots/services/projectTaskStream.ts` 按项目复用 SSE。`app/islandActivity.ts` 映射身份与阶段，`app/islandFeed.ts` 负责排序、去重与内存历史。`DynamicIsland`、`IslandSatellite`、`useIslandSwipe` 管理主行、卫星与横滑。`IslandRail` 复用既有取消、追问和采用服务。`IslandCrew` 与 `useIslandCrew` 负责点名，`IslandDrop` 和 `islandDelivery` 分发文件与仓库地址，`islandCommands` 复用全局搜索。`shared/hooks/usePreviewPlayback.ts` 以原播放器为唯一时钟，`IslandPlayback` 只订阅跨页播控。顶栏的会话快照只带项目身份与播放开关，时间码更新留在播控组件。
- **机器人动画**　`features/robot/robotIdle.ts` 和 `robotPresence.ts` 定义节拍与位置转换。`app/DynamicIsland.tsx` 只挂载一份 `useRobotIdle`，通过 `app/useRobotPresence.ts` 驱动出逃和回位。`app/RobotFlight.tsx` 测量按钮与对话落点，`app/RobotEscapeSign.tsx` 保留原按钮入口。`features/bots/components/ActionComposer.tsx` 通过 `features/robot/RobotDock.tsx` 登记欢迎页或最新消息的位置。顶栏订阅 `useRobotDock`，经 portal 挂载 `RobotArrivalAvatar`。两端共用 `RobotIdleStage` 的矢量道具与工作台 `EyeTracker` 的表情、视线。`app/useRobotFeedback.ts` 和 `features/robot/robotMood.ts` 识别回执变化，`useRobotGesture.ts` 与 `robotGesture.ts` 处理欢迎头像的轻点、长按与拖动。
- **首页英雄彩蛋**　`features/home/components/HomeBrandLine.tsx` 在组件内保存当前阶段，通过 `useRobotDock` 登记品牌行和三角标。灵动岛的 `EyeTracker` 可短时追视移动的元素，`app/HeroSignal.tsx` 在原按钮内绘制感叹号与盾徽。`features/robot/homeRescueModel.ts` 计算飞行和接标位置，`HomeRescue.tsx` 将机器人与 `HeroCape.tsx` 从飞行层移入品牌行。收起装扮后由 `RobotArrivalAvatar` 的 `home` 分支接手。这个分支与 Bot 欢迎页复用手势和闲时动作，类型上不接收任务心情。离开首页即释放落点并取消计时和动画帧，无跨页存储。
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
- **对话与模型状态**　harness/hooks/useHarnesses 维护各引擎目录、单项重测和 ACP 模型选项。harness/model/selection 解析当前选择，harness/components/HarnessModelPicker 提供共享选择器。harness/components/HarnessEffort 统一首页、设置和工作台的档位、键盘操作与失效恢复。chat/services/creationTurnsStore 按项目与请求合并取消操作，chat/model/speechSummary 只将上传解析结果转为简短提示。

- **对话与模型状态**　harness/hooks/useHarnesses 维护各引擎目录、单项重测和 ACP 模型选项。harness/model/selection 解析当前选择，harness/components/HarnessModelPicker 提供共享选择器。chat/services/creationTurnsStore 按项目与请求合并取消操作，chat/model/speechSummary 只将上传解析结果转为简短提示。
- **首页发送**　`app/App` 并行准备工作台分包与创作会话，`app/HomeSendTransition` 仅显示短暂的草稿预览，根据 `workbench/components/RightPanel` 的会话标识定位消息或输入区。附件上传、草稿和自动发送仍由 `RightPanel` 管理，不等待动画结束。
- **首页模型选择**　`home/components/HomeComposer` 协调输入栏菜单和当前浏览的引擎，`home/components/HomeEnginePicker` 负责两级目录、搜索、键盘与强度选项，复用 `home/hooks/useHomeMorphMenu` 定位。仅在选用模型或调整强度时由 `home/Home` 写入全局选择。
- **创作与工作流**　project/model/projectList 提供项目列表和活动展示数据。workflow/components/tabNavigation 处理页签组焦点，WorkflowEditor 仅在进入画布时加载。工作流首页由 Workflow 管理目录和选择，components/WorkflowOverview 使用 model/graphLayout 绘制只读预览。components/import/SkillImportCenter 展示导入入口与包列表，components/editor/ProductionCanvas 与 components/ProductionStrip 共享 model/production 和 hooks/useProduction 的制片状态。useSourceSkillWorkflow 按项目和工作流身份校验异步回执。
- **成员配置与点名**　`features/bots/services/memberProfiles` 在应用启动时读取 SQLite 名册并串行提交配置修改。导入卡片的 `ArchitectSettings` 和技能解读使用同一份析木设置。`WorkbenchTimeline` 只共享核验后的片段身份，`RightPanel` 保存可移除的成员标签，`submitFilmCorrection` 复核版本并在用户消息持久化后直接派单。未选定制片线时由顶栏菜单承载 `ProductionActions`。
- **项目 Bot 协作**　`features/bots/components/useProjectTasks` 订阅项目任务与班底，`crewContext` 在工作台共享连接及定位、草稿和采用操作。`ProjectBotMenu` 聚合项目委托与本机创作记录。`TrackCrew` 处理轨头和画布的成员选择、模板与规则，`CrewCards` 处理协作卡、追问、成员和点名。`useProjectTasks` 收到新任务时优先提交协作卡，历史快照和进度更新继续批处理。`live-preview/harness/audioPeaks` 每 100 毫秒汇总全部声道的均方根和接近满幅的采样比例，`workbench/model/crewReview` 按持续时间生成试听提示。原有 `model/workbench` 继续校验本机配方、会话和运行来源。
- **工作台与引用**　workbench/model 中 homeTransfer、monitorStatus、timelineControls 分别负责首页交接、监看状态和时间线控制。hooks/stage/useStageTimeRange 处理选段，ResourcePicker 独立加载每页 40 项。

## 鸟瞰

FengMotion Desktop 是自然语言驱动的视频创作工作台（桌面优先）。当前前端已接入本地后端的项目、会话、创作任务、工作稿、渲染版本、资源与能力接口；真实状态和演示适配器并存，界面必须按来源区分，不能把演示运行当真实制作。

前端为 React + TypeScript + Vite 单页应用（`src/`）：

- 导航：首页 `Home`、我的创作 `ProjectsHome`（沿用 `conversation` 路由）、工作流 `Workflow`、Bot 协作空间 `Bots`、资源库入口、社区占位。
- **全局 Bot**　`features/bots/agents/catalog` 定义类型和页面白名单，`actions` 仅核对效果参数与作用域。`registry` 保留用户快捷操作、本地专员回调、指派与偏好。`App` 注入真实应用适配器，`AgentProvider` 保留跨页会话。`DynamicIsland` 和 `IslandCommand` 支持输入、待审与回复定位。跨页预填和发起制作由 `workbench/services/agentHandoff` 与工作台处理。
- **项目协作**　`features/bots/Bots` 管理项目与当前对话。`AppTitleBar` 在灵动岛左侧常驻 `BotContacts`。`app/islandFeed.partnerSignals` 从现有实况提取标识与状态，`features/bots/model/partnerActivity` 按项目和成员合并，`PartnerPresence` 展示角标。点头像通过 `PartnerContext` 按实况 ID 定位 `DynamicIsland` 的 `IslandRail`，前端审批沿用 `AgentProvider.review`。Bot 页通过 `BotTitleSlot` 原地切换对话，其他页面经导航守卫进入选中的搭档。`BotModelButton` 复用 Harness 的 `ModelCapsule`，全局选择与工作台共享，成员选择与设置共用 `saveMemberPreference`。`ActionComposer` 承载全局对话、点名草稿和专员入口，`ProjectDesk` 组合 `ProjectDialogue` 与勘景入口，`Journal` 检索审计摘要。`AgentNotice` 通过 Portal 把同一审批卡放在对话内，离开后复用通知槽。历史稿件、会话、采用和项目委托复用原存储及服务。`model/crewDelegation` 核验对象与点名权限。`LibraryAgent` 统一承载素材、参考片与工作流的只读检查和后续动作，检查规则和执行回调由各自业务域提供。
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
| `app/launch/`、`app/islandFace.ts` | 桌面首帧主题、API 初始化顺序、启动状态机与动效。独立启动层和顶栏共用 `EyeTracker` 外观，`App` 在首页数据首轮加载结束后通知交接 |
| `app/` | 入口组装（`App.tsx`）与应用壳：侧栏导航、资源库浮层、返回创作位置、跨库资源整批投递（`pendingDelivery.ts`）、全站统一悬浮注释桥接（`GlobalTooltipBridge.tsx` / `globalTooltipModel.ts`）与全局通知（`AppToast.tsx`）；Ctrl K 检索的界面与纯逻辑在 `QuickSearch.tsx`、`quickSearchModel.ts`，项目封面与回退在 `ProjectThumb.tsx` |
| `features/<模块>/` | 业务模块：`chat` 对话、`workbench` 工作台、`scene-editor` 场景编辑器、`workflow` 工作流、`bots` 项目委托、成员和本机创作配方、`assets` 素材、`fx` 特效库、`reference` 参考片库、`project` 项目、`creation` 创作任务、`home` 首页、`settings` 设置、`harness` 引擎。模块根目录放页面组件，内部按 `components/`、`hooks/`、`model/`（纯逻辑与类型）、`services/`、`styles/` 分。子目录按职责命名，不按「从哪个页面拆出来」命名（例如工作台 hooks 分 `session/`、`submit/`、`stage/`、`modify-target/`、`review/`）；不是 hook 的普通函数放 `services/` 或 `model/`，样式统一放 `styles/` |
| `api/` | 后端接口客户端，一个文件对应后端一个模块；`contracts.ts` 是契约类型的统一入口，内容按领域拆在 `api/types/` |
| `shared/` | 跨模块复用：`ui/`（shadcn）、`hooks/`、`icons/`、`components/`、`navigation/`、`local-documents/`、`pick-mode/`、`lib/`、`vendor/` |
| `demo/` | 占位演示数据，见 `CLAUDE.md`「动手前必读」第 1 条 |
| `styles/` | 全局样式：token、品牌、图标、页面骨架 |
| `remotion/shims/`、`fx-original/` | Remotion 依赖替身；特效库原片快照（不参与类型检查） |

**依赖方向**：`features/` 可以引用 `api/`、`shared/` 和其他模块；`api/`、`shared/` 不引用 `features/`。只被一个模块用到的代码放进那个模块。

**样式引入顺序**：`index.css` 里各模块样式的引入顺序决定层叠，移动文件时只改路径、不调顺序。

### 分段控件与导航高亮

- 普通分段选择复用 `shared/ui/segmented-control.tsx`，通过 `orientation` 与 `fit` 控制方向和尺寸。自定义导航保留业务侧的选中语义、键盘和焦点管理，容器挂载 `shared/hooks/useSlidingIndicator.ts` 返回的 ref，直接子层放置 `aria-hidden` 的 `.fm-slide-thumb`。
- Hook 依据 ARIA、`data-active`、显式键或自定义选择器定位，在滚动内容坐标内测量。筛选、排序与折叠等可能只改变位置的输入传入 `deps`。容器及激活项的尺寸变化由 `ResizeObserver` 处理。`styles/sliding-indicator.css` 统一维护动效、减弱动效和三主题颜色，由 `index.css` 引入。
- `app/App.tsx` 在三个资源库分区间保留 `features/library/libraryTabHistory.ts` 上下文。`LibraryHeaderTabs` 可从上一页签衔接动画，离开资源库即清空记录。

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

### 工作台布局与时间线（2026-12-27）

工作台的左右分隔条共用 `shared/components/PanelDivider.tsx`，负责指针捕获、键盘和弹性反馈。`shared/lib/panelWidths.ts` 集中定义展开下限与画布保留宽度。`app/NavigationDivider.tsx` 保存导航偏好，其他页面保留拖动折叠。`useWorkbenchSplit` 只按窗口与容器余量限制对话宽度，手动偏好仅在当前工作台生效。

**右侧控制台（2026-12-29）**　`components/ConsoleChrome.tsx` 提供对话、编排、文件和版本四个入口。`model/workbenchConsole.ts` 把旧 `task`、`review` 入口映射到版本的执行日志。`components/console/WorkbenchConsole.tsx` 保持当前会话挂载，向子树提供 `features/chat/components/FilePreviewContext.ts`。对话内的文件标签、产物和改动文件共用这一入口。轮次导航在对话顶部，`RightPanelThread` 按请求和会话身份把检查点与相应结果配对。

- `console/CreatorSheet.tsx` 协调工作流、项目要求与 `ProjectCollaboration.tsx` 的 Bot 和环境区。顶栏和编排共用 `useProjectBots`、`ParallelCrewCheck` 与 `CrewPreflight`，项目要求和历史弹窗共用 `BriefDrawer.tsx` 中的 `KeepNotes`。文件与抓拍按项目相对路径引用，采用稿按全文或口播引用，均只追加到会话草稿。
- `console/ProjectFilesPanel.tsx` 和编排共用 `hooks/rightpanel/useProjectFiles.ts` 的文件读取逻辑。`model/projectFiles.ts` 负责清单匹配、分类和限量文本读取。离开预览时取消文本请求。
- `SceneVersionPanel.tsx` 承载当前工作稿、成片列表和 `console/RecordPanel.tsx`。封面进入视口后读取。`model/executionLog.ts` 合并制作任务、本项目 Bot 与非演示工作流运行。`features/workflow/hooks/useExtractProduction.ts` 统一制片线、编排与指定版本的工作流提炼入口。
- `console/console.css` 管理面板内容和对话空态，`styles/open-workbench/topbar-tabs.css` 按页签组实际宽度调整图标和文字。

`Workbench.tsx` 订阅本机文档同步并读取绑定与台账。`model/creatorSheet.ts` 核对项目和修订、选择当前步骤、过滤成果，`hooks/review/useWorkflowDecisions.ts` 只采用明确绑定的工作流。`features/workflow/Workflow.tsx` 的 `WorkflowLaunch` 可携带步骤定位信息，`SourceSkillWorkflowEditor.tsx` 再核对身份后展开详情。工作台与编辑器共用 `features/workflow/components/ArtifactPreview.tsx`。

`features/workbench/Workbench.tsx` 组合中央画面及右侧控制台，`hooks/useWorkbenchSplit.ts` 管理自适应宽度与手动偏好。`components/stage/WorkbenchMonitor.tsx` 决定当前视频和可用轨道，`MonitorTransport.tsx` 负责播放控制，`components/WorkbenchTimeline.tsx` 负责标尺、片带、轨道与选区。两者用 `model/timelineGroups.ts` 的同一主序列判定、片段边界与缺省帧率 `DEFAULT_TIMELINE_FPS`（30 fps，项目或清单未声明 fps 时兜底）。`components/console/WorkbenchConsole.tsx` 负责右栏切换和窄窗浮层。`hooks/review/useSceneRefresh.ts` 在提交渲染成功后重读当前场景并刷新版本列表，避免后续提交沿用旧版本号触发冲突。`components/timeline/TimelineHead.tsx` 组合播放控制、轨道工具与选区操作。`components/Filmstrip.tsx` 与 `components/timeline/TimelineRows.tsx` 通过 `hooks/useFilmstripFrames.ts` 顺序抽取成片帧，片带按 `timelineDisplay.ts` 计算的时间格布局，对话中的 `MessageFilmstrip.tsx` 共用抽帧组件。`hooks/useAudioPeaks.ts` 从成片解码并缓存混音的峰值与均方根，`components/timeline/AudioWaveform.tsx` 只绘制当前可见区间。单独音轨的清单只提供片段信息。工作台在顶层合并当前会话消息，`model/reviewCues.ts` 过滤带版本的引用并计算标尺上意见标签的避让。页头目录和标尺使用同一消息标识定位原话。消息预览通过 `features/chat/model/timecodeTokens.ts` 提取可定位区间。`rightpanel/FrameShortcut.tsx` 从监看器视频更新当前帧小图，实际引用仍经 `useFrameCapture` 写入目标快照。`model/timeRange.ts` 解析播控输入，`model/draftReferences.ts` 在草稿附件和工作台引用之间统一标识，删除参考素材时保留目标快照。
`features/workbench/Workbench.tsx` 组合中央画面及右侧控制台，`hooks/useWorkbenchSplit.ts` 管理自适应宽度与手动偏好。`components/stage/WorkbenchMonitor.tsx` 决定当前视频和可用轨道，`MonitorTransport.tsx` 负责播放控制，`components/WorkbenchTimeline.tsx` 负责标尺、片带、轨道与选区。两者用 `model/timelineGroups.ts` 的同一主序列判定、片段边界与缺省帧率 `DEFAULT_TIMELINE_FPS`（30 fps，项目或清单未声明 fps 时兜底）。`components/console/WorkbenchConsole.tsx` 负责右栏切换和窄窗浮层。`hooks/review/useSceneRefresh.ts` 在提交渲染成功后重读当前场景并刷新版本列表，避免后续提交沿用旧版本号触发冲突。`components/timeline/TimelineHead.tsx` 组合播放控制、轨道工具与选区操作。`components/Filmstrip.tsx` 与 `components/timeline/TimelineRows.tsx` 通过 `hooks/useFilmstripFrames.ts` 顺序抽取成片帧，片带按 `timelineDisplay.ts` 计算的时间格布局，对话中的 `MessageFilmstrip.tsx` 共用抽帧组件。`hooks/useAudioPeaks.ts` 从成片解码并缓存混音的峰值与均方根，`components/timeline/AudioWaveform.tsx` 只绘制当前可见区间。单独音轨的清单只提供片段信息。`TimelineRows.tsx` 按类别显示片段和折叠分布，其中 `SoundRibbon` 是固定周期的类型纹样，不读取素材文件或使用混音采样。工作台在顶层合并当前会话消息，`model/reviewCues.ts` 过滤带版本的引用并计算标尺上意见标签的避让。页头目录和标尺使用同一消息标识定位原话。消息预览通过 `features/chat/model/timecodeTokens.ts` 提取可定位区间。`rightpanel/FrameShortcut.tsx` 从监看器视频更新当前帧小图，实际引用仍经 `useFrameCapture` 写入目标快照。`model/timeRange.ts` 解析播控输入，`model/draftReferences.ts` 在草稿附件和工作台引用之间统一标识，删除参考素材时保留目标快照。

`components/timeline/TimelineLocator.tsx` 展示播放头处的候选片段和时间输入，分别复用 `model/timelineGroups.ts` 与 `model/timeRange.ts`。定位回到 `WorkbenchTimeline` 的片段或选区状态。工具放在 `TimelineHead`，批注展开后才浮出输入框。选区和对话引用统一使用 `shared/lib/time.ts` 的 `formatSelectionRange`。实时预览使用 `model/nativeTimelineIdentity.ts` 核对上次出片能否用作缩略帧。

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
