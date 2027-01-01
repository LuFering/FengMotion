# 项目进度

## 2027-01-01 · 固化「严禁新增约束/硬编码/分流」最高红线并去重 `env_*` 重复注入 Bug

- **源码已改**：
  - `AGENTS.md` 顶部新增 `## 0. 最高红线（严禁触碰）`：严禁以新增超时硬切、次数/预算配额、返回截断、正则意图判定、关键词强推、强制门禁或分流优化 AI 行为；优化只做减法。
  - **修复 `env_*` 工具指令被重复注入 3 遍的 Bug**（`CreateAgentRunner.java` 删除重复的 `envAccess` 拼接；`BotToolAdapter.java` 在 `EnvironmentTools` + 原生工具模式下设 `protocol=""` 并取消受限 JSON 校验，改为仅由 `NativeHarnesses` 单次注入，非原生路径保持单次兜底）。
  - **中性化 `DRAFT_WORKFLOW_NOTE` 与续轮草稿注**（`ProjectCreationService.java`、`SourceDraftService.java`、`CreationReferenceService.java`、`CreateAgentRunner.java`）：去除诱导模型硬写代码/落盘的措辞，改为「讨论或制定方案时直接回复即可」，并保留旧前缀兼容脱壳。
- **已通过**　9 个定向后端测试类 **87/87 通过**（0 失败 / 0 跳过）；`node scripts/verify-docs-sync.mjs --working-tree` 通过（源码 5 项，同步文档 3 项）。
- **未执行**　未重启或替换运行中的桌面端与 `8090` 服务，未提交/推送。

## 2027-01-01 · 收口 4 处 Harness 与前端提交链路残留隐患（纯减法改造）

- **源码已改**：
  - **补齐脱壳标记**：`CreationReferenceService.searchQuery` 与 `CreateAgentRunner.userWords` 补充截断 `## 默认工作流`、`## 技能接入` 与直写工作区提示，避免系统包装混入查询词。
  - **移除首轮自动外围语义检索塞词与分流**：`CreateAgentRunner` 统一调用 `references.ensureTool(projectRoot)` 准备按需检索工具 `.fengmotion/tools/library.mjs`，不再自动调用 `resolveCandidates` 往首轮指令塞入候选卡片（保留 `CreationReferenceService.resolveCandidates` 供按需调用与单测）。
  - **精简 `AGENTS.md` 至 `v42`**：`ProjectDirectoryService.remotionGuide` 移除 `sketches` 命令块、15 个硬编码 `@fengmotion/kit` 组件/工艺名枚举与 `lemo:*` 点名，压缩检索与三库接口说明（保留环境变量地址与 `--data-urlencode` 安全示例）。
  - **环境提示词去工程造词 + 统一前端提交链路**：`ProjectEnvironmentService.buildPromptBrief` 替换为平实表述（`项目关联参考资料`、`参考文件`、`可用图片/品牌素材`、`界面实拍截图与结构`）；`useRealModify.ts` 删除旧的 `submitSceneModify` 双分支并移除无引用的 `submitSceneModify.ts`，统一走 `submitFilmCorrection`（未初始化时自动调用 `workflowContext.init`）。
- **已通过**　后端 8 个定向测试类 **79/79 通过**（0 失败 / 0 跳过）；前端 `npx tsc -b`、`npm run lint`（1,128 文件 0 警告 0 错误）、`npm run build`、5 套定向单测 **66/66 通过**（0 失败 / 0 跳过）。
- **未执行**　未重启或替换本地 `8090` 服务及桌面端安装；未执行真实端到端出片与浏览器截图验收。

## 2027-01-01 · 移除 4 套垂类内置技能包，仅保留「内置通用工作流（workflow v0.1.2）」

- **源码已改**：
  - 删除 `backend/src/main/builtin-skills/` 下的 `fm-cinema-3d`、`fm-music-video`、`fm-promo-video`、`fm-talking-video`（含对应许可文件），仅保留 `fm-prompt-first`（`内置通用工作流` / `workflow v0.1.2`）。
  - 同步更新 `BuiltinSkills.java` 注释、`desktop/scripts/prepare-backend-resources.mjs` 内置技能检查列表（`['fm-prompt-first']`）、`BuiltinSkillsTest.java` 断言及 `frontend/docs/contracts/skills.md` §9.1。
- **已通过**　`node --check desktop/scripts/prepare-backend-resources.mjs`；`mvn clean test` 定向 6 类 **65/65 通过**（确认 `内置技能：1 个 [fm-prompt-first]`）；`mvn -o -B -DskipTests package` 成功且 `fengmotion-server-0.2.3.jar`（42,142,374 bytes）内 `BOOT-INF/classes/builtin-skills/` 仅含 `fm-prompt-first` 的 3 个文件。
- **未执行**　未提交/推送本轮删除改动，未替换运行中的 `8090` 服务或本机桌面安装。

## 2027-01-01 · 封装 `fm-prompt-first` 为「内置通用工作流（workflow v0.1.2）」并打通全链路

- **源码已改**：
  - **正式封装 `workflow v0.1.2`**：`backend/src/main/builtin-skills/fm-prompt-first/SKILL.md` 更名为「内置通用工作流」（`workflow v0.1.2 · Prompt-first 导演闭环`），吸收 15s 同题对照实测结论补入两条正面创作启发（复杂场景可离线生成分层底图再由 Remotion 实时合成、截帧看图保持足够分辨率）；`frontend/workflow-v0.1.1` 重命名为 `frontend/workflow-v0.1.2`（`docs/archive/workflow-v0.1.1-structured/` 保留历史原名）。
  - **前后端与桌面打包全链路联通**：`SkillBrief` 默认提示同步为 `workflow v0.1.2`；`WorkflowToolRunner`、`application.yml`、`desktop/electron/backend.ts`、`desktop/electron-builder.config.mjs`、`desktop/scripts/prepare-backend-resources.mjs`、`desktop/AGENTS.md` 与 `demoRun.ts` 全部升级为 `workflow-v0.1.2`（运行时兼容回退旧 `workflow-v0.1.1`）；前端 `skillChoice.ts` 在清单含 `fm-prompt-first` 且无沿用记录时显示 `默认：内置通用工作流`（不再误显示为「不用技能」），请求仍不带 `skill` 字段以对齐后端 `Mode.DEFAULT`。
  - **清理遗留边角与旧测试断言**：`SourceDraftService` 在 `direct` 模式下仅对外部技能/步骤工作流输出 `mv/`、`character-sheet.png` 等目录说明；同步更新 `CreateInstructionSkillGuideTest`、`ProjectDraftCreationTest`、`ProjectDraftScopeTest`、`ProjectPresetApiTest`、`WorkflowAuxiliaryRetrievalTest` 5 个遗留旧断言（均对应先前已删除的旧行为）。
- **已通过**　`node --check`（`init-project.mjs`、`prepare-backend-resources.mjs`）；后端全量 Maven **1,506/1,506**（0 失败 / 0 错误 / 4 跳过）、后端 Node 桥接测试 **124 项**（119 通过 / 0 失败 / 5 跳过）、`mvn -o -B -DskipTests package` 成功且 `fengmotion-server-0.2.3.jar`（42,170,419 bytes）含全部 5 套内置技能；前端 `npx tsc -b`、`npm run lint`（1,129 文件 0 警告 0 错误）、`npm run build`、7 套定向单测 **68/68 通过**；桌面壳 `npm run build:shell` 通过。
- **未执行**　未更新运行中的 `8090` 服务或本机桌面安装；未执行真实桌面 UI / 浏览器 E2E 验收与前端全量单测。

## 2027-01-01 · 修复 `AGENTS.md` v41 路径泄露与严格控制变量 3 组同题实测

- **源码已改**：
  - `ProjectDirectoryService.java` 升级 `AGENTS.md` 至 **`v41`**：移除静态指引中无条件写死的 `.fengmotion/skills/fm-prompt-first/SKILL.md`，改为仅由 `SkillBrief.instructionBlock()` 在实际挂载时动态注入，彻底避免 `skill="none"` 时模型跨目录搜仓库读到未挂载技能。
  - 更新 `AgentGuideTest`（断言通用指引不含 `fm-prompt-first`）与 `AgentGuideRuntimeTest`（期望 `v41`）。
- **已通过**　4 个后端测试类 **48/48 通过**，JAR 已重建；隔离 `18095`（`codex-fm` / `.codex-fm`）使用**逐字完全相同的 15s 开放创意输入**完成 3 组真实出片（`18095` 已关闭释放，`8090` 未触碰）：
  - **`t1-ctrl-none`（严格干净裸跑对照，`skill="none"`）**：`AGENTS.md` / rollout 中 `fm-prompt-first` 命中 **0 次**（绝对纯净）；总耗时 `160.7s`（Agent `111.1s` + 渲染 `49.6s`）、8 tools、1 轮自检、2 `image_url`、136,912 tokens、4 个 `src/` 文件、25.1 MB。4 镜结构较平（`8.7s`/`11.4s` 重复地球），结尾手机顶部被裁切出画框。
  - **`t2-default-run1`（`fm-prompt-first` 样本 1）**：命中 `mode=default` 并读取 `SKILL.md` + `visual-encoding.ts`；总耗时 **`150.4s`**（Agent `101.7s` + 渲染 `48.7s`）、6 tools、1 轮自检、2 `image_url`、**118,092 tokens**、4 个 `src/` 文件、15.8 MB、0 份多余文档。比对照组更快更省，多出光纤微距特写、`22:17→06:17` 时差呼应且构图完整无裁切。
  - **`t3-default-run2`（`fm-prompt-first` 样本 2）**：命中 `mode=default` 并读取 `SKILL.md` + `visual-encoding.ts`；总耗时 `769.5s`（Agent `683.3s` + 渲染 `86.2s`）、33 tools、**5 轮自检**、26 `image_url`、1,169,828 tokens、8 个 `src/` 文件、55.5 MB、0 份多余文档。先搭海底段再补两端手机、光纤微距、写实地球与衔接修正，画面达到明显电影级质感（木桌金属手机 + 丁达尔海水鲸鱼 + 紫青交织光纤 + 云层地球 + 昼夜首尾呼应）。
- **结论边界**　同题下默认工作流两组（`t2`/`t3`）镜头结构与成片完成度均优于干净对照组 `t1`，且零多余文档；但单次运行模型投入轮次仍存在随机方差（`t2` 1 轮 vs `t3` 5 轮）。未更新本机桌面安装或运行中的 8090 服务。

## 2027-01-01 · `fm-prompt-first` 隐形约束审计、二次精简与 `codex-fm` 真实对照实测

- **源码已改**：
  - **精简 `SkillBrief.instructionBlock()`**：`Mode.DEFAULT` 不再套用给外部导入技能准备的三列表格与目录/原生页面套话，改为 2 行轻量提示（仅提示默认参考 `.fengmotion/skills/fm-prompt-first/SKILL.md` 且非硬门禁、简单短片无需补写规划文档）。
  - **精简 `backend/src/main/builtin-skills/fm-prompt-first/SKILL.md`**：移除与 `AGENTS.md` 重复的禁令表、移除 `≤ 15 秒` / `≥ 20 秒` 切分阈值与 `2–4 个视觉假设` 数量配额、移除强迫返工措辞，压至约 50 行纯创作方法。
- **已通过**　`BuiltinSkillsTest`、`SkillBriefTest`、`SourceDraftServiceTest` **33/33 通过**；`mvn -o -B -DskipTests package` 已重打 `fengmotion-server-0.2.3.jar`；使用正确的 `codex-fm` / `.codex-fm` 在隔离 `18095` 完成全部 3 组真实端到端出片（`18095` 已关闭释放，`8090` 未触碰）：
  - `exp1-r3-default`（10s 明确开场片，`mode=default`）：总耗时 `110.6s`（Agent `71.6s` + 渲染 `39.0s`）、4 tools、80,800 tokens（较 R3 基线 88,225 tokens **-8.4%**）、prompt 906 字（+47 字）、零多余规划文档，已出片 `1920×1080` / 30fps / 10s。
  - `exp2a-cable-none`（15s 开放短片，`skill="none"`）：总耗时 `689.7s`（Agent `588.9s` + 渲染 `100.8s`）、35 tools、34 `image_url` 输出、5 轮 `qa/passes`、1,269,505 tokens，已出片 `1920×1080` / 30fps / 15s（46.5 MB）。**实测发现缺陷**：因 `AGENTS.md` v40 无条件引用 `.fengmotion/skills/fm-prompt-first/SKILL.md`，即使显式 `skill="none"` 仍触发 Agent 跨目录 `find` 搜索并读到了仓库里的 `SKILL.md`（污染了对照组）。
  - `exp2b-cable-default`（15s 开放短片，`mode=default`）：总耗时 `341.0s`（Agent `288.6s` + 渲染 `52.4s`，**-50.6%**）、16 tools、8 `image_url` 输出、3 轮 `qa/passes`、391,057 tokens（**-69.2%**），已出片 `1920×1080` / 30fps / 15s（28.9 MB）。抽帧对照显示：叙事清晰完整，但视觉细节密度（剪影鲸鱼、无手部、无光纤截面特写、天际线锯齿）低于投入 3 倍 tokens 与 5 轮精修的 `exp2a`。
- **待修 / 未执行**　待修复 `AGENTS.md` 在 `skill="none"` 场景下无条件引用未挂载的 `fm-prompt-first/SKILL.md` 路径问题，并在彻底干净的对照组上重测；未更新本机桌面安装或运行中的 8090 服务。

## 2027-01-01 · workflow-v0.1.1 按形式 B 收口为默认内置技能 `fm-prompt-first`

- **源码已改**：
  - **新增默认内置工作流**：创建 `backend/src/main/builtin-skills/fm-prompt-first/`（`SKILL.md`、`templates/visual-encoding.ts`、`LICENSE-fengmotion-prompt-first.txt`），精炼提纯 Prompt-first 导演闭环（视觉命题、先编码再渲染、按需工作稿、截帧自检与 Finishing Pass），随 JAR 分发并在工作流页可见、可开关。
  - **默认启用但可无感覆盖**：`BuiltinSkills` 新增 `DEFAULT_WORKFLOW_DIR = "fm-prompt-first"`；`SkillBrief.Mode` 新增 `DEFAULT`，无沿用记录且未选外部/垂类技能时自动挂载 `fm-prompt-first`，`settle()` 返回 `mode="default"` 且不写 `.fengmotion/skill-choice.json`（停用或显式选 `none`/其他技能时立即让位）。
  - **归档 Structured 7 阶段与精简底座**：将未接入运行时的 `animation/`、`capabilities/`、`director/`、`execution/`、`gates/`、`intent/`、`reference/`、`prompt-first/{examples,prompts}/`、设计文档与死校验脚本 `git mv` 归档至 `docs/archive/workflow-v0.1.1-structured/`；`frontend/workflow-v0.1.1/` 仅保留上下文底座 `init-project.mjs`（不再初始化空 `lookdev-brief.md` / `film-plan.md` / `quality-bar.md`）与兼容旧项目模板比对所需的 `templates/`。
  - **修复路径、指引与打包校验**：修正 `application.yml` 中 `fengmotion.workflow.dir` 默认值为 `frontend/workflow-v0.1.1`；升级 `AGENTS.md` 至 `v40` 并移除 `validate-shot-plan.mjs` 死引用；`prepare-backend-resources.mjs` 内置技能校验更新为 5 套（含 `fm-prompt-first`）；前端补齐 `skill.mode = 'default'` 类型与「默认工作流」标签。
  - **决策与契约同步**：新增 [docs/decisions/2027-01-01-workflow收口为默认内置技能.md](docs/decisions/2027-01-01-workflow收口为默认内置技能.md) 并更新 `docs/decisions/README.md`、`frontend/docs/contracts/skills.md`。
- **已通过**　`node --check`（`init-project.mjs`、`prepare-backend-resources.mjs`）；后端 10 个定向测试类 **125/125 通过**（修正 `AgentGuideRuntimeTest` 中 `v39`→`v40` 断言后重跑 16/16 通过）；`mvn -o -B -DskipTests package` 成功且 `fengmotion-server-0.2.3.jar`（42,171,656 bytes）含全部 7 项内置技能校验文件；前端 `npx tsc -b`、`npm run lint`（1,129 文件 0 警告 0 错误）、3 套定向单测 **22/22 通过**。
- **未执行**　未更新本机桌面安装或运行中的 8090 服务；未执行带真实在线模型的 `fm-prompt-first` A/B 出片对照实测、前端/后端全量测试。

## 2027-01-01 · 第三轮收口清理（实测底片复盘：清检索说教、v39 指引、放宽选区与截帧硬拦截）

- **源码已改**：
  - **清空无命中检索说教**：`CreationReferenceService` 在 `SERVICE_FAILED` / `INDEX_NOT_READY` / `SUCCESS_NO_MATCH` / `DEGRADED_LITERAL_NO_MATCH` 时直接返回空串（`retrieval-log.md` 照常记录），有命中时精简为 1 行参考说明。
  - **升级 `AGENTS.md` 至 `v39` 并消除重复/串台提示**：`ProjectDirectoryService` 删除已删章节死引用（`真实层约束见「真实多轨与改稿」`）与硬编码项目 profile 名（`music-mv|wallstreet-seek|guizang`），精简出片说明；`SourceDraftService` 在通用项目中不再混入 `mv/`、`character-sheet.png` 等外部技能目录话术，删除 `p5.brush` / `平涂加噪点` 特定案例词及重复的整片渲染禁令；`CreateAgentRunner.buildInstruction()` 消除与 `AGENTS.md` 重复的禁渲染条款。
  - **放宽截帧目录与精确选区硬拦截**：`backend/remotion/render-project.mjs` 保留 `checkInside` 路径防穿越与禁整片 MP4 边界，移除 `args.project === process.cwd()` 强锁，支持 `--frame` 单帧自检并按 `projectDir` 解析相对 `out-dir`；`SourceTargetService` 取消字符级前缀/后缀越界硬拒（`source_target_out_of_scope`），改为对全部修改/新增 JSX/TSX 做路径与语法校验后原子写回，允许同文件补充 `import` 或辅助代码。
- **已通过**　`node --check backend/remotion/render-project.mjs`；后端 483 个主源文件 + 253 个测试源文件编译通过，10 个目标测试类合计 **106/106 通过**（首轮 103 通过、修正 `AgentGuideTest` 与 `SourceTargetServiceTest` 2 处测试断言/基线复位后重跑 3 类 40/40 通过，含 `CreationJobsTest` 9/9）。
- **未执行**　未重打包含第三轮改动的后端 JAR 或更新本机桌面安装。

## 2027-01-01 · 第二轮深度清理（删除残留硬编码正则、关键词路由、截帧次数锁与前端续改锁）

- **源码已改**：
  - **删除正则需求核对引擎与主链路隐式检查**：提取轻量 `FilmMeta`（替换 `RequirementChecks.Meta`），彻底删除 `RequirementChecks.java`（757 行）、`RequirementChecksTest.java`；`SourceDraftService` 与 `ProjectCreationService` 解耦全部隐式需求核对、`RenderCheck` 阻断、`FrameAudit` 黑屏/空镜启发检查与字幕截帧唠叨，移除 `CreateAgentRunner.AgentOutcome` / `CreateOutcome` / `CreationJobs` 的 `checks` 字段；`FrameAudit.java` 删除 `WANTS_BLACK` / `BLACK_REQUEST` / `BLACK_OBJECTION` 等中文正则，仅保留显式 `@bot` 任务所需的帧测量工具。
  - **删除关键词推荐与人工截帧次数锁**：彻底删除 `SkillRecommender.java`、`RecommenderN9Test.java`、`StillsBudget.java`、`StillsBudgetController.java`、`StillsBudgetTest.java`、`backend/remotion/stills-budget.mjs`、`backend/src/test/stills-budget.test.mjs`；`render-project.mjs` 保留 `resolveProjectRoot` 与 `checkInside` 路径安全边界，移除 `consumeStillsBudget` 次数拦截；`SkillBrief` 移除推荐字段与推荐提示块。
  - **清理残留正则分流与保姆样板句**：`ProjectCreationService` 删除 `ACKNOWLEDGEMENT` 中文正则（`isRealCorrection` 仅过滤空与 `[form answers`），精简 `DRAFT_WORKFLOW_NOTE`；`CreationReferenceService` 删除 `NARRATIVE_OR_MV_QUERY` / `PROMO_OR_DATA_QUERY` / `EXCLUDED_STYLE` 过滤；`UserWords` 删除 `KEEP_DURATION` 正则与片长威胁句（保留 `withoutLoopback` 与 UI 拼装 JSON 剥离）；`DirectionContext` 删除 `answered()` 并精简 `uploadNote()`；`SourceTargetService` 删除单/多目标残留的多轨样板句；`SourceDraftService` 精简 `ASK_INSTRUCTION`。
  - **移除前端续改锁死门槛与排除风格协议**：全量删除 `continuationScopeMode`、`adjustPendingConfirm`、`missing_target` 拦截态与 `TargetSummaryPill` 的 `confirmRemoveGlobal` 二次确认；`StyleReferences` 改为纯参考展示，不再向输入框注入 `本轮排除风格：[key]` 伪协议文本。
- **已通过**　后端 253 个测试源文件编译通过，20 个目标测试类全数通过（首轮 18 类中 114 项通过、修正 2 处旧断言后重跑 `SourceDraftServiceTest` 16/16 与 `SourceTargetServiceTest` 16/16 通过，合计 146 通过 / 0 失败 / 0 跳过）；前端 `npx tsc -b`、`npm run lint`（1,142 文件 0 警告 0 错误）、7 套定向单测（129 通过 / 0 失败 / 0 跳过）。
- **未执行**　未重打后端 JAR 或更新本机桌面安装，未执行真实在线模型端到端创作实测、后端/前端全量测试。

## 2027-01-01 · 第一轮 Harness 治理（去硬编码意图路由、去冗余约束与修复实拍图/日志）

- **源码已改**：
  - **清除硬编码意图路由与隐式模式切换**：`CreateRequest` 移除 `PLAN_FIRST` 正则、`requestsPlan()` 与 `inheritPlanOnly()`，`askOnly()` 仅认显式 `outputMode="ask"` 或 `permissionMode="plan"`；`CreationJobs` 移除 `shouldInheritPlan()` 与插话正则拦截，不再暗中将 `[form answers ...]` 切回只读 `plan`；`ProjectCreationService` 移除 `creationPace` / `firstTurnNote()` 隐式节奏分流及重复多轨保留套话；`SourceDraftService` 停用运行时 `SkillBrief.recommend` 关键词强推技能并删除 `MULTITRACK_DRAFT_RULES`；`CreateAgentRunner` 删除 `MULTITRACK_RULES` 与硬编码首轮两题提醒，松绑普通 `buildInstruction()` 允许模型自然响应方案讨论。
  - **清除工作台默认子 Bot 注入**：`frontend/src/features/workbench/services/submitFilmCorrection.ts` 移除 `draftOnly` 默认附带的 `botDispatch: true`（显式 `@成员` 仍直走 `/projects/{id}/bot-tasks`）。
  - **精简 `AGENTS.md`（v38）与环境摘要**：`ProjectDirectoryService` 升级为 `v38`，删除“超过 60 秒问两题 / 2–3 分钟接幕 / 强迫 Lookdev / 0.2s–0.4s 动作条 / 零碎多轨拆层”微管理指令，保留工具入口、组件库与平台边界；`ProjectEnvironmentService.buildPromptBrief()` 去掉预灌的设计 Token 列表与 `env-live-capture.mjs` 提示行。
  - **修复实拍图 403 与日志盲盒**：`ProjectEnvironmentService.captureImage()` 改按项目索引记录校验并使用 `ManagedPaths.child()`（兼容祖先符号链接、保留内部软链拦截）；`RequestTraceFilter` 补记 4xx/5xx 请求的 `path`。
  - **同步精简指导书**：`docs/产品体验与创作质量指导书.md` 瘦身为 90 行精简铁律并更新根 `AGENTS.md` 引用。
- **已通过**　后端隔离定向 Maven 103 项（103 通过 / 0 失败 / 0 跳过）；前端 `npx tsc -b`、`npm run lint`（1,142 文件 0 警告 0 错误）、定向单测 `tests/real-modify.test.mjs` + `tests/system-persistence.test.mjs`（31 通过 / 0 失败）。
- **未执行**　未重打后端 JAR 或更新本机桌面安装，未执行真实在线模型端到端创作实测与前端全量单测。

## 2026-12-31 · 五组修复与特性分支集成合入 `main`

- **已合入**　按序 `--no-ff` 合入全部 5 组分支（覆盖 7 条远端/本地分支），并保持 `main` 上 `0.2.3` 版本号、`UpdateDialog`/桌面更新器、README 徽章与《产品体验与创作质量指导书》不变：
  1. `fix/codex-warm-pool-session-eviction`（`b2e4124c`）
  2. `fix/managed-paths-ancestor-symlink`（`c6465ef1`）
  3. `origin/feat/creative-review-delivery`（`a324173d`，含 `origin/feat/creation-quality-recovery` `63f54151`）
  4. `origin/feat/creation-unblock-and-visibility`（`8f40f253`，跳过本地重复友链提交 `1056db23`）
  5. `origin/feat/bot-harness-unbinding`（`5321dcc5`，含 `origin/feat/env-source-library-pilot` `3ee1846f`）
- **冲突处理**　全部源码文件均自动合并且复核保留双方逻辑（`NativeHarnesses.java` 同时保留热进程驱逐、413 `payloadTooLarge`/`oversized`、`runToolOnly`/`runIsolated` 与 `0.2.3` 客户端版本；`CreationJobs` / `CreationProgressFrames` / `SourceDraftService` / `BotEvents` / `BotTurn` / `App.tsx` / `DynamicIsland.tsx` 关键分支均完整保留）；文档冲突（`CHANGELOG.md`、`PROGRESS.md`、`backend/docs/当前实现状态.md`、`frontend/docs/dev/开发进度.md`、`backend/ARCHITECTURE.md`、`backend/SYSTEM_MAP.md`、`backend/docs/README.md`、`frontend/ARCHITECTURE.md`、`frontend/docs/contracts/agent.md`）按保留双方新增条目合并。
- **已通过**　`node scripts/verify-docs-sync.mjs`；桌面壳 `npm run build:shell` 与脚本测试 47 项（46 通过 / 0 失败 / 1 跳过）；前端 `npx tsc -b`、`npm run lint`（1,142 文件 0 警告 0 错误）、`npm run build` 及全量单测 1,402 项（1,390 通过 / 0 失败 / 12 跳过）；后端 Node 桥接测试 132 项（127 通过 / 0 失败 / 5 跳过）；后端隔离 Maven 定向 68 项（68 通过 / 0 失败 / 0 跳过）、全量 1,566 项（1,562 通过 / 0 失败 / 4 跳过）与 `-DskipTests package`（产出 `fengmotion-server-0.2.3.jar`）。
- **未执行**　未推送远端、未更新本机桌面安装、未连接真实在线付费模型或运行浏览器/跨平台安装包实机验收。

## 2026-12-31 · 修复 Codex 热进程池跨权限续接会话自锁

- **源码已改**　修复 `backend/src/main/java/com/fengmotion/server/harness/client/NativeHarnesses.java`：新增 `evictCodexThread()` 与 `evictClaudeSession()`，在 `runDetailed()` 及 `compactSession()` 查池未精确命中时，主动驱逐并关闭仍持有同一 `threadId` / `sessionId` 的旧热进程（等待退出释放会话锁），解决同对话从只读 Plan 切到写入执行、或切换工作目录/模型/推理强度时 `codex app-server` 自锁报 `ACTIVE_WRITER` 的问题。新增 `NativeHarnessesTest#codexEvictsWarmProcessWhenResumingAcrossPermissionAndCwd`（基于 `fcntl.flock` 模拟独占写锁）覆盖回归。
- **已通过**　后端隔离 Maven 定向回归 24 项（`ModuleLayoutTest` 2、`NativeHarnessesTest` 22）。

## 2026-12-31 · 修复受管路径校验误杀祖先符号链接

- **源码已改**　修复 `backend/src/main/java/com/fengmotion/server/common/ManagedPaths.java`：移除对 `base.toRealPath(LinkOption.NOFOLLOW_LINKS)` 与 `base.toRealPath()` 相等的过度校验，保留对锚点目录自身（`Files.isDirectory(base, LinkOption.NOFOLLOW_LINKS)`）及所有内部子路径的符号链接与越界拦截，兼容上层挂载目录经过符号链接的工作区；新增 `ManagedPathsTest` 覆盖祖先软链与快照保存、锚点软链、内部软链及路径越界。
- **已通过**　后端隔离 Maven 定向回归 22 项（`ArtifactLifecycleTest` 3、`ProjectSceneSnapshotTest` 13、`ModuleLayoutTest` 2、`ManagedPathsTest` 4）与 `mvn -DskipTests package`（产出 `fengmotion-server-0.2.3.jar`）。

## 2026-12-31 · 局部试片、续做和成片保存

- **已查验**　项目可选用 `review.mjs` 生成局部试片、动作联系表、音量数据和排版样张，也可在独立副本里试做。编译诊断可列出实际导出名。创作、出片均不依赖这些工具。
- **已查验**　「我的创作」首页已恢复至 `63f54151` 的布局和交互，保留项目菜单的缓存清理入口。工作台在制作和刷新期间尽量保留画面，支持跨会话整理续做草稿、两版画面差异定位与切换试听。桌面端可从任务提醒回到会话，并按[成片保存决策](docs/decisions/2026-12-31-桌面成片保存.md)回报保存结果。
- **已通过**　隔离 Maven 定向回归、Node 自检、JAR、桌面和前端构建、三主题浏览器联调。详见[渲染核验](backend/docs/audits/2026-12-31-局部试片.md)及[前端验证](frontend/docs/dev/开发进度.md)。
- **未执行**　安装、公开发布及真实用户项目验证。参考视频分析与特效库暂缓。

## 2026-12-31 · 创作自检、失败恢复与出片

- **已查验**　自检复用浏览器生成轻量 JPEG 和带帧号、秒数的联系表，保留原尺寸和 PNG 参数。精简默认能力库教学，保留检索工具。请求体超限按实际改动保稿，聊天支持压缩成功后续做。工作台显示上游重连。
- **已查验**　[完整预渲染复用](docs/decisions/2026-12-31-预渲染成片复用.md)沿用正式版本提交。项目菜单可清理历史截帧和过期预览，已删除项目终止订阅和轮询。修正出片后再编辑的工作状态，实时预览记录最近一次编译失败。
- **已查验**　桌面端默认开启失焦或最小化时的任务通知，可关闭并从通知回到对应项目。浏览器端保留原网页通知偏好。
- **已通过**　隔离定向 Maven 182 项、JAR 打包、后端 Node 123 项及另行启用的 4 项视频回归、前端类型检查、lint、构建与 1,409 项 Node 测试、桌面壳构建和 46 项脚本测试。三主题 Chromium 交互已通过，截图已查验。详见[后端核验](backend/docs/audits/2026-12-31-创作恢复与预渲染.md)和[前端进度](frontend/docs/dev/开发进度.md)。
- **未执行**　未接入真实用户项目或付费上游，未执行跨平台系统通知实机验收、安装、部署和发布。

## 2026-12-31 · 创作提示减法、取消态分离、过程透明化与实拍工具增强

- **源码已改**（分支 `feat/creation-unblock-and-visibility`）：
  - **减法与自然对话**：`ProjectCreationService.firstTurnNote("direct", ...)` 不再追加抢跑催促首版的指令；`SourceDraftService.buildResumeTurnPrompt()` 移除续轮重复灌输的多轨长段；`BotTurn.instructions()` 软化为仅在用户 `@成员` 或已有工程确需专员时派单，避免空项目首轮误派修复类成员；`CreateRequest.inheritPlanOnly()` + `CreationJobs.shouldInheritPlan()` 在上一轮只读规划停在 `awaiting_info` 时，让 `[form answers ...]` 自动继承 `plan` 只读模式。
  - **取消态与失败态分离**：`CreationTaskStore` 新增 `updateCancelled()`，`ProjectCreationService` 手动停止时同步写入 `cancelled` 状态与任务记录，`CreationJobs.markCancelled()` 补充 `errorCode=cancelled` 及基于 `src/`/`public/` 是否存在文件的 `draftKept=true`，前端自动展示「继续这一轮」且不再将项目标红为失败。
  - **过程透明化**：`CreationProgressFrames` 新增扫描 `qa/` 根目录过程图（排除裸 `frame-xxxxx.*` 以保留既有契约）与 `public/{art,sketches,stills,captures}/` 素材图（均严格拒绝软链）；`MonitorVisual.tsx` 与 `stage-card.css` 在已有实时画面且任务运行中时，于画面下方展示紧凑的 `.fw-mon-live-progress` 状态条（最新阶段自述 + 最多 4 张最近缩略图）。
  - **可选高分实拍工具**：`backend/remotion/env-live-capture.mjs` 修复桌面安装目录查找路径，新增 `--scale 1..2`（2× HiDPI 抓拍）与可选 `--record-video <out.mp4>` / `--out-events <events.json>` 连续录屏模式及 `recordPlan()`（支持 `type` 步骤），`ProjectEnvironmentService.buildPromptBrief()` 补充一行可选提示。
- **已通过**　后端 `env-live-capture.test.mjs` 6/6、`CreationProgressFramesTest` 12/12 及此前定向套件（`ProjectQueryServiceWorkStateTest` 3、`BotTurnTest` 10、`SourceDraftServiceTest`、`CreationJobsTest` 9、`BotCrewTest` 16、`ModuleLayoutTest` 2）；前端 `tsc -b`、`oxlint`（1,134 文件 0 警告 0 错误）、`vite build`、单测 1,406 项（1,394 通过 / 0 失败 / 12 跳过）；已用 `env-live-capture.mjs` 实拍核对 `light / dark / tactile` 三主题进展条样式。

## 2026-12-31 · 修复直装桌面端更新器误判 `v0.0`

- **源码已改**　`desktop/electron/updater.ts` 新增 `resolveCurrentVersion()`：非打包态或 `app.getVersion()` 返回 `0.0` / `0.0.0` 时（Electron 单文件启动 `electron app/main.cjs` 的行为），按 `app/package.json` → `desktop/package.json` 顺序回退读取真实版本号；同步在 `desktop/scripts/install-desktop.mjs` 与 `deploy-desktop.mjs` 中自动写入最小 `app/package.json`，并在 `preferences.test.mjs` 新增回归单测。
- **已同步**　已重编译 `desktop/electron/build/*.cjs` 并原子覆盖至本机 `~/.local/opt/fengmotion-desktop-v0.2.0/app/`（`package.json` 保持 `0.2.3`）。

## 2026-12-31 · v0.2.3 封版与多平台打包发布

- **源码已改**　统一 `frontend/package.json`、`desktop/package.json` 及对应 lockfile、`backend/pom.xml`、`NativeHarnesses` 握手 `clientInfo.version` 与 `backend/DEVELOPMENT.md` 示例 JAR 名至 `0.2.3`；封版 `CHANGELOG.md` 的 `0.2.3 · 2026-12-31` 章节，同步 `ROADMAP.md`、`README.md`、`README.en.md` 与 `docs/index.html` 的发布标签与下载链接（保留 `screenshots/v0.2.2/` 历史截图目录路径不变）。
- **待验证**　前端/桌面壳/后端构建与测试、文档同步门禁，以及推送 `v0.2.3` 标签触发 GitHub Actions 三平台 Release 打包产物核验。

## 2026-12-30 · 桌面端自动检查更新与跨平台更新通道

- **源码已改**　桌面壳新增 `desktop/electron/updater-core.ts` 纯逻辑状态机与平台分流，重写 `desktop/electron/updater.ts`（通过代理感知的独立 `persist:fengmotion-updater` 会话调用 GitHub Releases API；启动 12s 与每 4h 自动静默检查；按打包态、Windows 安装版/便携版、Linux AppImage/非 AppImage、macOS 签名探测自动分流为 `auto`、`manual-download` 与 `external-only`；`auto` 通道支持 `electron-updater` 差分下载与安全停服重启，`manual-download` 通道流式下载到下载目录并支持取消与 Linux `chmod 0o755`）。同步扩展 `main.ts`（7 个受信任 IPC 通道与 `onBeforeQuitInstall` 安全停服退出）、`preload.ts` 与 `build-electron.mjs`。
- **源码已改**　前端新增 `updateModel.ts`（安全 Markdown 更新日志解析与拦截非 `https:` 链接）、`UpdateDialog.tsx` 与三主题 `update-dialog.css`（使用项目真实令牌 `--surf`/`--hole`/`--line`/`--dim`/`--bad`，`z-index: 140/141`，覆盖 `available` / `downloading` / `downloaded` 3 秒自动重启倒计时 / `installing` / `error` / `up-to-date` 全状态）；升级 `App.tsx`、`DynamicIsland.tsx`、`IslandRail.tsx`、`islandFeed.ts` 与 `SettingsScreen.tsx`（自动检查永不弹窗，仅在顶部灵动岛轻提醒，点击直达详情弹窗；手动检查发现新版时直接弹窗）。修复 `UpdateDialog.tsx` 倒计时 `set-state-in-effect` 告警与 `updater.ts` 忽略非有限 `percent` 事件；同步更新 `desktop/scripts/preferences.test.mjs` mock。
- **已通过**　`desktop`：`npm run build:shell`、`node --test scripts/*.test.mjs`（44 项：43 通过 / 0 失败 / 1 跳过）。`frontend`：`npx tsc -b`、`npm run lint`（1,134 文件 0 警告 0 错误）、`npm run build`、全量单测 1,406 项（1,394 通过 / 0 失败 / 12 跳过），以及更新后复跑 `tests/update-model.test.mjs`（4/4 通过）。
- **已查验**　无头 Chromium（模拟 `window.fengmotion` 桌面桥）实拍验证：自动检查只显示顶部灵动岛白字提醒（`软件更新 发现新版本 v0.2.3`，点击打开弹窗），不主动弹窗；设置「关于与诊断 → 软件更新」完整展示开关与状态按钮；`UpdateDialog` 在 `light`、`dark`、`tactile` 三主题及 `available` / `downloading` / `downloaded`（3s→2s 倒计时）状态下均实底不透、列表圆点清晰、零裁切、零控制台报错。
- **未执行**　未在真实 Windows / macOS 打包安装器下实测覆盖安装与重启流程，本轮代码尚未提交、推送或发布。

## 2026-12-30 · v0.2.2 发版收口

- **源码已改**　统一后端 `backend/pom.xml`、`NativeHarnesses` 握手 `clientInfo.version` 与 `backend/DEVELOPMENT.md` 示例 JAR 名至 `0.2.2`；修正 `backend/remotion/render-fx-preview.mjs` 与 `desktop/scripts/prepare-backend-resources.mjs` 对 `three-mock.ts`、`motion-blur-mock.ts` 垫片扩展名的引用；CI 环境（或 `FENGMOTION_ALLOW_MISSING_CAPABILITIES=1`）缺少仓库外 `capabilities/` 时跳过复制并由 `desktop/electron-builder.config.mjs` 动态省略对应 `extraResources` 条目；修复 `DshRpcTransportTest` 尾部 `idle` 通知异步竞态；封版 `CHANGELOG.md` 的 `0.2.2 · 2026-12-30` 章节。
- **未改动**　按本次范围保持 `docs/index.html`、`README.md`、`README.en.md` 原样，留待后续独立打磨。
- **待验证**　Maven 定向测试与打包、桌面壳构建与脚本单测、文档同步校验，以及 GitHub Actions `v0.2.2` 三平台 Release 打包产物核验。

## 2026-12-31 · Bot 工具会话审计修复

- **源码已改**　全局 Bot 与析境按字段校验工具参数，允许同名普通词和科普示例。受限适配器可要求模型重写一次混排回复。回合失败给出分类提示，服务端记录脱敏原因。析境会合并相同偏好，界面操作按回合逆序撤销。
- **已查验**　保留工具隔离、项目审批与环境指纹核对。Claude 与 OpenCode 继续每步独立启动，避免同一进程的迟到消息被当作下一步指令。
- **已通过**　Java 21 定向 88 通过、1 跳过（共 89），全量 1539 通过、3 跳过（共 1542），打包通过。后端 Node 124 通过、5 跳过（共 129）。前端类型、静态、构建、1393 项单测与三主题隔离联调通过。详见[专项台账](backend/docs/audits/2026-12-30-Bot工具会话与审批.md)。
- **已通过**　真实 Codex 和 DSH 均完成查询项目、查询环境、单次审批后预填导演草稿三轮测试。
- **已查验**　Claude 两组测试中仅一次环境查询调用了工具，均未完成预填。
- **未执行**　OpenCode 在线测试、Windows 真机、桌面安装与发布。

## 2026-12-30 · 全局 Bot 与析境直连 Harness

- **源码已改**　用户原话进入受控工具会话，复用 Harness 原生动态工具或整条响应适配器与实时审批。全局 Bot 可使用应用效果和析境工具，导演保留本项目只读环境能力。关闭旧环境写派单，保留历史回执。
- **已查验**　项目绿灯支持按指纹自动同步，灵动岛定位回合。大仓优先核对快照文件和重点路径，核对超时保留来源编号和手动操作。授权输入框可核对本机路径。
- **已通过**　Java 21 定向 69 项，全量 1529 通过、3 跳过，打包通过。后端 Node 122 通过、5 跳过。前端类型、静态、构建、1390 项单测及三主题隔离浏览器联调通过。详见[专项台账](backend/docs/audits/2026-12-30-Bot工具会话与审批.md)。
- **未执行**　外部模型实际推理、Windows 真机及安装发布。浏览器使用协议模拟模型，服务和工具真实运行。

## 2026-12-30 · 环境源库与析境委派试点

- **源码已改**　资源库登记一次来源，在不同项目独立挂载。移除来源同时撤销关联授权，项目保留快照。原单项目授权仍可使用。
- **已查验**　全局 Bot 与析境共用分级审批、真实项目任务和事实回执。工作台提示变化，灵动岛发起刷新并定位对话，变更可补拍或引用到导演草稿。
- **已通过**　Java 21 定向测试 38 项、打包、前端类型检查、零警告静态检查、生产构建、前端测试 1404 项与三主题隔离联调。详见[核验记录](backend/docs/audits/2026-12-30-环境源库与析境委派.md)。
- **未执行**　其他子 Bot 扩展、真实模型出片、桌面安装与公开发布均在本次范围外。

## 2026-12-30 · 首页英雄彩蛋

- **源码已改**　点击首页创作框上方的三角标，标志横掠擦去字标并消失。灵动岛机器人追视、惊觉，披红斗篷从 30px 起跳放大，接住标志，落在原品牌行中央。顶栏换成双眼盾徽，两个入口都可唤起全局 Bot。
- 亮相两秒后收起标志、披风和手套。圆脸在原地保留追视、轻点、长按、拖拽与 12 种闲时动作，审批和执行结果只由原业务界面反馈。切页立即清理并恢复工位，再次进入首页可重新触发。减弱动效时静态展示两秒再切换圆脸。
- **已通过**　前端类型检查、lint 和零警告检查、生产构建及 1,398 项单测。Playwright 覆盖六个动画阶段的切页中断、重进、长按与拖拽、审批和撤销不改变离岗表情，以及两种减弱动效。
- **已查验**　三主题 1440×900 和 900×900 分镜，另查验触感主题 720×900 的静态表现和窄窗动作。浏览器使用隔离数据。
- **未执行**　桌面安装、真实模型调用和发布。本轮仅涉及前端及配套文档。

## 2026-12-30 · 机器人从灵动岛进入全局 Bot 对话

- **源码已改**　整合 `feat/robot-animations` 的顶栏动画。机器人偏头察看漩涡，蹬开、抓边、松手，被卷入后沿弧线飞到全局 Bot 欢迎页，落地环顾。切走时回位，已有对话直接在最新回复旁出现。共 12 段闲时动作、18 种眼型。轻点、长按和拖动欢迎头像分别触发问候、爱心与弹回。输入、指令校验、审批、执行及回执结果使用不同表情。
- **已通过**　前端类型检查、lint（含零警告校验）、生产构建与 1,394 项单测。Playwright 覆盖出逃、回位、途中提交、快速切换、问候、长按、拖动、失焦取消、输入校验、审批、完成、撤销、拒绝及两种减弱动效设置。浅色窄窗另回归 Bot 全流程。跨页暂停与继续播放已核对顶栏眼型，工作台预览回归已通过。
- **已查验**　浅色、深色、触感三主题 1440×900 和 900×900，另查验触感 720×900 的静态落点。测试使用隔离项目与网络回包。
- **未执行**　真实模型、桌面安装和发布。本轮仅涉及前端及配套文档。

## 2026-12-30 · Bot 项目对话底栏

- **源码已改**　「轨道编排」及当前权限紧跟「轨道方案」。发送与停止共用模型胶囊右侧的位置，回复下方移除「打开会话」。只停止当前项目和搭档的对话，独立工程任务仍由各自的卡片控制。
- **已通过**　前端类型检查、lint、生产构建、1,372 项测试和根目录文档同步校验。Playwright 回归覆盖停止后保留草稿、切换搭档、审批与交付。
- **已查验**　使用隔离数据核对浅色、深色、触感主题的 1440×900 与 900×900，以及触感主题 720×900 减弱动效。方案、权限、模型与发送或停止键保持同排。
- **未执行**　真实模型调用、真实项目写入、桌面部署与发布。本轮仅改前端及配套文档。

## 2026-12-30 · Bot 对话复用工作台执行树

- **源码已改**　制作搭档和工作台共用创作消息转换与完整回复组件。工具事件按实际顺序接在正文间，连续调用逐行延长树枝。执行中首次调用自动展开，手动收起后不再抢开。灵动岛只展示当前搭档与简短状态。
- **源码已改**　结束后按项目、会话、用户消息与请求核对历史，回看已保存的工具、搜索、诊断和任务清单。提问卡和样帧选择经原有委托审批继续对话，保留输入框草稿。轨道委托只有增量正文时不展示导演的工具记录。
- **已通过**　前端 `npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,372 项，零失败、零跳过）和根目录 `node scripts/verify-docs-sync.mjs --working-tree`。补接任务清单和调整历史缓存后，相关 71 项再次通过。
- **已查验**　Playwright 以隔离的 HTTP 与 SSE 数据驱动实际前端。核对三主题 1440×900 和 900×900、触感主题 720×900 减弱动效，以及工作台回归，共 88 张截图。连续三次读取只延长两次主干，折叠后重新展开不重播旧节点。
- **未执行**　真实模型调用、实际工程写入、桌面安装和发布。本轮只改前端及配套文档。

## 2026-12-30 · Bot 项目对话与流式交付

- **源码已改**　同一项目、同一制作搭档的对话与工程委托按时间排列。复用工作台的实时进度、流式 Markdown、滚动跟随和工具审批。当前回复向灵动岛同步简短状态，切换搭档后解除关联。
- **源码已改**　委托与采用在原消息下审批。分镜可按明确秒数预演文字、查看原文和引用整版修改。字幕按实际回传样例对照，工程写入仍走既有候选校验。模型输出期间不提供采用按钮。
- **已通过**　前端 `npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,369 项，零失败、零跳过）和根目录 `node scripts/verify-docs-sync.mjs --working-tree`。
- **已查验**　Playwright 使用隔离的接口与流式事件数据，核对浅色、深色、触感主题在 1440×900 和 900×900 下的对话与审批，另查验触感主题 720×900 的减弱动效。共 19 组、164 张截图。修正了重复提示、切回分镜时的选中位置和灵动岛状态同步。
- **未执行**　真实模型调用、真实项目写入、桌面安装与发布。本轮仅修改前端和配套文档。

## 2026-12-30 · 子 Bot 的原位预览与双向定位

- **源码已改**　指向顶栏头像、灵动岛消息或项目任务摘要，工作台标出该委托的轨道或审片范围。任务列表靠编辑区右沿展示，按需展开单条。试排时字宽尺随行宽变化，断行对照按真实换行点关联两侧短句。浏览样例不会移动播放头，确认时间点才定位。
- **源码已改**　素材、参考片与工作流用检查条呈现缩略图、时间带与上下游。检查项和原对象可互相定位。析境在实拍与标签间同步预览，引用到提问后可以撤回。仅建议的交付不提供采用操作。
- **已通过**　前端 `npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build` 和 `node --test tests/*.test.mjs`（1,361 项，零失败、零跳过），根目录 `node scripts/verify-docs-sync.mjs --working-tree`。
- **已查验**　用隔离数据核对三主题两种窗口下的协作界面，工作台、顶栏与析境另查验 720px。修正了窄窗任务列表位置、触感主题字宽尺对比度和标记提示遮挡字幕的问题。
- **未执行**　真实模型调用、真实后端写入和桌面安装。本轮仅改前端与配套文档，未部署、未发布。

## 2026-12-30 · 子 Bot 在创作对象旁协作

- **源码已改**　时间线从审片标记发起字幕委托，同一次审片中指向同一字幕文件的标记共享进度、追问和候选。按时间预览回执里的文字差异，整轨采用需另行确认。已连接的文件从原轨头委托，避免丢失采用规则和文件关联。
- **源码已改**　析境可回看同源实拍、定位控件并按环境保存提问。素材检查按内容指纹分组，参考片按缺失标注的时间段定位，工作流沿节点连线核对输入输出。只改变前端选择、定位和草稿，持久化操作沿用现有项目接口。
- **已通过**　前端 `npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,356 项，零失败），根目录 `node scripts/verify-docs-sync.mjs --working-tree`。
- **已查验**　使用隔离接口与项目数据逐张核对三主题下的时间线标记、断行对照、审批、环境实拍、素材查重、参考片段、工作流上下游和顶栏并行消息。覆盖 1440×900 与 900×900，另查验 720×900 下的轨头、审片、实拍与顶栏。
- **未执行**　真实模型、真实工程写入和桌面安装验证。本轮只改前端，未部署、未发布。

## 2026-12-30 · 子 Bot 并行状态与岛内消息

- **源码已改**　顶栏按当前项目显示协作中的搭档，头像右下角分别标明待审批、待补充、待应用、排队、执行和结果。点头像查看对应实况，点名单姓名进入对话。折叠的前端审批可从头像恢复。
- **源码已改**　同一成员的多项委托只占一个位置。中央灵动岛给轨道、问题和选项留出空间，跨项目时保留项目身份。修复窄窗导航收起后残留提示拦截头像点击的问题。
- **已通过**　`npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,347 项，零失败、零跳过）。Playwright 核对项目切换、并行实况、回到原委托与恢复审批。
- **已查验**　浅色、深色、触感主题各检查 1440×900、900×900、720×900 的待机、单人执行、多人并行、名单、岛内追问和结果，共 54 张 Chromium 截图。模拟三套窗口控件，各核对 16 档宽度。
- **未执行**　真实 Java 服务、在线模型与 Electron 安装联调。仅前端源码、测试和文档，未公开发布。

## 2026-12-30 · 顶栏创作搭档与对话模型选择

- **源码已改**　「创作搭档」从导航栏移至灵动岛左侧，跨页面常驻。点开可看项目、成员职责、草稿和待审状态，切换搭档时沿用项目上下文。
- **源码已改**　全局 Bot、制作成员和析境的输入区复用工作台模型胶囊。全局选择与导演共用，成员可独立指定模型和思考强度或恢复跟随。析境提交前等待配置同步并复核。
- **已通过**　`npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,345 项，零失败、零跳过）。Playwright 核对跨页点名、跟随与独立选择、制作和勘景请求参数。
- **已查验**　浅色、深色、触感主题各检查 1440×900 与 900×900 的 Chromium 实拍，共 96 张。另核对 720 px 空项目、失效模型和缩小窗口时的顶栏布局。浏览器模拟三套窗口控件，在 720 至 1440 px 间各检查 15 档宽度。
- **未执行**　真实在线模型、Java 服务和 Electron 安装联调。仅更新前端及文档，未公开发布。

## 2026-12-30 · Bot 单栏对话首版

- **源码已改**　Bot 页沿用现有导航栏显示创作搭档。窄窗可从标题切换。全局 Bot、项目成员各用独立对话，当前只展示一处输入框。全局输入中的 `@小羽 设计开场的三秒` 可将文字追加到同项目成员的草稿，仍由用户确认发送。
- **源码已改**　应用指令和成员委托的审批卡出现在发起对话中，切走搭档时由原右下操作槽接手，灵动岛仍可恢复折叠请求。协作记录按需检索，权限、模型与长期偏好仍在设置中。
- **已通过**　`npx tsc -b`、`npm run lint`、`npx oxlint --max-warnings 0`、`npm run build`、`node --test tests/*.test.mjs`（1,344 项，零失败、零跳过）和六组 Playwright 回归。
- **已查验**　浅色、深色、触感各核对 1440×900 和 900×900 的 Chromium 实拍，覆盖切换搭档、点名带入草稿、对话内审批、操作结果与撤销。另在 720 px、减少动态效果下核对无匹配搭档、空记录、素材入口和委托审批。
- **未执行**　真实模型、后端制作和桌面壳联调。本轮前端源码未公开发布。

## 2026-12-30 · Bot 长期偏好迁入设置

- **源码已改**　「设置 → Bot 与权限」集中管理六类全局动作、五位专员的权限和说明、工作台 Harness 调用、成员模型、析木解读偏好和默认轨道方案。协作页保留项目指派、项目绿灯收回和任务操作。工作台、技能导入、灵动岛可以直达相应设置。
- **源码已改**　沿用本机授权记录、成员同步和既有轨道方案接口。浏览设置不创建成员，首次指定模型沿用草稿的成员身份。仅从设置保存跨项目方案，项目端选择已保存的方案并核对空闲轨道。
- **已通过**　前端类型检查、静态检查（零警告）、生产构建、全量 1,341 项 Node 测试和六组 Playwright 回归。
- **已查验**　隔离接口下的 Chromium 实拍，浅色、深色、触感各核对 1440×900 与 900×900 的协作页、审批与设置。另核对 720 px 下轨道方案读取失败与重试、专员说明保存，以及从技能导入返回时的焦点和偏好。
- **未执行**　真实后端、模型与桌面安装联调。本轮未改 Java，未公开发布。

## 2026-12-30 · 灵动岛内指令与 Bot 项目协作

- **源码已改**　依据[三层蓝图](docs/decisions/2026-12-30-全局Bot与子Bot及Harness三层架构蓝图.md)落地前端应用动作总线。机器人在既有灵动岛内收发指令、播报步骤，待审卡和撤销使用右下操作通知槽。项目协作页以任务输入和五个专员为主，权限按需展开。
- **源码已改**　接入三主题及跟随系统恢复、页面与项目切换、新建项目、设置和更新入口、导演草稿与制作交接、专员指派和策略。轨道及环境沿用项目服务，素材、参考片与工作流按界面现有数据检查，涉及选区或定位的操作按策略执行。更多边界见[前端决策](docs/decisions/2026-12-30-Bot前端应用动作与审批.md)。
- **已查验**　隔离 HTTP 和项目任务流的 Chromium 实拍，三主题各核对 1440×900 与 900×900 的岛内输入、轨道委托、审批、执行、撤销、素材、工作流和 Bot 页。窄窗可把待审卡收回岛内，保留视频与时间线位置。
- **已通过**　前端类型检查、静态检查（零警告）、生产构建、全量 1,335 项 Node 测试及六组 Playwright 回归。另核对 720 px 窗口的参考片专员、禁用后入口和减弱动效。
- **未执行**　真实 Java 服务与模型联调、Electron 安装及公开发布。本次仅前端源码与文档，不包含服务端工具鉴权、宿主机能力、批量素材写入或工作流持久补丁。

## 2026-12-30 · 顶栏机器人「出逃 / 穿梭离岗」动画与消防逃生图标（`feat/robot-animations`）

- **源码已改**　重打磨出逃与回位全链路：① 视觉背景圆盘由 `.fm-island-core` 移交至 `.fm-robot-body` 与 `.fm-robot-escape-disc`，实现**整颗机器人连同背景圆一起螺旋坍缩至 `scale(0)` 变无**、短暂留白后原位**从无向外长出逃生图标与其背景圆**（回位及预留 `RobotArrivalAvatar` 均对称执行整圆从无长大）；② `EyeTracker` 升级四幕连贯演技：`furrow`（紧皱下压眉头）→ 不对称 `panic`（大小惊恐圆眼 + 颤抖针尖瞳孔 + 漫画感折曲颤动电波）→ `squeezed`（紧闭双眼 `> <`）；③ 移除生硬汗珠，替换为垫在圆盘背后的三臂渐细对数螺旋引力漩涡、空间吸洞光晕、4 道切向速度流线与归零收口闪星。
- **已查验**　Chromium 三主题（`dark`、`light`、`tactile`）6 联电影分帧 + 展开态实拍确认零顶边裁切、层叠景深正确（`> <` 表情始终清晰露在漩涡前）、全阶段几何框严格保持 `30×30 @y=5 centerΔ=0.00px` 且离岗态不影响灵动岛正常展开（详见[前端开发进度](frontend/docs/dev/开发进度.md)）。
- **已通过**　`npx tsc -b`、`npx oxlint --max-warnings 0`、`npm run build`、全量前端单测 1,303 项（1,291 通过 / 0 失败 / 12 跳过，含 `tests/robot-presence.test.mjs` 5 项与 `tests/robot-idle.test.mjs` 6 项）。
- **未执行**　未改动 `release/v0.2.2` 或 Bot 页面源码，未合并、未推送远端、未连接桌面运行实例或发布安装包。

## 2026-12-30 · 顶栏机器人闲时微表情与微动作（`feat/robot-animations`）

- **源码已改**　新增 `robotIdle.ts` 纯逻辑状态机与编排表、`useRobotIdle.ts` 节拍调度 Hook、`RobotIdleStage.tsx` 矢量微道具层与 `robot-idle.css` 三主题样式；向后兼容扩展 `EyeTracker` 的 `expression` 与 `gazeTarget` 可选接口。包含弹琴（`piano`）、哼曲（`hum`）、戴耳机打节拍（`groove`）、轻打盹含惊醒反应（`doze`）与好奇张望（`curious`）五套演出。
- **已查验**　道具层渲染在 `.fm-island` 之外（`pointer-events: none; aria-hidden="true"`），6 种状态几何框严格保持 `30×30 @y=5 centerΔ=0.00px`；任务运行、展开、悬停、聚焦、页面隐藏及两种减弱动效模式下均不播放。支持 `?robotIdle=<act>` 与 `window.__fmRobotIdle` 预览接口。
- **已通过**　`npx tsc -b`、`npx oxlint --max-warnings 0`、`npm run build`、全量前端单测 1,298 项（1,286 通过 / 0 失败 / 12 跳过，含新增 `tests/robot-idle.test.mjs` 6 项）及 Chromium 三主题（`light`、`dark`、`tactile`）微距画廊实拍复核（详见[前端开发进度](frontend/docs/dev/开发进度.md)）。
- **未执行**　按分支策略仅提交在 `feat/robot-animations`，未合并回 `release/v0.2.2`、未推送远端、未连接桌面运行实例或发布安装包。

## 2026-12-29 · Bot 成员与工作台顶栏更多菜单

- **源码已改**　共享下拉按内容定宽，只有单选、复选项在右侧为勾号留位。Bot 菜单仅省略长项目名，删除成员前增加分隔线。工作台更多菜单使用独立的图标和说明列，保留版本清单与画面元素的既有布局。
- **已通过**　前端类型检查、静态检查、生产构建及全量单测 1,297 项，0 失败、0 跳过。新增的 Playwright 回归覆盖三主题成员菜单、项目全名提示、字段下拉、工作台更多、快捷键与成片版本清单。
- **已查验**　相同长项目名下，成员菜单由 128 px 展开到 280 px，记录行由 196 px 收至 32 px。禁用原因位于标题下方，窄窗快捷键子菜单可向左展开。实拍与巡检范围见[前端开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**　浏览器使用隔离项目数据和本地测试视频，未连接真实后端、安装桌面应用或公开发布。

## 2026-12-29 · 工作台时间线轨道名称栏调宽

- **源码已改**　`useTimelineGutter` 区分自动宽度、拖动预览和跨项目偏好。分隔线从工具行延伸到轨道区底部，标尺、片带、混音、轨道、选区、悬停预览和平移条共用有效宽度。轨头计数和工具栏分别依据各自的可用空间调整。
- **已通过**　前端类型检查、静态检查、生产构建、全量测试 1,292 项（含轨头、分栏和时间线专项 33 项）及工作台浏览器回归。Chromium 在浅色、深色、触感主题下完成 75 次布局核对，最大位置偏差小于 0.014 CSS px。
- **已查验**　六轨测试夹具中，默认宽度能显示「场景 3」「镜头 2」及计数，拉至 320 px 后完整显示十二字名称。收窄容器、恢复、刷新与双击重置均符合预期。详见[前端开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**　本次为前端布局修复，未连接真实项目后端、安装桌面应用或公开发布。

## 2026-12-29 · 横竖导航、页签与单选控件统一滑动高亮

- **源码已改**　共享 `useSlidingIndicator` 按选中项在滚动内容内的位置定位独立滑块。`SegmentedControl` 支持横竖方向、等宽或按内容排布。首显、尺寸变化、跨行和隐藏恢复即时落位，系统与应用减弱动效均生效。三主题基础样式已从工作台移至全局层。
- **已查验**　覆盖工作台、全局导航与最近创作、设置、我的创作、资源库、Bot、工作流及引擎选择。资源库切页沿用本次打开期间的上一页签，退出后重置。参考片库沿用底部横滚封面带，用滑动描边保留封面可读性。
- **已通过**　前端类型检查、静态检查、构建和全量回归（1,286 项，0 失败、0 跳过），含 5 项滑块专项测试。三主题浏览器核验范围见 [前端开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**　此次仅更新前端源码，未连接实际渲染服务、安装桌面应用或公开发布。

## 2026-12-29 · 去品牌化清理与开源许可声明收口

- **源码已改 / 未提交**。清理代码、CSS 类名、目录与注释中散落的第三方品牌名：设置弹窗容器类名统一为 `.set-modal*`，交互动效块目录统一为 `components/motion-blocks/`，嵌入式输入框封装与弹性面板动效统一为 `EmbeddedComposer`、`public/embedded-composer/`、`shared/motion/`（保留 `composer-engine.js` 内标准 Lucide 图标符号），后端测试方法移除第三方参考后缀。
- **文档与许可声明**：清理 `PROGRESS.md`、`CHANGELOG.md`（仅 `## 未发布` 段）、决策/研究/后端文档中散落的品牌引用；新增根目录 `THIRD_PARTY_NOTICES.md`，并在 `README.md`、`README.en.md`、`docs/DEVELOPMENT.md` 统一集中声明开源借鉴与第三方组件许可（含完整 MIT 条款）。

## 2026-12-29 · 首页右侧舞台书写与样片轮转

- **已查验**　`HeroStage` 按三轮文案的实际字数衔接两行、回扫线、下划线和落款。保留两条原稿曲线，静止行框负责定位，SVG 归一化进度负责绘制。按用户反馈还原原版 3D 翻转缩放转场（620 ms，`rotateY(±88deg) scale(.72)`，样片推镜 `1.02 → 1.08`），并移除 12 秒空闲与失焦冻结（仅在 `document.visibilityState === 'hidden'` 或减弱动效时暂停），停留在首页持续不间断循环。
- **已通过**　前端类型检查、lint、构建和 1266 项单测。Chromium 分帧检查覆盖三主题、侧栏、缩放、失焦、空闲与两种减弱动效，连续播放 9、15、6 秒样片后回到首轮。片头交接在同基线的片头分支临时构建中单独验证。
- **已查验**　`tests/home-ui.mjs` 在基线和本分支都停在第 76 行，等待已移除的左侧模型选择器。单独执行其中的舞台断言已通过。**未执行**　桌面部署、安装和公开发布，本轮仅提交前端源码与文档。

## 2026-12-29 · 五分支本地集成合入与桌面端更新（release/v0.2.2）

- **已查验**　将 `feat/permission-approval-modes`、`feat/backend-lite-and-lifecycle`、`feat/env-scout-bot`、`feat/workbench-console-redesign`、`feat/launch-intro-experience` 按序 `--no-ff` 合入本地 `release/v0.2.2`（`3ac67070` → `ddf478c4` → `a3c76ac5` → `f99a1079` → `7f98bb1a`），保留 `0.2.2` 版本号、精简版 `ROADMAP.md` 与此前实时草稿/出片修复。
- **已查验**　补齐三处集成加固：① `LocalPrivacy.java` 跳过空 `user.name` 正则并新增 `cleanPathAndSecrets()`，`EnvironmentSource.hidden()` 避免短用户名误杀正常源码文件；② `frontend/src/app/launch/flight.ts` 改用纯 JS 计算缩放比例，避免旧内核不支持 CSS `calc(px/px)`；③ `CreateRequest.validateOutputMode()` 将 `!askOnly()` 豁免收窄为仅对 `draft` 降级只读规划生效，保留显式 `outputMode: "ask"` 对 `botDispatch` 与源码目标的严格拒绝。
- **已通过**　桌面壳 `build:shell` 与脚本测试 40 项（39 通过 / 0 失败 / 1 跳过）；后端 Node 桥接测试 122/122；前端 `tsc -b`、`npm run lint`、`npm run build` 及全量单测 1,279 项（1,271 通过 / 0 失败 / 8 跳过）；后端 Maven 全量 1,518 项初跑暴露 2 处 `CreateRequest` 契约回退与 3 处上下文并发 `SQLITE_BUSY`，修复后定向复跑 `ApprovalApiTest` / `SourceNotesRequestTest` / `BotTurnTest`（14/14）与 `SkillPackageApiTest` / `ProjectPresetApiTest`（17/17）全部通过，`mvn -DskipTests package` 已生成最新 JAR。
- **未执行**　未运行 `mvn test` 全量二次重跑（修复仅涉及 `CreateRequest.validateOutputMode` 分支并已定向复跑全部受影响测试类）；未推送远端，未合并到 `main`，未做真实付费模型与跨平台实机验收。

## 2026-12-29 · 桌面冷启动与灵动岛交接

- **已查验**　窗口首帧与 Java 冷启动并行。曝光轨迹与折带合成真实产品标记，轮廓收圆、折带变为双眼。服务或首页未就绪时机器人在中央呼吸，首页首轮加载结束后飞到真实头像，从落点揭幕。支持三主题、减弱动效、就绪后跳过与失败恢复。见[决策记录](docs/decisions/2026-12-29-桌面启动与首帧交接.md)。
- **已通过**　前端类型、静态检查、构建和 1268 项测试，桌面壳构建与 37 项脚本测试。Playwright 禁用 GPU，三主题各测 1440×900、1024×680，六组落位偏差 0 CSS px，控制台与页面错误均为 0。复现及范围见[前端开发进度](frontend/docs/dev/开发进度.md)。
- **已查验**　Linux ARM64 隔离开发壳、Java 21、现有 0.1.3 JAR 与空库。一次并发负载下窗口在 1.69 秒显示，健康检查在 28.88 秒通过，32.46 秒移除启动层。10 次业务请求使用实际端口，首页可聚焦，退出后 Java 已回收。该组时间仅代表本次运行。
- **未执行**　没有 Windows、macOS 与带合成器的 Linux 桌面环境。Xvfb 无合成器时，暗色渲染帧已查验，原生窗口映射仍短暂露出约 74 毫秒浅底。仅源码，未更新本机安装，未发布。

## 2026-12-29 · 析境与项目 Bot 透明回执（P0 / P1）

- **已查验**　七位内置成员的项目任务共用需求、依据、产物与权限标记。析境和主回合可查同一授权源。路由、组件、品牌映射和连拍交互记录随项目挂载，建议仅保留在任务回执。旧环境需重新注入以授权直查。
- **已通过**　Maven 定向 88 项及打包。后端 Node 分组覆盖全部 127 项，含原生驱动与真实短片渲染。前端类型检查、lint、构建及 Node 1,266 项。隔离后端与 Chromium 覆盖三主题、1440 / 900 宽窗、弹窗连拍、工作台点名、灵动岛定位与单项目账本。详见[核验记录](backend/docs/audits/2026-12-29-析境与透明回执.md)。
- **未执行**　真实模型调用及 P2。仅源码与隔离测试，未更新桌面安装，未公开发布。

## 2026-12-29 · 桌面 Java 预算、日志、产物与项目摘要

- **已查验**　随包 JVM 默认堆上限 512 MiB，支持环境覆盖。Spring 使用虚拟线程。预览日志过滤常见凭据、限制容量，桌面后端日志启动前轮转。暂存和上传路径分离，跨资源提交中断按标记核对。摘要按版本审阅、分镜编排与轨道清单聚合。
- **已通过**　Linux 隔离打包与启动，裁剪 JRE 61.82 MB，与基线相同。三轮交替启动首次健康响应 RSS 中位数 267.0 → 262.8 MiB，样本波动较大。SQLite、HTTPS、桌面编译及脚本验证见[专项核验](backend/docs/audits/2026-12-29-后端运行时与产物.md)。
- **已通过**　Maven 全量 1,503 项通过、3 项跳过，打包已通过。后端 Node 120 项通过、5 项跳过，桌面脚本 35 项全部通过。补齐 DSH 参数文件、预览双流落盘与 Bot 取消写库的测试等待条件。
- **未执行**　未安装桌面端，未操作已有后端服务，未公开发布。

## 2026-12-29 · 工作台权限与实时审批

- **已查验**　工作台新增五档权限、设置默认值和旧草稿迁移。最新指令要求先出方案时走只读路径。Codex、Claude Code 和 OpenCode 的权限请求接入当前回合，支持一次允许、本轮同类允许和拒绝。待审项随进度恢复，灵动岛可定位对应会话。见[工程决策](docs/decisions/2026-12-28-工作台权限模式与实时审批.md)。
- **已通过**　隔离 Maven 定向测试 114 项覆盖包边界、三类引擎协议回放、审批接口、取消唤醒和超时，另通过 `mvn -DskipTests package`。后端 Node 桥接测试 120 通过，5 项需单独启用的渲染测试跳过。前端 tsc、oxlint、生产构建和全量 Node 测试（1264 通过，0 跳过，0 失败），受控 Chromium 浅色、深色、触感三主题各 1440 和 900 像素宽度交互验收。
- **未执行**　使用协议替身和本地模拟响应，未调用真实付费模型。仅源码，未部署、未安装、未发布。

## 2026-12-29 · 出片状态去重、渲染报错提炼与中心上侧弹窗

- **已查验**　完成三项工作台出片体验修复：① `WorkbenchConsole` 不再将 `realRenderBusy` 并入对话区 `realModifyBusy`，`RightPanelThread` 移除 `draftRender?.rendering` 运行态文案与 `renderStartedAt` 计时，对话区不再重复显示「正在出片」；② 后端 `ProjectFilmRenderer.extractErrorReason` 与前端 `formatRenderErrorDetail` 过滤 `stage`、`progress` 和 `Node.js v` 行，优先提炼真正的错误主行（如 `Error: write EPIPE`），`useProjectRender` 移除重复的 `setNotice` 双弹窗；③ `MonitorStatusLine` 样式对齐全局 `toast.css` 的中心上侧悬浮弹窗（`top: 68px`、`left: 50%`、`translateX(-50%)`、三主题毛玻璃/实体阴影与减动效守卫），避免挤压预览画面与文字，并避免「失败 出片失败」标签重复。
- **已查验**　进一步排查 `Error: write EPIPE` 实锤根因：Remotion 4.0.519 的 Linux 预编译 `ffmpeg` 仅编入 `h264_nvenc`，在 `hardwareAcceleration: 'if-possible'` 下不检测 CUDA 驱动直接强开 `h264_nvenc`，非 NVIDIA Linux 机器报 `Cannot load libcuda.so.1` 并断管；已在 `backend/remotion/render-shared.mjs` 的 `renderAcceleration()` 中增加 Linux `/dev/nvidiactl` 可访问性检查，无 NVIDIA 时自动回退 `'disable'`（软件 `libx264`）。
- **已通过**　后端 Maven 定向测试 34/34（`ProjectFilmRendererTimeoutTest`、`RendererProtocolTest`、`SourceRenderJobsTest`、`ProjectFilmRenderServiceTest`）与 `mvn -DskipTests package`；前端 `tsc -b`、`oxlint`（0 warning / 0 error）、`npm run build`、全量单元测试 1264 项（1256 通过 / 0 失败 / 8 跳过，含新增用例）。

## 2026-12-29 · 工作台右侧控制台

- **已查验**　右栏改为对话、编排、文件和版本。旧任务与审阅入口转到执行日志，对话轮次可以定位结果、改动和项目文件。编排集中处理工作流步骤、Bot 任务与采用稿、环境抓拍和项目要求，版本页共用已有出片与工作流提炼能力。
- **已通过**　前端 `npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（1,269 项，0 失败、0 跳过）和根目录 `node scripts/verify-docs-sync.mjs --working-tree`。使用隔离接口的 Chromium 回归覆盖三主题、1440 / 1024 / 960 像素窗口与 216 像素右栏，验证预览与引用、保留项编辑、步骤与成员定位、版本和日志切换。另核对文件读取失败后的重试、下载内容与历史深链。12 组均无控制台错误、页面异常或横向溢出。
- **未执行**　仅前端源码变更。未连接真实项目运行创作、出片或回退，未更新本机服务或桌面安装，未公开发布。

## 2026-12-28 · 纯实时草稿画面框选与截帧引用修复

- **已查验**　修复未出片纯实时草稿（`viewedPreview === null`、`worktree.version === 0`）在预览区框选区域或引用当前帧时误报「未能引用当前画面，请检查预览后重试。」及后续目标校验/提交被拦截的问题：① `useFrameCapture`（由 `Workbench` 传入 `projectId`）在 `!viewedPreview && live` 下回退到 `liveVisualId(projectId)` 与工作稿快照；② `useTimelineManifest` 的 `aiModifyTargetCapability` / `spanModifyCapability` 将 `hasPreview` 放宽为 `Boolean(viewedPreview || liveTimeline)`；③ `workbenchTargetEvaluator` 的 `evaluateExecutableLocalTarget` 支持无批注纯实时单帧/框选，`buildCreationScope` 允许 `annotationBase.live` 使用 `baseVersion === 0`（对齐后端 `CreationScope.java`）；④ `useRealModify` 将 `scopeHint?.annotationBase?.live` 纳入 `liveClip` 免除 `viewedPreview?.origin !== 'scene'` 误拦；⑤ `useTargetReferences.locateReference` 与 `Workbench` 的 `useAnnotationItems` 回调兼容 `worktree:<projectId>` 定位。
- **已通过**　前端 `npx tsc -b`、`npm run lint`（`oxlint` 0 warning / 0 error）、`npm run build`、全量单元测试 1263 项（1255 通过 / 0 失败 / 8 跳过，含新增 `r5-f2-live-capture.test.mjs` 与 `r5-f3-send-scope.test.mjs` 纯实时草稿用例）。

## 2026-12-28 · 工作台对话停止态与标签精简

- **已查验**　按用户截图反馈完成三处工作台对话 UI 精简：① `RightPanelThread.isGenericTargetReference` 过滤泛化的 `target/project` 默认标签（`'工作台创作修改'` / `'整片工程修改'` / 空标签），且 `submitFilmCorrection.ts` 无局部目标时不再填入泛化 `label`（保留 `action: 'workflow_modify'` 契约）；② `RenderCard` 对主动停止（`failure.kind === 'stopped'`）返回 `null`，`AiMessageBlock` 移除 `你停止了这一轮` 提示行，改为在 `WorkbenchComposer` 原发送按钮位置按播放器语义展示图标（运行中为白底黑双竖线 `SemIcons.pause`，已暂停无输入态为三角 `SemIcons.play` 提示「继续这一轮」，有草稿时切回发送箭头）；③ `RightPanel` 彻底移除输入框底部 `ComposeErrorBar`，`useProjectRender` 恢复状态时将 `cancelled` / `stopped` 视作正常停止不再写入错误状态。

## 2026-12-28 · 0.2.2 项目环境上下文注入（一阶段全维度 + 二阶段活体抓拍）

- **已查验**　在 `feat/v0.2.2-env-injection` 分支升级 `ProjectEnvironmentService` / `ProjectEnvironmentController`：支持 `product-ui`、`figma`、`blender`、`codebase`、`custom` 五类适配器；自动提取品牌 Logo/图标/预览图到 `public/env-assets/<envId>/`（Remotion 直接 `staticFile()` 上屏，无需重复上传）；自动生成 `directory-tree.txt`、`design-system.json`（分主题/字体/图标）与 `ui-architecture.json`（模块地图与真实文案样本）；新增二阶段本机活体抓拍脚本 `backend/remotion/env-live-capture.mjs` 与 `POST /{envId}/capture`（严格限制回环地址，输出高清 PNG + DOM 几何布局树）；Blender 存在本机 CLI 时同步尝试 Workbench 低分辨率视口预览图。
- **已查验**　升级 `buildPromptBrief()` 与 `renderManifest()` 为按环境类型与资产/实拍实际内容动态声明可用制作方式（`product-ui`/`figma`/`codebase` 自动声明帧驱动 Remotion 界面 Demo 与可点选分层、有活体抓拍时自动声明实拍图与 DOM 坐标双用途、`blender` 切换为 3D 场景口径，无环境仍为 0 字节）；同时在 `CreateAgentRunner` 补齐续轮环境变更感知（首次注入、刷新新资产或新增活体抓拍时下发完整 `envBrief`，未变化时退回单行索引）。
- **已查验**　前端 `EnvironmentInjectDialog` 新增 Figma 类型、品牌资产/活体抓拍展示与「抓拍实时界面」面板，并消除 2 条 `oxlint` `react(set-state-in-effect)` warning。
- **已通过**　后端 Maven 定向测试（`ModuleLayoutTest`、`ProjectEnvironmentServiceTest`、`AgentGuideRuntimeTest`、`PreviewRenderServiceTest`）与 `mvn -DskipTests package` 已通过；后端 Node 桥接测试 125 项（120 通过 / 0 失败 / 5 跳过，含 `env-live-capture.test.mjs` 3/3 实拍通过）。
- **已通过**　前端 `npx tsc -b`、`npm run lint`（`oxlint` 0 error / 0 warning）、`npm run build`、全量单元测试 1260 项（1252 通过 / 0 失败 / 8 跳过）已通过。
- **已通过**　已部署至本机桌面端 `8080` 实例并重启通过 `/api/health` 200；在 `FengMotion-2` 实测刷新提取 16 个品牌/视觉资产（`public/env-assets/ui-8b6d14bd/`，含 `fengmotion-logo.png`、`fengmotion-mark.png`、`favicon.png` 等）与 `directory-tree.txt` / `design-system.json` / `ui-architecture.json`；通过二阶段抓拍接口实拍首页（深色，1440×900，35 节点）与工作台（深色，1440×900，63 节点）高清 PNG 及 DOM 几何树，环境产物与清单无本机用户名泄露。
- **未执行**　外部应用实时操控协议（MCP 深度联控 Blender 改机位/点击跨进程桌面窗）与安装包公开发布。

## 2026-12-28 · 长片创作与流畅预览

- **已查验**　源码已改。创作截帧按真实工作区与轮次计数，Bot 订阅断连只清理一次，草稿和成片更新项目阶段、时间和 etag。工作台展示首次出画前的文件进展，按指纹调度可让位的流畅代理。创作入口提供可排除的风格参考。桌面渲染并发增加自动模式，保留已有上限。
- **已通过**　桌面壳与前端构建、Java 定向回归、前端套件、后端 Node 测试、三主题候选操作、Electron 空闲采样、真实播放切换、编译恢复、正式出片抢占与成片复用。61 秒 610 帧合成样片在打包缓存命中时，代理用时从 38.894 秒降至 15.947 秒。详细环境、隔离采样及测试范围见[长片回归记录](backend/docs/audits/2026-12-28-长片创作.md)。
- **未执行**　原始长片重跑、安装包更新与公开发布。

## 2026-12-28 · Bot 角色首页与协作记录

- **已查验**　保留居中角色、项目成员菜单、单人和并肩模式。在同一项目内按成员合并派遣与直接对话，支持双向定位、放入草稿、交接、采用及执行预览。无项目可管理全局成员和模型。项目有独立绑定与技能，三套班底方案可编辑并只填空闲轨道。
- **已查验**　服务启动或首次读取初始化 SQLite 名册。受控文稿上下文基于派单快照。状态等待、取消唤醒、任务计时和 SSE 断连清理不改变候选合入规则。
- **已通过**　前端 Node 测试 1236 项，后端相关 Maven 测试 106 项，另 1 项可选用例未执行。真实 Codex 父子任务取消复测均在 1 秒以内。隔离项目实测见[后端核验](backend/docs/audits/2026-12-28-工作台Bot协作.md)，界面和构建见[前端记录](frontend/docs/dev/开发进度.md)。源码已改，未部署、未发布。

## 2026-12-28 · 顶栏横向实况与投递

- **已查验**　源码已改。壳层共用活动队列与按项目复用的 Bot 事件流。点任务直达来源，省略号、右键或 Alt + Enter 在 30px 主行查看任务、操作和最近十条。实况、投递、短提示均留在标题栏内。
- **已查验**　接入工作流步骤、技能导入、素材批次、引擎诊断、实时预览握手和桌面下载进度。沿用系统搜索处理 @成员，媒体、字幕与仓库地址分别进入对应流程。跨页续播复用原播放器。见[横向实况决策](docs/decisions/2026-12-28-顶栏横向实况.md)。
- **已通过**　Chromium 隔离接口下的横向实况、文件投递和跨页播放，前端生产构建与 32 项定向测试，桌面壳编译和 31 项脚本测试。其余验证范围见[前端进度](frontend/docs/dev/开发进度.md)。
- **未执行**　当前分支无混合代理调度，参考片解析服务未开放。未接真实外部模型、下载线上更新、安装或发布桌面包。

## 2026-12-28 · Bot、轨道与工作流按需联结

- **已查验**　源码已改。未联结轨头、时间范围和折叠组保留分类图标。轨道按实际任务或绑定显示联结，可在原地查看差异、试渲、续答、采用和断开。单次任务采用后退出轨头。画面点选按目标推荐小字、小帧或白白。
- **已查验**　Bot 页维护跨项目配方，析木与导入面板共用偏好。工作台点名绑定用户消息及已校验的片段与时间范围，沿用原有派单、快照和候选合入机制。无工作流时将提炼入口放入顶栏菜单。
- **已通过**　前端类型、构建、静态检查和 1212 项 Node 回归，Chromium 三主题与窄窗协作验证。Java 相关 Maven 测试 98 项通过，1 项可选真实模型用例未执行。隔离工程使用协议替身和真实 Remotion，核对两项目名册、SSE、自动采用、点名和断开。详见[专项记录](backend/docs/audits/2026-12-28-工作台Bot协作.md)。
- **未执行**　未启用外部付费模型，未改动日常项目、安装桌面包或公开发布。

## 2026-12-28 · 工作流目录重设计

- **源码已改**。移除首页卡片墙，改为目录选取、节点预览和定点进入画布。窄窗合并为单栏。内置模板在预览时不写入工作流。技能地址和已导入的包独立显示，历史评估只读。
- **已查验**。工作区的制片节点、项目技能摘要和项目任务继续由画布与工作台共用。保留按修订导入、辅助技能挂载和最新成片模板提炼。预览不触发派单、渲染或项目绑定。
- **已通过**。前端 `npx tsc -b`、`npm run build`、`npm run lint`（保留 `sourceRender.ts` 第 351 行既有不可达代码警告）和 `node tests/workflow-library-ui.mjs`。已查验 Chromium 中三种主题、320 / 390 / 810 / 1440 像素窗口下的目录、模板、错误恢复及节点定位。单节点演示现在保留演示标记。
- **已查验**。前端 `node --test tests/*.test.mjs` 共 1205 项，1204 项已通过。唯一失败的断言仍使用旧的刷新依赖列表。把已采用任务编号纳入断言后，`node --test tests/workbench-element-local-submit.test.mjs` 17 项已通过。未重复执行整套测试。
- **未执行**。真实模型、第三方仓库与安装版桌面端联调需要外部引擎和真实项目。本轮仅源码，未安装、未发布。
- **已通过**。后端隔离 Maven 定向复跑 36 项，覆盖模块边界、制片摘要、成员、技能接入、缩略图取消和实时预览。先前预览进程握手超时，复跑六项均已通过。本轮未重新执行后端全量测试。

## 2026-12-28 · 工作台 Bot 协作

- **源码已改**。按 P0 → P1 → P2 推进派单基线与受限适配、项目专表与 SSE、轨道成员和协作卡、文件级合入、审片与自定义配置。三名成员可同时执行。字幕派修跟随选中问题，跨稿合入复核原字幕和替代图片，同一追问只受理一次答复。见[决策](docs/decisions/2026-12-28-工作台Bot协作.md)、[契约](frontend/docs/contracts/bots-ui.md)和[专项核验](backend/docs/audits/2026-12-28-工作台Bot协作.md)。
- **已通过**。隔离后端协议回归验证同回合先写源码再派白白、采用和 20 帧成片解码。字幕联调核对 SSE、幂等、自动采用与绑定跟随。前端构建、定向回归、三主题 Chromium 检查与后端定向测试见两端进度。
- **已通过**。真实 Remotion 三成员并行试渲后，小字和小帧的两份修改均保留，白白确认入口有效。前端 Bot 和工作台定向复跑 42 项通过。
- **已查验**。共享工作区前端分批回归 1200 项通过，3 项工作流和技能导入断言首次失败，相关测试更新后重跑三个文件 38 项已通过。初轮后端定向测试 23 项已通过。SSE 连接复用名册后，五次追问有四次在 500 毫秒内出现协作卡，一次为 680 毫秒，自动采用为 689 毫秒。详见[前端进度](frontend/docs/dev/开发进度.md)。
- **已通过**。追加四种真实引擎的字幕派单，Codex 同回合先改稿再派白白 3/3，取消至父子终态 542 毫秒。真实 Remotion 试渲后三份修改均保留，20 帧越界定位、双声道连续音量测试、Java 45 项及 Node 18 项通过。仅源码，未安装、未发布。
- **已通过**。SSE 直接推送新任务快照，工作台优先显示新卡。Chromium 五次追问为 67–111 毫秒，并行运行前端回归时五次追问为 135–228 毫秒，指定字幕自动采用为 201 毫秒。前端三主题与窄窗、生产构建、类型检查和静态检查已通过。见[浏览器复测](backend/docs/audits/2026-12-28-工作台Bot协作.md)。
- **已通过**。前端 145 个测试文件分六批运行，1206 项全部通过。后端 Node 默认运行 99 项通过，4 项可选测试跳过，单独开启嵌套时间线 MP4 回归后该项通过。文档与契约校验、Git 差异空白检查已通过。

## 2026-12-27 · 工作台对话的调用树与流式阅读

- **源码已改**。展开执行过程时，新增调用按标题、连线、步骤文字和文件标签的顺序呈现。竖线跟随换行高度，末行收在弯钩处。网页搜索和其他调用按发生顺序排列。集中收到记录时仅末尾三个标题或步骤排队，回看已有记录或开启减弱动效时直接显示。保留用户的展开偏好，折叠时显示当前可识别的动作。
- **源码已改**。只对正在输出的末段正文分批显示，按完整字素推进，收到终态立即补齐。思考段独立滚动，向上翻阅对话时暂停跟随，回到底部时接上滚动过程中新增的文字。流式表单片段暂缓显示，代码示例保留原文。
- **已通过**。前端 `npx tsc -b`、`npm run lint`（保留 `sourceRender.ts:351` 既有不可达代码警告）、`npm run build`、`node --test --test-concurrency=3 --test-timeout=90000 tests/*.test.mjs`（1,195 项，零失败、零跳过）及 `node tests/chat-motion-ui.mjs`、`node tests/workbench-streaming-ui.mjs`。
- **已查验**。Chromium 模拟流式事件下的三主题、340px 窄栏、运行与失败、空态、折叠回看及连续输出截图和动效录屏。
- **未执行**。本轮仅改前端，浏览器使用测试事件，未接真实模型或在 Electron 桌面端复测，未更新本机安装，未公开发布。

## 2026-12-27 · 四项核心体验与工程稳定性修复并集成为 `feat/v0.2.1-integrated`

- **模块一（首版制作期预览区减法 + 清爽常驻空态时间线）**：`WorkbenchMonitor.tsx` 隐藏 `monitorStatus.kind === 'running'` 左上角状态条（仅保留失败等可操作错误条）；`Workbench.tsx` 移除 `framing` 守卫里的 `!workbenchBusy && !sourceCreationBusy`，全程复用同一 `.wb-framing-paper` 画布；`MonitorStageEmpty.tsx` 精简制作中中心画布，移除与顶栏灵动岛/右栏对话重复的叙述、步数、思考数与计时器（保留 `liveStarting` 文案）；底部空态时间线改为清爽常驻壳（`MonitorTransport` 显示目标时长、`时间线 · 0 轨` 工具行、等分时间标尺与留白轨道槽）。
- **模块二（早接入实时预览 + 编译错静默保上一帧 + 时间线读写权限拆分）**：`useProjectRender.ts` 在首版制作中且 `!filmProject?.ready` 时每 4.5s 轻量轮询入口文件，就绪即接入实时预览；`MonitorVisual.tsx` 仅在 `!realRunning` 时显示编译错红条；`WorkbenchMonitor.tsx` 与 `WorkbenchTimeline.tsx` 拆分 `disabled`（只看媒体就绪）与 `editsDisabled`（制作/出片中只锁提交写操作），修复制作中轨道置灰且无法展开/点选/拖动的问题。
- **模块三（侧栏「最近创作」与全局项目状态真实化 + 实时联动）**：后端 `LocalStateStore.findLatestByProjects`、`ProjectSceneRepository.findCurrentSummaries`、`ProjectDetail.WorkState` 与 `ProjectQueryService` 批量派生真实 `workState`（零 N+1、无递归源码哈希、兼容原 `stage`）；前端新建 `projectLiveStatus.ts` 统一状态口径并在 `AppShell.tsx`、`App.tsx`、`ProjectsHome.tsx` 与 `quickSearchModel.ts` 接入灵动岛同源实时活动流与终态自动刷新。
- **模块四（自检截帧默认压缩防 24 MB 413）**：`render-shared.mjs` / `render-project.mjs` 新增 `--stills-format` 并默认输出轻量 JPEG（quality 82，默认长边 960px、硬上限 1280px，修复 `baseScale === 1` 体积兜底漏判）；`ProjectFilmRenderer.java` 显式传 `--stills-format png` 保持 `SkillIntegrationRuntimeService` 字节确定性校验兼容；`CreationProgressFrames.java` 与 `FrameAudit.java` 放宽兼容 `.jpg`/`.jpeg`；同步更新 `backend/remotion/README.md` 与 `ProjectDirectoryService.java` 指南。
- **已通过 / 已查验 / 本机已部署**。后端 `ModuleLayoutTest` + `ProjectQueryServiceWorkStateTest` + `CreationProgressFramesTest` + `FrameAuditN9Test` + `AgentGuideRuntimeTest`（43/43 通过）、Node 桥接测试（11/11 通过）、`fengmotion-server-0.1.3.jar` 打包完成；前端 `tsc -b`、`oxlint`（0 error / 1 既有 warning）、`vite build`、全量测试 1,195 项（首轮 1,176 通过，按新文案/状态口径修正 `projectLiveStatus.ts` 不再误计 `compositions`、`ProjectsHome.tsx` 保留无 `workState` 时 `读取中…`、`nav-tree.css` 去硬编码色值并同步断言后，复跑 5 个受影响套件 68 项全通过，合计 1,187 通过 / 8 跳过 / 0 失败）。已备份旧产物至 `~/.local/opt/fengmotion-desktop-v0.2.0/backups/dist-pre-v0.2.1-integrated-20261227-140453` 及 `*.backup-20261227-140453`，同步部署 `dist`（修复空态时间线头部 CSS grid 排布后 `index.html` SHA256 `2e70ffcb5607...`）、`fengmotion-server.jar`（`8ff22abf3c28...`）、`render-shared.mjs`（`76e82c68b8a8...`）与 `render-project.mjs`（`9760c74397e7...`）。隔离 Chromium + 已部署 `app/dist` + 新随包后端 JAR 实机验收：`GET /api/projects` 返回真实 `workState`（`preview_ready` / `idle`），侧栏「最近创作」准确区分 `可预览` 与 `未开始`；`light` / `dark` / `tactile` 三主题工作台均目视确认单行播控栏、`时间线 · 0 轨`、`0帧–12s` 等分标尺与干净留白轨道槽（`FAILED_REQS: []`、`BAD_RES: []`、`CONSOLE_ERRORS: 0`、`PAGE_ERRORS: 0`、无残留进程）。
- **未执行**。真实模型完整首版制作轮次（含制作中早启实时预览、写锁拆分点击、默认 JPEG 自检截帧体积实测）与公开发布。

## 2026-12-27 · 工作台单画布预览、多轨对齐与体验打磨（A + B + C）

- **方案 1（打通底层分类并还原 `876df651` 纯正媒介视觉）**：`timelineGroups.ts` 扩展背景语义词（`底板|天空|天际|薄雾|深海|夜空|星空|backdrop|sky`），`useLivePreview.ts` 对同层并行命名的 `<Sequence>` 图层改用 `categoryOf` 与后端渲染清单保持同源分类（背景 → `background` 网点，鲸鱼/水花/海浪等动效 → `shape` 紫色几何+曲线，顺序拼接镜头保持 `scene`）；`WorkbenchTimeline.tsx` 仅在类别 > 2 且总轨数 > 8 时默认折叠繁忙组；`TimelineRows.tsx` 与 `groups.css` 移除旧分支 `workbench-closure` 残留的 `.wb-tl-layer-sample` 方形缩略块与上轮临时卡片框/凹槽泳道，恢复透明无卡片媒介视觉（未出片 `scene/media` 用克制细线延续，保留 `28px` 紧凑范围条与时长显示）。
- **源码已改**。在分支 `feat/workbench-preview-ux` 落地全部三组改进：
  - **A（单画布与固定时间线骨架槽）**：移除主舞台 QA 过程图片画廊（`ProgressFrameStage`）与右下角 `wb-making-preview` 悬浮抽屉，制作期间已有 `LiveStage` 或成片保持前台稳定显示（`awaitingSketch` 显式样图确认流保留）；有 `framing` 时，空态、`running`、`liveStarting` 全程复用同一 `.wb-framing-paper` 画布并在制作中锁定画幅规格条；`WorkbenchMonitor` 常驻 `.fw-tl-split` / `.fw-tl-slot` 骨架槽（无媒体时渲染禁用 `MonitorTransport` 与空轨道床），消除首版画面/实时预览到达时的纵向跳动；统一 `.fw-live` 与 `.wb-videojs-skin` 圆角描边并增加 180ms 舞台淡入。
  - **B（多轨时间线对齐 `feat/workbench-preview-timeline`）**：恢复 `WorkbenchTimeline` → `TimelineRows` 的 `videoUrl` 与 `useFilmstripFrames` 胶片帧带（无成片时优雅回退图层样本缩略图/图标）；修复音频片段同时渲染 `AudioWaveform` 与 `SoundRibbon` 的双波形叠加问题；清理 `groups.css` 死代码 `.wb-tl-clip-progress*` 与冲突的 `[data-picked]` 重复规则，恢复 `[data-film]::after` 描边环。
  - **C（细节打磨）**：`MonitorTransport` 常驻「循环整片」与「静音」按钮槽位，实时/选区循环/空态下改为禁用并提示原因；`AiMessageBlock` 将 `turn.awaitingInfo` / `m.render?.state === 'asked'` 纳入 `asksUser`，避免寒暄或待补充轮次误显「本轮没有改动工程」分隔线；`WorkbenchMonitor` 仅在 `opening.reason === 'subject'` 时自动跳过空白片头，取消武断的 40% 位置跳转。
- **已通过**。前端 `npx tsc -b`（0 错）、`npm run lint`（`oxlint` 0 error / 1 既有 warning：`src/api/sourceRender.ts:351`）、`npm run build`、全量单元测试 1,193 项（1,183 首轮通过，2 项新测试正则/属性顺序修正后重跑 `workbench-preview-ux.test.mjs` 5/5 通过，合计 1,185 通过 / 8 跳过 / 0 失败；既有 1,188 项零回归）及 `node scripts/verify-docs-sync.mjs --working-tree`。
- **已查验 / 本机已部署**。已提交至本地分支 `feat/workbench-preview-ux`（未推送），旧 `dist` 备份于 `~/.local/opt/fengmotion-desktop-v0.2.0/backups/dist-pre-workbench-preview-ux`，新 `frontend/dist/.` 已同步至 `~/.local/opt/fengmotion-desktop-v0.2.0/app/dist/` 并核对 `index.html` SHA256 一致（`7332aeb3...`）。隔离启动真实 Electron 45.2.3 + CDP 实机验收空工程工作台：`CONSOLE_ERRORS: []`、`PAGE_ERRORS: []`、`hasPaper: true`、`hasSlot: true`（`data-empty="true"`, `h=176px`）、`overlap: false`、`qaGallery: false`、循环/静音禁用槽位稳定，`16:9` → `9:16` 切换前后 `paperRect.bottom=619` 与 `slotRect.top=715` 纹丝不动；逐张目视核对 `light` / `dark` / `tactile` 三主题与 `9:16` 竖屏截图，无重叠溢出。临时测试项目与验证进程均已清理（`ZERO LEFTOVER`）。
- **未执行**。真实模型完整创作轮次（空态 → 制作中 → 实时预览切换）与带多轨音频/已渲染 MP4 的 Electron 实机胶片条/单波形回放验收；推送远程与公开发布。

## 2026-12-27 · 修复桌面顶栏左上角窗口控制栏被拖拽层覆盖

- **源码已改 / 本机已部署**。合入 `feat/ui-v0.2.1` 后 `.fm-tb-center`（`inset: 0; z-index: 3`）覆盖 `.fm-tb-leading`（`z-index: 2`）并继承 `app-region: drag`，导致左上角三色控制按钮点击被系统拦截为拖动窗口。已将 `.fm-tb-center` 收窄为居中内容盒（`left: 50%; transform: translateX(-50%); width: fit-content`），提升 `.fm-tb-leading` / `.fm-tb-trailing` 至 `z-index: 4` 并显式标 `no-drag`，同时为 `.fm-tl-btn` 扩展 4px 透明点击热区；补充 `sidebar-rail-redesign.test.mjs` 回归断言。

## 2026-12-27 · 全量合入 5 个远程更新/新增分支并重建桌面端

- **源码已改**。在 `feat/desktop-integrated-v0.2.1` 按序合入远程全部更新/新增特性分支：
  - `origin/feat/settings-redesign`（`648d9ae2` → `e33e4b1b`）：设置页重构、托盘、随包后端参数覆盖、代理（`esbuild` 打包 `network.cjs`）、素材迁移、离线转写与创作节奏/渲染策略；保留 `window-chrome` 无边框顶栏与 `multi-harness` 精简卡片 UI。
  - `origin/feat/ui-v0.2.1`（`30a2956a` → `36cae8a2`）：顶栏横向双岛、Bot 点名与文稿投递、横拖预览/拖稿翻组/忙碌改投及灰白流光文字；保留无边框窗口控制栏与拖拽区域。
  - `origin/feat/workbench-closure`（`4ff1e4d7` → `d90c979a`）：口语改稿、实时预览退出回收与恢复、出片进度、图层样本与音频波形及上下文压缩计时/重试/释放量反馈；保留 `WorkbenchComposer` 单行输入栏与 `executionMode`。
  - `origin/feat/workbench-creator-panel`（`8a66ad7c` → `900ace54`）：工作台右栏创作单 `CreatorSheet`、起稿引导与统一视觉层级。
  - `origin/feat/workbench-preview-timeline`（`876df651` → `70da70e6`）：画面选片段、精确回看选区与批注确认、按媒介重绘轨道与短片段定位；兼容保留图层样本与真实音频波形。
  - （`origin/docs/readme-quickstart` `c837ebad` 与 `origin/main` `3932ae1e` 保持本地跟踪，未混入特性集成分支。）
- **已通过**。桌面壳 `npm run build:shell`（9 个 `.cjs` 就位，`network.cjs` 可加载）及 30/30 单测；后端定向单测（`SpeechTranscriberTest`、`SourceDraftServiceTest`、`SourceRenderJobsTest`、`LivePreviewRuntimeTest`、`ProjectFilmRendererTimeoutTest`、`TaskServiceTest` 共 68 项：67 通过、1 跳过、0 失败）、`render-concurrency.test.mjs`（5/5）及 JAR 打包（`fengmotion-server-0.1.3.jar`）；前端 `tsc -b`、`oxlint`（0 error / 1 warning）、`vite build`、1,188 项单元测试（1,180 通过、8 跳过、0 失败，含 `members.test.mjs` 与 `botProgress.test.mjs`）；修复 `settings-page-chrome.css` 合并遗留的旧 `.set-hcard*` 嵌套块后重编前端并复验 `ux-settings-persistence` + `sidebar-rail-redesign`（7/7）。
- **已查验 / 本机已部署**。已备份至 `app/*.backup-20261227-0923-pre-all-updates` 并全栈同步 `dist`、`fengmotion-server.jar`、9 个 `.cjs`、`render-shared.mjs`、`live-preview/`、`asr/`（安装 `undici@^6.29.2` 并验证 `ProxyAgent` 与 `sherpa-onnx-node` 可加载），关键产物 SHA256 一致。隔离启动真实 Electron 45.2.3（无 `FENGMOTION_API_BASE`）实测 `CONSOLE_ERRORS: []`、`PAGE_ERRORS: []`、`appRegion=drag`、`hdrHeight=40`、`noOverlap=true`、随包后端带代理与创作节奏参数就绪于 8080，逐张目视核对首页、通用设置、AI 引擎、能力服务与渲染、工作台对话与创作单截图。
- **未执行**。Windows / macOS 实机验收、真实模型整片制作与成片渲染回归、推送远程与公开发布。

## 2026-12-27 · 跟进 `feat/home-model-picker` 最新全栈提交（`b2f64686`）

- **源码已改**。在 `feat/desktop-integrated-v0.2.1` 合入 `origin/feat/home-model-picker` 最新提交 `b2f64686`（工作台重构为单行输入栏 `WorkbenchComposer` 与独立模型胶囊 `WorkbenchModelCapsule`，接入后端 `executionMode` / 模型 `executionModes` 声明）。全部 8 个后端文件及 `RightPanel.tsx` 零冲突自动合入，已融合 `selection.ts`、`useComposerEngine.ts` 与两份测试脚本。
- **验证与部署状态**：待后端单测与 JAR 打包、前端全量校验以及本机桌面端 `dist` + `fengmotion-server.jar` 同步完成后回填。

## 2026-12-27 · 跟进 `feat/home-model-picker` 最新提交（`bcdb0ef6`）

- **源码已改**。在 `feat/desktop-integrated-v0.2.1` 合入 `origin/feat/home-model-picker` 新增 2 个纯前端提交（`36d0a475` 创作首页单屏展示与局部滚动、`bcdb0ef6` 统一工作台左右栏拖拽回弹与最小宽度 `PanelDivider` / `panelWidths`）。全部业务代码零冲突自动合并。
- **验证与部署状态**：待前端全量校验与本机桌面端 `dist` 增量更新完成后回填。

## 2026-12-27 · 跟进 `feat/home-model-picker` 最新提交（`1ff3722f`）

- **源码已改**。在 `feat/desktop-integrated-v0.2.1` 合入 `origin/feat/home-model-picker` 新增 2 个提交（`dc884cbf` 零项目直达「我的创作」并支持新建命名和失败重试、`1ff3722f` 统一首页工具栏悬浮提示并让两级模型菜单向下展开），同时完整保留 `feat/multi-harness` 的强度失效拦截与恢复默认强度逻辑。
- **验证与部署状态**：待前端全量校验与本机桌面端 `dist` 增量更新完成后回填。

## 2026-12-27 · 合入首页模型选择器分支（`feat/home-model-picker` `ab46a528`）

- **源码已改**。在 `feat/desktop-integrated-v0.2.1` 合入 `origin/feat/home-model-picker`（`3d0d649c` 模型按钮与两级菜单、`1e42def0` 统一首页创作工具栏与工作台首条消息衔接、`ab46a528` 修复侧栏展开时输入栏按钮错行）。保留 `feat/multi-harness` 的 `prepareEngineSelection`、强度失效拦截/恢复默认强度逻辑与 `showModelId` 展示，融合进新拆出的 `HomeEnginePicker.tsx`、`HomeComposer.tsx` 及 `useHomeMorphMenu.ts`。
- **验证与部署状态**：待本轮前端全量校验与桌面端 `dist` 增量同步完成后回填。

## 2026-12-26 · 三分支集成与无边框一体化顶栏

- **源码已改 / 本机桌面端已更新**。在独立集成分支 `feat/desktop-integrated-v0.2.1` 合入 `origin/feat/workflow-editor`、`origin/feat/bot-employee` 与 `origin/feat/multi-harness`（`origin/docs/readme-quickstart` 仅拉取为本地分支保留）。采用跨平台无边框融合标题栏与 macOS 交通灯方案，新增桌面壳 `desktop/electron/window-chrome.ts`，在 Linux/Windows 使用 `frame: false` 隐藏系统顶部横栏、macOS 使用 `titleBarStyle: 'hidden'` 预留原生交通灯区域；Linux 读取 GTK `button-layout` 并在残缺布局（如 GNOME 默认 `appmenu:close`）时回退为左置完整三键 `close,minimize,maximize`；前端 `AppTitleBar.tsx` / `title-bar.css` / `desktopBridge.ts` 接入窗口控制 IPC、拖拽区域、失焦变灰悬停复色三色交通灯及最大化/还原态切换。
- **已通过**。桌面壳编译与 20 项单测（含 `window-chrome.test.mjs`）；前端 `tsc -b`、`oxlint`（0 warnings / 0 errors）、`vite build`、1139 项单元测试（1131 通过、8 跳过、0 失败）；后端 `mvn test-compile`、`LocalStateStoreTest` + `SourceDraftServiceTest`（25/25）及可执行 JAR 打包；`verify-docs-sync`；本机 `~/.local/opt/fengmotion-desktop-v0.2.0` 全栈同步与 8 项关键文件 SHA256 对齐。启动器 `~/.local/bin/fengmotion` 与 `~/.local/bin/fengmotion-v0.2.0` 已移除 8090 自动探测覆盖，默认拉起最新随包后端（原文件已留 `.backup-20261226-pre-integrated`）。
- **已查验**。隔离临时配置启动真实 Electron 45.2.3 桌面壳：随包后端就绪于 8080（379 条能力库、4 个内置技能），CDP 实测 `appRegion=drag`、`hdrHeight=40`、`buttons=["close","minimize","maximize"]`、`noOverlap=true`，并逐张目视核对浅色 / 深色 / 纸感三主题、悬停符号态与失焦变灰态截图。
- **未执行**。Windows / macOS 实机验收、双击标题栏最大化实机手感验证、推送远程与公开发布。
## 2026-12-27 · 工作台右侧界面第二轮打磨

- **源码已改**。起稿页居中展示可填入的示例，页签按剩余空间排列。创作单把操作放在当前步骤下方，宽栏可对照成果与项目要求。版本按需加载对应成片的封面，记录按时间呈现，项目要求区分只读原文和本机保留项。修复极窄窗口主导航挡住控制台的问题，保留现有执行流和输入框。
- **已通过** 前端类型检查、lint、生产构建、全量测试 1,129 项、定向复验 98 项和四组工作台 Chromium 回归。**已查验** 三主题、宽窄栏和同尺寸截图。[改前改后与验证范围](docs/research/2026-12-27-工作台创作单验证.md#第二轮右栏打磨)。
- **未执行** 真实模型制作、桌面安装与发布。本轮使用模拟接口和测试视频，未测生产环境抽帧耗时。

## 2026-12-27 · 工作台创作单与步骤交接

- **源码已改**。右栏保留默认对话，空白时展示可填入的示例、素材和工作流入口。新增创作单展示项目要求、引用、工作稿状态和版本，多步项目可看问题、预览或下载有效成果、定位到原步骤。普通关联画布不会自动带入第一张图的素材。修复多条旧绑定记录缺时间时的排序异常，分开显示完成和跳过数量。
- **已通过** 前端编译、静态检查、生产构建、全量测试 1,129 项（零跳过）及 Chromium 工作台与工作流库三主题回归。独立创作单用例的 API 写请求为零。步骤画布 25 项、隔离后端 12 项及生产前端连接测试库的旧记录、跳过、失败、失效和步骤定位已通过。[页面对照与验证边界](docs/research/2026-12-27-工作台创作单验证.md) · [交接决策](docs/decisions/2026-12-27-工作台创作单与工作流交接.md)。
- **未执行** 真实模型制作、本机安装与公开发布。当前为源码与隔离测试构建。
## 2026-12-27 · 按内容辨认工作台轨道

- **源码已改**。时间线按片段内容显示引号与文字、几何轮廓、网点、成片帧和音纹。轨道保留完整的时间命中范围，折叠时仍标出相邻片段的切点。预览区收拢画幅入口，播控与选段工具分行，快速切换定位弹层保留输入焦点。
- **已查验**。八轨夹具覆盖配乐和短音效并存、窄栏与紧凑轨高。单轨音纹为固定纹样，成片混音单独解码。测试音包含一秒静音，混音在该区间留白。
- **已通过**。类型检查、lint、生产构建、两份 Chromium 回归、文档与契约校验。前端 138 个测试文件分批执行，1,131 项全部通过，零跳过。[轨道复验与截图](docs/research/2026-12-27-工作台画面与时间线复验.md#按内容辨认轨道)
- **未执行**。本轮为前端布局和交互调整，未联调真实模型、重新制作或安装桌面包，未公开发布。

## 2026-12-27 · 从工作台画面定位修改范围

- **源码已改**。以工作流分支 `26103738` 为基线，调整空项目画幅与起稿入口。多轨可按暂停时刻定位，精确时间选区、拖选、逐帧检查和批注草稿使用同一范围。实时回看增加成片缩略帧校验，恢复操作移出画面。
- **已查验**。[产品审视与复验截图](docs/research/2026-12-27-工作台画面与时间线复验.md)覆盖空项目、同帧重叠、恢复提示、窄窗与三主题。[定位决策](docs/decisions/2026-12-27-工作台从画面定位修改范围.md)记录片尾、参考轨与草稿边界。
- **已通过**。Chromium 使用仓库 MP4、模拟项目及实时消息验证定位、批注、循环指令、规格持久化和失败重试。前端全量测试 1,130 项已通过，零跳过。命令见[开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**。本轮只改前端，未连接真实模型重新制作，未安装桌面包或公开发布。

## 2026-12-26 · 工作流编辑台逐项复验

- **源码已改**。项目关联与默认技能分开操作，按技能设置时校验旧绑定。运行记录与检查器互斥，窄窗分区取景。补充断线接回、取消终态和返工后的审片状态。
- **已通过**。隔离项目从 Chromium 选择项目、设定内置技能、编辑、停止、重新制作、刷新接回、播放审片、按原版交付及下载。四种停止时序另有自动化覆盖。[逐项证据与边界](docs/research/2026-12-26-工作流编辑台复验.md)。
- **未执行**。桌面安装包、推送、合并和公开发布。

## 2026-12-26 · 从外部技能生成步骤工作流

- **源码已改**。导入清单提供「生成工作流」。后端复用已保存说明，按包内声明、原文规则或无工具文本模型整理新说明。只有检查就绪的视频步骤可进入编辑器，绑定和制作仍须分别操作。
- **已通过**。空库导入官方 Remotion 技能，自动生成分镜与工程两步。真实模型逐步完成，工作台渲染《Light Below》，浏览器下载与服务端 MP4 逐字节相同。见[自动解析与出片验收](backend/docs/audits/2026-12-26-外部技能自动解析与出片.md)。
- **已查验**。三主题宽窄窗。官方字幕技能触发文本模型不可用，保留原说明，未创建工作流。本机未验证通用文本模型成功返回。仅源码与隔离构建，未安装或发布。

## 2026-12-26 · GitHub 外部技能导入与真实出片

- **源码已改**。工作流关联项目后，步骤编辑器等项目绑定匹配再读台账。新增回归用例覆盖新绑定写入前不读、写入后自动加载。
- **已通过**。从 GitHub 导入 Remotion 官方技能，130 个文件与固定提交一致。手动配置两步，真实模型完成分镜和纸飞机工程，Remotion 渲染 96 帧，重启后能逐项下载三份成果及原版视频。另一个空库复测首次绑定和重复导入。见[外部技能验收](backend/docs/audits/2026-12-26-外部技能导入与真实出片.md)。
- **已查验**。三主题宽窄窗截图和 9 帧成片。仅源码及隔离构建，未安装、未发布。

## 2026-12-26 · 多步技能真实制作和出片

- **源码已改**。首次执行技能步骤时按台账中的原始需求初始化新项目，重试和后续步骤保留原文。前面步骤全被手动跳过时仍需写明需求或附上素材。独立作业不再提示补存到聊天，关闭预览时先给 Node 时间回收子进程。
- **已通过**。隔离项目《月升》经两次真实 Codex 制作，从分镜稿生成工程并在工作台渲染。5 份登记产物逐一核对，服务换端口后重新下载 v1，内容一致。后端定向测试 86 项，前端步骤测试 42 项。见[专项验收](backend/docs/audits/2026-12-26-多步技能真实制作与渲染验收.md)。
- **已查验**。三主题宽窄窗的步骤完成态和空需求拦截，成片抽查 6 帧。仅源码与隔离构建，未安装、未发布。

## 2026-12-26 · 工作流真实制作、审片与下载

- **源码已改**。画布从等待交付节点定位审片，展示对应版本的播放器。保存同版通过结论后可交付，成功直接显示产物。回看和下载使用当前服务地址与原项目路径。小窗工具栏避让检查器。
- **已通过**。隔离项目《潮汐》使用 Codex 真实制作，关闭页面后接回原任务，Remotion 输出 120 帧。服务换端口后播放，临时缺片时交付受阻，恢复文件后原版交付成功，下载内容逐字节一致。见[验收记录](backend/docs/audits/2026-12-26-工作流真实制作与渲染验收.md)。
- **已通过**。前端 lint、类型检查、生产构建及 1114 项单元测试。三主题浏览器脚本首次在项目列表触发溢出断言，随后两次重跑已通过。新增显式在线脚本，两秒片在修正 FFprobe 额外字段断言后分段核对。
- **已查验**。抽查成片 6 帧和三主题宽窄窗截图。仅源码与隔离构建，未部署、未发布。

## 2026-12-26 · 工作流编辑台与项目绑定

- **源码已改**。普通画布关联项目和项目默认技能分开。工作台重新读取当前绑定，缺失定义按项目补读。内置引用进入技能概览，固定步骤使用独立的草稿与附件。引用保护、替换和解绑由后端在项目准入范围内核对。见[执行边界](docs/decisions/2026-12-26-工作流关联与执行边界.md)与[前端进度](frontend/docs/dev/开发进度.md)。
- **已通过**。隔离后端 Maven 测试 8 类 66 项及离线打包。Chromium 连接临时数据库和本轮后端，核对内置技能绑定、新建关联画布保留原默认、旧绑定冲突和活动引用删除均返回 409、删除当前技能先解绑再软删除，回读确认普通画布仍在。联调未创建制作作业。
- **已通过**。前端类型检查、Lint、生产构建、分批单元测试、技能步骤浏览器回归和三主题工作流库脚本。**已查验** 三主题宽窄窗自由画布、详情面板和技能步骤截图。**未执行** 真实收费模型、实际视频渲染下载、桌面安装与跨进程崩溃恢复。仅源码和隔离构建，未部署、未发布。

## 2026-12-26 · 工作台工程派遣与工作稿应用

- **已通过**。三类交付均从角色页点击采用并核对工作稿与实际渲染帧。手动稿件追加到项目方案。已查验修正后的 48 张手动场景、72 张工程场景与 3 张悬停截图，见[独立复评与验证范围](frontend/docs/dev/开发进度.md)。仅更新源码与隔离构建，未安装、未发布。

- **已通过**。工作台按任务编号合并重复委托和进度记录，按实际能力显示小字、小帧或白白，区分交付、应用、停止与失败。前端全量 1,115 项通过。

- **已通过**。双轨字幕只问一次。真实 Codex 在原会话接续选择后仅调整主轨，原副轨与引用保留。三类工程任务均核对了失败后修正、运行中停止、追问、手动采用与回退、旧稿拦截。完整 Maven package 共 1,411 项，1,408 项通过、3 项按条件跳过。详见[分项记录](backend/docs/audits/2026-12-26-Bot工程验收.md)。

- **已通过**。白白在真实 Codex 回合中修复入口和合成，试渲首、中、尾帧。独立出片并完整解码 20 帧。三类能力各自完成双项目并发、重启后读取候选、跨项目拒绝与分别写回，后者使用协议替身。详见[工程核验](backend/docs/audits/2026-12-26-Bot工程验收.md)。

- **源码已改**。小帧在项目副本中核对静态引用，只接受用户确认的替代图、画面附件或原件指纹。多选须先追问。已通过定向素材测试与真实 Codex 工作稿应用。

- **源码已改**。Codex 改稿回合把工程委托交给独立副本。工作台取回试渲结果并复核指纹后才能写回。候选、已应用工作稿和成片版本各自记录。仅隔离验收，未部署、未发布。
- **已通过**。真实 Codex 派遣小字，为已引用的字幕生成 JSON 和 SRT，同一时间点从一行变为两行，原文、时码与原轨保留。定向 Maven 打包 35 项通过、1 项在线用例按开关跳过。见[工程验收记录](backend/docs/audits/2026-12-26-Bot工程验收.md)。

## 2026-12-26 · Bot 第一阶段浏览器与项目隔离验收

- **源码已改**。工作台摘要标明小字参与的字幕检查，可展开查看执行记录。手动任务确认卡标明输出范围。修复取消选人后跨项目误开分配卡，成员删除前说明影响所有项目。角色记录显示所选答案。分镜正文与完成稿一致时，即使该轮先查过资料也可以预览。
- **源码已改**。成员的消息读写带当前项目，服务端在读取、幂等回放和写入前核对会话。最近 20 轮按成员和项目分别保留，活动任务、状态未知的任务和已采用原文额外保留。明确被拒绝的创作请求不再接回同编号旧结果。
- **已通过**。隔离 Chromium 从工作台输入框触发真实 Codex 派遣小字。四行字幕的检查结果、输入指纹、父消息、会话、项目和工作稿均已核对。另测小羽跨两个项目的六轮对话，含追问、采用、提问卡、停止及返回原项目。详见[专项记录](backend/docs/audits/2026-12-26-Bot派遣核验.md)。
- **已通过**。前端类型检查、Lint、构建和 1106 项测试。后端全量打包 1385 项中 1382 项通过，3 项按条件跳过。单独运行真实 Codex 协议与任务专项 10 项通过。后端 Node 桥接默认 91 项通过，补跑 Chromium 渲染 3 项通过。
- **已查验**。对话、角色资料和任务确认在浅色、深色、触感主题及两种窗口尺寸下的 18 张截图。自动检查的报告属于工作台回合，手动采用写入项目方案。仅隔离运行，未部署、未发布。

## 2026-12-26 · 多引擎工作台出片

- **源码已改**。首页与工作台区分思考强度待确认和失效。失效时保留草稿，首页按钮和回车均阻止提交。调整窄窗设置导航、长模型列表和状态文案。OpenCode 参数查询单独预留 ACP 冷启动时间。
- **已通过** Codex Astra / high《SUNRISE》和 OpenCode GLM 5.4 / high《NIGHT TIDE》。各从首页提交一次，作业正常完成，工作台播放、出片和下载均已核验。每片首版 1280 × 720、30 fps、150 帧。已查验抽帧与隔离库记录。中断保留稿单列，见[参数矩阵和两片验收](backend/docs/audits/2026-12-26-四引擎参数与出片.md#工作台出片)。
- **已通过** 前端单元测试 1,106 项，Java 全量复跑 1,391 项、跳过 3 项，后端 Node 91 项、跳过 4 项。已查验三主题 24 张截图，见[前端进度](frontend/docs/dev/开发进度.md)。仅本地隔离构建和实测，未部署、未发布。

## 2026-12-26 · 多模型与强度实测

- **源码已改**。区分普通探测与 OpenCode、DSH 目录冷启动时限，矩阵验收保留逐项截图并精确核对标记。
- **已通过**。四引擎共 16 个真实回合与 Java 定向 44 项。已查验进程入参或协议回读、助手与作业记录，见[逐项证据](backend/docs/audits/2026-12-26-四引擎参数与出片.md)。未部署、未发布。

## 2026-12-26 · 引擎选择界面

- **源码已改**。首页、设置和工作台共用键盘可操作的强度控件。旧档位失效时保留原选择并允许显式恢复。设置默认项置顶，工作台按引擎折叠并支持跨组搜索。
- **已通过**。前端类型检查、Lint、生产构建、14 项定向测试及 Chromium 三入口、三主题宽窄窗回归。**已查验** 18 个基准场景和长名称、失效档位。仅源码与隔离构建，未部署、未发布。

## 2026-12-26 · 四引擎发现、模型选择与真实回复

- **源码已改**。桌面与后端仅登记 DeepSeek Harness、Codex、Claude Code、OpenCode。AGY 仅保留前端不可用说明。Codex 启动与历史用量读取共用配置目录，DSH 自动读取本机路由并单独设置 SDK 目录超时。详见[接入决策](docs/decisions/2026-12-26-四引擎本机配置.md)。
- **已通过**。Linux 隔离服务和 Chromium 首页分别验证 Codex Astra / medium、DSH Flash-1214 / max、OpenCode GLM 5.4 / high、Claude Code default / medium。请求、作业、唯一助手回复和参数证据见[联调记录](backend/docs/audits/2026-12-26-四引擎联调.md)。
- **已通过**。Java 全量 1,389 项通过、3 项跳过。后端 Node 91 项通过、4 项跳过。前端 1,106 项、桌面 CLI 10 项通过。
- **已查验**。本机四个 CLI 均能发现。首页首次发送等待目录与显式强度，支持撤回。设置页切换默认强度会同步完整选择。已查验三主题与窄窗截图。
- **未执行**。其余模型组合、桌面图标启动、跨平台安装与视频制作未执行。仅源码和隔离构建，未部署、未发布。

## 2026-12-27 · 工作台单行输入栏与运行模式

- **源码已改**。输入栏用独立 React 组件承载七个操作入口，宽栏显示文字，窄栏使用图标和统一提示。项目目录随项目绑定，支持搜索并插入相对路径、切换制作与只读讨论、查看和压缩上下文。
- **已查验**。工作台独立实现模型胶囊，采用原位展开、两级列表和星点滑轨交互。浏览引擎不会改动当前选择，选中模型后收起。拖动时只预览，松手按模型支持的档位提交。工作台不请求旧输入框脚本。
- **源码已改**。模型目录提供可用运行模式。工作台按引擎和模型校验选择，Codex 逐轮指定速度，Claude 进程按模式区分。任务保留原选择用于重试。
- **已通过**。前端类型检查、Lint、生产构建和 1104 项 Node 测试（含补跑的 8 项浏览器测试）。后端 Maven 定向测试 42 项，Node 桥接测试 91 项通过、4 项跳过。Chromium 本地模拟覆盖草稿恢复、只读与制作切换、模型选择、上下文刷新和运行中排队。已查验 Codex 快速制作、Claude Ultracode 只读讨论各自的请求体。
- **已查验**。浅色、深色、触感三主题下的宽栏、默认栏和 216px 窄栏截图。单行布局按容器宽度收起辅助文字。已通过滑轨拖动、键盘调档、逐级返回、跨引擎搜索与 ACP 模型选项回归。
- **未执行**。使用本地接口和引擎替身，未发起真实付费调用，未更新桌面安装，未发布。

## 2026-12-27 · 工作台双侧调宽

- **源码已改**。两侧展开下限统一为 216px，拖过边界时手柄回弹。工作台通过栏顶按钮收起为 48px 图标栏，其他页面继续支持拖动折叠。
- **源码已改**。调整左栏不再清空右栏的会话宽度。窄栏优先显示页签文字，精简新项目引导，补全收起、展开及最近项目的悬浮提示。
- **已通过**。前端类型检查、Lint、生产构建、1104 项 Node 测试与三主题 Chromium 分栏回归。1440×796 先缩右栏再缩左栏，左右均为 216px，项目卡与输入框均为 206px，画布从旧版 894px 恢复至 992px。
- **已查验**。同视口对比拖动截图，手柄越界时不盖住侧栏文字。窄窗保留停靠栏与抽屉，回合菜单和多会话切换可同时使用。
- **未执行**。使用本地模拟数据，未连接真实模型，未更新桌面安装，未发布。

## 2026-12-27 · 我的创作单屏布局

- **源码已改**。「我的创作」按面板可用空间布局。宽窗左侧显示创作概览与近期定格，右侧显示手头作品和近期脉络。窄窗通过「近期作品」与「创作概览」切换，零项目直接显示概览。
- **源码已改**。新建和目录入口常驻。内容溢出时只滚动所在区域，矮窗避免作品栏与列表嵌套滚动。目录的搜索、筛选和视图按钮固定，滚动位置按结果区保存和恢复。
- **已通过**。前端类型检查、Lint、生产构建、1104 项 Node 测试及 6 组创作首页 Chromium 场景。20 个模拟项目在 1280×720 下可同屏显示汇总、手头作品、4 张近期定格和 6 条近期脉络。320×568 下滚动当前分区时新建入口保持原位。
- **已查验**。三主题截图覆盖空库、读取失败、近期项目、固定日期和目录。工作流联合回归在改动前后均超时于工作稿错误提示，单独运行其中的项目目录用例已通过。
- **未执行**。浏览器使用模拟数据，未连接真实项目，未更新桌面安装，未发布。

## 2026-12-27 · 我的创作零项目首页与新建项目

- **源码已改**。项目列表为空时直接显示时光汇总，清除旧筛选条件，保留真正的读取失败提示。刷新和后退可回到「我的创作」，旧的带项目链接仍直达工作台。
- **源码已改**。侧栏与项目页共用命名框，确认后创建项目和首个对话。相同名称重试复用建项请求，项目已保存时仅检查并补建首个对话，也可稍后从列表打开。
- **已通过**。`projects-home-ui.mjs` 五组 Chromium 场景覆盖首次进入、创建、重试、稍后打开和归档最后一项。`home-send-ui.mjs` 七个发送场景保持原有行为。
- **已通过**。在独立的 Spring Boot 与 SQLite 环境中，分别模拟首次创建对话失败、项目和对话各自保存后丢失响应。两组场景重试后均只有一个项目和一条对话，返回并刷新仍可看到作品。
- **已查验**。浅色主题 1500×860 前后截图、深色与触感主题、390px 窄窗、命名和失败重试界面。
- **已通过**。独立核验本次前端改动，类型检查、Lint、生产构建、1104 项 Node 测试及文档同步校验均通过。
- **未执行**。本轮验证聚焦项目和会话，未调用模型制作视频，未更新桌面安装，未发布。

## 2026-12-27 · 首页悬浮提示与模型菜单

- **源码已改**。首页的附件、项目、技能、模型与发送按钮统一使用共享提示，保留附件计数、发送快捷键和禁用原因。引擎与模型列表都从按钮下方展开，短窗口为列表留出滚动空间。悬停在菜单提示上时按一次 Esc 即可关闭菜单并返回按钮。
- **已通过**。独立验证覆盖类型检查、Lint、生产构建、1103 项前端单测、首页菜单、发送交接、AI 与字幕状态三组 Chromium 回归及文档校验。项目页更新后在分支上补跑构建、79 项相关单测、首页菜单与发送交接回归。
- **已查验**。同一组模拟目录下核对桌面、窄窗和多行草稿，切换两级目录时顶部保持原位。
- **未执行**。本次只改前端，未连接真实引擎，未更新桌面安装，未发布。

## 2026-12-27 · 首页工具栏错行修复

- **源码已改**。首页根据输入卡和模型区域的实际宽度调整按钮间距与辅助信息。双栏桌面下五个按钮保持同一行，输入卡窄于 360px 时两行左右对齐。长项目名与技能名按可用空间省略，发送流程保持原样。
- **已查验**。浅色主题、侧栏展开、1280×800 窗口下，默认输入卡从 161px 收回到 120px。对照检查深色、触感主题、窄窗及已选长名称的截图。
- **已通过**。类型检查、Lint、生产构建、1103 项 Node 测试、首页菜单、发送交接与 AI 状态三组 Chromium 回归，以及文档同步校验。
- **未执行**。本次使用本地模拟接口，未联调真实模型或更新 Electron 安装包，未发布。

## 2026-12-27 · 首页工具栏与发送过渡

- **源码已改**。附件和项目菜单改用共享下拉组件，技能与项目选择统一反馈。项目和会话就绪后，输入卡收拢到对应会话的首条消息。只有附件或消息迟迟未出现时移到输入区。减弱动效时直接切换，切页或用户操作会结束动画。工作台预留输入框的初始高度，避免对话区在加载时被撑开。
- **已通过**。前端类型检查、Lint、生产构建、全量 Node 测试（1103/1103）及 `home-ui.mjs`、`ai-states-ui.mjs`、`home-send-ui.mjs` 的 Chromium 回归。**已查验**。同数据三主题前后截图和录屏，检查卡片起点、消息位置、窄窗完整标签与失败后的草稿。
- **未执行**。浏览器使用本地接口替身，未用真实模型制作，未更新桌面安装，未发布。

## 2026-12-26 · 首页模型按钮与两级菜单

- **源码已改**。首页独立的 `HomeEnginePicker` 将接入状态放到品牌图标旁，突出型号与思考强度。一级区分已接入和待配置的引擎，二级提供模型搜索、强度调整与单项重测。两级菜单沿用同一展开方向。只有选用可用目录中的模型才切换引擎，浏览、返回和重测不改全局选择。
- **已通过**。前端类型检查、Lint、生产构建、全量 Node 测试 1103/1103，以及 `home-ui.mjs`、`ai-states-ui.mjs` 两组 Chromium 回归。**已查验**。同一组本地模拟数据下的三主题前后截图，另查验长名称、离线、空目录与缓存只读状态。
- **未执行**。本次只改首页，浏览器回归拦截接口，未接真实引擎发起创作。未更新桌面安装，未发布。
## 2026-12-27 · 设置第二阶段补齐

- 源码已改。新增素材库复制校验和切换、系统与自定义代理、硬件编码选择、离线模型下载和删除、入库转写、DSH_HOME 和新项目首轮创作节奏。见[桌面网络与迁移决策](docs/decisions/2026-12-27-桌面网络与素材迁移.md)及[设置契约](frontend/docs/contracts/settings-ui.md)。
- 已通过前端 lint、类型检查、生产构建和 1105 项测试，桌面壳编译和 24 项测试。已通过后端 Java 打包（1387 项，跳过 3 项）、Node 回归（102 项通过，跳过 4 项）、隔离 JAR 接口和两档 H.264 短片输出。已查验三主题 1440、560、420 像素宽度。桌面交互使用测试桥，离线识别使用测试脚本。
- 未执行跨平台安装、真实账号、完整模型识别、实际硬件编码器及大库跨盘迁移验收。详见[专项核验](backend/docs/audits/2026-12-27-设置与本机能力.md)。未部署、未发布。

## 2026-12-27 · 桌面设置与本机存储

- 源码已改。桌面壳增加托盘、成片导出与定位、打包态更新检查偏好。随包后端增加新工程根目录、四种 CLI 与 CODEX_HOME、单轮超时、渲染并发、Chrome 与素材 FFmpeg 路径、离线语音模型状态和按需下载配置。复用现有启动参数，未新增 HTTP 接口。
- 存储按当前工程目录、去重素材、模型与可再生成缓存分列。清理前确认，保留成片、工作稿、近期打包副本与未识别目录。外部服务使用系统凭据加密，前端只读取状态。详见[桌面偏好边界](docs/decisions/2026-12-27-桌面偏好与凭据.md)。
- 已通过前端 lint、类型检查、生产构建与全部 138 个测试文件（分三批 373 + 389 + 343，共 1105 项）。窄窗细调后另跑 28 项已通过。桌面壳编译和 18 项测试已通过。已查验三主题宽窄窗，桌面交互使用隔离目录与测试桥。未执行跨平台安装、实际托盘、真实外部凭据、模型下载与出片验收。未部署，未发布。

## 2026-12-27 · 设置收敛与本机诊断

- 源码已改。全局设置仅保留长期偏好，创作规格与风格退出备份。工作台单独记忆整片循环、选区循环、静音、时间格式和轨高，更多菜单重置当前项目布局。关于页折叠服务诊断与缓存排查，随包后端可打开数据目录和日志。
- 已查验 Chromium 三主题 1440×900 与 560×760，覆盖启动选择、搜索空态、思考过程偏好和服务离线。已通过前端类型、lint、生产构建与桌面壳编译。前端全量初跑 1104/1105，流式用例原来固定要求展开，补测偏好两态后相关 6 项与设置等 9 项已通过。未执行系统通知实机送达、真实出片及打包安装。未发布。
## 2026-12-27 · 顶栏机器人与创作动态

- **源码已改**。主岛仅对正在执行的阶段文字显示灰白流光，项目名、成员名和计时器保持原样。小字按核对阶段单独判断。收起、减弱动效或强制颜色模式下关闭流光。
- **源码已改**。顶栏机器人保持 30px 高，只横向伸缩。主岛显示本窗口观察到的改稿、答复、Bot、工作流创作步骤和手动出片，优先提示待补充和异常。并行时可悬停右岛预览、点击切换。横拖主岛可提前查看目标任务或最近项目，松手切换，拖回取消。窄窗优先保留当前状态。收起后用分段环表示活动，空闲时可继续最近项目、新建和搜索。见[决策与调研](docs/decisions/2026-12-27-顶栏创作动态.md)。
- **源码已改**。点成员头像、长按机器人或聚焦后按 `Shift+Enter` 可点名。成员较多时可点右岛翻组，拖稿时也可在右岛停留翻组。文稿拖到岛上稍停后，横移选中头像并松手即可预填任务卡。直接放下或粘贴仍需选人。忙碌成员带有时钟标记，松手后可保留文稿换人。沿用项目时长和已有草稿，由用户确认发送。小字的字幕字数核对回执只更新原工作台任务。
- **已通过**。前端类型检查、Lint 和生产构建。前端测试分批通过 1,112 项，另有 3 项 Bot 回执测试通过。隔离 Chromium 交互回归已通过。**已查验**。三主题流光、320px 至 1340px、空态、双岛预览、成员点名、错误与完成截图。
- **未执行**。在线模型、实际成片和 Electron 安装包验收。仅源码，未发布。
## 2026-12-26 · 工作台上下文压缩

- **源码已改**。用量圆环、「＋」菜单和压缩按钮共用上下收拢图标。可固定的卡片常显各项用量，展示压缩说明、禁用原因、已等待时间及实测释放量。增加读取重试、压缩重试与重复提交保护。保持原有 Codex、Claude 支持范围。
- **已通过**。后端 `SessionCompactControllerTest` 验证项目互斥、按引擎读取用量及压缩结果回查。前端构建、类型、静态检查、1121 项测试和三主题宽窄窗 Chromium 定向回归详见[开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**。使用隔离测试替身，未对真实引擎会话执行压缩。未更新桌面安装，未发布。

## 2026-12-26 · 多轨取样和九秒三镜头核验

- **源码已改**。主画面独占整片帧带。实时预览采集独立图层透明缩略图与本地音频波形，合并已确认的单媒体容器。切回同版成片只按唯一匹配复用显示样本。
- **已查验**。隔离环境从首页输入「做个九秒短片，三个镜头依次拍日出、帆船、灯塔，配海浪声」，选择已接入的 Codex。通过工作台生成、预览、出片、下载。实时轨上飞鸟与海面贯穿全片，白帆和灯塔依次占用同一行，海浪声独立成轨。点击两段实时定位到第 90、180 帧，成片定位到 3、6 秒。切点按钮按 0 → 3 → 6 → 3 秒往返。极光火车工作稿和同版成片均为 10 条画面轨、1 条音轨。三主题 1440×900 与 860×760 宽窄窗截图及下载物留在忽略目录 `target/multi/`。
- **已通过**。下载文件完整解码，H.264、1920×1080、30 fps、270 帧，双声道 AAC。前端全量 1121 项、定向 76 项、类型检查、静态检查及生产构建均已通过。独立 Chromium 回归核对两层样本像素及嵌套媒体。详见[前端开发进度](frontend/docs/dev/开发进度.md)。
- **未执行**。未更换桌面安装或常驻服务，未发布。无匹配样本时沿用名称和时段，不从成片猜测素材。

## 2026-12-26 · 工作台口语改稿、预览恢复与出片

- **源码已改**。提问和记录按会话显示等待或已提问，主动重试区分中断与状态未明。预览断线、首次编译失败、指定画面缺失与成片加载失败均有恢复路径。出片报告实际百分比，进度持续推进时限额延长一次。窄窗导航和控制台使用居中悬浮窗，带操作的提示避开输入区。
- **已查验**。沿用已有首版和项目副本，通过工作台完成两轮真实改稿、预览播放、超时重试、刷新接回及下载。v3 在默认时限策略下用时 22 分 31 秒，日志只有一次受理。三主题宽窄窗及遮挡复核详见[核验记录](backend/docs/audits/2026-12-26-工作台制作与恢复.md)。
- **已通过**。前端类型、Lint、构建、1117 项测试和工作台第三至第五轮浏览器回归。后端隔离打包通过 1384 项、跳过 3 项。Node 常规 91 项与额外开启的 4 项浏览器测试已通过。三版下载文件均可完整解码。
- **未执行**。本轮未从空白工程重做首版，未替换常驻服务、安装桌面包或发布。

## 2026-12-26 · 工作台派遣 Bot 第一阶段

- **源码已改**。工作台 Codex 改稿请求显式启用动态工具。小字接收正文和每行字数限制，独立核对后交付 JSON。父作业沿用原项目写入权，Bot 无需额外创作作业。未改页面布局。
- **已通过**。隔离项目实测 GPT-6.3 Astra / medium 自动发现、派遣、查询、取回，原请求重复提交只交付一份报告。真实模型另测排队取消和冷续接。63 项后端专项及打包通过。前端类型检查、Lint、生产构建及分批 1102 项测试通过。后端 Node 测试 91 项通过，4 项显式浏览器渲染用例未启用。见[核验记录](backend/docs/audits/2026-12-26-Bot派遣核验.md)。
- **未执行**。本轮止于受限字数报告。语义断行、字幕文件应用与视频预览属于 P0-2。仅源码与隔离构建，未部署或发布。

## 2026-12-26 · Bot 真实模型验收

- **源码已改**。小羽在普通追问下曾只给文字选项，界面把列表当成可采用稿。只读 Bot 现在通过作业 `intent` 提供选项卡规则，用户无需描述格式。消息与草稿保持原样。测试固定 Codex `gpt-6.3-astra` / medium，未改变日常引擎选择，未部署、未发布。
- **已通过**。[在线验收](frontend/tests/bots-live.browser.mjs) 改用日常说法。在独立项目中，小羽按项目时长生成分镜，追问「茶篮上那个小细节」时将蓝丝带写进旁白。手动采用只追加新版一次。第三轮显示晨雾和夕阳两项，点选晨雾后生成对应旁白，第五轮从执行流停止，项目笔记不变。
- **已查验**。五条 Codex `turn_context` 均为指定模型和强度。隔离库中十条会话消息均未夹带规则，作答轮的作业也未追加规则。复测期间曾有一次只收到计划条目、未返回正文，补充直接交付正文的指示后重新跑通，未验证长期稳定性。
- **已通过**。前端类型检查、Lint、生产构建及 46 项 Bot 专项。全量测试分两段合计 1101 项通过，续跑与对照记录见[前端开发进度](frontend/docs/dev/开发进度.md)。

## 2026-12-26 · 工作台第四轮收口（窄窗居中悬浮窗、双版对比/实时编辑加固、三库会话隔离与场景精修防丢稿）

- **源码已改**。四路多模型（Codex-FM / OpenCode / Antigravity / DeepSeek Harness）只读深审后按独占写集并行实现，并经三路跨模型交叉复核与真机截图目视核对收口全部阻断与边界问题：
  - **窄窗控制台居中悬浮窗与会话/草稿/Bot 隔离**：[topbar-tabs.css](frontend/src/features/workbench/styles/open-workbench/topbar-tabs.css) 与 [columns.css](frontend/src/features/workbench/styles/open-workbench/columns.css) 将 `≤960px` 窄窗 `.open-workbench-conversation` 由右侧贴边抽屉统一改为顶栏以下几何居中的 `16px` 圆角悬浮窗（避开 `40px` 标题栏遮挡、同步浅/深/触感三主题描边与投影，编辑态除外），并去除 `961–1023px` 停靠列多余左框线；[useReviewContext.ts](frontend/src/features/workbench/hooks/review/useReviewContext.ts) 为三库引用补齐 `(projectId, sessionId)` 会话隔离桶；[RightPanel.tsx](frontend/src/features/workbench/components/RightPanel.tsx) 按 `usageKey` 隔离上下文压缩锁、排队项快照 `mode`、只读提问卡前置校验、发送快照/失败回填/成功撤下三库与 `+` 上传引用并按 `sessionDraft.key` 隔离草稿同步不误删默认种子；[draftReferences.ts](frontend/src/features/workbench/model/draftReferences.ts) / [submitFilmCorrection.ts](frontend/src/features/workbench/services/submitFilmCorrection.ts) 拦截旧草稿无真实 `assetId` 的合成参考片并持久化 `refAvoid`；[draftImages.ts](frontend/src/features/chat/model/draft/draftImages.ts) 与 [useBoundSession.ts](frontend/src/features/workbench/hooks/session/useBoundSession.ts) 支持大截图 `previewImage` IndexedDB 外存、清理同步摘除内存槽位、异步读回期间改文字保留 `imageToken` 及 `__draft__` 换键完整迁移；删除零引用死组件 `ModifySettingsPanel.tsx`，[App.tsx](frontend/src/app/App.tsx) / [ProjectBotMenu.tsx](frontend/src/features/bots/components/ProjectBotMenu.tsx) / [botRunner.ts](frontend/src/features/bots/services/botRunner.ts) 修复 Bot 返回钉住态归属校验与离开自动释放、`unknown` 态始终可重读、首条消息失败回收空会话与按 `[adoptionId, mode]` 去重。
  - **双版对比、实时辅助线、取帧取消与直接编辑加固**：[WorkbenchPreviewCompare.tsx](frontend/src/features/workbench/components/WorkbenchPreviewCompare.tsx) 与 [useStageVisuals.ts](frontend/src/features/workbench/hooks/stage/useStageVisuals.ts) 修复 React 19 StrictMode 首次挂载清 `src`、单主时钟同步与双版不同时长初始对齐/结束夹紧、`onDiscuss` 透传真图元与 `±0.35s` 框选可见窗口、优先对比 `[viewedPreview, newest]`；[MonitorVisual.tsx](frontend/src/features/workbench/components/stage/MonitorVisual.tsx) 与 [MonitorOverlayGuides.tsx](frontend/src/features/workbench/components/MonitorOverlayGuides.tsx) 为实时预览补齐辅助线并以 `film:`/`guides:` 独立 key 彻底消除成片换版残留重复 `<video>`；[useTargetReferences.ts](frontend/src/features/workbench/hooks/modify-target/useTargetReferences.ts) 与 [TopBarTools.tsx](frontend/src/features/workbench/components/topbar/TopBarTools.tsx) 透传 `live.capture` 并禁止实时态回退读取成片，PNG 导出改走 `toBlob` + 文件名清洗；[sourceRender.ts](frontend/src/api/sourceRender.ts) / [useLivePreview.ts](frontend/src/features/workbench/hooks/stage/useLivePreview.ts) / [HistoricalLivePreviewDialog.tsx](frontend/src/features/workbench/components/HistoricalLivePreviewDialog.tsx) / [LiveEditBar.tsx](frontend/src/features/workbench/components/stage/live-edit/LiveEditBar.tsx) / [fields.tsx](frontend/src/features/workbench/components/stage/live-edit/fields.tsx) 补齐后台取帧 `AbortSignal`、消除快关快开启停循环死锁并返回 `DELETE` Promise、统一 `settleCommit` 防止原址刷新或丢回执导致写回锁死、历史预览续期更新地址及禁用/失活预览回滚；[AnnotationDetails.tsx](frontend/src/features/workbench/components/rightpanel/AnnotationDetails.tsx) / [annotationItems.ts](frontend/src/features/workbench/model/annotationItems.ts) / [useAnnotationItems.ts](frontend/src/features/workbench/hooks/modify-target/useAnnotationItems.ts) / [FrameShortcut.tsx](frontend/src/features/workbench/components/rightpanel/FrameShortcut.tsx) 修复批注删除、Esc 穿透与切媒体清画布。
  - **工作台主控接线、场景精修防丢稿与画面规格串行保存**：[Workbench.tsx](frontend/src/features/workbench/Workbench.tsx)、[WorkbenchTopBar.tsx](frontend/src/features/workbench/components/WorkbenchTopBar.tsx)、[WorkbenchConsole.tsx](frontend/src/features/workbench/components/console/WorkbenchConsole.tsx)、[TopBarElements.tsx](frontend/src/features/workbench/components/topbar/TopBarElements.tsx)、[useElementInspector.ts](frontend/src/features/workbench/hooks/stage/useElementInspector.ts) 补齐对比引用写回 `targetSnapshot`/代际刷新、切换草稿键清理局部目标、顶栏独立「打开场景编辑器」入口与「···」菜单中「源码异常恢复」去重、放开 `placement === null` 列表文字编辑；[SceneEditorWorkspace.tsx](frontend/src/features/scene-editor/SceneEditorWorkspace.tsx)、[document.ts](frontend/src/features/scene-editor/model/document.ts)、[sceneEditorService.ts](frontend/src/features/scene-editor/services/sceneEditorService.ts)、[sceneRender.ts](frontend/src/features/scene-editor/services/sceneRender.ts) 统一页签离开校验/落盘同步、未手动改 JSON 时不覆盖画布编辑、导出中离开提示、跨项目导入独立文档 ID、移除硬编码 `token` 路径并校验 `bridge.js` `r.ok`；[useProjects.ts](frontend/src/features/project/hooks/useProjects.ts) 与 [MonitorStageEmpty.tsx](frontend/src/features/workbench/components/MonitorStageEmpty.tsx) 按项目串行保存画面规格防 412、失败保留草稿支持重试且彻底删除项目等待清图。
- **已通过**。`cd frontend && npx tsc -b --pretty false`、`npm run lint`（0 warnings / 0 errors，886 files）、`npm run build`（独立目录 `/tmp/fm-r4-dist`）、全量单测 `tests/*.test.mjs`（先跑全量 1099 项 1090 通过 / 8 跳过 / 1 源码格式断言未匹配，修复 `useLivePreview.ts` 格式并去重 `WorkbenchTopBar.tsx` 菜单项后复跑 `live-preview-lifecycle` 与第四轮 3 份专项测试共 61/61 全部通过）。
- **已查验**。经三路跨模型交叉复核并吸收全部阻断与高价值修复；无头 Chromium 实拍核验 4 场景（0 页面报错）：`820×720` 窄窗控制台居中圆角悬浮窗（浅色与触感主题，`position:fixed`、`16px` 圆角、`left=rightGap=130px`、`top=56px` 严避 `40px` 顶栏且顶栏页签可点击）、`1440×900` 深色双版真实 MP4 对比视图（双 `<video>` `src` 完整解码 `640×360`、点击引用退出并落目标草稿）、`1440×900` 浅色主舞台（`v2→v1→v2` 换版后 DOM 仅存 1 个 `<video>`、辅助线浮层渲染、「···」菜单含独立「打开场景编辑器」且「源码异常恢复」不重复）。
- **未执行**。使用模拟后端路由完成真机浏览器截图验收，未调用真实模型或执行后端 Maven 测试（当前容器无 JDK/Maven），未提交、部署、安装或发布。

## 2026-12-25 · 工作台第三轮接线打通（源码恢复窗、记录/上传/SSE 对齐、时间线实时联动与预设解阻）

- **源码已改**。四路多模型（Codex-FM / OpenCode / Antigravity / DeepSeek Harness）只读深审后按独占写集并行实现，并经三路跨模型交叉复核收口全部边界问题（严格保持原有界面设计，新弹窗统一采用居中圆角悬浮窗）：
  - **源码异常恢复居中悬浮窗与顶栏/预设收口**：新增 [SourceRecoveryDialog.tsx](frontend/src/features/workbench/components/SourceRecoveryDialog.tsx)（样式收敛至 [console.css](frontend/src/features/workbench/components/console/console.css)）打通 `GET/POST /source/recovery`（支持锁/属主存活全候选校验、恢复失败自动重读与手动「重新读取」、恢复后切会话防旧错误重弹）；在 [Workbench.tsx](frontend/src/features/workbench/Workbench.tsx)、[WorkbenchTopBar.tsx](frontend/src/features/workbench/components/WorkbenchTopBar.tsx)、[MonitorStageEmpty.tsx](frontend/src/features/workbench/components/MonitorStageEmpty.tsx)、[WorkbenchProjectBar.tsx](frontend/src/features/workbench/components/WorkbenchProjectBar.tsx)、[useWorkbenchExport.tsx](frontend/src/features/workbench/hooks/stage/useWorkbenchExport.tsx)、[useProjectRender.ts](frontend/src/features/workbench/hooks/stage/useProjectRender.ts) 接入异常自动弹窗与「···」常驻入口、补齐 `workflowBinding` 不可用/读取失败阻断出片与常规空态阻塞说明、常驻「回到上一版」禁用原因与空态工作流入口、移除死分镜徽章、对齐导出目标文案、`SkillFilm` 权威版本读取与会话隔离派生态；[backend-source-tools.md](frontend/docs/contracts/backend-source-tools.md) 补齐 `POST /source/recovery` 422/409/500 错误码表。
  - **预设工作流不再永久阻断出片**：[workflowProjectBinding.ts](frontend/src/features/workflow/services/workflowProjectBinding.ts) 仅对非预设来源技能写入 `sourceIntegrationRevision`，消费 `ApplyResult`（含补齐的 `supportFilesCopied`）与 `preset_not_active` 归档提示；[BriefDrawer.tsx](frontend/src/features/workbench/components/console/BriefDrawer.tsx) 在「项目要求」居中悬浮窗中只读展示当前项目已应用的视频类型预设。
  - **对话竞态、任务记录、上传校验与 SSE 对齐**：[taskEvents.ts](frontend/src/api/streams/taskEvents.ts) 改拉 `/events/snapshot` 并兼容裸 `TaskEvent` 与扁平 `{ message }` 错误帧；[useWorkbenchSubmit.ts](frontend/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts) 与 [RightPanel.tsx](frontend/src/features/workbench/components/RightPanel.tsx) 修复 `ask` 双发竞态、提问卡作答防重入及跳过残留批注格式拦截、打开「项目要求」不再卸载对话区露出废弃 `ModifySettingsPanel`、切会话清状态、补齐附件 `accept` 7 种后端支持格式；[useWorkbenchUploads.ts](frontend/src/features/workbench/hooks/rightpanel/useWorkbenchUploads.ts) 与 [errors.ts](frontend/src/api/errors.ts) 补齐扩展名大小预检（64/4/2 MiB、总计 256 MiB）与未知码 413 回退 `payload_too_large`；[consoleRecords.ts](frontend/src/features/workbench/components/console/consoleRecords.ts)、[useConsoleRecords.ts](frontend/src/features/workbench/hooks/rightpanel/useConsoleRecords.ts)、[RecordPanel.tsx](frontend/src/features/workbench/components/console/RecordPanel.tsx) 修复跨会话「回原对话」跳转、创作任务耗时兜底、白话失败+工作稿保留、进行中任务按精确 `requestId` 停止与 `cancelled` 重新编辑；[useComposerEngine.ts](frontend/src/features/workbench/hooks/rightpanel/useComposerEngine.ts)、[BottomTray.tsx](frontend/src/features/workbench/components/BottomTray.tsx)、[creationTurnsStore.ts](frontend/src/features/chat/services/creationTurnsStore.ts)、[library.ts](frontend/src/api/library.ts)、[ResourcePicker.tsx](frontend/src/features/workbench/components/ResourcePicker.tsx)、[CheckpointDrawer.tsx](frontend/src/features/chat/components/CheckpointDrawer.tsx) 补齐单引擎状态透传、`rendering` 态防空 SSE 重连、参考片单页分页+`AbortSignal` 及检查点回退 `safetyId` 实话提示。
  - **时间线实时联动、轨道 AI 语义与混音波形**：[WorkbenchMonitor.tsx](frontend/src/features/workbench/components/stage/WorkbenchMonitor.tsx)、[WorkbenchTimeline.tsx](frontend/src/features/workbench/components/WorkbenchTimeline.tsx)、[TimelineRows.tsx](frontend/src/features/workbench/components/timeline/TimelineRows.tsx)、[multitrackUpgrade.ts](frontend/src/features/workbench/components/timeline/multitrackUpgrade.ts) 恢复实时模式 `tl.tracks` 优先与双向联动、`externalPick` 清空同步清轨道高亮、成片元素时段标记 `!tl?.meta` 守卫、`key={projectId}` 保留视野并按 `effectiveZoom`/`safeSearchIndex` 防换版越界、多片段整轨放开并明确标注「请求 AI 静音/隐藏」且实时缺 `liveDurationMs` 阻断、停用实时模式错位成片混音波形。
  - 另记录审计定位的后端待开发机（含 JDK/Maven）补修项：`CreationScope.java:161` 顶层单条 `region` 暂不支持 `live`、`CreationJobs.Job` 缺 `updatedAt`、`SourceCheckpointService.java:181` 安全快照记录失败删备份、`ChatSessionDetailController` 无 `PATCH` 会话重命名、`SourceRenderJobs.submit` 未核对技能步骤台账 `canRender`。
- **已通过**。`cd frontend && npx tsc -b --pretty false`、`npm run lint`（0 warnings / 0 errors，884 files）、`npm run build`（独立目录）、全量测试 `tests/*.test.mjs`（先跑全量 1060 项中 1049 项通过、8 项因默认未加载 Playwright 条件跳过，3 项受更新的守卫/契约测试复跑 26/26 全部通过；含第三轮新增 3 份专项测试共 32 项）。
- **已查验**。经三路跨模型交叉复核并吸收全部加固；无头 Chromium（1440×900，浅色 / 深色 / 触感三主题，0 页面报错）实拍核验 4 场景：源码异常恢复居中悬浮窗（浅色与触感像素级居中并真实提交 `POST /source/recovery`）、「项目要求」预设展示且背后对话区保活、「记录」页签停止/耗时/白话失败/已停止重新编辑与正常态顶栏整洁度。
- **未执行**。使用模拟后端路由完成浏览器截图验收，未调用真实模型或执行后端 Maven 测试（当前容器无 JDK/Maven），未提交、部署、安装或发布。

## 2026-12-25 · 多引擎识别、启动与模型选择

- 源码已改。桌面查找五种 CLI。OpenCode 和 Antigravity CLI 使用 ACP，DSH、Codex 和 Claude 保留各自协议。设置支持单项重测和按模型读取强度。首页交接、工作台排队与失败重试保留原选择，派发前重新校验。详见[接入决策](docs/decisions/2026-12-25-多Harness接入.md)。
- 已通过 Linux 隔离应用实测。DSH Flash-1214 / max 与 OpenCode GLM 5.4 / high 在同一项目会话交替四轮，两者均复述前轮内容。已查验实际模型与强度诊断及 OpenCode 工作稿落盘。
- 已通过 Chromium 工作台测试。OpenCode / high 的排队消息失败后留在队首，切至 Claude 后继续发送仍携带原选择。设置页另有模型选取、单项重测和重载恢复测试。
- 未执行 AGY Neon / high 的真实回合，CLI 当前要求交互登录。未执行已安装桌面图标启动及 Windows、macOS 实机验收。未部署、未发布。

## 2026-12-25 · 弹窗统一居中悬浮窗（去除残留贴边侧栏抽屉）

- **源码已改**。排查全仓前端弹层并将残留的贴右侧全高侧栏抽屉统一改为居中圆角悬浮窗：
  - **项目工作稿悬浮窗**（[WorkflowDraftsPanel.tsx](frontend/src/features/workflow/components/WorkflowDraftsPanel.tsx)、[workflow-editor.css](frontend/src/features/workflow/styles/workflow-editor.css)）：移除 `.wfe-drafts-overlay` 贴右滑出布局与通天高度，统一改为居中圆角悬浮窗（`border-radius: 16px`、固定顶栏与底栏、主体内部滚动、三等分工作稿页签、三主题描边与阴影对齐 `BriefDrawer` / `GithubImportPanel`），支持点击遮罩关闭（存在未保存修改时安全弹出确认提示）。
  - **素材库窄窗详情悬浮窗**（[AssetInspector.tsx](frontend/src/features/assets/components/AssetInspector.tsx)、[library.css](frontend/src/features/assets/styles/myassets/library.css)、[responsive-themes.css](frontend/src/features/assets/styles/myassets/responsive-themes.css)）：将窄窗（`≤ 1200px`）弹出的 `<dialog className="mya-inspector">` 由贴右全高抽屉改为居中圆角悬浮窗，并补充点击外部遮罩关闭。
- **已通过**。`cd frontend && npx tsc -b --pretty false`、`npm run lint`（0 warnings / 0 errors，877 files）、`node --test tests/workbench-brief-handoff-drafts.test.mjs`（8/8，含悬浮窗防回退断言）、`npm run build`（独立目录）。
- **已查验**。无头 Chromium 实拍核对 4 场景截图（0 页面报错）：「项目工作稿」悬浮窗 1440×900 浅色 / 深色 / 触感三主题（像素级水平居中 `left=rightGap=350px`、`16px` 圆角、点击遮罩关闭与未保存更改确认拦截），以及素材库 1080×860 窄窗「素材详情」居中悬浮窗（`left=rightGap=320px`、`top=bottomGap=70px`、点击遮罩关闭）。
- **未执行**。使用模拟路由完成截图验收，未执行后端测试，未提交、部署、安装或发布。

## 2026-12-25 · 工作台第二轮接线打通（出片恢复、元素编辑、技能资格与跨页交接）

- **源码已改**。严格保持原有工作台界面布局、轨道样式与弹窗风格不变，聚焦真实后端契约对齐与边界修复：
  - **工作稿恢复 API、出片接回、工作稿防抖与版本封面**：[sourceRender.ts](frontend/src/api/sourceRender.ts) 补齐 `GET/POST /source/recovery` 封装、`renderFailureInfo` 全业务码映射及轮询 404 / 503 `render_unavailable` 清理；[useProjectRender.ts](frontend/src/features/workbench/hooks/stage/useProjectRender.ts) 统一挂载/重连/切回前台的去重接回（含 `in_flight` 接回、卸载保护、并发锁与 `cancelled` 终态不误报红错），空创作记录改为运行 4s / 空闲 15s 重试；[useWorktreeState.ts](frontend/src/features/workbench/hooks/stage/useWorktreeState.ts) 单次瞬时读取失败保留最近成功快照，连续 2 次或 404 `not_found` 才清空，切项目/禁用同步清理；[projectClient.ts](frontend/src/api/projectClient.ts) 补 `posterUrl(projectId, version)` 并在 `StageFrame`、`WorkbenchPreviewCompare`、`SceneVersionPanel` 为场景视频透传 `<video poster>`。
  - **声明式元素编辑、局部技能同步与出片资格**：[useElementInspector.ts](frontend/src/features/workbench/hooks/stage/useElementInspector.ts) 修复读取态闪错、工作稿 `dirty` 提前拦截、409 点「重新读取」切回最新与 `useRef` 防同帧双击；[directorWorkflowDispatch.ts](frontend/src/features/workbench/services/directorWorkflowDispatch.ts) 与 [useWorkbenchSubmit.ts](frontend/src/features/workbench/hooks/submit/useWorkbenchSubmit.ts) 取消局部修改跳过技能绑定同步并容错 `syncBySkill` 失败，放行未建会话时截帧（`sessionId: null`）并修正 `targetEpoch !==` 代际守卫；[Workbench.tsx](frontend/src/features/workbench/Workbench.tsx)、[WorkbenchTopBar.tsx](frontend/src/features/workbench/components/WorkbenchTopBar.tsx)、[WorkbenchMonitor.tsx](frontend/src/features/workbench/components/stage/WorkbenchMonitor.tsx)、[MonitorVisual.tsx](frontend/src/features/workbench/components/stage/MonitorVisual.tsx)、[MonitorStageEmpty.tsx](frontend/src/features/workbench/components/MonitorStageEmpty.tsx) 仅对已绑定技能工作流的项目只读消费 `canRender` / `renderReadyReason` 并透出原因与禁用态。
  - **原文完整性、工作稿错误分流与跨页交接**：[BriefDrawer.tsx](frontend/src/features/workbench/components/console/BriefDrawer.tsx) 与 [useConsoleRecords.ts](frontend/src/features/workbench/hooks/rightpanel/useConsoleRecords.ts) 接入 `originalIntegrity === 'suspect'` 警告横幅；[WorkflowDraftsPanel.tsx](frontend/src/features/workflow/components/WorkflowDraftsPanel.tsx) 细分 400 `workflow_not_initialized` 与 409 `project_busy` / `draft_unsafe` / `draft_conflict`、冲突刷新按当前页签隔离，并新增「关键决定（`decisions.md`）」第 3 页签；[Home.tsx](frontend/src/features/home/Home.tsx)、[useWorkbenchUploads.ts](frontend/src/features/workbench/hooks/rightpanel/useWorkbenchUploads.ts)、[RightPanel.tsx](frontend/src/features/workbench/components/RightPanel.tsx)、[App.tsx](frontend/src/app/App.tsx)、[Workflow.tsx](frontend/src/features/workflow/Workflow.tsx)、[botRunner.ts](frontend/src/features/bots/services/botRunner.ts) 修复 `reasoningEffort` 透传与清零、超额裁切 `dropped` 与纯附件提示、`.catch` 清理、离开清 `homeTransfer`、工作台直达绑定工作流画布与 Bot `draft_unsafe` 映射。
- **已通过**。`cd frontend && npx tsc -b --pretty false`、`npm run lint`（0 warnings / 0 errors，877 files）、`npm run build`（独立目录）、6 组定向回归 67 项（含新增 3 份专项测试共 32 项）、全量单测 `node --test --test-concurrency=3 tests/*.test.mjs`（1020 项中 1012 项通过、0 失败、8 项因默认未加载 Playwright 条件跳过）。
- **已查验**。经三路跨模型子代理交叉复核并修复 8 项边界问题；通过无头 Chromium（1440×900，深色 / 浅色 / 触感三主题，0 页面报错）实拍核验 4 场景：顶栏出片资格禁用与原因、「项目要求」原文完整性告警、主舞台与双版对比 `<video poster>`、工作台直达绑定工作流画布与 `decisions.md` 409 `project_busy` 分流。
- **未执行**。使用模拟路由完成浏览器截图验收，未调用真实模型或真实后端渲染，未执行后端 Maven 回归（当前容器无 JDK/Maven），未部署、安装或发布。

## 2026-12-25 · 工作台 Bot 项目入口与会话交接

- **源码已改**。工作台顶栏增加本项目 Bot 任务与已采用记录入口。可返回指定成员会话、并肩镜头或执行流，查看最新任务状态并对未知状态只读重查。采用稿可预览全文或分镜口播并手动追加到当前会话草稿，重复引用不会重复追加。通过工作台「分配任务」选成员后直接打开可编辑确认卡，确认前不发送创作作业。
- **源码已改**。Bot 草稿与发送状态按项目和角色保存在当前窗口内存，跨页切换保留；发送完成清理旧稿时保留同时输入的下一句，旧输入框卸载不会复活已发送草稿。回到工作台时固定原来的会话选择，包括最初没有工作台会话的情况。
- **源码已改**。后端只读作业以 awaiting_info 结束时，带正文的普通 Bot 成稿在前端恢复为可采用的完成状态，结构化提问仍保留待补充状态。后端 API 和持久化规则没有更改。
- **已通过**。`npx tsc -b`、`npm run lint`、独立目录生产构建、前端全量测试 1020 项（0 失败、0 跳过）、文档同步检查与 `git diff --check`。Chromium 真实 HTTP 联调使用独立 SQLite、项目文件和重建后端，覆盖任务确认、首轮、逐镜交接、方案换版、采用写入、口播引用、防重复、提问回复、停止及无工作台会话返回。模型 SDK 使用固定协议响应。桌面与 720px 窄窗在浅色、深色、触感主题下菜单均保持视口内。
- **未执行**。未调用真实付费或在线模型，未连接用户项目服务，未安装、部署或发布。

## 2026-12-25 · 工作台前后端接线加固与生命周期修复

- **源码已改**。保持原有工作台界面布局、轨道样式与弹窗设计不变，聚焦真实后端契约对齐与异步生命周期修复：
  - **预览生命周期与防竞态**：实时预览切出、切项目或卸载时按租约主动调用 `DELETE /live-preview` 释放后端进程，并串行等待在途启动/保活 `POST` 落定；`build-error`（仅非空错误）、`runtime-error`、`no-composition` 终态清掉「源码已更新」遮罩与时间线锁；`url` 切换在 effect 内重置写回状态与挂起截帧，轨道分组改为 O(n) 预计数。历史源码预览失败后重试会摘除旧失败租约并重新启动，关闭时等待在途 2 分钟保活续期落定再释放。
  - **真实队列、三库投递与空白项目上下文**：排队续发与「现在开始」脱离 `MockStudioApi`，改走真实创作提交并共享提交在途锁、失败回填与工程忙碌/后端创作任务运行态判定；右栏排队出队增加在途防并发锁。参考片与特效经待发送抽屉投递到工作台统一使用真实片段 `segmentId`、`technique:` 去重键、意图与 `techniqueVersion` 校验字段。空白无会话项目支持预先选择技能并在建会话后迁移。上下文压缩后新消息到来自动解冻水位并拦截并发压缩。
  - **项目要求与跨模块交接**：「项目要求」支持多行纠正记录解析、本机保留项切项目隔离，并只读展示 Bot 采用写入的 `decisions.md`（读取异常独立降级）。工作台内切项目走导航守卫并同步会话；Bot 跳工作台先记录目标会话并等待会话刷新后再切换；`WorkflowEditor` 优先走 `onOpenWorkbench`；挂载消费 `?panel` / `?edit` 后清理一次性参数。
- **已通过**。`cd frontend && npx tsc -b --pretty false`、`npm run lint`（0 warnings / 0 errors）、8 组定向回归 74 项（含新增 `tests/live-preview-lifecycle.test.mjs` 23 项）、`npm run build`、全量前端单测 `node --test --test-concurrency=3 tests/*.test.mjs`（982 项中 974 项通过、0 失败、8 项因默认未设 `NODE_PATH` 加载 Playwright 跳过）；另在 Chromium 实拍验收中顺带修复了 `trackRequest` 的 `finally` 未捕获拒绝、`HistoricalLivePreviewDialog` 被默认 `sm:max-w-sm` 压窄裁切以及 `parseCorrections` 无前缀 `影响范围：` 元数据行截断，复跑类型、Lint 与定向 33 项均通过。
- **已查验**。通过本机 Chromium（1440×900，浅色/深色/触感三主题，拦截模拟接口，0 页面报错）目视核验 4 场景截图：主工作台原设计无回归、一次性 `?panel` URL 参数自动清理、「项目要求」多行修改记录与 `decisions.md` 只读展示、历史版本预览首启失败点击「重试」恢复与关闭触发 `DELETE`、空白无会话项目预选技能控件可见。另查验后端两处既有小缺口待在含 JDK/Maven 环境中补修：`LivePreviewService.isActive` 未限定 `session.version == null`、`WorkflowProjectController.correction` 未透传 `clientRequestId`。
- **未执行**。未连接真实模型或真实后端执行端到端制作与渲染，未执行后端 Maven 回归（当前容器不含 JDK/Maven），未部署、安装或发布。

## 2026-12-25 · 双 Bot 并肩协作

- **源码已改**。同一项目可在单人和并肩之间切换。两栏独立编辑和查看执行流，支持拖动、换位和窄窗切换。已完成的分镜可逐镜交给搭档，确认后才提交。按原运行和镜头行序关联方案，采用时附镜号。视觉导演仍以文字交付，配色取自回复，项目封面标明参考来源。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`（独立输出目录）。`node --test --test-shard=N/3 --test-concurrency=3 tests/*.test.mjs` 分三批共 956 项通过，含 Bot 模型 38 项。
- **已查验**。Chromium 使用模拟接口核对三主题、宽窄窗口、换位、换人、双向定位、单镜首轮和追问、换版后采用与刷新恢复、错误重试、项目隔离和已有多人分工。封面使用测试项目数据。
- **未执行**。未连接真实引擎或写入用户项目，未安装或发布。

## 2026-12-25 · 工作台历史版本源码只读预览

- **源码已改**。版本行的更多菜单仅对有完整源码快照与指纹的工程版本显示「源码只读预览」。独立弹层通过历史预览接口启动指定快照，关闭、切换版本或卸载时停止临时预览；不接当前工作稿的轨道、修改目标和源码编辑。
- **已查验**。后端历史预览接口使用指定版本快照，缺少快照时拒绝启动；工作台原有成片回看与时间线保持不变。
- **已通过**。`cd frontend && npm run lint`、`npx tsc -b --pretty false`、`node --test --test-concurrency=3 tests/*.test.mjs`（953 项中 945 项通过、0 失败、8 项跳过）、`npm run build`；根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check` 均通过。版本面板定向测试 3 项通过。
- **已查验**。入口按工程类型、源码快照和指纹判定；关闭或切换时按项目/版本租约释放临时预览。
- **未执行**。尚未在真实桌面项目上启动历史预览或进行三主题浏览器截图验收。

## 2026-12-25 · Bot 多人分工协作

- **源码已改**。采用后可交给推荐成员，也可从「分工协作」或角色的「已采用」记录选择多人。按专长预览交接内容，分别准备草稿。项目成员入口显示待确认数量，每份草稿由用户确认发送。
- **已查验**。Chromium 使用模拟项目核对三主题、宽窄窗口、取消、多人草稿、重复交接保留编辑、跨项目隔离与单人快捷交接。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`（独立输出目录），根目录文档同步检查和 `git diff --check`。全量测试中断后按 `node --test --test-shard=N/3 tests/*.test.mjs` 分三批，共 952 项。第二批首次有 4 项工作台重发测试失败，单文件与降低并发后的整批复跑均已通过。
- **已查验**。历史稿按所选版本交接，原文缺失时无交接入口，忙碌成员不可选。已查验执行流切换、停止及历史读取失败时的重试。
- **未执行**。未连接真实模型，未写入用户项目，未安装或发布。

## 2026-12-25 · Bot 角色概览与嵌入式右栏

- **源码已改**。点击头像或名字查看当前项目的任务、已采用成果和角色专长。支持从头像旁的编辑按钮修改资料，从任务区进入分配确认。响应状态打开执行流，宽窗用竖线隔开，窄窗单栏查看。追问输入条单行起步，按内容增高。
- **已查验**。Chromium 使用模拟项目和作业事件，查验三主题、宽窄窗口、角色与执行流切换、分配确认、采用与交接、停止及读取失败后重试。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`（独立输出目录），`node --test --test-concurrency=5 tests/*.test.mjs` 共 951 项。根目录 `node scripts/verify-docs-sync.mjs --working-tree` 和 `git diff --check` 已通过。
- **未执行**。未连接真实模型或写入用户项目，未部署、安装或发布。

## 2026-12-25 · Bot 右侧执行流（初版）

- **源码已改**。角色名旁的响应状态打开右侧浮窗，复用工作台消息线程、创作进度、工具调用和计时。主对话只接收用户要求与最终回复，保留提问、交付、采用和追问。任务结束后可回看，收起浮窗不会停止任务。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`（独立输出目录）。首次全量测试因磁盘空间耗尽中断，清理过期 Vite 临时缓存后 `node --test --test-concurrency=3 tests/*.test.mjs` 已通过 949 项，Bot、工作台消息流与回合编排定向复跑 47 项已通过。根目录 `node scripts/verify-docs-sync.mjs --working-tree` 已通过。
- **已查验**。Chromium 模拟创作作业和 SSE 增量，覆盖三主题、宽窄窗口、开关浮窗、切换成员、终态交付和回看。另查验停止只发送一次取消请求、停止后读取历史失败仍能从浮窗重试。
- **未执行**。未连接真实模型，未操作真实项目，未部署或发布。

## 2026-12-25 · Bot 项目成员与任务分配

- **源码已改**。五位内置成员按职责提供不同的首轮选项，保留自定义资料与项目对话。成员面板显示分工、待确认草稿和运行状态。分配时核对项目、负责人、交付物与要求。
- **源码已改**。标准分镜回复可以按镜号查看画面、口播和时长，结构明确的口播润色稿可与原稿对照。手动采用后可将同项目的结果交给下一位成员，保留已有输入和对话，确认后发送。
- **已通过**。`npx tsc -b`、`npm run lint`、`npm run build`（独立输出目录）与根目录 `node scripts/verify-docs-sync.mjs --working-tree`。全量测试首次并发运行有一项工作台图片草稿清理用例失败，定向复跑 42 项已通过，`node --test --test-concurrency=3 tests/*.test.mjs` 已通过 945 项。补充交接断言后 `node --test tests/bots-model.test.mjs` 已通过 33 项。
- **已查验**。Chromium 生产构建与模拟项目接口，核对三主题、1440 × 900 与 900 × 740、切换项目保留草稿、采用后交接、完整稿件、空项目及读取失败重试。确认分配前无发送请求，确认后包含选定的编导要求，模拟消息发送失败时保留输入与确认卡。
- **未执行**。未连接真实模型或写入真实项目，未部署、未发布。

## 2026-12-25 · 工作台区域批注随草稿恢复

- **源码已改**。大截图按项目和会话存入本机独立图片库。刷新时匹配版本、来源和原始区域，保留读图期间的新输入。删除会话、永久删除项目或清理未发送草稿时同步清理图片，归档保留。成片元数据晚到时保留批注，交给提交校验器检查。
- **已查验**。工作台、轨道、批注浮窗和请求结构沿用原设计。普通未批注的预览帧仍执行原内联上限。详见[本机恢复决策](docs/decisions/2026-12-25-批注截图本机恢复.md)。
- **已查验**。Chromium 浅色成片、触感实时预览（1440 × 960）刷新后均按「区域、时间段、区域」发送一次，模拟失败保留正文与两张截图。深色窄窗（900 × 900）删除图片记录后提示第 1 条失效，未发出创作请求。
- **已通过**。图片库按真实草稿键执行项目级清理，可移除已无文字草稿对应的截图，并保留相近名称项目与清理事务之后写入的记录。读图期间的正文、附件、版本和目标替换继续通过定向回归。
- **已通过**。最新代码前端全量测试 950 项全部通过、无跳过；图片持久化专项 18 项、类型检查、Lint、生产构建和文档门禁也通过。
- **已查验**。测试期间 Vite 临时缓存曾耗尽磁盘，空间恢复后以单并发重跑全量测试并通过 950 项。
- **未执行**。浏览器使用隔离工程，在创作请求发出时拦截，未调用真实模型或渲染。未部署、未发布。

## 2026-12-25 · Bot 对话与项目任务

- **源码已改**。按项目进入最近的 Bot 对话。首轮根据项目名称和目标时长询问开场，点选会更新可编辑的要求。项目任务抽屉显示各环节的交付物、状态和上次请求摘要。采用后可进入下一环，预览并手动带入台词或全文。
- **源码已改**。收到回复后继续停留在对话，读稿、采用和追问均从当前对话进入。保留原有工作台组件、会话和项目方案写入接口。
- **已通过**。`npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（通过 NODE_PATH 加载本机 Playwright，934 项）。另跑 `node --test tests/bots-model.test.mjs` 共 32 项，含首轮预览身份复用与防重复保存。根目录 `node scripts/verify-docs-sync.mjs --working-tree` 已通过。
- **已查验**。Chromium 生产构建配合模拟接口，在 1440 × 900 与 900 × 740 核对浅色、深色、纸感的对话、任务、稿件与口播交接。核对无项目、未设片长、开场选项写入、项目间切换草稿、项目和历史读取失败后重试。浏览器断言窄窗四行台词完整落在输入框内。
- **未执行**。本轮未接入真实模型或写入真实项目，未安装桌面包，未发布。

## 2026-12-25 · Bot 任务单与稿件

- **源码已改**。首轮按交付物填写要求，脚本可取项目名与目标时长。完成后优先读稿，可回看同一对话中本机保留的较早稿件，或回到工作台同款对话继续修改。任务栏区分已有任务与尚可添加的模板。
- **源码已改**。下一项任务可引用同项目其他 Bot 最近一次采用的原文，标准分镜表可只取口播。引用保留原有输入，不自动发送。草稿、发送状态与报错按项目和 Bot 隔离。项目读取失败时可重试。
- **已通过**。`npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（通过 NODE_PATH 加载本机 Playwright，929 项全部通过，含 Bot 32 项）。
- **已查验**。Chromium 模拟项目接口，核对 1440 × 900 与 900 × 740 的浅色、深色、纸感截图。检查首轮预填、切换项目保留草稿、切换稿件、复制原文、继续修改、采用后取出口播、项目空态与读取错误重试。
- **未执行**。本轮使用浏览器模拟项目接口，未调用真实模型或写入用户项目。未部署、未发布。

## 2026-12-25 · 工作台批注逐条调整

- **源码已改**。展开主输入框上方的目标详情，可编辑、重选或删除某条批注。重选在原浮窗确认，取消保留整组。删除后按保留顺序编号，同步主引用、选区和截图。只剩一条时恢复单条请求，删除最后一条前提示发送范围。
- **已通过**。前端定向回归 39 项，分组全量回归 124 个文件共 929 项，类型检查、静态检查、生产构建与文档校验。隔离 Chromium 核对成片区域、时间段和精确元素的提交，重选首项后仍按原顺序发送，删除末项后只提交保留的目标。首项从区域改为片段后，单条请求保留所选轨道及 400–1500 毫秒范围，不再携带旧截图。删除最后一条只保留通用文字。**已查验**浅色、触感和深色窄窗截图。
- **未执行**。创作请求在浏览器端拦截，未调用外部模型、渲染、安装或发布。

## 2026-12-25 · 实时预览多元素精确修改

- **源码已改**。沿用画面批注条、引用详情和主输入框。对同一工作稿的 2–8 个独立 JSX 元素按顺序填写要求，发送时一次提交。后端按文件检查重叠、原文和候选间隙，使用同一副本和快照写回。详见[多元素精确修改](docs/decisions/2026-12-25-多元素精确修改.md)。
- **已查验**。Chromium 隔离项目的浅色、触感和深色窄窗截图，覆盖批注浮窗、编号详情、重复选择。原轨道样式目录与此前版本一致。
- **已通过**。浏览器在创建作业前截获两处真实元素的请求，二次编辑后的要求与点选顺序一致。将该请求交给隔离副本的后端，模拟模型生成修改，实际执行 JSX 校验和快照写回，逐字比对结果。前端类型、静态检查、构建和全量分组回归 911 项已通过。后端 Maven 定向 71 项及 Node 定向 7 项已通过。
- **未执行**。未调用外部模型生成视频，未安装桌面包，未发布。

## 2026-12-25 · 画面区域与轨道联合批注

- **源码已改**。同一成片或工作稿中可将区域、片段和时间段合并为 2–8 条批注。主输入框和参考图的编号一致，后端逐条核对区域边界、时间、来源和基线。精确源码元素继续单独提交。
- **已通过**。隔离项目 Chromium 验证跨帧选区，以及成片和工作稿中区域、时间段、区域的交错提交。三组浏览器请求的范围与参考图经 Java DTO 解析、范围校验、图像校验及回显核对。精确源码元素仍定位到原文件与行号。缺图和拼图期间切换会话或目标时拦截提交。
- **已通过**。前端类型、静态检查和构建，全量测试启动时收录的 893 项及随后新增的 9 项参考图测试。后端隔离定向 48 项。文档门禁与差异检查。
- **已查验**。浅色、触感和暗色窄窗截图，参考图保留完整画面且标明对应编号。本轮没有修改工作台或轨道样式。
- **未执行**。浏览器在发送创作请求时拦截，未调用真实模型、未渲染成片，未部署或发布。

## 2026-12-25 · 多条轨道批注一次提交

- **源码已改**。同一成片或实时工作稿内可追加 2–8 处片段与时间段要求。沿用确认行、引用详情和主输入框。发送前复核编号与目标，服务端按同一工作稿基线逐项验证并生成一份修改说明。
- **已通过**。前端类型检查、静态检查、构建及全量测试 888 项，后端隔离定向测试 40 项，文档门禁及差异检查。隔离项目 Chromium 检查成片双片段、实时片段与时间段组合、刷新后恢复、缺号拦截、正文重编后单次请求和窄窗选区。
- **已查验**。三主题截图，轨道样式目录与原版一致。
- **未执行**。浏览器拦截创作请求，未调用真实模型、未渲染，未部署或发布。多个画面区域和源码元素联合批注仍在规划中。

## 2026-12-25 · 轨道片段与时间选区批注

- **源码已改**。时间线顶部移除「引用给 AI」。选中片段或时间段后显示就地工具条，主动打开「AI 修改」才接受输入。回车将目标及文字追加到当前会话。实时选区独立校验工作稿基线与时长，片段沿用轨道和片段身份。
- **已通过**。前端全量 873 项，最后调整取消选择后定向串行复测 64 项，后端结构化范围及模块边界 16 项。Chromium 复测选中、聚焦、取消、选区回填、切换目标、滚动与画面联动。已查验浅色、深色、触感主题与 900 px 窄窗截图，原轨道样式目录与 f18668f0 一致。
- **已查验**。本轮前段整站构建已通过。收尾再次执行 npm run build 时，Bot 模块类型改动导致 thread 与 threads 等字段不匹配，报错均在 features/bots。最新工作台独立类型检查和前端 Vite 构建已通过。
- **未执行**。隔离项目测试拦截创作作业，未实际调用模型或重新渲染。未更新桌面安装，未发布。

## 2026-12-25 · 工作台画面批注

- **源码已改**。实时与成片共用悬浮批注条。点选元素或框选后可直接编辑可用属性，也可写修改要求。回车追加到当前会话草稿，已有目标先确认替换。发送前复核源码定位，区域保留截图和时刻。同步修复主输入框首次加载时偶发空白和切回成片时落点标记缺失。
- **已通过**。Chromium 三次冷启动、实时元素点选、成片点选、实时框选、中文组字回车保护、窄窗回填与焦点、空批注和替换确认。隔离项目真实定位返回右侧标签调用处，拦截的区域请求为 1100 ms，包含截图和像素矩形。
- **已通过**。前端全量 866 项。最后调整播放器监听后重跑相关 52 项、构建、静态检查及浏览器点选与跳帧。模拟工作稿指纹变化时，提交被拦截，原草稿保留。
- **已查验**。浅色、深色、触感主题与 900 px 窄窗截图。时间线样式与 f18668f0 一致。
- **未执行**。为保留测试工作稿，创作作业在发出前拦截，未调用模型改稿或重新出片。未更新桌面安装，未发布。

## 2026-12-25 · 多轨裁剪末帧与同名父级

- **源码已改**。工作稿和成片按声明时长与祖先可见窗口计算片尾，重名场景补全到能区分的上级。轨道名、片段名和时间都相同的引用会提示改名。桌面资源核对两份共用脚本，旧工程图标包单独固定原版。
- **已通过**。九轨实片的左右标签均为 [12, 45) 帧。GLM 5.4 指定右区只改一处文字，音频一致。工作台点选左区后拦截并核对下一次提交。详见[核验记录](backend/docs/audits/2026-12-25-嵌套多轨核验.md)。
- **已通过**。Chromium 逐帧与 PCM 回归、实时预览往返、后端 Node 91 项、Java 定向 23 项、前端全量 855 项、前端类型检查与生产构建、预览壳类型检查、静态检查、桌面资源依赖 4 项与壳编译。**已查验**。轨道样式与 `f18668f0` 一致。
- **未执行**。本轮聚焦工程源码，未批量重建旧清单，未制作安装包、更新本机安装或发布。

## 2026-12-25 · 嵌套多轨实片回归

- **源码已改**。工作稿和成片按父级内部时钟定位子片段，按祖先显示窗口裁剪。不同父级下的同名重叠片段带父级名称。引用成片时保留清单的末帧，发送给模型的提示按原整数帧还原。
- **已通过**。DeepSeek V4.1 Flash-1214 与 GLM 5.4 分别将同一双星工程从 5 轨拆为 7 轨。两组拆分前后 MP4 逐字节一致，60 帧解码画面与 PCM 一致。GLM 追加定向修改仅改右区文字，音频一致。详见[核验记录](backend/docs/audits/2026-12-25-嵌套多轨核验.md)。
- **已通过**。24 帧 Chromium 渲染、实时预览跳出再返回、22 项 Java 定向测试、前端类型检查、静态检查与构建。**已查验**。1440 与 900 像素窗口内均能辨认选中标签和时间，样式目录与 `f18668f0` 一致。
- **已通过**。前端全量 845 项测试。后端轨道定向 14 项测试覆盖同名音频分段、部分重叠和同一音源循环重挂。
- **未执行**。未对存量工程批量重建清单，未更新桌面安装，未发布。

## 2026-12-25 · Bot 界面

- **源码已改**。Bot 页改为「项目的 Bot 任务」：页头选视频项目，左侧按制作环节（前期 · 策划 / 前期 · 文案 / 后期 / 审看）列出 Bot 及其在该项目的任务状态（待开始 / 进行中 / 待采用 / 已采用 / 需处理），每个 Bot 声明交付物；新增「审片员」。对话线按项目分开，对话直接复用工作台的 `ChatMessage`、`AiMessageBlock`、`useCreationTurns` 与 `EmbeddedComposer`，消息读自服务端会话。
- **源码已改**。新增「采用到项目」：把一轮结果作为一节追加进项目 `decisions.md`（制作 Agent 每轮沿用其中用户确认的规划），带 sha256 防并发，冲突只重试一次。后端工作稿白名单加入 `decisions`，`corrections` 等仍不可经此接口读写。
- **源码已改**。按视觉与代码评审修复：首轮只保留一个发送入口（补充为空时为「生成{交付物}」）；用户气泡与 AI 回复行对齐工作台；「回到最新」居中；追问态不再显示无效的想法；采用过又有新结果时为「更新到项目」，采用后给出「下一步」；同一 Bot 的忙碌判断按项目区分；消息读失败不再误判首轮；停止统一走 `cancelBotRun`；首轮重试失败恢复原对话线；「结果尚未读取完整」标为状态未知。`EmbeddedComposer` 新增可选 `addMenuLabel`，不传时与原来一致。
- **已通过**。后端 `WorkflowDraftApiTest`（12 项）、`ModuleLayoutTest`、`PresetBindingGuardTest`、`ProjectDeletionApiTest`；前端 `tests/bots-model.test.mjs`（30 项）、`npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（902 项：901 通过、1 项因本机缺 `playwright-core` 跳过，与 Bot 无关）。
- **已查验**。`/tmp` 下三主题截图覆盖零 Bot、首轮加追问并已采用、待采用、运行中、资料卡、首轮输入格与 900 像素窄窗。
- **未执行**。未连接真实后端完成首轮、追问、停止与采用写入回归；后端改动未构建 JAR，未更新本机服务。

以下为同日较早版本（界面已被替换）：

- **源码已改**。按用户反馈参照 Meta Muse 改为消息式体验：左侧 Bot 联系人列表，右侧与所选 Bot 的对话；打开时进入最近用过的 Bot。首条为角色开场白和可点选的「想法」，点击只预填输入。完成后可在同一条「Bot · 名称」项目会话里追问，「新对话」重新开始。回复状态分三层：一句话进行中状态、真实收到的「过程」阶段、「技术细节」（引擎、发送内容、请求编号）。配置收进资料卡抽屉，变量名与指令模板放在「高级」。模板改为「脚本编导」「口播润色师」「字幕断句」，旧的本机 Bot 数据读取时补齐新字段。
- **已通过**。`tests/bots-model.test.mjs`（26 项）及前端 `npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（866 项）。
- **已查验**。`/tmp` 下三主题 1440 与 900 像素截图覆盖零 Bot、首轮加追问、运行中展开过程、失败、资料卡与高级、窄窗对话与列表。
- **未执行**。未连接真实后端完成首轮、追问、停止、会话丢失后重新开始的回归。

以下为同日首版（已被上述改版替换界面层）：

- **源码已改**。Bot 页从空白占位改为固定主从工作区：左侧 Bot 列表，右侧「运行 / 配置 / 记录」三个标签；零 Bot 时显示三个模板（短视频脚本撰写、口播稿润色、字幕断句）。配置与运行记录保存在本机 `fengmotion:bots:v1`。
- **源码已改**。运行时在目标项目新建「Bot · 名称」会话，发送渲染后的指令，再带会话身份提交既有创作作业，结果可在工作台打开。输出方式只开放只回答和改工作稿，定时与事件触发标为规划中。刷新后接回未结束的运行，停止以作业终态为准。
- **源码已改**。按代码与视觉评审补齐：删除 Bot 后不再写回后台结果，「状态未知」可按原请求重新读取，变量行使用稳定 key，删光后焦点移到模板区；纸感主题运行中圆点、必填开关、分段控件改用墨线与 `--acc-fg`，输入框报错与聚焦边框恢复，配置页输入框不再收窄。
- **已通过**。`tests/bots-model.test.mjs`（20 项）及前端 `npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（845 项）。
- **已查验**。三主题 1440 与 900 像素截图覆盖零 Bot、运行完成、运行中、失败、配置、记录与窄窗，截图时后端未运行，界面如实显示引擎清单读取失败与受阻状态。
- **未执行**。未连接真实后端完成一次 Bot 运行、停止与需要补充信息的回归。未更新桌面安装，未发布。

## 2026-12-25 · 工作台恢复原版时间线

- **源码已改**。恢复 12 月 23 日的轨头、标尺、片带、选中栏、确认条与单轨高度调节。轨名继续支持选片，「拆为多轨」复用更多菜单，只预填对话。播放器挂载时读取已加载视频的时长，避免错过加载事件后时间线停在零秒。
- **已查验**。时间线样式目录与 `f18668f0` 一致。Chromium 下核对浅色整片、深色十轨、触感窄窗工作稿和清单异常。显隐与音频静音只在能定位到单个片段时提供确认，多片段轨保留只读状态。
- **已通过**。浏览器展开分组、选副标题并引用、取消隐藏、调整单轨与十轨时间线高度并双击恢复。拦截确认隐藏主标题的请求，核对 `trackClip` 的成片版本、轨道和片段身份。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（841 项）、`node tests/workbench-round4.mjs` 及根目录文档同步校验。
- **未执行**。本轮界面回归拦截制作请求，未让模型实际改稿或重新出片。未更新桌面安装，未发布。

## 2026-12-25 · 工作台多轨制作与片段修改

- **源码已改**。起稿指引要求为可独立修改的真实内容命名分层，旧工程按需拆分。实时工作稿和成片共用片段引用，发送时携带版本、源码指纹、轨道与片段身份和时间范围。失效引用须重选或主动移除。
- **已通过**。隔离工程《潮汐》从单一合成拆为 10 条具名序列，重新出片后与原 MP4 逐字节一致。首版出片前另用 3 条序列验证实时引用，修改主标题后源码仅变化两个字。
- **已查验**。浅色单轨入口仅预填，深色成片列出真实序列，触感窄窗可选择工作稿标题。仅源码与隔离工程验收，未更新桌面安装，未发布。
- **已通过**。真实模型在未指定分轨的《晨光》新工程生成 7 条具名序列，出片清单为 7 轨。工作台选择《潮汐》v2 的副标题提交后，源码只替换一行可见文字。v3 清单的 10 条轨道与 v2 完全一致，已查验画面中的新文字。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build` 和 `node --test tests/*.test.mjs`（840 项）。后端 JDK 21 隔离执行 `mvn test`（1315 项通过、2 项条件跳过），`node --test src/test/*.test.mjs`（76 项通过、3 项条件跳过），另启用 Chromium 执行 `native-driver.browser.test.mjs` 2 项通过。
- **未执行**。转写模型与直连文本服务的条件用例未启用，原生影片完整样例缺少上游模板。没有覆盖所有技能和模型组合。

## 2026-12-25 · 工作台制作与出片接回

- **源码已改**。起稿按项目规格显示构图，过程图与成片回看使用完整预览区。工作台只消费本项目真实运行与产物，清除演示场景、固定帧数和旧演示详情入口。顶栏根据工作稿指纹与查看版本提供出片、生成新版或下载。改稿后回到实时预览，出片后切回成片，历史版本修改需先切回或恢复。
- **已通过**。隔离数据目录中用 JDK 21 和 Maven 构建后端 JAR，8 项定向测试通过。工作稿验收脚本以测试工程验证实时预览、热更新、撤销、防重复出片、历史预览与恢复到 v3。
- **已查验**。浏览器检查浅色、深色、触感三主题在 1440 与 900 像素宽度下的起稿界面。真实模型首次制作触及测试设置的 150 秒上限，恢复默认时限后在原工程继续，后端返回 edited。
- **已通过**。同一工程在工作台实时预览、提交出片、刷新接回并下载 v1。出片 POST 共 1 次，浏览器下载内容与后端文件逐字节一致，ffprobe 确认 H.264、960×540、30 fps、60 帧。刷新接回时右栏按出片状态展示，缺少开始时间不沿用上一条消息的时间。真实任务记录按所属项目隔离。
- **已通过**。前端 `node --test tests/*.test.mjs`（810/810）、`npm run lint`、`workbench-brief.mjs` 和 `workbench-round3/4/5.mjs` 四组浏览器回归，以及根目录文档同步校验。
- **已查验**。当前工作区 `npx tsc -b` 与 `npm run build` 在 `App.tsx` 的 Bot 页面调用处报告 TS2322 / TS7006，页面组件尚未声明新传入的参数。保留并行改动，在临时副本中仅将该调用恢复为原入口，工作台源码与工作区一致，`npm run build` 已通过。
- **未执行**。工作台历史版源码实时预览入口仍未开放，桌面安装与公开发布不在本轮范围。

## 2026-12-24 · 工作台改造：删冗余、补缺口、重做顶栏 / 时间线 / 右栏与版本对比

- **源码已改**。
  - **删除**：顶栏只弹提示的「框选区域」、「项目信息」子菜单、对比时重复的「v1 ↔ v2」、项目菜单里与返回重复的「全部项目」；时间线未接线的片段拖动 / 删除 / 拆分与轨道静音 / 隐藏「先写待确认请求再交 AI」交互；实时模式第二套播放条与重复撤销；底部托盘读 localStorage 的「工作流演示记录」；右栏不可达的 scene / task 分支与审阅定位残留；死组件与死样式（`StageTimeRange`、`TopBarTasksMenu`、`TopBarInfoContent`、`SceneTargetFacts`、`TaskPanel`、`timelineEdit`、`workbench-timerange.css`、顶栏私有 `--portal-menu-*` 色板）；工作台根节点无效的 `data-mode="dark"`；`WorkbenchMonitor` 不再从 `src/demo` 取帧率（改用 `DEFAULT_TIMELINE_FPS`）。
  - **顶栏**：重排为三区单行（左：项目 · 版本 · 状态胶囊；中：实时 / 成片；右：画面、对比、单一主操作、更多）。工作稿有未出片改动时主操作为「出片」（独立图标），否则为「下载 vN」；窄窗只把文字收成图标，不再在按钮与菜单之间挪位。
  - **主画面与时间线**：实时预览启动失败改为画面内下沿状态条（圆点 + 文字 + 「重启预览」），不再用右下角通知压住时间线；只有整片时时间线收成约 98px 的紧凑带（入点 / 出点、可拖动胶片条、缩放），去掉重复的「30 FPS」「成片 vN」和底部提示行；时间线私有色值改为基于主题 token 的 `color-mix`。
  - **右栏与版本对比**：记录页只陈述任务事实（状态、耗时、产出版本、失败原因，支持「回原对话 / 重试 / 查看版本」）；版本页对比入口只保留「勾选两版」，当前版用状态圆点 + 文字标注；对比视图页头收成一行，版本号只写一次，画面按真实宽高比装框，消除上下大片灰边。
  - **新增**：出片中可从画面状态行「停止」取消（接入已有 `POST /render-jobs/{requestId}/cancel`，用户主动取消按轻提示处理，不算失败）；源码检查点回退后自动刷新工作稿状态、实时预览与当前场景。
  - **前后端死接口清理**（逐条 grep 确认零调用）：后端删除 `POST /workflow/render`、同步 `POST /renders`、`/workbench-jobs`、`/shot-candidates`、`/scenes*`、`/content-counts`、`/storyboard` 与 `POST /reviews` 及只服务它们的 Service；前端删除 `api/renders.ts`、`api/checks.ts`、`api/workflows.ts` 与一批后端不存在的客户端函数；`api-contract-check.ts`、后端验收脚本与契约文档同步。
  - **步骤审看移除的收尾**：模型指令与 `CreateInstructionSkillGuideTest` 断言同步为「只在缺少必要信息或需选方向时提问」。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、`npm run build`、`node --test tests/*.test.mjs`（799/799）、`tests/workbench-round3.mjs`、`tests/workbench-round4.mjs`（浅 / 深 / 纸三主题）、`tests/workbench-round5.mjs`；后端全量 `mvn test` 1310 项中，除已知环境性用例（`ProcessOutputTest`、`LivePreviewApiTest`、`LivePreviewRuntimeTest` 5 项、`WorkflowPresetApiTest` SQLite 锁偶发）外均通过，`CreateInstructionSkillGuideTest` 修正后单独复跑通过。已查验 1440 / 900 宽三主题工作台截图。
- **未执行**。真实模型端到端制作与出片、桌面安装与发布；历史版本实时预览（后端已有接口，本轮未接入）。
- **复审修正**（DeepSeek v4.1-flash-1214 只读复审 9 条，已逐条核对并修复）：取消先于提交受理时不再清掉请求身份（404 提示稍后再停，迟到的旧响应只清除同一 requestId）；记录页「重试」改为「重新编辑」——把原话放回输入框由用户确认发送，不再跨会话或沿用当前草稿目标直接重发；版本列表未加载完时从记录跳转仍能定位高亮；实时预览失败条可见时隐藏右下制作缩略浮层；顶栏只在真正出片时显示「出片中」，AI 修改工作稿时显示「正在修改工作稿…」；出片中或有未出片改动时「更多」里的下载标注「上一版成片」；对话卡「对比上一版」清掉上一次对比的时间与框选；记录页有未结束出片时每 3 秒重读；清理 `.fw-mon-delivery`、`.wb-topbar-facts`、`.wb-sel-layer`、`.wb-time-range` 死选择器与 `StageFrame` 最后一处裸 button。新增 `source-render` 用例覆盖「取消先于提交受理」。
- **已知未决**：`api/streams/taskEvents.ts` 仍请求后端不存在的 `/tasks/{id}/events/history`（其流客户端目前无页面调用）；创作任务后端不返回结束时间，记录页暂不显示其耗时。

## 2026-12-24 · 移除步骤审看与确认点（前后端）

- **源码已改**。按用户决定整体移除「步骤审看 / 待拍板确认」机制，不再保留可选入口。
  - **前端**：删除工作台 `DirectorStepBar`、`DirectorStagePanel`、`useWorkbenchDirectorFlow` 与 `workbench-director.css`，移除「开启分步审看」候选激活条、「步骤审看 / 实时画面」切换与顶栏相关菜单；`api/skillWorkflow.ts` 删除 `getCandidate` / `activate` / `confirm`；工作流画布 `SourceSkillWorkflowEditor` 去掉「确认并继续」，步骤卡与蓝图只显示运行中 / 需要补充 / 已完成等真实状态。显式选择技能与项目已有工作流绑定保留。
  - **后端**：`SkillWorkflowController` 删除 `GET /candidate`、`POST /activate`、`POST /confirm`（现返回 404）；`SkillWorkflowLedger` 去掉 `awaiting_confirmation` 状态，步骤产物核对通过即记为 `completed`，完成后不自动启动下一步、不自动出片；`SkillStepProgress` 删除按 `checkpoint` 拦截跳步的逻辑；`SkillWorkflowService` 删除整片对话的步骤硬闸门与给模型的「逐步停下等确认」指令；`SkillWorkflowSummary` 去掉 `checkpointCount` 与步骤 `checkpoint` 标记；接入说明中的 `checkpoint` 字段仅作兼容读取，不参与执行。
  - **旧数据兼容**：`SkillWorkflowLedgerStore` 读取旧台账时，在内存中把 `awaiting_confirmation` 步骤转换为 `completed`（作业已结束、登记了产物且磁盘文件与登记 hash 一致，同时清除旧的「可直接确认」提示）或 `needs_input`（缺产物或文件被改动）；不推断后续步骤、不启动作业。
  - **模型指令**：`CreateAgentRunner`、`SkillBrief`、`SourceDraftService`、`CreationReferenceService`、`DirectionContext` 与项目 `AGENTS.md` 模板（`agent-guide:v33`）去掉「在停点停下等用户确认」，改为只在确实缺少必要信息或需要用户选方向时提问。顶栏「查看工作流流程图」恢复为常驻入口。
- **已通过**。前端 `npx tsc -b`、`npm run lint`、全量单测 `node --test tests/*.test.mjs`（806/806）；后端步骤工作流、技能指令与 Agent 指南相关 10 个测试类共 84 项（含 confirm / activate / candidate 返回 404、完成当前步不自动启动下一步、旧台账转换与产物被改动时降为需要补充）。另经 Gemini Neon 只读复审，3 条问题已修复。后端全量 `mvn test` 1343 项中 8 项未通过，均不在本次改动模块：`ProcessOutputTest`、`LivePreviewApiTest` 各 1 项在未改动的 HEAD 上同样失败（本容器子进程回收问题）；`LivePreviewRuntimeTest` 5 项报「预览进程尚未完全退出」，推断同属进程回收（干净 HEAD 工作树缺少 Remotion 依赖而跳过，未能对照）；`WorkflowPresetApiTest` 1 项为 SQLite 锁偶发，单独运行通过。
- **未执行**。真实模型多步技能端到端制作、桌面安装与发布未执行。决策见[移除步骤确认审看](docs/decisions/2026-12-24-移除步骤确认审看.md)。

## 2026-12-24 · 工作台第五轮联调：高级工作流按需开放、旧兼容收敛与记录回溯闭环

- **源码已改**（其中「多步技能导演工作流」部分已于同日撤回，见上方「移除步骤审看与确认点」）。
  - ~~**多步技能导演工作流按需挂载与精修**~~（已撤回）：`Workbench.tsx` 在非对比/非编辑态下按需挂载 `DirectorStepBar`（普通未绑定且无候选的项目返回 `null` 零占位；检测到多步候选技能时提供轻量的「开启分步审看」可关闭条；已绑定多步技能项目展示真实步骤进度、确认点菱形标、`步骤审看 | 实时画面` 切换与流程图入口）；修复 `DirectorStepBar` 空闲态重复渲染两枚 `N/M` 徽标的问题；精修 `workbench-director.css` 适配浅/深/纸三主题；顶栏「更多」菜单中的 `workflowMenu` 亦按项目是否存在已绑定步骤/候选/工作流按需露出。
  - **旧场景编辑器与外部成片登记按需收敛**：`WorkbenchTopBar` 仅在确实存在可编辑旧场景文档（`sceneEdit.allowed` 为真）时才露出「在场景编辑器中编辑」，默认源码工程彻底隐藏置灰不可执行的旧编辑器条目；外部技能自出成片仅在存在真实候选文件时在「更多」菜单露出「登记技能成片为版本」；`TopBarInfoContent` 入口文案同步统一为「查看项目要求」。
  - **「记录」页签补齐回原对话与卡片视觉统一**：`consoleRecords.ts` 透传创作任务的 `userMessageId`，`RecordPanel` + `WorkbenchConsole` 为匹配当前会话的任务记录（特别是失败与未出片修改记录）提供一键「回原对话」直达原轮次，已有成片保留「查看 vN」；`console.css` 将记录项重设计为与「版本」页签一致的圆角卡片与柔和失败说明块。
- **已通过 / 已查验**。新增 `tests/workbench-round5-units.test.mjs` 与 `tests/workbench-round5.mjs`（覆盖普通源码项目无导演条/无置灰旧编辑器/外部成片登记/失败记录回原对话、多步技能候选邀请激活、已绑定多步待拍板审看与确认推进不误触发渲染），已通过全量前端单测、类型检查、`oxlint`、生产构建与 3 组实拍截图目视核验。
- **未执行**。后端新 JAR 编译（本机无 JDK/Maven）、真实模型端到端多轮制作与桌面安装未执行；本轮未发布。详见[工作台联调清单与方案](frontend/docs/dev/2026-12-24-工作台联调清单与方案.md)。

## 2026-12-24 · 工作台第四轮联调：版本恢复未出片保护、逐版下载、双版对比、项目要求与视觉打磨

- **源码已改**。
  - **顶栏单行化、实时预览失败归位右下侧全局通知与双区独立槽位**：移除 `WorkbenchTopBar` 左下第二行冗余「实时预览不可用」堆叠（保留单行齐平并将未出片提示精修为柔和琥珀徽章）；将 `WorkbenchMonitor` 已有成片回看时的实时预览启动失败通知由画布内联条迁移至全站 `bottom-right` 全局 toast（带「重启预览」，切往历史版本/对比模式或重连后经 `dismissToast` 自动收起）；`AppToast` 将 `top-center` 与 `bottom-right` 拆为两个独立槽位互不覆盖；`useLivePreview` 解耦实时连接与工作稿脏状态追踪，查看历史版本时不误触实时预览失败且仍保留未出片告警判定。
  - **版本列表精修与统一恢复确认弹窗**：`Workbench.tsx` 将工作稿未出片状态（`hasUnrenderedDraft`）透传至 `SceneVersionPanel` 与 `StepBackDialog`；重设计版本列表卡片间距、状态徽标与操作图标层级，并将版本列表、历史版本条、顶栏所有恢复入口统一收口至精修后的 `StepBackDialog` 弹窗（移除卡片内挤压确认框与弹窗内套框 `NoticeBanner`，改用柔和内联警示块与无硬分割线页脚）；版本列表支持逐版「下载 vN」，恢复后自动刷新工作稿与轨道。
  - **双版本对比界面重绘**：`WorkbenchPreviewCompare` 将两张卡片底部文案与按钮重设计为带图标的精炼按钮（「引用 v1 提意见 / 引用 v2 提意见」），移除所有原生 `<input type="range">`，改为与 `MonitorTransport` 同设计语言的自定义可拖拽/键盘无障碍进度条与圆形播放键。
  - **「项目要求」居中悬浮弹窗**：`WorkbenchProjectBar` 与 `BriefDrawer` 统一命名为「项目要求」，改为居中悬浮 `Dialog` 弹窗，重构为含副标题、分组胶囊标签、只读原文卡片、修改记录卡片、带保存状态提示的本机保留项编辑区与清爽操作脚。
- **已通过 / 已查验**。更新 `tests/workbench-round4-units.test.mjs` 与 `tests/workbench-round4.mjs`（覆盖单行顶栏、右下侧通知、版本卡片与统一弹窗、对比自定义滑块与按钮、恢复弹窗与项目要求抽屉及视口边界断言），已通过全量单测、类型检查、`oxlint`、生产构建与 4 组最新实拍截图目视核验。
- **未执行**。后端新 JAR 编译（本机无 JDK/Maven）、真实模型多轮制作与桌面安装未执行；本轮未发布。详见[工作台联调清单与方案](frontend/docs/dev/2026-12-24-工作台联调清单与方案.md)。

## 2026-12-24 · 工作台第三轮联调：制作过程、待确认事项、实时预览与异常恢复

- **源码已改**。
  - **服务断开与读取失败不再伪装空项目**：新增纯模型 `stageRecovery.ts`（`stageAvailabilityOf` / `livePreviewFailureOf` / `pendingQuestionOf` / `isPlainAskTurn`），当本地服务断开（`connection_error`）或版本/会话历史读取失败时，`MonitorStageEmpty` 呈现专属恢复态（「连不上本地服务 / 重新连接」「项目数据读取失败 / 重新加载」），不再退回「等待首版画面」或空项目构图预览；当引擎目录无可用引擎时，按全站通知规范以右下侧全局 toast（`placement: 'bottom-right'`）弹出「AI 引擎尚未就绪 / 前往设置」，不塞入对话栏。
  - **制作过程视觉重排与全局通知归位**：工作台所有轻量操作反馈（含插话转排队提示）统一收口至全站 `toast()` 总线（纯响应走中上方 `top-center`，移除画布左下黄条）；`MonitorStatusLine` 重设计为靠左对齐项目轴线的紧凑悬浮状态胶囊（不拉宽横条、不与中上方全局 toast 重叠）；`ProgressFrameStage` 居中装裱并将说明标签移至画面正下方胶囊；输入框上方 `.cv3-queue` 重设计为窄栏多行完整可读的「待发送」微卡。
  - **实时预览启动失败闭环**：修复 `Workbench.tsx` 此前仅透传 `live.active` 导致 `live.status === 'unavailable' / 'starting'` 丢失的问题；无成片时展示「实时预览启动失败」（带「重启预览」与「直接生成成片」）与启动中状态；有上版成片回看时在画面下方明确标示「当前回看 成片 vN（未包含最新工作稿改动）」并提供「重启预览」。
  - **待确认事项打磨与修复误显「回到最新」**：`useAwaitingSketch` 收窄到当前会话与当前会话消息；未作答 `<question-form>` 在画布呈现居中精修确认卡并配合重打磨后的 `QuestionFormCard`（整行描边选项卡片 + 全宽提交 + 独立跳过行）；修复 `useScrollFollow` 在无滚动溢出时误显示「回到最新」的缺陷；纯只读讨论（`ask`）结束返回 `awaiting_info` 时不再顶替空项目构图预览。
- **已通过 / 已查验**。新增 `tests/workbench-stage-recovery.test.mjs` 与 `tests/workbench-round3.mjs`（覆盖制作过程样图/停止/插话转排队、待确认 `<question-form>` 交互卡与直达、无成片实时预览启动失败与重启、断连与引擎未就绪恢复），已通过类型检查、`oxlint`、生产构建、全量前端单测与 4 组场景 Playwright 实拍核验。
- **未执行**。真实模型端到端制作与出片、后端新 JAR 重编译（本机无 JDK/Maven）与桌面安装未执行；本轮未发布。详见[工作台联调清单与方案](frontend/docs/dev/2026-12-24-工作台联调清单与方案.md)。

## 2026-12-24 · 工作台画面规格归位项目设置、去文本注入与移除分镜方案

- **源码已改（方案 A）**。
  - **后端**：`projects` 表（`schema.sql` + `DatabaseMigration`）新增可空 `width / height / fps` 列；`POST /api/projects` 与 `PATCH /api/projects/{id}`（`ProjectService` / `ProjectUpdateService`）支持校验并持久化 `width / height / fps / targetDurationMs`；`ProjectQueryService` 返回已保存规格（空值回退工程/默认）；`ProjectCreationService.projectSpecNote` 将项目已保存的画面规格作为结构化上下文自动附给 Agent，不再要求前端拼入对话文本。补充 `ProjectApiTest` 与 `CorrectionFilterTest` 断言。
  - **前端**：画布左下「画面规格」改为即改即存（调用 `PATCH /api/projects/{id}` 带 `If-Match`，自动展示「保存中… / 已保存」并支持「恢复默认」），彻底移除「加入制作要求」按钮与 `画面规格：...` 对话前缀注入（兼容旧版运行中后端 400 时将时长写库、宽高帧率暂存本机）；移除「先看分镜方案」与「按此方案制作」模板流程，保留输入框「＋」菜单的通用「只讨论 · 不改工程」只读模式与「用示例」入口。
- **已查验 / 已通过**。前端 `tsc -b`、`oxlint`、`vite build`、全量前端单测与 Playwright `workbench-brief.mjs`（覆盖即改即存 `PATCH`、刷新持久化、纯净对话、只读讨论与失败恢复）及浅/深/纸三主题与 900px 窄窗实拍核验已通过。
- **未执行**。后端 Maven 单测与 JAR 重编译（本机环境仅含 JRE 21，无 JDK / Maven）；真实模型生成、渲染、版本恢复与桌面安装未执行；本轮未发布。详见[工作台联调清单与方案](frontend/docs/dev/2026-12-24-工作台联调清单与方案.md)。

## 2026-12-24 · 工作台控制台动效、输入框防闪色、单图标模型钮与引用菜单重设计

- **修复浏览器残留右侧宽度缓存导致的对齐失效**：源码已改。`useWorkbenchSplit.ts` 不再读取/写入 `fengmotion:workbench:chat-width:v4/v5`，并在挂载时主动清理旧缓存；右侧宽度默认且持续跟随左侧导航栏展开宽度，仅本次会话内允许用分隔条临时微调（刷新后恢复与左侧对齐）。已在预设 `v5=216/390` 残留缓存下实测加载后左右均恢复 `244px`、内容实宽 `234px` 且缓存键已清除。
- **窄窗断点左右抽屉宽度统一**：源码已改。`nav-tree.css` 新增共享 `--hm-drawer-w`（`min(260px, calc(100vw - 48px))`，`≤600px` 为 `min(272px, 86vw)`），同时驱动 `≤1023px` 左侧浮层抽屉与 `≤960px` 右侧浮层抽屉；`columns.css` 在 `961–1023px` 将右侧停靠控制台列宽锁定为同一 `--hm-drawer-w`（此前左侧为 260px 浮层抽屉、右侧仍为分隔条收敛的 216px）并隐藏该区间无效的拖拽分隔条；同时在该区间为右侧控制台补齐与左侧抽屉一致的可见面板（`--panel` 底色、1px 左边框与阴影，避免透明停靠列只露出 239px 输入框被看成比左侧窄）；`columns.css` / `topbar-tabs.css` / `console.css` 镜像左右抽屉水平内边距（`961–1023px` 可见面板均 260px、内容实宽均 239px，`≤960px` 计入右侧抽屉 1px 边框后仍均为 239px）。已在 `1440/1180/1100/1024/1023/1000/980/961/960/900/760/601/600px` 实测左右抽屉外宽与内容实宽完全一致：`1440/1180px` 244/234px、`1100/1024px` 216/206px、`961–1023px` 260/239px、`601–960px` 260/239px、`600px` 272/251px。
- **控制台收起/展开动效与左右宽度对齐左侧导航栏**：源码已改。`Workbench.tsx`、`WorkbenchConsole.tsx`、`useWorkbenchSplit.ts`、`columns.css`、`console.css` 与 `topbar-tabs.css` 将工作台右栏第 3 列修正为纯长度 `var(--open-chat-width)` 并默认实时同步左侧 `--hm-expanded-width`（拖动左侧导航栏宽度时右侧同步跟随，旧版 `chat-width:v4` 缓存不再残留偏差），消除 `console.css` / `topbar-tabs.css` 更高权重内边距覆写后，桌面展开态内容实宽与留白（内容实宽 `234px`、距屏边 `8px`、距画布 `10px`、顶栏折叠钮 `y=44px`、输入框底边与画布底边平齐）以及收起态 `48px` 图标轨（`32×32` 按钮、距画布与屏边各 `12px`、顶对齐 `y=42px`）均与左侧精确镜像一致（窄窗 `<=960px` 保留抽屉内边距）；过渡按与 `#hm-sidebar` 一致的 `180ms cubic-bezier(.2, 0, 0, 1)` 真实逐帧滑移，过渡期临时裁剪防折行。
- **消除抽屉展开时输入框由浅闪深（全三主题）**：源码已改。`useComposerMount.ts` 在初次 `flatten()` 挂载期间同步置 `data-theme-switching` 并强制提交首帧样式后才解除隐藏，阻断 Shadow DOM 默认浅底向深色/纸感过渡时的 160ms 闪色。
- **模型按钮消除双悬浮注释、缩小为单图标并 1:1 对齐全站 `.fm-tooltip`**：源码已改。`RightPanel.tsx` 将工作台输入框模型触发器切换为 `modelTrigger="square"`（`32×32` 紧凑单图标幽灵钮）；`composerOverrides.ts` 清除 Shadow DOM 内模型按钮及其子节点的原生 `title`；`composerStyles.ts` 将 Shadow DOM 内 `[data-slot="hover-card-content"]` / `[data-slot="tooltip-content"]` / `[data-spring-tone="hint"]` 的尺寸、圆角（`8px` / 纸感 `9px`，覆盖官方 `19.2px` 大药丸）、高度（`28px`）、内边距（`5px 10px`）、字体字重、毛玻璃、阴影与三主题配色（浅色纯白磨砂玻璃、深色半透石墨玻璃、纸感棉纸硬影）1:1 对齐全站 `.fm-tooltip`，并清除 `.ui-menu-surface` 内缩 `outline`。已实测浅/深/纸三主题与相邻 `+` 钮 `.fm-tooltip` 全部计算样式逐项一致，且点击模型钮弹出菜单不受影响。
- **重设计「+」引用菜单与「从资源库引用」弹窗**：源码已改。`EmbeddedComposer.tsx`、`embedded-composer.css`、`RightPanel.tsx` 将「+」下拉菜单升级为带图标底槽、单行标题、辅助说明与分组分隔线的 `252px` 浮层；同步精修 `ResourcePicker.tsx` 与 `workbench-page-chrome.css` 的分段页签、用途切换组、双栏检索说明行与居中空态。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、前端全量单测 **801/801**、`workbench-resource-picker.mjs`（25,001 项素材三主题三视口）与 `verify-docs-sync`。已查验浅/深/纸三主题下的控制台平滑收起展开、桌面与窄窗暗色零闪白、32×32 单图标模型钮与单份三主题 HoverCard、新版「+」动作菜单及「从资源库引用」弹窗实拍截图。未执行桌面安装与公开发布。

## 2026-12-24 · 全站悬浮注释统一与「我的创作」实时背景

- **全站悬浮注释 100% 统一至 `.fm-tooltip` 体系**：源码已改。新增 `src/app/GlobalTooltipBridge.tsx` 与纯逻辑模块 `src/app/globalTooltipModel.ts` 并挂载于 `App.tsx` 根层，通过事件委托自动接管全站所有残留的原生 `title` 属性（抑制浏览器原生灰框、监听悬停期动态变更、离开后无损还原、跳过已由 Radix `HintTooltip` 接管的触发节点、自动拆出末尾快捷键键帽并在 40px 顶栏下方与视口边界内安全夹紧定位），以与侧栏完全一致的 `.fm-tooltip`（浅色/深色/纸感三主题）渲染；同步将 `ProjectsHome.tsx` 顶栏刷新按钮直接升级为 `<HintTooltip>`，新增 `tests/global-tooltip-bridge.test.mjs` 并在 `frontend/AGENTS.md` 固化规范。
- **「我的创作」窗光与树影**　源码已改。默认按设备本地时段自动轮换，日期旁的「窗外景色」提供 8 幅独立窗光背景（含「跟随本地」共 3×3 宫格），均可固定单幅：山间晨雾、林间窗光、庭前竹影、湖畔水光、檐下樱雪、松间初雪、街灯暮雨、月下疏影。选景与光照解耦：`getWindowLight` 按设备本地时钟连续计算 24 小时太阳/月亮弧线，即使固定单幅背景，光影与关键景物仍随全天流动——林间窗光随时间自左向右移光并正午收短、晨昏拉长枝影；庭前竹影叠加纸窗格影、白昼微尘与暮夜渐亮的廊灯暖晕；湖畔水光以岸柳投影搭配随日照方向与昼夜强弱迁移的折射水波光斑；檐下樱雪以柔焦花枝配 3D 翻飞落瓣并由暖春过渡至夜樱；山间晨雾随日照升高变薄抬升；松间初雪在暮夜加深雪密；街灯暮雨在黄昏到夜间逐盏点亮 32 枚柔焦街灯、清晨熄灭；月下疏影在白昼隐去月亮、黄昏升起并在夜间跨零点平滑西移。用户只选整幅景色，应用主题保持原设置。
- **本地时间**　清晨从 05:00 开始，白昼从 08:00 开始，黄昏从 16:30 开始，夜间从 20:00 开始。12 月至次年 2 月的 08:00 至 11:00 自动展示初雪，其他白昼展示林间窗光。每分钟、重新聚焦和可见性变化时校准，连续光照周期跨零点无跳变。固定背景不改变日期、问候或统计。天气为本地模拟，无定位与天气请求。
- **验证**　已通过前端类型检查、`oxlint`（0 警告 0 错误）、生产构建（0 警告）、全量测试（801 项）及文档同步校验。已查验五幅背景全天四时段实拍（含跨午夜采样、三主题、窄窗、空态、错误态、目录、自动及固定选景与刷新保留）。浏览器连续画帧检查已通过，系统和应用减弱动效均可停止绘制。未执行桌面安装及公开发布。


## 2026-12-24 · 全局通知双区定位规范落地（中上响应 / 右下待执行）

- **响应反馈统一居于界面中上方**：源码已改。`toast.ts` 新增 `toastPlacement()`，无操作按钮的纯响应弹窗（`AppToast` / `.fm-toast`）以及特效库 `.fx-toast`、项目 `.pj-notice` 统一固定在界面中上方（`top: 68px; left: 50%; transform: translateX(-50%)`），避开顶栏与右上角按钮并补齐浅/深/纸三主题与减弱动效适配。
- **待用户点击执行类通知统一居于界面右下侧**：源码已改。带 `action` 可点击执行的 `AppToast` 自动路由至界面右下侧（`data-placement="bottom-right"`，`right: 16px; bottom: 16px`），与本机同步悬浮 `NoticeBanner`（`.fm-notice-floating`）统一对齐 16px 边距并自动错层避让（`bottom: 72px`）；桌面端更新提示由顶部 `.fm-update-bar` 迁移为右下侧悬浮 `NoticeBanner`（支持「下载更新」与关闭）；规范已写入 `frontend/AGENTS.md` 并于 `ux-shell-delivery.test.mjs` 补齐单测断言。

## 2026-12-24 · 侧栏新增 Bot 入口与空白界面占位

- **左侧导航新增 Bot 按钮（位于工作流与资源库之间）**：源码已改。在 `views.ts` 新增 `bots` 视图与 `NAV` 项（顺序为 `工作流 → Bot → 资源库`），在 `iconRegistry.ts` / `NavGlyph.tsx` 接入同源 Hugeicons `BotIcon`，在 `appLocation.ts` 补齐 `bot` 路由别名、在 `AppShell.tsx` 接入 Ctrl+K 快捷检索项，在 `App.tsx` 按需挂载 `features/bots/Bots.tsx` 空白画布页（保留「返回创作」上下文）并更新 `nav-owner.test.mjs` 位置与归属断言。

## 2026-12-24 · 顶栏中上侧 Apple 灵动岛（EyeTracker 机器人）与关注入口迁移

- **关注作者与 GitHub 入口迁移至全站右上方，顶栏主题一键循环切换**：源码已改。从 `Home.tsx` 内容区移除 `.hf-social`，将其迁移至全宽顶栏 `AppTitleBar.tsx` 右侧（`.fm-tb-social`，位于搜索与主题切换左侧，带窄窗两级收敛与三主题校色）；顶栏主题按钮移除下拉菜单，改为单次点击即刻在「浅色 → 深色 → 纸感」间循环切换（悬浮提示标明当前主题与下一目标主题）。
- **中上侧升级为 Apple 灵动岛（Dynamic Island × EyeTracker）**：源码已改。新增 `frontend/src/app/DynamicIsland.tsx` 并增强 `EyeTracker.tsx`（新增 `interactive` / `className` 支持），以对话台同源跟随鼠标机器人 `EyeTracker` 为核心构建单一药丸弹簧物理形变灵动岛：
  - 空闲态默认收缩为 30px 纯圆形柔和同色珠（仅含 22px 跟随全窗光标小机器人，柔和融入浅色/深色/纸感顶栏底板、不使用突兀黑色，不抢视觉焦点）；
  - 运行态自动展开实时活动条，小机器人液态形变为 `Hexagon` 专注态，配套外缘流动光环、等宽计时器与 4 根动态律动声波条；等待/异常态切换为 `Cube` 提醒态与语义描边；
  - 点击圆珠或活动条通过 `motion/react` 显式 `width / height / borderRadius` 弹簧形变 + 固定宽内部揭示层（无 `mode="wait"` 顿挫、无 FLIP 文本压扁、隔离 CSS `transform` 过渡）原地顺滑膨胀为 `416px` 同主题浮岛面板，内含 36px 可戳互动大号机器人（对话气泡同步对齐三主题微浮样式）、实时活动直达列表、空闲快捷动作与底部流动进度光带，点外部或 `Esc` 弹性收回；顶栏与灵动岛全部悬浮注释统一接入 `HintTooltip` 并清除原生 `title` 灰框；完整适配浅色、深色、纸感三主题及减弱动效。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、壳层与首页单测及 `verify-docs-sync`。未执行无头 Chromium 截图核对（容器缺少浏览器共享库且 T3 内置预览受宿主机 AppArmor 限制）、桌面安装与公开发布。

## 2026-12-23 · 设置页信息架构全面重构与创作预设补全

- **设置模型与导航重构**：源码已改。按现代桌面应用双栏架构彻底重构设置页，移除「启动时打开」、只读「快捷键表」、整套「壁纸（含 `App`/`AppShell` 壁纸层）」与「插件 / 实验室」空壳分区，重建为 **通用 / 外观 / 创作预设 / AI 与模型 / 数据与存储** 5 个核心分区 + 底部 **关于与更新**。
- **补全高价值预设并接通消费方**：源码已改。
  - **通用**（`SettingsGeneralSection.tsx`）：接入发送快捷键（`Enter` / `Ctrl(⌘)+Enter`，联首页 `HomeComposer.tsx` 与工作台 `useComposerMount.ts`）、生成中发送策略（队列 / 立即插话，联 `RightPanel.tsx`）、创作与渲染完成通知权限开关、本地服务连接状态与自定义地址、接口请求超时（15/30/60s，写入 `writeStoredConfig`）以及 `/api/capabilities` 本机能力体检。
  - **外观**（`SettingsAppearanceSection.tsx`）：三主题预览 + 「跟随系统明暗」实时同步（`App.tsx`）、界面字号缩放（`data-font-scale`）、工作台默认时间线密度（联 `WorkbenchTimeline.tsx`）与减弱动效。
  - **创作预设**（`SettingsCreationSection.tsx`）：新增 4 套一键场景预设包（横屏讲解 / 竖屏短视频 / 电影感 4K / 方形社媒动效）、新项目默认规格（画幅 / 目标时长 / 帧率 / 分辨率）、工作台预览回放预设（成片循环、选区默认循环、静音开始预览、时间显示格式，已接通 `StageFrame.tsx` 与 `Workbench.tsx`）。
  - **AI 与模型**（`SettingsAiSection.tsx`）：引擎版本与能力标签、默认思考强度（联 `useHarnessSelection.ts`）、全局导演风格说明（含 3 枚快捷风格胶囊）与默认展开思考过程开关。
  - **数据与存储 / 关于与更新**（`SettingsDataSection.tsx`、`SettingsScreen.tsx`）：素材去重占用、轻量预设配置导出与预览导入、一键清理未发送对话草稿、一键重置工作台面板尺寸记忆、条件显示的旧 IndexedDB 清理、恢复默认设置，以及桌面壳 `updateStatus` / `downloadUpdate` 软件更新入口。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、前端全量单元测试与 `verify-docs-sync`。未执行本轮无头 Chromium 截图核对（容器缺少浏览器共享库且 T3 内置预览受宿主机 AppArmor 限制）、真实桌面打包更新与公开发布。

## 2026-12-23 · 工作流与资源库初始读取/失败态收口

- **工作流离线/初始读取与失败态**：源码已改。
  - `localDocuments.ts` 新增 `initError` 字段记录 `initializeDocuments()` 初始化失败（不污染既有 `error` 写入/冲突语义），`LocalDocumentsBoundary.tsx` 同步消费并在 `ready` 恢复时自动清零旧初始化报错。
  - `Workflow.tsx` 将 `docState.initError` 接入 `docError`，在初始等待后端就绪（`!workflows.length && !backendReady`，涵盖「正在读取工作流…」与「工作流读取失败」两态）时统一隐藏顶部 `.wfh-head`（标题、空计数、搜索框、`导入技能` 与 `新建` 按钮）并屏蔽 `/` 搜索热键；彻底修复仅 `/local-documents` 失败或后端响应前顶部栏残留 `— 条制片线`、以及页面卡死在「正在读取工作流…」无法转入「工作流读取失败」的问题；后端恢复后自动恢复顶栏与同步状态条。
- **资源库（我的素材 / 特效库）初始读取与失败态**：源码已改。
  - `Assets.tsx` 与 `AssetCanvas.tsx` 在尚无首屏数据且处于初始读取中或读取失败（`!page && (loading || loadError)`）时，隐藏上方 `AssetsToolbar`（范围下拉、搜索框、分类计数、排序/视图/选择）、隐藏冗余的「文件夹暂时无法读取」横幅并隐藏顶栏右侧「导入素材」按钮（保留顶层分区切换栏，与参考片库一致）；点击「素材库读取失败」中的「重试」会同步重读文件夹列表。
  - `FxLibrary.tsx` 同步对齐，在无已加载技法且处于初始读取中或读取失败时隐藏 `.fx-cmd` 工具栏与顶栏「导入来源」按钮。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、`p1-local-documents-safety` / `system-persistence` / `*workflow*` 定向单测（75/75）、`*asset*` / `*fx*` / `*reference*` 定向单测（51/51）与 `verify-docs-sync`；已在 `workflow-library-ui.mjs` 与 `asset-library-ui.mjs` 补齐离线/失败态无上方工具栏与重试恢复断言（未执行本轮无头浏览器复拍，因容器重启后缺少 Chromium 系统共享库且 T3 内置预览受宿主机 AppArmor 限制）。未执行桌面安装与公开发布。

## 2026-12-23 · 首页主内容区双模块恢复原版

- **左侧品牌与输入区恢复原版**：源码已改。`Home.tsx`、`HomeComposer.tsx` 及 `home-film/{brand-line,composer,engine-picker,tactile-workdir}.css` 恢复 `33fddaaa` 原版视觉与结构：大号品牌行（40px 标志、`26px` 品牌名、`|` 分隔符与 `17px` 标语）、无缝 `24px` 圆角输入卡（`66px` 最小高度、移除底栏灰底与横隔线、恢复透明幽灵 `+` 与 `32px` 目录胶囊及右下角淡显字数）、4 枚 `28px` 纯文字灵感胶囊、雾现占位动效与底部快捷键提示；保留同名附件按 ID 独立移除、引擎探测取消、目录键盘导航与窄窗防溢出修复。
- **右侧书法文案与样片轮转恢复原版**：源码已改。移除下方 `样片 01 02 03` 控制条，恢复 `78px/64px` 两行书法比例、原版逐字入场节拍、`3D` 翻转 10 秒样片转场与三轮高亮配色（纸感主题保持深金墨色），并补齐减弱动效/静态模式下手绘牵线与下划线首帧立即可见及容器缩放重测。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、首页相关单测 52/52 与 Playwright `home-ui.mjs` 三主题（浅色/深色/纸感）回归。已查验三主题与离线态截图对照原版。未执行桌面安装与公开发布。

## 2026-12-23 · 工作台对话区流式体验迁移与优化

- **实时 SSE 流式链路打通**：源码已改。`submitFilmCorrection.ts` 受理创作任务后立即调用 `upsertCreationJob` 通知 `creationTurnsStore` 建立 `/workflow/creation-progress/stream` 实时 SSE 连接，结束或失败时调用 `refreshCreation` 与 `announceRendered`，本地消息同步携带 `render` 元信息；用户主动取消（`cancelled`）改为中性停止处理，不再显示红错或把已发原话回填草稿，并强制拉回已落盘的过程与回复。
- **输入框流式控制迁移**：源码已改。将原独立对话页的创作回合停止键（`canStop`）、运行中即时插话（`steerCreationJob`，未送达自动降级排队）、追问队列（按会话隔离、停止时暂停续发、支持继续与移除）以及 `todo_write` 任务清单抽屉（`ChecklistDrawer`）完整迁入工作台 `RightPanel.tsx` 与 `WorkbenchConsole.tsx`。
- **长对话隔离与阅读体验**：源码已改。`RightPanelThread.tsx` 对 `UserMessage`、`WorkbenchAiBlock` 及 `noChangeByTaskId` / `saveRetryByTaskId` 实施 `React.memo` 与稳定引用隔离，流式增量不再击穿历史消息重渲染；补齐切回运行中会话不抢滚守卫、发送/插话/作答后自动贴底、交互式提问卡回发（`send`）、失败重试（`retryLastRound`）与轮次改动检查点（`CheckpointDrawer`）；在 `thread-shared.css` 补齐原独立对话页收敛后缺失的 `.cv3-process-toggle`、`.cv3-notice`、`.cv3-divider`、`.cv3-diagnostic`、`.cv3-changes`、`.cv3-queue` 与 `.cv3-todo-dock` 三主题样式。
- **验证结果**：已通过 `npx tsc -b`、`npm run lint`（0 警告 0 错误）、`npm run build`（0 警告）、前端全量单元测试 **788/788**（含新增 `workbench-streaming.test.mjs` 4 项）及 Playwright 无头 Chromium 隔离回归（`workbench-streaming-ui.mjs` 与 `chat-motion-ui.mjs`）。已查验浅色、深色、纸感三主题（440px）及窄栏（340px）实时流式思考块、工具树、诊断分隔线、任务清单抽屉与插话/排队条截图。未执行真实外部 AI 后端联调、桌面安装替换与公开发布。

## 2026-12-23 · 前端交互与加载

- **应用外壳**　创作列表和工作台分别按需加载，切换项目时保留当前会话归属。窄窗设置首帧直接使用紧凑布局，拖动状态跟随场景轨道释放。
- **构建与实时预览**　保留默认体积警告阈值，按需加载聊天语法，压缩 AAC 编码器内联 Worker。实时预览的规格与错误按画面隔离。
- **对话与模型状态**　模型目录支持分引擎恢复，等待时允许撤回发送。输入框加载失败保留草稿，取消失败可重试。字幕只展示任务实际返回的解析摘要。
- **创作与工作流**　分开显示项目、任务和工作稿的加载结果。修复切换项目、迟到的运行回执和重复读取覆盖新草稿的问题。
- **工作台与引用**　引用素材和特效按页读取，翻页与搜索可恢复。时间线折叠和全屏退出还原焦点，监看区与控制台保留取消失败后的重试入口。
- **资源与确认框**　清理失效的参考片播放回调，关闭特效导入后终止扫描。跨页删除默认聚焦取消，键盘可在弹窗内循环操作并在退出后返回原按钮。
- **连续输入与动效**　减弱动效不再重建输入框。连续变高时使用浏览器报告的尺寸，恢复动效后已显示的文字不回退。全量前端 784 项通过，Java 1,338 项通过、2 项按条件跳过，渲染桥接 78 项通过，前端 lint 和生产构建均无警告。

## 2026-12-23 · 大型素材库按页浏览

- 源码已改。普通列表按 80 项一页读取，支持末页、指定页、分类与搜索的全库计数。当前窗口记住各入口和筛选的浏览位置。换页失败保留上一页，已选项跨页保留，批量删除提示隐藏项与范围。
- 已通过 25 项 Java 定向测试、70 项前端定向测试、类型检查、素材域 lint、Vite 构建（全局警告待处理）和首页浏览器回归。已通过 Chromium 配合本地隔离服务以及兼容夹具的 25,001 条回归，含末页 41 项、跳页、断线、响应竞态与 390/568/810/1440 px 三套主题。旧版发完 100 个列表请求报错，新版一次读取 80 项。此处统计仅限素材列表，文件夹与分类另计。
- 已查验数据库为合成索引，未写入等量真实媒体。桌面更新、远程推送和发布未执行。

## 2026-12-23 · 大型素材库中的待发送清单

- 源码已改。清单只查询所需素材，保留原顺序及不可用原因。旧服务按 ID 查询，读取失败可重试，关闭时取消。普通素材列表仍有 100 页上限。
- 已查验隔离 SQLite 中 25,001 条合成记录。同一份三项清单从 100 次列表请求后整单报错，变成一次批量查询，显示两条有效素材与一条缺失素材。设置页在 25,001 个原件和 30,000 条记录共用 15,000 个原件两组场景下均从 101 次请求降为 1 次，分别显示 24.42 GB、14.65 GB。每个原件登记 1 MiB，未生成等量磁盘文件。
- 已通过前端 768 项单测、类型检查、lint（有警告）、构建、首页浏览器回归。Java 全量 1,335 项通过，2 项未执行（本机语音模型和真实外部服务）。渲染桥接 78 项已通过。隔离服务 30 分钟并发读写已通过，613 轮操作、8,758 次读取，统计未见不一致。桌面安装与发布未执行。

## 2026-12-23 · 技能步骤收尾与重试

- 已查验终态落盘早于项目释放时，轮询会提前结束当前步骤。修复后只在同一请求仍占用该项目时维持步骤运行态，不改变普通作业查询。
- 已通过可控并发回归、工作流与队列等 28 项定向测试。Java 全量 1,336 项中通过 1,334 项，2 项未执行（本机语音模型与真实外部服务条件未满足）。未发布。

## 2026-12-23 · 素材原文件统计

- 源码已改。设置页只读一次素材筛选面，记录数与去重后的文件数、字节数来自同一 SQLite 快照。旧服务仅显示项数。
- 已通过后端定向 29 项、前端 765 项和隔离服务 HTTP 联调。已查验 3 条记录共用 2 个原件时显示 8.0 KB，删除最后一条共享记录后为 4.0 KB。桌面安装和发布未执行。

## 2026-12-23 · 创作流程与窄窗交互精修

- 源码已改。基于 1439a498，保留时间线主体和双栏首页，统一主题预览，补齐样片播放、搜索、蓝图阶段、三库浏览、资源投递与设置导入的边界状态。
- 已通过前端类型检查、lint（有警告）、构建、762 项单测和首页浏览器回归。已查验隔离 Chromium 的三主题、窄窗和错误状态，使用仓库媒体与模拟 HTTP。真实桌面安装、实际版本恢复和公开发布未执行。

## 2026-12-23 · 前端深度精修第二阶段

- 源码已改。基于已提交基线 `33fddaa` 继续做大范围界面精修，保留用户确认的 纯中性外壳、首页双栏手写布局、final4 时间线、三主题与无后端不注入演示数据。
- 首页、全局外壳、资源库、工作流、「我的创作」和同步提示完成层级、间距、状态反馈、空态、窄窗与键盘交互精修。
- 已通过：首页 22 项、导航搜索 13 项、项目页 18 项、资源库与工作流 66 项专项测试，`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`git diff --check`。全量测试日志显示 747/747 通过。
- 已查验：1440、810、560、390px 窗口的三主题与键盘交互，搜索滚动、离线通知收起/展开、热力图锁定/取消、零横向溢出。
- 未执行：真实后端联调、Electron 桌面打包安装验收与公开发布。截图使用隔离 API 和仓库样片。

最后核对：**2026-12-23** · 源码版本：**0.2.1**（基于 `cced2f3b` 界面基线，保留参考片库与特效库并收敛至工作台）。

本页是跨前端、后端与桌面端的进度入口。记录本地开发与验收事实；未提交的工作区改动、已安装的桌面资源、GitHub 发布包是三个不同状态。路线图见 [ROADMAP.md](ROADMAP.md)，架构细节见 [后端架构](backend/ARCHITECTURE.md) 与 [前端架构](frontend/ARCHITECTURE.md)。

## 当前状态

### 2026-12-23 · 工作台时间线控制台面板、接触印相片带与三主题精工材质落地（已确认方案）

- 源码已改。将用户已确认的 `final4` 方案完整落入正式工作台时间线源码（`WorkbenchTimeline.tsx`、`TimelineHead.tsx`、`TimelineRows.tsx`、`TimelineRuler.tsx`、`AudioWaveform.tsx`、`timelineDisplay.ts`），并把原型样式干净拆回现有 5 个时间线样式文件（`toolbar.css`、`grid-ruler.css`、`filmstrip-tracks.css`、`clips-selection.css`、`groups.css`，无平行补丁文件）：
  - **控制台轨头与真实轨道操作**：左侧轨头升级为圆角面板底板 + 单行控制条（22px 图标块、轨名、等宽段数徽章、折叠箭头），右侧定宽接入真实 `onTrackAction` 显示/隐藏按钮（音频轨附带静音按钮），点击后生成「待交给 AI」确认条而非直接改工程；轨道未核对时退回只读标记，锁定轨道禁用按钮；在播轨自动提亮，子轨内缩一级。
  - **控制台工具行与窄窗收起**：搜索框（含 `/` 抬升键帽）、入出点分段组（`I / O` 键帽 + 词，选中态自动收成键帽保留片段名）、标准/紧凑分段、可见窗读数与带刻度滑轨的缩放凹槽统一采用「面板 → 凹槽 → 抬升白胶囊」三层产品语言；同步修复窄窗 `@container` 选择器优先级，确保 `960 / 810 / 560px` 视口下逐级收进「更多」菜单且零横向溢出。
  - **三级标尺、接触印相片带与浮起片段**：标尺升级为秒/半秒/十分秒三级刻度、剪辑点小楔、入出点底带及播放头时码旗标（`MM:SS.cc N 帧`）；主序列片带升级为四列接触印相题注带（片号/名称/入点/时长，在播片号反白 + 2px 进度条，选中整格反白）；成片混音波形按播放头区分已播实墨与未播淡墨并叠加选中片段时段投影；片段卡片升级为顶部高光 + 双层柔影的浮起材质（文字实墨排印、视频铺满成片帧 + 左下合并角标、背景常显「全片」、悬停/选中展示空档时长，选中沿用产品导航反白胶囊），三主题（浅色/深色/纸感）同步校色。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`node --test --test-concurrency=3 tests/*.test.mjs`（**746/746**，同步更新 `workbench-timeline-ui.test.mjs` 的 `wb-tl-ruler-io` / `wb-tl-playhead-flag` 断言）、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。
- 已查验：Playwright 无头 Chromium 2× 高分实拍，覆盖标准 7 轨（浅色/深色/纸感三主题、选中片段零位移 `PICK_SHIFT_Y=0`、点击显隐与静音按钮真实弹出待确认条）、隐藏/静音/锁定三态轨头、3 轨无主序列工程、10 轨自动折叠工程及 `960 / 810 / 560px` 窄窗，全场景零横向溢出、零页面报错。
- 未执行：真实后端渲染与 AI 执行联调、Electron 桌面端打包安装验收；本轮仅更新源码与 `frontend/dist` 构建产物，未安装、未发布。

### 2026-12-22 · 工作台预览与多轨时间线

- 已查验工作台源码。画面按原始比例居中，播放控制与轨道工具分行。选中片段后，引用、聚焦、循环和清除操作按上下文显示在工具栏，预览区和轨道保持原位。右侧对话默认跟随左侧导航的展开宽度，保留手动调整与双击复位。
- 已查验时间线的数据来源。仅当轨道与成片对应且主序列连续、唯一可判定时才按切点分格取帧。没有轨道清单时保留整片。文字展示正文，图形标出起止，媒体缩略图取自对应时段的合成画面。有音频轨且成片能解码出声音时单独展示一条混音波形，配音、配乐等片段按清单标明名称和范围。
- 已查验 Chromium 中模拟接口与本地视频的组合，覆盖浅色、深色和纸感主题，3、7、8、10 轨，空项目、错误重试、选区、缩放、搜索和宽度 560–1440 像素的窗口。左右栏展开均为 244 像素。未执行真实 AI 对话、后端出片及桌面安装，本轮仅验证前端，未发布。
- 源码已改（同日续轮）：收敛时间线轨道配色——移除文字 / 图形 / 媒体 / 音频四类轨道各自的专属色相变量，统一为跟随主题的中性墨色（`--track-ink`），颜色资源只保留给选中态描边与播放头，类型差异改由图标、字重与轨道高度节奏表达；同步移除标尺下方贯穿轨道区的刻度网格纵线，并把入出点（I/O）键帽的实体描边/背景并入工具栏无边框图标语言。
- 源码已改（同日再续轮）：收敛颜色后发现图形 / 背景两类轨道底色过淡，在深色与浅色主题下几乎看不出片段存在，读作“没套样式”而非“克制”；统一提高五类片段的底色与顶部高光强度（基础片段 13%→16%，背景 6%→14%，图形 7%→13%），并把图形轨的空心端点圆圈改为实心圆点，让每类轨道都有能一眼认出的材质存在感，同时保留“颜色只留给选中态”的方向不变。
- 已查验 Playwright 实拍：浅色、深色、纸感三主题下五类轨道同屏对比、选中片段零位移（`PICK_SHIFT_Y: 0`）、3 轨/10 轨折叠两套工程结构，均 0 横向溢出、0 控制台报错。
- 已通过前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`（存在超过 500 kB 的分块提示）、`node --test --test-concurrency=3 tests/*.test.mjs`（746 项）、`node --test tests/workbench*.test.mjs`（16 项）、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。已查验将时间线缩至 150px 后仍可滚动到末轨。

### 2026-12-21 · 工作流管理页重构为「活体蓝图展台 + 配方匣」

- 源码已改。重构 `Workflow.tsx`（`WorkflowHome`）、`workflow-library.css` 并新增 `components/WorkflowBlueprintStage.tsx`，将工作流目录从五列横向管理行改为一主多从的检视台：
  - **活体蓝图展台**：当前检视的工作流以与无界画布同源的硬件节点 + 丝线语言舒展呈现，按真实结构自动选择三种蓝图——自由创作（三路供料 → 主监视器 → 审片仪返工闭环 → 交付舱）、技能步骤（`steps-v1` 步骤轨 + 检查点菱形 + 后端 `summaries` 实时进度）、分阶段评估（按 `stage` 聚合的阶段柱 + 检查点）；空白画布有专属占位。舞台浮出类型/项目与运行态胶囊，有真实产物时左下显示最新成片帧；点击舞台或「进入画布」直达编辑器。
  - **配方匣与弱化管理**：下方以结构剪影 + 状态圆点 + 一行元信息的轻量配方匣切换检视（再次单击或双击进入画布），1/2/4 条时 2 列对称；检索收为按 `/` 原位展开的胶囊，复制/删除收入 `···` 浮层并在舞台内联展示删除影响确认；底部「快速起手式」一键创建自由创作主干 / 分阶段评估 / 空白画布。断连、空库、无匹配仍走统一 `ErrorState` / `EmptyState`。
  - 三主题沿用 V3 token（纸感改用松烟墨 / 暖金 / 赭石端口色，零绿色）。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、工作流相关单测 40/40、前端全量单测 742/742（同步更新 `p5-editor-guards` 删除入口源码断言）；已查验 Playwright 无头 Chromium 隔离接口实拍图（深色/浅色/纸感、技能步骤与分阶段切换、620px 窄窗、断连错误态）。未执行真实后端联调与桌面安装验收；仅源码更新，未提交、未部署、未发布。

### 2026-12-21 · 工作流拖拽画布重构为「无界片场画布 · 空间导演台」

- 源码已改。重构 `WorkflowEditor.tsx`、`EditorCanvas.tsx`、`EditorRunDrawer.tsx`、`WorkflowNodes.tsx`、`graphLayout.ts`、`canvasFrame.ts`、`useDisplayedGraph.ts`、`workflow-editor.css`、`workflow-nodes.css` 并新增光流连线 `components/editor/SignalEdge.tsx`：
  - **100% 全幅无遮挡画布**：拆除顶部 52px 命令栏、底部 34px 抽屉栏及左右固定挤压侧栏，画布 `inset: 0` 铺满整块内容框；身份与项目绑定（原位悬浮弹窗）、保存/运行/记录动作、底部微坞（`+ 节点` · 撤销重做 · 编排形态切换 · 缩放适应 · 按需小地图）以及按需浮出的左侧节点库、右侧检查器与运行日志卡全部以毛玻璃/纸雕微型浮岛呈现，绝不挤压或遮挡画布。
  - **打破单一执行线**：新增 `spatialLayout` 三种可一键切换的空间编排形态——**剧场汇流**（新默认：左弧形供料翼 → 中央 304px 导演主监视器舞台 → 右下审片回环与右上外扩交付升弧闭环）、**剪辑多轨**（上供料轨 / 中制作交付轨 / 下审片反馈台）、**经典分层**；同步升级角色化节点形态（供料轻盈卡顶部语义光丝、主监视器取景框与扫描光带、审片取景仪、交付输出舱）、节点选中正上方悬浮快操作条（`NodeToolbar`）、光流脉冲连线（悬停/选中浮现数据类型胶囊与一键断开 `×`）及画布双击空白处原地快捷添节点。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、工作流相关单测（40/40，含 `spatialLayout` 三形态新增单测）；已查验 Playwright 无头 Chromium 6 张实机截图（深/浅/纸三主题剧场汇流、剪辑多轨+悬浮小地图、节点选中悬浮快操作条+悬浮检查器、左侧悬浮节点抽屉）。未执行真实本地后端运行联调与桌面安装验收；仅源码更新，未提交、未部署、未发布。

### 2026-12-21 · 「我的创作」升级为光影年鉴（时光汇总 + 24h 片场生物钟 + 接触印相）

- 源码已改。重构 `ProjectsHome.tsx`、`projects-home.css` 并新增纯聚合模型 `model/studioChronicle.ts` 与聚合台 `components/StudioChronicleBoard.tsx`（由 `App.tsx` 传入当前项目标识 `currentProjectId`），将「我的创作」从传统管理页升级为深度融入 FengMotion 三套主题（浅色纯白画廊、深色炭黑影棚、四阶暖纸手帐，CSS 零硬编码十六进制色值）的创作时光汇总主页：
  - **一体化创作光场聚合台**：16 周 × 7 天 `16:11` 电影帧格热力光场（含星期微轴、真实渲染出片菱形高亮、悬停预检与点击锁定当日作品直达入口）+ 四项等宽数字摘要 + 同框右栏 **24h 片场生物钟**（按真实 `creationJobs.createdAt` 本地小时生成导演时段画像，样本不足 3 轮时安静降级不造假）+ 「画幅与阶段」切换视图与 `90 天 / 30 天 / 7 天` 时间窗联动。
  - **手头这部 × 接触印相 × 近期脉络**：保留轻盈单行「手头这部」继续入口（含真实版本 `editSummary` 与按任务态切换的主按钮），新增 4 帧「接触印相 · 近期定格」（无图用极简取景框片名板），下方以去管理化的无框时间脉络 + 状态快筛微胶囊呈现近期作品；完整目录管理（搜索 `/`、筛选、排序、画廊/列表切换与重命名/归档/删除）按需展开并在嵌入态完整保留；异常与空态统一接入 `ErrorState` / `NoticeBanner` / `EmptyState`。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、前端全量单测（**741/741**，含 `p2c-projects-home.test.mjs` 18/18）；已查验 Playwright 无头 Chromium 隔离接口实拍图（深色、浅色、纸感、画幅切页、热力格锁定、目录管理、底部脉络、680px 窄窗与断连错误态）。未执行真实后端联调与 Electron 安装包验收；仅源码更新，未提交、未部署、未发布。

### 2026-12-21 · 工作流无后端禁止注入演示数据

- 源码已改。修复 `workflow/store.ts` 与 `Workflow.tsx` 在无后端时仍自动写入并展示「Token 科普视频」演示工作流的问题：后端未就绪或断连时严禁调用 `seedWorkflows()` 写入本地缓存，同时过滤历史残留的未同步自动种子（保留用户自建工作流）；无后端且无用户工作流时走全站统一的 `ErrorState` 断连提示，后端恢复连通后自动订阅刷新。
- 源码已改。同步恢复首页右侧书法动效区的原版多轮高亮配色（`#3B8CF8` / `#39B7A8` / `#E08A3C`）与严格两行黄金比例排版（`container-type: inline-size` + `white-space: nowrap` + `ResizeObserver` 重测牵线，根治 1440px 侧栏展开态下「戏」折到第三行问题）。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、工作流与持久化回归单测（35/35，含无后端禁注演示种子新增用例）、`node scripts/verify-docs-sync.mjs --working-tree`、`git diff --check`；已查验 Playwright 无后端实拍图（`0 条`、`localStorage` 零写入、居中「工作流读取失败」与「重试读取」）。未执行真实后端恢复联调与桌面安装验收；仅源码更新，未提交、未部署、未发布。

### 2026-12-21 · 侧栏统一微浮提示标签（仅收缩态显示）

- 源码已改。升级全局 `TooltipContent` 并新增 `HintTooltip`（`shared/ui/tooltip.tsx`、`styles/fm-components.css`、`App.tsx`、`AppShell.tsx`、`SidebarNav.tsx`、`PendingAssets.tsx`）：
  - 彻底清除侧栏全部原生 `title` 属性与展开态多余提示；导航栏展开时鼠标悬停不弹出任何 Tooltip。
  - 仅 48px 收缩图标轨启用全站统一的无尖角影棚微浮标签（支持主名称、计数/状态副标与等宽快捷键键帽），三主题独立校色（深色磨砂石墨玻璃 + 顶微光、浅色通透白玻璃 + 发丝边、纸感象牙棉纸 + 浓墨偏移硬影），同步优化悬停切换延迟与减弱动效兼容。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`sidebar-rail-redesign.test.mjs & nav-owner.test.mjs`（6/6）、`node scripts/verify-docs-sync.mjs --working-tree`、`git diff --check`；已查验 Playwright 展开态零提示/零原生 `title` 断言及收缩态 9 组三主题微浮标签特写实拍图。未执行 Electron 真机验收；仅源码更新，未提交、未部署、未发布。

### 2026-12-21 · 居中悬浮设置对话框

- 源码已改。按居中双栏悬浮框架构重构设置页（`SettingsScreen.tsx`、`SettingsParts.tsx`、`SettingsAppearanceSection.tsx`、`SettingsAiSection.tsx`、`SettingsDataSection.tsx`、`settings-page-chrome.css`）：
  - 由全屏页面升级为居中大圆角悬浮双栏对话框（`900×680px`、`16px` 圆角、柔和遮罩点击可关 + 右上角 `×` 关闭，保留全部无障碍 `aria-modal` / `#root inert` / 焦点陷阱 / Esc 守卫）。
  - 左栏（`216px`）含标题、嵌入式检索槽、分组导航（含顶部/底部滚动淡隐与高对比实心反白选中胶囊）及底部固定 `FengMotion v0.2.1` 品牌版本入口直达「关于与反馈」；窄屏（`< 768px`）自动收敛为顶部横向导航条。
  - 右栏采用 三层表面阶梯（左栏 / 柔和画布底 / 独立浮起圆角卡片）、无底线大标题、外置分组小标题（`SettingsGroup`）与卡片内轻发丝行分隔；「关于与反馈」升级为品牌 Hero 卡 + 整行可点击链接列表；深色、浅色与四阶暖纸感（零绿墨线纸雕）同步校色。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、设置与外壳相关回归测试（31/31）、`node scripts/verify-docs-sync.mjs --working-tree`、`git diff --check`；已查验 Playwright 无头 Chromium 8 组实拍图（深色/浅色/纸感 × 通用、外观、AI 与模型、数据与存储、关于与反馈及 640px 窄窗）。未执行 Electron 桌面真机实测；本轮仅更新源码，未提交、未部署、未发布。

### 2026-12-21 · 三主题断连与恢复提示

- 源码已改。项目、资源库、工作流与场景编辑器共用区块错误态。首次读取失败时集中展示原因和重试入口，项目列表刷新失败时保留原有内容。设置、待发送、工作台等页面复用内联横幅。
- 本机同步浮条分开展示失败原因、浏览器副本状态和恢复操作。首页将技能重试、引擎状态与发送阻断原因放回相应控件附近。纸感主题的窗口控制点和空闲标记也改用墨色、象牙色与暖金。
- 已通过前端全量测试（737/737）。已查验 Chromium 拦截本地 API 后的浅色、深色、纸感首页、我的创作、资源库与设置截图。未执行真实后端恢复和 Electron 安装包验证，本轮仅更新源码，未部署、未发布。

### 2026-12-21 · 现代无边框风格 L 型一体外壳、顶栏中上侧 Agent 状态中枢与精致影棚图标升级

- 源码已改。参照 深色外壳架构重构桌面主壳（`AppShell.tsx`、`AppTitleBar.tsx`、`SidebarNav.tsx`、`NavigationDivider.tsx`、`App.tsx`、`nav-tree.css`、`title-bar.css`、`brand.css`、`theme-v3.css`、`home-film/themes.css`）：
  - **L 型一体画布与三主题统一精修**：顶栏（40px）与左侧导航栏共用零色偏纯中性画布，主内容统一落入中右下圆角浮岛；同步打磨三套主题——**深色**（纯黑 `oklch(0.115 0 0)` 画布 + `oklch(0.145 0 0)` 石墨浮岛 + 反白药丸）、**浅色**（`#EFEFEF` 纯中性浅灰画布 + `#FFFFFF` 纯白浮岛 + `#18181B` 深墨强调，清零旧电光紫蓝 `#3A36F2`）、**纸感**（完整承袭 v0.2.0 纸感设计内核并拉开外壳与框内明度色差：暖麻外壳 `#ddd6c5` → 框内凹槽 `#e7e1d2` → 奶油内页 `#f3efe4` → 象牙高光卡 `#faf8f1` 四阶同色相暖纸层次 + `#22231f` `1.5px~2px` 浓墨描边 + `2px~5px` 硬边纸雕偏移影 + `0 2px 0` 键帽按压反馈 + `20px` 厚纸浮岛圆角 + 暖金高亮 `#f7c948` / `#7a5b00`，彻底清零 `#2F5D46` 森林绿、`#6bbf91` 绿播放头、`#b9bfa4` 灰绿舞台底与花哨彩色徽标）。
  - **全宽顶栏与中上侧 Agent 状态条**：左端纯粹保留 macOS 三色窗口控制栏；侧栏首行展开时为「FengMotion Logo + 右侧抽屉收起钮」，收缩为 48px 轨时抽屉钮融入 Logo，鼠标靠近侧栏或聚焦平滑切换展示展开钮；中上侧为全局 Agent 实时状态凹槽（执行态展示流光边框、项目名、当前阶段与等宽计时，点击展开状态浮层直达项目；空闲态安静协同承载 `Ctrl K` 快捷搜索；纸感下呈现奶油键帽压感）；右端收敛搜索与三主题快捷菜单。
  - **深色导航栏与 48px 折叠轨**：顶部单行「新建创作」、32px 紧凑主导航与高对比实心选中胶囊（Dark 亮白底深墨字 / Light 深墨底白字 / Tactile v0.2.0 暖金底浓墨字+墨线偏移影）、行尾纯等宽数字徽标、底部极简两行（「待发送」+「设置」），支持 8px 无感分隔槽拖动与 48px 图标轨折合。
  - **侧栏同源图标精修与光学校准**：将侧栏 8 枚核心导航/动作图标全量收敛至 `@hugeicons/core-free-icons` 同源光学曲线（`PencilEdit02`、`Home01`、`Clapperboard`、`FlowConnection`、`FolderLibrary`、`UserMultiple02`、`InboxUpload`、`Settings01`），并将 `16px` 导航线宽校准至 同款 `1.5` 常态 / `1.7` 激活态，彻底消除混血体量不齐与暗底发钝。
- 已通过：`npx tsc -b`、`npm run lint`（0 错误、236 警告）、`npm run build`、外壳与图标/导航定向回归测试（72 项全绿）、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。全量前端测试 733/734 通过（唯一失败为既有 `p2b-workbench-topbar-export.test.mjs` 分隔线断言）。
- 已查验：Playwright 无头 Chromium 实拍 7 组截图（深色我的创作、深色首页、深色工作流、深色 48px 折叠轨+Agent 状态浮层、浅色我的创作、纸感我的创作、920px 窄窗），逐张目视核对无遮挡、无错位。
- 未执行：Electron 桌面壳真机实测与真实后端流式并发压测；仅源码更新，未部署、未发布。

### 2026-12-21 · 创作工作台的镜头、意见与草稿

- 源码已改。单工作台保留最近项目、中央监看与右侧对话。宽度达到 1200 像素时默认显示最近项目，保留手动折叠偏好。960 像素及以下右栏改为抽屉，打开时隔离画面列和项目标题，关闭后恢复键盘焦点。
- 监看器显示来源、切点和可编辑的时间码。已核对的多镜头成片可按名称跳转，主序列显示当前镜头、位置和引用入口。分镜每页最多四镜，按真实中点取帧，保留原始比例。时间线与分镜共享播放位置，返回时保留缩放和选区。无可靠结构时不推断镜头。
- 时间尺按项目、版本和会话过滤预览引用，最新普通回复的有效区间可定位或引用。回合目录和时间尺共用原话定位。分镜按覆盖范围合并显示意见，单轨回退可从片带下方回看意见。查看历史版本时不将正文区间配到旧成片。移除明确目标需确认，删除素材不清除目标。
- 空项目可以预览三种画幅和三分线，确认后以可编辑文字加入草稿，切换画幅保留正文。提供创意和文案两种起稿方式。未改变渲染参数，未自动发送。
- 已查验 Chromium 加载生产构建，使用模拟接口及仓库示例视频，覆盖浅色、深色、纸本、480 至 1440 像素窗口、长标题、多会话、分镜翻页、镜头与区间引用、时间输入、双向定位、单轨回退、选区缩放、草稿恢复、窄窗键盘操作、历史版与版本对比、画幅和素材入口。
- 已通过前端 732 项测试、类型检查、oxlint（235 条警告）和生产构建。构建仍提示 minimax.svg 运行时解析及大分块。未执行真实后端制作、实时工程预览、实际版本恢复、导出与桌面安装。视觉效果待用户确认，未部署、未发布。

### 2026-12-21 · 我的创作顶部与无封面项目

- 源码已改。桌面端标题、版本筛选、搜索、排序、刷新、视图和新建共用一行，滚动时保留操作。窄窗分两行。无图项目和空目录用带场记板的片夹，保留原项目色和真实封面优先级。
- 已查验。Chromium 加载生产构建，在模拟接口和示例封面下对照浅色、深色、纸本，检查无图、混排、空目录、加载、错误、长标题和多项目滚动。1280×800 的首排封面上沿由 176 px 调整到 99 px。
- 已通过。360 至 1280 像素的 11 档窗口检查、搜索快捷键、输入法组合事件保护、筛选菜单、排序、刷新、视图切换、封面失败回退、工作台返回及模拟项目管理。前端 `npx tsc -b`、`npm run lint`（238 条警告）、`npm run build`、`node --test --test-concurrency=4 tests/*.test.mjs`（717/717）已通过。构建仍有 `minimax.svg` 运行时解析和超过 500 kB 的分块提示。
- 未执行本机输入法、真实项目写入及桌面打包安装。浏览器验证使用隔离模拟数据，本轮仅更新源码与前端构建产物，未部署、未发布。

### 2026-12-21 · 我的创作项目目录（初版，顶部与无图样式见上文）

- 源码已改。目录与工作台各有一个明确任务。目录用于浏览和管理项目，打开或新建项目直达原工作台。移除目录的监看屏、右侧概览与悬停选中联动，在同一画布显示画廊或列表。无封面时沿用侧栏的项目首字与色标。
- 已查验。用 Chromium 加载前端生产构建，使用模拟接口和仓库示例图，在 400 至 1440 像素窗口核对三主题、加载、空目录、失败、无匹配、无封面、长标题及多项目滚动。已通过搜索简介、筛选、排序、刷新、坏图回退、视图与滚动恢复、键盘打开及返回、新建防重、重命名、归档和彻底删除的模拟操作检查。
- 已通过。前端 `npx tsc -b`、`npm run lint`（238 条警告）、`npm run build` 和 `node --test --test-concurrency=4 tests/*.test.mjs`（717/717）。构建仍提示部分分块超过 500 kB，`minimax.svg` 引用留至运行时解析。
- 未执行真实项目写入、渲染和桌面安装测试。本轮使用隔离数据，避免修改本地项目。仅源码与前端构建产物更新，未部署、未发布。

### 2026-12-21 · 「我的创作」双浮岛方案（历史，已替换）

- 严格对齐 FengMotion 工作台设计语言与 `theme-v3.css` 三主题色板，对 `ProjectsHome.tsx`、`projects-home.css` 与 `p2c-projects-home.test.mjs` 做整体重构，确保从「我的创作」进入工作台视觉 100% 连贯一致：
  - **同源双浮岛与三主题色板**：外层沿用暖灰/深炭/暖麻画布，内部分隔出 `8px` 缝的「左主圆角岛 + 右辅 332px 圆角岛」；浅色采用纯白岛 `#FFFFFF` + 品牌靛蓝 `#3A36F2` / `#ECEBFE` + 深黑监看屏 `#111216`，深色 `#16171D` + `#3B8CF8`，纸本 `#FAF6EC` + 森林绿 `#2F5D46`（零漫画硬偏移阴影）；窄窗（`≤ 900px`）与 `embedded` 模式自动收敛为单岛。
  - **左主岛（面包屑顶栏 + 深黑圆角监看屏 + 下方片目带）**：顶栏 52px 面包屑（`我的创作 / <片名>` + 阶段芯片 + `重命名` + 品牌靛蓝 `进入工作台` 主钮）；中间深黑圆角 16:9 监看屏自带顶部规格遥测、12px 光学四角标与底部品牌主色编号胶囊（`01 | 构思`）；下方单行紧凑工具栏（筛选 + 凹槽搜索 + 排序 + 画廊/列表切换 + 刷新）配 3 列 16:9 片目卡，悬停或键盘聚焦实时联动上方监看与右栏，单击直进工作台。
  - **右辅岛（片目概览与快启底座）**：顶部 `片目概览 第 N / M 部` 与快捷新建钮；中部采用工作台同源的柔灰摘要气泡卡 + 细框靛蓝编号芯片、4 行真实规格台账（阶段 / 工程版本 / 画面规格 / 时长）、直达工作台卡与 `重命名 / 归档 / 删除` 操作条；底部锚定与工作台同源的快启新建底座（复用 `CreationGate` 互斥锁）。
  - **无障碍与真实闭环**：保留单一原生 `<button class="pj-open">` 与同级 `⋯` 菜单（严格零嵌套 `<button>`）、`STATUS_ICONS` 状态微标、`rename` / `archive` / `purge` 真实后端操作与弹窗确认、筛选/排序/滚动往返记忆。
- **已查验**：在 T3 内置实时预览浏览器（`1280×800`）逐张目视核验浅色 / 深色 / 纸本双浮岛画廊与浅色列表视图 4 张实机截图，工具栏单行不折行、3 张片目卡齐排无裁切、三主题与工作台高度一致。
- **已通过**：`npx tsc -b`（0 errors）、`npm run lint`（oxlint 0 errors，仅既有警告）、`npm run build`（构建成功）、`node --test --test-concurrency=4 tests/*.test.mjs` **717/717 全部通过（0 失败）**、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。
- **未验证边界**：当前隔离预览库中的 3 个项目均为无封面草稿，带真实封面图（`coverUrl`）的监看画面填充、4 个以上项目滚动与 `≤ 900px` 窄窗折叠仅通过源码与 SSR 单测验证，未在实机浏览器逐一点测；未重新打包安装桌面端、未公开发布。
- **部署状态**：仅源码与前端构建产物更新（工作区未提交），本机预览服务已实时生效，桌面安装包未更新、未发布。

### 2026-12-21 · 左侧导航栏针对性重构（融合 × × × 源码工艺）

- 综合无边框侧栏、低饱和色标、实心状态图标与光学取景视觉规范重构左侧导航栏（`AppShell.tsx`、`SidebarNav.tsx`、`ProjectThumb.tsx`、`NavigationDivider.tsx`、`App.tsx`、`nav-tree.css`、`footer-tools.css`）：
  - **顶部动作行合并去噪**：移除抢焦点的 36px 纯蓝满宽 `+ 新建创作` 横条，改为 × 极简单行合并动作区（柔和凹槽 `搜索… Ctrl K` + 右侧 `32×32` `SemIcons.edit` 新建创作钮，保留防连点锁），并接入全局 `Ctrl/Cmd+B` 折叠快捷键。
  - **主导航紧致化与去盒套盒**：行高收紧至 `32px`，当前项取消 1px 硬描边白盒，改为三主题独立克制高亮（浅色暖墨底 + 2.5px 左侧指示条 / 深色精密灰亮 / 纸感 Warm Folio 暖纸微卡）；「我的创作」新增 `tabular-nums` 项目数徽标；「社区」占位项降噪且仅悬停显露「规划中」。
  - **最近创作升级**：分组眉题新增计数与快捷 `+ / >` 按钮；`ProjectThumb` 无封面时由重复灰方块改为确定性 6 组低饱和影棚色调的 `28×28` 首字/双字母微标（三主题独立校色）；条目改为 双行排版（标题 + 右对齐等宽相对时间 / 语义状态点 + 阶段文案）。
  - **底部 Studio Dock 与 56px 收缩轨**：移除重复的黑圆头像按钮，重塑为 分层底栏（全宽「待发送」条保留拖拽涟漪 + 「浅 / 深 / 纸」三段式主题一键切换胶囊 + 设置钮）；修正 `app-slim.css` 对底栏按钮字号的特异性覆盖；56px 收缩态对齐 图标轨居中韵律（`34×34` 图标钮 + 实心当前项高亮 + 循环切主题钮）。
- 新增回归测试：`frontend/tests/sidebar-rail-redesign.test.mjs`。
- **已查验**：在 T3 内置实时预览浏览器（`1280×800`）逐张目视核验浅色 / 深色 / 纸感展开态与 56px 收缩图标轨 4 态截图，无重叠、无裁切、三主题对比度均衡。
- **已通过**：`npx tsc -b`（0 errors）、`npm run lint`（oxlint 0 errors，仅既有警告）、`npm run build`（构建成功）、`node --test --test-concurrency=4 tests/*.test.mjs` **716/716 全部通过（0 失败，含新增 `sidebar-rail-redesign.test.mjs` 2 项）**、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。
- **未验证边界**：未手工实测移动端 `< 760px` 窄屏抽屉滑入与素材跨区拖拽到「待发送」的实时动画；未重新打包安装桌面端、未公开发布。
- **部署状态**：仅源码与前端构建产物更新（工作区未提交），本机服务与桌面安装包未更新，未发布。

### 2026-12-21 · 首页主区回退至原版双栏设计（保留现行左侧导航栏）

- 按用户要求将首页右侧主内容区（`frontend/src/features/home/`）回退至 `4f00fc5c`（`HEAD`）原版双栏结构：左列「品牌行 + 输入作曲框 + 4 枚创作灵感胶囊 + 快捷键提示」，右列三轮书法标题动效与 10s 演示视频自动翻转轮转，右上角「欢迎关注作者 + GitHub」入口；移除未提交新增的 `HomeShelf.tsx` 与 `inspiration.css`，同步清理 `App.tsx` 中多余的 `<Home>` 属性传递。
- 兼容与稳定性保留：保留 `useHomeMorphMenu.ts` 统一 `prefersReducedMotion` 导出、保留 `Home.tsx` 发送成功与卸载时的 `URL.revokeObjectURL` 释放逻辑（不破坏草稿往返），并在 `composer.css` / `engine-picker.css` 补充底栏 flex 收缩保护，避免展开 248px 左侧导航栏时在 `1280×800` 下出现「新建项目 / 不用技能 / 模型胶囊」挤压重叠；同步更新 `frontend/tests/p5-perf-motion-cleanup.test.mjs` 的首屏轮转断言。
- **已查验**：在 T3 内置实时预览浏览器（`http://localhost:5173/?view=home`，`1280×800` 浅色主题，连接独立隔离后端 `127.0.0.1:8080`）目视核对首页文案态与 10s 演示片段轮转态截图，底栏 5 枚控件无重叠、左右双栏完整居中。
- **已通过**：`npx tsc -b`（0 errors）、`npm run lint`（oxlint 0 errors，仅既有警告）、`npm run build`（主入口包 `1,483.92 kB`）、`node --test --test-concurrency=4 tests/*.test.mjs` **714/714 全部通过（0 失败）**、根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check`。
- **未验证边界**：本次实机预览仅核对了浅色主题 `1280×800` 的文案态与演示视频轮转态，暗色/触感主题及窄窗断点未逐一再截图；未重新打包安装桌面端、未公开发布。
- **部署状态**：仅源码与前端构建产物更新（工作区未提交），本机服务与桌面安装包未更新，未发布。

### 2026-12-21 · 修复时间线分隔高度在小窗口下挤占画面区（响应式夹逼失效）

- 问题：`useTimelineSplit.ts` 把从 `localStorage` 读出的「偏好高度」（大屏上拖出来保存的值）直接当应用高度返回给 `WorkbenchMonitor.tsx`（内联 `style={{height: timelineHeight}}`），夹逼函数 `clampHeight` 过去只在拖拽/键盘调整那一刻才被调用，初始读档与容器尺寸变化（换小窗口、侧栏展开挤压等）都不会重新夹逼；CSS 侧 `.fw-tl-slot { max-height: max(112px, 100cqh - 248px); }` 虽基于已声明 `container-type: size` 的 `.fw-monitor` 真实高度计算，但 `248px` 是和 JS `MIN_STAGE`/实测播放条高度脱节的静态魔数，不是可靠的最终防线，叠加之下大屏保存的高度带到小窗口会把画面监看区挤到小于 `MIN_STAGE`（200px）。
- 修复（`frontend/src/features/workbench/hooks/stage/useTimelineSplit.ts`）：拆分「持久化偏好高度 `preferredHeight`」与「实际应用的有效高度 `height`」；新增 `useLayoutEffect` + `ResizeObserver` 监听容器，挂载与每次尺寸变化都用当前容器真实尺寸对 `preferredHeight` 重新跑一遍夹逼并写回 `height`（偏好值本身不变，回到大屏自动还原原高度）；夹逼算法抽成可独立单测的纯函数 `clampTimelineHeight(h, totalHeight, reserved)` 并导出 `MIN_TIMELINE`/`MIN_STAGE` 常量。CSS 侧 `248px` 兜底保持不动，现在只是非必要的第二道防线。
- 新增回归测试：`frontend/tests/timeline-split-resize-guard.test.mjs`（纯函数数值用例验证大屏高度在小容器下被正确夹到刚好留出 `MIN_STAGE`、容器够大时原样放行；结构断言确认改为 `ResizeObserver` 持续夹逼而非只在交互时夹逼一次）。
- **已通过**：`npx tsc -b`（0 errors）、`npm run lint`（oxlint 0 errors，仅既有历史警告）、`npm run build`（构建成功，主入口包 ~1,484.40 kB，与既有基线一致）、`node --test --test-concurrency=4 tests/*.test.mjs` **714/714 全部通过**（较 Stage 1–5 的 711 基线新增 3 项，均为本次新增的 `timeline-split-resize-guard.test.mjs`，0 失败、0 新增回归）、根目录 `node scripts/verify-docs-sync.mjs --working-tree`（通过，源码 189 项 / 同步文档 4 项）与 `git diff --check`（通过，无空白/冲突标记问题）。
- **未验证边界**：未在真实浏览器里拖动分隔条实测不同窗口尺寸下的视觉效果（仅验证了数值夹逼逻辑与结构断言），未重新打包安装桌面端、未公开发布。
- **部署状态**：仅源码与前端构建产物更新（工作区未提交），本机服务与桌面安装包未更新，未发布。

### 2026-12-20 · 前端优化全方案清单落地（Stage 1–5：P0 数据安全、全站视觉升级 2A–2D、P1 边界/离开守卫/无障碍与 P2 性能拆分）（源码与前端构建）

- 基于会话 `前端优化清单` 梳理的 50 项、15 层全清单方案，按 × Warm Folio × Studio × 参照体系，组织多路异构子代理（AGY `gemini-4-neon`、OpenCode `glm-5.4`、DeepSeek `deepseek-v4.1-flash-1214` + 常驻 Claude Opus 5.5 设计核验）分 5 阶段全部实施完毕：
  - **Stage 1 · P0 数据安全、并发隔离与全绿测试基线**：
    - 本地文档与场景 JSON 安全（`localDocuments.ts`、`LocalDocumentsBoundary.tsx`、`local-documents.css`、`documentStore.ts`、`SceneConsolePanel.tsx`，新增 `tests/p1-local-documents-safety.test.mjs`）：#01 场景 JSON 强校验 `schemaVersion`/`id`/`projectId`/`layers`；#02 按窗口会话隔离 409 冲突基线并保留可恢复副本；#04 未就绪写入排队回放并移除根 `<Fragment key={state.epoch}>` 整树重挂；#16 按 `namespace:id` 粒度追踪写错；同步加回 `/local-documents` 非数组容错与原始 JS 异常文案脱敏，浮条移至右下角不遮挡页签。
    - 工作台会话隔离与上下文守卫（`features/workbench/**`、`draftStore.ts`、`workflowContext.ts`，新增 `tests/p1-workbench-context-race.test.mjs`）：#05 `(projectId, sessionId)` 上传隔离；#06 截帧绑定 `sessionId + targetEpoch`；#07 阻断静默降级整片修改；#08 跨刷新持久化片段目标；#09 首页自动发送尊重用户键入；#14 整片修正 `clientRequestId` 幂等。
    - 项目/参考片/素材/工作流并发与历史基线修复（新增 `tests/p1-projects-ref-assets-race.test.mjs`、`tests/p1-workflow-concurrency.test.mjs`）：#12/#24 `CreationGate` 与 `refreshGen`；#10 片段编辑 `(segmentId, field, editSeq)` 隔离；#11 素材收藏远端 delta 合并；#13 `RunStartGate` 与 #15 应用版本守卫；彻底清零 `4f00fc5c` 原有 3 项历史失败基线单测。
  - **Stage 2A–2D · 全站核心视觉与交互精修（全三主题实机逐张核验）**：
    - **2A 视觉底座**：`tactile` 重塑为 Warm Folio 暖麻纸本（`#EFE8D8 / #FAF6EC / #2F5D46` 森林绿 7.8:1 对比度），清除全仓荧光黄 `#f7c948` 与漫画粗黑硬影；三主题统一 `--fm-shadow-card` / `--fm-shadow-float` / `--fm-divider`；修复展开侧栏「← 返回创作」漏字、首页占位符与工作流 3 处过小字号。
    - **2B 工作台英雄页**（新增 `tests/p2b-workbench-topbar-export.test.mjs`、`tests/p2b-timecode-pills.test.mjs`）：`成片 v2` 重复 3 处收敛至顶栏单源，统一「出片中…」文案，补齐 `#25` 导出互斥锁与诚实下载文案；暗幕播控条去除突兀实心蓝框改深色玻璃等宽读数 + 播放光环，舞台补克制 12px×1px 光学四角取景标，时间线升级五边形盾形播放头与底缘留白；右栏 AI 回复接入**可点击时间码胶囊**直跳监看器/时间线，隐藏无读数 `(-)` 空上下文圆环，修复 `.wb-a2` `--ph` 冲突致 `.cm-time` 误染强调色问题，收敛消息操作条并全工作台接入 `STATUS_ICONS`。
    - **2C 首页与「我的创作」**（新增 `tests/p2c-projects-home.test.mjs`）：修复首页 `Home.tsx` 内联样式覆盖触感书法变蓝缺陷，三主题按 `data-cycle` 独立配色并清理附件芯片硬编码蓝；「我的创作」升级为 16:9 影棚画廊（默认）+ 148px 大缩略图列表双视图 + `MenuSelect` 排序 + 四角取景空态石板 + `STATUS_ICONS` + 可执行空态 + 工作台往返筛选/滚动位置记忆（`fm-projects-state-v1`）。
    - **2D 设置页、工作流与资源库**：全屏设置页升级为 Warm Folio 纸面分组卡片，补齐 `Ctrl K` 全局快捷键并校准三主题预览样片；工作流目录接入 `STATUS_ICONS` 并修复 `.wf-row-ico` 透明态误点（`pointer-events: none`）；资源库三页统一 Warm Folio 柔纸投影与发丝线。
  - **Stage 3 · P1 异常边界、刷新保旧与沙箱安全**（新增 `tests/p3-boundary-stale-sandbox.test.mjs`）：`useFxPreviews` / `useRefCatalogLoad` 非数组与缺失字段归一化；`useHarnesses` / `useFxPreviews` / `useRefCatalogLoad` 后台重拉失败保旧缓存；移除 `useBoundSession` 对 `PROJECTS[0]` 种子的静默回落；`useLivePreview` 单次心跳瞬断不断链且退出时结算全部挂起截帧；收紧 `App.tsx` `postMessage`（拒绝 `origin === 'null'`）与 `HtmlScenePreview.tsx` 相对路径及 `event.origin` 校验。
  - **Stage 4 · P1 离开守卫、危险确认、无障碍与 200% 缩放**（新增 `tests/p4-guards-a11y-zoom.test.mjs`）：`#03` 场景编辑器与 `#18` GitHub 导入离开确认守卫；`#22` 素材批量删除披露被筛选隐藏的已选项并提供「仅删除可见项」安全出口；`SettingsScreen` 补齐 `aria-modal`、Tab 焦点陷阱、Esc 归还焦点与 `#root inert`；`MonitorStatusLine` / `LiveRunStatus` 将 1Hz 计时器移出 `role="status"`；`DialogContent` / `ResourcePicker` / `StageTimeRange` 补齐 `100dvh` 防裁切；`SearchField` 补齐 `#28` IME 组合守卫。
  - **Stage 5 · P2 编辑器精修、性能拆分与工程清创**（新增 `tests/p5-perf-motion-cleanup.test.mjs`、`tests/p5-editor-guards.test.mjs`）：`#23` 绑定项目/技能工作流删除影响披露、`#19` 技能步骤保存反馈与 `.lrc` 歌词支持、`#20/#21` 方向键微移与泳道折叠接入撤销栈、`#29/#30` 时间线禁用键盘守卫与帧率感知缩放、`PendingAssets` 关闭归还焦点；`CompareRegionBox` 双目标 `ResizeObserver`、`AssetCanvas`/`FxContent` 卡片 `React.memo`、统一 `html[data-motion="reduce"]` + OS 减弱动效、首页 `ObjectURL` 及时释放、Markdown 图片 CLS 预留；`App.tsx` 5 个二级视图 `React.lazy` 按需拆分使**主入口包由 `2,618.84 kB` 降至 `1,476.67 kB`（-43.6%）**；删除死文件 `AssetsHeader.tsx` 并清除脚本个人绝对路径。
- **已通过**：`npx tsc -b` 零错误、`npm run lint`（0 errors）、`npm run build` 构建成功、`node --test --test-concurrency=4 tests/*.test.mjs` **711/711 全部通过（0 失败）**、`git diff --check` 与根目录 `node scripts/verify-docs-sync.mjs --working-tree` 已通过。
- **已查验**：Playwright 无头 Chromium 采集并逐张目视核验 Stage 2A（5 张）、Stage 2B（三主题 + 1024/960 断点 5 张，含可点击时间码跳转 `3.5s` 实测）、Stage 2C（三主题首页与我的创作画廊/列表 7 张）与 Stage 2D（工作流/素材库/设置页 7 张）共 24 张实机截图（全部 `errors: []`）。
- **未验证边界**：未连接真实后端 AI/渲染接口做端到端实跑；200% 浏览器缩放与 `beforeunload` 在 Electron 关窗路径下未手工点测；未打包安装桌面端、未公开发布。

### 2026-12-20 · 全站图标体系重构：「影棚圆角几何 / Cinema Squircle」（源码与前端构建）

- 基于 `feat/ui-v0.2.1`（`4f00fc5c`），以圆角几何图标与逆向光学线宽控制为底座，融合光学取景与播控、精密状态微标与克制暖纸协同，建立 FengMotion 原创统一图标体系，并经 4 路异构子代理（OpenCode GLM-5.4、DeepSeek Flash、Claude Opus 5.5、Codex Astra）并行完成全站零重叠迁移：
  - **统一底座与原创影棚定制图标**（`shared/icons/{studioGlyphs,UiIcon,NavGlyph,MediaIcon}.tsx`、`styles/icons.css`、`shared/navigation/views.ts`）：安装 `@hugeicons/core-free-icons` + `@hugeicons/react` 并卸载未用 `@phosphor-icons/react` 与旧 `@untitledui/icons`；自绘 19 枚 24×24 影棚/AI/状态图标（场记板「我的创作」取代旧聊天气泡、胶片接触印相「参考片库」、光学三棱镜「特效库」、三节点汇流「工作流」、叠层「资源库」、投递托盘「待发送」、四角取景「引用画面/框选/辅助线/版本对比」、四芒星「AI 导演」、光学居中「播放/暂停/停止」及 5 枚 T3 风格状态微标）；落地 5 档逆向光学线宽（`xs 1.95 → xl 1.5`，激活态 `+0.25`）与激活态 14% 柔和双色内填（`--fm-ico-tint`），严格保持单根 `<svg>` 契约以兼容 shadcn/Radix，修复按钮×图标双层禁用透明度叠乘问题。
  - **全站清零 4 套割裂图标源与现网缺陷**：全站 17 处 `paba-icons.svg` 雪碧图、64 个文件 / 92 个 `@untitledui/icons` 直引、14 处 32×32 `MediaIcon` 粗块及 `HomeComposer` 17 处 / `ToolIcons` 9 处 / `WebSearchTrace` / `PickModeUI` / `SkillPicker` 等手绘内联 UI SVG 全部统一至 `UiIcon + SemIcons`，删除废弃 `public/assets/paba-icons.svg`；同步修复现网 2 处缺失雪碧图空白图标（`FxContent.tsx` `alert-triangle`、`RefActions.tsx` `chevron-left`）、工作台暗幕工具栏 hover 特异性与触感深色监看区焦点环 1.21∶1 对比度缺陷、特效库触感悬停前景色。保留书法动画、工作流拓扑图、进度环与 `EyeTracker` 等画布/动效图形未动。
- **已通过**：`npx tsc -b` 零错误、`npm run lint`（0 errors）、`npm run build` 构建成功；根目录 `node scripts/verify-docs-sync.mjs --working-tree` 与 `git diff --check` 已通过；全量单元测试 `node --test --test-concurrency=4 tests/*.test.mjs` 571/574 通过（3 项失败与 `4f00fc5c` 基线完全一致：`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，0 新增回归；图标/工作台/工作流/聊天/标签专项单测全绿）。
- **已查验**：使用 Playwright 无头 Chromium 渲染并高分辨率逐张目视核验三主题图标规范标本页（`specimen-{light,dark,tactile}.png`，并据此即时修复 `FmAiSparkIcon` 激活态底框细节）及首页、我的创作、工作台（深/浅/触感）、工作流、我的素材、参考片库、特效库、设置页实机截图（`/tmp/fm-ui/icons-v21-shots/`，全屏 `pabaUses: 0`）。
- **未验证边界**：未连接真实后端 AI/渲染接口做端到端实跑，未重新打包安装桌面端、未公开发布。

### 2026-12-20 · 移除独立对话页与 ViewSwitch，统一收敛至工作台（参考片库与特效库保持 v0.2 实现）

- 按用户要求保持 `frontend/src/features/reference/**` 与 `frontend/src/features/fx/**` 不变（相对 `cced2f3b` 零改动），彻底删除独立对话页与双页切换（`Conversation.tsx`、`ViewSwitch.tsx`、`view-switch.css` 及仅服务于独立对话页的 12 个组件/hook/service 文件，并移除 `index.css` 对应导入）。
- 统一所有入口收敛至工作台（`view === 'production'`）：
  - **项目列表与侧栏**（`ProjectsHome.tsx`、`App.tsx`、`views.ts`）：移除顶部「直接进入对话 / 返回对话」与行尾对话按钮；`view === 'conversation'` 固定渲染横向项目列表，点击项目、侧栏新建、列表新建与工作流打开项目均直入工作台；带 `project` 的 `?view=conversation` / `?view=chat`（启动、`popstate`、`postMessage`、`returnToCreation`）自动重定向至对应项目工作台。
  - **首页发起与资源库投递**（`App.tsx`、`Workbench.tsx`、`WorkbenchConsole.tsx`、`RightPanel.tsx`、`useWorkbenchUploads.ts`）：首页 `onStart` 无论 `create`/`chat` 均确保有真实项目并交接草稿与附件给工作台，`RightPanel` 通过 `HOME_AUTO_SEND_GATE` 在就绪后自动发送一次（`addItems` 返回 `{ ok, failed, ids }` 确保附件全部上传成功）；资源库投递统一跳回工作台并聚焦 `.fw-compose` 输入框，同时通过 `draftAttachmentToReference` 将 `sessionDraft.draft.attachments` 去重同步进工作台引用条。
  - **工作台顶栏与控制台**（`WorkbenchTopBar.tsx`、`WorkbenchConsole.tsx`、`useWorkbenchExport.tsx`）：移除 `workbenchViewSwitch`、`viewSwitchElement` 与「打开完整对话」按钮。
- 文档同步：已更新 `frontend/docs/design/{navigation-map,design-system,前端设计原则与已确认界面}.md`、`CHANGELOG.md` 与 `frontend/docs/dev/开发进度.md`。
- 验证结果：`npx tsc -b` 零错误、`npm run lint`（0 errors，190 既有 warnings）、`npm run build`（5.85s）已通过；受影响的 8 个源码断言测试全部更新（58/58 通过）并删除专测已移除文件的 `r10-conversation-ui.browser.mjs` 与 `send-to-server.test.mjs`；全量前端单元测试 `node --test --test-concurrency=4 tests/*.test.mjs` 共 **574** 项，**571** 项通过、**3** 项为既有基线失败（`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，0 新增回归）。
- 视觉与路由查验：已在 `1440×900` 暖纸浅色下通过只读反代（拦截全部非 GET/HEAD 请求）重新采集并逐张目视核验 10 张真实预览图（首页、我的创作、制作工作台 C 稿、工作流目录、工作流编辑器、我的素材、参考片库、特效库、设置通用、设置外观）；自动断言确认项目列表无对话入口、点击项目直达工作台、工作台无 `打开完整对话`/`ViewSwitch`、旧 `?view=conversation&project=...` 深链自动重定向至工作台。
- 未验证边界：已按 `v0.2.1` 升级版本号并推送至 `origin/feat/ui-v0.2.1`（**未打 tag、未触发 GitHub Release、未同步桌面安装包**）；首页自动发送与资源库投递的真实后端写接口未实跑（预览采集采用只读代理）。

### 2026-12-20 · 前端界面回退至 `cced2f3b` 基线（撤销 `6baaf30b` v4 五支柱改动）

- 按用户对照第四轮原型的回退要求，将 `frontend/src` 与 `frontend/tests/quick-search-model.test.mjs` 精确恢复至 `cced2f3b`（2026-12-19 01:48，保留资源库三页对齐、工作台 C 稿、横向项目/工作流列表、简洁侧栏底栏与深色播控条），删除仅由 `6baaf30b` 新增的 `frontend/src/shared/navigation/shortcuts.ts`。
- 同步回调 `frontend/AGENTS.md` 与 `frontend/docs/design/` 现行规范（保留 28 份过时文档清理后的清爽结构），本地待用户检视各界面预览截图后再决定是否提交推送。

### 2026-12-19 · 可见设计升级第五批（v4 五支柱，**已于 2026-12-20 回退至 `cced2f3b`**）

- 综合 Studio Dock、计数徽标、实心状态图标与四角取景框等视觉规范，经 Opus 5.5 架构评审后分四个无重叠批次（4A–4D）并在首轮视觉自检中修复侧栏主建钮样式优先级与工作流纵图裁切后收口：
  - **支柱 1 · 外壳、实心状态图标、Studio Dock 与全局快捷键**（`shared/icons/UiIcon.tsx`、`shared/navigation/shortcuts.ts`、`app/{App,AppShell,SidebarNav}.tsx`、`app/styles/nav-tree.css`、`styles/brand.css`、`features/settings/SettingsScreen.tsx`）：新增 5 枚 紧凑单色风格 `fillRule="evenodd"` 实心状态 SVG 接入全站 `STATUS_ICON` 并自动视觉微调（`.ico-status`）；抽离单源 `APP_SHORTCUTS` 共享于设置页与全局 `?` 快捷键速查弹层（`role="dialog"`，支持 `Ctrl/Cmd+B` 折叠侧栏、`Ctrl/Cmd+,` 打开设置、`?` 速查，均带输入法合成守卫）；侧栏「我的创作」增加右对齐项目总数徽标（`.hm-nav-count`）、导航图标双描边权重（`1.65 → 2.0`）、最近创作悬停就地显示「进入对话」快捷钮，底栏升级为 Studio Dock（`+ 新建创作` 主 CTA + `浅|深|纸` 一键三段主题切换胶囊 + `待发送/?/设置/头像` 紧凑行，兼容 56px 收缩轨）。
  - **支柱 2 · 「我的创作」画廊工作区重塑**（`features/project/ProjectsHome.tsx`、`styles/projects-home.css`）：默认升级为 16:9 创作画廊卡片网格并支持「画廊 / 列表」双视图持久化切换（`fm-projects-view-v1`），补齐 `MenuSelect` 排序（最近更新 / 名称排序）与页头内联统计（`N 个项目 · M 部已出片`）；有封面卡片叠加 `vN` 版本与时长角标，无封面采用 四角取景框空态石板，悬停浮现「进入工作台 / 对话」双动作条（保持 `.pj-entry`/`.pj-status` 语义与无嵌套按钮结构）。
  - **支柱 3 · 工作台 C 稿三主题播控条、取景框与精密时间线**（`features/workbench/styles/open-workbench/{monitor-controls.css,stage-card.css}`、`styles/workbench-timeline/{grid-ruler.css,clips-selection.css}`、`components/console/console.css`）：移除 `.fw-transport` / `.fw-mon-notice` 的硬编码纯黑底，改为浅/深/纸三主题原生播控条并与监看器四边统一边框衔接，舞台四角加入 12×12 轻取景框角标；时间线播放头升级为 五边形指示帽与纵贯光束，强化选中片段边线反馈；右栏对话流增加 20px 顶部淡隐遮罩并精修气泡、时间码芯片与成片版本卡。严格保持 `.wb-console-tab[data-active]`（无下划线）、`EyeTracker.tsx`、首页书法动画与资源库三页排版未改动。
  - **支柱 4 · 工作流双视图、首页「继续创作」续写条与设置微调**（`features/workflow/Workflow.tsx`、`styles/workflow-library.css`、`features/home/Home.tsx`、`styles/home-film/composer.css`、`features/settings/styles/settings-refined.css`）：工作流目录启用点阵画布双视图（卡片/列表，持久化 `fm-workflow-view-v1`，默认卡片），主热区保留 `.wf-card-hit wf-row-hit` 兼容并约束垂直流程图上下留白防裁切；首页在 `.hf-hero` 之下新增紧凑底部「继续创作」条（展示最近 3 个项目中文阶段与相对时间，点击直达工作台，窄/矮屏自动让位）；设置页补齐侧栏图标双描边权重与非激活主题卡 `-1px` 悬停微抬（纸感主题保持零位移）。
- 验证结果：`npx tsc -b`、`npm run lint`（0 error，仅既有警告）、`npm run build`、Impeccable 静态规则核查与 `verify-docs-sync.mjs --working-tree` 均**已通过**；`node --test --test-concurrency=4 tests/*.test.mjs` 590 项中 587 项**已通过**（3 项失败与改动前基线一致：`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，无新增回归）。
- 视觉查验：**已查验** `rev31` 全站三主题离线截图（首页、我的创作、工作流、设置等 72 张 0 错误；`assets` 6 张因离线夹具未挂入 `proposal-assets` 超时跳过，资源库三页未改动）与 `wb-rev31` 工作台 C 稿三主题两宽度截图（24 张 0 错误/0 观察项），均已目视核对三主题侧栏「+ 新建创作」主钮、主题切换胶囊、画廊/工作流卡片、三主题工作台播控条与五边形播放头。
- 未验证边界：真实后端接口数据、56px 收缩轨实机交互、全局 `?` 快捷键弹层动态开启与桌面安装包同步均**未执行**；当前仅源码与前端构建产物更新，未发布。

### 2026-12-19 · 可见设计升级第四批：四款参考多维度落地（白纸分组设置卡、外壳/侧栏收口、纸感对比度修复、工作流目录与工作台 C 稿精修）（源码与前端构建）

- 综合纸面层级、凹槽→纸面聚焦与状态图标语义，经复核纠偏后分两批落地：
  - **外壳、侧栏与全站令牌**（`styles/brand.css`、`app/AppShell.tsx`、`app/styles/nav-tree.css`、`shared/icons/UiIcon.tsx`）：补齐三主题纸面层级阴影与派生令牌（`--fm-shadow-card/page`、`--fm-pick`、`--fm-selection`、`--fm-divider`）以及 `::selection` / `caret-color`；`UiIcon.tsx` 导出全站唯一 `STATUS_ICON` 映射表；修复 `tactile` 纸感主题侧栏当前导航图标改用 `var(--acc-fg, var(--acc))` 的对比度问题；移除 `.hm-nav::before` 冗余眉题；将 `.hm-rail-recent-item:hover` 收敛为轻底色 wash（保留 `[aria-current="page"]` 原有 2px 强调条与纸感描边）；`AppShell` 最近创作在 `project.stage === 'rendering'` 时展示紧凑旋转 `STATUS_ICON.running` 状态图标。
  - **我的创作**（`features/project/ProjectsHome.tsx`、`styles/projects-home.css`）：修复 `tactile` 纸感主题 `.pj-header-accent` 对比度 bug（改用 `var(--acc-fg, var(--acc))`）；复用共享 `STATUS_ICON`；收口凹槽分段筛选/搜索、列表凹槽容器与行间内缩发丝分隔线（悬停隐去相邻线）、虚线空封面占位框与三主题可读语义状态胶囊。
  - **全屏设置页**（`features/settings/SettingsScreen.tsx`、`styles/settings-refined.css`）：`SHORTCUTS` 补齐真实存在的全局快捷键 `Ctrl K`（打开快速搜索）；仅在 `.set-fullscreen.set-refined` 作用域内将分区主标题升级为编辑衬线体（22px/600，去掉僵硬底横线），并将 `.set-group` 升级为三主题适配的白纸分组卡（浅/深 12px 圆角 + `--fm-shadow-card`，纸感 1.5px 硬边 + 14px 圆角；卡内 `.set-row` 内缩发丝线与悬停底色；主题/壁纸/AI 引擎卡悬停细腻反馈且保护纸感选中态硬影；800px/560px 窄窗响应式覆写）。
  - **工作流目录**（`features/workflow/Workflow.tsx`、`styles/workflow-library.css`）：标题对齐编辑衬线体（26px/600）；筛选分段与搜索框对齐凹槽→纸面语言（保留纸感激活态硬边）；状态列由 6px `.fm-dot` 升级为复用共享 `STATUS_ICON` 的语义状态胶囊（含窄列溢出保护）；修复 `.wf-row-ico` 隐藏态透明可误触问题（常态 `pointer-events: none`，悬停/`:focus-within`/`:has(:focus-visible)`/`[data-confirming]`/`@media (hover: none)` 恢复）；精修 `.wf-row-thumb` 边框与悬停反馈。
  - **工作台 C 稿右栏输入席与时间线**（`features/workbench/styles/open-workbench/{columns.css,monitor-controls.css}`、`components/console/console.css`、`components/stage/MonitorTransport.tsx`、`styles/workbench-timeline/{toolbar.css,groups.css}`）：统一右栏 `.wb-compose-box` 雕塑感纸面卡（14px 圆角 + `--fm-shadow-card` + 聚焦强调环与纸感硬边聚焦态），移除 `console.css` 冲突覆写；`.fw-transport-play` 补 `data-playing` 播放中光环、按压缩放与 `(空格)` 提示；时间线 `I`/`O` 选区按钮升级为等宽键帽样式；`搜片段` 升级为凹槽→纸面聚焦。严格保持 `.wb-console-tab[data-active]`（无下划线）、`EyeTracker.tsx`、首页书法动画与资源库三页排版未改动。
- 验证结果：`npx tsc -b`、`npm run lint`（0 error，仅既有警告）、`npm run build`、Impeccable 静态检测（0 违规）与 `verify-docs-sync.mjs --working-tree` 均**已通过**；`node --test --test-concurrency=4 tests/*.test.mjs` 590 项中 587 项**已通过**（失败 3 项与改动前基线一致：`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，无新增回归）。
- 视觉查验：**已查验** `rev29` 离线截图（三主题×两宽度：首页、我的创作、工作流目录、全屏设置、参考片库/特效库防回归，72 张 0 错误）、`settings-rev29` 全屏设置全分区三主题截图（24 张 0 失败/0 溢出）与 `wb-rev29` 工作台 C 稿三主题截图（12 张 0 错误/0 观察项）；`rev29` 中 `assets` 6 张因离线夹具 `proposal-assets` 未挂入 `dist` 而超时跳过（资源库三页未改动）。
- 未验证边界：真实后端数据、交互动效（播放中光环/旋转加载/悬停过渡）与桌面安装包更新均**未执行**；当前仅源码与前端构建产物更新，未发布。

### 2026-12-19 · 可见设计升级第三批：我的创作空态可执行、侧栏行操作悬停安全、「回到最新」带文字胶囊（源码与前端构建）

- `ProjectsHome.tsx` + `styles/projects-home.css`：`.pj-empty` 空态给出下一步可执行动作——有搜索/筛选时提供「清空筛选」（清空 q 与 filter 回到「全部」）；无项目时提供主按钮「新建项目」（把 header 的创建逻辑抽为 `createProject` 两处复用，保留 `creating` 禁用与「正在创建…」文案）；`.pj-empty h2` 加与 `.pj-header h1` 相同的衬线字体栈；新增 `.pj-empty-actions` 横向居中排列。
- `conversation-sidebar.css`：`.cv3-row-more` / `.cv3-row-new` 默认隐藏（opacity 0）时补 `pointer-events: none`，在悬停、`aria-expanded="true"`、`:focus-visible` 与 `:has(:focus-visible)` 命中时恢复 `opacity: 1; pointer-events: auto`——隐藏按钮不再可被误点、键盘 Tab 到行或行内按钮时操作钮常显；用 `:has(:focus-visible)` 而非 `:focus-within`，避免重命名输入框的程序性聚焦误显操作钮。
- `Conversation.tsx` + `conversation-extras.css`：翻离底部时的「回到最新」由 30px 圆钮改为带文字胶囊（chevron `size="sm"` + 「回到最新」12px，`width:auto; min-width:30px; padding:0 12px; gap:4px; border-radius:999px`），仍居中于输入席上缘（30px 高 + top 5px，小于 `.cv3-seat:has(> .cv3-to-bottom)` 的 40px 上留白）。
- 已通过 `npx tsc -b`、`npm run lint`（0 error）、`npm run build`；`node --test tests/*.test.mjs` 590 项，587 通过，失败 3 项与改动前一致（`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，无新增失败）；仓库根 `verify-docs-sync.mjs --working-tree` 通过。
- 离线夹具三主题×两宽度截图 78 张，0 失败/0 错误/0 阻断/0 缺图（`rev28`）；该夹具不含对话页与空态屏，因此「回到最新」胶囊与我的创作空态的可视核对未执行（代码路径已查验）。

### 2026-12-19 · 可见设计升级第二批：QuickSearch 命中高亮、按压反馈与动效 token、创作标题衬线化、状态图标三重编码（源码与前端构建）

- `quickSearchModel.ts` 新增纯函数 `highlightSegments(text, query)`：按空白拆 token、大小写不敏感匹配，重叠/相邻命中区间合并后返回 `{ text, matched }[]` 供渲染层包 `<mark>`；不改变 `buildQuickResult` 原有匹配与排序行为。`QuickSearch.tsx` 仅在有查询时，对项目名称/阶段 meta 与页面 label/hint 的命中字符包 `<mark className="hm-kcmd-mark">`，`nav-tree.css` 新增该样式（`color-mix(in srgb, var(--acc) 24%, transparent)`，复用现有 `--acc`）；新增 `tests/quick-search-model.test.mjs` 4 条高亮单测（大小写、子串合并、相邻/重叠区间、空查询）。离线截图已目视核对：查询「城市」时三条结果的「城市」二字均带淡蓝色圆角背景，低干扰且辨识度足够。
- `button.tsx`：保留现有 `active:not-aria-[haspopup]:translate-y-px`，新增同守卫的 `scale-[0.97]` 按压缩放，过渡改用 `duration-[var(--fm-motion-fast)]`/`ease-[var(--fm-motion-ease)]`（`--fm-motion-*` 不再是零引用变量，构建产物已核实）。Tailwind v4 的 `translate`/`scale` 已拆成独立 CSS 属性而非共享 `transform`，故 reduced-motion 复位写成同名属性的恒等值 `motion-reduce:active:not-aria-[haspopup]:translate-y-0`/`scale-100`，而非 `transform-none`（后者在 v4 下压不住）；已在构建产物里按字节偏移核实：两条复位规则被整体包进同一个 `@media (prefers-reduced-motion:reduce)` 块，该块出现在无条件按压规则之后，级联顺序上确实生效，不是死代码。
- 「我的创作」标题（`ProjectsHome.tsx` + `styles/projects-home.css` 的 `.pj-header h1`）从无衬线改为衬线，字体栈复用资源库三处已有写法 `'思源宋体', 'Noto Serif CJK SC', 'Songti SC', var(--font-serif)`，字距从 `-0.025em` 改为 `0.02em`（参照最接近字号的现有衬线用例）；「我的**创作**」的「创作」用 `<em className="pj-header-accent">` 配 `var(--acc)` 与 `font-style: normal`（不伪斜体，写法对齐现有 `.hm-kcmd-tag`）；嵌入模式「全部项目」同样换衬线，字号/行高/布局未动。共享空态标题 `.fm-state-title`（`fm-components.css`）只加同一字体栈，16px/600 与间距不变。离线截图已目视核对浅色与深色主题：衬线标题在两个主题下都笔画清晰、没有发虚发软，暗色背景下白色衬线对比度足够。
- `ProjectsHome.tsx` 的 `.pj-status` 状态列：把纯圆点 `fm-dot` 换成 12px 状态图标（`UiIcon` + `@untitledui/icons`，新增 `CheckCircle`/`Clock`/`HelpCircle` 收入 `UiIcon.tsx` 集中图标表并补进 `SemIcons`：done→`CheckCircle`、failed→既有 `error: AlertCircle`、running→既有 `loading: Loading01`、idle→`Clock`、unknown→`HelpCircle`）；颜色改用 `UiIcon` 的 `tone` 机制（`ok`/`acc`/`bad`/`dim`），与原 `fm-dot[data-s]` 的配色语义等价；running 态复用项目已有的 `.ico-spin`（自带 `@media (prefers-reduced-motion: reduce)` 降速，不是新发明的旋转动效）。`projects-home.css` 删除本页已死的 `.pj-status .fm-dot*` 规则，未改其他文件里 `fm-dot` 的全局语义。离线截图已目视核对：四种状态图标大小对齐、与文字同行不挤压右侧计数，`CheckCircle`/`AlertCircle`/`Clock` 形状清晰；`Loading01` 静态形状像典型加载圈，但实际旋转效果无法通过静态截图确认。
- 已通过 `npx tsc -b`、`npm run lint`（0 error，警告均为本轮未改动文件的既有警告）、`npm run build`；`node --test tests/*.test.mjs` 590 项，587 通过，失败 3 项与改动前一致（`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1，无新增失败）；仓库根 `verify-docs-sync.mjs --working-tree` 通过。离线夹具三主题×两宽度截图 78 张，0 失败/0 错误/0 阻断/0 缺图（`rev27`），已读图核对「我的创作」浅色/深色两主题与带查询词的 QuickSearch 截图。
- 未执行：`Loading01` 的实际旋转观感需在真实浏览器中交互确认，静态截图无法验证；触感主题下的衬线标题与 1024x768 窄宽截图未逐张目视（仅核对了 light/dark 1440x900）。

### 2026-12-19 · 工作台画面选区键盘微调、拖动防误触，聚焦环与归档/置顶可撤销（源码与前端构建）

- 新增动效 token `--fm-motion-fast/medium/slow` 与 `--fm-motion-ease`（`styles/tokens.css`，复用现有 `--fm-ease` 曲线，不新增曲线）；`shared/ui` 13 个组件（badge/button/checkbox/input/radio-group/scroll-area/select/sidebar/slider/switch/tabs/textarea/toggle）的 `focus-visible:ring-*` 统一改为全站既有的 `outline` 聚焦环机制（`var(--focus-ring, var(--acc))`；sidebar 原写成保留 `--sidebar-ring`，但主题里没有该 token、class 根本不生成，已改用同一个 `var(--focus-ring, var(--acc))`；badge 按 variant 保留三色环），并补上 `focus-visible:outline-solid`（Tailwind v4 的 `outline-none`/`outline-hidden` 会把 `--tw-outline-style` 写成 `none`，压过同优先级的 `outline-2`，不补就看不见聚焦环），新增 `@media (forced-colors: active)` 兜底。
- `StageTimeRange.tsx`（画面内拖选时间段，目前未在任何页面挂载渲染）：选区把手补齐键盘可达性（`tabIndex`、`role="separator"`、`aria-orientation`、`aria-valuemin/max/now`、`aria-valuetext`，←/→ 1 帧、Shift+←/→ 1 秒，复用 `edgeSpan` 越界约束）；主拖选与把手拖拽新增「按住 ≥200ms 或移动 ≥3px 才进入拖动」的防误触阈值，未过阈值松手仍按原语义落一次选区（不丢单击行为）；新增可选 `pauseIfPlaying` 回调，在真正进入拖动时调用（尚无调用方传入，留作后续接线）。
- `WorkbenchTimeline.tsx` 轨道拖拽新增播放暂停：真正进入拖动（位移 ≥3px）那一刻若 `playback.playing` 为真则调用 `playback.toggle()` 暂停；原有 3px 位移阈值与单击跳转语义不变（`playback` prop 此前声明未使用，已补入解构，本轮在 `WorkbenchMonitor.tsx` 的 `<WorkbenchTimeline>` 上补了 `playback={transportPlayback}` 实际接线，此前确实没有调用方传入）。
- 已 grep 核实工作台代码树内不存在预览质量/分辨率/帧率设置入口（仅 `fps` 用于逐帧换算），本轮不新建此类设置。
- 会话列表「置顶/取消置顶」「归档/取消归档」（`SessionGroupBody.tsx`，均为仅本页视图偏好、不触达后端）新增撤销 toast（`shared/lib/toast.ts` 现有 action 机制），6 秒内可一键撤销。
- 已通过 `npx tsc -b`、`npm run lint`（0 error，警告位置与改动前一致）、`npm run build`；`node --test tests/*.test.mjs` 586 项，583 通过，失败 3 项与改动前一致（`real-modify.test.mjs` ×2、`source-skill-workflow.test.mjs` ×1）。
- 未执行：三主题 × 两宽度的离线截图核对（本轮改动多为交互态/键盘态，默认静态截图不显影响，且 `StageTimeRange` 尚未接入任何页面），未做视觉回归；未接线 `pauseIfPlaying` 的真实调用方；桌面安装包未更新，未发布。

### 2026-12-19 · 资源库「参考片库」「特效库」按原型逐项对齐（源码与前端构建）

- 「参考片库」对齐原型 `ui-proposals/fengmotion-opus-library-2026-12-15/reference-1440.png`（源码 `src/reference.js`、`library.css`）：
  - 默认片单视图重写为每部参考片一行——左侧 248px 16:9 封面（右下时长、无视频时「只有静帧 / 暂无预览」），右侧宋体 16px 标题 +「时长 · 来源 · 段数」+ 状态圆点（已分析 / 部分分析 / 待分析）+ 一行描述 + 62px 胶片条（8 帧抽帧或按片段静帧，片段层按时间比例摆放、重叠分栏，显示 `01 0:00–0:05` 标签、未分析状态签与收藏星）+ 标签行（`#` 前缀）。
  - 工具行：`参考片 N 部 · M 段`、搜索 230×28（白底 + line2 描边）、范围分段（全部 / 收藏 / 最近浏览）、分析状态与运镜下拉（quiet 26px）、清除筛选、右侧「参考片解析未接入」灰字圆点与 26px 描边「导入参考片」。
  - `referenceApiService.ServerVideo` 新增可选 `frames`（片单胶片条抽帧图）；`RefFilmListView.tsx` 与 `styles/reference/list-view.css` 重写（类名 `rf-films` / `rf-film` 避开影院 dock 的 `rfc-*` 样式）。
- 「特效库」对齐原型 `fx-1440.png`（源码 `src/fx.js`、`library.css`）：
  - 工具行单行：类型分段（全部 / 组件特效 16 / 镜头 16 / 创作风格 14，「全部」不带计数）+ 范围分段（全部 / 收藏 / 最近使用）+ 搜索 230×28（无 `/` 键帽）+ 筛选（漏斗图标）+「未接入执行适配器」灰字圆点 + 按分类排序 + 对比 + 26px 描边「导入来源」；去掉多出的范围行与筛选/排序图标差异。
  - 分区标题：宋体 15px/600 + 数量（11px 浅灰）+ 右侧蓝色「查看全部…」带右箭头；段间距 22px，5 列网格 gap 12×10。
  - 卡片：画面 16:9 圆角 8px；标题 12.5px/500，副行 11px（标题不按分类去前缀：磁场 → ParticleMagneticField、圆形擦除 → TransitionCircleWipe、文本输入 → Text Typewriter；短用途改用原型断句与 14 字截断，如「全景一拍急推到目标特写（6f…」）；收藏星移到画面左上 24×24，实心星 #FFD66B；`groupByKind` 保持传入顺序；未接入执行适配器时不显示「生成预览」按钮（`FxPreviewRenderPanel` 直接返回空）。
  - 涉及 `FxLibrary.tsx`、`FxMetaBar.tsx`、`FxContent.tsx`、`FxPreviewRenderPanel.tsx`、`model/fxDisplay.ts`、`styles/technique/library-layout.css`、`public/assets/paba-icons.svg`（补 `filter` 漏斗）。
- 截图夹具同步：参考片示例 11 部 / 21 段 / 偏好（收藏 2、最近 2），特效示例 46 项（收藏 2、最近 2、抽帧与预览图指向原型资源）。已用原型 `library.html?view=fx|reference` 的同视口尺寸作 DOM/样式对照（工具行、分区标题、卡片标题与副行、收藏星位置、搜索框底色等）。
- 已通过 `npx tsc -b`、`npm run lint`（有警告，无新增）、`npm run build`；`node --test tests/*.test.mjs` 共 586 项，583 项已通过，失败 3 项与改动前一致（`real-modify.test.mjs` 两项、`source-skill-workflow.test.mjs` 一项）。已查验三主题 × 1440×900 / 1024×768 的 13 屏离线截图（78 张，0 失败、0 阻断请求、0 缺图）。
- 1024px 宽度下应用保留左侧栏（原型在该宽度隐藏侧栏），工具行自动换行属正常响应式；未执行真实后端数据的截图核对；桌面安装包未更新，未发布。

### 2026-12-18 · 资源库「我的素材」按整合原型逐项对齐（源码与前端构建）

- 「我的素材」对齐整合原型（`ui-proposals/fengmotion-integrated-2026-12-15/shots/library.png`，资源库视觉来自 `fengmotion-opus-library-2026-12-15/src/{assets.js,library.css,data.js}`）：
  - 卡片：缩略图无边框铺满（圆角 7px），按素材比例整行铺满（目标行高 154/139/126，行间距 9、卡间距 10）；图上显示状态签（左上）、视频时长（右下，带小数时如 `0:02.4`）、实心收藏星（右上）、演示角标；卡下名字 12.5px/500，规格行统一为「格式 · 尺寸 · 大小」（窄卡 <205px 只留「格式 · 大小」），右侧「引用 N」；演示不再写进规格行。
  - 音频与文档：改为 50px 文件行，与图片行同一排版流；就绪音频显示圆形播放钮，失败音频显示音波图标与错误签；规格依次为规格 · 时长 · 示例 · 引用 N。
  - 日期分组：今天 / 昨天 / 7 天内「M月D日 · 星期X」/ 同月「M月D日」/「更早」，与原型 `dayLabel` 一致。
  - 工具行与顶栏：范围（无框文字按钮）、搜索（230×28）、类型分段（灰底白块）、图标式排序、视图分段、选择（circle-check）、导入（upload）均为 26–30px；顶栏宋体 18px 页签、去掉顶栏与工具行下的分隔线；右侧新增「待发送」入口（与侧栏底部共用 `PendingDrawerContext` 打开同一抽屉）；`formatBytes` 对齐原型（MB 恒一位小数，如 `18.4 MB`）。
- 涉及 `frontend/src/features/assets/components/{AssetCanvas.tsx,AssetsToolbar.tsx}`、`model/assetDisplay.ts`、`services/assetApiService.ts`（`formatBytes`）、`shared/components/MenuSelect.tsx`（`iconOnly`）、`features/library/{LibraryHeaderTabs.tsx,library-tabs.css}`、`features/assets/hooks/usePendingDrawer.ts`（新增）、`app/AppShell.tsx`、`public/assets/paba-icons.svg`（补 `sort` / `send-box` / `star-fill`）、`styles/myassets/library-polish.css`。此前 `mya-v2` 仅迁移了顶栏、工具条与日期分组，卡片样式仍沿用旧版，并非被其他分支覆盖（已核对全部分支、git 不可达对象、构建产物与工作树快照）；审图截图夹具的资源示例数据同步为原型 30 项（含状态签、收藏、字体、引用与时间分布）。
- 已通过 `npx tsc -b`、`npm run lint`（有警告，无新增）、`npm run build`；`node --test tests/*.test.mjs` 共 586 项，583 项已通过，失败 3 项与改动前一致（`real-modify.test.mjs` 两项、`source-skill-workflow.test.mjs` 一项）。已查验三主题 × 1440×900 / 1024×900 的「我的素材」等 13 屏截图（离线夹具，78 张，0 失败、0 阻断请求）；交互冒烟 6 项通过（顶栏待发送打开抽屉、排序菜单与切换、选择模式、点开详情、文件行文案）。
- 未执行真实后端数据的截图核对；桌面安装包未更新，未发布。

### 2026-12-18 · 工作台按第四轮 C 稿重排，项目、对话与搜索精修（源码与前端构建）

- 工作台改为导航、中央播放器与通栏时间线、右侧对话。项目与交付操作在页头，逐帧、跳切、整片循环、静音及全屏随播放器。已核对且连续覆盖片长的主序列直接显示在缩略片带上。轨道不明时保留整片浏览，不推断镜头或可修改范围。
- 「我的创作」区分工程版本、制作状态和缺失数据，保留项目整行打开与进入对话的不同操作。对话中的帧引用与正文同行，成片信息在右栏内完整显示。技能、上下文和模型入口在窄栏下分配独立空间。

- 源码已改：新增 `app/QuickSearch.tsx`、`app/quickSearchModel.ts`、`app/ProjectThumb.tsx`，调整 `app/AppShell.tsx` 与 `app/styles/nav-tree.css`。Ctrl K 使用单一扁平序列与单一当前项：方向键跨项目与页面分组并循环，鼠标移动与键盘共用同一高亮，回车打开当前项而不是第一项；输入法合成中的回车与 Esc 不触发，Esc 关闭后焦点回到打开前的位置；空查询先列最近 4 个项目并保证页面入口在首屏内；弹窗高度固定，无结果、重开和 390px 窄窗可用；补充 combobox/listbox 语义、结果数播报和底部键位说明。检索范围文案改为「项目与页面」，不承诺搜索素材文件或工作流实例。
- 侧栏最近创作改为 ul/li 内的真实按钮，显示真实封面（缺失或加载失败时统一回退为图标，不配图）、项目名、状态文字、时间，当前项带左侧标记；不再把合成文件数显示为版本数。时间统一为刚刚、N 分钟前、N 小时前、昨天、M/D，跨年带年份。
- 已通过：`node --test tests/quick-search-model.test.mjs` 7/7；对改动文件单独运行 `oxlint` 退出码 0。
- 已查验：隔离 vite（5191）加全部接口本地 stub 的 Playwright 无头 Chromium，亮色 1440×900 的空查询、「城市」、无结果、末行与侧栏，390×800 窄窗，暗色各截图并读图核对；键盘跨组与循环、悬停与键盘一致、输入法回车、合成中 Esc、Esc 回焦点、窄窗不溢出等断言通过。未读取真实后端或用户数据。
- 已通过 `npx tsc -b`、`npm run lint`（有警告）与 `npm run build`（有大包提示）。全量 `node --test tests/*.test.mjs` 共 586 项，583 项已通过。失败与改动前 573/576 的三项相同，涉及 `real-modify.test.mjs` 两项场景修改和 `source-skill-workflow.test.mjs` 一项文件扩展名断言。
- 已通过隔离 Chromium 的 39 项工作台检查。分栏与播放 9 项、主片带与时间线 14 项、版本及对比 6 项、连续切版 10 项。切版检查逐次比对四段取帧颜色。另核对 315px / 368px 输入区的长模型名和技能按钮命中位置。已查验三主题和不同窗口的关键截图，示例界面使用本地样片和模拟接口。
- 已查验无轨道清单时的播放器提示，已通过「重新检测」与清除选区保留草稿的操作检查。另有一次 1160×740 完整对话的多行填充立即回读得到旧文本，独立复测连续三次已通过，原因未确认。
- 未执行真实后端生成、文件导出、实体输入法及读屏验证。桌面安装仍为上一轮资源，未发布。

### 2026-12-17 · v0.2.0 界面精修已同步至本机 Linux 桌面版

- 已通过安装资源校验。上轮生产构建的 1,349 个文件与安装目录逐一匹配，原版另有完整备份。保留 386 个旧版按需加载资源，供更新时仍打开的窗口使用。桌面壳、随包后端及 v0.1.3 入口未更换。
- 已通过隔离配置下的 Electron 启动与 12 个界面状态检查，已查验首页、工作流、三库、设置和三主题截图。风格封面 51/51 解码成功。详见[桌面更新与回滚说明](desktop/README.md)。
- 已打开的窗口需保存工作后完全退出并重新启动。未执行真实模型生成、导出或其他平台验收，未公开发布。

### 2026-12-16 · v0.2.0 集成后的界面精修（仅源码与前端构建）

- 保留首页输入与动画分区、232/56px 导航、工作台分栏、工作流画布布局、三库浏览模式和全屏设置。调整项目行、导航反馈、对话状态、预览与时间线对比度、工作流结构缩略图、资源库页签及设置行。首次打开工作流按安全区取景，项目读取失败时不再显示首次创作引导。
- 已通过 `frontend/` 下 `npx tsc -b`、`npm run lint` 和 `npm run build`。Lint 有警告，生产构建有大分块提示。全量 `node --test tests/*.test.mjs` 为 573/576，改动前为 571/574。增加的两项工作流缩略图测试已通过，三项失败与基线相同，详见 [前端开发进度](frontend/docs/dev/开发进度.md)。
- 已通过 Chromium 生产构建回归，5 组视口与主题各 38 个检查点。已查验关键截图和几何数据，三库页签对齐，测试流程在两档窄窗均完整入画。使用隔离的接口数据和本地测试视频，未执行真实生成、后端联调和 Electron 安装验收。
- 未替换本机桌面资源，未公开发布。下方安装记录对应精修前的集成版本。

### 2026-12-16 · `v0.2.0` 独立版本隔离、两阶段生产前端视觉升级与桌面默认入口切换（外壳 / 232px 侧栏 / 三主题 / 首页 / 我的创作 / 工作台 / 工作流 / 资源库 / 设置）

- 根因与目标：为在不破坏 `v0.1.3` 原工作区与原有版本安装的前提下交付新版界面，创建独立分支与隔离 worktree `feat/ui-v0.2.0`（版本升至 `0.2.0`），分两阶段完成 React 19 生产前端全站页面（第一阶段：外壳 / 首页 / 我的创作 / 工作台；第二阶段：工作流 / 资源库 / 设置弹窗）的真实迁移，并将本机桌面默认启动入口 `fengmotion` 切换至 `v0.2.0`（原 `v0.1.3` 保留于 `fengmotion-v0.1.3`）。
- 源码已改（仅当前 `feat/ui-v0.2.0` 工作树，原工作区零改动）：
  - **版本与桌面运行时隔离**：`frontend/package.json`、`desktop/package.json` 升至 `0.2.0`；`desktop/electron/main.ts` 支持 `FENGMOTION_APP_NAME` / `FENGMOTION_DESKTOP_NAME` 隔离单实例锁与 `userData`，默认启动背景色对齐 `#F2F1ED`。
  - **第一阶段（三主题色板、232px 侧栏与核心三页）**：`frontend/index.html`、`features/settings/model/settings-model.ts`、`styles/{brand,theme-v3}.css`、`shared/navigation/views.ts`、`shared/icons/UiIcon.tsx`、`app/{App,AppShell,SidebarNav}.tsx`、`app/styles/{nav-tree,library-drawer}.css`、`features/assets/styles/pending-assets/footer-tools.css`、`features/home/styles/home-film/{hero,themes,brand-line}.css`、`features/project/styles/projects-home.css`、`features/chat/styles/conversation-layout.css`、`features/workbench/styles/workbench-a2/{tokens,themes}.css`。
  - **第二阶段结构与交互全面集成（我的创作 / 工作流 / 资源库 / 全页设置）**：
    - **我的创作**：`app/App.tsx` 与 `features/project/{ProjectsHome.tsx,styles/projects-home.css}` 将侧栏「我的创作」路由至全幅横向项目列表（`全部 / 草稿 / 时间线` 筛选、搜索、状态与编辑直达）；
    - **工作流与画布编辑器**：`features/workflow/{Workflow.tsx,WorkflowEditor.tsx,components/editor/EditorCanvas.tsx}` 与对应样式将卡片网格改为 5 列横向状态行（`.wf-rows` / `.wf-row`）；编辑器默认收起左栏以 `+ 添加` 浮层胶囊展开浮动构建抽屉，并去掉底栏重复的「添加节点」；
    - **资源库统一顶栏与三页重构**：新增共享 `features/library/{LibraryHeaderTabs.tsx,library-tabs.css}` 并在 `AppShell.tsx` 去掉阻断抽屉直达三页；`Assets` 将分类栏收进工具栏「范围」下拉浮层，改用按日期分组的无边框媒体画廊与独立横向音频条；`RefLibrary` / `RefFilmListView` / `RefActions` / `usePlayerNavigation` 默认提供浅色片单列表，点击影片或片段进入影院拉片态并提供「返回片单」；`FxLibrary` 接入统一顶栏、5 列海报墙并隐藏常规封面的 `仅封面` 角标；
    - **全屏沉浸式设置页**：`features/settings/{SettingsScreen.tsx,styles/settings-refined.css,styles/settings/model-popover.css}` 通过 `createPortal(..., document.body)` 渲染全屏双栏设置页（48px 顶栏 `< 返回 | 设置 | 仅当前设备`、228px 四分组左栏导航、740px 居中内容区及模型浮层 `z-index: 210` 抬升）；
    - **可收缩 56px 竖行图标导航栏**：`app/{AppShell.tsx,SidebarNav.tsx,styles/nav-tree.css}` 与 `features/assets/styles/pending-assets/footer-tools.css` 将抽屉收缩钮从整栏隐藏改为收缩成 56px 图标导航栏（仅 `wb-fullscreen-active` 工作台全屏时完全隐藏），顶部保留品牌图标并在悬停/聚焦靠近时切换为展开抽屉按钮，中部保留居中搜索与导航图标，最底部放置「待发送」图标（其上保留设置入口），并通过 Playwright 浅/深双主题收缩、悬停切换与复原校验。
    - **首页输入框（HomeComposer）UI 与交互深度打磨**：升级 `features/home/hooks/useHomeMorphMenu.ts`（基于 嵌入式输入框 `MORPH`/`springEase` 的纯 GPU 合成零重排弹簧展开 + 150ms 退出收口保留挂载 + 视口上下边界自动翻转 `data-side`）；优化 `shared/components/MenuSelect.tsx`（新增 `alwaysShowValue`）与 `features/skills/{components/SkillPicker.tsx,styles/skill-picker.css}`（中性默认态 `[✦ 不用技能 ∨]` 不再误触发 `data-on`）；更新 `features/home/components/HomeComposer.tsx`（`Tab` 一键采纳示例、4 枚空态灵感胶囊、富媒体双行附件卡片、引擎横向双栏滑轨防重叠与 `+` 彩色徽标，保留内联发送门禁）及 `features/home/styles/home-film/{themes.css,brand-line.css,composer.css,engine-picker.css,tactile-workdir.css,composer-attach.css}`（Dark/Light/Tactile 三主题材质分层、聚焦微光倒角、工具栏幽灵→胶囊→实心发送 3 级层级）。
- 已通过与实测状态：
  - **已通过**：全部源码与样式收口后 `frontend/` 下 `npx tsc -b`、`npm run lint`、`npm run build` 退出码均为 0（改动文件零新增 Lint 警告）；8 组定向单测（`nav-owner` / `theme-contract` / `ux-settings-persistence` / `entry-navigation` / `workflow-editor` / `fx-display` / `skill-presets` / `r3-s45-labels`）75/75 全部通过；本次深度打磨收口后复测 `npx tsc -b`、`npm run lint`、`npm run build` 退出码 0，5 组定向单测（`f1-skill-kept` / `l2-skill-choice` / `j1-upload-purpose` / `j1-home-send-gate` / `theme-contract`）26/26 全部通过；`node scripts/verify-docs-sync.mjs --working-tree` 通过（此前全量 `node --test tests/*.test.mjs` 实测 571/574，3 项为基线 `HEAD` 既有失败，与本改动无关）。
  - **已查验**：基于生产构建 `vite preview` 运行 11 场景 Playwright 无头 Chromium（1440×900）审校与 Dark / Light / Tactile 三主题 `HomeComposer` 多态实测（含空态、`Tab` 示例采纳、灵感胶囊填充、图片+视频双行附件卡片、`+` 菜单与引擎/模型双栏抽屉展开；工具栏 5 控件均对齐 `32px` 高度、`overflow=0`、`pageErrors=[]`）并逐张目视核验；同步 `dist/` 至 `~/.local/opt/fengmotion-desktop-v0.2.0/app/dist/` 后，通过隔离 `FENGMOTION_APP_NAME` + `xvfb-run` + `--ozone-platform=x11` 实机启动 Electron 并以 `FENGMOTION_SCREENSHOT` 核验首帧渲染正常；原 `v0.1.3` 安装目录与原仓库 `git status` 均未受影响。
  - **未验证边界**：交互式鼠标拖拽建连、音频/视频文件上传与 Windows/macOS 跨平台打包未在桌面端手工点测。
- 部署状态：**本机已安装并于默认桌面入口启用 `v0.2.0`（`~/.local/bin/fengmotion` / `fengmotion.desktop` 及 `~/.local/bin/fengmotion-v0.2.0` → `~/.local/opt/fengmotion-desktop-v0.2.0`，前后端配置隔离至 `~/.config/FengMotion-v0.2.0`）**，原 `v0.1.3` 保留于 `~/.local/bin/fengmotion-v0.1.3` 及备份 `~/.local/opt/fengmotion-desktop/app/dist.bak-v0.1.3-20261216`；未发布公开安装包。

### 2026-12-10 · 封装 `@fengmotion/kit` v2 可复用 80s 赛璐璐引擎 `cel80`、修复引号故事误抽/重复预渲与 `--stills` 缩放，完成两阶段英雄帧门禁实测（`v32`）

- 根因与目标：针对首轮 30 秒 2D 盲评暴露出的「引擎未模块化只能从零重写缩水版」「讲一段『…』的连贯故事被误抽成必现上屏文案」「`outputMode=render` 下 Agent 自己先渲一遍 MP4 与平台重复耗时」，以及后续 `gpt-6-astra` 报错 `rejects images larger than 1048576 bytes` 问题，本轮完成引擎模块化封装、`--stills` 自动缩放与两阶段英雄帧对照实测。
- 源码已改（后端 + `kit/v2` + `remotion/render-shared` + `fm-music-video`）：
  - `@fengmotion/kit` v2 新增可 `import` 模块（源自 LemoLab `lemo-opuscar`，MIT）：`cel80-core.ts`（`celDraw` / `celPath` / `celRibbon` / `celFlutter` / `celLimb` / 5 套时间带 `createCelPalette` 含夜景防粉红独立肤色）、`cel80-bg.ts`（喷枪双画布背景板 `createStreetPlate` / `createSkylinePlate` / `smearPlate` / `createReflectPlate` / `createTallFarPlate` / `createTallNearPlate`，支持 `showSignText: false` 纯发光几何灯管框，含 `celRain` / `celSplashes` / `celFlare` / `celTrail` / `stampCelMask` 发光掩码）、`cel80-head.ts`（`drawHead80` 三视角 8 表情头部与胸像模型，默认关闭护目镜与耳麦）、`CEL80.md`，并统一自 `index.ts` 导出；`motion-kit-v2.test.mjs` 新增 `cel80` 单测。
  - `backend/remotion/render-shared.mjs`：新增 `resolveStillsMaxEdge`（默认 `960`）与 `stillScale` 缩放，并在 `--stills` 单帧仍超过 `900 KB` 时按 `0.75×` 兜底重缩放，确保高细节帧稳定低于 `1 MB` 单图限制；`render-concurrency.test.mjs` 新增 `stillScale` 单测。
  - `creation/service/RequirementChecks`：新增 `NARRATIVE_OR_MOOD_LEAD` 与 `NARRATIVE_OR_MOOD_TRAIL`，过滤「讲一段『…』的连贯故事」「表现『…』的氛围」类描述引号误抽，`RequirementChecksTest` 补充用例。
  - `project/service/ProjectDirectoryService`（升至 `v32`）& `creation/service/SourceDraftService` & `builtin-skills/fm-music-video/SKILL.md`：在通用/音乐技能入口列入 `cel80` / `CEL80.md`，并明确平台出片模式下完成 `--stills` 自检即可交稿，不得运行不带 `--stills` 的 `render-project.mjs` 重复自渲完整 MP4；`AgentGuideRuntimeTest` 与 `AgentGuideTest` 保持全部兼容通过。
- 已通过与实测结论：
  - `motion-kit-v2` / `stills-budget` / `render-concurrency` Node 单测 32/32 已通过；
  - 隔离 8 组 Maven 定向回归（`ModuleLayoutTest` / `RequirementChecksTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `BuiltinSkillsTest` / `SourceDraftServiceTest` / `SemanticIndexTextOnlyTest` / `CreationReferenceServiceTest`）79/79 已通过，`mvn -B -DskipTests package` 已通过；
  - **两阶段英雄帧门禁对照实测（Phase A，`fm-music-video` + `welcomefm/chatflowsai:gpt-6-astra`，隔离 18080 端到端）**：
    - 初稿（935s，4 张 `--stills`）+ 第 1 轮精修（412s，2 张 `--stills`）+ 第 2 轮精修（1140s，5 张 `--stills`）均正常完成且 `0` 次图片超限报错；相比首轮扁平矢量（`重做`），封装 `cel80` 后人物五官与夜景湿路质感显著靠近标杆；
    - 但 3 轮独立盲评（`video-taste-reviewer`）均判定为 **`需改`**（R3 仅高架穿帮消除 `PASS`；仍残余 `cel80-bg.ts` `drawAbstractNeonBars` 画出的 `- _ -` 灯箱图案与背景景深分离不足、脱离固定骑行衣后的圆拱肩/直筒颈/外挂围巾/断裂鼻影、破晓帧太阳在右而 `light=[-1,-0.8]` 造成光位反向，且主副歌完全复用同一 3/4 胸像木偶）。按计划门禁规则止损，未进入 Phase B 30 秒全片渲染；验证结论指向「纯代码手绘多镜原创动画人物触及结构/成本天花板」。
- 部署状态与未验证边界：新 JAR（SHA-256 `3189db21688592ed9c6c8634f7cc10792ffd4dffd93e9e48843875cfb2455998`）、`kit/v2` 与 `render-shared.mjs`（SHA-256 `9911f603e8954a4566ea6a2ca3ce9e7bf7d53ec80caed6de0ccd611649e11475`）已原子同步至本机桌面安装；隔离 18080 后端已清理（`PORT 18080 CLEAN`）；Phase B 完整出片未执行；未提交、未发布。

### 2026-12-10 · 字面检索降级最低分阈值、无文字/数值项精简需求清单与 `view_image` 卡死根因对照定位

- 根因与目标：针对两处遗留小修（降级字面检索允许 `0.05` 单泛词噪声进入候选；需求清单只有画幅/音频时仍附带引号文字与进度条比例样板），以及 `v5` 65 秒长片在 `view_image` 后卡死的未确认根因，本轮同步完成修复与干净会话对照实验。
- 源码已改（仅后端）：
  - `retrieval/SemanticIndex`：在 `literalFallback` 增加 `MIN_LITERAL_SCORE = 0.15` 下限，且长查询（词块 ≥ 4）要求至少命中 2 个不同词块，滤除单泛词低分噪声并保留短词精确匹配。
  - `creation/service/RequirementChecks`：`instructionBlock` 改为按实际条目类型动态拼接说明——仅当清单含 `TEXT`/`NUMBER` 时才附带引号文字规则，仅含 `NUMBER` 时才附带涨跌区间与进度条比例说明。
  - 测试：`SemanticIndexTextOnlyTest` 新增 `literalFallbackFiltersLowScoreSingleTermNoise`，`RequirementChecksTest` 新增仅含画幅/音频/时长/无字幕时的精简指令断言。
- 已通过与对照实验结论：
  - 隔离 5 组定向 Maven 回归（`ModuleLayoutTest` / `SemanticIndexTextOnlyTest` / `SemanticIndexBalanceTest` / `CreationReferenceServiceTest` / `RequirementChecksTest`）36/36 通过，`mvn -B -DskipTests package` 成功；
  - 干净会话 `view_image` 对照实验证伪了「1.9 MB PNG 太大」与「514k 上下文溢出」猜测，确认 `v5` 断流根因为本机 Magpie `settings.json` 的 `modelImages`/`modelSameAs` 仍留旧键名 `welcomefm/chatflowsai:gpt-6.2-astra`。经用户确认备份并补齐新键名后，复测 `gpt-6-astra` `view_image` 在 **22 秒内原生直通完成**（零 `Qwen3.8-Flash` 回退），故未改动 `render-shared.mjs`；
  - 第 1 步 30 秒 2D 动画叙事 MV 平台端到端实测（固定 `fm-music-video` + `welcomefm/chatflowsai:gpt-6-astra`，隔离 18080 实开 DashScope 向量索引，9 秒就绪 `SUCCESS_WITH_HITS` 首位命中 `lemo:cel-anime-80s` 0.728）：
    - **基础设施闭环与改稿流：已通过**——全程平台渲染出片（`state=rendered`，`version=1`，总耗时 1,023s，零手动补渲；`1920×1080@30fps`，900 帧，30.06s，25.9 MB / 6.89 Mbps，AAC 48kHz 双声道）；模型完成 3 轮无中断截帧自检（`qa/passes/01`–`03`，4 次 `view_image` 全通，两次实际改码）；
    - **视觉质量独立盲评：未通过（结论：重做）**——独立盲评子代理（`video-taste-reviewer`，仅给成片、15 帧均匀联系图、两段 0.3s 动作条与原始需求）实测指出：纯代码 158 行 Canvas 2D 矢量拼贴未能达到 80 年代赛璐璐手绘动画质感（`u04` `FIND_EDGES=2.27`，暗部 `<15` 为 `0%`），且存在半身浮空截断、伞柄穿头、背影前襟纽扣、橡皮直棍手臂、室内下雨、电话线穿听筒、镜像房间电话悬空、结尾窗中套窗、副歌 9.4 秒近乎静止（男主段 5fps 帧差仅 `0.55–0.60`）与暖光情绪弧线倒挂 5 类硬伤；
    - 另暴露两处小工程边角：`RequirementChecks` 仍会把「讲一段『…』的故事」误抽为 `TEXT` 必现项；`outputMode=render` 下 Agent 结束前自行渲染了一次 `output/*.mp4` 导致与平台出片重复耗时 ~110s。
- 未验证边界与部署状态：新 JAR（SHA-256 `da97b72e0867fb52bed4ad985ac64544924a8630d316a90402b5eb7d9c70d083`）已原子同步至本机 Linux 桌面安装；隔离 18080 后端已关闭清理（`PORT 18080 CLEAN`）；因第 1 步盲评未过，按计划暂缓第 2 步重跑与第 3 步长片，待决定 2D 素材/路线方向；未提交、未发布。

### 2026-12-09 · 拆分独立内置技能 `fm-cinema-3d`、通用 `AGENTS.md` 去偏置（v31）、真实向量检索与 65 秒三片场长片实测

- 根因与目标：针对 v30 仍将 `Cinema3D` 排在通用 `AGENTS.md` 首位、前次 18080 实测落在 `DEGRADED_LITERAL` 未走真实向量检索，以及尚未在 60s+ 多幕长片上实测片场复用与渲染耗时三处缺口，本轮逐项补齐并压测验证。
- 源码已改（仅后端内置技能 + 指引）：
  - 新增 `backend/src/main/builtin-skills/fm-cinema-3d/{SKILL.md,LICENSE-fengmotion-cinema3d.txt}`：将 3D 电影叙事工作流（片场复用 `worlds/` + `props/` + `shots/`、英雄帧定调、暗景微距曝光与文字裁切自检）沉淀为独立第 4 套内置技能。
  - `project/service/ProjectDirectoryService`：`GENERATED_MARKER` 升至 `v31`，通用 `AGENTS.md` 移除具体 3D 风格与片场结构偏置，仅保留一行中立工具与能力库索引。
  - 测试：`BuiltinSkillsTest` 与 `AgentGuideRuntimeTest` 同步升级为 4 套内置技能与 `v31` 中立性断言。
- 已通过：
  - 隔离 7 组定向 Maven 回归（`ModuleLayoutTest` / `BuiltinSkillsTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `WorkflowAuxiliaryRetrievalTest` / `SkillFlowN9Test` / `RecommenderN9Test`）48/48 通过，`mvn -B -DskipTests package` 成功；
  - 真实 DashScope 向量语义检索实证（等待 18080 索引就绪后运行 `skill="none"` 65 秒长片创作）：`retrieval-log.md` 实录 `status=SUCCESS_WITH_HITS`，带「完全不像 PPT」的叙事 MV 查询仅召回 `capability:lemo:guide-director`（0.594）与 `capability:lemo:guide-technique`（0.567），**0 条 `shotcraft:*` SaaS 卡片噪声**；`/api/skills` 确认返回 4 套内置技能含 `fm-cinema-3d`；
  - 65 秒（`00:50–01:55`，1,950 帧）多幕多场景长片压测：`gpt-6-astra` 在去偏置 `v31` 下自主建出 3 个独立可复用片场（`worlds/{Street,Car,Room,common}.ts`）+ 贯穿道具（`props/Phone.ts`）+ 18 镜头拍点剪辑（`shots/edit.ts`，27.9 KB）；使用已部署 `render-project.mjs`（`gl=angle`）完成完整 1,950 帧 1080p@30fps 实渲，总耗时仅 **141 秒（~13.8 fps，88 MB / 11.34 Mbps）**，抽 9 帧跨幕复核确认 3 幕切换与贯穿道具连贯。同时如实暴露一处长片自检踩坑：Pass 1 生成的 1.9 MB 未压缩 `contact.png` 在 `chatflowsai` 上游 websocket 触发 10 分钟断流阻断了 Pass 2 自动修稿（导致 `Room.ts` 左侧缺墙初稿瑕疵保留至成片），后续联系图宜强制压成小体积 JPEG。
- 未验证边界与部署状态：新 JAR（SHA-256 `e895c23eb3e4f6b5bbe1340bcc05962661450fb60410752f0cb8bca8dc9cd718`）已原子同步至本机 Linux 桌面安装；临时 18080 后端已关闭清理（`PORT 18080 CLEAN`）；尚未在 Windows / macOS 验证 `gl=angle`；未提交、未发布。

### 2026-12-09 · 通用工作流与后端全链路「薄底座清创」、3D 硬件 GL 加速（14.5×）与指引 v30

- 根因与目标：三轮真 3D 实测（含 `welcomefm/chatflowsai:gpt-6-astra` 12/12 积木全命中实测：1920×1080@30fps，15.06s，18.0 MB / 9.56 Mbps，5/5 校验通过）与全链路源码盘查暴露 5 类隐性约束与瓶颈：① `RequirementChecks` 把“01:14 到 01:29”等音视频截取时间段误抽成必现上屏数值；② 通用流（`skill="none"`）首轮强灌 9 条 `shotcraft:*` SaaS 宣传片卡片噪声；③ `usage: information` 资料字幕矛盾注入 `@remotion/captions`、`skill="none"` 仍读旧 `skill-guide.md` 且技能切回通用流缺停用声明；④ 通用模板（690 行）与 `AGENTS.md` v29 过重且夹带风格偏置；⑤ `render-shared.mjs` 未传 `chromiumOptions.gl` 回落 CPU 软渲（15s 3D 耗时 ~10 分钟），且 `StillsBudget` 偏紧不利长片分幕自检。
- 源码已改（后端 + `remotion/` + `kit/v2` + `workflow-v0.1.1` 模板）：
  - **后端隐性约束清理**：`RequirementChecks` 排除音视频时间区间与截取语境下的时钟误抽（保留显式上屏时刻）；`CreationReferenceService` 在 `skill="none"` 的叙事/MV 检索中过滤 `shotcraft:*` SaaS 卡片噪声；`UploadReferences` + `SpeechBrief` 对资料型字幕（`!upload.inFilm()`）不再注入 `@remotion/captions` / `createTikTokStyleCaptions`；`CreateAgentRunner` 在不用技能时忽略旧 `skill-guide.md`；`SourceDraftService` 在原生会话从技能切回 `none` 时发送停用旧技能声明。
  - **薄底座瘦身与长片章法**：`ProjectDirectoryService` 升级通用指引至 `v30`（按题材自由选路，移除单风格细节过载）；`workflow-v0.1.1/prompt-first/templates/{lookdev-brief.md,film-plan.md,quality-bar.md}` 由 690 行精简为 36 行无冲突轻量可选草稿；`CINEMA3D.md` 与 `fm-music-video/SKILL.md` 补充长片「片场复用（`worlds/` + `props/` + `shots/`）+ 英雄帧定调 + 暗景微距补光」规范。
  - **3D 积木修复与 14.5× 硬件渲染加速**：`cinema3d.ts`（`createRainyGlassMaterial`）柔化雨珠高光并增加随机尺寸与密度疏朗度；`cinema3d-materials.ts`（`createRetroDisplay`）增加文本宽度自适应缩放防末字裁切；`render-shared.mjs` 新增跨平台 `renderGl()`（自动检测本机 GPU / Linux `/dev/dri/renderD128` 启用 `gl: 'angle'`，支持 `FENGMOTION_RENDER_GL` 显式覆盖与无 GPU 回退）；`StillsBudget` 放宽至默认 12 / 修改 6 / 直接会话 24 轮。
  - **测试补齐**：更新并扩充 `RequirementChecksTest`、`WorkflowAuxiliaryRetrievalTest`、`UploadReferencesTest`、`AgentGuideRuntimeTest`、`render-concurrency.test.mjs`、`stills-budget.test.mjs`。
- 已通过：
  - 后端 Node 单测（`motion-kit-v2` / `render-concurrency` / `stills-budget`）30/30 通过；
  - 隔离 10 组定向 Maven 回归（`ModuleLayoutTest` / `RequirementChecksTest` / `WorkflowAuxiliaryRetrievalTest` / `CreationReferenceServiceTest` / `UploadReferencesTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `BuiltinSkillsTest` / `WorkflowProjectServiceTest` / `SourceDraftServiceTest`）111/111 通过，`mvn -B -DskipTests package` 成功；
  - 真实 GPU 渲染基准与完整 450 帧实渲复验：30 帧测速 `default c=1` 51.3s → `angle c=1` 4.9s（10.4×） / `angle c=2` 3.8s（13.4×）；使用已部署 `render-project.mjs`（自动 `gl=angle`）重渲完整 450 帧 1080p 3D 成片（含打包编码）总耗时由 ~583s 降至 **40s（14.5× 提速）**；
  - 隔离 18080 改造后完整端到端实测（`v30` + `welcomefm/chatflowsai:gpt-6-astra` / `high` / `skill: "none"`）：总耗时由改造前 2,521s 降至 **922s（15.4 分钟，2.7×）**，最终 450 帧 1080p 3D 渲染仅 **~46s**，出片 1920×1080@30fps、15.06s、**20.0 MB / 10.59 Mbps**（5 轮看图自检、3/3 校验全过且零假上屏数字 `1:14`/`1:29`），模型自主落地 `src/worlds/` + `src/props/` + `src/shots/` 片场复用与室内转盘电话接起纯画面叙事；同时顺手修补了实测中发现的「`不像 PPT` 否定词误匹配 + `searchQuery` 剥离需求清单」2 行边角（15/15 回归通过）。
- 未验证边界与部署状态：新 JAR（SHA-256 `e2ba2ea3fca8fdb1d874c99d2263a2253d6e3f81a44386260c29df84e0642f90`）、`remotion/{render-shared.mjs,stills-budget.mjs}`、`kit/v2/{cinema3d.ts,cinema3d-materials.ts,CINEMA3D.md}` 与精简模板已原子同步至本机 Linux 桌面安装；临时 18080 后端已清理（`PORT 18080 CLEAN`）；尚未在 Windows / macOS 实机验证 `angle` 渲染，也尚未跑 60s+ 多幕完整长片实测；未提交、未发布。

### 2026-12-09 · `@fengmotion/kit` v2 新增 8 个 PBR 电影原语 `cinema3d-materials`、升级通用指引 v29 与二轮实测对比

- 根因与目标：第一轮真 3D 实测（`v28`）虽已跑通 `cinema3d` 光学管线，但模型因不愿手写数百行 PBR 程序化纹理与水面反射，将 6 镜压成 233 行低模单场景（6 个 2 行空壳 `ShotXX.ts`）。本轮保持 v0.5 薄底座原则，将高频 PBR 材质与电影道具封装为一行可调用原语，并在指引中明确禁止 2 行空壳转发与单机位低模偷懒。
- 源码已改（后端 + `kit/v2`）：
  - `backend/remotion/kit/v2/{cinema3d-materials.ts,index.ts}`：新增 8 个可复用 3D PBR 原语：`createWetAsphaltFloor`（`Reflector` 水洼镜面反射 + 粗糙度/凹凸/alpha 贴图）、`createBrushedMetalMaterial`、`createCityFacadeMaterial`、`createNeonSignBox`、`createRainSystem`、`createPaperNoteMesh`、`createLitCurtainWindow`、`createRetroDisplay`。
  - `backend/remotion/kit/v2/CINEMA3D.md`：补全 8 个 PBR 原语速查表、反低模/反 2 行空壳镜头标准及 ≥3 种景别（含 10–30cm 微距特写）工艺要点。
  - `backend/src/main/java/com/fengmotion/server/project/service/ProjectDirectoryService.java`：`GENERATED_MARKER` 升至 `v29`，引导直接调用上述 PBR 原语并禁止多镜空壳转发共用单平面低模。
  - 测试：`AgentGuideRuntimeTest` 同步升级 `v29` 与 `createWetAsphaltFloor` 断言。
- 已通过：
  - `node --test src/test/motion-kit-v2.test.mjs` 22/22 通过；
  - 隔离副本 4 组定向 Maven 测试（`ModuleLayoutTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `BuiltinSkillsTest`）32/32 通过，`mvn -B -DskipTests package` 打包成功；
  - 隔离 18080 第二轮同提示词端到端实测（`codex` / `gpt-6-luna` / `effort: high` / `skill: "none"` / `outputMode: "render"`）：正式出片 1920×1080@30fps、15.06s、3.9 MB（6 次截帧自检，5/5 项校验通过）。源码量由 233 行提升至 436 行（+87%），消除 2 行空壳文件，产出 5 个独立 3D 世界（38–64 行/镜）并按实测节拍切镜，自主调用 `createCinema3DEngine`、`createWetAsphaltFloor`（湿街真实倒影）与 `createBrushedMetalMaterial`（拉丝金属电话+300 段螺旋线）；目视抽帧同时暴露剩余短板：模型仅调用 8 个新原语中的前 2 个并漏接 `createCinema3DPost`（导致缺少电影 Bloom/晕染），便条/对楼窗/手机屏等仍手写简陋几何体且单镜陈设偏瘦。
- 未验证边界与部署状态：新 JAR（SHA-256 `95f16e865b9f6f072d84dd58b64df737d75a9c3ee386414dba900d91f8579aa9`）与 `kit/v2/{cinema3d-presets.ts,cinema3d.ts,cinema3d-materials.ts,CINEMA3D.md,index.ts}` 已原子同步至本机 Linux 桌面安装；临时 18080 后端已关闭清理（端口释放已核验）；未提交、未发布。

### 2026-12-09 · `@fengmotion/kit` v2 新增真 3D 电影摄影光学管线 `cinema3d`、解禁 `fm-music-video` `three.js` 与通用指引 v28

- 根因与目标：实测证明纯 2D Canvas/SVG 叙事容易落入简笔画/PPT 上限，而 Three.js 真 3D PBR 空间 + 强因果道具蒙太奇 + 35mm 光学后处理可稳定产出电影质感（独立 15 秒 6 镜标杆实测通过）；但 `@fengmotion/kit` v2 此前只有 2D `FilmPostCanvas`，`fm-music-video` 内置技能仍禁止 `three.js`，且通用指引缺少 3D 电影摄影与道具蒙太奇入口。
- 源码已改（后端 + `kit/v2`）：
  - `backend/remotion/kit/v2/{cinema3d-presets.ts,cinema3d.ts,CINEMA3D.md,index.ts}`：新增 `createCinema3DEngine`（自动 `preserveDrawingBuffer: true` + `RoomEnvironment` PBR 环境反射）、`createCinema3DPost`（HalfFloat 4×MSAA + 高阈值 `UnrealBloomPass` + 17 点平滑水平拉丝/35mm Halation/ACES Filmic/Split-Toning/颗粒/2.39:1 宽银幕遮幅，`noirRain`/`goldenFilm`/`cleanCinema` 三套预设）、`createBokehTexture`、`createRainyGlassMaterial`、`mulberry32` 及精炼工艺参考 `CINEMA3D.md`。
  - `backend/src/main/builtin-skills/fm-music-video/SKILL.md`：解除过时的 `three.js` 禁令，支持在音乐叙事 MV 中直接调用 `three` 与 `cinema3d` 管线。
  - `backend/src/main/java/com/fengmotion/server/project/service/ProjectDirectoryService.java`：`GENERATED_MARKER` 升至 `v28`，通用指引纳入真 3D 电影空间与强因果微观道具蒙太奇入口。
  - 测试：`motion-kit-v2.test.mjs` 允许运行时已预装的 `three` 与 `three/examples/jsm/*` 并新增 `cinema3d-presets` 用例；`AgentGuideRuntimeTest` 补齐 `v28` 断言。
- 已通过：
  - `node --test src/test/motion-kit-v2.test.mjs` 22/22 通过；
  - 隔离副本 4 组定向 Maven 测试（`ModuleLayoutTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `BuiltinSkillsTest`）32/32 通过，`mvn -B -DskipTests package` 打包成功；
  - 隔离 18080 真实端到端对话实测（`codex` / `gpt-6-luna` / `effort: high` / `skill: "none"` / `outputMode: "render"`）：FengMotion 自主调用 `createCinema3DEngine` 与 `createCinema3DPost(..., 'noirRain')`，拆出 6 镜（`Shot01.ts`–`Shot06.ts`），完成 11 次自主截帧自检并由后端正式出片（1920×1080@30fps，15.06s，H.264 + AAC 48kHz 立体声，16.0 MB，5/5 需求核对通过）；抽帧目视核对同时发现自制结果仍偏低模几何与同机位微移（缺 PBR 表面纹理与微距特写景别跳跃），记为下阶段重点。
- 未验证边界与部署状态：新 JAR（SHA-256 `95ad5fd2f4f96c50ca91cf8fb0065e1fcbc064d9ccc3f9f3bd5c415fd993d131`）与 `kit/v2/{cinema3d-presets.ts,cinema3d.ts,CINEMA3D.md,index.ts}` 已原子同步至本机 Linux 桌面安装；临时 18080 后端已关闭清理；未提交、未发布。

### 2026-12-08 · `@fengmotion/kit` v2 新增双画布 WebGL2 光学后处理 `FilmPostCanvas`、修复引号画风误抽与通用指引 v27

- 根因与目标：`v5` 通用流实测虽已接通 `lemo-opuscar`，但画质仍偏平偏僵，核对代码发现 3 处结构性短板：① 缺少可即插即用的 `scene + emissive` 双画布 WebGL2 辉光/胶片晕染后处理；② 单轮 85 行硬撑 14 镜且全片共用 33 行正面人偶；③ `RequirementChecks` 会把用户自然语言里紧跟“画风选/风格用”后的 `「...」` 误抽成必现上屏文案。
- 源码已改（后端 + `kit/v2`）：
  - `backend/remotion/kit/v2/{film-post.ts,FilmPostCanvas.tsx,index.ts}`：新增双画布 WebGL2 光学后处理引擎与 Remotion 组件 `<FilmPostCanvas preset="cinema|anime80s|noir|clean" />`（4 级降采样高斯辉光、暖橙胶片晕染 halation、色度渗色/扫描线、暗部色偏、确定性颗粒与 `preserveDrawingBuffer: true`，并带 Canvas 2D 降级回退）。
  - `creation/service/RequirementChecks`：新增 `STYLE_OR_OPTION_LEAD` 上下文过滤，跳过紧跟画风/风格/模式/选项引导词后的引号内容，避免选项文案被误判为必现屏幕文字。
  - `project/service/ProjectDirectoryService`：`GENERATED_MARKER` 升至 `v27`，通用 `AGENTS.md` 引导纯代码叙事片使用 `<FilmPostCanvas>`、预渲染背景板、按幕拆文件写足美术密度及特写/过肩/道具构图。
  - 测试：`motion-kit-v2.test.mjs` 新增 `film-post` 预设与覆盖用例；`RequirementChecksTest` 与 `AgentGuideRuntimeTest` 补齐断言。
- 已通过：
  - `node --test src/test/motion-kit-v2.test.mjs` 21/21 通过；
  - 隔离副本 4 组定向 Maven 测试（`AgentGuideRuntimeTest` / `AgentGuideTest` / `RequirementChecksTest` / `ModuleLayoutTest`）51/51 通过，`mvn -B -DskipTests package` 打包成功；
  - 真实 `render-project.mjs` 端到端实渲验收：基于新 `<FilmPostCanvas preset="anime80s" />` 双画布 WebGL2 后处理 + `celLayer` 发光遮罩 + 预渲染喷枪背景板与 5 镜特写/过肩/道具精绘，完成 20 秒 1920×1080@30fps（H.264 + AAC 48kHz 立体声，29 MB）《Call You Tonight》标杆样片（`v6`），2 轮抽帧看图修稿与最终 MP4 12 帧总览核验均通过。
- 未验证边界与部署状态：新 JAR（SHA-256 `a5eda686a94dcfa46ca8726502db8002170b8b13736223c1b09d73037aeacb3a`）与 `kit/v2/{film-post.ts,FilmPostCanvas.tsx,index.ts}` 已原子同步至本机 Linux 桌面安装；尚未再走一轮端到端 LLM 通用流对话触发 `<FilmPostCanvas>`；未提交、未发布。

### 2026-12-08 · 打通纯代码电影能力库检索（lemo-opuscar 元数据/工艺文档）与通用流反 PPT 指引 v26

- 根因与目标：实测通用工作流（`skill: "none"`）复测与样片仍流于静态幻灯片，核对源码发现 `RetrievalCorpus.styleMeta()` 读取的字段名（`name`/`nameZh`/`description`/`tags`）与本机 52 套 `lemo-opuscar/styles/*/style.json` 实际字段（`cn`/`en`/`category_cn`/`category_en`/`line_cn`/`line`/`film`/`uses`）全部不匹配，导致 52 套纯代码电影风格中文元数据全部落空；同时 `DIRECTOR.md` / `TECHNIQUE.md` 未入库、`lemo:*` 清单被 52 套风格上千文件淹没，且通用 `AGENTS.md` 未说明无技能时也可走纯代码电影引擎与短间隔动作条自检。
- 源码已改（仅后端）：
  - `retrieval/RetrievalCorpus`：修复 `styleMeta()` 兼容 `cn`/`en`/`category_cn`/`category_en`/`line_cn`/`line`/`film`/`uses` 与旧字段；新增 `indexLemoGuides()` 将 `lemo-opuscar/DIRECTOR.md`（`lemo:guide-director`）与 `TECHNIQUE.md`（`lemo:guide-technique`）纳入能力库索引。
  - `retrieval/RetrievalSourceService`：支持直接读取 `lemo:guide-director` 与 `lemo:guide-technique`；读取 `lemo:<slug>` 时将清单聚焦并按序排列（当前风格 `STYLE.md` → 当前风格 `demo/` 引擎源码 → `DIRECTOR.md` / `TECHNIQUE.md` → `core/`），过滤其余无关风格目录噪声。
  - `retrieval/SemanticIndex`：将 `minScoreFor` 的文档语种判定由「含任一汉字即同语种」改为按汉字占比主成分 `isCjkDominant`（`>= 20%`），修复带中文前缀的英文主体能力文档（`lemo:*` 2.1%–6.4% 汉字、`scene:*` 约 1.6% 汉字）被 0.55 同语种门槛误杀的问题。
  - `project/service/ProjectDirectoryService`：`GENERATED_MARKER` 升至 `v26`；通用 `AGENTS.md` 补充无外部技能时可检索精读 `lemo:*` 引擎源码与导演/动画工艺并用 Canvas / `NativeFilm` 落实多层视差、连续角色动作与介质内转场，自检补充 0.2s–0.4s 连续动作条核对。
  - 测试：新增 `RetrievalCorpusLemoIndexingTest`，扩充 `RetrievalSourceServiceTest`、`SemanticIndexBalanceTest` 与 `AgentGuideRuntimeTest`。
- 已通过：
  - 隔离副本 9 组定向 Maven 测试（`ModuleLayoutTest` / `RetrievalCorpusLemoIndexingTest` / `RetrievalSourceServiceTest` / `RetrievalSourceControllerTest` / `RetrievalStatusTest` / `SemanticIndexBalanceTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `WorkflowAuxiliaryRetrievalTest`）共 63/63 通过；`mvn -B -DskipTests package` 打包成功。
  - 隔离 18080 后端线上实测：语义检索首轮自动召回 `lemo:guide-director`（0.538）与 `lemo:guide-technique`（0.510），风格检索首两条命中 `lemo:cel-anime-80s`（0.623）与 `lemo:impasto`（0.548）；通用工作流（`skill: "none"`）同曲目《Call You Tonight》60 秒端到端实测（`v5`）中，模型自主精读 `DIRECTOR.md` / `TECHNIQUE.md` / `cel-anime-80s/demo/` 并移植 `cel.ts` / `head.ts` 搭出模块化 Canvas 赛璐璐工程，执行 4 轮抽帧与连续动作条 `view_image` 自检（7 次）修正手臂与车窗裁切，后端完成 1920×1080@30fps、60.05s（H.264 + AAC 立体声，31.7 MB）成片渲染。
- 未验证边界与部署状态：新 JAR（SHA-256 `8588952db18d92e93f6bb3b36c2b0f5047f6708fd62b0d20f13f3ac115742aef`）已原子同步至本机 Linux 桌面安装；实测中另发现 `RequirementChecks` 会把用户回答中 `「」` 引号内的画风选项误抽成必现屏幕文字（记为后续独立修复项）；未提交、未发布。

### 2026-12-08 · Remotion 共享运行时补齐图形渲染三方库 & 通用长片轻 Lookdev 节奏

- 根因与目标：通用工作流（`skill: "none"`）复测 v2 虽然跑通了完整 4 分 10 秒 Remotion 工程与 16 次 `view_image` 自检，但运行时仅预装 UI/宣传片依赖，模型被迫纯手写原始 SVG 路径导致画风偏平；且单轮一口气铺完 27 镜耗时约 40 分钟、单帧光影打磨余力不足。
- 源码已改（前端依赖 + 桌面打包 + 后端指引）：
  - **运行时补库**：`frontend/package.json` 新增 `three@0.187.0`、`simplex-noise@4.0.3`、`roughjs@4.6.6`（及开发态 `@types/three`）；`desktop/scripts/prepare-backend-resources.mjs`（`NATIVE_RUNTIME_PACKAGES`）与 `prepare-backend-resources.test.mjs` 同步锁定三包版本。
  - **薄底座指引升级（`v25`）**：`ProjectDirectoryService.remotionGuide` 列出预装图形库并说明可自由组合 Canvas 2D / `three` WebGL 着色器（提醒开 `preserveDrawingBuffer: true`）/ `roughjs` / `simplex-noise` / SVG，同时为长片/高视觉要求项目加入「方向确认后可先精做 1–2 张英雄帧 Lookdev，满意再铺全片」的轻量节奏；`AgentGuideRuntimeTest` 补齐断言。
- 已通过：
  - `desktop/scripts/prepare-backend-resources.test.mjs` 4/4 通过；
  - 真实 `render-project.mjs --stills` 冒烟渲染（`three` WebGL 着色器暖光 + `roughjs` 手绘排线 + `simplex-noise` 雨丝）已通过并看图确认无黑屏；
  - 后端 5 组定向 Maven 测试（`AgentGuideRuntimeTest` / `AgentGuideTest` / `SourceDraftServiceTest` / `WorkflowAuxiliaryRetrievalTest` / `ModuleLayoutTest`）49/49 通过，`mvn -B -DskipTests package` 打包成功。
- 未验证边界与部署状态：新 JAR（SHA-256 `ac15fed93e376a0e8fdbe1089b608e0c2fce8a25db77b69b21c954087d1348c4`）与 `three@0.187.0` / `simplex-noise@4.0.3` / `roughjs@4.6.6` 已同步至本机 Linux 桌面安装；即将开展同曲目英雄帧 Lookdev 实测；未提交、未发布。

### 2026-12-07 · 通用工作稿允许截帧自检，「不用技能」不再从检索召回技能

- 根因（实测通用工作流测试项目）：通用草稿轮提示「不要执行渲染、出片或登记版本」，模型把截关键帧自检也当成渲染，全程 `view_image` 0 次、盲画出断颈、橡胶臂、窗棂劈脸等穿帮；用户选「不用技能」后，首轮外围检索范围仍含 `skill`，首条命中 `music-mv`，模型据此读取并沿用其流程与模板，且无 `## 可用技能` 分隔符时草稿/工作目录提示词后缀也会渗入向量查询。
- 源码已改（仅后端）：
  - `ProjectCreationService.DRAFT_WORKFLOW_NOTE`：改为只禁出片与登记版本，明确「截关键帧自检不算出片」，照常按 AGENTS.md 截帧命令自检；续轮注释同步（`SourceDraftService.buildResumeTurnPrompt`）。外部技能草稿轮的替换口径不变。
  - `CreationReferenceService.resolveCandidates(root, intent, skillsOff)` & `searchQuery`：本轮技能模式为 `NONE` 时检索范围改为 `capability`、`technique`，工具说明同步去掉 `skill`；`searchQuery` 同步剥离草稿/工作目录后缀避免污染语义查询；其余模式不变。`SourceDraftService` 经 `CreateAgentRunner.markSkillsOff` 传入本轮模式。
  - 测试：`SourceDraftServiceTest`（新增草稿说明用例、外部技能替换断言改为按常量）、`WorkflowAuxiliaryRetrievalTest`（新增不用技能检索范围与草稿/工作目录后缀剥离用例）。
- 已通过：隔离副本定向 Maven `ModuleLayoutTest` / `SourceDraftServiceTest` / `ProjectDraftCreationTest` / `ProjectDraftScopeTest` / `CreationReferenceServiceTest` / `WorkflowAuxiliaryRetrievalTest` 共 31/31 通过；`mvn -B -DskipTests package` 打包成功。
- 未验证边界与部署状态：后端 JAR（SHA-256 `f201cb3643bb56a96a76e3e4baeca7bd325a5086b752f113430cc23bf33a9ece`）已原子同步至本机 Linux 桌面安装（无运行中后端进程，字节码已核对 `NO_SKILL_KINDS=true` 与 `不要出片、不要登记版本=true`）；另本机 Codex 配置通过 `~/.codex/custom-gpt6-models.json` + `~/.codex/config.toml`（`model_catalog_json`）锁定原生 GPT-6 模板并经 `codex app-server` 实跑核验通过（`bi_gpt6=true`、`Do not waste tokens=false`、`ultra`、`875900`）。尚未重跑完整端到端 MV 制作复测；未提交、未发布。

### 2026-12-07 · 新项目默认「不用技能」并修复内置技能二轮只读覆写失败

- 根因与目标：用户未在技能选择器里主动选技能时，前后端原本默认进入「自动」模式，导致新项目自动挂载内置 `fm-music-video`；且直接工作模式下 `BuiltinSkills.copyTo` 首轮把内置 `SKILL.md` 设为 `0444` 只读后，第 2 轮沿用同一内置技能时再次 `Files.write` 抛出 `AccessDeniedException`，界面报「本轮选定的来源技能未能完整复制到工作副本」。
- 源码已改（后端 + 前端）：
  - **默认不用技能**：`SkillBrief.plan` 在 `requested == null` 且项目无绑定、无沿用选择时直接返回 `Mode.NONE`（仅显式传 `"auto"` 或具体技能 ID 才启用技能）；前端 `skillChoice.ts`（`skillPickerModel`）无沿用时默认选中 `'none'`（显示「不用技能」），「自动」与各技能选项仍保留供手动切换。
  - **修复内置技能只读覆写**：`BuiltinSkills.copyTo` 在目标文件已存在且字节内容一致时直接幂等跳过，内容更新时先恢复可写再覆写回只读，并拒绝符号链接目标。
  - 更新并补充测试：`BuiltinSkillsTest`（二轮重复沿用与升级覆写回归）、`SkillBriefTest`、`f1-skill-kept.test.mjs`。
- 已通过：
  - 后端：8 组定向 Maven 测试（`BuiltinSkillsTest` / `SkillCatalogCopyIntoTest` / `SkillFlowN9Test` / `RecommenderN9Test` / `ProjectWorkflowBindingServiceTest` / `SourceDraftServiceTest` / `ModuleLayoutTest` / `SkillBriefTest` 10 项核心用例）共 62/62 通过，`mvn -B -DskipTests package` 成功。
  - 前端：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、4 组定向单测（`f1-skill-kept` / `n9-skill-picker-groups` / `project-workflow-binding` / `director-live-first`）共 26/26 通过。
- 未验证边界与部署状态：后端 JAR（SHA-256 `fc24de850a4260df878f7741edbe8e7393df31f4281b8017fe0eb422a22862b1`）已原子同步、前端 `dist` 已通过 `deploy-desktop.mjs --dist` 同步至本机 Linux 桌面安装（`rsync -ainc` 0 差异）；运行中桌面实例未强杀，退出重开后生效；未推送远端、未公开发布。

### 2026-12-06 · 恢复过程区 `TaskList` 任务树模式并修复漏图标 / `bash -lc` / `****` 粘连

- 目标：恢复对话过程区原有的 `TaskList` 树状展示（主干弯钩连接线、相邻工具分组、文件类型小胶囊），同时修复 Codex 工具名落入兜底空心圆点、命令残留 `bash -lc` 外壳，以及思考摘要 `****` 粘连成星号的问题。
- 源码已改（仅前端）：
  - `AiMessageBlock.tsx`：过程区工具渲染从 `WorkLog` 切回 `<TaskList tasks={toolCallsToTasks(...)} revealed={toolCallsRevealed(...)} />`。
  - `toolDisplay.tsx`：新增 `stripShellWrapper`，在 `shortArgs` 与 `toolChips` 中剥离 `bash/zsh/sh -lc` 外壳并兼容 `cmd` 字段，确保树状子行文案干净且文件胶囊提取准确。
  - `ToolIcons.tsx`：补齐 `commandExecution` / `exec_command`（终端图标）、`fileChange` / `apply_patch`（编辑图标）及 `read_image` / `view_image` / `imageGeneration`（图片图标），不再退回空心圆点。
  - `StreamingReasoningBlock.tsx`：新增 `normalizeReasoningMarkdown`，把连续两段加粗摘要粘连的 `****` 自动拆成两段独立加粗标题。
  - 扩充 `tests/t3-streaming-reasoning.test.mjs` 回归用例（覆盖 `TaskList` 树状连接线、文件胶囊、`bash -lc` 剥离、图标命中与 `****` 换行）。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、7 组定向单测（`t3-streaming-reasoning` / `tool-display` / `r5-f1-console` / `stopped-reply` / `assistant-turn` / `n9-fe-a-failure` / `r4-a-thread-items`）共 49/49 通过；Playwright 浅色/深色双主题截图核对主干弯钩连接线（4 处）、文件胶囊（8 枚）、终端/编辑图标与思考双行加粗正常，0 横向溢出。
- 未验证边界与部署状态：前端 `dist` 已通过 `deploy-desktop.mjs --dist` 同步至本机 Linux 桌面安装（`rsync -ainc` 0 差异，运行中桌面实例未强杀，退出重开后生效）；未推送远端、未公开发布。

### 2026-12-06 · 清除 4 项多余平台约束与提示词干扰（纯减法，释放外部原生技能工作流）

- 根因与目标：复盘完整 `music-mv` 实测会话发现，制片偏航并退化为静态图切换并非缺少规则，而是平台侧叠加了多处多余且自相矛盾的默认约束——前端默认勾选「保留已有运镜 / 保留已有字幕 / 优先复用已有组件」并对普通整片对话强拼「不要悄悄扩大修改范围」样板；后端每次续轮都追加草稿禁令且原生 `AGENTS.md` 仍残余「由后端渲染你的工程」矛盾句；`SkillRecommender` 给内置技能 `+100` 权重把用户导入的 `music-mv` 顶掉并用 `decisions.md` 写理由施压；资料用途歌词误注入 `<TikTokCaptions />`，且跨轮重传导致同一批资料被重复注入两遍。本次只做纯减法，不新增任何提示词约束。
- 源码已改（前端 + 后端）：
  - **1. 清除前端默认锁死约束与整片样板话术**：`Workbench.tsx` 与 `useAgentTasks.ts` 的 `constraints` 默认全部改为 `false`；`creationResources.ts`（`creationIntent`）忽略默认的整片目标并在无局部定位、无保留要求时直接返回用户原话；`UserWords.java` 对整片默认目标同样原样返回用户原话，不再包装「要改的范围：整片 / 不要悄悄扩大修改范围」。
  - **2. 去掉外部技能续轮草稿禁令与手册矛盾条款**：`SourceDraftService.buildResumeTurnPrompt` 对外部技能（`externalSkill=true`）不再每轮追加「本轮仅在工作稿里推进与保存产物」禁令；`ProjectDirectoryService.java` 将 `GENERATED_MARKER` 升至 `v24`（已有原生项目重开自动升级），并在原生技能版 `AGENTS.md` 中删除「正式出片由用户在工作台发起、由后端渲染你的工程」矛盾句，统一为技能自身脚本照常按 `SKILL.md` 执行。
  - **3. 解除内置技能强制覆盖与资料字幕误注入**：`SkillRecommender.pick` 改为用户导入的外部技能优先于同类别内置默认技能；`SkillBrief.instructionBlock` 将强硬推荐与「必须在 `decisions.md` 写一行理由」改为中性参考建议；`UploadReferences.describe` 仅对真正入画（`upload.inFilm()`）的字幕输出 `useCaptions` / `<TikTokCaptions />`，`information` 资料歌词只说明已解析字幕路径。
  - **4. 合并同内容同用途的重复上传资料**：`UploadReferences.place` 与 `ResourceContextBuilder.ResourceContext.withPlacedUploads` 按目标相对路径与用途去重，跨轮重传同一份音频/歌词不再在提示词与 `resources-in-use.md` 中重复描述两遍。
  - 更新并补充后端回归断言：`UserWordsN9Test`、`SourceDraftServiceTest`、`SkillFlowN9Test`、`UploadReferencesTest`、`AgentGuideRuntimeTest`。
- 已通过：
  - 后端：定向 Maven 测试 10 个测试类（`UserWordsN9Test` / `SourceDraftServiceTest` / `SkillFlowN9Test` / `RecommenderN9Test` / `SkillBriefTest` / `UploadReferencesTest` / `CaptionFilesTest` / `AgentGuideRuntimeTest` / `AgentGuideTest` / `ModuleLayoutTest`）与本次改动相关 97/97 通过（仅 `SkillBriefTest.collectsFreshNativeSkillStylePngsAndIgnoresStaleOnes` 属 HEAD 既有用例偏差，未修改其实现），`mvn -DskipTests package` 打包成功。
  - 前端：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、6 组定向单测（`s2-correction-record` / `director-live-first` / `r4-a2-workbench-unify` / `t3-streaming-reasoning` / `r4-a-creation-turn` / `r4-a-thread-items`）共 42/42 通过，直验 `creationIntent` 整片对话原样输出通过。
- 未验证边界与部署状态：后端 JAR（SHA-256 `7db5ddc4645216563f1d8445a14ef3a191cbfe9957823a1e5c555940d96dac2b`）已原子替换、前端 `dist` 已通过 `deploy-desktop.mjs --dist` 同步至本机 Linux 桌面安装（`rsync -ainc` 0 差异）；运行中桌面实例未强杀，退出重开后生效；尚未在重启后新开真实 `music-mv` 会话做端到端复测；未推送远端、未公开发布。

### 2026-12-06 · 修复工作台「实时草稿」无播放入口与时间线缺失（Live-First 完整可播可拖）

- 根因与目标：尚无成片 MP4（`viewedPreview=null`）的实时草稿模式下，`WorkbenchMonitor.tsx` 把 `<WorkbenchTimeline>` 错锁在 `viewedPreview?.media === 'video'` 条件内导致时间线与播放键完全不挂载；同时 `LiveStage.tsx` 底部的 `.fw-live-footer` 是只读装饰线（`pointer-events: none`），且空格键快捷键仅绑定了 `<video>`，导致用户看到画面却无法点击播放或拖动进度。
- 源码已改（仅前端）：
  - `WorkbenchMonitor.tsx`：`<WorkbenchTimeline>` 挂载条件放宽为 `viewedPreview?.media === 'video' || Boolean(tl?.meta)`，并补充实时模式下的空格键（`Space`）播放/暂停快捷键；`WorkbenchTimeline.tsx` 在 `videoUrl` 为空时不挂载空 `<Filmstrip>`。
  - `LiveStage.tsx` & `live-stage.css`：将画面正下方 `.fw-live-footer` 升级为完整播放控制条（`播放/暂停` 按钮 + 可点击/指针拖拽与键盘方向键微调的进度滑块 + 等宽时间码），保持在画布之外不遮挡画面像素。
  - 扩充 `tests/director-live-first.test.mjs` 回归用例。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、3 组定向单测（`director-live-first` / `live-preview` / `r5-f1-console`）共 22/22 通过。
- 已查验：Playwright 1440×900 连接本机真实后端与当前运行中的实时预览进程端到端实测——确认播放键与时间线同步挂载（含 `场景 · 2 轨 · 26 个` 与 `音频` 轨），实测点击播放键时间码从 `0:00.0` 推进到 `0:01.7`（按键同步切换为「暂停」），实测点击进度条跳至 `0:27.5` 并渲染出雨夜打伞街景；浅色 / 深色双主题截图目视核对通过，0 横向溢出。
- 未验证边界与部署状态：前端 `dist` 已通过 `deploy-desktop.mjs --dist` 同步至本机 Linux 桌面安装并经 `rsync -ainc` 确认 0 差异（运行中桌面实例未强杀，退出重开后生效）；未推送远端、未公开发布。

### 2026-12-06 · 修复 NativeFilm 轨道元数据不符导致实时预览黑屏，以及技能停点有改动却误报「未改动工程」

- 根因与目标：实测 `music-mv` 实时预览只显示深蓝底色（`<canvas>` 未绘制），定位为 `ProjectDirectoryService` 生成的 `AGENTS.md` 只要求导出 `window.fengmotionTimeline` 却未给出字段结构，导致 AI 导出 `{ duration, tracks: [{ name, clips: [{ id, start, end, label }] }] }` 后被 `parseNativeTimeline` 严格抛错，而 `NativeFilm.tsx` 在 `ready` 回调里直接 `fail(error); return` 阻断了 `setReady(true)` 与首次 `renderAt` 绘制；另排查出技能停点（`awaiting_user`）已真实修改可预览工程时仍按 `awaiting_info` 结案导致左栏误报「本轮没有改动工程」。
- 源码已改（后端与 `@fengmotion/kit` v2）：
  - **轨道元数据兼容与优雅降级**：`backend/remotion/kit/v2/native-timeline.ts` 保留 `parseNativeTimeline` 严格校验，新增 `resolveNativeTimeline` 自动兼容常见简写（`duration` / 缺 `track.id` / `clip.end` 与 `label` / 缺 `kind`），若仍不合法则返回告警并降级 `null`（使用默认「原生画面」轨道）；`NativeFilm.tsx` 改用 `resolveNativeTimeline`，只打印 `console.warn` 而不再中断画面渲染。
  - **补齐 `AGENTS.md` 规范**：`ProjectDirectoryService.java` 在原生技能版与 Remotion 版指引中补全 `window.fengmotionTimeline` 简明结构规范。
  - **修复技能停点误报未改工程**：`ProjectCreationService.java` 在 `awaitingSkillDecision && changed && hasEntry` 时不进自动渲染、按 `edited` 结案，避免前端误报「本轮没有改动工程」。
- 已通过：后端 Node 套件 `native-timeline.test.mjs`（含简写兼容与降级回归）、`native-film.test.mjs`、`native-driver.test.mjs` 共 13/13 通过；Java 回归 `ModuleLayoutTest` / `AgentGuideRuntimeTest` / `AskRoundEndingTest` / `SkillStepProgressTest` 共 23/23 通过且 `mvn -DskipTests package` 成功；用当前真实项目 `plan.js` 的 26 个镜头实测 `resolveNativeTimeline` 0 告警解析出 2 条轨道（7 + 19 片段）。
- 未验证边界与部署状态：Linux 本机桌面安装已原子同步——后端 JAR（SHA-256 `017955525a6b7ca987c2dac0f1f74fc2c1328c78416c03d58eacd96814ea9b0b`）与 `resources/remotion/kit/v2/{native-timeline.ts,NativeFilm.tsx}` 均已核对 SHA-256 一致；运行中桌面实例未强杀，退出重开后生效（重开现有项目即可直接预览画面，无需重跑制作）。未推送远端、未公开发布。

### 2026-12-06 · 清除对话流停止/失败/已改工作稿大卡片，改为 紧凑单色风格单行内联状态

- 优化目标：清除对话流中「已停止 + 红色大框『这一轮没有出片：你停止了这一轮』」以及同类「已改工作稿，还没出片」的 640px 空旷大卡片，将非视频文本态收敛为与底部「本轮改动」同档的单行轻内联状态。
- 源码已改（仅前端）：
  - **非视频状态去大框**：`RenderCard.tsx` 与 `render-card.css` 仅对带视频播放器的成片卡（`data-kind="rendered"`）保留卡片表面；`edited`（含 `DraftDelivery`）、`stopped` 与 `failed` 统一改为 `.rc.rc-inline`（无底色、无边框、无 `flex: 1 0 100%` 双行留白），左侧状态点 + 简短文案紧跟行内轻量操作按钮。
  - **停止态去红去重**：去掉 `RenderCard` 失败态冗余前缀「这一轮没有出片：」；用户主动停止（`data-failure="stopped"`）由报错红改为中性灰字「你停止了这一轮」+ 行内「重新做这一轮」；`AiMessageBlock.tsx` 与 `RightPanelThread.tsx` 在已有停止/失败行时不再上方重复叠一枚 `已停止` 灰底胶囊，独立 `.cm-stopped`（`chat-message.css`）也同步改为单行内联灰字；工作台左栏 `draftCta` / `shippedCard` 同步改用 `.rc-inline`。
  - 扩充 `tests/n9-fe-a-failure.test.mjs` 断言覆盖内联形态与去重逻辑。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、10 组定向单测（`n9-fe-a-failure` / `q-delivery-form` / `r5-f1-console` / `n9-fe-a-checks` / `j2-requirement-checks` / `director-live-first` / `r4-a2-workbench-unify` / `t3-streaming-reasoning` / `r4-a-creation-turn` / `r4-a-thread-items`）共 69/69 通过。
- 已查验：Playwright 无头 Chromium 加载最新 `frontend/dist` 在 1440×900 浅色 / 深色双主题截图目视核对（覆盖 `edited`、`failed`、`stopped` 三态与 `CheckpointDrawer`），确认三类状态均为 24–26px 单行透明无边框内联条、0 重复 `已停止` 胶囊、0 横向溢出。
- 未验证边界与部署状态：前端 `dist` 已通过 `deploy-desktop.mjs --dist` 同步至本机 Linux 桌面安装并经 `rsync -ainc` 确认 0 差异（运行中桌面实例未强杀，退出重开后生效）；未在重启后的真机桌面端实测；未推送远端、未公开发布。

### 2026-12-06 · 修复手动压缩 15s 误超时、压缩后水位不刷新与模块环依赖

- 根因与目标：实测压缩 325K 上下文时 Codex 后台耗时 54 秒并在 `19:10:02` 实际压缩到 22,930 tokens，但前端 `compactSession` 沿用全局 15 秒默认超时提前中断报失败；同时 Codex 压缩后写入的 `token_count` 帧为 `input_tokens=0, total_tokens=22930`，后端原逻辑忽略 `total_tokens` 且在 `item/completed(contextCompaction)` 即提前 `break`，导致漏收压缩后水位并残留未消费尾帧。`CodexAdapterV2`（以 `last.totalTokens` 承接上下文占用并完整走完压缩回合生命周期）修复。
- 源码已改（后端 + 前端）：
  - **后端水位解析与压缩生命周期**：`NativeHarnesses.emitCodexTokenUsage` 与 `readCodexSessionUsage` 在 `inputTokens <= 0 && cached == 0 && totalTokens > 0` 时用 `totalTokens` 承接压缩后新水位；`compactSession`（Codex 路径）不再在 `thread/compacted` / `item/completed(contextCompaction)` 提前跳出，改为等齐 `thread/tokenUsage/updated` 与 `turn/completed`（仅在完整消费 `turn/completed` 时放回暖连接池，失败时透传错误，缺少实时水位时兜底回查 `readCodexSessionUsage`）；`SessionCompactController` 落库新水位时同步清零 `cacheReadTokens`。
  - **模块无环修复**：将 `ProjectPreviewImageController` 从 `project.api` 迁至 `creation.api`（HTTP 路径 `/api/projects/{projectId}/preview-image` 不变），消除 `project -> creation` 模块环依赖。
  - **前端压缩超时与即时刷新**：`creationClient.ts` 的 `compactSession` 显式传 `{ timeoutMs: 210_000 }`（略大于后端 3 分钟预算）；`Conversation.tsx` 与 `RightPanel.tsx` 压缩成功后同步更新 `sessionUsage`（清零旧缓存读数）并在提示语显示压缩后约 `NK` 水位。
- 已通过：后端 `ModuleLayoutTest`（2/2）、`NativeHarnessesTest`（20/20，含压缩后 `total_tokens` 与完整回合暖池复用回归）、`CreationProgressStoreTest`（7/7）共 29/29 通过且 `mvn -DskipTests package` 成功；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、5 组定向单测 36/36 通过（全量 `node --test tests/*.test.mjs` 568/571，3 项为 `real-modify` / `source-skill-workflow` 既有 HEAD 失败）。
- 未验证边界与部署状态：Linux 本机桌面安装已同步——后端 JAR 已原子替换（SHA-256 `31c211b164189b2ffe99660ffcdadd8f6c89f6937f789117fda18d7ff40abe02`，与 `backend/target/fengmotion-server-0.1.3.jar` 一致），前端 `dist` 与壳代码已通过 `deploy-desktop.mjs` 同步并经 `rsync -ainc` 确认 0 差异；运行中桌面实例未强杀，退出重开后生效。重启后的真机桌面点击「压缩」端到端复测待用户重启验证；未推送远端、未公开发布。

### 2026-12-06 · 补回上下文占用显示与原生会话手动压缩（对话页 + 工作台）

- 目标：让统一 `creation-jobs` 下的 Codex / Claude 项目会话完整采集并落库真实上下文占用，并在对话页与工作台输入框同步恢复上下文占用环、分档面板与真实手动压缩按钮。
- 源码已改（后端 + 前端）：
  - **后端用量采集与落库**：`NativeHarnesses` 监听 Codex v2 `thread/tokenUsage/updated`（拆出非缓存输入防止重复计入 `cachedInputTokens`，同时上报 `modelContextWindow`）与 Claude Code `assistant.message.usage` / `result.modelUsage.contextWindow`；经 `CreateAgentRunner` → `CreationProgressStore`（`FinishedTrace.usage`）→ `ProjectCreationService` → `CreationSessionBridge` / `ChatMessageMapper.updateUsage` 持久化到 `chat_messages.usage_json`。
  - **后端真压缩与历史水位回查接口**：`NativeHarnesses.compactSession` 实现 Codex `thread/compact/start` 与 Claude `/compact`（复用热池通道并回读压缩后新水位），新增 `NativeHarnesses.readCodexSessionUsage` 只读回查本机 `~/.codex/sessions` 线程日志最新 `token_count`；`SessionCompactController` 提供 `GET /api/projects/{projectId}/chat-sessions/{sessionId}/context-usage` 与 `POST .../compact`。
  - **前端上下文圆环与压缩入口**：`useComposerModel.tsx` 与 `RightPanel.tsx` 调用 `fetchSessionContextUsage` 回查历史水位，并兼容无 `contextWindow` 的自定义代理模型（圆环直接显示实测 `325K`、卡片显示 `325.2K 已用上下文` 不伪造分母）以及尚无读数的老会话（显示 `—` 并保留「压缩」按钮）；`EmbeddedComposer.tsx` 为有面板态提供锚定槽位并支持点击圆环开合；`ContextMeter.tsx` 恢复 `.ctx-act` 真实「压缩」按钮，对话页与工作台 `+` 菜单均同步提供「压缩上下文」。
- 已通过：后端 `CreationProgressStoreTest`、`NativeHarnessesTest`（含 `readCodexSessionUsage` 回归）、`CreationAgentSessionStoreTest` 共 32/32 通过；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、5 组定向单测 36/36 通过。
- 已查验：Playwright 1440×900 浅色 / 深色双主题截图目视核对（模拟老消息 `usage=null`、代理模型 `contextWindow=null`、`/context-usage` 返回 `325,213` tokens），确认圆环正常显示并展开 `325.2K 已用上下文` 分档条与「压缩」按钮，0 横向溢出。
- 未验证边界与部署状态：Linux 本机桌面安装已同步——后端 JAR 已原子替换（SHA-256 `197c89c802a5b24c44fe18596d15a03fb9a7d553cfa41a8935b54b47965c40c9`，与 `backend/target/fengmotion-server-0.1.3.jar` 一致），前端 `dist` 与壳代码已通过 `deploy-desktop.mjs` 同步并经 `rsync -ainc` 确认 0 差异；运行中桌面实例未强杀，退出重开后生效。未在真实 Codex / Claude 引擎在线环境下实测一次手动 `thread/compact/start` 或 `/compact` 端到端调用；未推送远端、未公开发布。

### 2026-12-06 · 修复大图分镜总览丢失、目录产物致进度报废与对话内嵌项目图裂图

- 根因与目标：实测 `s5-sketches` 产出的 `storyboard.png`（8.08 MB）超出 `SketchCollector` 旧 8 MB 上限且占位阻断了 26 张 `sketches/*.png` 兜底；`.fengmotion/skill-progress.json` 包含 `"sketches/"` 目录项被 `SkillStepProgress` 整份判 `null` 导致工作台未推进 `s5-sketches`；回复中的 `![...](storyboard-preview.jpg)` 未重写到项目图片接口导致对话裂图。
- 源码已改（后端 + 前端）：
  - **后端样图采集**：`SketchCollector` 单张上限 8 MB → 24 MB、支持 PNG / JPEG / WebP（校验魔数并按真实 MIME 输出，兼容 `storyboard-preview.jpg` / `character-sheet-preview.jpg`），并把 `sketches/*` 兜底改为 `out.isEmpty()` 时触发；`CreationJobs` / `CreationJobController` 按真实 MIME + `X-Content-Type-Options: nosniff` 返回。
  - **后端自然对话进度容错**：`SkillStepProgress.validate` 在非严格步骤门禁（自然对话模式）下，将 `artifacts` 中的目录项（如 `"sketches/"`）展开为直接文件（总计上限 40 项）并跳过单个缺失项，不再整份报废 `skill-progress.json`。
  - **受控项目预览图与前端 Markdown 渲染**：新增 `ProjectPreviewImageController`（`GET /api/projects/{projectId}/preview-image?path=...`，仅允许项目内非隐藏目录位图并校验魔数）；前端 `MarkdownText.tsx` / `AiMessageBlock.tsx` / `markdown.css` 将回复中的安全相对图片路径自动解析到该接口并渲染 `.md-inline-img`。
- 已通过：后端 `SketchCollectorTest`（新增）、`SkillStepProgressTest`、`SkillWorkflowServiceTest`、`CreationRenderConclusionTest` 27/27 通过；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、5 组定向单测 36/36 通过；`node scripts/verify-docs-sync.mjs --working-tree` 通过。
- 已查验：Playwright 1440×900 截图核对对话正文内 `![整首分镜草图总览](storyboard-preview.jpg)` 经 `/preview-image` 正常渲染，0 横向溢出。
- 未验证边界与部署状态：Linux 本机桌面安装已同步——后端 JAR 已原子替换（SHA-256 `1d3f06a0e736ab143f5d645e569b27911fff0ea9ef7fc2d8369d0942a33278a8`，与 `backend/target/fengmotion-server-0.1.3.jar` 一致），前端 `dist` 与壳代码已通过 `deploy-desktop.mjs` 同步并经 `rsync -ainc` 确认 0 差异；运行中桌面实例未强杀，退出重开后生效。未在重启后的真实桌面窗口里实测新跑一轮 `s5-sketches`；未推送远端、未公开发布。

### 2026-12-06 · 工作台四处冗余元素清理与导演审看底栏单行化

- 优化目标：清理工作台顶栏、输入框底部与主舞台下方的冗余控件和占位框，让画面区与拍板动作更聚焦。
- 源码已改（仅前端）：
  - **顶栏减法**：`WorkbenchProjectBar.tsx` 移除与右上角 `[对话 | 工作台]` 重复的 `↗ 完整对话` 按钮，仅在项目存在多条会话时显示会话切换；`WorkbenchTopBar.tsx` 在既无成片版本也无实时预览时移除静态 `尚未出片` 标签。
  - **输入区减法**：`RightPanel.tsx` 移除输入框下方重复提示状态的 `.fw-compose-note` 灰字行（`任务进行中，结束后可修改目标与引用。` / `回复生成中，结束后可继续编辑。` / `排队记录`）。
  - **导演审看底栏单行化**：`DirectorStagePanel.tsx` 与 `workbench-director.css` 在步骤已有样图/视频时只展示可视缩略图，不再把内部 `.js`/`.html`/`.json`/`.md` 渲染成一排 `文档` 灰框（无图步骤仅用紧凑标签展示可读 `.md`/`.txt`/音频并过滤内部代码与 JSON）；合并缩略图与拍板按钮进单行 55px 底栏，移除画布左下悬浮胶囊（改为底栏静默文件名）与全部套话提示语；同步清理 `console.css` / `workbench-topbar.css` 死样式并补充 `tests/director-live-first.test.mjs` 回归用例。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`director-live-first` / `r4-a2-workbench-unify` / `t3-streaming-reasoning` / `r4-a-creation-turn` / `r4-a-thread-items` 共 36/36 通过。
- 已查验：Playwright 无头 Chromium 加载最新 `frontend/dist`（mock 7 产物含 2 张样图 + 5 份内部文件）在 1440×900 浅色 / 深色双主题截图目视核对，确认 4 处冗余元素全部移除、底栏高度 55px、0 横向溢出。
- 未验证边界与部署状态：未在重启后的真机桌面端与真实多会话项目实测；Linux 本机桌面安装已同步——后端 JAR 已原子替换（SHA-256 `cbad5f4d8c8e7dae06832a928be10a64569dcd3ee97f33b05a5466ca9e0a78cf`，与 `backend/target/fengmotion-server-0.1.3.jar` 一致），前端 `dist` 与壳代码（`backend.cjs`/`main.cjs`/`preload.cjs`/`updater.cjs`）已通过 `deploy-desktop.mjs` 同步并经 `rsync -ainc` 确认 0 差异；运行中桌面实例未强杀，退出重开后生效；未推送远端、未公开发布，Windows / macOS 未验证。

### 2026-12-06 · 对话页与工作台按「一次视频制作全过程」改版

- 设计目标：以 music-mv 实测会话为样例，让对话页和工作台在「提需求 → 选方向 → 制作中 → 停点确认」全过程中，画面优先、过程收成一行、信息只出现一次。
- 源码已改（前端为主，后端一处）：
  - **过程折叠成一行**：`ProcessToggle` 改为「用时 N 分 · M 个动作 · 技能」一行，展开看完整过程；后端 `ProjectCreationService` 把本轮耗时写入助手消息 `render.elapsedMs`（契约同步）。
  - **工作过程一动作一行**：新增 `WorkLog`（替换任务树），「读了 / 写了 / 运行了 + 对象」，技能包路径去掉 `.fengmotion/skills/` 前缀、命令去解释器与长路径；正在执行的那行文字扫光；底部状态行在过程里已有当前动作时只写「正在制作 + 计时」，不重复同一条命令。
  - **已答内容收起**：表单答完收成「✓ 已选 + 选项」一行；用户的表单回复气泡只写选项；附件改为小文件条。
  - **样图卡**：单张方向图铺满宽度，下方一行「方向名 · 说明 ·『用这个方向』」；工作台左栏不再放缩略图，只留一行引用。
  - **工作台停点**：等待确认的样图直接铺在画面区，上方一行「待你确认 · 方向名 · 换一个方向 / 用这个方向」；运行中画面上方状态行显示动作、动作数和计时，画面角标只写「最新 · 图名」；左栏不再重复过程缩略图；长回复折叠处渐隐、「展开全文」改为弱色文字链接。
  - **收尾与输入区**：「本轮改动 N 个文件 +a −d · 查看改动与回退」移到线程末尾一行；运行中排队面板改为一行提示 +「立即插话 / 排队发送」；引擎未接入提示改为弱色一行（配置键只留在悬停全文）；技能不可用改为选择器旁的「技能不可用」标记。
- 已通过：前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`；`node --test tests/*.test.mjs` 570 项中 3 项失败（`real-modify` 2 项、`source-skill-workflow` 1 项），已在干净 HEAD worktree 复现为既有失败；本轮相关断言已随文案更新。后端 `CreationRenderConclusionTest` 等 6 组定向通过；`RenderCheckTest` 10 项失败在 `2e5c1f6` 即已存在（既有）。
- 已查验：隔离环境（数据库与项目副本，后端 :8091、前端 :5174，写接口与 SSE 全部拦截，运行态为模拟任务）下截图核对对话页 / 工作台的完成态、停点态、运行中、运行中输入排队，覆盖深色 / 浅色 / 触感三主题与 1100×760 窄窗。
- 未验证边界与部署状态：未在真实 Codex / Claude 长跑中目视核对；仅源码已改，桌面安装未同步、未公开发布。

### 2026-12-06 · 平台不再替技能分析素材、运行中插话、技能成片直接登记与 P2 减法

- 架构收敛目标：继续按「底座极薄、agent 做出的文件就是成果」原则收敛——后端不再替原生技能分析音频并要求「以平台为准」，补齐运行中插话（steer），技能自己渲染配音的成片可直接登记为版本（`native-adapter` 桥接改为可选），并对原生技能项目去掉 Remotion 检查与通用导演模板。
- 源码已改：
  - **P0 不再替技能分析音频**：`UploadReferences.describe` 在 `nativePage` 时只交代事实（文件路径、用户歌词时间轴文件），不再贴拍点 / 重拍 / 歌词全文，后端节拍降为「可选参考文件」并去掉「卡点以此为准」（实测该句让模型用后端 5 段响度粗分覆盖了 `analyze_song.py` 按音色和和声分出的十几段结构）。用户已附歌词时仍跳过音频转写（既有逻辑）。
  - **P1 运行中插话**：新增 `harness/client/ActiveSteering` 登记表；`NativeHarnesses` 在制作回合登记插话入口——Codex 发 `turn/steer`（`expectedTurnId` 为当前回合）、Claude Code 写入 `priority: "next"` 的用户消息；`DshProcess.writeLine` 加锁、请求序号改 `AtomicLong`。`CreationJobs.steer` + `POST /creation-jobs/{id}/steer`（`{delivered}`）。前端 `creationClient.steerCreationJob`、`Conversation` 的 `creationRun.steer`（送达后写入会话历史）与 `ConversationComposerSeat`「立即插话」按钮（未送达自动退回排队）。
  - **P1 技能成片直接登记**：新增 `creation/service/SkillFilmImport` 与 `GET/POST /api/projects/{id}/skill-films`——列出项目里技能交付的视频，用户确认后 ffprobe 读规格、复制到 `renders/skill-*` 并提交版本（`film.origin = "skill-film"`）。前端 `useSkillFilms` 与工作台顶栏「更多」菜单「登记技能成片为版本」。提示词（`CreateAgentRunner`、`SourceDraftService` 接入说明 / 末步、`SkillWorkflowService`、原生版 AGENTS.md）把 `native-adapter --driver-file` 改为仅实时预览时可选；交付判据不再要求「确保预览与出片入口可用」。
  - **P2 减法**：原生技能轮次不再跑 Remotion `RenderCheck` 与需求核对；`WorkflowToolRunner.removeUntouchedGenericDrafts` 删掉与模板一字不差的 `lookdev-brief.md` / `film-plan.md` / `quality-bar.md`（写过的保留）；首轮指令合并重复的「按 SKILL.md」表述；移除上轮在原生 AGENTS.md 加的「看缩小预览图」规避性说明。
- 中转站断流只读排查（未改代码）：`~/Downloads/FM-platform/tools/fm_delta_proxy.py` 在已发出 200 + `Transfer-Encoding: chunked` 后，读上游异常会在 `except` 里再调用 `_send_json(502)`，把一整个 HTTP 响应写进分块流，Go 端报 `invalid byte in chunk length`（已查验）；`resp.read(8192)` 会把小 SSE 事件攒批（已查验）。底层掉线时间与本机另一进程的 TLS 断开同秒，疑为本机出口 / TUN 代理（推断）。修复需改该脚本并重启 `newapi-delta.service`，由用户决定。
- 已通过：后端全量 `mvn test`（新测试库）1311 项中 13 项失败，与此前在干净 HEAD 复现的既有失败逐条一致（`RenderCheckTest` 10、`CreationJobsTest`、`CreationJobsQueueTest`、`DshTurnReaderTest#respectsHardDeadline`），本轮新增与改动的用例全部通过；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`r4-a-creation-turn` / `t3-streaming-reasoning` / `send-to-server` 25/25 通过。
- 未验证边界与部署状态：插话按钮与「登记技能成片」菜单未做浏览器截图核对（需要运行中回合 / 已有技能成片的真实状态，未在真实数据上构造）；未做真实 Codex / Claude 下的插话实测；仅源码已改，桌面安装未同步、未公开发布。

### 2026-12-06 · 深度审计后的引擎续接、兜底与步骤数据安全修复

- 架构收敛目标：按「一轮创作从进门到出片」全链路审计原生会话续接与错误兜底后，修掉三类不在提示词里、却直接影响画质与成果的问题：原生会话静默「失忆」、出错或卡住时的兜底不对、步骤面板模式吞产出。
- 源码已改：
  - **P0 会话续接与记忆保护**：`NativeHarnesses` 中 Claude 续接只在「会话不存在」时降级新会话，轮内失败如实报错（不再带首轮完整包装把整轮重做）；Codex `thread/resume` 按 T3 分类处理——已归档先 `thread/unarchive`、正在关闭等待最多 10 秒重试、被占用报错、确实不存在才降级并在界面提示 `session_reset`，并带 `excludeTurns`；每轮显式下发 `collaborationMode`（制作轮 `default`、Plan 轮 `plan`），避免 Plan 轮后线程停在 plan 模式；引擎退出报错附带 stderr 尾部。`ActiveProcessRegistry` 取消宽限 1.2 秒 → 10 秒（对齐 T3 `CODEX_STOP_CONFIRM_TIMEOUT_MS`）。`CreationAgentSessionStore` 按「对话 + 引擎」分存绑定（兼容旧格式）；`CreateAgentRunner` 经 `Listener.onNativeSession` 在拿到会话 ID 时立即保存绑定，首轮失败/停止后下一轮仍续接。`SourceDraftService` 直接工作模式下任何失败都保留现场并记检查点（不再回滚一半导致文件、记忆与进度三方不一致）。
  - **P1 兜底与关卡**：Codex / Claude 上游重试超过 10 分钟（`PROVIDER_RETRY_BUDGET_MS`）协议中断并如实报错；Codex `serverOverloaded` 整轮退避重试最多 5 次（2s 起翻倍封顶 30s）；`AgentFailure` 把重试耗尽归为中途出错而非超时。自然对话下 `requireForCreation` / `requireExecutable` / 接入资源写入失败降级为给模型的一行提示，步骤面板仍为硬关卡。
  - **P2 步骤面板数据安全**：`SkillWorkspaceFiles` 清单被 4000 文件 / 2GB 上限截断时不再做删除同步（修复会误删项目根 `mv/index.html` 的问题），`frames/`、`draft/` 等逐帧中间目录不参与跨步同步；步骤轮次超时同样 `keepDraft` 保稿；`StepWriteGuard` 根目录 `.md` 笔记不算越界。
  - **P3**：自然对话收拢前置步骤时无产物的记为 `skipped`；`corrections.md` 不再记录表单答案与「继续 / 可以 / 按推荐做」类推进话术；推理强度被降档时诊断提示；Claude 最终回复只取最后一条助手消息（与 Codex `final_answer` 口径一致）；引擎探测失败沿用上一次成功结果；续轮检测到技能或接入修订变化时补发一次技能块（`SkillSessionMarker`）。前端 `creationTurn.ts` 补 `session_reset` / `effort` 诊断兜底文案。
- 已通过：后端 26 组定向回归 181/181 通过（含新增 `SkillWorkspaceFilesTest`、`CorrectionFilterTest`、`SkillSessionMarkerTest` 及 `NativeHarnessesTest` 续接分类 / 容量重试 / Claude 最终回复用例）；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build`、`r4-a-creation-turn` 与 `t3-streaming-reasoning` 13/13 通过；后端全量 `mvn test`（新测试库）1307 项中 13 项失败，与上轮在干净 HEAD worktree 复现的既有失败逐条一致（`RenderCheckTest` 10、`CreationJobsTest`、`CreationJobsQueueTest`、`DshTurnReaderTest#respectsHardDeadline`），无新增失败。
- 未验证边界与部署状态：未做真实 Codex / Claude 长跑下的续接降级、重试预算与容量重试实测。Linux 桌面安装已同步：后端 JAR 已原子替换（SHA-256 `25b84d023325a7248c05fb5bd6ce052d48434324c782c25670bdc7146503a6ad`，与构建产物一致），前端 `dist` 与壳代码已通过 `deploy-desktop.mjs` 同步并逐文件核对一致；桌面应用运行中未强杀，退出并重开后生效。未推送远端、未公开发布。

### 2026-12-06 · 原生网页技能约束二次减法：精简 AGENTS.md、关闭 Codex 主动多代理、修复工具安装回归

- 架构收敛目标：以 `music-mv` 实机会话（Codex rollout）为案例复核上一轮减法，继续清掉仍在与技能抢画法、拖慢长流程的平台注入，同时修复上一轮引入的 `library.mjs` 安装回归；画面质量交还技能自带的范例与流程，平台只保留事实性说明。
- 源码已改：
  - **`library.mjs` 安装回归**：上一轮外部技能流程跳过 `resolveCandidates` 时连带跳过了 `.fengmotion/tools/library.mjs` 安装；`CreationReferenceService` 新增 `ensureTool`，`CreateAgentRunner` 在跳过召回时仍安装工具。
  - **原生网页技能项目 AGENTS.md 精简版（`agent-guide:v23` + `agent-guide-profile:native`）**：`ProjectDirectoryService` 按项目类型生成指引，原生技能项目不再注入 Remotion 起步、`@fengmotion/kit` 组件表、`render-project.mjs` 截帧自检与方向样张、三个资源库 curl 与 `/renders` 兜底接口，接入命令改用 `--driver-file`；`SourceDraftService` 识别到 `native-page` 接入后当轮即切换，精简标记写入后启动期升级保持不变；通用与原生两版提问示例都不再以「电影感霓虹夜景」作为推荐项。`CreationReferenceService.isNativePageProject` 复用同一判定。
  - **关闭 Codex 主动多代理委派（`CodexManagedRuntime`）**：`NativeHarnesses` 启动 `codex app-server` 时追加 `-c features.multi_agent=false -c features.multi_agent_v2=false`，不再注入「Proactive multi-agent delegation」并按完整历史与同档推理强度 fork 子代理。
  - **删除后端抢技能职责的约束**：`SkillWorkflowService` 严格分步指令移除第 7 条（强制先查库、偏好 WebGL/Three.js/中近景、样图轮数上限与禁画清单）；`CreateAgentRunner` 在显式外部技能流程下不再拼入旧 `skill-guide.md` 的方法与禁令；草稿说明、`SkillBrief` 不再重复 `driver.json` / `native-adapter` 桥接（只在技能接入说明写一次）；`BeatBrief` 原生页面不再输出 `@30fps` 帧换算行。
  - 修正 `WorkflowAuxiliaryRetrievalTest` 旧文案断言（「不替换」→「不替代」）。
- 推理强度来源已查验：本轮 `ultra` 为用户在界面选择并被持久化，前端无默认值，未改动。
- 已通过：后端 18 组定向回归（`ModuleLayoutTest`、`AgentGuideRuntimeTest`、`AgentGuideTest`、`ProjectDirectoryCollisionTest`、`CreateInstructionSkillGuideTest`、`SourceDraftServiceTest`、`SkillBriefTest`、`CreationAgentSessionStoreTest`、`BeatBriefTest`、`UploadReferencesTest`、`NativeHarnessesTest`、`WorkflowAuxiliaryRetrievalTest`、`CreationReferenceServiceTest`、`SkillFlowN9Test`、`CaptionFilesTest`、`CreationPhaseTest`、`CreationProgressStoreTest`、`SkillWorkflow*Test`）156/156 通过。后端全量 `mvn test`：1295 项中 13 项失败，与干净 HEAD worktree 上同 5 个测试类的结果一致，属既有问题、不在本轮范围（`RenderCheckTest` 10 项、`CreationJobsTest`、`CreationJobsQueueTest`、`DshTurnReaderTest#respectsHardDeadline`）；另有 `ProjectDataRepositoryTest` 1 项因共享测试库 `target/fengmotion-test.db` 残留数据超出分页上限失败，换新测试库后 12/12 通过。原生版 AGENTS.md 实测 2284 字符（原通用版注入 5519 字符）。
- 未验证边界与部署状态：未做真实 Codex 重跑 `music-mv` 的画面对比。Linux 桌面安装已同步：后端 JAR 已原子替换（SHA-256 `c1173fcdc1a582a89e3ac73864794378a4f02147190f45152e6b2e718ba1a4ba`，与构建产物一致），前端 `dist`（含此前几轮未部署的诊断状态展示）与壳代码已通过 `deploy-desktop.mjs` 同步并逐文件核对一致；桌面应用运行中未强杀，退出并重开后生效。未推送远端、未公开发布。

### 2026-12-06 · 外部原生技能提示词大减法与 Codex v2 诊断协议透传

- 架构收敛目标：审计实机 `music-mv` 轮次上下文，彻底移除分流工作流职责、导致画面串味与人物退化为远景简笔小人的 5 处后端冗余/冲突注入，同时补齐创作链路中 Codex v2 重试、终态异常与上下文压缩的实时前端可见性。
- 源码已改：
  - **外部技能提示词大减法（把职责交还 `SKILL.md` 与用户）**：`CreateAgentRunner` 在命中外部技能流程（`isExternalSkillFlow`）时跳过外围语义检索 `references.resolveCandidates`（消除 `lemo:dark-keynote` 等无关软件宣传片风格串味）、修复 `hasSkillGuide` 将 `.fengmotion/skills/` 误判为存在 `skill-guide.md` 进而注入矛盾禁令的 Bug、删除反向诱导画“中远景剪影简笔小人”的构图硬约束，并为原生持久会话续轮新增 `isResourceBriefUnchanged` 去重（资源未变时仅附 `resources-in-use.md` 一行索引，不再每轮重倒 7 KB 节拍/歌词）；`SourceDraftService.integrationInstruction` 自然对话模式移除强令通读 25 KB `integrations/*.json` 的冗余包装；`SkillBrief.instructionBlock` 移除与原生技能目录冲突的 `src/native/` / `public/native/` 硬路径规定；`BeatBrief`、`SpeechBrief` 与 `UploadReferences` 按 `nativePage` 隔离，剥离 Remotion 专属 `useVideoConfig().fps` / `@remotion/captions` / `staticFile()`。
  - **后端严格对齐 Codex v2 协议与 SSE 诊断透传**：`NativeHarnesses` 按 `ErrorNotification.willRetry` 分流（`willRetry=true` 优先取 `additionalDetails` 透传 `retry`，`willRetry=false` 记为 `interrupted` 不误报重试），并在 `item/started` / `item/completed` 监听 `contextCompaction`（同时兼容旧 `thread/compacted`），同步记录后端日志；`CreationProgressStore` 新增 `recordDiagnostic`、`Diagnostic` 记录、`StreamEvent.diagnostic` 与 `Snapshot` 诊断字段；`CreateAgentRunner.ActivitySink` 与 `ProgressListener` 补齐 `onDiagnostic` 转发。
  - **前端实时重试/压缩/异常展示**：`workflowContext.ts`、`creationTurnsStore.ts`、`creationTurn.ts`、`LiveRunStatus.tsx`、`ConversationThread.tsx`、`RightPanelThread.tsx`、`useActiveCreation.ts`、`WorkbenchMonitor.tsx` 与 `MonitorStageEmpty.tsx` 消费 `diagnostic` 事件，在对话状态行、诊断分隔条与工作台监看状态行实时显示连接重试、异常与上下文压缩提示。
- 已通过：后端 13 组定向回归（`ModuleLayoutTest`、`NativeHarnessesTest`、`CreationProgressStoreTest`、`CreationPhaseTest`、`BeatBriefTest`、`CaptionFilesTest`、`UploadReferencesTest`、`CreateInstructionSkillGuideTest`、`CreationAgentSessionStoreTest`、`SourceDraftServiceTest`、`SkillBriefTest`、`SkillFlowN9Test`、`ProjectWorkflowBindingServiceTest`）106/106 通过；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 与 4 组定向单测（`t3-streaming-reasoning`、`r4-a-creation-turn`、`t3-single-track-submit`、`r4-a-thread-items`）21/21 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test`（另记录既有范围外测试 `WorkflowAuxiliaryRetrievalTest` 存在旧文案断言漂移）、前端全量单测、真实浏览器截图复验与桌面端打包同步（未触碰正在运行的桌面进程）；当前状态为**仅源码已改并完成定向测试，桌面端安装尚未同步、未公开发布**。

### 2026-12-04 · 项目会话统一为单轨 Turn 引擎（消除创作链路与普通对话链路割裂）

- 架构收敛目标：彻底消除项目会话内「创作链路（`CreationJobs` / `ProjectCreationService`）」与「普通对话链路（`ChatStreamService`）」双轨并存导致的状态撕裂（包括「用同样的要求重试」掉进普通对话流导致 `creation-state.json` / `workflow_creation_tasks` 停在旧失败态反复弹窗、`skill-workflow.json` 未同步以及样帧未进创作交付轨）；决策沉淀见 [ADR](docs/decisions/2026-12-04-项目会话单轨Turn引擎.md)。
- 源码已改：
  - **后端单轨 `ask` 模式与重试幂等修复**：`CreateRequest` 新增 `outputMode = "ask"`（`askOnly()`）及校验；`CreationJobs`、`ProjectCreationService`、`SourceDraftService` 与 `CreateAgentRunner` 支持在同一持久会话与进度流中执行只读 Plan 轮次（透传 `readOnlyPlan = true`、跳过 `corrections.md` 与渲染、结束强制基线回滚、刷新 `creation-state.json` / `workflow_creation_tasks` 覆盖旧失败态）；`CreationSessionBridge` 对 `failed`/`cancelled` 局部保存使用 `idem-reply-attempt-<requestId>` 并在历史库冲突时回退 `idem-reply-req-<requestId>`，避免旧失败记录阻塞重试落盘；补充 `SourceDraftServiceTest` 与 `CreationSessionBridgeTest` 单测。
  - **前端全轮次单轨收编与多尝试渲染**：`creationClient.ts`、`sendFingerprint.ts`、`sendToServerSteps.ts`、`useSendMessage.ts` 与工作台 `useWorkbenchSubmit.ts` 将项目会话的修改（`draft`）、只提问（`ask`）及失败重试（`retryCreationRound`，复用已落库用户消息 + 新 `requestId`）统一接入 `creation-jobs`，移除项目会话的普通对话流分流与 `attach` 竞态（仅无项目裸聊保留回退）；`TargetSummaryPill.tsx`、`ConversationComposerSeat.tsx`、`ComposeContextBar.tsx` 与 `columns.css` 移除「修改工程 | 只提问」双轨切换栏并在默认整片无选区态隐藏整条胶囊（仅在局部时间段/框选、历史版本过期或拦截态按需显示）；`threadItems.ts` 与 `sendSupport.ts` 支持同轮失败后重试时保留旧记录并在下方挂载新运行条目及读取最新回复；`Workbench.tsx` 为 `creation.state === 'failed'` 补齐跨会话与已被更新回复覆盖的过期报错守卫；更新 `send-to-server.test.mjs`、`r4-a-thread-items.test.mjs` 与 `r4-a2-workbench-unify.test.mjs`。
- 已通过：后端 8 组定向回归（`ModuleLayoutTest`、`CreationSessionBridgeTest`、`SourceDraftServiceTest`、`ProjectDraftCreationTest`、`CreationRenderConclusionTest`、`AskRoundEndingTest`、`CreationJobsScopeTest`、`SkillFlowN9Test`）39/39 通过；前端 `npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 与 8 组定向单测（`r4-a2-workbench-unify`、`r5-f3-send-scope`、`send-to-server`、`r4-a-thread-items`、`r4-a-creation-turn`、`n9-fe-a-failure`、`l2-skill-choice`、`director-live-first`）74/74 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test`（`CreationJobsTest#queuedCreationProtectsProjectAndCancellationReleasesAdmission` 存在既有 4 线程核心池预期竞态，未在本次范围修改）、前端全量单测中 4 条既有无关用例及重启桌面端后的真机联调；Linux 桌面安装（后端 JAR SHA-256 `9d89818ccc7f8fd54c835ecfeb79296e425892ee64c7b4a4f1e34c0c8dd8ff82`、前端 `dist` 与壳代码）已同步并核对一致，退出并重开桌面应用后生效；未推送远端、未公开发布。

### 2026-12-04 · 修复 Codex 子代理事件劫持主轮次与失败重试丢上传附件

- 架构收敛目标：修复 Codex 高阶模型实测暴露的两个后端 Bug——阻止内置子代理（subagent）的独立子线程 `turn/completed` 与文本/思考通知混入并提前截断主轮次，同时保证同会话首轮失败/取消/中断后点击「重试」时自动续带上一轮上传的音视频与歌词附件。
- 源码已改：
  - **Codex 主线程 `threadId`/`turnId` 严格隔离**：`NativeHarnesses` 优先处理 `ServerRequest`（确保子代理审批请求仍正常放行防死锁），对所有非主 `activeThreadId` 的通知（`item/*`、`turn/*`、`reasoning/*` 等）严格过滤，并在 `turn/completed` 叠加 `turnId` 核对；补充 `NativeHarnessesTest#codexFiltersSubagentThreadNotificationsAndTurnCompletedWithoutDeadlockingSubagentApprovals`。
  - **失败/中断重试自动续带上传附件**：`ProjectCreationService` 新增 `shouldCarryPreviousUploads(previousState)`，将 `failed` / `cancelled` / `interrupted` 纳入同会话 `carryUploads` 续带范围，避免首轮因配额/网络报错回滚后直接重试时丢失音频与 `resources-in-use.md`；补充 `SkillFlowN9Test` 断言。
- 已通过：后端 5 组定向回归（`NativeHarnessesTest` 11/11、`SkillFlowN9Test` 7/7、`AskRoundEndingTest` 4/4、`ModuleLayoutTest` 2/2、`ActiveProcessRegistryTest` 2/2）26/26 通过并打包 JAR。
- 未验证边界与部署状态：未运行后端全量 `mvn test` 与重启桌面端后 Codex 多子代理并发真机实测；Linux 桌面安装后端 JAR（SHA-256 `96a8545d99e4e4130e690e36da85fcfd253aa6e98e32335ef37337ed2681b99b`）已原子同步并核对一致，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-04 · Codex 引擎适配增强（全权限沙箱、内置 ffmpeg、`turnId` 协议中断与事件全解析）

- 架构收敛目标：逐项补齐与 `codex-cli 0.156.1` 协议 Schema 查出的 5 个 Codex 硬伤与交互缺口，使 Codex（含 `gpt-6-luna` / `gpt-5.6-luna` 等高阶模型）具备完整执行 `music-mv` 等重度多步创作工作流的能力。
- 源码已改：
  - **全权限沙箱、环境对齐与能力协商**：`NativeHarnesses` 在创作执行态（`creationNetwork=true`）将 Codex 切为 `sandbox: "danger-full-access"` + `sandboxPolicy: { type: "dangerFullAccess" }`（解除 Linux 沙箱对无头 Chromium/Puppeteer/Playwright 启动的拦阻；Plan 模式仍严守 `read-only`）；`open()` 对齐 `DshLauncher` 清理冲突 `LD_LIBRARY_PATH` 并前置内置 `ffmpeg` 到 `PATH` + 设置 `FFMPEG`；`codexInit` 协商 `capabilities.experimentalApi = true`；`turn/start` 补齐 `model`、`effort` 与 `summary: "auto"`，且 `CodexPoolKey` 纳入 `effort` 与 `creationNetwork` 隔离。
  - **带 `turnId` 的真实协议级中断与审批/提问兜底**：从 `turn/start` 响应与 `turn/started` 通知捕获 `turnId`，点击停止时 `turn/interrupt` 完整携带 `threadId` + `turnId`；补齐 `item/commandExecution/requestApproval`、`item/fileChange/requestApproval` 等审批响应（创作态放行、Plan 态拒绝）；`item/tool/requestUserInput` 回复结构化等待说明避免模型忽略停点继续瞎猜。
  - **完整工具/审图事件与前后端中文状态映射**：`NativeHarnesses` 扩展监听 `imageView`、`dynamicToolCall`、`collabAgentToolCall`、`plan`、`imageGeneration` 与 `thread/compacted` / `item/reasoning/summaryPartAdded`；`CreateAgentRunner.phaseForTool` 接入 `imageView` → `checking`；前端 `WorkbenchMonitor.tsx` 与 `MonitorStageEmpty.tsx` 为 `commandExecution`、`fileChange`、`imageView`、`webSearch`、`plan` 等 Codex 原生工具名补齐中文实时动作文案。
- 已通过：后端 6 组定向回归（`NativeHarnessesTest` 含新增 2 项 Codex 全权限/中断/`ffmpeg` 断言、`HarnessApiTest`、`CreateInstructionSkillGuideTest`、`CreationPhaseTest`、`ModuleLayoutTest`、`ActiveProcessRegistryTest`）25/25 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 错误）、`vite build`、7 组定向单测 57/57 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test`、前端全量单测与重启桌面端后用 Codex 真实跑完 `music-mv` 整片的端到端联调；Linux 桌面安装（后端 JAR SHA-256 `3d53e24bb1f391cd74366d37115d2949340a6e2757b560acadd6f63d8d12ce42`、前端 `dist`）已同步，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-04 · 外部技能全链路流程加固（解除禁渲冲突与桥接闭环、取消保稿留检查点、数千帧扫描封顶与自然对话台账同步）

- 架构收敛目标：集中清理全链路审计暴露的 6 处 P0/P1/P2 流程缺陷——解除自然对话草稿轮对外部技能自带出图/试片/自检脚本的误禁并补齐 `native-adapter` 最终桥接指引、修复用户点停止时直接工作模式暗中回滚 `styles/`/`src/` 导致与提示文案矛盾的问题、防止第 5/6 步 `frames/` 数千帧渲染拖爆磁盘 I/O、纠正构图提示避免诱导画超大写实侧脸、将自然对话 `skill-progress.json` 同步到工作流台账供流程图与步骤审看展示，以及过滤 `styles/compare.png` 拼图干扰选风格卡片。
- 源码已改：
  - **外部技能指令与 `native-adapter` 桥接闭环**：`ProjectCreationService` 抽出 `DRAFT_WORKFLOW_NOTE`；`SourceDraftService.adaptExternalSkillDraftInstruction` 在外部技能自然对话草稿轮自动替换为允许技能自带脚本（`render_frames.mjs`、`contact_sheet.py`、`video_rhythm.py`、`finalize_audio.py`）并明确 `native-page` 整片完成后必须通过 `native-adapter.mjs --driver-file` 桥接到 `film.config.json` 与 `src/`；`integrationInstruction` 明确预装共享依赖（`FENGMOTION_SKILL_NODE_MODULES` / `NODE_PATH` / `FENGMOTION_SKILL_PYTHON`）并提醒先按原模板实跑 `p5.brush` 等库；`CreateAgentRunner` 调整构图指引为遵循目标画风示范的风格化/绘本化人物比例（禁止强拉写实侧脸近景）并对齐第 4 条脚本说明。
  - **直接工作模式取消保稿 + 可一键回退检查点**：`SourceDraftService` 在直接工作模式遇 `creation_cancelled`（用户点击停止）或超时时均调用 `workspace.keepOnClose()` 保留已完成更改（消除 `styles/` 被回滚而 `mv/`/`song.md` 残留的撕裂，与「已写入的工程更改均已保留」文案一致），同时若源码有变则自动写入 `SourceCheckpointService` 检查点，支持随时在对话检查点抽屉一键回退。
  - **大帧目录扫描封顶 + 单次轮询快照**：`CreationProgressFrames` 新增 `MAX_FLAT_DIR_STAT = 32` 与自然数字倒序比较（`compareNaturalDesc`），应对 `frames/` 下 7,500+ 张 PNG 只 stat 尾部最新 32 帧；新增 `snapshot(requestId)`，由 `CreationJobs.getActive` 单次调用替代原本 `meta()` + `recent()` 两次扫盘。
  - **自然对话步骤进度同步到工作流台账 + 前端实时刷新**：`SkillStepProgressReport.archiveOptionalArtifacts` 开放包内调用；`SkillWorkflowService` 新增 `syncNaturalProgress` 在自然对话每轮落盘 `.fengmotion/skill-progress.json` 后自动初始化/更新步骤台账、标前置步骤完成并归档产物到受控目录（后续改写 `song.md` 不触发旧产物失效）；`SourceDraftService` 完成写回后触发同步；前端 `sendToServerSteps.ts` 在含技能/工作流的轮次结束后触发 `emitSkillWorkflowUpdated(projectId)` 刷新工作台步骤审看与流程图。
  - **过滤拼图对比图**：`SketchCollector` 在 `styles/` 已有独立单张风格图时自动过滤 `compare.png` / `grid.png` / `montage.png` 等合图。
- 已通过：后端 9 组定向回归（`ModuleLayoutTest`、`CreateInstructionSkillGuideTest`、`SourceDraftServiceTest`、`CreationProgressFramesTest`、`SkillBriefTest`、`SkillWorkflowServiceTest`、`ProjectCreationServiceTest`、`SourceEditSessionTest`、`SourceCheckpointServiceTest`）72/72 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 错误）、`vite build`、7 组定向单测 57/57 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test`、前端全量单测与重启桌面端后用高阶模型从第 1 步跑到第 6 步导出 MP4 的真机全流程验收；Linux 桌面安装（后端 JAR SHA-256 `c7c5a4bc6229726f5e90feff4c11705a255d4e7c2cbd32431273c61ddd1eee84`、前端 `dist`）已同步，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-04 · 外部技能样图直入对话与工作台实时切换（原生视觉采集、范例完整精读与实时预览自动让位）

- 架构收敛目标：解决实机 `music-mv` 第 2 步风格样图测试暴露的三处问题——模型画出原生 `styles/*.png` 却因未走固定 `.fengmotion/sketches/` 目录而无法在对话中直接看图选风格、外部技能执行时跳过 `examples/<style>/scene.html` 完整绘制代码导致画面被 1/5 缩水简化，以及工作台停留在旧实时草稿（如听歌看板）时未在制作期间更新状态条并切换出本轮最新过程图。
- 源码已改：
  - **后端自动采集原生技能视觉产物为审看样图**：`SketchCollector` 新增 `collect(workspace, projectRoot, requestId, turnStartedAtMillis)` 回退扫描本轮新生成或修改的 `styles/*.png`、根目录 `character-sheet.png` / `storyboard.png` / `contact-sheet.png` 与 `sketches/*.png`（按本轮启动时间过滤旧文件），原子复制到 `.fengmotion/sketches/<requestId>/` 供前端 `SketchCards` 居中大图审看与选择；`SourceDraftService` 记录每轮起始时间戳透传采集；新增 `SkillBriefTest#collectsFreshNativeSkillStylePngsAndIgnoresStaleOnes`。
  - **外部技能范例完整精读提醒**：`CreateAgentRunner.buildInstruction` 在外部技能流程中补充提醒——遇到自带 `examples/` 或 `docs/` 视觉范例源码（如 `examples/<style>/scene.html`）时，画该风格前应完整读完其分层、光照、材质与构图实现，而非只读前几十行再退化为简化草图。
  - **工作台制作期间状态同步与过程画廊自动前景切换**：`WorkbenchMonitor.tsx` 将跨页共享的 `useActiveCreation` 接入 `busyNow`、顶部 `MonitorStatusLine`（实时展示当前动作/步数/最新叙述并支持一键「停止」调用 `cancelCreationTurn`）并托管按 `requestId` 自动复位的 `preferLiveWhileMaking` 状态；`MonitorVisual.tsx` 与 `workbench-studio.css` 在旧实时预览（`liveStage === 'live'`）运行中且本轮已产出新过程图时自动前景展示过程画廊（保留 `LiveStage` `standby` 不重载 iframe），并提供右上「切回实时预览」与右下角浮窗「全屏查看」双向一键切换；新增 `tests/director-live-first.test.mjs` 回归用例。
- 已通过：后端 5 组定向回归（`ModuleLayoutTest`、`SkillBriefTest`、`CreateInstructionSkillGuideTest`、`SourceDraftServiceTest`、`AskRoundEndingTest`）34/34 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 错误）、`vite build`、7 组定向单测 57/57 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test` 与前端全量单测，未执行桌面端重启后的真实 `music-mv` 联调与实景截图核对；Linux 桌面安装（后端 JAR SHA-256 `a8742ae6e2bfe1b558965215c006983d0b62e13a36dabb720b741a47498f7dee`、前端 `dist`）已同步，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-04 · 工作台极简影棚风重构（移除常驻步骤横幅与等待补充黄条、单行对称顶栏与无遮挡舞台）

- 架构收敛目标：解决工作台上半部分三层横条堆叠、顶栏「实时 / 导出」重复、双层套壳胶囊、舞台白卡套黑画以及悬浮时间码压盖画面内容的问题，按用户确认方向重构为极简专业影棚风单行顶栏与沉静无遮挡监看舞台。
- 源码已改：
  - **移除常驻步骤横幅与「等待补充」黄条**：`Workbench.tsx` 移除常驻 `<DirectorStepBar />`，并将「打开步骤审看面板 / 查看工作流流程图」按需收纳进顶栏 `···` 菜单；`WorkbenchMonitor.tsx` 移除 `awaitingActive` 整行米黄色告警条，仅保留运行中（含停止）与出片失败状态行。
  - **单行 45px 影棚顶栏去重与对称布局**：`WorkbenchTopBar.tsx`、`TopBarTools.tsx` 与 `workbench-topbar.css` 重排为左（画布工具 ｜ 版本/模式）与右（唯一主按钮 `导出 MP4`/`重新出片` + `···` ｜ `对话 | 工作台`）对称结构；无成片时只显示安静的 `实时草稿` 徽章（隐藏无意义的 `实时 | 成片` 切换与禁用的假下拉箭头），禁用态的 `引用帧`/`框选` 收窄为轻图标并消除 40px 空占位；移除琥珀套壳双层按钮与并排重复的禁用「导出」按钮。
  - **去框套框与无遮挡监看舞台**：`open-workbench/stage-card.css` 与 `workbench-a2/themes.css` 去除外层白卡投影与双层白边距，改用沉静哑光舞台底面（Light `#eaedf2`）；`LiveStage.tsx` 与 `live-stage.css` 将进度细线与 `tabular-nums` 时间码移出画布浮层，改为画面正下方 8px 处的 18px 极细底条，实现画布 100% 零遮挡。
- 已通过：前端 `tsc -b`、`oxlint`（0 错误）、`vite build`、7 组定向单测 56/56 通过；Playwright 无头浏览器 1440×900 实景截图（含空态 Light/Dark/Tactile 与真实 MV 听歌看板 Live Light/Dark）已目视核对（顶栏 45px、`hasDirectorBar=false`、`hasStatusLine=false`、`overflowX=0`、底条 `overlapPx=-8`）。
- 未验证边界与部署状态：未运行前端全量单测；前端 `app/dist` 已通过 `deploy-desktop.mjs` 同步至 Linux 桌面安装目录，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 实机 MV 测试 5 项缺陷集中修复（技能停点去冲突、SSE 竞态、停止保留过程与工作台实时动态）

- 架构收敛目标：解决实机 `music-mv` 创作测试暴露的 5 项体验与架构断层——消除后端通用 Remotion 交付判据与强制能力库/写实构图指令对外部技能停点与画风的干扰、修复 `CreationController` SSE 启动异步竞态、在用户点击「停止」后原子落盘并完整保留已发生的思考/工具/正文过程、并让制作期间右侧工作台实时展示 Agent 活动与 `styles/`、`qa/char/` 等过程画面。
- 源码已改：
  - **外部技能主流程保护与能力库去强制化**：`CreateAgentRunner.buildInstruction` 检测到本轮处于外部技能流程（`## 可用技能` / `## 技能接入说明`）时，不再强塞 Remotion `src/index.tsx` / `film.config.json` 交付判据，改为严格遵循所选技能步骤与停点规则；`CreationReferenceService.toolInstructions()` 移除「必须先双语查库精读 `demo/` 源码」与写实人物/雨窗手部构图硬命令，改为按需辅助检索说明。补充 `CreateInstructionSkillGuideTest` 断言。
  - **SSE 异步启动竞态修复**：`CreationController.creationProgressStream` 移除重复的 `onCompletion` 覆盖、先订阅入队再延后启动虚拟发送线程以避免抢在 Servlet `startAsync()` 前发帧触发 `Cannot start async: [ERROR]`；`ApiExceptionHandler.unexpected` 对 `text/event-stream` 与 `Cannot start async` / `AsyncContext` 异常安全静默返回，避免级联 `HttpMessageNotWritableException`。
  - **停止后完整保留制作过程（前后端打通）**：`CreationCancellation` 新增 `isCancelled()`，`CreationProgressStore.FinishedTrace` 新增保留原始交错偏移的 `forInterruptedTurn(int)`；`ProjectCreationService` 在取消或中途失败时（涵盖 `draftOnly` 与完整出片模式）将已产出的过程叙述、思考段与工具调用轨迹原子持久化为 `render.state = "cancelled"` / `"failed"` 的助手消息；前端 `creationTurn.ts` 将 `'cancelling'` 纳入运行态并新增 `cancelled` 标记、`sessionMapping.ts` 识别 `render.state === 'cancelled'` 为 `stopped: true`、`creationTurnsStore.ts` 缓存最近停止的实时过程防闪烁、`AiMessageBlock.tsx` 对 `stopped` 轮次默认保持过程展开、`ConversationThread.tsx` 与 `RightPanelThread.tsx` 保留 `turn.narration` 并在任务转终态时自动强制刷新服务端会话消息。
  - **工作台制作期间实时动态与过程画廊**：后端 `CreationProgressFrames` 扩展扫描 `styles/`、`review/`、`frames/` 及 `qa/{char,style,styles,dev,review,preview}/` 子目录（保留 `qa/passes/<N>/frame-<N>.png` 既有规则并更新 `CreationProgressFramesTest`）；前端 `useActiveCreation.ts` 自动订阅运行中会话的毫秒级 SSE 进度流并暴露 `liveActivity`，`WorkbenchMonitor.tsx` / `MonitorVisual.tsx` / `MonitorStageEmpty.tsx` / `workbench-studio.css` 在尚无样图时实时展示当前动作、步数、计时与最新阶段叙述，出图后自动切入过程画廊并在角标持续反映实时进度。
- 已通过：后端 7 组定向回归（`ModuleLayoutTest`、`CreateInstructionSkillGuideTest`、`CreationProgressFramesTest`、`CreationProgressStoreTest`、`ProjectCreationServiceTest`、`CreationSessionBridgeTest`、`SourceDraftServiceTest`）37/37 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 错误）、`vite build`、7 组定向单测（含 `h3-creation-queue-frame`、`r4-a-creation-turn`、`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）56/56 通过。
- 未验证边界与部署状态：未运行后端全量 `mvn test`，未执行桌面端重启后的真实 MV 联调与页面视觉截图核对；Linux 桌面安装（后端 JAR SHA-256 `c6e25ffc79813a8ccefdbaac8f31948ecc75efcee8f8aaaff7fdce830d7d8769`、前端 `dist` 与壳代码）已完成原子替换同步，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 全仓深度体检第三波：SSE 断点续传统一、共享任务调度与前端订阅/滚动/版本恢复收尾

- 架构收敛目标：完成全仓体检总账的第三波协议与可靠性收口——让创作进度流支持 `Last-Event-ID` 断点回放并统一走前端 `HttpClient` 认证流、消除 `TaskStreamController` 每连接自建线程池的泄漏隐患、补齐残留渲染临时目录清扫，并收尾前端信号清理、滚动封顶、卸载守卫与目标胶囊版本回退。
- 源码已改：
  - **后端 SSE 协议对齐与资源清理**：`CreationProgressStore` 为每条运行中创作流引入有界重放环形缓冲（2048 帧）与递增事件序号，`CreationController.creationProgressStream` 接受 `Last-Event-ID` 请求头并在每帧下发 `id: <requestId>:<seq>` 实现断线只补漏帧；`TaskStreamController` 移除每连接独立 `newSingleThreadScheduledExecutor`，改为共享 2 线程守护调度池 + `@PreDestroy` 关闭与单订阅 `ScheduledFuture` 取消；`RemotionRenderer` 新增 `@PostConstruct` 启动清扫超过 2 小时的残留 `/tmp/fengmotion-render-*` 目录；清理无调用死方法 `DshSessionPool.cancelActive`。
  - **前端统一 SSE 订阅、泄漏清理与版本恢复**：`creationTurnsStore.ts` 移除裸 `new EventSource(url)`，改用 `studioHttpApi().http.openEventStream` + `readSseMessages` 支持 `Last-Event-ID` 断线续传、鉴权/凭据与退避重连，并在无订阅项目超过 32 个时自动淘汰缓存；`chatStream.ts` 与 `taskEvents.ts` 在 `finished` 终态清理外部 `AbortSignal` 监听；`useScrollFollow.ts` 将 `positions` 封顶 64 条并在 `toBottom('smooth')` 期间抑制 `ResizeObserver` 抢滚动；`useServerReply.ts` 补齐 `mountedRef` 卸载守卫；`ConversationComposerSeat.tsx` 接通 `TargetSummaryPill.onRestoreVersion` 到 `task.restoreSceneVersion`。
- 已通过：后端 4 组回归（`CreationProgressStoreTest`、`TaskStreamControllerTest`、`DshSessionPoolTest`、`SourceCheckpointServiceTest`）7/7 通过并打包 JAR；前端 `tsc -b && vite build`、`oxlint`（6 个修改文件 0 错误）、6 组定向单测 48/48 通过。
- 未验证边界与部署状态：重启桌面端后的实机端到端验证（创作 SSE 断网重连 `Last-Event-ID` 回放、目标胶囊版本恢复）未执行；Linux 桌面安装（JAR SHA-256 `284f29adbf326eaaeb6c01672692ad4a339a715b699605749b5ce376d0e99530`、`dist` 4055 个文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 全仓深度体检第二波：Turn 级 Checkpoint/Diff/Revert + 运行中消息排队 + 非阻塞本机同步与设置收敛

- 架构收敛目标：补齐与 体验落差最大的四项核心能力——未出片改稿阶段的轮次级真实文件 Diff 与一键回退（Turn Checkpoint）、Agent 运行期间可继续输入并排队追问（Follow-up Queue）、解除 `<LocalDocumentsBoundary>` 全站启动阻塞门禁与单次冲突死锁、以及统一首页/设置引擎状态并收掉后端产物堆内存尖峰与每轮临时调度池。
- 源码已改：
  - **后端 Turn Checkpoint / Diff / Revert 与资源加固**：新增 `SourceCheckpointService` 与 `SourceCheckpointController`（`GET /api/projects/{projectId}/checkpoints`、`GET .../diff`、`POST .../revert`），依托 `ProjectSourceSnapshots` 硬链接大对象池保留最近 10 轮真实改动基线（含 bash/脚本改写）、计算行级 unified diff，并在回退前自动拍一份防误操作撤销检查点；接入 `SourceEditSession.retainBaseline()`、`ChatStreamService` 与 `SourceDraftService`（仅 `direct` 真实会话模式），补充 `SourceCheckpointServiceTest`。同步将 `SkillWorkflowController.artifact` 改为 `FileSystemResource` 流式传输（`SkillWorkflowService.artifactFile`），`ChatStreamService.renderAfterTurn` 改用共享守护调度器，`ModelModifyPlanner` 接入 `ActiveProcessRegistry`，`backend/pom.xml` 将资源过滤收窄至 `application*.yml`/`application*.properties`。
  - **前端运行中追问排队、Checkpoints 抽屉与 memo 稳定**：新增 `frontend/src/api/checkpoints.ts` 与 `CheckpointDrawer.tsx`（对话输入席上方按需展示最近改动检查点、展开行级 Diff 与二次确认回退）；`ConversationComposerSeat.tsx` 支持运行中继续输入、按回车或点「排队发送」加入待发队列、本轮结束后自动续发（点击停止时自动暂停队列等待确认）；`ConversationThread.tsx` 缓存稳定的 `noChangeByTaskId` 回调对象防止流式每帧击穿 `AiMessageBlock` 的 `React.memo`。
  - **非阻塞本机同步与首页/设置收敛**：`LocalDocumentsBoundary.tsx` 解除全屏阻塞门禁，后台异步同步并仅在同步中/出错/冲突时展示底部轻状态条；`localDocuments.ts` 后续写入成功自动清除历史瞬态错误，消除单次失败永久死锁；`App.tsx` 接入首页传入的 `payload.harness`（含引擎与模型）并在首页启动期按需懒加载会话；`SettingsAiSection.tsx` 移除后端不读取的假设置项（`服务端点`/假`思考强度`/假`上下文上限`）；`Home.tsx` 修正 `prefKey` 并随页面隐藏停示例句定时器；`sceneEditorService.ts` 移除硬编码 `projectId !== 'token'` 门禁。
- 已通过：后端 6 组核心回归（`SourceCheckpointServiceTest`、`SourceEditSessionTest`、`ChatSourceIsolationTest`、`SourceDraftServiceTest`、`SkillWorkflowEndToEndPipelinesTest`、`ChatAskModeTest`）29/29 通过并打包 JAR；前端 `tsc -b && vite build`、`oxlint`（11 个修改文件 0 错误）、6 组定向单测 48/48 通过。
- 未验证边界与部署状态：重启桌面端后的实机端到端交互（多轮真实改动 Diff/回退、运行中排队追问续发与离线启动非阻塞）未执行；Linux 桌面安装（JAR SHA-256 `9d9c80edbd888552b5fc4a44d8aae200d28f71566c1a9ce47836c874b1607a87`、`dist` 4055 个文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 全仓深度体检收敛（后端/前端/桌面端 P0 & P1 集中止血与协议加固）

- 架构收敛目标：完成全仓 18 个后端包、13 个前端 feature 与 Electron 桌面壳的 100% 深度体检，集中修复此前未触及的并发写锁竞态、对象池磁盘泄漏、重启后孤儿任务 `409`、参考片误删引用、跨平台恢复、热池/SSE 协议缺陷、前端工作台自动劫持与重试重复入库、以及桌面端进程树清理/崩溃自恢复/打包漏项。
- 源码已改：
  - **后端数据安全、锁互斥与去保姆化**：`ChatStreamService.openSourceEdit` 在修改模式下持有项目排他写锁（并在 `applySourceEdit` 后释放以便自动出片），提问模式若遇并发写任务则不再触发基线回滚；`CreationAgentSessionStore` 按项目加锁防并发写坏；`ProjectSourceSnapshots` 补齐 `.objects/` 孤立对象 GC（POSIX `unix:nlink <= 1` + 60s 保护窗口）与有界 LRU 哈希缓存，且 `captureVerified` 复走 `capture(root)` + 读回 `source.sha256` 兼顾零额外哈希与测试钩子；`LocalStateStore` 启动时收敛 `local_documents` 孤儿运行态且 `CreationJobs.getActive`/`close()` 持久化中断态并取消活跃子进程；`LocalStateController.put` 解除全局 `synchronized (store)` 锁反转；`ReferenceVideoService.deleteVideo` 改为精确移除单条参考引用（`ResourceRefMapper.deleteByRef`）；`ProjectPurgeService` / `SkillPackageService` 删除树前解只读属性并补查 `workflow_creation_tasks`；`UploadService.asInlineImage` 核验落盘扩展名与文件头魔数；`RenderCheck.failure` 修正虚假自动重跑文案，3 个内置 `SKILL.md` 清理过时首轮必停/截帧上限/自动补轮条款。
  - **后端热池、协议、SSE 与稳定性**：`ChatSseWriter`/`ChatReplyListener` 对提问类工具参数放宽至 32KiB 无截断；`NativeHarnesses` 补齐空闲态屏蔽并清尾帧、Codex/Claude 思考增量解析、数组形态 `tool_result` 与非命令工具参数提取、`toRealPath` 坏软链容错及 `resume = true`；`DshRpcTransport` 改由虚拟读线程 + 有界队列实现真实 `awaitResponse` 超时；`DshSessionPool` 按 `sessionId` 加锁；`backend/dsh-plugin/index.js` 封顶 `attempts` Map；`ChatTurns` 淘汰过期完成项；`CreationController` 改用 30 分钟超时 + 有界异步派发 SSE 防止慢客户端阻塞 Agent 线程；`application.yml` 开启 `server.shutdown: graceful`；`ExecutionOwner` 补齐跨平台回退；`FxPreviewRenderJobs` / `LivePreviewProcess` / `LivePreviewService` / `SemanticIndex` 修复启动关闭竞态、日志句柄泄漏、版本预览匹配与单条 `dim=0` 全局降级。
  - **前端状态、重试与工作台修复**：`useWorkbenchDirectorFlow` 停用自动激活多步工作流与默认劫持主监看舞台，并随页面隐藏暂停轮询；`Conversation` -> `ConversationComposerSeat` -> `EmbeddedComposer` 补传 `selectedEffort`；`useSendMessage.retryLastRound` 对已落库消息改为 `rerun` 杜绝重复入库；`useSessionMessages.loadMessages(force)` 允许中断在途请求防丢刷新；`useSessionCreate` 不再提前标项目已加载、`useSessionLoading` 取 `Math.max(updatedAt)`；`useSessions` 停写 `fm-session-extras:`；`submitSceneModify` 去重替换；`QuestionFormCard` 增加跳过入口、`AiMessageBlock` 补 `!creationRunning` 守卫；`http.ts` 上传补鉴权头/超时/信号清理、`config.ts` 补读流配置、`creationTurnsStore` 及时清理关闭的 `EventSource`、`draftPersistence` 过滤超大 `previewImage` base64；`useFirstContentFrame` 兼容 StrictMode + 缓存封顶、`WorkbenchMonitor` 移出 render 期副作用与补齐依赖、`useLivePreview` 清理 1.5s 定时器、`useWorktreeState` 加 `inFlight` 互斥、`useProjectRender` 隐藏停轮询、`Workbench` 核对加取消锁、`useHarnesses` 失败退避防反复轰炸、`App.tsx` 校验 `fm-nav` 消息来源。
  - **Electron 桌面端与打包部署**：`electron-builder.config.mjs` 补齐 `capabilities` extraResources 并在 `afterPack` 将 `capability-assets` 拷到 asar 外；`deploy-desktop.mjs` 同步 `electron/build/` 全量 `.cjs`/`.js` 产物；`backend.ts` 启用独立进程组与跨平台进程树强杀及异常退出回调；`main.ts` 启用 `sandbox: true`、弹窗管控 `setWindowOpenHandler`、URL 解码容错、收窄调试来源、后端崩溃退避自重启、渲染崩溃自动恢复、`SIGINT`/`SIGTERM` 回收与 `quit-and-install` IPC；`updater.ts` 向渲染端透传下载失败信息。
- 已通过：后端 14 组核心回归（`ChatSourceIsolationTest`、`UploadServiceTest`、`SourceRenderJobsTest`、`DshRpcTransportTest`、`DshSessionPoolTest`、`NativeHarnessesTest`、`ProjectDeletionApiTest`、`ReferenceVideoApiTest`、`ChatAskModeTest`、`TaskRecoveryTest`、`LocalStateControllerTest`、`SemanticIndexTest`、`LivePreviewServiceTest`、`FxPreviewRenderJobsTest`）71/71 通过并打包 JAR；前端 `tsc -b && vite build`、`oxlint`（23 个修改文件 0 错误）、6 组单测 48/48 通过；桌面端 `build-electron.mjs` 编译通过。
- 未验证边界与部署状态：后端全量 `mvn test` 中存在既有历史用例（10 个旧 `RenderCheckTest` 自动重跑断言、2 个旧单线程 `CreationJobs` 队列断言及测试库并发锁竞争 `WorkflowPresetApiTest`）尚未重写；重启桌面端实机多轮验证（进程组清理、崩溃自重启与提问卡跳过）未执行；Linux 桌面安装（JAR SHA-256 `90ebaf3d6f26900e1e0e906d7ebc72a7d15d4f67cf6b2318b905726e87b1a732`、全量 4 个桌面壳 `.cjs` 与 `dist` 4055 个文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 六轮深水区优化：大媒体对象池硬链接快照 + SQLite WAL/等锁 + 热池屏蔽尾帧 + 长对话 memo 渲染与防串态

- 架构收敛目标：解决第六轮深水区前后端排查定位出的 4 处性能与并发隐患——消除 `openDirect` 每轮全字节重拷 `public/` 大媒体与连算 5 遍全盘 SHA-256 的 I/O 浪费、为 SQLite 开启 `WAL` + `busy_timeout` 支撑多项目并发、防止 `DshSessionPool` 空闲期滞后尾帧串台、以及补齐前端长对话 `React.memo` 与跨会话流式 UI 守卫。
- 源码已改：
  - **大媒体对象池快照与去冗余哈希**：`ProjectSourceSnapshots.captureVerified` 消除 3 次冗余全盘 SHA-256；`copyForSnapshot` 对 >1MB 媒体文件先独立拷贝进只读对象池（`.fengmotion/source-snapshots/.objects/`，绝不与工作区共享 inode），随后用 `Files.createLink` 硬链接进快照目录（配合 `(size, mtime)` 哈希缓存实现第 2 轮起百兆媒体毫秒级 0 拷盘）；补充 `SourceEditSessionTest#directBaselineUsesIsolatedObjectStoreForLargeMediaAndRollsBackCleanly`。
  - **SQLite WAL 并发配置与热池屏蔽尾帧**：`application.yml` 为 Hikari 配置 `connection-init-sql: "PRAGMA busy_timeout = 10000;"`，`DatabaseMigration` 在事务外启动期执行 `PRAGMA journal_mode = WAL` 与 `PRAGMA synchronous = NORMAL`；`DshSessionPool.release` 将 `frameSink` 切为静默丢弃，杜绝空闲期滞后 stderr 帧串进下一轮。
  - **长对话流式渲染 memo 优化**：`AiMessageBlock.tsx` 用 `React.memo` 包裹并用 `useMemo` 合并消除重复的 `splitAssistantTurn` / 表单提取 / 叙述清洗 / 文件改动汇总；`ConversationThread.tsx` 抽出 memo 化 `UserBubbleRow` 并稳定 `openWorkbench` / `retrySaveReply` / 非运行态 `livePhase` props，避免流式输出重渲染整条历史对话。
  - **跨会话流式 UI 守卫**：`serverReplyStream.ts` 新增 `isActiveSession` 守卫拦截非活跃会话的页面级 `sinks` 写入；`useWorkbenchSubmit.ts` 接入 `activeSessionRef` 守卫防止切项目/会话后提示串态。
- 已通过：后端 11 组定向回归（`SourceEditSessionTest`、`ProjectSceneSnapshotTest`、`DshSessionPoolTest`、`HarnessApiTest`、`NativeHarnessesTest`、`ActiveProcessRegistryTest`、`ChatAskModeTest`、`ChatSourceIsolationTest`、`SourceDraftServiceTest`、`CreationProgressStoreTest`、`ModuleLayoutTest`）60/60 通过并打包 JAR；前端 `tsc -b`、`oxlint`（4 文件 0 警告 0 错误）、6 组单测（`r4-a-creation-turn`、`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）48/48 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（百兆媒体多轮续话快照速度、多项目并行 SQLite 写库与长对话流式帧率）均未执行；Linux 桌面安装（JAR SHA-256 `f271ebfe30bc64a290ec05dd5c240ef459ba48619837b9ee55132eb1f4e46d7e`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 五轮收口：三引擎并发探测 + 技能包版本戳零冗余拷贝 + 预览隐藏停心跳

- 架构收敛目标：完成第五轮收口的最后 3 项优化——消除 `HarnessService` 串行冷探三引擎导致的启动/首页卡顿与并发重复探测、解决直接工作模式下每轮续话重复整包拷盘和覆写原项目 `skill-guide.md`，以及让隐藏/最小化窗口停止 2 分钟保活心跳以恢复后端预览空闲回收。
- 源码已改：
  - **三引擎并发探测与单飞锁**：`HarnessService.listDescriptors()` 改为 3 路 `CompletableFuture.supplyAsync` 并发探测 DSH / Codex / Claude（守护线程池 + `@PreDestroy` 释放），并为 `HarnessService.probe()` 加单飞锁防止首页并发请求雪崩重复 spawn `dsh`。
  - **技能包版本戳幂等复用与保护原 `skill-guide.md`**：`SkillCatalog.copyInto` 对源包生成轻量元数据版本戳（`.fengmotion/skills/.stamps/<slug>.stamp`，含包 ID、commit、文件数、总字节数与最新 `mtime`），源包未变时直接复用已有目录 0 次拷盘、任一文件变更或异常自动失效重拷；`SkillBrief.install` 区分 `directWorkspace`（`SourceDraftService` 透传 `direct`），直接工作模式下不再覆写项目根目录已有 `skill-guide.md`。补充 `SkillCatalogCopyIntoTest` 幂等复用断言。
  - **实时预览隐藏停心跳**：`useLivePreview.ts` 在 `document.hidden` 时跳过 2 分钟保活心跳，监听 `visibilitychange` 切回前台立即恢复连接。
- 已通过：后端 10 组定向回归（`HarnessApiTest`、`SkillCatalogCopyIntoTest`、`ProjectWorkflowBindingServiceTest`、`SourceDraftServiceTest`、`SkillWorkflowServiceTest`、`NativeHarnessesTest`、`ActiveProcessRegistryTest`、`DshSessionPoolTest`、`CreationProgressStoreTest`、`ModuleLayoutTest`）73/73 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error，1 条 `useLivePreview.ts` 既有非本次改动 `exhaustive-deps` 提示）、6 组单测（`r4-a-creation-turn`、`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）48/48 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（三引擎并发首探耗时、续轮 0 拷贝与最小化窗口空闲回收预览进程）均未执行；Linux 桌面安装（JAR SHA-256 `7625f3480894df8eb55fcfb4b6c79b0e0820b627a6a62ebb49bed86ce594e980`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 四轮收口：Plan 协议级只读权限 + 长任务 SSE 不停推 + 引擎探测长缓存/限窗历史 + 项目页空闲零轮询

- 架构收敛目标：完成第四轮收口排查定位出的最后 4 项实质偏差——让「只提问（Plan）」模式在协议层而非仅事后快照上实现真只读、彻底解决长任务触发快照上限后 SSE 静默停推的隐患、消除每分钟同步冷启探测子进程与无上限会话历史扫描，并清掉项目列表页空闲轮询与 `useUnsavedReplies` 本地存储残留。
- 源码已改：
  - **Plan（只提问）真实协议只读权限**：`NativeHarnesses.runCreationSessionLazy` 新增 `readOnlyPlan` 参数并纳入 `CodexPoolKey` / `ClaudePoolKey` 严格隔离——`readOnlyPlan=true` 时 Claude Code 走 `--permission-mode plan` 并拒绝非提问类工具 `control_request`，Codex 走 `sandbox: "read-only"` + `sandboxPolicy: readOnly` + `collaborationMode: plan`；`ChatStreamService` 按 `asking()` 透传该标志，形成「事前协议只读 + 事后基线回滚」双保险。
  - **长任务 SSE 永不静默停推**：`CreationProgressStore` 内存快照上限提升至 `120_000` 正文 / `160_000` 思考 / `300` 工具调用，且即使触顶仍持续向在线 SSE 订阅者透传最新 delta。
  - **探测细粒度长缓存 + 懒加载限窗历史**：`HarnessProperties.probeCacheMs` 默认延长至 10 分钟（`600_000`），`NativeHarnesses.probe` 改按引擎细粒度加锁避免探测互相阻塞；`ChatStreamService` 接入 `runCreationSessionLazy`（命中原生 `resume` 时 0 次历史扫描），并为 `conversationHistory` 加上最近 20 条 / 单条 4,000 字 / 总计 32,000 字窗口保护。
  - **前端空闲零轮询与去残留本地存储**：`ProjectsHome.tsx` 仅在至少 1 个项目处于运行态时维持 7 秒刷新，全部空闲时停掉定时器；`useUnsavedReplies.ts` 彻底移除 `fm_unsaved_replies_` `localStorage` 读写，只以服务端为唯一事实源。
- 已通过：后端 15 组定向回归（含新增 Plan 只读测试与超限 SSE 持续推流测试）88/88 通过并打包 JAR；前端 `tsc -b`、`oxlint`（2 文件 0 警告 0 错误）、6 组单测（`r4-a-creation-turn`、`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）48/48 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（Claude/Codex Plan 只读实跑、超长创作流、项目页空闲零请求）均未执行；Linux 桌面安装（JAR SHA-256 `0114e9262264677ee905253b8b1269b16e9f3a5a0d4a340c628957ca2936b114`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 三轮深度优化：提问卡不截断 + 零序列化事件流 + 单写者权威消息 ID + 续轮免检索 + 弹性并发池

- 架构收敛目标：修复第三轮定位出的 5 处深层偏差——消除创作链路 1000 字符硬截断劈断 `AskUserQuestion` 交互卡的实锤 Bug、移除前端每 token 全量 `JSON.stringify` 与空闲 8 秒全量轮询、由后端返回权威 `assistantMessageId` 结束前后端双写错位与 `localStorage` 补丁、续轮跳过冗余向量检索并清理遗留正则死代码，以及将 `CreationJobs` 固定 2 线程升级为弹性并发池。
- 源码已改：
  - **结构化提问卡完整保真**：`CreationProgressStore` 对 `AskUserQuestion` / `request_user_input` 类提问工具放宽参数上限至 `32_768`（且不追加破坏 JSON 的 `…`），普通工具仍按 `1_000` 字符防爆截断；补充 `CreationProgressStoreTest` 回归验证。
  - **前端零全量序列化与空闲零轮询**：`creationTurnsStore.ts` 移除 `publish()` 每 token 两次全量 `JSON.stringify`（SSE 增量直接不可变引用发布，列表刷新改用轻量摘要签名）；空闲态停掉 8 秒全量轮询，运行中 SSE 连通时心跳放宽至 3.5 秒；SSE 收到 `done` 立即调用 `notifyCreationJobSignal`（`creationClient.ts`）唤醒 `pollCreationJob` 并拉取终态。
  - **后端单写者权威消息 ID 与工作台去双写**：`CreationSessionAccess` / `CreationSessionBridge` / `ProjectCreationService` / `CreationJobs` 透传服务端落库后的权威 `assistantMessageId` 到 `FilmCreateResult`（`workflowContext.ts`）；`submitFilmCorrection.ts` 与 `sendToServerSteps.ts` 优先消费后端权威消息与完整轨迹（`executedTools`、`thinking`、`thinkingSegments`），拔掉工作台无条件双写 `role: 'assistant'` 与 `fm_unsaved_replies_` `localStorage` 兜底。
  - **续轮零冗余检索 + 清理死代码 + 弹性线程池**：`NativeHarnesses.runCreationSessionLazy` 与 `CreateAgentRunner` 将 `references.resolveCandidates` 改为首轮/回退新会话懒加载，命中原生 `resume` 续轮时 0 次冗余检索、0 字候选注入；删除 `CreateAgentRunner` 50 行停用 `FIRST_ROUND_NOTE`/`missingMustKnow` 正则死代码；柔化 `DirectionContext` 禁止提问硬指令；`CreationJobs` 线程池升级为弹性 `4..8`（队列 32、空闲 60s 回收核心线程）。更新 `NativeHarnessesTest` 与 `SkillFlowN9Test`。
- 已通过：后端 15 组定向回归（`CreationProgressStoreTest`、`SkillFlowN9Test`、`NativeHarnessesTest`、`ActiveProcessRegistryTest`、`DshSessionPoolTest`、`CreationAgentSessionStoreTest`、`ChatAskModeTest`、`ChatSourceIsolationTest`、`SourceDraftServiceTest`、`SkillWorkflowServiceTest`、`ProjectWorkflowBindingServiceTest`、`CreationReferenceServiceTest`、`CreateAgentProgressListenerTest`、`DshLauncherTest`、`ModuleLayoutTest`）86/86 通过并打包 JAR；前端 `tsc -b`、`oxlint`（5 文件 0 警告 0 错误）、6 组单测（`r4-a-creation-turn`、`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）48/48 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（长 `AskUserQuestion` 提问卡在创作链路完整渲染、多项目并发与空闲零轮询）均未执行；Linux 桌面安装（JAR SHA-256 `bd6f6c4cf8426210b394c8921ee0f9d383bef665db4af53d4b9d3754903fcd74`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 二轮深度优化：Claude Code 权限与热池 + 协议级真取消 + 去重轮询/假工作流/模板壳

- 架构收敛目标：逐项修复第二轮挖出的 5 处深层偏差——打通 Claude Code 创作执行权限与常驻热进程池、把「仅打断 Java 线程」的假停止改为三引擎协议级真中断、清除前端重复轮询与多步劫持死代码、停止为普通消息伪造 1 节点「通用创作工作流」刷盘，并清理前后端多余模板拼接与临时文件频繁建删。
- 源码已改：
  - **Claude Code 权限与常驻热池**：`NativeHarnesses` 在创作模式（`creationNetwork=true`）切为 `--permission-mode bypassPermissions` 并允许非提问类 `control_request` 工具执行（保留 `updatedInput`），新增 `claudePool` 与 `codexPool` 共享懒回收与 `@PreDestroy` 关闭。
  - **三引擎协议级真取消**：新增 `ActiveProcessRegistry`，接入 `CreateAgentRunner`、`NativeHarnesses`、`CreationJobs.cancel` 与 `ChatStreamService.stop`；用户点停止后立即下发协议中断（DSH `session/cancel`、Codex `turn/interrupt`、Claude `control_request: interrupt`），宽限期内未收尾则精确关闭子进程并解除管道阻塞；同时通过 `CancelledIOException` 防止 Claude 被主动取消后误触 `--resume` 回退重跑；新增 `ActiveProcessRegistryTest` 并扩充 `NativeHarnessesTest`。
  - **复用流式插件 overlay**：`DshLauncher` 按规范化插件入口路径缓存复用同一份 `.patch.yml`（`deleteOnExit()` 自动清理），不再每次启停反复新建删除临时文件；更新 `DshLauncherTest`。
  - **前端清理重复轮询、假通用工作流、死劫持分支与模板前缀**：`submitFilmCorrection.ts` 移除与 `submitCreation` 回调重复的 `phasePollTimer`；`directorWorkflowDispatch.ts` 移除 `ensureProjectGenericWorkflow` + `flushLocalDocuments()` 与死 `routed: true` 类型；`sendToServerSteps.ts` 与 `useWorkbenchSubmit.ts` 删除不可达的 `dispatched.routed` 劫持分支，并去掉 `useWorkbenchSubmit.ts` 对时间段修改的 `修改目标：...` 模板硬拼；`useWorkbenchDirectorFlow.ts` 收到绑定同步事件仅静默刷新，不再强行抢走用户当前舞台模式；更新 `tests/director-live-first.test.mjs`。
- 已通过：后端 13 组定向回归（`ActiveProcessRegistryTest`、`NativeHarnessesTest`、`DshSessionPoolTest`、`CreationAgentSessionStoreTest`、`ChatAskModeTest`、`ChatSourceIsolationTest`、`SourceDraftServiceTest`、`SkillWorkflowServiceTest`、`ProjectWorkflowBindingServiceTest`、`ModuleLayoutTest`、`AgentGuideTest`、`AgentGuideRuntimeTest`、`DshLauncherTest`）89/89 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error，6 条 `useWorkbenchDirectorFlow.ts` 既有非本次改动 React Compiler 提示）、5 组单测（`director-live-first`、`r5-f3-send-scope`、`question-form-tool`、`assistant-turn`、`send-request`）40/40 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（Claude Code 真机脚本执行/热池复用、创作中点停止真停子进程）均未执行；Linux 桌面安装（JAR SHA-256 `3dcc7ed40127b5648d9b73b2526a150f81797a6da95c32d695fe4452c102fe81`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 架构收敛：项目内直接工作 + 统一提问/修改原生会话 + 瘦身指引去重跑 + 结构化提问工具与热进程池

- 架构收敛目标：逐项收口系统排查出的 6 处同源方向偏移——将「临时 `/tmp` 副本搬家」「聊天与创作会话断层」「正则保姆与静默多轮回灌」「超长官僚 `AGENTS.md`」「输入框 `target_required` 硬锁」「纯文本提问与每轮冷启子进程」全部按 范式一次性重构落地。
- 源码已改：
  - **阶段一（项目内直接工作 + 统一「提问 / 修改」持久会话 + 解除输入框硬锁）**：
    - `SourceEditSession.openDirect`：在真实项目根目录直接工作并保留基线快照安全网；未正常提交（只读违约 / 异常 / 取消）时 `close()` 自动回滚基线快照，超时保稿调用 `keepOnClose()` 原地保留现场。
    - `SourceDraftService` 与 `ChatStreamService`（DSH / Claude Code / Codex）全部统一到真实项目 `cwd` 与同一个 `CreationAgentSessionStore`（`.fengmotion/agent-sessions.json`），彻底修复绑定项目后聊天 `resume` 失效、提问与修改上下文断层的问题；同步更新 `ChatSourceIsolationTest` 与 `ChatAskModeTest`。
    - 前端 `sendPlan.ts`、`useTimelineManifest.ts`、`useReviewOpinionLocate.ts`、`ConversationComposerSeat.tsx` 解除 `continuationScopeMode: target_required` 对输入框的硬锁（局部选区退回纯上下文标签，不再锁死发送）；同步更新 `tests/r5-f3-send-scope.test.mjs`。
  - **阶段二（给模型减负，清理正则保姆、静默回灌与考勤式审计）**：
    - `ProjectDirectoryService` 将项目 `AGENTS.md` 从 ~450 行瘦身至 ~80 行高信噪比核心手册（升至 `v22`），同步更新 `AgentGuideRuntimeTest`。
    - `CreateAgentRunner` 去掉绑定外部技能时的 `FIRST_ROUND_NOTE` 正则强插与 `decisions.md` 检索考勤打卡；`SourceDraftService` 移除 `RequirementChecks` / `RenderCheck` / `FrameAudit` 背着用户的多轮隐藏回灌重跑，并放宽直接工作模式截帧防死循环上限至 16；`library.mjs` 移除警察式 `mtime` 时间戳补登拦截（同步更新 `library-tool.test.mjs`）。
  - **阶段三（结构化提问工具协议 + 常驻热进程会话池）**：
    - 后端 `NativeHarnesses` 捕获 Claude Code `AskUserQuestion` 与 Codex `item/tool/requestUserInput` 原生结构化提问工具并优雅收束本轮；前端 `questionForm.ts`（`isQuestionToolName`、`extractStructuredToolForms`）与 `AiMessageBlock.tsx` 直接把工具调用渲染为一等公民 `<QuestionFormCard>`（向后兼容历史 `<question-form>`，并从普通工具折叠栏隐藏原始 JSON）；新增 `tests/question-form-tool.test.mjs`。
    - 新增 `DshSessionPool`（按会话/目录/模型复用已初始化热 `DshProcess` + `DshSdkSession`，10 分钟空闲自动回收、LRU 淘汰、异常即毁、`@PreDestroy` 统一关闭）并在 `DshSdkSession`/`DshRpcTransport` 补齐协议级 `session/cancel` 通知，接入 `CreateAgentRunner` 与 `ChatStreamService`；`NativeHarnesses` 同步新增 `codex app-server` 长连接热复用池；新增 `DshSessionPoolTest` 并扩充 `NativeHarnessesTest`。
- 已通过：`node --test backend/src/test/library-tool.test.mjs` 1/1；后端 13 组定向回归（`DshSessionPoolTest`、`CreationAgentSessionStoreTest`、`NativeHarnessesTest`、`ChatSourceIsolationTest`、`ChatAskModeTest`、`AgentGuideTest`、`AgentGuideRuntimeTest`、`SkillStepProgressTest`、`SourceDraftServiceTest`、`SkillWorkflowServiceTest`、`SkillFlowN9Test`、`RequirementChecksTest`、`ModuleLayoutTest`）98/98 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error，2 条 `useTimelineManifest.ts` 既有非本次改动警告）、5 组单测（`question-form-tool`、`r5-f3-send-scope`、`director-live-first`、`assistant-turn`、`send-request`）40/40 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实机多轮验证（热进程复用、提问↔修改跨态记忆、原生 `AskUserQuestion` 卡片）均未执行；Linux 桌面安装（JAR SHA-256 `300b6eb9c2a5468f8451016a82509abdbe35795bbad327618921e76d58d9da28`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 切回持久原生会话（DSH / Claude / Codex Resume），解除硬状态机劫持聊天并移除确认横条补丁

- 架构纠偏背景：复盘原生会话模型、`music-mv` 原始 `SKILL.md` 与 FengMotion 创作链路后确认，此前每轮以随机 UUID + 临时 `/tmp` 目录起失忆子进程，再由外部 10 步硬状态机强行劫持聊天消息并叠加独立确认横条，属于对错误前提打补丁。现按 范式回归「持久原生会话 + Agent 自主按 `SKILL.md` 推进 + 单入口自然聊天」。
- 源码已改：
  - **后端（恒定工作区 + 三引擎原生 Resume + 解除自由聊天硬闸门）**：
    - `ProjectSourceSnapshots.createStableWorkspace` & `SourceEditSession.openStable`：为持久会话创作提供项目内固定路径工作区（`.fengmotion/agent-workspace`），既保留原子快照写回与乐观锁保护，又使底层引擎跨轮拥有恒定 `cwd`。
    - 新增 `CreationAgentSessionStore`（`.fengmotion/agent-sessions.json`），按 `(chatSessionId, harness, cwd)` 持久绑定原生会话 ID（切换引擎/对话自动隔离）。
    - `NativeHarnesses` 新增 `runCreationSession`：支持 Codex `thread/resume` 与 Claude Code `--resume`（原会话失效时自动优雅回退新会话并启用回退上下文）；`CreateAgentRunner` 接入 `withPersistentSession`，DSH 通过 `driver.resume(nativeSessionId)` 续接原会话，续接成功时仅发送干净的本轮用户原话（`buildResumedInstruction`），不再重复灌入 `DirectionContext` 假历史和首轮模板。
    - `SourceDraftService` & `SkillStepProgress`：移除自然对话创作对 `requireNoIncompleteWorkflowBypass`（`409 skill_workflow_step_required`）的硬阻断；自然会话模式（`strictStepGate = false`）下不再因未写进度报告或用户授权跳停点而抛 `409 skill_progress_step_skipped`，`integrationInstruction` 改为按原始 `SKILL.md` 自身停点与用户自然协作（工作流画布显式单步模式仍保留严格校验）。
    - 新增 `CreationAgentSessionStoreTest` 并扩充 `NativeHarnessesTest` 覆盖三引擎持久化、稳定 `cwd`、Codex/Claude resume 与自动回退。
  - **前端（移除 `WorkflowConfirmBar` 补丁，解除聊天硬劫持）**：
    - 删除 `WorkflowConfirmBar.tsx`、`workflowConfirmModel.ts`、`workflow-confirm-bar.test.mjs`，清理 `ConversationComposerSeat.tsx` 与 `conversation-composer.css` 的确认条代码与样式。
    - 重构 `directorWorkflowDispatch.ts`：保留技能与工作流绑定同步及通用工作流兜底，彻底停止在聊天入口劫持多步外部技能消息转发至 `POST /skill-workflow/run`；用户发「继续 / 按推荐做 / 改画风 / 你看着办」一律直达同一个持久原生 Agent 会话。同步更新 `tests/director-live-first.test.mjs`。
- 已通过：后端 7 组定向回归（`CreationAgentSessionStoreTest`、`NativeHarnessesTest`、`SkillStepProgressTest`、`SourceDraftServiceTest`、`SkillWorkflowServiceTest`、`CreationReferenceServiceTest`、`ModuleLayoutTest`）47/47 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 警告 0 错误）、3 组单测（`director-live-first`、`assistant-turn`、`send-request`）25/25 与 `vite build` 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实跑多轮原生 `resume` 对话推进 `music-mv` 未执行；Linux 桌面安装（JAR SHA-256 `bcfce6f13025f9acfd3f5b06e4ed05d6c5ed1b57245e09c5731904d6c56d86cf`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 对话页显式步骤确认条、重做失败保留已出成果与续轮检索脱壳

- 实测根因：查 `chat_messages`、`backend.log` 与 `workflow-ledger.json` 定位出 3 个问题：① 步骤处于 `awaiting_confirmation` 时，对话页没有任何「确认并进入下一步」入口，前端 `directorWorkflowDispatch` 只能把用户在输入框发的「继续」当成当前步的重做意见发往 `POST /skill-workflow/run`，导致已完成的第 1 步（`s0-setup`）被反复重跑；② 重做 `awaiting_confirmation` 步骤途中遇 provider 异常（`PI_AI_ERROR`）或中止时，`SkillWorkflowService.recordLocked` 直接把步骤改写为 `failed` 并清空 `artifacts`，抹掉了上一轮已经完成且磁盘完好的成果；③ 续轮对话由 `DirectionContext` 在提示前拼接 `## 本会话此前的方向沟通`，导致 `CreationReferenceService.searchQuery` 没脱掉内层 `## 来源技能步骤运行` 外壳，风格检索词再次被系统模板污染。
- 源码已改：
  - **前端（对话页显式步骤确认条，零正则猜测）**：新增 `WorkflowConfirmBar.tsx` 与 `workflowConfirmModel.ts` 并接入 `ConversationComposerSeat.tsx` 及 `conversation-composer.css`——当绑定多步技能工作流存在 `awaiting_confirmation` 步骤时，输入框上方明确显示「第 N/M 步已出成果，待确认」+「看产物」+「确认并进入第 N+1 步」（调用真实 `POST /skill-workflow/confirm` 并自动以明确指令推进下一步），同时提示直接输入发送为按意见重做本步；新增 `tests/workflow-confirm-bar.test.mjs`。
  - **后端（重做失败不毁前稿 + 续轮检索脱壳）**：`SkillWorkflowLedger` 提取 `artifacts(JsonNode)`；`SkillWorkflowService.recordLocked` 在重做失败/取消时若 `history[0]` 为 `awaiting_confirmation` 且归档产物在磁盘完好，则把本次失败记入 `history` 并恢复 `awaiting_confirmation` 与原产物；`CreationReferenceService.searchQuery` 先剥离 `## 本会话此前的方向沟通` 提取 `## 用户本轮的回答`，再剥离 `## 来源技能步骤运行`；补充 `SkillWorkflowServiceTest` 与 `CreationReferenceServiceTest` 回归断言。
- 已通过：后端 5 组定向回归（`SkillWorkflowServiceTest`、`CreationReferenceServiceTest`、`WorkflowAuxiliaryRetrievalTest`、`SkillWorkflowApiIntegrationTest`、`ModuleLayoutTest`）28/28 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 警告 0 错误）、3 组单测（`workflow-confirm-bar`、`director-live-first`、`assistant-turn`）17/17 与 `vite build` 通过；Playwright 实测 `.cv3-wf-confirm` 在 `dark` / `light` / `tactile` 与 720px 窄屏 0 报错、0 横向溢出并已目视复核 4 张截图。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实点「确认并进入第 2 步」端到端推进未执行；Linux 桌面安装（JAR SHA-256 `0cd95b0543501c0c79e41ae41b17bbd357460d3d199e5fb1b09575563fb8280e`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 修复创作回复 `<question-form>` 被过程偏移劈断，并强化精读 `demo/` 代码与电影感构图规范

- 实测根因：查 `chat_messages`（消息 `0205eff1`）发现正式回复里的两张 `<question-form>` JSON 本身完全完整，但创作过程记录的 `toolCalls.textOffset`（如 `1229`）针对的是中间叙述全文而非最终正式回复，落盘后前端 `splitAssistantTurn` 在下标 `1229`（`"id":"no|te"`）把表单拦腰劈断导致漏出原始 JSON；同时目测最新三张样图确认氛围显著提升，但因模型未读 `lemo:*/demo/` 实际渲染源码且选了远景站桩几何小人构图，人物与前景仍显简陋。
- 源码已改：
  - 后端：`CreationProgressStore.FinishedTrace` 新增 `forFinalReply()` 将落库轨迹的 `textOffset` 归零并保留 `order` 时序，`ProjectCreationService.recordAssistantReplyToSession` 改用归零后的轨迹落盘；`CreationReferenceService` 与 `SkillWorkflowService` 强化精读 `demo/` 实现源码/Shader 与电影感中近景/特写/人物解剖比例约束。
  - 前端：`assistantTurn.ts`（`splitAssistantTurn`）新增 `protectedFormSpans` 与 `clampOutsideForms`，任何切分点落入完整 `<question-form>` / `<ask-question>` 内部时自动吸附到标签前（同时兼容修复已落盘的历史消息）；`assistant-turn.test.mjs` 补充断行回归测试。
- 已通过：后端 5 组定向回归（含新增 `CreateAgentProgressListenerTest.normalizesProcessTraceOffsetsToZeroForFinalReplyPersistence`）28/28 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 警告 0 错误）、2 组单测（`assistant-turn`、`t3-streaming-reasoning`）13/13 与 `vite build` 全部通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实看历史消息修复及新一轮近景出图未执行；Linux 桌面安装（JAR SHA-256 `586eb089842868f8da2849fab78b428f143de3254b5691810a3f8c68f2f07c1b`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 打通跨语言风格库召回、阻断先画后补登、收紧样图审美底线与清理 `LD_LIBRARY_PATH`

- 实测根因：复盘 `11:01` 测试的 80 次工具调用、`retrieval-agent-log.md` 与三张样图发现 4 个问题：① `SemanticIndex` 对所有查询一律用 `0.55` 阈值，导致中文需求与 379 段英文 `capability` 风格库在 `text-embedding-v3` 下余弦分落在 `0.43–0.53` 被全部过滤；② 模型先画完 `a-neon`/`c-oneline`，10 分钟后才补跑 `library.mjs read` + `use` 应付登记，且只读文字没读源码；③ `s0-setup` 空转 14 分 43 秒、50+ 轮微调裸 2D Canvas 仍产出悬空保龄球剪影与翻车一笔画；④ `DshLauncher` 子进程继承冲突的 `LD_LIBRARY_PATH` 导致反复用 `env -u LD_LIBRARY_PATH` 绕开 `ffmpeg` 报错。
- 源码已改：
  - `SemanticIndex`：新增跨语言阈值 `MIN_CROSS_LINGUAL_SCORE = 0.43`（`minScoreFor` 仅在查询与文档跨语种时启用，同语种严格保持 `0.55`），配合 `selectBalanced` 让英文 `capability` 稳定进入首轮候选。
  - `library.mjs`：`use` 校验首次 `read` 时间不得晚于目标文件修改时间（允许 2 秒内同拍 `read --out`），阻断「先画完再事后补读补登」。
  - `CreationReferenceService` & `SkillWorkflowService`：补充双语检索与 `--path` 精读源码要求，开放 WebGL/Three.js/Shader/高精细分层矢量代码绘制，将方向样图打磨预算收紧至每张 2–3 轮并明确视觉底线（禁悬空保龄球剪影、等宽火柴盒楼群、凌乱一笔画）与禁止写入本机绝对路径。
  - `DshLauncher`：启动子进程前移除冲突的 `LD_LIBRARY_PATH`。
- 已通过：`node --test backend/src/test/library-tool.test.mjs` 1/1（含事后补登拦截断言）；后端 9 组定向回归（含 `SemanticIndexBalanceTest` 跨语言阈值断言）51/51 与 `mvn package` 通过。
- 未验证边界与部署状态：后端全量 `mvn test` 与重启桌面端实跑新一轮多步 `music-mv` 端到端出图未执行；Linux 桌面安装 JAR（SHA-256 `25c01737bcb2dc039d325973f6340159087932c05a3986fd8a998e394a49e29a`）已零删除备份同步并核对一致（本次无前端改动），重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 修复多步工作流风格库检索污染、按类保底召回与对话页拖拽/并发上传 `.lrc`

- 实测根因：查 `backend.log`、`semantic_index` 与 `chat_messages` 定位出两处问题：① `CreationReferenceService.searchQuery` 未剥离 `## 来源技能步骤运行` 包装导致检索词被系统模板污染，加上全局 top-6 无分桶、无 `native-page` 过滤且 `ImportedSkillCorpus` 600K 全局预算截断后面技能，导致 379 段视觉风格 `capability` 与动效规范一条未进上下文，模型跳过查库直接手写简陋几何图形；② 对话页输入框缺少 `onDrop`/`onPaste` 监听、大音频上传期间锁死 `+` 入口且 `.lrc` 私有 MIME（如 `application/x-lrc`）未在 `sendRequest.ts` 放行，导致 `.lrc` 歌词未成功挂入附件。
- 源码已改：
  - 后端：`SemanticIndex` 新增 `selectBalanced` 按 `(kind, id)` 去重并在多来源检索时做按类保底配额；`CreationReferenceService` 剥离 `## 来源技能步骤运行` 外壳提取用户真实需求、默认查 `["capability","skill","technique"]`（top-9）、在 `native-page` 项目中剔除不兼容的 `@fengmotion/kit` React 卡片并强化出样图/写画面前必先 `library.mjs search/read` 的视觉检索规范；`SkillWorkflowService.instructionOf` 补入通用视觉先查库边界；`ImportedSkillCorpus` 将总预算提至 1.2M 并按启用技能均分保底。
  - 前端：`ConversationComposerSeat.tsx` 与 `conversation-composer.css` 补齐 `onDragOver`/`onDragLeave`/`onDrop`/`onPaste` 与三主题 `.cv3-dropmask` 遮罩，解除上传中锁死 `+` 入口并明确标注「歌词 / 字幕」附件标签；`sendRequest.ts` 按扩展名放行 `.lrc`/`.srt`/`.md`/`.txt` 全部非可执行 MIME。
- 已通过：后端 9 组定向回归（含新增 `SemanticIndexBalanceTest` 及 `CreationReferenceServiceTest` 多步脱壳与 `native-page` 过滤断言）50/50 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 警告 0 错误）、2 组单测（`send-request`、`t3-streaming-reasoning`）15/15 与 `vite build` 通过；Playwright 实测 `.cv3-dropmask` 三主题 + 720px 窄屏 0 报错、0 溢出并目视复核。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端实跑多步 `music-mv` 风格查库及拖拽 `.lrc` 端到端链路未执行；Linux 桌面安装（JAR SHA-256 `767f5012b550bd3683937582c580a7d36a5b330c37fd064dc9305aef6baf3f9b`、`dist` 4055 文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-03 · 升级流式思考块、逐行平滑渲染、创作进度 SSE 与过程轨迹落库

- 目标与背景：对比本机 与 FengMotion 流式渲染实现后，定位出 4 个体验差距：① 创作/多步工作流进度走 2 秒 HTTP 轮询导致思考与正文成块跳出；② 思考段硬塞进 `TaskList` 纯文本单行 `StepRow` 一步砸出全部内容；③ 正文 `<p>` 换行不拆行无法逐行淡入、`<question-form>` 误触整篇回退且 600ms 停流切整篇会重建 DOM；④ 创作/工作流完成后思考与工具轨迹未持久化到助手消息。
- 源码已改：
  - **后端（SSE 实时流 + 过程轨迹落库）**：
    - `CreationProgressStore` 新增按 `(projectId, sessionId)` 的 SSE 订阅分发（`snapshot` / `text` / `thinking` / `tool_call` / `tool_result` / `done`）与 `finishedTraces` LRU 缓存；`CreationController` 新增 `GET /api/projects/{projectId}/workflow/creation-progress/stream?sessionId=...`（`SseEmitter`）。
    - `ChatMessageMapper`、`ChatMessageRepository`、`SqliteChatMessageRepository` 新增 `updateProcess(id, toolCalls, reasoning, reasoningSegments)`；`CreationSessionAccess`、`CreationSessionBridge`、`ProjectCreationService` 在创作回复落库后把本轮思考与工具轨迹写回助手消息。
  - **前端（T3 风格流式思考块 + 逐行平滑释放 + SSE 接入 + 完成态即刻保留）**：
    - 新增 `AnimatedHeight.tsx`（`ResizeObserver` + 双 `rAF` 180ms 平滑高度过渡）、`useSmoothStreamText.ts`（28ms 自适应换行/标点对齐释放器，保 UTF-16 代理对完整）、`StreamingReasoningBlock.tsx` 与 `reasoning-block.css`（克制标题扫光、限高自动贴底滚底 `followLive`、顶部渐隐遮罩与可折叠首行摘要，适配 `dark`/`light`/`tactile` 三主题）。
    - `markdownBlocks.ts` 移除 `<[A-Za-z!?/]` 误触发整篇回退；`MarkdownText.tsx` 与 `markdown.css` 对多行 `<p>` 按 `<br>` 拆为 `.md-line` 并用 `@starting-style` 逐行柔和淡入，流式与静置保持同构切块消除重建闪动；`StreamedText.tsx` 接入 `useSmoothStreamText` + `AnimatedHeight`；`AiMessageBlock.tsx` 切换至 `StreamingReasoningBlock`；`creationTurnsStore.ts` 接入 `EventSource` SSE（异常自动退回轮询）；`roundRestoreRules.ts`、`sendSupport.ts`、`sendToServerSteps.ts` 在创作完成追加回复时直接回填 `executedTools` / `thinking` / `thinkingSegments`。
- 已通过：后端 6 组定向回归（`CreateAgentProgressListenerTest`、`CreationPhaseTest`、`ChatTurnRenderTest`、`ProjectDraftCreationTest`、`SkillWorkflowServiceTest`、`ModuleLayoutTest`）31/31 通过并打包 JAR；前端 `tsc -b`、`oxlint`（12 文件 0 警告 0 错误）、4 组单测（`markdown-stream`、`s1-coalesced-text`、`r4-a-creation-turn`、新增 `t3-streaming-reasoning`）27/27 与 `vite build` 全部通过；Playwright 真浏览器实测验证 `dark`/`light`/`tactile`（1280×900）与 720px 窄屏 0 控制台报错、0 横向溢出、逐拍增长（`0→62→127→…→490`）、自动贴底与顶部渐隐遮罩，并目视核对全部 4 张截图（首轮目视抓出并当场修复了 `ThinkingIcon` 缺描边规则问题）。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端端到端实跑实时任务未执行；Linux 桌面安装（JAR SHA-256 `a007ec4458939ef67c87da806a4da3028ca3e37697e7b25142ee6e241b47f118`、`dist` 4055 个文件）已零删除备份同步并全量核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-02 · 打通 `.lrc` 歌词全链路、修正歌曲 ASR 误判，并恢复创作/工作流实时思考与工具调用渲染

- 目标与背景：解决用户实测 `music-mv` 时遇到的两个体验短板：① 带伴奏歌曲被内置口播 VAD 误判为「基本没有人声（纯音乐）」，模型缺歌词只能画频谱图猜测，且排查系统缺库 `ffmpeg` 耗时；② 创作/多步工作流任务吞掉了思考段与工具调用过程，且所有 `bash` 脚本都卡在「正在读需求」阶段文案。
- 源码已改：
  - **轻量 `.lrc` 歌词全链路 + 音频元数据 + `ffmpeg` 注入**：
    - 后端：`UploadService` 与 `UploadReferences` 放行 `.lrc` 歌词；`CaptionFiles` 新增 `parseLrc`（支持标准 `[mm:ss.xx]`、多时间戳复用、`[offset:]`、同时间戳双语合并、GB18030/UTF-8 解码以及增强逐字 `<mm:ss.xx>`）与 `writeRootLyrics`，在 `nativePage` 技能工作流下自动同步根目录 `lyrics.srt`（含增强逐字 `lyrics-words.json`）；同轮附带 `.srt/.lrc` 时 `ResourceContextBuilder` 跳过冗余音频口播 ASR；`ThumbnailService` 读取音频 `TITLE`/`ARTIST`/`ALBUM` 标签进 `resources-in-use.md`；`SpeechBrief` 修正音频 `no_speech` 文案不再误报「纯音乐」；`DshLauncher` 将桌面附带 `ffmpeg` 目录前置到子进程 `PATH` 并设 `FFMPEG`。
    - 前端：`sendRequest.ts`、`homeAutoSend.ts`、`useSendMessage.ts`、`useWorkbenchUploads.ts`、`DirectorStagePanel.tsx` 与 `SourceSkillWorkflowEditor.tsx` 全面放行 `.lrc` 上传、选择器与 `information` 用途推导。
  - **创作/工作流实时思考与工具调用渲染 + 阶段修正**：
    - 后端：`CreationProgressStore` 扩展 `toolCalls`、`reasoningSegments`、`activeActivity`、`activeToolName`、`activeToolArgs`；`CreateAgentRunner.ProgressListener` 实时转发思考段、工具调用与完成状态，并将一般 `bash` 命令映射为 `working`（`render_frames.mjs --times` / `contact_sheet.py` / `video_rhythm.py` 映射为 `checking`），不再一直停在 `analyzing`。
    - 前端：`workflowContext.ts`、`creationTurnsStore.ts`、`creationTurn.ts`、`useCreationTurns.ts`、`ConversationThread.tsx`、`RightPanelThread.tsx` 与 `AiMessageBlock.tsx` 将实时 `executedTools`、`thinkingSegments` 与活跃工具阶段接入现有 `TaskList` / `WebSearchTrace` / `LiveRunStatus`，与普通对话保持同一套渲染。
- 已通过：后端 8 组定向回归（`CaptionFilesTest`、`UploadServiceTest`、`UploadReferencesTest`、`CreationPhaseTest`、`CreateAgentProgressListenerTest`、`SourceDraftUploadTest`、`SkillWorkflowEndToEndPipelinesTest`、`ModuleLayoutTest`）43/43 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error）、5 组定向单测（`send-request`、`r4-a-creation-turn`、`director-live-first`、`j1-upload-purpose`、`h3-creation-queue-frame`）38/38 与 `vite build` 全部通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测、浏览器真机运行态视觉截图与重启桌面端实跑 `.lrc` + 实时工具过程未执行；Linux 桌面安装（JAR SHA-256 `257ad30cbe8868feacf518d497f775b08625a8af24865afb74691622c1097eb6`、`dist` 4055 文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-02 · 修复发送消息同步工作流时误报「项目仍有制作、出片或预览占用」（409 `project_busy`）

- 实测根因：只读核对 SQLite `local_documents` 确认并无卡死的 `creation-request`/`source-render-request`/`workbench-job`，根因在于 `POST /api/projects/{projectId}/workflow-binding/by-skill`（`ProjectWorkflowBindingService.syncBySkill`）误用了 `operations.acquireIdleConfiguration(projectId)`——该方法只要存在任意 `operations.participate(projectId)` 租约（包括工作台开着实时预览 `LivePreviewService` 或并发 GET 轮询）就会直接抛出 `409 project_busy`。
- 源码已改：
  - 后端：`ProjectWorkflowBindingService.syncBySkill` 改为先在只读 `participate` 下做幂等检查（目标绑定与当前一致或已解绑则直接返回、不抢写锁），确实需要写入/删除绑定文件时仅使用 `operations.acquire(projectId)` + `requireIdle(projectId)`，只拦截真正正在运行的创作/出片/工作台任务，不再与实时预览和并发 GET 冲突；`ProjectWorkflowBindingServiceTest` 补充 `participate` 租约下正常绑定/复用/解绑以及真实独占锁冲突仍报 `409 project_busy` 的回归断言。
  - 前端：`directorWorkflowDispatch.ts` 调用 `syncBySkill` 前先查 `getBinding(projectId)`，目标已一致时直接复用跳过写请求；更新 `tests/director-live-first.test.mjs`。
- 已通过：后端 4 组定向回归（`ProjectWorkflowBindingServiceTest`、`ProjectWorkflowBindingControllerTest`、`SkillWorkflowServiceTest`、`ModuleLayoutTest`）36/36 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 warning / 0 error）、`tests/director-live-first.test.mjs` 7/7 与 `vite build` 全部通过。
- 未验证边界与部署状态：后端全量 `mvn test`、前端全量历史单测与重启桌面端后实际发送消息验证均未执行；Linux 桌面安装（JAR SHA-256 `ca33cdbdfd948e29353c3c5cb7064fbd4d5df91a36d3b9204d8edec7a0dca36a`、`dist` 4055 个文件）已零删除备份同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-02 · 清除硬编码并统一「选技能即绑对应工作流，未选技能即绑通用工作流」

- 审计与目标对齐：逐行审核上一版路由后清除了全部残留硬编码（前端正则猜确认短句、前端硬拼指令与假 AI 回复分支、后端 `SkillWorkflowService` 按 `listen`/`full-film`/`mv-r1.mp4` 硬匹配分支），并修复了未选技能时 `'inherit'` 漏判、切回自动/不用技能不解绑以及内置技能未绑定的问题。
- 源码已改：
  - 后端：`ProjectWorkflowBindingService` 与 `ProjectWorkflowBindingController` 新增 `POST /api/projects/{projectId}/workflow-binding/by-skill`（`syncBySkill`）——传任意已启用技能 ID（含外部多步技能与内置技能）即幂等绑定对应同源工作流，传 `null`/`auto`/`none` 则解绑技能工作流切回通用工作流；删除 `SkillWorkflowService.instructionOf` 中按步骤名硬匹配的特定分支。
  - 前端：`api/projectWorkflowBindings.ts` 接入 `syncProjectWorkflowBySkill`；重写 `directorWorkflowDispatch.ts`（删除所有正则与硬拼指令，新增 `ensureProjectGenericWorkflow` 自动为未选技能的项目绑定 Prompt-First `general` 通用创作工作流，显式选技能即同步绑定/切换对应工作流，有步骤台账则原样提交用户原话交由 AI 执行，无步骤台账则带绑定工作流上下文交由 `submitCreation` 执行）；`sendToServerSteps.ts`、`useWorkbenchSubmit.ts` 与 `useWorkbenchDirectorFlow.ts` 清除假回复与 `'inherit'` 漏判。
- 已通过：后端 6 组定向测试（`ProjectWorkflowBindingServiceTest` 含新增 `syncBySkill` 切换与解绑断言、`ProjectWorkflowBindingControllerTest`、`SkillWorkflowServiceTest`、`SkillWorkflowApiIntegrationTest`、`SkillWorkflowEndToEndPipelinesTest`、`ModuleLayoutTest`）42/42 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error）、`tests/director-live-first.test.mjs` 7/7 与 `vite build` 全部通过。
- 未验证边界与部署状态：前端其余历史单测全量复跑、后端全量 `mvn test` 及重启桌面端后实测「选技能↔切回通用工作流」全流程均未执行；Linux 桌面安装（JAR + `dist` 4055 个文件）已同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-02 · 修复多步工作流在对话页落入硬编码提示并中断等待的缺陷

- 实测根因：实测截图与 `backend.log` 确认，对话页路由到 `POST /skill-workflow/run` 后后台第 1 步（`s0-setup`）已正常执行，但 `SkillWorkflowService.RunRequest` 未透传 `sessionId`/`userMessageId` 导致作业与聊天气泡失联，且前端 `sendToServerSteps.ts`/`useWorkbenchSubmit.ts` 把本地提示语直接写入对话充当最终 AI 回复并立即返回，未轮询真实任务流与 AI 真实回复。
- 源码已改：
  - 后端：`SkillWorkflowService.RunRequest` 新增可选 `sessionId`、`userMessageId` 并传入 `CreateRequest`，将多步步骤作业实时流与真实 AI 回复绑定回当前会话消息。
  - 前端：`creationClient.ts` 抽出无 30 分钟硬截断的 `pollCreationJob`；`api/skillWorkflow.ts` 与 `directorWorkflowDispatch.ts` 透传 `sessionId`/`userMessageId` 并返回 `activeRequestId`；`sendToServerSteps.ts` 与 `useWorkbenchSubmit.ts` 彻底移除硬编码假回复，启动步骤作业后立即接入 `creationTurnsStore` 实时流与 `pollCreationJob`，等真实 Agent 回复（含提问卡 `<question-form>`）落地后再同步刷新导演舞台。
- 已通过：后端 4 组定向回归（`SkillWorkflowServiceTest` 含新增透传测试、`SkillWorkflowApiIntegrationTest`、`SkillWorkflowEndToEndPipelinesTest`、`ModuleLayoutTest`）23/23 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 warning / 0 error）、`director-live-first.test.mjs` 7/7 与 `vite build` 全部通过。
- 未验证边界与部署状态：前端全量 557 项测试、后端全量 `mvn test` 与重启桌面端实测完整聊天流未执行；Linux 桌面安装（JAR + `dist` 4055 个文件）已同步并核对 SHA-256，重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-01 · 彻底走真多步工作流引擎（堵死单轮跳步通道、保留分幕中间成果、统一自动路由）

- 根因与方向纠偏：已回退上一轮硬编码的 `FrameAudit` 像素差/单镜秒数质检（`243bf63`）。对照 4:10 MV 项目实测目录与 `music-mv` 原始技能定义确认，真正把片子做废的原因在于工作流本身：① 对话页与工作台左栏选用多步外部技能后未走 `SkillWorkflowService` 步骤引擎，10 步 + 6 个确认点被压成单轮 24 分钟直跳 `s7-review: ready`（`styles/` 空、`character-sheet.png`/`sketches/`/`storyboard.png`/`review/` 全部缺失）；② `AGENTS.md` 中的「用户确认需求后同一轮做到出片」与「不跑技能自带检查脚本」主动破坏了多步技能流程；③ `SkillStepProgress` 未校验跳步；④ `SkillWorkflowService` 在 `working` / `awaiting_user` 中间态清空了 `artifacts`，导致长片无法分幕预览推进。
- 源码已改：
  - **后端强制多步闸门与分幕支持**：
    - `SkillStepProgress` 新增跨步校验：对照 `previous-progress.json` 严禁跳过任何未确认的 `checkpoint` 步骤（越界直接 `409 skill_progress_step_skipped`）。
    - `SkillWorkflowService` 新增 `requireNoIncompleteWorkflowBypass` 并接入 `SourceDraftService`：项目已启动多步工作流且仍有未完成步骤时，拒绝绕过步骤引擎直接发起整片自由生成（保留局部框选与全步完成后的自由精修）。
    - `SkillStepProgressReport` 与 `SkillWorkflowService` 在 `working` / `awaiting_user` 中间态归档并保留已产出成果（如 `song.md`、第一幕试片与实时工程），不再清空 `artifacts`；步骤指令明确优先级高于 `AGENTS.md` 通用单轮规则，为听歌步补充缺歌词必停确认、为长片整片步提供分幕/分段递进制作与实时预览指引。
    - `ProjectDirectoryService`（`agent-guide:v21`）移除对多步外部技能的「同一轮做到出片」覆盖，明确多步技能逐关拍板且原生多步技能正常执行自身 `render_frames.mjs`/`contact_sheet.py`/`video_rhythm.py` 脚本。
  - **前端统一自动激活与多步路由**：
    - 新增 `directorWorkflowDispatch.ts`（`dispatchToMultiStepWorkflow` + `isWorkflowApprovalText`）并接入 `sendToServerSteps.ts`（对话页/首页自动发送）与 `useWorkbenchSubmit.ts`（工作台左栏）：选中可执行的多步外部视频技能后自动激活并按当前步骤推进（确认短句自动确认并进入下一步、修改意见重做当前确认点、不劫持局部框选与已完成流程）。
    - `useWorkbenchDirectorFlow.ts` 命中就绪多步候选技能时自动激活步骤轨道，并监听 `fm:skill-workflow-updated` 即时切回导演舞台；`DirectorStagePanel.tsx` 在分幕 `needs_input` 中间态有实时画面时直接提供「看实时画面」与「继续第 N 步」。
- 已通过：后端 9 组定向回归（`SkillStepProgressTest`、`SkillWorkflowServiceTest`、`SkillWorkflowApiIntegrationTest`、`SkillWorkflowEndToEndPipelinesTest`、`ProjectWorkflowBindingServiceTest`、`SourceDraftServiceTest`、`AgentGuideRuntimeTest`、`AgentGuideTest`、`ModuleLayoutTest`）73/73 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error）、全量单测 557/557（含新增多步自动激活/路由/分幕按钮断言）与 `vite build` 全部通过。
- 未验证边界与部署状态：后端全量 `mvn test`、重启桌面端用真实多步技能从 `s0` 逐关走完到分幕实时预览、Windows/macOS 均未执行；已通过零删除备份同步更新 Linux 桌面安装（JAR SHA-256 `ff409098e559de9f6dda94b4eb684bdac11719c334c69733cf486c458742c7f7`、`dist` 4055 个文件逐文件哈希一致），用户重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-01 · 打通 Live-First 实时预览与工作台导演分步审看体验

- 实测复盘根因：`Call You Tonight` 全流程实测显示 15:31–15:55（24 分钟）Agent 闷头跑完所有步骤未经视觉审核，紧接着 15:56–16:26（29 分 50 秒）在用户一眼未看前自动离线硬渲 4:10 167 MB MP4；根源在于工作台 `liveEligible` 与 `MonitorVisual` 锁死必须先有 `v1` MP4 才能开实时预览、对话/工作台默认走自动硬渲、以及多步技能工作流（`music-mv` 10 步）与工作台割裂；另发现拖动大视频 Range 断连触发 `ApiExceptionHandler` 刷屏 `ERROR`。
- 源码已改：
  - **Live-First 实时优先（打破 `v1` MP4 死锁）**：`Workbench.tsx`、`MonitorVisual.tsx` 与 `WorkbenchTopBar.tsx` 解锁无成片态实时工程预览——只要 `filmProject?.ready`（代码写完即就绪），0 等待直接挂载 `LiveStage` 实时播放、拖动、暂停框选局部修改并热刷新；顶栏无成片态显示「实时草稿」并开放画面工具与「导出 MP4」主按钮；工作台实时模式与对话页 `sendToServerSteps.ts` 默认走 `outputMode: 'draft'`，满意后由用户显式点「导出 MP4」再跑离线渲染。
  - **多步技能融入工作台（导演阶段条 + 主舞台审看拍板）**：后端 `ProjectWorkflowBindingService`、`SkillWorkflowService` 与 `SkillWorkflowController` 新增只读候选探测 `GET /skill-workflow/candidate` 与一键同源激活 `POST /skill-workflow/activate`（与工作流画布共用 `.fengmotion/workflow-binding.json` 与 `LocalStateStore` 工作流文档）；前端新增 `useWorkbenchDirectorFlow.ts`、`DirectorStepBar.tsx`（单行 38px 轨道 + 确认点菱形标 +「步骤审看 | 实时画面」切换）、`DirectorStagePanel.tsx`（全画幅大图/视频/音频/文档审看 + 多图缩略胶片条 + 底部固定「满意，进入下一步 / 不满意，提意见重做 / 附素材运行 / 跳过可选步」拍板栏）及 `workbench-director.css`。
  - **后端草稿样张与流断连清理**：`SourceDraftService` 与 `ProjectCreationService` 在非步骤 `draftOnly` 模式下同样收集并持久化方向样张 `sketches`；`ApiExceptionHandler` 对 `AsyncRequestNotUsableException` / 客户端 Range 断连降级为 `debug` 不再刷 `ERROR` 栈。
- 已通过：后端 8 组定向回归（`ProjectWorkflowBindingServiceTest`、`SkillWorkflowServiceTest`、`SkillWorkflowApiIntegrationTest`、`SkillWorkflowEndToEndPipelinesTest`、`AskRoundEndingTest`、`SourceDraftServiceTest`、`CreationProgressFramesTest`、`ModuleLayoutTest`）59/59 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error）、`vite build`、全量单测 554/554（含新增 `director-live-first.test.mjs`）通过；`impeccable detect --json` 0 条告警；Playwright 隔离样式三主题（`dark`/`light` 含展开修改意见/`tactile`）+ `720px` 窄窗截图 0 `pageerror`、0 横向溢出并已目视核对。
- 未验证边界与部署状态：后端全量 `mvn test`、重启桌面端后用真实多步技能从 0 走到实时预览并导出 MP4、Windows/macOS 均未执行；已通过零删除备份同步更新 Linux 桌面安装（JAR SHA-256 `44515c10904bf422a1ea3812f7bfcfd189a0e69e6c624add97875035e35a95d5`、`dist` 4055 个文件逐文件哈希一致），用户重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-01 · 制作过程优化：去 20 分钟硬超时、实时过程画廊与外部技能全路径保稿

- 根因定位：实测 `music-mv` 创作日志暴露三处体验与可靠性缺陷：① 后端 `agent-timeout-seconds: 1200`（20 分钟）与前端 `CREATE_TIMEOUT_MS`（25 分钟）会在 Agent 活跃创作与多轮自检中途强切；② `CreationProgressFrames` 硬编码只扫 `qa/passes/<数字>/frame-<数字>.png`，导致外部技能生成的 `character-sheet.png`、`sketches/01.png`～`06.png` 无法显示，工作台右侧干等 20 分钟一片灰；③ `SourceDraftService` 仅在 10 步画布模式启用 `SkillWorkspaceFiles`，普通对话页与超时保稿 `keepDraft()` 均漏写回外部技能工作目录，导致 20 分钟写出的 `mv/` 与样图随临时副本清空。
- 源码已改：
  - **去掉 20 分钟硬超时**：`application.yml` 默认 `agent-timeout-seconds: 0`（不限单轮总时长，仍支持 `FENGMOTION_AGENT_TIMEOUT` 显式正数配置与随时手动「停止」）；`DshTurnReader`、`DshSdkSession`、`NativeHarnesses`、`CreateAgentRunner` 与 `AgentFailure` 全面支持无总时长上限（保留初始化握手安全超时与线程中断响应）；前端 `workflowContext.ts` 置 `CREATE_TIMEOUT_MS = 0`。
  - **实时过程画面与样图画廊**：后端 `CreationProgressFrames` 保留原有 `qa/passes/NN/frame-*.png` 规则并扩展白名单扫描 `sketches/`、`mv/`、`previews/`、`renders/`、`covers/`、`out/`、`evidence/` 与根目录角色表/联系表/分镜图/预览图（严防符号链接与越界），新增中文 `label`、安全内存 `key` 与最近 12 张画廊 `recent()`；`CreationJobs.Job` 新增 `progressFrames`，`GET /progress-frame` 新增可选 `?frame=<key>`；前端 `useActiveCreation`、`MonitorStageEmpty`、`WorkbenchMonitor`、`MonitorVisual` 与 `workbench-studio.css` 升级为默认跟随最新样图、多图时底部展示可点选切换的过程胶片条。
  - **外部技能全路径持久化与超时保稿**：`SkillWorkspaceFiles` 新增 `hasManagedFiles()` / `hasChanges()`；`SourceDraftService` 将外部技能判定提前，在对话页外部技能与已有外部技能工程同样启用 `SkillWorkspaceFiles` 跨轮同步、首轮提问不丢上传音频，并在 `keepDraft()` 同时保留源码、笔记与外部技能目录（即使未改 `src/`）。
- 已通过：后端 8 组定向回归（`CreationProgressFramesTest`、`SourceDraftServiceTest`、`SourceDraftUploadTest`、`AgentFailureN9Test`、`CreationJobsTest`、`CreationJobsQueueTest`、`SkillWorkflowEndToEndPipelinesTest`、`ModuleLayoutTest`）40/40 通过并打包 JAR；前端 `tsc -b`、`oxlint`（0 error）、`vite build`、全量单测 550/550 通过；Playwright 隔离样式核对（`dark`/`light`/`tactile` + `720px` 窄窗及点击切换交互）0 `pageerror`、0 横向溢出并已目视核对。
- 未验证边界与部署状态：后端全量 `mvn test`、重启桌面端实跑多轮真实大模型创作及 Windows/macOS 未执行；已通过零删除备份同步更新 Linux 桌面安装（JAR SHA-256 `9460f7ee00d614585f751553fb70ff5d044643fb9a9ea7c06149aae89d794664`、`dist` 4055 个文件逐文件哈希一致），用户重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-01 · 补齐 FLAC / OGG / AAC 音频全链路上传支持

- 根因定位：用户上传 30.88 MB 无损 FLAC 音频（`fLaC` 文件头）时，后端 `UploadService.extensionFor` 未映射 `audio/flac` 导致落盘为无后缀文件，同时前端附件白名单与后端 `UploadReferences` 均只支持 MP3/WAV/M4A。
- 源码已改：
  - 后端：`UploadService` 扩充白名单与 `resolvedExtension`/`extensionFor`，支持 `.flac`/`.ogg`/`.aac`（含浏览器上报 `application/octet-stream` 时按安全音频扩展名兜底）及 `audio/mp3`、`text/markdown` MIME 映射；`UploadReferences` 新增 `flac`/`ogg`/`aac` 类型登记与魔数校验（`fLaC`、`OggS`、ADTS/ADIF/`ftyp`）；`SkillWorkflowEndToEndPipelinesTest` 补充 FLAC 上传持久落盘断言。
  - 前端：`sendRequest.ts` 在 `FILM_UPLOAD_MIME`、`SUPPORTED_UPLOAD_EXT` 与 `uploadPurposeOf` 补齐 `flac`/`ogg`/`aac`；`useWorkbenchUploads.ts` 复用 `isSupportedUploadAttachment`；同步更新对话、首页自动发送、工作台与来源技能编辑器的不支持格式提示文案。
- 已通过：后端定向 5 组测试（`UploadServiceTest`、`UploadReferencesTest`、`SkillWorkflowEndToEndPipelinesTest`、`SourceDraftUploadTest`、`ModuleLayoutTest`）30/30 通过并打包 `fengmotion-server-0.1.3.jar`；前端 `tsc -b`、`oxlint`（0 error）、`vite build`、全量前端单测 549/549 通过。
- 未验证边界与部署状态：后端全量 `mvn test`、真实重启桌面进程后实传 FLAC 音频及 Windows/macOS 未执行；已通过零删除备份同步更新 Linux 桌面安装（JAR SHA-256 `d0460570360f6e4c5f4b6b315d6986141615fc980368a1761485215080e11ec6`、`dist` 4055 个文件逐文件哈希一致），用户重启桌面应用后生效；未推送远端、未公开发布。

### 2026-12-01 · 修复对话页输入框「+」附件未接线与音频/字幕格式兜底

- 根因定位：实测后台日志显示对话页发送消息时 `attachments_json=null` 且无上传请求。排查确认 `ConversationComposerSeat.tsx` 未向 `EmbeddedComposer` 传入 `addMenu`，点击输入框左下「+」触发的是官方 Shadow DOM 假按钮（弹系统文件框但不向包装层回传文件）。
- 源码已改：`ConversationComposerSeat.tsx` 为 `EmbeddedComposer` 接入 `addMenu`（上传音频/视频/图片/字幕、上传图片、清空附件），直连 `fileRef`/`imageRef` → `useComposerFiles` → `/api/uploads`；`sendRequest.ts` 新增 `isSupportedUploadAttachment` 并在 `useSendMessage.ts`、`homeAutoSend.ts`、`SourceSkillWorkflowEditor.tsx` 统一复用，兼容音频 MIME 别名、`.srt` 字幕与 `.md/.txt` 资料文档。
- 验证与部署：`tsc -b`、`oxlint`（0 error）、`vite build`、全量前端单测 549/549 已通过；已同步更新 Linux 桌面安装 `dist`（逐文件 SHA-256 一致），未推送远端。

### 2026-12-01 · 三套外部技能端到端步骤执行能力补齐

- 后端源码已改：
  - 新增 `SkillWorkspaceFiles` 并在 `SourceDraftService` 步骤模式启用：跨步骤增量持久同步外部技能在项目根下自建的非源码工程目录与中间产物（如 `mv/`、`evidence/`、`fixtures/`、`lib/`、`kit/`、`fonts/`、`voice/`、`out/`、`renders/`、`covers/`、`reference-uploads/`、`lyrics.srt` 等），跳过隐藏条目与依赖缓存，逐级防符号链接并按 SHA-256 基线原子写回。
  - 修复步骤模式上传文件丢失与 `native-page` 指令误导：`SourceDraftService` 在步骤模式下不对上传附件调用 `markPrepared()`，确保首轮 Agent 先提问（`awaiting_user`）或仅写笔记时 `public/uploads/`、`public/captions/` 与 `reference-uploads/` 全部落盘保留；`UploadReferences` 新增 `.md/.txt` 资料文档支持，并对 `native-page` 技能停用 Remotion `OffthreadVideo`/`staticFile` 强指令；`SkillWorkflowService.existingUploads()` 同步列出 `public/uploads/`、`public/captions/` 与 `reference-uploads/`。
  - `SkillWorkflowService` / `SkillWorkflowController`：`POST /run` 支持透传 `references`；新增 `POST /skip`（幂等 + 乐观锁 + 顺序校验，记录 `skippedReason`）；`CreationJobs.skillWorkflowJobViews()` 补齐 `reply()` 使轮询对账保留 Agent 完整回复文本；`state()` 核验项目根目录存在 `film.config.json` 才置 `canRender=true`，缺失时如实返回 `renderReadyReason` 并在末步给出 `native-adapter` 桥接指引。
  - `StepWriteGuard` / `SourceDraftService`：升级 `StepWriteGuard.effectiveAllowed(allowedWrites, outputs, instruction, isLastStep)`，前期策划步继续严格拦截 `src/*` 与 `film.config.json`，对明确需要修改页面/重导出的导出修补步（如 `guizang` 第 14/15 步、`wallstreet` 第 10 步）及工作流末步自动放行出片桥接所需目录。
  - `SkillStepProgressReport` / `StepInputs`：单产物上限 256MB、单步与前置输入总上限 512MB；`StepInputs` 上限升至 200 文件并将「完好但超复制预算的较早产物」拆入 `omitted`（按近期步骤优先复制），根除长流程 60+ 产物永久 409 死锁；`outputs` 核对跳过纯中文描述句。
- 前端源码已改：
  - `api/skillWorkflow.ts`、`sourceSkillRequests.ts`、`sourceSkillWorkflow.ts`、`useSourceSkillWorkflow.ts`：完整接通 `references` 上传态与持久化重放、`updateReferencePurpose` 用途切换、`skip` 动作状态机、`skippedReason` / `renderReadyReason` 与 `isOptionalSourceStep` 识别。
  - `SourceSkillWorkflowEditor.tsx`、`SourceStepCard.tsx`、`source-skill-workflow.css`：右栏展示本技能所需输入清单；操作区支持直接上传音/视/图、`.srt` 字幕与 `.md/.txt` 文档，并可在已附素材胶囊上一键切换「用作素材 ↔ 仅参考」；升级 AI 回复为区分追问/失败/已跳过/说明的结构化卡片；对中间条件可选步骤提供内联「跳过此步」确认与虚线跳过态；全步完成但缺少 `film.config.json` 时如实展示 `renderReadyReason` 提示。
- 已通过：后端 10 组综合测试（`SkillWorkflowEndToEndPipelinesTest`、`SkillWorkflowServiceTest`、`SkillWorkflowApiIntegrationTest`、`StepWriteGuardTest`、`SourceDraftServiceTest`、`SourceDraftUploadTest`、`UploadReferencesTest`、`UploadServiceTest`、`RenderCheckTest`、`ModuleLayoutTest`）合计 77/77；前端 `tsc -b`、`oxlint`（0 error）、`vite build`、全量前端单测 549/549 与真实浏览器异步交错回归 13/13；Playwright Round 2 实机截图（三主题 + 720px 窄窗）0 `pageerror`、0 横向溢出、0 写请求并已目视核对。
- 未验证边界与部署状态：后端全量 `mvn test` 未执行；未调用真实大模型对三套外部技能跑完整多步真片生成；Windows/macOS 未执行。本机开发态（5173 + 8090）与 Linux 桌面安装（`~/.local/opt/fengmotion-desktop/app`）已同步更新：开发与安装 JAR SHA-256 一致（`8ca21320088208627e63558c4ef908ee41c7c0a580c2cf865c80d670a31bb167`），`dist` 4055 个文件与 4 个桌面壳 `.cjs` 逐文件哈希一致；更新前已备份 SQLite 与旧安装至用户状态目录，日常库 12 项目 / 15 会话 / 62 消息 / 17 场景版本前后不变且 `integrity_check=ok`；8090 实测 `/api/health` 正常且 `/api/skill-workflows/summaries` 正确返回 3 个绑定项目（10 / 11 / 15 步）。未推送远端、未公开发布 Release。

### 2026-12-01 · 工作流卡片与双编辑器前后端重构

- 后端源码已改：新增只读批量摘要模型 `SkillWorkflowSummary`、`SkillWorkflowService.summarize(projectIds)` 与 `GET /api/skill-workflows/summaries`（`Cache-Control: no-store`，未绑定或不可用项目跳过、不初始化磁盘台账、不触发运行），返回步骤完成计数、确认点数、总态、当前步与最新登记图片/视频产物。
- 前端源码已改：工作流列表页接入 `listSkillWorkflowSummaries`，卡片支持展示来源技能真实步骤进度条、状态胶囊、确认点计数与登记产物预览；重构 `WorkflowGraphPreview` 技能步骤缩略图为带蛇形连线、确认点菱形徽记和进度状态的微型轨道图，统一 3/4/5 节点通用缩略图视觉尺度。
- 前端源码已改：重构 `SourceStepCard` 与 `SourceSkillWorkflowEditor`——修复 `sourceOutputLabel` 截出「的 scope…」「的 music 项」等残句，固定卡片等高消除连线阶梯折弯，仅显示实际被连线使用的端口消除孤立蓝点，按文档/画面/声音/视频差异化呈现预览窗，连线随完成与运行状态着色；编辑器顶栏支持行内重命名与真实项目状态胶囊，详情抽屉支持上/下一步步进切换与一键「前往当前步骤」。
- 前端源码已改：通用工作流编辑器 `WorkflowEditor` 将常驻占高的项目绑定横条收拢进与来源技能一致的顶栏项目胶囊（异常或点击展开），把画布空间还给节点图；三套主题（dark / light / tactile）与 1440/1024/720 窄窗统一调校。
- 已通过：后端定向 `ModuleLayoutTest`、`SkillWorkflowApiIntegrationTest`（含 `/api/skill-workflows/summaries` 断言）、`SkillWorkflowServiceTest` 16/16；前端 `tsc -b`、`oxlint`（0 error）、`vite build`、全量前端单测与 13 项真实浏览器异步交错回归；Playwright 15 张实机截图（三主题 + 1440/1024/720 + 双编辑器与抽屉）0 `pageerror`、0 横向溢出、0 写请求并已目视核对。
- 未验证边界与部署状态：见上方同日端到端补齐小节，本机开发态 5173/8090 与 Linux 桌面安装（JAR / dist / 桌面壳）已一并同步更新并完成逐文件哈希校验；未推送远端、未公开发布。

### 2026-11-29 · 来源技能画布展示返修

- 目标：上轮功能接线未达到通用工作流的展示水平，本轮按通用节点/画布/检查器实屏对照返修，不将测试通过写成用户视觉认可。
- 源码已改：来源节点复用wfn抬高表面、图标和窗口层次，窗口显示真实产物或声明的应交内容；保留完整原名/原文，显示标题和常见文件名改为可读标签。无产物不生成假图。
- 源码已改：交替折行，跨行就近上下连接；增加步骤目录、缩放百分比、±、适配、当前步骤、整理位置。详情默认收起，成果/步骤要求分栏，操作固定在底部；项目应用按需展开，运行API/确认/重试/文件范围不变。
- 已查验：同视口通用/来源画布对照；真实三流程1440三主题、1024/720窄窗，读取/点选/目录/缩放零制作请求；隔离四状态（待开始/运行/待确认含样图/失败）拖动零制作。已通过前端547项与13项浏览器回归，开发态及Linux安装dist已更新（4055项哈希一致）；后端/视频/步骤状态未变（原历史返修记录已清理）。


### 2026-11-28 · 来源技能真实步骤画布与操作

- 源码已改：实际sourceSkill入口按固定接入说明生成10/11/15步骤卡，保存来源、顺序与独立位置；原定义留在版本记录。新建/重新应用同样走步骤投影，预设分支保持兼容。
- 源码已改：步骤run复用真实CreationJobs与工作副本；confirm只针对本轮产物，确认后可继续下一步；失败/取消/断线保持请求身份。前置成果归档并带进下一轮，受控接口可读，未做过不从旧v4推断完成。
- 源码已改：每步allowedWrites在写回前校验。真实模型首轮虽停在确认点，却越界修改时长/音轨，已作为隔离失败证据；新增文件范围保护，策划步只能改已声明的文档，不能凭提示词保证边界。
- 已通过：主线程真实Spring链（仅模型mock）、定向61项及全量1235项（0失败/0错误，39跳过）；新增范围检查定向48项通过。前端全量546项及真实React hook浏览器13项通过；范围保护增量49项通过。
- 已查验：隔离后台真实三工作流页面各有10/11/15卡，三主题及窄窗；选择/查看零制作写请求。真实DeepSeek步骤在隔离副本运行，未改日常影片。日常5173/8090和Linux安装资源已更新，原三工作流10/11/15步、视频仍v4且未新开制作。部署和最终证据见[步骤实施台账](frontend/docs/dev/2026-11-28-技能步骤画布与执行.md)。

### 2026-11-28 · 导入映射按真实步骤画出差异化节点（Q 轮排查）

- 已查验：排查发现 `createFromSkillPreset`（从 GitHub 导入 → 生成映射 → 审阅启用的「预设」路径）此前完全不读模型生成的 `stepMapping`，固定只套用一套四节点骨架（创作需求 → 制作 → 审片 → 交付），只按 `requiredInputs` 非空与否决定是否多加一个素材节点；三套不同 skill 若 `requiredInputs` 都非空，画出来的画布节点类型会一模一样，看不出内容差异。
- 源码已改：`workflowPresetBinding.ts` 的 `buildGraphFromSkillPreset` 改为按 `stepMapping[].node` 实际归类决定「素材」「技法」节点是否出现，并把每个节点归到的真实步骤文本（`mappedSteps`）写进节点参数；`WorkflowNodes.tsx` 在节点卡画面窗口下方新增一块只读步骤列表渲染 `mappedSteps`；`workflow-nodes.css` 补充对应样式（`.wfn-steps`）。不新增节点类型、不编造结构——`capability`/`refs` 仍是已有节点类型，只是现在真的按数据决定出现与否。
- 已通过：`node --test tests/skill-presets.test.mjs`（9/9，含新增用例「三套不同 stepMapping 必须画出互不相同的节点集合」）、`npx tsc -b`、`npm run lint`（0 error，既有警告不变）、`npm run build`。
- 未验证边界：当前项目里真实存在的三套绑定技能（music-mv / wallstreet-explainer / guizang-product-video-skill）是通过「直接来源技能」入口（`createFromSourceSkill`）绑定到项目的，这条路径设计上整目录只读复制、不经过映射改写，没有 `stepMapping` 可用，本次改动**不覆盖**它——它固定画同一套骨架是现状的设计决定，不是本次要修的缺陷范围；是否要为它另开一条差异化方案待用户确认。本轮也未能用真实三包重新生成映射验证（三包各自的模型输出都未过现有 `PresetMappingValidator` 校验：components 误选了文档/脚本/样例入口、部分 instructedCommands 判为自动运行），这是模型生成侧的既有问题，与本次修复无关，未处理。

### 2026-11-28 · 三套外部技能重新导入核验

- 已通过：三包在空库重新下载，按固定commit逐文件核对50/159/104项，与日常数据一致；日常重导入复用原包身份，不覆盖项目、对话或视频。
- 源码已改：共享技能工具环境由同一配置送入检查及实际Agent子进程；原生构建依赖与Remotion依赖各用对应环境。条件分支可声明`when`，未核实项保留未核实；基础条件通过不代表全部分支或作品通过。
- 源码已改：外部字体支持`resource-file/resource-dir`，目录连同CSS引用文件进入候选副本，受路径、大小与数量限制；缺失必需资源明确失败，不静默回退字体。
- 已通过：定向Java43项、前端21项、原生Node12项及类型/构建；lint保留既有警告。音乐原生与平台首中尾像素一致；原音乐分析/合声/联系表/节奏脚本、解读横竖屏模板和8份原配字体、宣传starter构建和混音已实际运行。均属技术验证，不能当新成片质量验收。
- 已查验：DeepSeek交付由主线程复核，修正驱动路径、遗漏字体文件、解读确认步骤合并与测试外壳重复缩放。宣传starter的占位画面/黑首帧保留为上游待制作问题。
- 已通过：日常5173/8090及Linux安装dist/JAR/原生接入工具已更新；三原工作流固定接入修订（音乐v4，解读/宣传v2），绑定可用，原v4源码与scene不变。旧项目兼容检查均frames-passed且qualityVerified=false；临时核验服务已关闭，未公开发布。详见[重新导入核验](backend/docs/audits/2026-11-28-skill-reimport.md)。



### 2026-11-28 · 通用技能接入与辅助检索联通

- 源码已改：原始包保持只读，接入说明独立修订并固定到项目工作流；用途与组件/动画/风格等角色可并存。导入、静态条件、生成后技术出图、作品质量分开呈现；未知技能不因没有页面被拒。
- 源码已改：任意安全函数路径/显式时间单位/异步就绪驱动，保留旧profile；完整包复制到候选，保留>2MiB字体和同级依赖，不再静默跳过。步骤进度等待状态不自动出片。
- 源码已改：主工作流保留辅助检索；候选→完整原文/源码/共享依赖→项目内文件及采用记录。导入技能入索引，启用变化刷新；无向量服务首次启动仍可文字检索并明确降级。查询剔除注入的系统技能说明。
- 已通过：主线程独立回归前端525/525、后端全量1213项0失败/0错误（39跳过）及最新定向检查；Node69通过/3显式浏览器用例跳过，陌生驱动真实Chromium/短视频2项另行通过。原生三项目旧片未重做、不把测试计数当视觉质量。
- 已查验：隔离真实后端的接入说明保存/检查、三主题与420px无横溢；既有风格/镜头/组件库及陌生辅助skill实际搜索→全文接口；生成工程技术检查frames-passed，源码变化后stale=true。未调用真实创作模型重制三片；模型整理草稿失败恢复仍保留原文。
- 额外校验：DeepSeek交付后主线程修正冲突错误码、驱动字段、默认读原文仅给清单、来源库公共依赖目录、草稿高级字段脏态等；独立审查中的误判用实际调用链与回归澄清。
- 部署状态：已更新日常5173/8090和Linux桌面dist/JAR/壳/原生运行时/能力库原文；12项目、15会话、62消息、17视频版本前后不变。开发接口实际语义检索有命中并可读原文；未公开发布。接口/边界见[接入说明](frontend/docs/contracts/skill-integration.md)、[辅助检索](frontend/docs/contracts/retrieval-source.md)。


### 2026-11-28 · 技能通用接入说明（前端界面）

- 源码已改：新增 `frontend/src/api/skillIntegrations.ts`（冻结的 `GET/PUT /skills/{id}/integration`、`POST .../check` 包装，与 `studioHttpApi().http` 一致）与 `features/workflow/components/import/SkillIntegrationPanel.tsx`；导入清点每个源技能行加「接入说明」入口，就地展开面板。
- 源码已改：表单含用途 / 制作方式 / 时间轨、角色多选（完整制作流程、组件、动画手法、视觉风格、声音、分析工具，非互斥）、网页驱动寻址、可增删步骤（标题/说明/出处/停点/产出）与折叠的高级 JSON（输入/依赖条件/自检项/产物，错误逐条显示）。
- 规格新增可选 `roles`：旧草稿缺省按 `[]`，且不算「已修改」；`purpose=helper` 不视为不可用，界面注明可作组件、手法、风格或分析工具在别的流程中取用。草稿描述只说明位置，不宣称已验证或用过。
- 已通过：新增 `frontend/tests/skill-integration.test.mjs` 12 项（API 路径/body、412 映射、脏态、旧 roles 兼容、多选、JSON 错误全列、本地提示不宣称可执行）；`skill-presets.test.mjs` 8 项回归；`tsc -b`、lint（0 错误）、`npm run build`。
- 已查验：隔离 Vite + 本地假数据（/tmp harness，未触真实数据）三主题 1440、窄窗 420、脏态、JSON 错误、412 过期重读、404 空错态截图；零横向溢出、无 pageerror。
- 边界：后端契约由主线程并行实现，未对接真实接口，未保存真实草稿；Workspace 主线程补接入说明读取与制作约束。

### 2026-11-28 · 工作台改读项目轨道（第二步）

- 源码已改：新增前端 `ProjectTrack`/`ProjectTracks` 契约类型与 `studioHttpApi().projects.tracks()`；`useProjectTracks` 在切换项目时清空旧项目轨道，读取失败时如实置为 error，不回退成假轨道。
- 源码已改：`WorkbenchMonitor` 增加 `fallbackTracks`——仅当实时预览与成片清单都拿不到结构时，时间线显示项目当前轨道；有实时或成片数据时仍以它们为准，行为不变。
- 源码已改：轨道到时间线的转换拆到 `model/projectTracks.ts`（纯函数），空轨如实显示为空轨，不补造片段；分类沿用既有 `scene/text/audio/media` 分档。
- 已通过：新增 `project-tracks.test.mjs` 3 项；前端全量 513/513；`tsc -b`、lint（0 错误、167 条既有告警）、构建通过。
- 边界：未在真实浏览器截图核对；历史项目未回填轨道，打开仍显示空；「加轨/删轨」写回新表属下一步。

### 2026-11-28 · 轨道改为项目实体（第一步：只加不改）

- 问题确认：轨道此前只是成片清单里的一个数组字段，后端没有 `Track` 实体；项目时间线只有扁平片段与整数下标，实时预览的轨道只存在于浏览器内存。于是同一支片在「预览」「成片」「项目」三处互不认账，未出片时时间线无结构可显示——这是软件缺少项目层轨道，而不是数据迁移或工作流的问题。
- 源码已改：新增 `project_tracks` / `project_track_clips` 两表（旧库由 `DatabaseMigration` 补建、新库由 `schema.sql` 建出）；新增 `ProjectTrack`、`ProjectTrackClip` 领域模型与 `ProjectTrackStore` 及其 SQLite 实现，整体替换在单事务内完成。
- 源码已改：`ProjectService.create()` 在项目保存后调用 `ProjectTrackInitializer`，**只建立一条基础画面轨**（`id: picture`），不预设轨道数量；`ProjectTrackInitializer` 幂等，重复调用不叠加。删除项目时同步清理两张新表。
- 源码已改：新增只读端点 `GET /api/projects/{projectId}/tracks`，返回项目当前轨道与片段；契约写入 [project.md §4.2](frontend/docs/contracts/project.md)。
- 已通过：`ProjectTrackStoreTest` 3 项（建表、初始化只建基础轨且幂等、整体替换不残留）、`DatabaseMigrationTest` 5 项、`ModuleLayoutTest` 2 项、`ProjectServiceTest` 8 项，共 18 项；`mvn compile` 通过；文档同步门禁通过。
- 边界：本步**只加不改**——工作台仍读原有时间线接口，实时预览与成片清单未切换到新表，历史项目未回填。下一步才切换读取与接入编辑。

### 2026-11-28 · 原生页面轨道接入实时与成片时间线（进行中）

- 源码已改：原生页面可在 readiness 完成后暴露 `window.fengmotionTimeline`（对象或异步函数），由 `native-page-bridge.ts` 读取并随 `ready` 消息上报；`NativeFilm.tsx` 经新增的 `kit/v2/native-timeline.ts` 校验后登记到运行中的序列管理器，实时预览与成片渲染共用同一来源，不需要为原生影片另外猜轨道。
- 源码已改：元数据须 `schemaVersion=1`、`timeUnit="seconds"`，时长与 Composition 一致（容差 1 帧），同轨片段按时间排序且不重叠、ID 唯一；上限 60 轨 / 400 片段 / 256KiB。声明缺失时保留覆盖全片的「原生画面（未提供分段）」，声明错误明确失败，不静默降级。
- 源码已改：`timeline.mjs` 让原生片段携带 `fmNativeTrack`/`fmNativeKind`，成片清单按作者声明的轨道名与 `shape/text/audio/video/image` 类型分组，`origin` 标为 `native-runtime`；根 Composition 的 `Audio` 经 `RenderAssetManager` 采集为真实音轨（含 trim 与条件挂载），已混成母带的音乐/音效不虚构独立轨。
- 源码已改：工作台实时轨道（`useLivePreview.ts`）与恢复清单（`nativeTimelineIdentity.ts`）沿用同一身份；只有干净工作树、`sourceHash`/`artifactPath` 与时长全部吻合时才采用回退清单，避免改稿后显示过期轨道。
- 源码已改：Agent 指引升至 `agent-guide:v19`，要求原生页面导出与实际 seek 一致的分段/字幕数据，并明确 Canvas 内部图元不是独立可编辑图层、父级混音不拆分。
- 已通过：真实 Chromium 原生渲染回归（`backend/src/test/native-film.browser.test.mjs`，真实 music-mv 上游模板）采集到红色/绿色/蓝色三段起点 0/0.5/1.5 秒及其时长，以及 `master.wav`/`trim.wav`/`conditional.wav` 的真实音频范围与 trim；后端 timeline/native-timeline 5 项、kit v2 与 native-film 相关 26 项、前端全量 510/510，前端类型检查、lint（0 错误、166 条既有告警）与构建通过。
- 边界：`AgentGuideRuntimeTest` 的 v19 断言未执行（本机未安装 Maven）；工作台真实页面截图本轮未重做；仅源码，日常服务与桌面安装未更新，未公开发布。

### 2026-11-28 · R10 数据已迁入日常开发态，效果待改进

- 用户反馈三片效果未达预期；此前“交付完成”只描述制作、导出与软件更新事实，不代表用户接受视觉质量。
- 按用户要求，将三片真实项目、3个会话/32条消息、12个历史版本、19轮创作任务、56份关联文档、3个源技能包及上传音频增量迁入日常开发数据；保留开发库原有记录，迁移前完整备份。
- 已通过逐文件hash、数据库完整性与原行不变检查；8090三项目绑定均可用、v4源码均clean、12版视频通过开发API读取。5173工作台已查验三项目入口、历史对话与v4成片；隔离5185/8095已停止，后续查看统一使用日常开发入口。未重新制作视频，质量结论仍待用户复核。详见[R10本机记录](frontend/docs/dev/2026-11-28-R10本机开发与桌面更新.md)。

### 2026-11-28 · R10 三片多轮与软件交付完成

- 音乐/解读/宣传各完成三轮真实短句与工作台按钮修改，最终UI导出v4：30/60/45秒，均1920×1080/30fps、H.264+AAC。下载hash与版本文件一致、完整解码通过；音轨客观核验，未试听。
- 软件b200f45已更新本机开发与Linux安装；问题/修复/遗留报告、三个源工程ZIP、补丁和证据已归档，范围与限制见[最终台账](frontend/docs/dev/2026-11-28-外部技能工作流与三片迭代.md)。解读使用系统替代字体、资源受限时渲染超时等边界如实保留，未公开发布。

### 2026-11-28 · R10 软件增量已更新本机

- 提交`b200f45`已快进至日常开发分支；5173/8090、Linux安装dist/壳/JAR/JRE/原生渲染与构建依赖已同步。完整资源30,388文件hash一致，数据库计数保留。
- 实际开发页面（业务转发隔离环境）和安装Electron自带后端/独立数据启动已通过；完整证据与边界见[R10部署记录](frontend/docs/dev/2026-11-28-R10本机开发与桌面更新.md)。未公开发布。三片多轮验收尚在进行，不将软件更新称为最终视频交付。

### 2026-11-28 · 外部技能工作流与三片迭代（进行中）

- 原生宣传渲染专项：已查验实际制作沙箱网络生效后仍有全局打包缓存暂存目录 ENOENT；`cachedBundle` 增加真实写探针，只有缓存存储错误回退到渲染副本 `.cache/fengmotion-render`，源码编译/资源缺失保持原错误。已通过缓存与静态服务定向2项；真实宣传源隔离副本的0/675/1349帧在1920×1080与640×360均出图且已查验。主代理释放历史tmpfs占用后，同一失败稿从真实UI重试已通过，v1为45秒1920×1080/30fps；缓存修复与资源释放的因果未单独分离，未替换影片源码。详见[渲染专项核验](backend/docs/audits/2026-11-28-native-render-diagnostic.md)。
- 用户要求导入music-mv、wallstreet-explainer、guizang-product-video-skill并绑定项目；指定星驰-6.1-Sol子代理，以短句和工作台按钮进行真实新手多轮测试。产品片改为FengMotion宣传，其余题材/素材按技能适配。
- 三套完整仓库导入已通过，原生HTML/Canvas/GSAP桥与明确项目绑定已实现。后端全量1176项（24跳过）、前端阶段全量502项通过；真实三项目已绑定指定源技能，音乐30秒横屏纸片城市初版正在制作，解读与宣传已完成首轮方向沟通，尚无最终成片。
- 新手测试回收切项目残留旧会话、长提问卡自动滚到底、保存提示遮挡发送等问题。会话身份闸门与卡头定位已落源码并继续验证；保存提示移到右上可换行，三主题1440/390截图与关闭操作通过，输入区无重叠。临时技能链接只留可读名称，14项绑定/指认/链接定向回归与类型检查通过。
- 桌面资源准备补齐原生React影片使用的GSAP；此次R10仍只运行隔离验收服务，日常开发与安装版本未更新。
- 音乐初版实际自检暴露Codex创作沙箱禁网络，导致本机渲染端口EPERM和浏览器退出。源码改为仅创作入口启用工作目录沙箱的网络能力，普通问答入口保持原策略；12项后端定向通过，真实无模型协议探针确认禁网络失败/启用后监听与浏览器截图成功。等待现有任务收尾后更新隔离运行包；正式出片仍由平台完成。
- 音乐v1已平台出片（30秒1920×1080/30fps），10点成片抽帧已查验；三轮修改未完成。宣传45秒真实产品组件影片制作中，解读待答。接续前端全量506/506，叙述/会话浏览器21/21；Codex网络和final_answer分离后端23项通过，独立复核17项通过。渲染时工作台过程说明恢复，最终答复不再重复所有阶段旁白。
- 隔离8095已安全更新网络修复并实测模型轮生效。宣传真实产品组件已进入工程，自检发现并修正对比裁切，续作超时保稿；UI从保留稿出片遇React等待超时，专项定位中。解读已真实提交60秒横屏中文配音字幕并开始制作。原生工具重建/依赖扫描/图片CORS已修，Wallstreet和Guizang原上游技术fixture通过；桌面构建15包的独立安装与真实组件夹具重建通过，安装态尚未部署。
- 解读首轮保稿后通过完整对话按钮开始出片，回收工作台无首版时缺恢复入口；紧凑卡已复用来源/版本核对后的保稿出片，18项相关回归和三主题真实空版本截图通过/已查验。整轮三片交付仍进行中。
- 源技能指引v18进一步明确原配字体、保留源码重建与显式外部更新，去除旧映射指引对原生脚本的统一禁用；Codex文件变更事件正确进入editing阶段。相关23项后端回归与package通过，尚未换入运行JAR；等待当前渲染收尾。音乐局部框选第一轮已编辑并UI出片为v2；宣传重试渲染中，解读待资源顺序放行。
- 接续已通过：音乐v4三轮修改后从工作台UI导出，与后端文件hash一致；最终-14.4LUFS/真峰值-1.7dBFS、片尾停稳。原生预览跳过隐藏元素采样，真实音乐直接与嵌入页17秒以上无异常。最新前端全量508/508，后端Node61通过/1显式浏览器跳过，桌面全资源8步构建通过；宣传与解读多轮仍继续，安装/公开发布未完成。
- 交付须包含视频、优化后前后端、测试问题与改进报告；任务清单与持续台账见[本轮记录](frontend/docs/dev/2026-11-28-外部技能工作流与三片迭代.md)。

### 2026-11-28 · 集成版本更新到本机开发态与桌面态

- 用户授权本机更新后，`feat/core-flow-workbench` 从 `88dd918` 快进到 `dbef3ec`，包括前期已完成的集成改动与左栏打磨；没有只拣最后一次前端提交而遗漏配套后端。
- 已通过：主目录前端构建、桌面壳构建、完整桌面资源准备；前端全量489/489，后端Node桥接53/53及kit目录3/3。资源准备首次遇到Java临时目录配额，改用磁盘临时目录后通过。
- 本机已更新：5173开发前端、8090开发后端；用户级安装的dist、全部壳模块、Electron、JAR/JRE、Remotion/kit v2、live-preview、工作流、特效源码与转写工具。开发和安装JAR SHA-256相同，前端及运行资源逐文件核对一致。
- 已查验：实际5173的新左栏（请求转发到隔离测试后端）与安装Electron的新左栏、引用弹层/Esc回焦，无pageerror；安装版使用独立配置目录和自带后端验证。实际8090健康、项目/技能查询、5173来源CORS通过。旧安装应用目录及SQLite备份保留，真实项目/会话/消息计数未变。
- 当前桌面窗口已打开，显式连接8090与开发态共用一个后端；隔离验收的桌面后端已退出。停止共享依赖缓存的旧5184隔离前端并重建Vite缓存，修复开发页面504。未公开发布，未执行新的AI制作/出片或Windows/macOS验收。详见[本机更新记录](frontend/docs/dev/2026-11-28-本机开发与桌面更新.md)。

### 2026-11-28 · 工作台左栏深度打磨

- 源码已改：目标/意图独立一行，引用与技能合到输入表面；引用详情改共享 Popover，三主题实色底、可滚动、Esc 回焦，运行中仍能读而不能修改。目标摘要不再重复素材计数，技能与目标按同一忙碌条件锁定。
- 源码已改：最新回复完整显示，历史长回复可折叠；消息区可键盘滚动，返回最新带文字；页签与发送意图支持方向键/Home/End。画面引用后的聚焦改为等待真实异步输入框就绪，1180px 顶栏与内容列统一限宽。
- 已通过：前端类型/lint/build（0 错误、167 条既有 lint 告警，构建有大 chunk 提示）；全量 Node 487/487 后补历史读取文案回归 2 项及相关定向测试。设计扫描无报告；文档/差异门禁见本轮验收。
- 已查验：隔离真实项目三主题 1440×900、1180×768、1024×768；1440 输入区 236→194px（浅色 234→194px），引用展开不挤压正文。引用用途/移除、长草稿刷新恢复、键盘切换、回到最新及画面引用聚焦已通过；空/503失败与恢复、运行锁定采用明确夹具。
- 边界：未发起新的 AI 制作/出片；未更新日常服务、桌面安装或公开发布。独立顾问额度不足，主代理完成复核（原历史左栏打磨验收已清理）。

### 2026-11-28 · 前端体验升级交付

- 已完成首页、对话、工作台、交付、工作流、资源三库、设置与共享控件的本轮体验优化；保留三主题、机器人、真实版本与引用。首页按用户反馈恢复原标题比例并修正左右居中。
- 已通过最终类型/lint/build、前端487/487、差异与文档门禁；已查验三主题桌面/窄窗，资源投递、草稿隔离、错误恢复与真实v10导出一致（原历史验收文档已清理）。
- quick-opus-5.5顾问与部分实施完成后多次额度限制，主代理接手剩余工作；独立终审未完成，主代理已复核。AI视频制作、跨平台桌面安装与公开发布未执行。提供隔离可运行预览，不更新日常数据服务。

### 2026-11-27 · 前端体验全面升级（进行中）

- 用户目标已切换为产品使用体验、设计、排版与风格，保留优势并补齐动线。基线 `4942784` 已提交（原历史范围文档已清理）。旧演示服务已停止；独立测试数据副本用于当前验收。
- 源码已改：资源入口明确为「资源库」，共享 Popover 支持键盘选择、Esc 焦点回落及视口避让；资源页可回原项目/会话。已选资源可从库中整批放入原会话草稿，显示项目与会话目标、去重并守住 6 项上限，尚不自动发送。
- 源码已改：全局通知可换行、可关闭，悬停/聚焦时暂停消失，阅读时长随正文长度调整；共享空/错误态主动作更清楚，清空搜索后保留输入焦点，媒体播放失败给出反馈。
- 已通过：壳层/导航/地址定向 12 项，资源/特效相关合计 23 项，前端类型检查；已查验真实页面库内选技法→待发送→原会话输入框、项目/会话一致与清单清理、三主题 1024 截图、800px 菜单避让、Esc 焦点归还。当前仅局部验证，完整升级和全量门禁尚未执行完。
- 设置源码已改：搜索联动内容分区、键盘主题/壁纸选择、窄窗可搜索；本机存储失败反馈与重试，模态关闭焦点落到可见入口。已查验1440/1024/520、配额失败夹具恢复，无横向溢出或页面异常；保存语义定向测试已通过。
- 阶段集成已通过：前端 `tsc`、构建、全量 Node 481/481；库内真实投递、项目列表503夹具恢复、三主题弱文字与设置保存失败已查验。候选改动已提交 `edac670`，并行模块尚未全部落地，最终门禁仍待完成。
- 细节复验：跨库返回后等异步Shadow DOM输入框就绪再聚焦；备份导入第二项存储失败时回滚已写设置；共享多选条在520px内完整换行且触感主题可读。相关回归与真实UI/明确失败夹具已通过或已查验。
- 创作失败回复与结果卡共用 `describeFailure`：取消/后台重启不透传旧错误原文中的“改动保留”，仅后端 `draftKept=true` 时说明保稿。17项相关失败/持久化测试已通过；本轮未启动真实AI取消流程。
- quick-opus-5.5 顾问与 S1/S2 子代理正在审查并实现首页/对话/工作台设计与交互；其余模块及最终交付待继续，不能将本条视为完成验收。桌面安装、日常服务与公开发布未更新。

### 2026-11-27 · Q 轮接续：恢复三类成片交付与前端体验主线

- 原始任务及后续覆盖关系已查验，形成 [三类视频交付验收](frontend/docs/dev/2026-11-27-三类视频交付验收.md)。此前 P 轮的三个 final 目录为空，产品 v5、音乐 v1、口播 v1 均未达到最终交付；局部 FrameAudit 测试不能替代此任务。
- 源码已改：提问卡的音频/字幕/排除项只看答案，不把「要不要价格」题目当成「不要价格」；后续明确加回可撤销旧排除。后端定向 61 项及 package 已通过，新包仅部署到隔离 8091/8092/8093，未改生产服务。
- 前端源码已改：输入层维持透明避免和镜像文字重叠，解除固定36px高度；附件完整两行、独立滚动，任务运行中可读但不能变更；真实制作状态参与主画面空态判断，已有版本旁可展开查看本轮自检帧；历史已答表单显示真实答案；完整对话当前工作稿可以直接出片，成片可按所属版本下载。
- 已通过/已查验：输入框三主题1440/1024长文本显示、实际表单历史；工作台附件34项定向、三主题和两视口截图；完整对话导出真实历史v1，文件名与版本吻合；产品第6轮通过UI改稿并从完整对话出v6，随后v7，继续发现重量镜裁切而发第8轮。音乐、口播在原项目继续真实修改，尚未最终验收。
- kit v2：6个参数组件已接入现有特效库（字幕/关键词卡/产品主图/价格卡/线框/冲击波），单一清单随kit分发；目录/预览按内容指纹更新，选择沿用technique引用并把调用参数传给AI。实际UI已查验字幕预览生成/播放/加入待发送。SQLite目录更新改为ON CONFLICT UPDATE，避免REPLACE级联删除收藏；相关后端96项、Node3项通过。
- 制作中复现并修复：定位句「9秒和11秒的图形」被误抽为11秒片长，新增定位/并列时间回归，54项通过并更新隔离音乐服务；整片默认渲染并发改为1，允许环境变量1–4，避免CPU默认并发耗尽内存，产品失败保稿后重试成功。后端构建已移至独立验证副本，避免替换运行中的JAR。
- 超时保稿实测：音乐Q6超时后draftKept=true、工作稿保留；完整对话失败卡新增真正的「从保留稿出片」，区别于继续AI修改。相关回归通过，真实最终出片继续验收。
- 集成门禁：独立构建副本全量 Maven 1151 项，0失败/错误、2跳过（SpeechTranscriberTest缺模型目录、DshDirectTextModelTest未启live）；Node桥接含kit目录测试56/56；前端tsc/lint/build通过，Node最终全量477/477。独立复核后补出片重连、clean防重复、超时保稿入口，并完成相关定向与最终lint/build；169条既有lint警告、0错误。生产8090/5173和桌面安装未更新。
- 真实音乐最终构图修改轮已查验「正在制作的画面」折叠/展开与旧版同屏，未改旧版播放源；画面来源标为自检，非成片。
- 独立代码复核两项已修：刷新后旧出片请求先查询收尾，结果指纹与当前工作稿不符时保留新稿入口；状态未读成功禁出片，提交前再读clean状态避免重复版本。新增3项客户端回归、相关11项及tsc已通过。
- 产品v10通过UI导出到工作区交付目录，18秒1080×1920/30fps/H264+AAC，与版本产物哈希一致；逐秒联系表及最后帧已查验，黑段检测无命中，配乐-28.8LUFS/-15.1dB峰值（低音量为模拟用户选择）。独立审阅通过（7–9分、无阻塞）。
- 口播v4已通过完整对话UI导出，视频27.867秒、1080×1920/30fps，下载与版本哈希一致；旧烧录字幕遮挡、惊异字面、三张关键词卡无重叠已查验，五点音频映射偏差24–63ms，内部验收评分7.1，下方留白仍偏多。音乐v6已由UI导出，91.1秒1920×1080/30fps，有声且音量降约30%；92张秒帧与关键帧确认空主体/黑尾修复，最终6.5/10，仍有裁边/安静多体/尾叠层，不虚报达到助手曾承诺的7分。三份MP4和报告已归档工作区交付目录，用户原要求的三类完整流程已执行。


### 2026-11-27 · P 轮续修：黑屏与空镜抽样检查、成片卡核对文案

- **源码已改**：`FrameAudit` 兼顾 RGB 块边界与原像素边界覆盖，不再把等亮异色主体、高清/4K 细线因亮面积小而当成空镜。透明像素按黑底合成。纯色/渐变低细节只列疑似空镜（`unverifiable`），近黑为 `missing`；完整抽样无异常才为 `passed`，文案明确最多 24 帧的证据边界。
- **源码已改**：黑场豁免需明确请求，「不要黑屏」「修复黑屏」不豁免，后续黑场纠正覆盖旧意见。初次/复查缺帧与坏 PNG 不再误报通过；复查前清掉旧样本，重读帧率、重算需求，更新渲染检查结果。音乐工作流补主体可见性、SVG/局部帧号与有意留白自检。
- **源码已改（前端）**：成片卡 `missingReason` 对画面/音轨/字幕/片长保持分别显示失败原因，未知类型安全回退，不再把所有检查说成缺少画面文字。低细节/缺帧保留中性「无法自动核对」。
- **已通过**：JDK 21 隔离目录定向 Maven 8 类共 72 项，0 失败/错误/跳过（`FrameAuditN9Test,RenderCheckTest,RequirementChecksTest,SourceDraftServiceTest,ProjectFilmRenderServiceTest,SkillFlowN9Test,BuiltinSkillsTest,ModuleLayoutTest`）。实际 PNG 覆盖纯色/渐变、等亮异色、横竖屏与 4K 细线、透明图、坏帧、回灌一次、复查渲染失败/环境不可用以及片长/帧率变更。
- **已通过（前端）**：`npx tsc -b`、`npm run lint`（0 错误、169 条告警，本轮修改的前端文件无告警）、`npm run build`（仅包体积提示）；`node --test --test-concurrency=1 tests/*.test.mjs` 459/459。最后补片长「现在」格式与卡片证据说明后，相关定向测试 11/11、tsc/lint/build、`verify-docs-sync --working-tree` 与 `git diff --check` 均已通过。
- **已查验（隔离组件截图）**：真实 `RenderCard` + 生产样式、模拟核对数据，dark/light/tactile、1440×900/390×900，覆盖近黑失败、低细节待确认、缺帧。前后 12 张截图，键盘 Enter 展开/收起通过，无横向溢出及 pageerror；没有连接生产数据库或发起模型请求。截图与结果保存在临时 QA 目录（`fm-frame-audit-qa`），未入库。
- **未执行 / 边界**：真实 Agent 制作与整片播放验收、后端全量回归、本机部署/安装、公开发布未执行。算法是抽样启发式，不识别主体语义，噪点/纹理可能掩盖主体缺失；明确黑场请求仍为整轮豁免，未做时段级许可解析。





### 2026-11-27 · 第九轮 P 轮修复：需求核对不再把「停顿阈值」当片长

- P 轮口播实测（P0）：提问卡答「剪掉超过 0.25 秒的停顿」，`RequirementChecks.durationOf` 按「数字 + 秒 + 的」抽成片长 0.25 秒并回灌，Agent 把片子改成 8 帧（被 kit v2 长度检查拦下后修回，但成片卡仍挂「缺：时长 0.25 秒」）。现在数字前是比较 / 频率说法（超过、大于、不到、每、间隔…）、后面跟停顿 / 间隔 / 空白 / 镜头 / 切换等局部时长、或小于 1 秒的，都不当片长。源码已改；`RequirementChecksTest` 12/12 已通过（新增 5 例）。
### 2026-11-27 · 第九轮集成：对话页失败卡改用后端 errorCode / draftKept

- N-FE-A 原按错误原文猜失败类型；N-SK-FLOW 已给出 `errorCode` 与 `draftKept`（skills.md §9.4 RC7）。`CreationJob` / `CreationJobLike` 加两个可选字段，`jobToTurn` 只在后端真给了时带进结论（旧数据形状不变），`describeFailure(reason, errorCode, draftKept)` 有码按码说、无码按原文。`draftKept=true` 时按钮为「继续这一轮」并说明已做的部分保留（后端下一轮接着做，重发同样的要求即可）。源码已改；前端 node 457/457、tsc 已通过；真实超时场景未执行。
### 2026-11-27 · 第九轮 N-FE-C：首页输入框、技能导入与特效库导入体验

- 技能导入：清点完成即「已可用」，生成 / 审阅 / 启用标为可选后续；错误不露环境变量名；统计卡间距、描述可展开。
- 首页附件胶囊：用途下拉不再压住大小 / 关闭按钮，名称先截断；字数带单位（原来无说明的「8」）。
- 特效库 GitHub 导入：改走后端 `/scan`（浏览器不再直连 GitHub，错误中文）；默认只选组件，演示 / 入口单列标注；TSX 连同同仓库依赖用 esbuild 合成单文件，pop-highlight 等实测出静帧；预览失败白话写进 `previewNote` 显示在卡片 / 详情；实现方式如实标注。契约见 fx-library-ui.md §9.1。
- 技能下拉（主会话在集成分支补做问题 3）：内置工作流与导入的技能分组，悬停显示中文用途（description 第一句）与来源，「自动」悬停说明含义；旧后端无 `builtin` 字段时退化为原样。
- 状态：源码已改；N-FE-C 分支各项修前修后截图已查验（/tmp 证据目录，1440 / 1024 / 三主题）；fx 定向后端单测 46 项已通过（子代理记录）；问题 3 node 单测 3 例已通过；问题 10 全面走查与「首页带图 + 音频发到提问卡」真实验收未执行（子代理多次因用量上限中断）。
### 2026-11-27 · 第九轮集成：kit v2 并入与工作流对齐

- 合入 N-SK-KIT（e347543）。核对三套内置 SKILL.md 引用的组件 / 函数，全部存在于 kit v2 导出（已查验）。
- 音乐工作流截取片段原教 `<Audio startFrom={msToFrame(...)}>` 手算帧偏移，正是 RC6 帧率错位写法；改为 `clipBeats` + `SongClip` + `songStartMs`（只写毫秒）。产品工作流 `SpecCallout` 提示传 `avoid` 产品框；kit v2 README 补 `avoid` 参数。源码已改。

### 2026-11-27 · 第九轮集成：N-FE-B 与 N-SK-FLOW 衔接（UserWords 认新前缀）

- N-FE-B 把时间段首行改成「改动范围：第 X 秒 到 第 Y 秒之间的画面（…不是成片的目标时长…）」，画面引用改为白话句子拼进意图；N-SK-FLOW 的 `UserWords` 原只认旧前缀「修改时间段：…（时长 Z 秒）」，合并后新文本会被当成用户原话进 corrections.md / 需求提取。已补：新首行、`referenceBrief` 四类白话句、correction 末尾「用户原话：」去重。源码已改；`UserWordsN9Test` 9/9 已通过（新增 3 例）。
### 2026-11-27 · 第九轮 N-FE-A：对话页与创作过程可见性

- **已实现**：
  - 回答提问卡后回到底部：根因是从首页进入时流状态先于消息到达，「接上旧的一轮」标记残留到下一轮，吞掉了回到底部；一轮结束清标记，消息内发送（提问卡、样帧）成功后直接回到底部；
  - 用户气泡里的提问卡答案显示成「已回答 · 节奏 → 再紧一点」列表，样帧选择去掉 `[sketch — id]` 机器头；发给后端的原文不变；
  - 过程叙述持久化：根因是叙述只在进程内存，Agent 一结束（进入「正在渲染视频」）就被清掉、从未落盘；现在 Agent 结束时另存全文，任务终态随记录落盘，任务返回体新增 `narration`；渲染阶段对话里继续显示叙述，结束后收进默认收起的「查看制作过程」，刷新后仍在；
  - 后台关闭导致的中断统一说法：`close()` 会把在跑任务放进取消集合，worker 收尾时被记成「已取消」；现在后台关闭记 `interrupted`，任务记录、气泡同一句「后台重启，这次制作中断了……可以点「重新出片」」；失败卡新增「重新出片」按钮（仅最后一轮、无任务在跑）；
  - `creationClient` 空任务防御：http 层对 2xx 空体返回 undefined，轮询直接读 `job.projectId` 报 JS 异常；现在空体按 requestId 重读，连续 5 次读不到才如实提示「暂时读不到这次任务的状态」；
  - 渲染计时：任务返回体新增 `phaseStartedAt`（当前阶段起点，后端时间），「正在渲染视频」从渲染开始算，不含 Agent 写代码时间；长时间提示不再写死「10–20 分钟」；
  - 指定技能首轮样帧轮：改了项目文件、但没有出片入口、只出了样帧时按样帧轮（awaiting_info）收尾，保留样帧与技能标注，不再卡 `film.config.json` 整轮失败；没有样帧的仍走原校验；
  - 自动模式技能回报：指引写明「一判断匹配就先写 skill-used.txt，只提问也要写」，提问轮也能显示本轮技能（推断有效，需真实 Agent 配合）；
  - 「查看制作过程」展开后不再露出 `<question-form>` 原始 JSON：叙述里能解析的提问表单换成一行「（这里出了一张提问卡「…」）」，解析不了的照原文保留（`stripQuestionForms`）。
  - **收尾（接手）**：成片卡需求核对直接列未满足项的白话原因（`missingReason`，按 text / number / duration / aspect 拼，不出现「源码」），通过率 < 80% 且有缺失时卡片醒目提示（`checksWarning`）；
  - 失败文案按真实原因区分（`describeFailure`）：超时 / 渲染失败 / 启动失败 / 中途出错 / 后台重启 / 自己停的；根因是后端 `CreateAgentRunner.ask()` 把回合超时的 IOException 也包成「无法启动创作 agent：等待 Agent 完成超时（N 秒）」，前端先判超时；原文只放悬停提示；按钮「用同样的要求重试」（后端暂无续做状态，重试即原样重发）；
  - 同一错误不重复：创作失败且任务挂在本条消息上时不再写输入框下方（成片卡已显示），只立即刷新任务快照；挂不上时保留输入框提示（防御分支）；
  - 对话气泡操作条不再显示「用量 N tok」（`m.usage` 仍随消息落库）；技能标注改为普通行内排版（原 inline-flex + gap 让书名号内侧有空隙、innerText 断成三行）。
- **待后端配合**：任务返回体补 `errorCode`（`agent_timeout` / `render_failed` / `agent_start_failed` / `agent_failed` / `shutdown` / `cancelled`），前端即可不再按原文匹配；超时保留工作稿后补「可续做」标记（如 `resumable: true` + 续做入口），前端再把「重试」换成「继续这一轮」；`CreateAgentRunner` 的超时不应再包成「无法启动」（N-SK-FLOW 在改，本轮未动）。
- **计时字段约定（交 N-FE-B 对齐工作台）**：开跑计时用任务 `startedAt`，阶段计时用 `phaseStartedAt`，都是后端时间，不用页面打开时间。
- **已测试**：前端 tsc 0 错误、oxlint 0 错误（`src/features/chat` 与新增测试）已通过；前端全量 node 测试 428/428 已通过（新增 `tests/n9-fe-a-checks.test.mjs`、`tests/n9-fe-a-failure.test.mjs`；`h3-creation-queue-frame`、`send-to-server` 断言同步新行为）；后端在隔离副本（带 frontend/workflow-v0.1.1、frontend/live-preview 相对结构）全量 1080 项 0 失败 0 错误 39 跳过已通过（用 bwrap 给测试私有 /tmp；不隔离时 `AssetApiTest.pathImportReportsUnavailable` 因本机存在他人创建的 `/tmp/x.png` 返回 403 而非 404，属环境问题，与本轮无关）。
- **真实 Agent 验收（隔离 8094/4173）**：已通过——模糊需求首轮先问、提问卡回答、出片、修改轮、只提问轮、刷新后叙述仍在、技能标注每轮出现。需求核对低通过率与超时失败两种卡片用拦截任务列表注入数据截图核对（修前 / 修后对比）。e2e 脚本报「没找到只提问开关」是脚本在输入区重渲染瞬间用不等待的 `count()` 取元素，界面入口正常（同选择器探针命中 1 个、可见）；控制台 3 条 403 是工作树 vite 经 `/@fs/` 读主检出 node_modules 的 Geist 字体被 `fs.allow` 拒绝，属环境问题。
### 2026-11-27 · 第九轮 N-SK-FLOW：内置三类片工作流、自动推荐、创作流程根因修复

- **已实现**（契约见 [skills.md §9](frontend/docs/contracts/skills.md)、[frontend-cross-module.md §15.3](frontend/docs/contracts/frontend-cross-module.md)；决策记录 [2026-11-27-内置三类片工作流](docs/decisions/2026-11-27-内置三类片工作流.md)）：
  - 内置工作流 `fm-promo-video` / `fm-music-video` / `fm-talking-video`：随 jar 分发，默认启用，可以停用；与导入技能同名时导入方 slug 自动加后缀；打包校验会检查 jar 里是否带着这三套。
  - 自动推荐（`SkillRecommender`）：按附件类型和需求关键词打分；上传人声视频且没单独给音乐时直接推口播；关键词只看用户原话。
  - RC1：回答提问卡那一轮续带上一轮的上传附件，附件说明按实际数量写。RC3：首轮缺画幅或时长时必须先问。
  - RC5（`UserWords`）：时间段前缀、目标 JSON 等系统文字不再进 corrections.md 和需求提取；发给 Agent 时改写成白话的「改动范围 / 被指的画面时间」，不给裸 id；用户说「片长别动」时按改动前的片长核对（`duration_kept`）；需求以最新一轮原话为准。
  - RC8（`FrameAudit`）：出片前按秒试渲染，最多 24 帧；连续 1 秒以上几乎全黑时回灌修一次，结果并进需求核对；要字幕却没截过帧时记为未确认。
  - RC7（`AgentFailure`）：失败分为超时、没启动、中途出错三类，文案改成白话；超时时把副本里已做好的改动写回工作稿，任务带上 `errorCode` / `draftKept`，下一轮提示 Agent 接着做。
  - 工程状态与提示词里去掉 `http://127.0.0.1:<端口>` 这类本机地址；指引升到 v16（在具体时刻截成片帧、回复只写确认过的内容、制作叙述说白话）。
- **已测试**：新增单测 `UserWordsN9Test` 6、`FrameAuditN9Test` 4、`AgentFailureN9Test` 3、`RecommenderN9Test` 3、`SkillFlowN9Test` 8，以及 `BuiltinSkillsTest`。在隔离副本里定向跑过（含 `RequirementChecksTest`、`RenderCheckTest`、`SourceDraftServiceTest`、`CreationJobsTest`、`AgentGuide*`、`ModuleLayoutTest`），已通过。全量结果见本节「门禁」。
- **未执行 / 边界**：真实 Agent 验收结果见下方「门禁」。超时保稿只有单测和代码阅读，没有在真实环境里等到 20 分钟超时（推断可行）。近黑阈值取「亮像素 < 0.5%」，在合成图上已通过，真实成片未校准。内置工作流依赖 kit v2：只合并本分支、不合并 kit v2 时，组件不可用。
- **需要前端配合**（N-FE-A / N-FE-B）：失败卡按 `errorCode` 区分文案；`draftKept=true` 时显示「继续」，点了发一条「继续」即可；新的 `checks.items[].kind` 按 `label` 显示即可；对用户隐藏「用量 xxx tok」；N-FE-B 如果改时间段前缀的格式，后端 `UserWords` 的识别规则要同步改。
- **门禁**：后端隔离副本全量 `mvn -o test` 共 1100 项，0 失败、0 错误、跳过 39（副本里缺示例视频、没开 live 测试），已通过；`verify-docs-sync --working-tree` 已通过。推荐器后补一处（方向沟通里「你的回复」那几行不算用户关键词），定向单测已通过。
- **真实验收**（隔离 8098/4177，真实 Agent，headless 1440×900，截图在 `/tmp/fm-iso/nsf/evidence/`）：三类模糊提示词各跑一次，都走到「提问卡 → 回答 → 制作开始」，并且都已出片，已通过：
  - 自动选中的工作流：耳机图片对应产品宣传片工作流，歌对应音乐短片工作流，人声视频对应口播视频工作流（原因写的是「按附件类型优先」）；
  - 提问卡三类都问了画幅和时长；回答那一轮后端日志里有「续接提问轮：带上上一轮附件 1 个」，附件确实在工作稿副本的 `public/uploads/` 里；
  - 出片前画面检查各抽了 17 / 23 / 23 帧，都没有近黑段；三条的 v1 分别是 450 / 1800 / 653 帧；
  - RC5：在宣传片 v1 上按工作台格式发「修改时间段 0–5 秒 +『字幕和文字都放大一点，片长别动』」，得到 v2，仍是 450 帧；核对项「片长不变（改动前 15 秒）」通过；corrections.md 只记了用户原话，没有记进前缀；Agent 回复写的是「只改了 0–5 秒……全片仍是 15 秒」。
- **验收中发现、未修**：表单答案里的「多长？: 15 秒快节奏」没有提取成时长核对项（时长规则需要「15 秒的」这类上下文）；宣传片修改轮多出一项排除项「不加关键词卡 / 人名条」，来源未查（推断是规则误命中）；界面上「本轮技能标注」在这三次里都是空的（前端未查验）。kit v2 没有合并进本分支，组件包按 v1 解析，内置工作流里用到 v2 组件的部分没有被验证到。
### 2026-11-27 · 第九轮 N-FE-B（续）：提问卡已答、修改轮交互、导出与时间轴

- 修改轮卡片出片状态：修改轮只改工作稿（结论 edited），之后从左栏/顶栏出片走独立任务、不回写这一轮。`WorkbenchAiBlock` 按「这条回复之后最早的非回退场景版本」显示「已随 vN 出片」+「在右侧播放」；`StageVisual` 新增 `restored`（场景版本 source=restore）用于跳过回退版本。源码已改；tsc 已通过；真实修改轮截图（v1/v2/v3 三张卡）已查验（回退版本分支未实测）。

- **源码已改**：
  - 工作台左栏提问卡：按下一条用户消息判断已回答（与对话页同一口径），不再显示「0/5 · 这条提问已经过去了」；
  - 帧引用 / 时间段写给 Agent 的文本：画面引用不再把带帧号的内部 id（`preview:scene:2:live:20067`）JSON 化进意图，改成白话「用户指着第 N 秒 这一帧（画面：…）。这是被指的画面时间，不是目标时长。」；时间段写「改动范围：第 X 秒 到 第 Y 秒之间的画面（这是要改的位置，不是成片的目标时长；成片总时长保持不变，除非用户明确要求）。」，去掉「（时长 Z 秒）」；结构化 `scope` 不变（RC4 / RC5 前端部分）；
  - 修改轮只改工作稿时，左栏最后一轮结论行就地给「出片生成新版本」按钮（与顶栏「出片」同一入口，RC10）；
  - 导出：正在看某一版整片（含历史版本）就导出这一版，否则导出最新整片；文件名「项目名-v版本号.mp4」；导出后说明文件位置（浏览器：下载文件夹；桌面壳：保存窗口）；顶栏按钮写「导出 vN」（RC10）；
  - 时间轴：轨道名不再转大写；片段代码名只在显示层换成人话（shot-N→镜头 N、Backdrop→背景、score.wav→配乐等，认不出照原名），交给 AI 的说明仍用原名；
  - 别处出了新版本时清掉工作台旧「出片失败」状态（RC11 工作台侧）。
- **已通过**（隔离 8095/4174，Playwright 1440×900，桩只限 GET）：提问卡修前「这条提问已经过去了」→ 修后「已回答」；修改轮结论行修前无按钮 → 修后「出片生成新版本」；导出真实 v1 产物修前文件名为内部 id → 修后 `nfb-product-copy-v1.mp4` 且文案写明位置；时间轴修前「背景 · BACKDROP / shot-1」→ 修后「背景 / 镜头 1」。`npx tsc -b --noEmit`、`npm run lint`（0 错误）已通过；`tests/n9-fe-b-*.test.mjs` 22/22 已通过。
- **未做 / 转交**：桌面「打开所在文件夹」需 preload 暴露 `showItemInFolder` 并接管下载（desktop/）；对话页「99:59」计时封顶（`ThinkingIndicator`）与对话页「渲染被中断」红条在 features/chat（N-FE-A）；提问卡显示具体答案、卡片预勾需 `QuestionFormCard` 接收答案（features/chat，N-FE-A 分支已有 `parseFormAnswers`）；需求提取按「改动范围」解读（N-SK-FLOW）。

### 2026-11-27 · 第九轮 N-FE-B：工作台制作中画面、计时与轮询

- **源码已改**：
  - 制作中主预览：运行中有 Agent 自检帧时，空态改为铺最近一帧并标「正在制作 · 第 N 轮检查」（复用 `creationTurnsStore` 共享轮询，不另起请求）；
  - 顶栏计时：有创作任务时按后端 `startedAt` 起算，与对话页同源；中途打开工作台不再从 0 开始；
  - 轮询：工作稿状态按忙闲 5 秒 / 20 秒、页面隐藏不读；创作任务共享轮询页面隐藏时停（含撤掉已排定时器），回到前台立刻补读一次；
  - 地址 `view` 参数认别名（如 `workbench`），无效值带 `project` 时进该项目工作台，不再静默回首页；
  - 实时预览画幅：工程 meta 到达前先按当前这一版成片的 `film.output` 宽高排版，竖屏不再先排一帧 16:9 再跳。
- **已通过（实时预览画幅）**：逐帧尺寸探针（竖屏 1080×1920 测试工程，1440×900）修前首帧 882×496（16:9）→ 233 ms 后跳成 393×699；修后首帧 398×707（9:16），之后只有同比例的布局缩放。
- **已通过**（隔离 8095/4174）：轮询探针（40 秒空闲可见 + 40 秒隐藏）修前可见 13 次（source/state 8、creation-jobs 5）、隐藏 5 次；修后可见 7 次、隐藏 0 次；回前台 3 ms 内补读，之后 8 秒间隔。`npx tsc -b --noEmit` 已通过；`npm run lint` 已通过；`tests/n9-fe-b-*.test.mjs` 10/10 已通过。
- **已查验，非前端问题**：竖屏实时预览只显示左上一块 = 口播工程 `TalkingCut.tsx` 竖窗参数错（前端三种画幅实测铺满）；控制台 NaN marginTop = 工程 `Product.tsx` 的 Sheen 收到百分比高度。转 N-SK-KIT / N-SK-FLOW。
- **未执行**：制作中自检帧与计时的真实 Agent 截图验收。
- `creationClient.ts` 空任务对象（F1 遗留）由 N-FE-A 修复，本分支未改该文件。
### 2026-11-27 · 第九轮 N-SK-KIT：动效组件包 kit v2（逐字字幕、口播剪辑、卡点、产品展示）

- **已实现**（组件 API 见 `backend/remotion/kit/v2/README.md`，依赖取舍见 [决策记录](docs/decisions/2026-11-27-kit-v2-运行时依赖.md)）：
  - 口播：`TikTokCaptions` 逐字高亮 + 关键词色；分页与页内换行共用一套断点规则（不切叠词、常用双字词、关键词，「的了呢」不放行首）；`buildTalkingCut` / `TalkingCut` 按字幕 + 声学静音剪语气词与长停顿，源片与成片帧率不同也对得上（RC6）；人名条、关键词卡；
  - 音乐：节拍纯函数（`cutsOnBeats`、`clipBeats` 截段平移）、`BeatCut`、`SongClip`、`AudioViz`，霓虹触发组件按整片帧号 + `atMs` 定位；
  - 产品：`ProductHero` 整件不裁；`SpecCallout` 一侧放不下整体翻边、两侧都不够时收窄按词折行，新增 `avoid` 产品框——说明或引线会压到产品时拐点自动抬到产品顶上方（`calloutElbowY`）；`LogoReveal` 深底自动加底板、白底图去白；`PriceEndCard` 结尾停留；
  - 通用：`checkFits` 片长放不下报错、片尾空画面告警（RC9）；尺寸参数只收数字（`toRatio`，字符串 / NaN 中文报错）；
  - 新项目起步骨架默认 `"kit": "v2"`，已有项目仍按锁定版本解析，v1 内容不变；
  - 后端：进成片的音视频附件额外写 `public/analysis/<资产名>.beats.json`（完整拍点）与 `.silences.json`（ffmpeg 静音区间），资源清单附 kit v2 读取写法；写失败只记日志、不阻断创作；
  - 依赖：前端显式声明 `@remotion/captions`、`@remotion/media-utils`，桌面打包清单与资源校验同步。
- **已测试（隔离工作目录用 `render-project.mjs` 实际出片，联系表与关键帧已查验；演示片不入库）**：
  - 口播（25fps 横屏 → 30fps 竖屏，27.9s）：5 字互相关实测音画 / 字幕最大偏差 63ms（固定偏移、无漂移）；13 页字幕页内换行全部落在词边界，旧版「按月领工 / 资」「普普通 / 通」不再出现；自评 6.5/10；
  - 音乐（截 60–88s）：43 个切点 100% 在 ±2 帧内，能量递进到高潮段最强，无黑段，drop 闪白 0.3s 退净；自评 7.3/10；
  - 产品（15s）：主体不裁、无黑段、价格卡停留约 2.5s；「36h」标注不再压耳机；自评 7.1/10。
- **未执行**：kit v2 进特效库——下一轮做正式导入路径（kit/v2 组件目录 JSON + 后端新来源 + 前端来源类型）；桌面安装包构建与安装后渲染；真实 Agent 使用 kit v2 的整轮创作。
- **已知问题**：关键词卡副标题偏小；口播素材自带的烧录字幕只能压暗，kit 没有遮挡方案；三片构图变化少、开头缺钩子（属演示编排）。
- **门禁**：后端构建副本全量 `mvn -o test` 1080 项：1 失败 0 错误 39 跳过；唯一失败 `AssetApiTest.pathImportReportsUnavailable`（期望 404 得 403）是本机 `/tmp/x.png` 真实存在所致，用 bwrap 私有 /tmp 单独重跑 `AssetApiTest` 10/10 已通过；跳过项未逐项核对（推断为副本缺示例视频、未开 live 测试）。`node --test backend/src/test/*.test.mjs` 51/51 已通过（其中 kit v2 纯函数 20/20）；kit v2 `tsc --noUnusedLocals --noUnusedParameters` 已通过；`node scripts/verify-docs-sync.mjs --working-tree` 已通过。

### 2026-11-27 · 第九轮 F1：出片前可渲染性检查、刷新后技能显示「沿用」

- **已实现**（契约见 [skills.md §3.1 / §8](frontend/docs/contracts/skills.md)）：
  - 出片前检查：会出片且改过工程的轮次，写回前试渲染首、中、尾 3 帧；不占 Agent 自检次数；
  - 渲染不出来时，把精简报错（带出错文件和行；没有栈的 TDZ 报错按名字回源码找声明行）回灌给 Agent 修一次；修好后需求核对按新代码重新核对；仍失败则 `render_check_failed`，白话说明，改动留在工作稿，不跑整片渲染；
  - 指引 v14：结束一轮前至少截一帧，截帧报错要修好再交付；
  - 技能沿用：`GET /api/projects/{id}/skill-choice`；前端默认「沿用」，对话页与工作台显示「技能 · 沿用：xxx」，首页无项目显示「技能」；显式「自动」带 `skill: auto`，后端不再沿用旧技能。
- **验收中发现并修复**：
  - 首次真实验收时回灌报错没有出错位置——选合成（`--meta-only`）阶段抛的 TDZ 没有任何栈；`describeRenderError` 增加按名字回源码找声明行（新增 Node 单测）；
  - 回灌修好后需求核对仍显示「0/2 无法核对」——写坏那一版读合成规格同样报错；修好后重新核对一次（新增 `RenderCheckTest` 用例）。
- **已测试（隔离 8094/4173，真实 Agent；后端自检次数设为 0，复现「一帧没截就交付」）**：
  - 正常路径：检查 46 秒通过、不回灌、出片；
  - TDZ（按指令在模块顶层先用后声明）：检查拦住 → 回灌（报错带「src/Scene.tsx 第 16 行声明了 Hatch」）→ Agent 修好 → 检查 31 秒通过 → 需求核对重新核对 2/2 → 出片 v1、界面「需求核对全部通过」；
  - 刷新：对话页与工作台显示「沿用：remotion-best-practices」，首页显示「技能」，截图已查验；
  - 「回灌后仍失败」分支：故障注入时 Agent 没理会「保持错误写法」的指令、照样修好，真实环境**未执行**到；由单测 `stillFailingEndsWithPlainReasonAndKeepsDraft` 覆盖（白话文案、不跑整片、改动保留）。
- **已知问题（未修）**：一次真实创作中对话页出现「制作结果尚未完成确认：Cannot read properties of undefined (reading 'projectId')」（`creationClient.ts` 轮询拿到空任务对象），后端实际已出片、刷新后正常；该文件本轮未改，推断非本轮引入。
- **门禁**：后端隔离副本全量 `mvn -o test` 1074 项 0 失败 0 错误 24 跳过（跳过为副本缺示例视频、未开 live 测试；基线 88dd918 在主检出为 1060 通过 2 跳过）；后端 Node 桥接测试已通过；前端 tsc / lint 已通过，技能相关 node 测试 12/12 已通过（全量并发跑有 38 项超时，单独串行重跑全部通过）。

### 2026-11-27 · 第九轮 L2：技能直接驱动创作

- **已实现**（契约见 [skills.md](frontend/docs/contracts/skills.md)）：
  - 导入即可用：skill 包里每个 `SKILL.md` 导入后立即进入 `GET /api/skills`，默认启用，可单独停用；
  - 创作请求的 `skill` 字段：不带 = 自动（项目已选用的沿用，否则把清单交给 Agent 匹配），`none` 不用，技能 id 指定；技能原文只读复制进工作副本 `.fengmotion/skills/`；任务结果返回本轮实际用的技能；
  - 指引 v13：模糊需求的首轮先对齐方向（理解 + 提问表单，不写工程），可出 2–4 张方向样帧；用户答过表单、选了样帧或说「直接做」后必须开始制作（`DirectionContext`）；新增「通用 skill 适配」一节；
  - 样帧收集进项目 `.fengmotion/sketches/<requestId>/`，`GET .../creation-jobs/{rid}/sketches/{id}` 读图；
  - 前端：首页、对话页、工作台三处技能选择；回复上方标注本轮技能；样帧卡（点选后「已选」、按钮禁用，刷新后照样成立）；提问卡「已回答」；只提问轮次不显示空成片卡；导入成功提示技能数。
- **验收中发现并修复**：
  - 首轮回复写了「画面上会给几版方向供你看图选」，实际一张样帧都没出。指引补一句：没写出 `sketches.json` 就不得提样帧；
  - 选样帧后的需求核对把「技术分解」当成必须上屏的文字。`RequirementChecks` 对 `[form answers` / `[sketch` 开头的消息只取时长与画幅，不取引号文字和数值（新增单测）；
  - 代码注释引用的「契约 skills.md」此前不存在，样帧接口还被标成 §15。已补契约并改正引用。
- **已测试（隔离 8091/5174，真实 DeepSeek，导入 `remotion-dev/skills` 14 个技能）**：
  - A：首页选 `remotion-create`，发「给我的无线耳机做个宣传视频」。请求带 `skill`，37 秒回提问卡，标注「你指定」，无空成片卡；
  - B：提交提问卡后显示「已回答」，下一轮请求不带 `skill`，后端沿用（「沿用本项目」），290 秒出片 v1（15 秒竖屏，需求核对全部通过）；
  - A2：技能选「自动」，要求先看样图。143 秒出 3 张样帧（暖木静物 / 技术分解 / 奶油海报），全部读图成功。Agent 这轮没选任何技能，所以没有技能标注；
  - C：点「技术分解」，发出 `[sketch — tech] 用「技术分解」这个方向`，卡片「已选」、按钮全禁用，后端直接开做、不再提问；刷新后仍为已选，不触发新请求。
- **已知问题（未修）**：
  - C 这一轮出片失败：「Cannot access 'Hatch' before initialization」。Agent 写的 `Kettle.tsx` 在模块顶层的 JSX 常量里引用了下方才 `const` 声明的组件，且这一轮一帧都没截（`qa/passes/` 为空），自检没拦住；
  - 刷新后对话页技能控件回到「自动」（选择只在前端内存），实际仍沿用项目技能，回复标注是准确的。
- **门禁**：
  - 后端隔离副本全量 `mvn test`：1048 项，0 失败，1 跳过；
  - 前端 `tsc -b` 通过，`lint` 0 错误 / 告警 168（与上一轮持平），`node --test` 403/403，`npm run build` 通过（仅包体积提示）；
  - 未执行：浅色主题与窄窗截图、工作台右栏技能控件的真实操作；
  - 部署状态：未提交时记于此处，以提交记录为准；8090 开发后端与桌面安装版未更新。
### 2026-11-27 · 第九轮 L3：口播逐字转写（最小后端能力）

- **已实现**：上传含人声的音频/视频进创作时，后端本地离线转写（FireRedASR2-CTC + silero-vad v5，Apache-2.0 / MIT，可商用分发），写 `public/captions/<资产名>.json`（Caption[]）与 `.srt`，资源清单给全文、句子时间与读取写法；用户上传 `.srt` 直接解析不跑模型；纯音乐判无人声不写；sha256 缓存；模型首次使用时后台下载到数据目录，未就绪如实写原因不阻塞创作。桌面打包带上 `tools/asr`。
- **弃用 SenseVoice / CT-Transformer 标点**：FunASR 自定义模型许可写明仅供参考学习、可单方修订，不适合商用分发；sherpa-onnx 的无版本 `silero_vad.onnx` 也换成来源明确的 v5。决策见 [docs/decisions/2026-11-27-口播转写模型选型与许可.md](docs/decisions/2026-11-27-口播转写模型选型与许可.md)。
- **修复（实测发现）**：换 v5 后相邻语音段补边重叠、VAD 在字中留 66 ms 缝，导致重复字；改为短缝合并 + 每字只归属一段，准确率回到 97.6%。
- **已通过**：`mvn -o test`（副本，1048 例 0 失败，跳过 2）、`node --test backend/tools/asr/test`（10 例）、desktop `backend.ts` 类型检查。
- **已查验（隔离 8092，真实 Agent）**：29 秒口播去语气词字符准确率 97.6%、句首误差均值 0.26 s；91 s / 60 s 纯音乐判无人声；工作副本出现 136 字 Caption JSON 与 7 句 SRT，Agent 生成的字幕代码按该 JSON 取时间；用户 SRT 去标签后写入；`fetch(staticFile('captions/…json'))` 写法经最小工程截帧实测可读到 136 条。Agent 写完即取消，未出片。
- **未执行**：桌面安装包实际打包与安装态转写；Windows / macOS 上的 sherpa-onnx 原生包；超过 10 分钟或多人对话、方言、英文为主的音频。
- 部署状态：仅源码（worktree 分支），8090 未更新。

### 2026-11-26 · 第八轮：真实需求再摸底与补强

- **摸底（隔离 8091/5174，真实 DeepSeek）**：
  - 多镜头局部修改：在 20 秒四镜头片上，只改数据镜头（`scope.timeRange` 10.4–15.5 秒），80 秒完成，只有 `S03Numbers.tsx` 一个文件变化，其余镜头的源码哈希不变。已通过。
  - 发现的问题：
    - 首页带音频的需求被自动发送拦下（只认图片），之后页面回到首页；
    - 打开首页立即发送，引擎还在检测就被误判为「未接入」；
    - 自检轮数不受控（竖屏片 16 轮、12 分钟）；
    - 成片与需求不符，自检没有发现（进度条要求停在 1/30 却全满；配文不是需求原话；回复里的切点与成片不一致）；
    - 模型听不到音乐，只能相信用户写的 BPM；
    - 多个渲染同时进行时，Remotion 打包服务端口冲突导致渲染失败。

#### J1：首页发送链路与地址栏（前端）

- **已实现**：
  - `homeAutoSend` 放行 §12.6 列出的音视频（修改工程时）；
  - 首页引擎还在检测时按发送，提示「正在检查引擎…检查完成后自动发送」，不再误报「未接入」（`home/model/homeSendGate.ts`）；
  - 模型目录未加载完时不带本地默认模型名，交给后端用默认模型（`useComposerModel.requestModel`）。此前会被后端以「模型不在目录中」拒绝；
  - 视图、项目、会话同步到地址栏（`app/appLocation.ts`）：换视图用 pushState，可以后退；同一视图里换项目或会话用 replaceState；刷新或 Electron 重载后回到原处；
  - 附件用途切换（`UploadPurposeSelect`）：图片和视频默认「放进画面」，音频默认「用作音频」，可以改为「仅参考」。
- **「被带回首页」的原因（推断）**：页面整页重载后，视图没有记在地址栏里，于是退回启动视图（首页），首页草稿又从本机读回。现在视图写进了地址栏，刷新后会留在原处。重载本身由什么触发，没有查实。
- **已测试**：`j1-home-send-gate`、`j1-app-location`、`j1-upload-purpose` 单测。隔离环境实测：探测延迟 5 秒期间点发送，探测完成后自动发出；mp3 附件以 `purpose:audio` 自动发出；刷新后停在同一会话。

#### J2：自检硬上限 + 需求核对 + 指引 v12

- **已实现**：
  - `render-project.mjs --stills` 在工作副本里累计调用次数（`stills-budget.mjs` / `StillsBudget`）：新建任务最多 6 次，修改类最多 3 次，用完返回中文提示，退出码为 3；
  - `RequirementChecks` 从需求原文和本轮修改里提取引号文字、数值、时长、画幅，写入 `qa/requirements.json`，并作为「必须满足的具体项」交给 Agent；出片前对照源码和合成规格核对，有缺失就回灌补一轮（最多一次）；
  - 结果写进任务结果的 `checks` / `stillsUsed` 字段，契约见 §15；
  - 成片卡显示「需求核对 N/M · 缺：…」或「需求核对全部通过」；
  - 指引 v12：说明自检上限是硬限制，回复里的时间点和数值必须来自工程常量。
- **主智能体补充**：核对提示里加了一条，分数、百分比、进度在画面上的长度要和数值成比例。原因是实测时进度条写着 1/30 却画满了整条，核对只能确认这串字存在，判断不了画面比例。
- **已测试（合并后整体验收）**：竖屏早起挑战 4 分 20 秒出片（上一轮 12 分钟），自检 3 次，核对 6/6 通过，成片卡显示「需求核对全部通过」。但进度条仍然画满了。源码根因是 `pct = (grow / (1/30)) * 100`，结尾恒为 100%，Agent 只信注释里的「终点严格是 1/30」，没在自检帧里发现。这条比例提示是之后才加的，还没重跑验证。

#### J3：上传音频节拍分析

- **已实现**：`AudioBeatAnalyzer` 用 ffmpeg 把音频解码为 PCM，测出谱通量起音、BPM（含置信度）、拍点、4/4 重拍和响度段落，按 sha256 缓存；分析失败不影响创作。`BeatBrief` 把这些写进 `resources-in-use.md`，资源证据接口返回 `beats` 字段，契约见 §14。指引里加了一句：节拍以系统测得的数据为准（由主智能体合并）。
- **已测试**：`AudioBeatAnalyzerTest` 8 项（90/120/140 BPM、带前奏、纯持续音、缓存、无 ffmpeg 降级、无音轨），BPM 误差 ≤ 2，拍点偏差 ≤ 40ms。
- **已测试（合并后整体验收）**：首页上传 mp3，需求里不写 BPM，6 分半出片，成片带音轨。Agent 用分析结果写了 `timing.ts`（120 BPM、24 拍、重拍 0/2/4/6 秒）。抽帧核对：1.95 秒仍是「灵感」，2.05 秒切到「草图」，4 秒、6 秒的切换也都卡在重拍上。

#### 主智能体：渲染端口冲突

- **已实现**：`render-shared.mjs` 先向系统要一个空闲端口（`freePort`），再固定传给 `selectComposition` 和各渲染调用。此前 Remotion 默认从 3000 起找空闲端口，多个渲染同时启动时会抢到同一端口而失败。
- **已测试（合并后整体验收）**：卡点片和竖屏片两条任务同时制作，并伴随各自的截帧自检，都顺利出片。

#### 第八轮门禁（合并后）

- 后端隔离副本全量 `mvn package`：1036 项，0 失败，1 跳过；后端 node 测试 27/27；比例提示改动后定向跑 36 项（RequirementChecksTest、AgentGuide*、ModuleLayoutTest），已通过。
- 前端 `tsc -b`、`lint`（0 错误 / 告警 168）、`node --test` 396/396、`npm run build`，已通过。
- 未执行：浅色主题和工作台 compact 下成片卡核对行的截图；比例提示的真实重跑；音视频「仅参考」的真实出片。
- 部署状态：已提交 `12b0de0`（分支 `feat/core-flow-workbench`，未推送）；本机 8090 开发后端已换成该提交构建的 jar（旧 jar 已备份），重启后健康检查与任务接口新字段已查验；5173 开发前端读源码，自动生效。桌面安装版未更新。

### 2026-11-26 · 第七轮

#### H1：用户上传的图片 / 视频 / 音频进入成片

- **已实现（后端）**：创作请求 `references` 支持 `kind:'upload'`（`fileId`、`purpose`），契约见 [frontend-cross-module.md §12.6](frontend/docs/contracts/frontend-cross-module.md)。`creation/service/UploadReferences` 做校验，不合法一律 400 `reference_invalid`：类型白名单按落盘扩展名并核对文件头，不收 SVG；单个 64MB、合计 256MB、最多 6 个、不得重复。随后读取宽高（图片读文件头，音视频走 ffprobe）。执行时复制进 Agent 本轮实际工作的副本（`SourceDraftService` / `SourceTargetService` / 对话流 `SourceEditSession`）：画面、音频用途进 `public/uploads/<安全名>`，随改动写回工程并进入源码指纹与版本快照；仅参考、资料用途进不写回的 `reference-uploads/`。同内容复用，同名不同内容加后缀，符号链接或越界拒绝。`resources-in-use.md` 写清文件、尺寸、用途和 `staticFile('uploads/…')` + `<Img>/<OffthreadVideo>/<Audio>` 用法。`SourceEditSession.markPrepared()`：Agent 没改代码时，只多出附件不算改动。对话流 `/stream` 同样放置附件，只提问模式只放只读目录，原有 inline 图片保留。
- **已实现（前端）**：首页、对话的已上传附件经 `uploadReferencesOf` 进入创作请求，发送拦截放开到上述视频、音频类型。工作台输入框「+」新增「上传图片 / 视频 / 音频」，上传完成后加入引用条，上传中拦住发送，失败如实提示。首页附件卡片修好：png 显示缩略图（原因是首页附件没有预览字段，选「文件」入口时 kind 被强制为 file）。
- **已测试**：后端 `UploadReferencesTest` 9 项（缺 fileId、类型不对、内容不符、超量、重复、复制与去重、符号链接越界、对话流只提问）+ `SourceDraftUploadTest` 2 项 + 相关旧测试与 ModuleLayoutTest 通过（隔离副本）。前端 `tsc -b`、`npm run lint`（无新增警告）、`node --test` 376/376 通过。
- **已测试（隔离 8092/5175，真实 DeepSeek）**：首页上传 `logo-playfast.png` 后发送品牌片头需求，约 4.5 分钟出片 v1（Agent 230 秒）。抽帧确认画面里是上传的橙色 Logo 本身，工程 `public/uploads/logo-playfast.png` 与原图逐字节一致。工作台上传绿色徽标要求放到右下角：75 秒落工作稿（edited），出片约 20 秒得到 v2，抽帧可见右下角徽标；v2 的源码快照含 `public/uploads/badge-green.png`。
- **未执行**：音频、视频附件的真实出片；对话流 `/stream` 修改工程路径的真实 Agent 实测（只有单测）；附件卡片上「仅参考」用途下拉未做，上传默认用于画面或音频，后端已支持 `reference`。工作台会沿用上一轮保存的引用，因此第二轮请求仍带着上一轮的 Logo 引用；同内容复用，不会重复复制。

#### H2：动效组件包 `@fengmotion/kit` + Agent 指引 v11

- **已实现**：`backend/remotion/kit/v1/` 提供 CountUp、BarChart、LineChart、TextReveal、StaggerIn、FeatureCard、LogoReveal、SceneSequence（淡入/推移/擦除/缩放转场）、SafeArea、CenterGrid、layoutGuide，只依赖 remotion 与 react。最终渲染、截帧自检和实时预览三处打包都能解析导入名；`film.config.json` 的 `kit` 字段锁定版本，未写时按 v1；渲染结果 `dependencies` 记录 `vN+哈希`。方案见 [决策记录](docs/decisions/2026-11-26-motion-kit.md)。
- **已实现**：最终渲染与 `--stills` 打包时显式指定 `rootDir`/`publicDir` 为工作副本，`staticFile()` 稳定取项目 `public/`。修复轨道采集适配器的重渲染死循环：此前任何 `Img + staticFile` 工程都报 React #185。
- **已实现**：指引升到 v11，新增组件包表（附源码路径）、版面规则（安全区和字号建议值）、自检预算（通常 2–3 轮，最多 5 轮，超出就带着已知问题出片并说明）；素材段未改。起步骨架的 `Scene.tsx` 改为演示从 kit 导入，并写入 `kit: v1`。
- **已测试**：`backend/src/test/motion-kit.test.mjs` 5 项通过，后端 node 测试共 22/22；隔离副本定向 Maven（AgentGuide*、ModuleLayoutTest、LivePreview*、ProjectFilmConfig 等，共 136 项）通过。演示工程 16 个关键帧已逐张查验，无裁切、无错位，中文正常。
- **已测试（隔离 8093，真实 DeepSeek）**：
  - 数据片：334 秒出片，自检 2 轮；终值 5.4/13.4/25.6/31.6/40.9/50.0% 全对，2025 那根高亮，结论句也有。但柱状图是 Agent 自写的，只用了 kit 的 TextReveal，因此补上了指引里的 kit 源码路径。
  - Inkwell 宣传片（指引已补源码路径）：531 秒出片，自检 3 轮以上；4 个镜头都从 kit 导入（SafeArea、CountUp），「120万」完整，版面居中饱满。开场标点的留白偏大。
  - 基线 v10：两条都超过 20 分钟未出片，且数字组件损坏。
- **未执行**：桌面安装包内的 kit 拷贝与 Windows/macOS 实机（只改了 `prepare-backend-resources.mjs` 的拷贝与校验，并通过了语法检查）；kit 未覆盖的特殊画面仍由 Agent 自写。

#### H3：制作排队与过程画面

- **已实现**：任务视图新增 `queued` / `queueAhead` / `startedAt` / `progressFrame`，新增 `GET …/creation-jobs/{rid}/progress-frame`，返回工作副本最近一次自检帧（宽 ≤ 640，ETag，只往前走，严格路径边界），契约见 [frontend-cross-module.md §13](frontend/docs/contracts/frontend-cross-module.md)。前端运行中卡片显示过程画面与「第 N 轮检查 · 刚刚」；排队显示「排队中 · 前面还有 N 个」，计时不走，可取消排队；制作超过 10 分钟给一句温和提示。
- **已测试**：后端 `CreationJobsQueueTest`、`CreationProgressFramesTest`（路径边界、无帧、任务结束、排队位置）；前端 `tests/h3-creation-queue-frame.test.mjs`。
- **已测试（隔离 8094/4173，真实 DeepSeek）**：12 秒三行标语开场 279 秒出片，过程中卡片里的画面随自检从第 1 轮更新到第 3 轮。API 占住 2 个并发后从界面提交第三条：显示「排队中 · 下一个就是你」与「取消排队」，约 2 分钟后前一条完成，自动转为「正在读需求」。接口层另测 3 条连提，第三条 `queued=true`、`queueAhead=0`，随后转为 running 并出片。
- **未执行**：浅色主题与 1024 窄窗下的过程画面截图；工作台左栏 compact 变体的实机截图。

#### 第七轮小结

- 对照组：旧指引 v10 下，20 秒四镜头宣传片和 15 秒柱状图数据片都在 20 分钟时超时失败（`等待 Agent 完成超时（1200 秒）`），一条没出片；数据片自写的数字滚动组件把数字截成半个。v11 + 组件包下两条分别 334 秒、531 秒出片，数字正确。
- 合并后整体验收（隔离 8091/5174，三块合在一起的新包，已通过）：首页上传 Logo 发品牌片头需求，5 分 20 秒出片 v1；过程中卡片的过程画面从第 1 轮更新到第 4 轮；成片抽帧可见上传的橙色 Logo 原图，源码 `staticFile('uploads/logo-playfast.png')`。
- 合并后门禁（已通过）：后端隔离副本全量 `mvn package` 1011 项 0 失败 / 1 跳过；后端 node 测试 22/22；前端 `tsc -b`、`lint`（0 错误 / 告警 168）、`node --test` 376/376、`npm run build`；`verify-docs-sync --working-tree`。
- 已知问题：某次自动化测试里提交 7 秒后页面整页重载回到首页（任务照常在后台出片）；之后 3 分钟复现未出现，推断与开发服务器有关。应用页面状态不进地址栏，重载即回首页，记为后续项。
- 部署状态：仅源码，未提交；8090 与桌面安装未更新。

### 2026-11-26 · 第五轮：工作台功能实测打通 + 重排

- **补记（作者反馈）**：第四轮统一消息渲染时漏传了工作台头像 `EyeTracker`，已经恢复：`AiMessageBlock` 新增 `avatar` 槽，只有工作台左栏传入，对话页不变。截图已查验。

- **摸底**（只测不改）：
  - 功能实测员在隔离环境（8091 / 5174）用真实 Agent 跑了 5 轮修改，逐个控件分为四档：通 / 半截 / 坏 / 冗余。
  - 排版审查员截了 27 张图，出了重排方案和线框图。
  - 结论：
    - 能用：整片修改、点选元素直接改属性、工作稿出片、版本切换、对比、导出、停止。
    - 坏了：「只提问」照样改工程；成片模式下修改直接出新版本，还会把未出片改动一起打包；时间段目标会丢，旧选区还会被恢复；框选和引用当前帧基本不能用；「请求批准」是假控件；要求 / 执行 / 审阅三个页签数据为空。
- **冻结接口**（契约 §12）：
  - 只有「修改工程」（默认）和「只提问」两种模式；只提问的消息带 `mode:"ask"`，后端强制只读。
  - 创作任务新增结构化 `scope`：timeRange、region、frame、atMs、帧尺寸。
- **后端**：
  - 只提问在一次性副本里运行，结束后丢弃改动，不出片，结论记为 `skipped`；`mode` 存在消息上。
  - 新增 `CreationScope`：校验范围，以结构化段落写进 Agent 提示（只改范围内可见内容，不改会波及范围外的共享常量，找不到对象就追问），结果回显 `result.scope`；指引升到 v10。
- **前端 · 发送与目标**：
  - 统一的发送判定，对话页和工作台共用。
  - 输入区只显示一颗目标胶囊，它就是实际提交的目标。
  - 恢复草稿或切换版本时，核对后作废旧选区。
  - 工作台所有修改都走 draft + baseVersion + sourceHash，并带 `scope`。
  - 隐藏「请求批准」；占位词随模式变化；停止后的提示如实。
- **前端 · 左栏**：
  - 页头合成一行（项目 ▾、会话 ▾、↗完整对话）；页签改为「对话 / 版本 / 记录」。
  - 「记录」改读后端的创作任务和出片任务；「创作要求」改为抽屉，读 `prompt.original.md` 和 `corrections.md`。
  - 工作台里的成片卡改成紧凑一行；长回复折叠；工具记录剥掉临时路径。
  - 删除 `TaskRecordPanel`、`BriefPanel`、`WorkbenchReviewDesk`、`BriefDetailWorkspace`。
- **前端 · 右侧**：
  - 顶栏分三组：画面工具 / 版本 / 交付；「● 未出片 [出片]」作为主按钮；不可用的工具不显示。
  - 删掉「本轮说明」浮条，改为画面外的状态行。
  - 引用当前帧：实时、成片两种模式都按播放头截帧（live-preview harness 兼容地新增截帧消息）。
  - 框选：成片模式修通，坐标换算成视频像素。
  - 对比显示「v2 ↔ v3」并对齐当前时间；时间线去掉多余标签，全工作台统一 m:ss.s。
  - 窄于 1100 时控制台改为抽屉。
  - 成片模式只保留时间线一套播放条。
- **真实验收（隔离环境，已通过）**：
  - 只提问「背景是什么颜色」：36 秒，源码指纹前后一致，结论 `skipped`。
  - 拖选 3.0–4.3 秒，「三个方块轻微放大再回落」：68 秒，结果为 `edited`，`result.scope` 正确回显；Agent 回复写「只改了 3.0–4.3 秒这三个方块的缩放……其余都没动」。
  - 点「出片」：15 秒得到 v4，目标胶囊自动回到「v4 整片」。
  - 后端 B6 另测了越界 scope 返回 400，只读时源码 5 个文件哈希一致。
- **门禁**：
  - `npx tsc -b`、`npm run lint`（0 错误，告警 178 → 168）、`node --test` 362/362、`npm run build`，均已通过。
  - 后端副本定向 19 类 109 项已通过。提交 `56a398f` 后，G2 在隔离副本跑后端全量 `mvn -o test`：990 项，0 失败 / 0 错误 / 1 跳过（真实 provider 可选项，需 `FENGMOTION_LIVE_TEST=1`），已通过；`node --test src/test/*.test.mjs` 17 项，已通过；无回归，未改源码，副本 `package` 成功。
- **收尾 G1（已完成，仅源码未提交）**：
  - 首帧空白：打开工作台或切换版本时，定位到首个有主体的帧（缩略图边缘占比判定，纯色 / 渐变背景不算），判不出就退到片长 40%（与成片卡封面一致）。实时与成片一致；按播放时若还停在自动定位处先回到 0；用户手动定位过就不动。已通过：隔离 5174 浅色实测，三方块 1.0 秒、圆环 1.0 秒、标题（黑场淡入）0.25 秒，实时与成片读数相同；单测 `tests/r6-g1-opening.test.mjs`。
  - 出片后自动播放：根因是顶栏「出片」成功后不广播 `project-rendered`，实时模式下自动播放又直接放弃。现在会广播，工作台退出对比、回到跟随最新版本；实时 seek(0) + play，成片先有声播放，被浏览器拦下就静音重试，仍被拦就提示点播放键。已通过：route 模拟 render-jobs / scene/versions 得到 v5（未真实渲染，工作稿是干净的），实时播放头 1.2 → 2.7 秒，成片 1.19 → 2.68 秒。推断：无头 Chromium 没有拦截有声播放，静音重试分支只做了代码检查。
  - 遗留清理：删除 `TaskDetailWorkspace` 及 `canvasView` / `briefSection` / `_reviewTab` / 任务记录选择状态（「记录」页签不再替换画面）；`review.record` 停写（读取方 `roundSummaries` 无消费者），旧数据仍按原格式读入；删除无引用的 `.wb-assistant-heading`、`.wb-console-session{,-label,-single}`。
  - 截图核查（浅色 1440 / 1280 / 1024、控制台抽屉、时间线选区、对话页两种模式）中修了两处：成片模式打开仍停在 0 秒（视频未就绪时不再重试定位）、时间线「轨道未确认」只有一个圆点没有文字（补「轨道未核对」）。已查验：对话页「修改工程 / 只提问」胶囊高亮与占位词正确，「请求批准」不可见，只有一个「+」。
  - 门禁：`npx tsc -b`、`npm run lint`（0 错误，告警 168）、`node --test` 369/369 已通过；`npm run build` 按要求未执行。
- **仍未完成 / 未验证**：
  - 本轮没有真实点「出片」（三方块工作稿无未出片改动），出片链路只用模拟响应验证。
  - `useReviewOpinionLocate` 里的意见回看函数已无调用方，留待后续清理。
  - F4 收尾子代理中途撞到用量上限，只完成了：合并为一个「+」、时间格式统一、气泡不重复范围、成片单播放条。
  - 浅色主题和 1024 窄窗只抽查过；对话页的模式和占位词没有截图。
- **部署状态**：
  - 仅源码，未提交；5173 / 5174 开发版已热更新；隔离 8091 已换新包。
  - 8090 与桌面安装未更新。

### 2026-11-26 · 第四轮：在隔离真实环境打通核心创作链路

- **起因**：作者指出核心创作没打通、对话界面有两套渲染。前三轮验收都在全量假接口下进行，从没用真实 Agent 走过完整流程。
- **方法**：另起一套与作者数据完全隔离的环境——后端副本用当前源码现编，跑在 8091，数据目录和项目目录都是临时目录；前端副本跑在 5174，只连 8091。用真实 Agent（DeepSeek）从首页一路跑到出片和修改。全程拦截 8090，没有一次请求到达作者真实数据。
- **实测找到的断点（改前）**：
  - 首页创作走后台任务，渲染成带边框的纯文本进度框，完成后又换成另一种样式；工作台左栏和对话页是两套消息实现。
  - 出片后对话里看不到成片，底部仍显示「尚无版本」，发送后原话不清空。
  - 全新环境刷新后整个应用停在「本机创作记录尚未载入：项目不存在」：内置演示工作流关联的示例项目在新环境不存在，同步返回 404。
  - 工作台默认的实时画面白屏，报「Maximum update depth exceeded」。
  - 5 秒标题卡用了 730 秒：新项目没有骨架，Agent 不知道依赖是共享的，自己装依赖，又用浏览器 mock 截帧。
- **修复**：
  - 对话页与工作台左栏共用 `AiMessageBlock`，创作任务回合与流式回复同一套渲染。运行中显示真实阶段、用时和停止（接 `creation-jobs/{id}/cancel`），完成后原地过渡。
  - 新增成片卡 `RenderCard`（出片 / 只改工作稿 / 失败三态）；出片后通知工作台刷新，目标胶囊显示 vN。
  - 发送即清空草稿；没发出去时放回原话。工作台失焦时回写旧文字的问题一并修掉。
  - 本机记录同步：关联项目不存在时不挂项目保存；渲染期写入的通知延后。
  - 实时预览外壳按内容比较 `defaultProps`，修掉无限登记的根因；工程代码加错误边界；实时出错或未就绪时先播成片。
  - 后端：起步命令 `project-starter.mjs`，生成的骨架带占位标记，`ProjectFilmConfig` 发现标记即拒绝出片；`render-project.mjs --stills` 静图自检；Agent 指引升到 v8，写清共享依赖、起步与自检命令、面向创作者的最终回复；作业 `phase` 细分为 `analyzing → editing ⇄ checking → rendering → completed`；续聊历史包装语不再写成会话标题。
- **复查后补修（第二批子代理）**：
  - 工作台「提问」分支原本自己写了一套流式回复处理，现在与对话页共用 `chat/services/serverReplyStream.ts`。
  - 工作台发送后输入框偶发不清空（停止键状态翻转使输入框重建，旧文字被写回草稿），已修。
  - 引用去重：不再出现「整片工程修改、整片工程修改」，也不再弹错位的「已就…发起提问」。
  - 删掉插在一问一答中间的上下文用量条；包装语标题按「未命名对话」显示。
  - 成片卡未播放时停在约 40% 处的画面作封面。
  - 后端：助手消息新增持久化字段 `render`（`render_json` 列，旧库自动补列），对话流和创作任务都会写入，刷新后「已出片 / 已改工作稿」仍在。
  - 指引升到 v9，最终回复不再出现「静态帧检查 / 源码已提交 / 后端校验」等内部用语。
- **真实链路验证（隔离环境，已通过）**：
  - 第二个新项目从首页一句话到对话里出现可播放成片卡用了 161 秒（子代理测速另一新项目为 317 秒，改前 730 秒）。
  - 点「在工作台打开」，实时画面正常，元素轨识别出「文字 / 图形」。
  - 工作台提修改「文字改暖金色、圆环 2.5 秒画完」，Agent 改工作稿；点「出片」18 秒得到 v2，版本切到 v2。
  - 刷新两次都能正常进入应用。
  - 最终复验，全新浏览器配置、新项目：
    - 首页一句话后 203 秒，对话里出现 v1 成片卡（封面是三个方块）。
    - 工作台发送修改后 +0.4 秒、+4 秒以及结束时，输入框都为空；引用只显示一条「整片工程」。
    - 刷新后，对话页接回了仍在进行的回复；结束后回复全部用画面语言描述，消息下挂着「已改工作稿，还没出片 · 在工作台查看」，库里的 `render` 是 `edited`。
    - 会话标题保持为用户原话。
- **门禁**：
  - `npx tsc -b`、`npm run lint`（0 错误，告警 178）、`npm run build`、`node --test tests/*.test.mjs` 334/334，均已通过。
  - 后端在源码副本里测试，避免碰到运行中的 jar：子代理定向 64 项、node 21 项，主智能体标题相关 4 个测试类，均已通过。第二批后端在副本补齐 `../frontend` 链接后全量 `mvn test` 974 项，0 失败 0 错误（1 项真实 provider 可选测试跳过），已通过。
- **未验证**：
  - 作者真实后端 8090 未替换 jar，已运行的实时预览进程要重启后才会用上新外壳（推断）。
  - 桌面安装态：起步和静图命令的路径填充未测。
  - 断网时的字体回退、Windows / macOS 未测。
  - 隔离环境没配语义检索密钥，检索退回字面匹配。
  - 「只提问」模式后端并不限制 Agent 改工程，界面已不再写「不修改」，但真正的只读还没做。
  - 工具记录里仍显示工作稿副本的临时路径（`/tmp/fengmotion-scene-edit-…`），旁边已有文件名胶囊，路径属于冗余信息。
- **部署状态**：
  - 仅源码，未提交。5173 / 5174 开发版已热更新；隔离后端 8091 已换新包。
  - 作者的 8090 与桌面安装未更新。

### 2026-11-26 · 前端第三轮打磨（作者裁决落地 + 摸底 → 子代理 → 主智能体验收）

- **作者裁决**：
  - 首页点「开始」后直接发送，不再停在草稿。
  - 侧栏「社区」和设置里的「插件 / 实验室」保留为规划中入口。
  - 默认仍打开首页。
  - 删除工作流旧的跳转接收逻辑：`fm-open-workflow-v1` 读取和 `autoRun` 链；同时删掉 `useRealModify` 已经恒为 false 的 `workflowRunning` 参数。
- **组织方式**：
  - 两个只读探针摸底：未测高风险路径；规划中入口、lint 真问题、三主题与窄窗。
  - 按写集派出 S1 对话、S2 工作台、S3 编辑器与交付、S4+S5 设置 / 工作流 / 三库。
  - 主智能体逐文件审 diff、读截图、重跑回归。`fx` 未改动；`reference` 只补了一行依赖数组。
- **首页直接发送**：
  - 对话页等草稿、附件和引擎都就绪后，走与发送键相同的路径，只发一次（按会话闸门，StrictMode 下不会重发）。
  - 引擎不可用、输入被锁、附件失败、发送报错或没能发出时停下，保留草稿与附件；原因只显示一处。
- **稳定性**：
  - 新增共享 `ErrorBoundary`。根节点渲染异常时显示「界面出错了」和「重试」，不再整页黑屏。
  - 编辑器分包加载失败时，在编辑器区域给出「重试」（真正重新请求分包）和「返回工作台」。
  - 编辑器本机保存失败时立刻返回会被拦截：先等保存落定，再决定是否离开。
  - Remotion 导出后向外网发的用量上报：库里没有关闭参数，网络失败的未处理异常降级为控制台警告，不影响导出结果。
  - 开发服务预构建 `@remotion/web-renderer`，修复开发版导出持续 504 的问题。
- **工作台**：
  - 「回到上一版」失败且服务端没给原因时，按冲突 / 5xx / 连不上给出兜底文案。
  - 同一条提示不再在画面浮条和底部状态条同时出现。
  - 删除 5 条项目空间栏遗留的死样式。
- **规划中入口**：
  - 用词口径：功能还没做 =「规划中」，后端缺能力 =「尚未接入」，运行时不可用 =「暂不可用」。
  - 侧栏「社区」的角标改成真实文字「规划中」（原先是伪元素「开发中」）。
  - 设置里「插件 / 实验室」标「规划中」，「创作与预览」标「暂未生效」，并补了读屏状态。
- **界面**：
  - 编辑器：图层时间分两行显示，两位数秒数不再截断；工具栏收成一行；背景颜色改为色块加十六进制值。
  - 工作流检查器：删除与关闭之间加分隔线，删除用危险色并提示可撤销；执行说明压成一行。
  - 发布页：「已接入」状态点改为成功色，展开箭头统一。
- **lint 真风险**：
  - 输入框卸载时的草稿保存，改用挂载时记下的元素，不再读可能已被置空的 ref。
  - 补齐 5 处 hook 依赖（`stopAiMessage`、`showProjectError`、`mapNodes`、参考片排序表）。
  - 锁住 `useTimelineManifest` 中有意加的失效键，防止后来的人删掉。
- **验证**：
  - `npx tsc -b`、`npm run lint`（0 错误，告警 187 → 178）、`npm run build`、`node --test tests/*.test.mjs` 308/308，均已通过。
  - 无头浏览器回归已通过，所有场景到达 8090 的请求都是 0：首页自动发送 4 场景、回到上一版 200/409/500/空错误体、编辑器分包 404 + 重试恢复、保存失败拦截、导出当前帧、工作流手动运行（演示和项目两种）、工作台 21/22（未过的 1 条是断言已过期：它检查的隐藏进度面板第二轮已删除）、编辑态 14/14、三库与交付 4 组。
  - 改后截图已查验。
- **未验证**：
  - 真实后端下的首页自动发送与「回到上一版」。
  - 生成试片视频在开发服务上的导出（导出当前帧已测过）。
  - Electron 打包后的表现。
  - 「没发出就停下」的路径只有单测覆盖。
- **部署状态**：仅源码，未提交；5173 开发版已热更新，桌面安装未更新。

### 2026-11-26 · 前端第二轮打磨（审计 → 顾问 → 子代理 → 主智能体验收）

- **组织方式**：
  - 先派三个只读审计子代理：界面视觉（51 张截图）、代码健康、功能与产品。
  - 再和顾问核对，定出本轮清单。
  - 之后由主智能体先收口共享底座，按写集派出 R2-A 工作台、R2-B 编辑器与发布、R2-D 对话与首页、R2-E 遗留链清理、R2-C 设置 / 工作流 / 三库。R2-C 两次撞到用量上限，后拆成 C1 工作流画布、C2 三库与待发送补完。
  - 主智能体逐文件核对写集，比对特效库、参考片库原有未提交改动：只有 8 行被等价替换（文案统一、手写按钮改共享按钮）。
  - 浏览器验收全部用无头浏览器，接口请求一律本地应答，到达 8090 的请求为 0。
- **作者裁决**：工作台「项目空间」栏、待决定堆叠卡、资料文件牌摞属于历史遗留，不再需要。设计文档里已把这三项移到「已退役」。
- **清理与下线**：
  - 项目空间栏整条链删除：5 个文件，167 条专属样式。删除后工作台不再在后台偷偷请求 `/artifacts`。
  - 快速开始自动运行死链删除：`StartCreation`、`RailProgress`、`launch` / `workflowRunning`，入口本来就打不开。
  - 编辑态外层重复的标题、带错别字的说明、多余的退出按钮删除。
  - 导出快捷操作里的假「撤销 / 重做 / 替换素材」删除。
  - 源码中的本机路径和个人邮箱清零。
  - lint 排除 `fx-original`。
  - `UnitStatus` 移回共享层。
- **工作台**：
  - 「更多 › 回到上一版」接上真实的版本恢复：先二次确认；没有上一版时禁用，并写明原因。
  - 版本菜单列出正在播放的试片并打勾，「最新」只标一处。
  - 控制台页签和顶栏「对比 / 导出」都加了文字。
  - 底栏只保留「执行过程」。
  - 修改目标只显示一处；锁定时整组控件变灰。
  - 画面角标不再压住画面；空项目的能力提示改成一句话，并加「重新检测」。
- **编辑器与发布**：
  - 编辑器只剩一层头部、一个出口。
  - 选框按画布边界裁切；超出片长的部分写明「超出片长 N 秒」。
  - 界面上不再出现 Remotion 等技术名。
  - 版本对比按可用高度放大，并去掉重复标签。
  - 发布页的演示 QC 默认折叠，真实交付区占首屏。
  - 编辑器改为按需加载：主包从 3,262 kB 降到 2,361 kB（gzip 从 981 降到 726），降幅 28%。
- **对话与首页**：
  - 引擎不可用时，输入框写明状态和原因，并给出「去设置」。
  - 模式控件合成一组。
  - 去掉常驻的按键说明和「未选择」提示。
  - 切换器高度按内容收缩。
  - 修复渲染期读写 ref、`Date.now`、先用后定义等可能引起 bug 的写法。
  - 附件预览地址按引用回收。
- **设置 / 工作流 / 三库**：
  - 设置：「undefined 项」改为兜底显示，读取失败可重试；模型不在列表时原因单独一行写全；默认邮箱留空。
  - 工作流：同名卡片可以区分；检查器开合时画布重新取景，不再遮挡；窄窗下运行记录默认收起；失败状态只标一处。
  - 素材：预览失败时回退显示缩略图，计数只留一处。
  - 特效库：导航合成一层，翻页按筛选结果计数，没有封面的卡显示「暂无预览 / 悬停播放」。
  - 参考片：画面贴顶，给检查器让位；分析未接入时按钮禁用。
  - 待发送：为空时隐藏底栏。
  - 文案统一为「暂无预览 / 未接入」。
- **顾问终审后补修**：
  - 编辑态左栏标题改为「编辑场景」，页签不再高亮成「对话」。
  - 图层时间文字写真实起止，例如「0.0–5.0 秒 · 超出片长 1.0 秒」，不再自相矛盾。
  - 没有封面的特效卡显示「暂无预览」或「悬停播放」。
  - 工作流检查器里「关闭」挪到最右，避免误点删除；执行方式说明改为可换行。
- **验证**：
  - `npx tsc -b`、`npm run lint` 已通过：0 错误，告警从 278 降到 187。
  - `npm run build` 已通过；`node --test` 271/271 已通过（新增 22 条）。
  - 主智能体在当前代码上复跑全部回归，已通过：对话终验 8 步、附件探针、审阅与编辑器 26 项、编辑器入口 8 项、工作台 22 项、工作流 9 步、三库四组。
  - 关键改后截图已读图查验：工作台、编辑态、工作流失败态、特效库。
- **未执行 / 推断**：
  - 未执行：真实后端下的版本恢复，以及 409 等失败分支；编辑器动态加载后的「生成试片视频 / 导出当前帧」真实出片；Electron 桌面壳。
  - 推断：读屏仍会读到官方输入框写死的「选择模型」。
- **待作者裁决**：
  - 首页提交后是否直接发送。
  - 侧栏「社区」、设置「插件 / 实验室」是隐藏还是保留占位。
  - 默认启动视图。
  - `fm-open-workflow-v1` 已没有写方，S4 读取它的那段代码是否一并删除。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 前端界面优化 Phase 2 / 3 与终验：审阅交付、工作流、三库、设置

- **组织方式**：
  - **子代理分工**：S1 补修、S3（审阅、精修、交付）、S4（工作流）先并行；之后 S2 补修；再并行 S5a（素材 / 特效 / 参考片）和 S5b（设置 / 引擎可用性）。
  - **核对**：每次合入时主智能体都逐文件核对写集，并比对特效库、参考片库原有未提交改动的每一行，结果只增不减。特效详情弹窗有 6 行被等价替换（播放失败改为可见提示、手写按钮改为共享按钮）。
  - **浏览器测试规则**：接口请求一律本地应答，放行清单为空。前面「真实项目被重跑」那次事故之后，所有任务卡都改用这条规则。
- **Phase 1 收口**（顾问节点 2 提出）：
  - **流式回复**：开发模式下卡在第一段。`useCoalescedText` 在 StrictMode 重挂载后，定时器守卫永远成立。改为每次 effect 自排、自清定时器。
  - **会话**：首页新建的会话刷新后能接回来；删除、归档会话时一并清理存储键。
  - **深链**：只生效一次；列表回来之前用户已经手动换过会话时，以用户为准；不再被「自动打开最新会话」顶掉。
  - **进工作台**：跟随当前会话所属的项目；刚建好、还不在列表里的会话不会被丢掉。
  - **媒体时间戳**：写法收拢到 `shared/lib/time` 的 `formatMediaTime`，工作台引用条和对话目标胶囊共用这一种读数。
  - **会话标题**：后端历史包装语生成的标题，前端不再采用。根因在后端，未改。
- **S3 审阅、精修、交付**：
  - **审阅意见匹配**：新增纯函数 `reviewVisualMatch`。匹配要核对版本序列、唯一性、文件指纹、生成时间；同号重算或历史源缺失时拒绝绑定，并写明原因。工作台 `edited` 分支补记了基准画面身份。
  - **对比**：如实提示宽高比或时长不一致，去掉了重复标签。
  - **场景编辑器**：数值输入改为草稿制（半截输入失焦回退，Esc 恢复）；连续输入合并为一个撤销点；保存失败、未同步分开显示；接入未保存守卫；「导出场景视频」改名「生成试片视频」，并标明是局部试片。
  - **发布与验收**：新增本项目真实交付区，包括整片规格、「导出整片」、试片单列、没有整片时禁用并写明原因；QC 演示加醒目的「演示示例」横条。
- **S4 工作流**：
  - 修复导入面板对 `report: null` 无限重复请求的问题（拦截下一轮刷出 27063 次）。
  - 搜索框只剩一层焦点环；把手不压画布面包屑；窄窗下常驻显示执行方式标签；目录缩略图按泳道分行；导入失败时保留地址可以重试。
  - 运行失败时自动选中并露出卡住的节点，提示条、运行抽屉、节点角标三处一致。
- **S2 补修**：
  - 顶栏新增「在场景编辑器中编辑」入口。原入口所在的项目空间栏没有任何打开途径，用户点不到。
  - 窄窗下开始对比时自动收起控制台；从编辑器返回后还原进入前的控制台状态。
  - 框选或时间段修改失败后重发，审阅记录只记一次。去重守卫在存储可用时只认存储，避免用残留标记漏记。
- **S5a 三库**：
  - **素材**：导入结果写明去向和逐条失败原因；文件名中间省略，保留版本号与扩展名；修复项目分类下搜索无结果误显示「还没有素材」。
  - **特效**：预览失败、渲染不可用、视频加载失败三种情况都显示原因和重试；关闭详情后焦点回到原卡片。
  - **参考片**：`,` / `.` 微调、`[` / `]` 跳片段首尾；修复片段重叠时复核跳到别的片段；暂停读数精确到 0.1 秒。
  - **Phase 0 转交三项**：待发送空白提示、素材搜索框双焦点环、死样式规则。
- **S5b 设置**：
  - **引擎状态**：区分「检测中 / 状态未知 / 未接入」，每项都给原因和恢复出口；「重新检测」有进行中和完成反馈。
  - **搜索**：分类可按关键词搜索，无结果时显示共享空态。
  - **弹窗**：固定高度，切换分类不跳动；操作回执可被读屏读到。
  - **状态词统一**：主智能体把项目条、工作台底栏、工作台信息、首页模型胶囊统一为「已接入 / 未接入 / 检测中…」。
- **主智能体共享层**：离开拦截弹窗文案参数化。工作流保持「保存工作流的更改？ / 留在画布」，场景编辑器显示「保存场景的更改？ / 留在场景编辑器」，不可保存时的提示改为中性措辞。
- **终验（顾问节点 3）**：
  - **发现的问题**：
    - P0：附件跨会话串台后丢失。切换会话的第一帧，草稿键已换成新会话，内容仍是旧会话的。已修，新增 `draftSync`。
    - P2：失败重发重复记录。已修。
    - P3：工作台锁定时输入框看着还能点。已修，锁定态整体降对比并改为禁用光标。
  - **主智能体复测（无头浏览器，全部本地应答，到达 8090 的请求为 0）**：附件 A/B 零串台、刷新后仍在、发送时带上附件；流式逐段出现；生成中上翻不被拉回；工作台提交失败时原文、选区和原因都保留。
  - **主智能体补测（当前代码，全部本地应答，到达 8090 的请求为 0）**：
    - 附件：会话 A 挂附件 → 切到空会话 B → 切回 A 仍在 → 刷新仍在 → 从 A 发送时载荷带附件，已通过（step1 1a～1d）；预览读不出时显示图标加文件名，截图已查验。
    - 流式逐段出现、生成中上翻不被拉回，已通过（step1 1e～1g）。
    - 工作台锁定态：任务进行中输入框整体降为 0.55 不透明度，悬停显示禁用光标与「工程任务进行中，完成后可以继续输入」；inert 在宿主内层，宿主本身可命中。截图已查验。
    - S3 复跑：审阅与导出 11/11、编辑器 11/11、保存失败 4/4 已通过；离开拦截弹窗显示「保存场景的更改？ / 留在场景编辑器」。
    - S4 复跑：工作流 9/9 步已通过，放行清单为空（本地应答 72 次）。
    - S2 补修复跑：编辑器入口 8/8 已通过。
    - S5a 复跑：素材导入写明去向与逐条失败原因，特效预览失败与视频加载失败都可重试，参考片引用带出 3.1–6.1 秒，均放行 0；脚本只输出读数，由主智能体逐项对照期望，已查验。
    - S5b 复跑：外观与启动视图在关闭、重开、刷新后保持；纯键盘打开设置 → 切换分类 → 搜索 → 无结果空态 → 清除 → Esc 后焦点回到「设置」；首页提示「未接入，暂时不能发送」与设置口径一致；48 个请求全部本地应答；脚本只输出读数，由主智能体逐项对照期望，已查验。
- **验证**：
  - `npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 已通过；`node --test` 249/249 已通过。
  - 各子代理的必过验收在本地应答条件下已查验：S3 共 26 项，S4 共 9 步，S2 补修 42 项，S5a 与 S5b 各 4 组。
- **未执行 / 推断**：
  - 终验后半段改为在当前代码上逐模块复跑各子代理的验收脚本（全部本地应答，放行 0），结果见上；模块之间一次性串起来的单脚本走查未执行。
  - **只在构造数据下验证、真实环境未执行**：真实渲染、Agent 端到端、试片生成；真实中文输入法与 Safari；生产包下的流式。
  - **未实测**：切版本后引用不串版（真实项目只有 v1）。
- **需要作者裁决**：
  - **项目空间栏**：工作台「项目空间」栏（含已确认的待决定堆叠卡、资料文件牌摞）自 11-06 提交 `3911b8f` 去掉打开按钮后就到达不了。不确定是有意还是误删。
  - **状态措辞**：「规划中 / 尚未接入」，以及 `status.ts` 里「需处理」与工作流的「失败」，是否统一。
  - **启动视图**：刷新后默认回首页，这由设置里「启动时打开」决定，属于设计，未改。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 前端界面优化 Phase 1：起步 → 对话 → 工作台修改（S1 + S2 并行）

- **组织方式**：
  - S1（起步与对话）、S2（工作台核心）两个子代理并行，写集物理互斥，按冻结契约执行；主智能体逐文件核对，确认两边都没越界。
  - 另一线程在特效库、参考片库与 `time.ts` 里未提交的改动，比对后确认未被触碰。
  - 浏览器验收全部用无头浏览器拦截写请求，作者的真实数据未改动。
- **S1 改动**：
  - **输入法回车**：组字中、`keyCode 229`、compositionend 后 80ms 内的回车都不再发送；首页、对话输入框、嵌入式输入框 三处都生效（`chat/model/imeEnter.ts` + `useImeGuard`）。
  - **行内改名**：Enter 只提交一次；Esc 取消且不会存下半截名字。项目和会话共用 `InlineRenameInput`。
  - **对话页顶栏**：显示「项目名 / 会话名」，头像和标题都取当前会话所属的项目。修复了只展开分组就串态的问题。
  - **会话行键盘操作**：可以 Tab 进入，Enter / 空格选中；切换器打开后焦点落在当前会话，Esc 关闭后焦点回到按钮；行菜单自己处理 Esc。
  - **窄窗**：对话页顶栏让开左上角把手。
  - **首页附件**：StrictMode 重挂载会把首页交接过来的附件冲掉，已修复。
  - **首页连点**：同一帧连点只会创建一次。
- **S2 改动**：
  - **窄窗不再走进死胡同**：「控制台收起」与「沉浸全屏」拆成两个状态。只有用户点全屏才挂 `wb-fullscreen-active`；窄窗时项目栏和导航把手保留，并新增「控制台」入口；跨过 900px 宽度、离开工作台时状态都能正确恢复。
  - **窄窗顶栏**：项目栏单独占一行，不再压住版本和「实时 / 成片」切换。项目胶囊原来在四个文件里重复定义，现在收敛到 `topbar-tabs.css` 一处。
  - **框选浮窗**：改窗口尺寸后按目标的归一化位置重新定位；点「交给 AI」后立即收起；框选标签不再和意见标签重叠。
  - **时间线**：之前不能聚焦，I/O、+/-、[ ] 等快捷键其实都收不到；现在可以聚焦，并补了键盘焦点环。
- **主智能体接线**：
  - `?session=` 深链只生效一次（原先会话列表一变化，就把用户新选的会话拉回深链那条）。
  - 「进工作台」跟着正在看的那条会话所属的项目走，和对话页顶栏指向同一对象。
  - `TargetSummaryPill` 的时间读数改为先四舍五入再拆分，31.95 不再显示成 31.94。
  - 契约补记 3 项缺口：一次提交只有一个可执行目标；会话归档、改名只存在本地；失败反馈在三处重复出现。
- **验证**：
  - `npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 已通过；`node --test` 218/218 已通过（新增 S1 输入法 7 项、S2 几何 6 项）。
  - **S1 已查验**：连点 3 次只建 1 个项目；首页附件完整带入；两会话草稿零串台；模拟输入法回车不发送，显式发送的载荷与屏幕一致；长回复期间上翻不被拉回；停止后重开，回复条数准确。
  - **S2 已查验**：900 ↔ 1440 切换无死胡同；框住的人物剪影在 1440 → 1100 → 1440 三个宽度下坐标一致；鼠标和键盘选段读数同源，越界有夹紧；提交载荷中项目、会话、版本、时间与区域都和界面一致；排队、失败、取消反馈已截图核对。
- **边界**：
  - **推断，未实测**：真实流式逐段渲染（构造的流只显示出第 1 段，原因待查）；真实中文输入法与 Safari；切换版本后引用不串版（真实项目只有 v1）；「无结构仅整片」项目的界面（仅单测）。
  - **未执行**：真实渲染与 Agent 端到端执行。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 前端界面优化 Phase 0：壳层、共享控件与跨模块契约

- **组织方式**：按《前端主智能体统筹与界面优化手册》推进。主智能体负责壳层、共享层、契约与文档；排查、走查与复测交给子代理（共享控件修复 1 个、只读盘点 2 个、浏览器走查 / 复测 2 个），顾问在派工前做节点 1 审查。改前基线图拍了 8 个视图 × 1440×900 / 900×700 × 三主题，共 48 张，存在本机临时目录，不入库。
- **壳层问题（实测）**：点「社区」弹出空白提示框；「更多」抽屉关闭后焦点掉到页面开头，用 Enter 打开时焦点也进不去；进工作台后侧栏一项都不亮；窄窗不自动收起侧栏；无项目进工作台时，出口写的是已删除的「项目列表」；设置弹窗按 Esc 关闭后焦点丢失；侧栏按钮只有浏览器默认的细焦点环；从无项目空态跳走后，地址栏还停在调试参数上，一刷新又回到空态；只点项目头再进工作台，或从项目总览打开项目，会把当前会话换成「最新一条」，还可能把别的项目的会话写进本项目记忆（读代码推断）。
- **改动（壳层）**：
  - `views.ts` 新增 `navOwnerOf`：工作台、发布与验收归「我的创作」，三个库归「更多」。
  - 社区提示改走统一的 `toast()`，读屏名称写明「规划中」。
  - 「更多」抽屉等定位完成后再聚焦，关闭后焦点回到按钮，并补上 `aria-expanded`。
  - 窄于 1024px 自动收起侧栏，不写入偏好；拉回宽屏后恢复用户自己的选择。窄窗下点导航项后侧栏自动收回。收起时侧栏设为 `inert`，焦点交给左上角把手。
  - 无项目时改用共享 `EmptyState`，给两个出口：「去我的创作」「回首页新建」。
  - 设置弹窗等退场动画结束、真正卸载后，焦点回到原处。
  - 用户离开调试直达参数指定的视图后，清掉地址栏里的这些参数。
  - 新增 `sessionForProject`：工作台、项目总览「打开」、对话页「去工作台」三处共用同一套会话选择规则；只把属于本项目的会话写入本项目的工作台记忆。
- **改动（共享层）**：
  - `EmptyState` 次动作从强调色改为灰阶，改前主次是倒置的；主动作补上焦点环。
  - 新增 `--focus-ring` 变量，触感主题下用墨线（强调黄在米色底上对比度不足）。空态、菜单按钮、媒体控制、搜索清除、抽屉、提示动作、侧栏的焦点环统一改用它。
  - 搜索框清除按钮的点击区域从 18px 扩到 24px。
  - 全局提示的样式从素材库目录原样迁到 `app/styles/toast.css`。
- **契约**：新增 `frontend/docs/contracts/frontend-cross-module.md`（Phase 0-D 冻结版），内容包括：
  - S1～S5 物理互斥的写集，以及 10 项待裁决的归属结论；
  - 跨组组件 / hook 签名、被跨组覆盖的类名、存储键；
  - 帧、区域、时间段、草稿、跨库资源的现状结构与本轮规则；
  - 左上角把手安全边距 `--hm-edge-inset`，以及工作台全屏类名的使用边界；
  - 9 项已知缺口（本轮不改）。
- **采纳与驳回**：
  - 顾问建议给触感主题空态的次动作加边框，**驳回**：次动作靠灰字、无边框和主动作区分，加边框会重新模糊主次。
  - 把手露出宽度曾改为 26px 以满足 24px 点击下限，后**撤回**：作者明确要求「只露一半」（22px）。悬停时把手完整滑出，键盘焦点会让它完整显示。
- **验证**：
  - `npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 已通过；`node --test` 205/205 已通过（新增 `nav-owner` 4 项）。
  - 预览与无头浏览器实测已查验：壳层必过①（用接口拦截构造双会话，保住非最新会话 S：往返视图、从总览打开均通过，没有记忆时回退到最新一条）、②（无项目出口，三主题截图）、③（社区如实标为规划中）；侧栏选中归属；窄窗自动收起、唤出、收回与恢复；键盘打开 / 关闭抽屉与设置弹窗的焦点；三主题焦点环颜色。复测期间没有向后端发出写请求。
- **待派工（写进 S1～S5 任务卡）**：
  - S2：窄窗下工作台面板初始收起，直接进入全屏态，侧栏和把手都消失，回到宽屏也不恢复（`Workbench.tsx` 的 `panelOpen` 初值 + `useProjectRender` 的全屏类，改前就存在）；窄窗顶栏项目名与版本切换重叠。
  - S1：对话页顶栏不显示项目全名；切换器只展开分组就变了头像；会话行无法用键盘操作；窄窗把手压住切换器头像。
  - S4 / S5：搜索框双层焦点环（页面级 input outline 规则优先级更高）。
  - S5：素材库待发送保存失败时提示框是空白的。
- **边界**：MediaTransport 未在页面实测（推断）；ErrorState / LoadingState 没有构造真实状态截图；共享控件「禁用原因」参数未做（新增能力，后续）。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库详情弹窗打磨

- **问题（依据用户截图，并用无头浏览器复测）**：标题直接显示原名（`TransitionBlinds`、`blur-slide`），和卡片上的「百叶窗」「Blur Slide」对不上；预览用同一张图虚化铺在两侧，左右颜色不一样，高度又固定 320px，16:9 画面两侧留着灰边；播放键没有样式，只在左上角剩一个小三角；弹窗用 `top:50% + translateY(-50%)` 居中，翻页时随内容高度上下跳；翻页键压在画面上；收藏、「仅参考」错位，「仅参考」颜色太淡；「怎么做」里是源码注释 / 可调参数 / 使用 API 这类元数据（含日文注释）；一句话说明里混着动效参数串；没有正文段落时出现两条横线，中间留一块空白。
- **改动（内容）**：`fxDisplay.ts` 新增 `detailTitle`（和卡片用同一套短名 / 可读名，副名写英文名或原名）、`detailEyebrow`（「类型 · 细分类」定位行）、`splitSteps`（元数据步骤挪进技术细节）、`splitIntent`（参数串挪进技术细节「动效参数」）。
- **改动（布局，按用户要求改为左右两栏）**：`FxDetailDialog` 重写。左栏是深色舞台，画面完整显示，下方单独一条播放条（播放动作 / 生成预览 / 能力说明），控件不压画面。右栏分三段：标题区固定（定位行、翻页、收藏、关闭、标题、原名、「仅参考」）→ 正文滚动（节标题统一样式，节间只靠留白分隔，底部渐隐）→ 操作区固定在底部。弹窗尺寸由 16:9 画面推出并固定；正文不超过一节时技术细节默认展开；窄窗（< 960px）上下排列。样式集中到 `detail-dialog.css`（`.fxd-*`），删除 `polish.css` / `drawer-body.css` / `detail-typography.css` / `preview-render.css` 中的旧单栏规则；设计方案 §8.2 与 UI 契约同步。
- **验证**：`npx tsc -b`、`npm run lint`（0 错误）、`npm run build` 已通过，`node --test` 201/201 已通过（新增 4 项）。无头浏览器 1440×900 深色 / 浅色 / 触感、1280×720、1000×620、900×700 截图已查验。按用户反馈缩小左栏（舞台上限 880 → 680px，右栏 392 → 432px，高度等于画面加播放条），实测 1440×900 下弹窗 1112×427、画面 678×381（16:9，上下无黑边）；连续翻 14 条，弹窗尺寸、翻页键、操作区位置完全一致；无脚本错误。
- **边界**：视频实际播放中、没有封面图的条目只看了代码（推断）；`splitIntent` 只处理含两个以上箭头的说明；「适合」一栏的英文内容来自来源数据，未翻译。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 参考片库：顶部按钮点不动、窄窗面板遮挡、时间码精度

- **问题（依据前端逐页测试 Bug #1，并实际复测）**：播放 3 秒后控件淡出（`pointer-events:none`），而铺满全屏的 `.rfc-overlays` 容器本身接收指针，点「导入视频 / 片库 / 分析」落在透明容器上，看起来像按钮失灵，画面本身也点不到；闲置唤醒只认 `mousemove`，触控板轻点、Tab 进来唤不醒；900px 窄窗下分析面板从顶部垂下来压住片名与画面中部（`browse.css` 贴底规则被 `cinema.css` 的 `top:74px` 压掉）；片段时间码两端精度不一（`0:03.4 – 0:08`）；视频读屏标签残留「动态示例」。
- **改动**：`cinema.css` 覆层容器 `pointer-events:none`，子控件用 `:where()` 低权重恢复，闲置规则仍能关掉淡出的按钮；窄窗面板贴在播放区上方。`useIdleFade` 增加 `pointerdown` / `wheel` / `focusin` 唤醒。`shared/lib/time.ts` 新增 `formatClockRange`（两端同精度），分析面板、片库卡片、时间轴读屏标签、标记片段提示统一改用。
- **验证**：预览实测——闲置时按钮位置命中视频而非透明层，一次点击唤醒后三枚按钮均可命中；900×800 截图已查验面板位置；无头浏览器 1440×900 深色 / 浅色 / 触感主界面与片库覆层截图已查验；`npm run lint`（0 错误）、`node --test`（200/200）已通过。`npx tsc -b` 未通过：报错仅在 `fx/components/FxDetailDialog.tsx`（另一线程进行中的未提交改动，本轮未触碰）。
- **边界**：深色主题片库覆层、窄窗片库覆层未单独截图；未改交互形态与已确认界面。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库「导入来源」全过程打磨

- **问题（模拟 GitHub 与导入接口，逐步截图查验）**：导入完成提示为空（直接派发字符串，`AppShell` 要 `{ id, text }`）；只有小勾选框能点，整行有手型却没反应；注释说「新增默认全选」实际清空；摘要把 40 位 commit 当分支名显示；导入时重新解析输入框，识别后改地址会拿新仓库配旧 commit；每行三四个标签、「导入为」不靠右；未选行压到 55% 像禁用；识别前底栏挂着灰掉的「导入」；导入中按钮无变化；失败只显示「HTTP 404」。
- **改动**：`CapabilityImportDialog` 记录识别时的 `scannedRef` 与分支名，地址变动即标记过期并禁用导入；新增默认勾选（≤60）、列表按动作排序、整行切换；导入时逐个读取的进度与保存状态写在底栏，改走 `toast()`；GitHub 404 / 403·429 / 5xx 换成中文说明；识别中骨架沿用结果行版式；识别前改为三种文件的对照表。`fx-import.css` 删除旧的 `.fxi-note` / `.fxi-btn` / `.fxi-chip` / `.fxi-rules` 等无引用规则，补结果头、行、骨架、底栏状态样式。契约 §9 同步。
- **验证**：Playwright（路由拦截模拟 GitHub API、raw 文件与导入接口）深色 / 浅色、失败态、960×600 窄窗截图已查验；实测识别后 8/8 默认选中、整行点击切换、取消全选、改地址后导入禁用并提示、导入完成提示文字正确，无脚本错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：未连真实 GitHub 仓库导入（用模拟数据）；后端接口未改。另记：本轮发现 Vite 开发服务未感知 shell 追加写入的 CSS，`touch` 后才热更新——属本机开发环境现象，与代码无关。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡遗留元素清理

- **问题**：用户反馈卡片悬停时闪过 A、B 两个元素。排查为转场卡 `.fxc-ab`（A·B 标签）与运镜卡 `.fxc-strip`（三帧胶片条），两者是横划拖进度时代的说明物，拖进度删除后只在「悬停后、视频开播前」一瞬间出现。
- **改动**：`FxContent` 删除两处渲染；删除 `useFilmstrips` hook、生成脚本 `frontend/scripts/fx-generate-filmstrips.mjs` 与 `public/fx-original-posters/filmstrip/`（31 个文件，约 244KB）。全量扫描特效库样式里组件已不再引用的类：删除 9 个样式文件中约 120 条死规则（旧抽屉 `.fx-drawer-*` / `.fx-sect` / `.fx-kv` / `.fx-param*`、旧排序下拉 `.fx-sort*`、旧计数 `.fx-meta-count`、旧工作流弹窗 `.fx-dialog*` / `.fx-proj*`、旧进度环 `.fx-iconbtn` / `.fx-render-trigger-ring`、加载扫光 `.fxc-media-loading`、`.fx-group-note` / `.fx-meta-sep` / `.fx-empty` / `.fxc-catlabel` / `.fxc-motion` 等）及其孤立注释；契约「卡片角标」一条同步。
- **验证**：页面 `.fxc-ab` / `.fxc-strip` 节点数为 0；无头浏览器深色 / 浅色 / 触感三主题墙面、转场卡与运镜卡悬停、详情弹窗截图已查验，样式无缺失，无脚本与控制台错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：死类扫描只看静态类名字面量（已确认无动态拼接 `fx-${…}`）；参考片库 / 素材库样式不在扫描范围。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库「选择特效」全过程打磨

- **问题（无头浏览器逐步截图查验）**：确认后提示显示「已在待发送中」（`usePickMode.confirm` 把回调放在 `setSelected` 更新函数里，StrictMode 跑两遍）；确认按钮被 `.fxlib :where(button)` 复位成纯文字；选中框压在收藏星标上；「全选当前 379」把概览里看不到的条目也选上；底栏盖住最后一行；进入多选后页头按钮消失、右侧左移；选中染色把亮封面洗浅；浅色主题选中 / 焦点描边被高权重规则盖掉；退出后「已加入」的勾与选中框难区分。
- **改动**：`usePickMode` 新增 `clear` / `selectRange`，`confirm` 改为事件里直接回调；`PickBar` 新增可选 `allSelected` / `onClear` / `hint` / `allLabel` / `confirmLabel`（参考片库不传，行为不变）；特效库全选按墙面可见顺序、Shift 连选、Ctrl/⌘+A、页头原位「退出选择」、多选隐藏星标、「已在待发送」标记、「✓ 已加入」胶囊；`library-layout.css` 补底栏、选中框、压暗、浅色主题描边与底部留白。契约 §「选择特效」已同步。
- **验证**：Playwright 深色 / 浅色两主题逐步截图已查验；实测页头「导入来源」x 坐标进入前后均为 1207，Shift 连选 4 条，Ctrl+A 选中墙上 30 条，取消全选、Esc 退出正常，确认提示为「已加入待发送 3 个特效 · 撤销」，再进多选 3 张卡带「已在待发送」，页面无脚本错误；`npx tsc -b`、`npm run lint`、`npm run build`、`node --test`（197/197）已通过。
- **边界**：触感主题与窄窗只按规则推断，未单独截图；参考片库共用组件只做了向后兼容，未截图回归。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡右上角「加入」与收藏按钮对齐

- **问题**：用户截图里卡片右上角 + 按钮比 ☆ 高出一截。原因是 `library-buttons.css` 给 `.fxc-add` 初始 `translateY(-3px)`，只在 `:hover` / `[data-added]` / 自身 `:focus-visible` 时归位；`card-details.css` 却在整卡 `:focus-within` 时就把它显示出来，键盘聚焦卡片时按钮可见但位移没归位。
- **改动**：归位规则补上 `.fxc:focus-within .fxc-add`，与显示条件一致。顺带把 `tests/fx-display.test.mjs` 里 `wipe-transitions` 的期望标题更新为 `Wipe Transitions`（上一轮标题可读化后的既定行为，旧断言未同步）。
- **验证**：Playwright 无头浏览器 Tab 聚焦与悬停两种情况下，+ 与 ☆ 顶边坐标一致（187 / 187、185 / 185），截图已查验；`npx tsc -b`、`npm run lint`（仅既有 warning）、`npm run build`、`node --test tests/*.test.mjs`（197/197）已通过。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡标题改为左下角磨砂铭牌，去掉下半张封面的黑色渐变

- **问题**：用户反馈卡片下半张压着整块黑色渐变，观感粗糙，要求整个特效库统一换成更精致的做法。先试过「封面下方单独一条信息栏」，用户认为过于简陋、改变了卡片铺满的设计，已撤回。
- **改动**：`library-layout.css` 中卡片文字层改为左下角一块贴合文字宽度的磨砂铭牌（半透明深底 + `backdrop-filter: blur(14px)` + 1px 内描边，圆角 8px，离边 8px），封面仍铺满整张卡，其余部分原样露出；视频播放时铭牌保留，不再淡出；去掉原本给叠字垫底的封面底部提亮层。上一节「标题区底部渐变加深」由本节取代。读取中骨架卡列宽改为 248px、补 1px 透明边框，与真实卡同高。
- **验证**：Playwright 无头浏览器在 5173 截图核对深色 / 浅色 / 触感三种主题墙面、亮封面（Blur Slide）、悬停播放中的卡片；铭牌位于左下 (9, 9)，宽度随文字，播放时 opacity 为 1，页面无脚本错误，已通过；截图已查验。拦截目录接口截读取中骨架卡，与真实卡宽高对比。
- **边界**：没在桌面窗口里亲手查看；`backdrop-filter` 在桌面端 WebView 里的模糊效果未实机确认（不支持时退化为半透明深底，文字仍可读）。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 去掉转场卡横划拖进度，统一为悬停播放

- **问题**：用户要求去掉转场卡「鼠标左右移动控制播放位置」的设计（截图中卡片底部那根进度竖线），所有卡片统一成悬停预览。
- **改动**：`SilentVideoPreview` 删除 `scrub` 参数、卡片 `pointermove` 监听与 `.fx-scrub` 指示条；`FxContent` 不再给转场卡传 `scrub`；`polish.css` 删除 `.fx-scrub` 样式。删除 11-24 遗留、未入库的临时脚本 `frontend/.fx-scrub-check.mjs`。工作台、参考片时间轴的拖动定位是另外的组件，未改。
- **验证**：`tsc --noEmit` 已通过；`oxlint` 两个改动文件无错误（`SilentVideoPreview` 的 3 条 set-state-in-effect 警告是原有代码）。Playwright 无头浏览器在 5173 悬停转场卡「百叶窗」并左右来回移动鼠标：视频始终在播（currentTime 0.98 → 2.48 → 3.3 秒），没有暂停、没有拖进度条，页面无脚本错误，已通过；卡片截图已查验。
- **边界**：没在桌面窗口里亲手悬停。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效库界面信息层级整理

- **问题**：用户反馈特效库「界面信息比较混乱」。截图核对：类型页签、工具条「分类」下拉、内容区分区导航三处都在按类别切内容，「风格化 51」与「创作风格 51」是同一批卡；工具条 6 组控件、两个「全部」；段标题有的被导航顶替、有的带「小组按名称归类」说明；卡片副行有的是原名、有的是截断的长描述；亮封面上白字读不清；页头下载图标看不出是后台渲染。
- **改动（前半由并行会话完成，本会话接手收尾）**：并行会话在 12:13–12:17 完成页头一行化（类型页签并入标题行、次要动作降为文字按钮）、工具条去掉重复的「全部」、分区导航放进内容区吸顶，以及可播卡去掉「动态预览」角标（`library-layout.css`、`FxLibrary` / `FxMetaBar` / `FxSectionNav` / `FxContent`）。本会话随后：「全部」视图改为按类型分三段（`groupByKind`），段右侧「查看全部 <类型>」切到该页签，无筛选时每段只露 10 张，段内顺序与该类型页签一致，不再显示分区导航；「分类」「来源」两个下拉收进筛选浮层，做成带数量的标签组，生效时在工具条显示可移除小标签；段标题去掉说明文字；卡片第二行只放原名或 14 字以内的短用途（`shortIntent`），完整描述在悬停提示和详情里；标题区底部渐变加深；页头后台渲染改为文字按钮「生成预览」，进行中直接显示进度。契约 `frontend/docs/contracts/fx-library-ui.md` 新增 §11，取代 §6 的工具条与分组规则、§8 的「界面注明」。
- **验证**：`tsc --noEmit` 已通过；`oxlint src/features/fx` 无错误（警告均在本轮未改的 hooks 与既有代码）；Playwright 无头浏览器在 5173 截图核对 1440×900「全部」、点「查看全部」、「镜头」页签、筛选浮层，1100×760、浅色与触感主题、800×720，页面无脚本错误，已通过；截图已查验。800px 宽时发现工具条溢出 337px（`page-chrome.css` 在 850px 以下让范围组占满一行、`polish.css` 在 641px 以上禁止折行，两条叠加把搜索 / 筛选 / 排序挤出容器），已在 `library-layout.css` 给 641–850px 区间的范围组改回按内容宽度，复测溢出为 0。
- **边界**：640px 以下手机宽度未截图；没在桌面窗口里亲手操作；短用途是按标点机械截取，个别描述截出来不像一句完整的话（如「纸面表盘 9 个等大数字沿…」），根治要靠后端补 `displayName` / 短用途（契约 §5）。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 特效卡排队 / 渲染提示改为左上角胶囊，不再和标题叠字

- **问题**：卡片悬停时显示的「排队中，前面还有 N 条」/「正在渲染预览 N%」是一条贴着卡片底部的横条，而海报卡的标题区也压在封面底部。标题区 `.fxc-body` 是 `.fxc-media` 的兄弟元素，提示层的 `z-index` 只在 `.fxc-media` 里生效，所以两者文字叠在一起（用户截图 `space-camera-moves`）。
- **改动**：`FxRenderStatus` 新增 `compact` 形态，特效墙卡片改用它：左上角一颗 24px 高的胶囊，左边是环形进度（渲染中按百分比画弧，排队 / 准备中转圈），右边是一句短话（「排队中 · 前面 N 条」「渲染中 N%」「即将渲染」「预览失败，打开详情重试」）。胶囊最宽到右上角加入 / 收藏按钮左边；胶囊出现时，同位置的运镜三帧条、转场 A·B 先隐藏（「动态预览」角标已由并行的卡片打磨改动去掉，可播卡不再显示角标；样式里的让位规则对剩下的「仅封面」无影响，两者不会同时出现）。详情弹窗和对比台没有标题叠层，仍用原来的说明块加横条。减少动态效果时环形不转。
- **验证**：`tsc --noEmit` 已通过；`oxlint` 改动的两个文件已通过。用 Playwright 无头浏览器在 5173 特效库先后悬停两张未缓存的卡：`tension-camera-moves` 显示「渲染中 0%」，`terminal-3d` 显示「排队中 · 前面 1 条」，胶囊都在卡片左上角 (9, 9)，角标和三帧条透明度为 0，旧横条不再出现，已通过；两张卡片截图已查验，和标题、按钮都不重叠。
- **边界**：失败状态和浅色 / 触感主题下的胶囊没有截图；没在桌面窗口里亲手悬停。
- 部署状态：本机开发前端（5173，热更新）已生效；源码未提交；桌面安装未更新。

### 2026-11-25 · 开发版后端一直跑 0.1.2 旧包，特效卡悬停看不到预览视频

- **问题**：`scripts/dev-backend.sh` 把 JAR 写死成 `fengmotion-server-0.1.2.jar`。版本升到 0.1.3 后，`mvn package` 打出的是 0.1.3，但 systemd 用户服务启动的一直是 0.1.2，里面没有 `/api/fx-techniques/previews`。悬停请求落到 `/api/fx-techniques/{id}`，返回 404「技法不存在」，卡片一直不出视频。另外，脚本的桌面端检测没有锚定命令行开头，而开发版后端自己的参数里带着安装目录下的 ffmpeg 路径，结果被误判成桌面端、直接退出。
- **改动**：脚本改为取 `backend/target/` 里版本号最新的 JAR（`sort -V`），可用 `FENGMOTION_DEV_JAR` 覆盖。桌面端检测改为只认程序本身在安装目录里的进程（`pgrep -f` 的模式以 `^` 锚定安装目录）。`backend/DEVELOPMENT.md` 的启动示例同步改到 0.1.3。
- **验证**：`bash -n` 已通过；`mvn -DskipTests package` 重新打包 0.1.3 已通过。8091 临时后端（隔离数据目录）：previews 接口返回 200，识别 328 个场景；插队渲染 ready；视频文件返回 200，Range 请求返回 206，h264 640×360，4.4 秒；以上已通过。经用户同意重启 8090，由 systemd `fengmotion-dev-backend` 拉起 0.1.3。用 Playwright 无头浏览器在 5173 特效库悬停两张未缓存的卡（`crash-zoom-punch`、`cursor-flyover`）：卡片显示渲染进度，约 16 秒和 23 秒出片后视频自动播放，无报错，已通过；卡片截图已查验。
- **边界**：第一次悬停 `basic-3d-scene` 时，60 秒内卡片没挂上视频，但后端已出片，之后没能复现。推断是测试脚本在页面布局变化时丢了悬停。预览不出截图帧，没有在桌面窗口里真机悬停。安装包缺能力库的问题本次没改。
- 部署状态：本机开发服务（8090）已更新；源码未提交；桌面安装未更新。

### 2026-11-25 · 诊断落库，重开会话后仍显示在所属回复下面

- **问题**：上一批诊断只在流式过程中挂到回复上，后端没有保存，重开会话、读回历史后就没了。
- **改动**：`chat_messages` 新增 `diagnostics_json` 列（`DatabaseMigration` 给旧库补列，旧消息为 NULL）。`ChatReplyListener.onDiagnostic` 在发 SSE 帧的同时按 kind 去重收集（同一种只留最后一条，顺序与前端 `addAiDiagnostic` 一致）；正常完成、停止、未完成、外部引擎四处保存都带上诊断，空数组存 NULL。`ChatMessage` / 仓储 / 映射 / `ChatMessageResponse` 加 `diagnostics`，completed 帧也带上同名字段。`ChatMessage` 保留旧的 16 参构造器，其他调用方不用改。前端 `ChatMessage` 契约类型加 `diagnostics`，`sessionMapping.toViewMessage` 读回时只保留已知的四种 kind。
- **验证**：后端 `ChatMessageRepositoryTest`、`ChatReplyStoreTest`、`ChatSseWriterTest`、`DatabaseMigrationTest`、`UnfinishedTurnTest`、`ChatMessageServiceTest`、`CreationSessionBridgeTest`、`ModuleLayoutTest` 共 47 项已通过（新增诊断往返、旧库补列、completed 帧带诊断的断言）；前端 `tsc -b`、`lint`、`node --test` 197 项已通过（新增诊断读回用例）。界面未截图核对。
- **边界**：本次改动前存下的回复没有诊断，读回后仍不显示。仅源码，未替换运行中 8090 或桌面 JAR。

### 2026-11-25 · 诊断挂到所属回复、历史图片附件显示缩略图（对话界面审计第五批：11、13）

- **问题**：⑪压缩 / token 上限 / 重试等诊断只取最后一条回复，前面各轮的诊断翻回去就看不到。⑬历史消息里的图片附件只有 `fileId`、没有地址，只能画成文件卡片。
- **改动**：新增 `DiagnosticsDivider`，挂在 `AiMessageBlock` 每条回复下面，按该条 `m.diagnostics` 显示，token 上限用警示色。后端 `UploadController` 新增 `GET /api/uploads/{fileId}`：路径走 `UploadService.resolve`（id 格式校验、限定附件目录、不跟随软链），只放行四种栅格图片，类型按落盘扩展名映射（不依赖 Spring 自带 mime.types），其余一律 404。前端 `chat.attachmentUrl(fileId)` 用 `http.url` 拼完整地址；`ConversationThread` 只给带 `fileId` 的图片附件取地址；`ChatMessage` 拆出 `AttachmentView`，图片加载失败退回文件卡片。测试 profile 新增 `fengmotion.upload-root: ./target/fengmotion-test-uploads`，此前不带 `-D` 跑测试会把附件写进用户真实数据目录。
- **验证**：后端 `ModuleLayoutTest,UploadControllerTest,UploadServiceTest` 19 项已通过（新增 `UploadControllerTest` 5 项）；前端 `tsc -b`、`lint`、`build`、`node --test` 已通过。界面未截图核对。
- **边界**：当时诊断只在当轮流式过程中挂到回复上，历史读回不带诊断（已由上面「诊断落库」一节补上）。仅源码，未替换运行中 8090 或桌面 JAR。

### 2026-11-25 · 滚动跟随、切回保留阅读位置、「回到最新」防抖（对话界面审计第四批：9、10、12）

- **问题**：⑨只有用户输入后 800ms 内发生的滚动才算「翻走了」。拖着滚动条停一下再拖、触控板惯性滚动都超过这个时间，跟随关不掉，新内容一来就把人拉回底部。⑩切换会话时无条件滚到底，原来看到的位置丢了。⑫一离开底部「回到最新」按钮就出现，贴着阈值来回滚动时会闪。
- **改动**：新增纯函数 `model/scrollFollow.nextFollow`，只看滚动方向：往上移动超过 1px 且不在底部就停止跟随；回到底部 25px 以内恢复跟随。程序自己的滚动只会往底部去，不会被误判。`useScrollFollow` 重写：去掉时间窗口；新增 `key` 参数，按会话记住阅读位置（页面内有效，刷新后清空）。切回时，原来在跟随就回到底部；原来翻在中间，就等内容长到足够高再放回原位置，最多等 1 秒。等待期间用户自己滚动，就以用户为准。按钮离开底部 150ms 后才显示，回到底部立即隐藏。`Conversation.tsx` 去掉切换会话时无条件 `toBottom()` 的 effect，改为传 `activeSessionId`；切回仍在跑的会话时，`pending` 重新变成 true，用 `resumeRoundRef` 跳过这一次滚到底。工作台右栏 `RightPanelThread` 传 `currentSession.id`。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0；改动文件只有 `Conversation.tsx:253` 一条既有告警）、`npm run build`、`node --test tests/*.test.mjs` 196 项（新增 `scroll-follow.test.mjs` 5 项）均已通过。另用挂真实 hook 的临时页（用后已删）在无头 Chromium 里实测：每步间隔 1 秒往上滚 100px，跟随关闭，内容再增高 400px，位置仍停在 1800；离开底部 40ms 时按钮未出现，290ms 时出现；在 A 翻到 600，切到 B 再切回 A，位置仍是 600。页面无报错。
- **未验证边界**：「原来贴底的会话切回时回到底部」没有测出效果（临时页的 B 会话内容不足一屏），属于推断。没有在真实对话页和工作台右栏手动滚动实测；触控板惯性滚动没有真机测试。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 工具终态、转后台、空正文操作条、用户时间戳（对话界面审计第三批：5–8）

- **问题**：⑤失败或断线结束的回复里，没收到结果的工具调用没有任何终态标记，看起来像还在跑；过程区收起后的标题写死「已完成」，失败的轮次也这样显示。⑥转后台（`background` 帧）只清了等待状态，回复本身还停在流式态：动画不停，操作条不出现，也不能复制。⑦操作条只在有正文时显示，只调用了工具就失败的回复看不到重试按钮和时间。⑧用户消息不显示时间。
- **改动**：`toolCallsToTasks` 新增 `turnFailed` 参数（不叫 `failed`，因为组内已有同名的失败次数变量）：这一轮失败、且已不在流式中时，没收到结果的步骤标红色「未完成」。`AiMessageBlock` 与 `ProcessDrawer`（含工作台右栏 `WorkbenchAiContent`）都传入 `m.failed`。`ProcessToggle` 新增 `state` 参数，按结果显示「已完成 / 未完成 / 已停止」，对话页和工作台右栏都已接上。`useServerReply.onBackground` 改为调用 `settleAiMessage` 结束流式态。`AiMessageBlock` 的操作条显示条件改成「已结束且有正文、失败、停止、工具调用或思考之一」；`MessageActions` 在没有正文时不渲染复制和朗读按钮。用户气泡在 `.cm-user-actions` 一行显示相对时间（悬停或聚焦时出现，`title` 里是完整时间），与回复时间的显示规则一致。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，改动文件无新增告警）、`npm run build`、`node --test tests/*.test.mjs` 191 项（`stopped-reply.test.mjs` 新增 1 项）均已通过。另做了一个挂真实组件的临时核对页（用后已删），用 `scripts/capture-themes.mjs` 截了 dark / light / tactile 三张 1100×700 图并读图核对：用户消息下方显示相对时间；失败那一轮的标题为「未完成」，`node render.mjs` 一步标红色「未完成」。DOM 探测确认失败回复的操作条已渲染，里面有「重试这一轮」和时间，没有复制和朗读；它不是最后一条，所以透明度为 0，悬停才显现，符合设计。
- **未验证边界**：没有接真实后端复现失败、断线和转后台；后端已不发 `background` 帧，这条修复只覆盖旧后端或兜底路径。窄窗与工作台右栏未截图。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 流式状态按会话隔离，切回会话能接上在途回复（对话界面审计第二批：3）

- **问题**：①切到 B 会话时，合并逻辑只装 B 的消息，A 正在输出的回复被整条挤出列表；之后到达的文字找不到这条消息，全部丢掉；切回 A 只剩「正在回复」，要等这一轮跑完重读历史才出现。②切走后 A 那一轮的回调还在写组件级的阶段、用量、上下文读数、后台任务和提示，这些会显示在 B 上；切换会话时也没清掉本轮痕迹。③切回仍在跑的 A 时停止入口已被清空，点停止没反应，计时器从 0 重新数。
- **改动**：`conversationRound` 新增纯函数 `streamingElsewhere`，`Conversation.tsx` 在服务端会话合并与草稿装载时都保留别的会话正在流式的回复（显示一律按 `sessionId` 过滤）；草稿写回改为只取本会话的消息。`useServerReply` 新增 `scoped(sessionId)`：本轮状态的 setter 先核对 `activeSessionRef`，这一轮的会话不在屏幕上就不写；停止逻辑抽成 `stopReply(sessionId)` 导出。切换会话时额外清空计时起点、停止中状态和 `clearRoundTrace()`；切回仍在跑的会话时，用 `chatStreamManager.get(sid).startedAt` 恢复计时，并补上 `streamStopRef = () => stopReply(sid)`。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0；改动的三个文件只剩 `Conversation.tsx:253` 的既有告警）、`npm run build`、`node --test tests/*.test.mjs` 190 项（`conversation-merge.test.mjs` 新增 1 项）均已通过。
- **未验证边界**：没有接真实后端做「A 输出中切到 B 再切回」的实测；工具调用、思考这类按消息 id 写入的内容推断能接上，但切走期间的阶段和用量不会补回，切回后从下一帧开始显示。工作台右栏未改。本批没改样式，截图未执行。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 断线、重放过期、完成后闪空不再删回复（对话界面审计第一批：2、4、1）

- **问题**：①回复流一抖动就先报错，界面收到后删掉正在输出的回复，重连成功后的文字没有地方显示；②实时缓冲过期（`turn_replay_expired`）被当成失败，已存好的结果不再读回；③回复刚完成、历史还没读回时，会话消息数组一换，这条回复就闪没，重读失败就再也不出现。
- **改动**：`chatStream.ts` 中，传输抖动静默重连，只在重连次数用完时报错，并附上最后一次原因；`session_busy` / `turn_not_running` / `turn_replay_expired` 是终态码，报一次就停（`rawCode` 收窄为字符串）。`useServerReply` 中，重放过期时用 `useChat.settleAiMessage` 保留内容、结束流式态，再强制重读历史；其他错误时回复已有输出就 `failAiMessage` 标失败，不删；`completed` 之后的错误不改动消息；回复上已挂失败说明时，底部不再重复提示。新增纯函数 `conversationRound.mergeServerMessages`：用服务端历史替换列表时，保留流式中的回复，以及服务端最后一条用户消息之后、服务端还没有回复时的本地回复；服务端一有这一轮的回复就以服务端为准。`Conversation.tsx` 改用它。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，只有既有告警）、`npm run build`、`node --test tests/*.test.mjs` 189 项（新增 `conversation-merge.test.mjs` 7 项）均已通过。
- **未验证边界**：没有接真实后端复现断线、重放过期和完成后闪空。本批没改样式和布局，失败与已停止的展示沿用既有样式，截图未执行。后端未改动。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 停止生成后回复不再消失

- **问题**：点停止后，这一轮的回复从界面上整条消失。原因有两层：后端停止时只发 `stopped` 帧，不保存已输出的内容；前端收到停止确认后调用 `removeMessage` 删掉半截回复，提示语也写着「这条回复没有保存」。
- **改动**：后端 `chat_messages` 新增 `status` 列（`DatabaseMigration` 给旧库补列），`ChatMessage` / `ChatMessageResponse` 带 `status`。`ChatStreamService.saveStopped` 在三条停止路径（DSH 正常结束、IO 中断、原生引擎）都把已输出的正文、工具调用、思考存成 `status=stopped` 的回复；`stop()` 关进程后最多等 5 秒，等这一轮存完再返回。前端 `useChat.stopAiMessage` 保留内容并标 `stopped`（空占位才撤掉），对话页、工作台右栏的停止处理都改用它，随后重读历史；`sessionMapping` 读回 `status=stopped`；回复下方显示「已停止」，没收到结果的工具调用显示「已停止」；提示语改为「已停止生成，已输出的内容已保留」。
- **品牌字样**：代码、注释、文档中参考项目的名称已全部换成中性描述，设计文档改名为 `frontend/docs/design/对话界面优化方案.md`。
- **验证**：后端编译通过；定向测试 `ModuleLayoutTest`、`Chat*Test`、`CreationSessionBridgeTest` 共 109 项通过，`UnfinishedTurnTest`（新增 3 项）等 28 项通过。前端 `tsc -b`、`lint`（`useReplyStreamState.ts` 警告从 6 条降到 3 条，其余文件无新增）、`build`、`node --test` 182 项（新增 `stopped-reply.test.mjs` 3 项）已通过。
- **未验证边界**：没有在真实后端会话中点停止实测；后端全量 `mvn test` 未执行；运行中的 8090 服务与桌面安装未替换。
- 部署状态：仅源码（未提交）。

### 2026-11-25 · 对话正文流式输出改为分块渲染、整块淡入（参考开源对话客户端源码）

- **改动**：撤掉上一版的「按整行放出」。读参考实现的源码（MIT 许可）后改用它的做法。`frontend/src/features/chat/hooks/reply/useCoalescedText.ts`：增量每 50ms 合并一次再渲染，收到多少显示多少，不另控节奏（参考实现在服务端 `ThreadLiveEventCoalescer` 做同样的 50ms 合并）。`model/markdownBlocks.ts`：`splitMarkdownBlocks` 在空行处分块，`MarkdownText` 每块 `memo`，写完的块不再重新解析；`holdBackIncomplete` 暂扣还没成形的尾巴（空代码块开头、没有分隔行的表头、正在写的一行里没闭合的行内代码和加粗）。`markdown.css`：根节点带 `data-streaming`，新插入的块、列表项、表格行、行内代码与文件标签用 `@starting-style` 淡入一次，只动透明度、600ms。`components/StreamedText.tsx` 是外壳。已删除 `LineRevealText`、`useLineReveal`、`lineReveal.ts`、`markdownReveal.ts`。右栏兜底路径 `ChatMessage` 也改用 50ms 合并，逐行淡入去掉模糊和位移。
- **修复**：行内代码和文件标签不跟着正文淡入（用户截图红框）。原因是旧插件只给纯文字包淡入 span，行内元素直接冒出来；另外反引号闭合前会先露出原文，再跳成标签。
- **顺带修复**：`MarkdownText` 的组件表改为模块级常量。原先每次渲染都新建，流式中每来一批，代码块就整块重挂。另外补回 `.md ul / ol` 的列表符号：Tailwind 基础层把它清成了 none，这个问题改动前就存在。
- **验证**：`npx tsc -b`、`npm run lint`（退出码 0，改动文件无警告）、`npm run build`、`node --test tests/*.test.mjs` 179 项（新增 `markdown-stream.test.mjs` 8 项，删除 `line-reveal.test.mjs` 7 项）已通过。无头 Chromium 临时测试页挂真实组件，模拟逐 token 推送（每 16ms 1～4 字）：深 / 浅 / 触感三套主题下，流式中节点重建 0 次、可见内容回缩 0 次，收尾前后高度都是 477px（已通过）；减弱动效下不淡入（已通过）；截图已查验，文件标签和所在行一起淡入。临时测试页已删除。
- **未验证边界**：真实后端流与 Electron 窗口内未实测；工作台右栏未截图；GPU 下淡入帧率未测。
- 部署状态：仅源码（未提交，桌面安装未更新）。

### 2026-11-25 · 特效卡预览视频后台渲染、导入 TSX 只出静帧、打包带上特效源码

- **后端**：`FxPreviewRenderJobs` 是单线程渲染队列：悬停 / 详情页可插队（最多 8 条），批量渲染可暂停、恢复、取消，结果按场景指纹缓存到 `<data-dir>/fx-previews/`。`render-fx-preview.mjs` 只 bundle 一次，由常驻进程逐条输出 640×360 静音 mp4。`FxPreviewController` 提供 `/api/fx-techniques/previews` 系列接口（契约见 [fx-library-ui.md §10](frontend/docs/contracts/fx-library-ui.md)）。GitHub 导入的 TSX 由 `FxImportStills` 在导入响应返回后于后台出静帧，并写回 `previewImageUrl`；依赖不全的条目跳过，原因记入日志。
- **前端**：悬停时的加载 / 排队提示、后台渲染面板、详情页单条生成（`FxPreviewRenderPanel`、`FxRenderStatus`、`useFxPreviews`、`fxPreviewService`）。
- **桌面打包**：`prepare-backend-resources.mjs` 新增第 5 步，按 `locateSources()` 期望的布局，把 `frontend/src/fx-original/*`、`frontend/src/remotion/shims`、`frontend/public/textures` 拷到 `electron/resources/fx-sources/`（约 14 MB），校验步骤抽查关键文件。运行依赖补上 `@remotion/google-fonts`：`remotion-scenes/src/common/fonts.ts` 引用了它，而预览是所有场景一起 bundle 的，缺它会整批失败。`electron-builder.config.mjs` 的 `extraResources` 加上 `fx-sources`；步骤编号统一为 1/7~7/7。
- **验证**：两个脚本执行 `node --check` 通过，`npm run build:shell` 通过（已通过）。按新布局拷到临时目录后，用 `render-fx-preview.mjs --list --sources <临时目录>` 读到 328 条场景，与开发态逐条一致（含指纹）（已通过）。后端定向 `mvn test`（`ModuleLayoutTest`、`FxGithubImportControllerTest`、`FxTechniqueApiTest`、`FxPreviewRenderJobsTest`、`FxPreviewStoreTest`、`SourceKindConfigTest`，隔离数据目录）28 项 0 失败；后端 `node --test src/test/*.test.mjs` 13 项通过；前端 `npx tsc -b`、`npm run lint` 退出码 0（只有警告没有错误，警告分布在全仓既有文件中）；等聊天流式改动停止写入后，在 `frontend/` 下重跑 `node --test 'tests/**/*.test.mjs'`，189 项 0 失败（已通过；之后聊天会话又新增测试，190 项那次不是本节跑的）。
- **打包产物实测**：`npm run resources` 7 步全部通过（fx-sources 12.6 MB，`remotion/node_modules/@remotion/google-fonts` 为 4.0.519）。把 `resources/remotion` 与 `resources/fx-sources` 拷到上层没有 `node_modules` 的隔离目录，按后端方式设置 `FENGMOTION_NODE_MODULES` 后启动 `--worker`：328 个场景一次 bundle 成功（57 秒，含首次下载浏览器）；`BackgroundAurora`（组件特效，经 `common/fonts.ts` 引用 google-fonts）与 `crash-zoom-punch`（镜头，用 `textures/live` 贴图）都输出了 640×360 mp4（已通过）。两条各抽一帧目视核对：极光与「AURORA」文字、贴图卡片与中文字段都正常（已查验）。
- **Linux 安装包实测**：`npm run dist:linux` 退出码 0，约 3 分钟出 `FengMotion-0.1.3-x86_64.AppImage`（437 MB）；随包 `java --version` 为 OpenJDK 21.0.12.1，`fx-sources` 15 MB，google-fonts 4.0.519（已通过）。用临时 `XDG_CONFIG_HOME` 启动 AppImage，数据目录落在隔离位置，不碰真实库：随包后端 38 秒启动，`GET /api/fx-techniques/previews` 返回 `available: true`、`total: 328`；`POST /previews/request` 插队 `BackgroundAurora`（约 40 秒，含渲染进程首次启动 23 秒）与 `crash-zoom-punch`（约 15 秒）都变为 `ready`，经 `/previews/files/` 取回 640×360 h264（180 帧 6 秒、132 帧 4.4 秒）（已通过）；抽帧目视正常（已查验）。关闭应用后随包后端正常退出，8080 释放、挂载卸载、无残留进程（已通过）。
- **顺带修复**：校验步骤里 `JRE:` 一行原先为空——`java -version` 输出到 stderr，`execFileSync` 只取 stdout；改用 `--version`，只影响日志，不影响产物（`node --check` 通过，用打包目录的 java 验证能打印版本，已通过）。
- **发现的既有问题（未修）**：安装态特效库是空的。后端日志「能力库未导入：capabilities 目录不存在」，`/api/fx-techniques` 返回 0 条；已装 0.1.2 的日志里也有同一句，本轮之前就存在。原因：`fengmotion.retrieval.capabilities-dir` 默认是相对路径 `capabilities`，开发态靠后端工作目录恰好在工作区根才读到仓库外的 `capabilities/`（172 MB，去掉 `.git` 约 101 MB）；桌面壳不传这个参数，打包也不带能力库。另外 AppImage 把 `dist/capability-assets` 打进了 `app.asar`，壳按 `resources/../dist` 找不到，Java 也读不了 asar，所以海报映射同样缺失。修复需要决定是否让安装包多带约 100 MB。
- **未验证边界**：特效库卡片列表为空，所以安装态界面里的悬停预览、后台渲染面板没有实测，只经接口验证了渲染链路；`--stills` 导入静帧未在打包产物上跑；Inter 字体由 google-fonts 在渲染时联网获取（推断），离线表现未测；Windows / macOS 未执行；后端全量 `mvn test` 与界面截图未执行。
- 部署状态：仅源码。

### 2026-11-25 · 原型：特效卡悬停预览移入跨站 iframe（未接入卡片墙）

- **目的**：重场景在主窗口里渲染时，和应用界面共用渲染进程，会把整页拖慢。改为全页只放一个跨站 iframe（独立预览页），让站点隔离把它放进独立的渲染进程。
- **新增**：`frontend/fx-preview.html`、`frontend/src/fx-preview/main.tsx`（只负责挂载）、`frontend/src/fx-preview/FxPreviewApp.tsx`（单个播放器，接收 show / play / pause / seek / hide 消息，靠 token 丢弃过期请求，画出首帧后回报 ready）、`frontend/src/features/fx/components/fxIsolatedPreviewProtocol.ts`（消息协议）。卡片墙尚未接入；`vite build` 入口未加这个页面，打包产物里没有。
- **测量**（临时脚本 `frontend/.tmp-fx-isolation.mjs`，无头 Chromium，软件渲染，带 `--site-per-process`；平均每帧 ms，空闲 16.4）：跨站 iframe 拆成了独立进程，同站的没拆（已查验）。deck-deal-flyin 主界面从 125～167 降到 26～27；neon-triple-marquee 仍为 131～167，没有改善；steep-tilt-glide 两次结果是 28 和 109，不稳定。结论：卡在 JS 计算的场景能和主界面隔开；卡在合成和光栅化的场景（大面积模糊、3D）仍会拖慢主界面，因为这一步在共用的 GPU 进程里完成。软件渲染会放大这部分开销。
- **未验证边界**：Electron 45 默认是否给跨站 iframe 开独立进程，未在真实窗口验证；GPU 下的表现未测。`npx tsc -b`、`npm run lint` 退出码 0，新文件没有警告（已通过）；`npm run build` 未执行。
- 部署状态：仅源码（原型）。

### 2026-11-25 · 特效卡悬停：封面到播放画面无缝衔接（重场景待定）

- **原因**：悬停时 `FxOriginalWavesPreview` 先铺 `#08090b` 黑底 +「正在加载画面帧…」，外层 `Suspense` 也有一层加载占位，封面、三帧条同一瞬间撤下，场景模块加载完才出画面（实测占位停留约 360ms）。播放器统一从 `min(30, 时长×25%)` 起播，封面取帧位置各不相同（如 steep-tilt-glide 为第 107 帧），淡出后画面还会再跳一次。
- **修复**：预览组件新增 `seamless`（卡片模式）与 `startFrame`。卡片模式下预览层叠在封面上方，加载期间透明、不出占位，播放器挂载并过两帧后标记 `data-ready` 才淡入（160ms）并开始播放；起播帧取 `manifest.json` 的封面 `frame`。三帧条、A/B、「动态预览」角标、标题改为 `:has(.fx-original-preview[data-ready])` 时才淡出；只有预览视频的卡片沿用悬停即隐。预览组件（含播放器）在墙面空闲时预取（新增 `fxPreviewLoader.ts`），场景模块在 `pointerenter` 时预取。对比台不传 `seamless`，行为不变。
- **验证**：`tsc -b`、`npm run lint` 退出码 0，改动未新增警告（已通过）。无头浏览器悬停 steep-tilt-glide：加载占位全程未出现，悬停后约 40ms 截图仍为完整封面，约 840ms 画面就绪后标题才隐去（已查验）。
- **重场景（未修，待定方案）**：无头浏览器逐张悬停 328 张原片卡，全部加载成功；45 张偏重（平均每帧 > 25ms 或 p95 > 40ms），最重为 steep-tilt-glide 197ms、neon-triple-marquee 193ms、deck-deal-flyin 163ms，多为 3D / 大面积模糊的镜头类。软件渲染，数值只作排序参考（已通过）。steep-tilt-glide 播放时「加入待发送」按钮图标未绘制，推断为重场景拖垮合成，未证实。
- **未验证边界**：真实 GPU 窗口未截图（预览面板不出帧）；对比台未回归；`npm run build` 与 `node --test` 未执行。
- 部署状态：仅源码。

### 2026-11-24 · 修复特效库组件特效「原始画面加载失败」

- **原因**：`remotion-scenes` 的 204 个场景都通过 `common/fonts.ts` 引用 `@remotion/google-fonts/Inter`。场景只在悬停时动态导入，Vite 启动时扫不到这个依赖，第一次悬停才在运行中重新预构建，已发出的旧哈希请求一律返回 504，所以这 204 个场景都导入失败。`video-shotcraft` 的 124 个场景不受影响。
- **修复**：`frontend/vite.config.ts` 新增 `optimizeDeps.include: ['remotion', '@remotion/player', '@remotion/google-fonts/Inter']`。three / motion-blur 已由 `resolve.alias` 映射到占位实现，不需要预构建。只影响开发服务，生产构建会把依赖一起打包。
- **验证**：在开发服务里把 328 个原始场景模块逐个导入：修复前 124 成功、204 失败，修复后 328 成功、0 失败（已查验）。特效库墙面 379 张卡片中带原始画面的 328 张，每隔 10 张聚焦一张，共 33 张，都加载成功；百叶窗、aurora-bloom-bg-flip、DataBarChart 三张读出了实际渲染内容（已查验）。
- **未验证边界**：没有逐张核对全部 328 张卡片的画面；没有在打包后的桌面应用里复现。
- 部署状态：仅源码。

### 2026-11-24 · 特效库按类型重划：组件特效 / 镜头 / 创作风格 + 细分类

- **后端**：新增 `FxStates.Kind`（`component` 组件特效 / `shot` 镜头 / `style` 创作风格），类型由 `fx/sources.yml` 每个来源的 `kind` 声明，不按名字猜：`remotion-scenes` → 组件特效、`video-shotcraft` → 镜头、`lemo-opuscar` → 创作风格。读到未知值回落为组件特效，不抛错。`fx_techniques` 新增 `kind`、`subcategory_label` 两列（`schema.sql` 与 `DatabaseMigration` 补列，老库补列后为默认值，启动时能力库重导入写回真实值）；`FxTechniqueResponse` 新增 `kind`、`subcategoryLabel`。
- **前端**：墙面顶部按类型切换（全部 / 组件特效 / 镜头 / 创作风格，带条数，0 条的类型不显示）；镜头与创作风格按细分类分组（`groupBySubcategory`），组件特效仍按原分类；卡片显示「类型 · 细分类」。
- **风格预览**：`scripts/fx-generate-style-previews.mjs` 用无头浏览器逐帧录制 lemo 风格 demo（4 秒、12fps），输出到 `public/fx-style-previews/` 与 `manifest.json`；录不了的写进 `skipped` 并附原因，界面如实只显示封面。`FxLibrary` 在后端没有预览视频时用录好的片段补上，卡片悬停、详情、对比台都能播。
- **测试**：`SourceKindConfigTest`（5 项）已通过；前端 `tsc -b`、`lint`、`build`、`node --test`（171 项）已通过（与 GitHub 导入同一轮执行）。
- **未验证边界**：按类型切换与分组后的墙面**未截图**；风格预览最终 51 条中录成 23、跳过 28（原因写在 `manifest.json` 的 `skipped`：没有 `window.render` / 30 秒内未就绪 / 帧渲染超时；另有 `game-show` 全程黑屏、`halftone-dossier` 只有空白纸面，经 25 帧总览图目视核对后降为跳过并删除文件），录成的 23 条已目视核对有内容（已查验）；跳过的风格只显示封面，要补需改 demo 或放宽超时；后端全量 `mvn test` 未执行。
- 部署状态：仅源码。

### 2026-11-24 · GitHub 导入支持 SKILL.md / style.json 与「导入为」

- **后端**：`FxGithubImportController` 认 `*.tsx`、`SKILL.md`、`style.json` 三种文件；每个文件可带 `kind`（`component` / `shot` / `style`），为空时 TSX → 组件特效、其余 → 创作风格。SKILL.md 读 front matter `name` / `description`，style.json 读 `cn` / `en` / `line_cn` / `category_cn`；文件里没有的字段留空。
- **前端**：`CapabilityImportDialog` 识别规则与后端一致；SKILL.md / style.json 识别时读内容取名称与说明（最多 200 个）；每条显示文件类型标签和「导入为」下拉（共享 `MenuSelect`），提交时带 `kind`。标题、说明、按钮、提示文字不再只写 TSX。
- **测试**：新增 `FxGithubImportControllerTest`（5 项：三种文件识别、其他文件拒绝、不安全路径拒绝、默认类型、`kind` 覆盖与非法值）。
- **验证**：前端 `tsc -b`、`lint`（0 error，本文件无新增 warning）、`build`、`node --test`（171 项）已通过；后端定向 `ModuleLayoutTest,SourceKindConfigTest,FxGithubImportControllerTest`（12 项）已通过。
- **未验证边界**：对话框**未截图**、未连真实 GitHub 仓库实测识别与导入；前端 front matter 只解析单行 `key: value`，与后端 `FrontMatterSource` 的差异未逐项核对（推断）；后端全量 `mvn test` 未重跑。
- 部署状态：仅源码。

### 2026-11-24 · 特效库第四轮：按类展示形态、小组、合成横排与对比台

- **分区与密度**：「按分类」时墙顶有分区导航条（只跳转、不筛选）；分段顺序运镜 → 转场 → 粒子 → 文字 → … → 合成。运镜 16:9 大卡、粒子方卡、其余 216px / 16:10。按类重取封面帧并重新生成封面（`public/fx-original-posters/`）。
- **卡片**：分组时去掉 `Transition` / `Particle` / `Text` 前缀；10 个粒子与 10 个 remotion 转场有前端中文短名对照表，原名保留为副名。转场卡左右 A / B 标记、鼠标横划拖进度；运镜卡左上「起 · 中 · 止」三帧胶片条（原片截帧）。转场卡封面改 `cover`，去掉上下黑边。
- **小组**：转场 25 条按擦除 9 / 闪切 5 / 形变 6 / 运动 5，粒子 10 条按庆祝 3 / 自然 3 / 能量 4（`fxDisplay.SUBGROUPS`）；段标题旁注明「小组按名称归类」，这是前端按名称归的类，不是来源数据；未登记条目进「其他」。
- **合成横排**：293 条按「来源 + 子类」分 30 组，大组在前，每组一行横向滚动，「查看全部 / 收起」展开成网格；有搜索词时退回平铺，结果不被分组拆散。详情的上一条 / 下一条改用与墙面一致的顺序（`wallOrder`）。
- **对比台**：多选底栏新增「对比」（2~4 个可用），弹窗并排同步循环，以最长一条为一轮、每轮一起回到第 0 帧；原片走 Remotion `seekTo`，动态预览视频走 `currentTime`，只有封面的写明「只有封面，不能播放」。共享 `PickBar` 新增可选 `extra` 插槽，参考片库不传、行为不变。
- **验证**：`tsc -b`、`lint`（0 error）、`build`、`node --test`（169 项）已通过；1440×900 三主题截图已查验（胶片条、转场 / 粒子小组、合成横排 / 展开 / 搜索平铺、对比台）。
- **未验证边界**：对比台只实测了 3 个 remotion 转场，视频预览路与 4 路未实测；同步精度靠肉眼，未逐帧测量；窄窗（< 760px）对比台单列未截图；「烟花」封面几乎全黑（取帧过早）未修；粒子小组每行只有 3~4 张，右侧留白。
- 部署状态：仅源码。

### 2026-11-24 · 出片提速第 1 轮：浏览器固定缓存、打包缓存、画质分档与自适应超时

- **浏览器固定缓存**：根因是 Remotion 从 cwd 向上找最近的 `package.json`，渲染时 cwd 在临时副本里，于是每次出片都把约 92MB 的 Chrome Headless Shell 下载进临时目录，结束时连目录一起删掉，本机每次多花约 165 秒（实测）。新增 `resolveBrowser`，按这个顺序取浏览器：显式路径 → 共享依赖旁已有、且版本一致的浏览器 → 固定缓存目录（`FENGMOTION_BROWSER_CACHE`，未设置时用平台用户缓存目录下的 `fengmotion/remotion-browser`）→ 下载到固定缓存目录。下载时加目录锁，多个渲染同时缺浏览器也只下一次。stderr 输出 `stage browser <来源>` 和 `stage browser-download N%`，结果 JSON 带 `browserSource`。
- **stdout 只输出结果**：两个渲染入口都调用 `routeLogsToStderr()`，把 Remotion 日志（例如浏览器下载进度）转到 stderr；`emitResult` 仍写原 stdout，失败结果也改走它。
- **打包缓存**：时间线采集前缀由 `randomUUID()` 改为固定的 `fengmotion-timeline-v1-`（前缀会写进打包产物，随机值让每次打包内容都不同）；复制可写副本时跳过 `.fengmotion`（只有快照、候选稿元数据和预设记录，候选源码在 `src/shots/`）。新增 `cachedBundle`：键为工作目录全部内容（相对路径 + 大小 + 内容，含生成的装配入口与适配器）+ 入口 + 依赖目录与版本；未命中时打包到暂存目录、写完成标记后整体改名，按最近使用保留 16 条，目录为 `FENGMOTION_BUNDLE_CACHE` 或用户缓存目录下的 `fengmotion/remotion-bundle`，`FENGMOTION_BUNDLE_CACHE_DISABLE=1` 可关闭。不用 Remotion 自带 webpack 缓存：其键含临时副本绝对路径、目录又落在副本里。结果 JSON 带 `bundleSource`。
- **画质档位**：渲染脚本新增 `--quality preview|final`，默认 `final`。不叫 draft，因为 `outputMode=draft` 已表示「只改工作稿、不出片」。`preview` 为 scale 0.5 + crf 28 + veryfast + jpeg 70；缩放后宽高不是偶数时不缩放。回报的 composition 宽高不变，`verifyRender` 照常通过。Java 新增 `ProjectFilmRenderer.Quality` 与四参数 `render` 重载，**只有镜头候选稿预览用 `PREVIEW`**，确认候选稿及其余出片仍为 `FINAL`。
- **分阶段进度与自适应超时**：脚本输出 `stage bundle N%` / `stage bundle <built|cache|uncached|disabled>` / `stage browser <来源>` / `stage render N frames`，渲染时每涨 5% 或每 5 秒写一行 `progress N% frames a/b encoded c`。`ProjectFilmRenderer` 改为每秒检查 stderr 是否增长：连续 `project-stall-seconds`（默认 180）无输出判定卡住；读到帧数后总上限取 `max(project-timeout-seconds, 300 + 帧数 × project-frame-budget-seconds)`（默认 900 / 1.0）。错误码仍为 `render_timeout`，提示区分「卡住」与「超过上限」。
- **实测（本机 Linux，12 核，均为单次）**：「工具链验证」90 帧工程不传 `--browser`，总耗时 169.4 秒 → 12.0 秒（`browserSource: shared`）。共享依赖无浏览器时下载到固定缓存目录 63.2 秒，第二次走缓存 1ms；两个进程同时缺浏览器只下载一次（另一个等锁后走缓存），锁已释放。打包缓存：首次 11.6 秒、命中 3.8 秒；换目录、内容相同仍命中（2.9 秒）；源码追加一行注释后重新打包（7.8 秒），再出一次又命中；三次轨道清单与改动前一致。画质：Autumn 1920×1080 前 90 帧默认 45.9 秒，只放宽编码 37.5 秒，并发 12 反而 44.1 秒，preview 档 13.1 秒；90 帧工程 `preview` 输出 960×540、帧数 90，非法档位 35ms 内报 `invalid_quality`、不开始打包。真实出片时进度行最大间隔约 8 秒（打包阶段），远低于 180 秒卡住阈值。stdout 均只有一行，临时目录均已清理（已通过）。
- **测试**：四个脚本 `node --check` 已通过；定向 Java 测试两轮通过（43 项：`ShotCandidateApiTest` 改为预览校验 `PREVIEW` 档等 6 个类；32 项：含新增 `ProjectFilmRendererTimeoutTest` 4 项）。本机 `mvn` 不在 PATH，用 `~/.local/opt/apache-maven-3.9.11/bin/mvn`。**后端全量 `mvn test` 与 Node 测试本轮未重跑**；`RemotionRenderer`（内置场景）仍是固定 600 秒超时；阶段信息未接入作业状态和前端；Windows/macOS **未执行**。
- 部署状态：仅源码；未替换本机 8090 或桌面安装资源。

### 2026-11-24 · 对话界面打磨（参考开源对话客户端，A–E）

- **行节奏与用户气泡**：轮间距 24px、轮内 12px，消息行带 `data-row-kind`；对话页用户气泡宽度上限 80%，字号 13px / 20px，描边换成内嵌 1px 细环（三主题共用 `color-mix(--fg 9%)`）；时间戳改为悬停或聚焦时才出现，`title` 显示完整时间。工作台右栏的气泡样式没改。
- **正文与代码块**：对话页正文 `--md-fs` / `--md-lh` 由 14/24 改为 13/22（工作台右栏不变）；流式逐行淡入保留，模糊从 5px 减到 3px，行距与 Markdown 段距对齐（10px）；代码块圆角 8px，头部有语言名和复制按钮。
- **过程区**：`TaskList` 的连接线由按行分段改为整组一根主干，依次长出分支（主干 140ms/行，排队 110ms/行，整批不超过 600ms）；读回的历史和 `prefers-reduced-motion` 下不播放。
- **系统分隔线**：新增 `SystemDivider`，本轮未改动工程、诊断（压缩 / 重试 / token 上限，出现上限时用警示色）、已停止生成三类改用分隔线；需要用户处理的提示仍用 `Notice`。「已停止」靠 `REPLY_STOPPED_NOTE` 常量识别。
- **验证**：`tsc -b`、`npm run build` 已通过；`node --test tests/*.test.mjs` 159 项已通过；oxlint 在 HEAD 与工作区都是 281 条，按「文件 + 规则」逐项对比无新增（已通过）。分隔线计算样式读数已通过。预览窗口不出帧，按 `frontend/AGENTS.md` 改用 `scripts/capture-themes.mjs` 无头截图并读图核对（已通过）：三主题下分隔线（含 warn 色）、用户气泡（右对齐、13px / 20px、内嵌细环）、代码块头部（语言名 + 复制按钮）都正常；工作台右栏气泡没受影响（14px / 22px、圆角 10px、无细环）；轮间距 DOM 实测 24 / 12。真实会话里触发三类分隔线**未执行**：截图用的是页内临时插入的同结构节点。方案与落地取值见原《对话界面优化方案》（历史设计文档已清理）。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 引擎清单共享缓存与全站加载骨架

- **引擎清单共享缓存**：`useHarnesses` 改为全应用共用一份（`useSyncExternalStore`），60 秒内切页面不再重新探测，后台刷新时也不退回 loading。冷启动时 `capabilities` / `harnesses` / 各引擎模型目录各只请求 1 次（原先每个都会请求两遍）；切页面后模型按钮直接显示真 logo（已通过）。
- **模型按钮骨架**：后端引擎探测缓存为 60 秒（`probeCacheMs`），缓存过期后 `/api/harnesses` 实测约 2.5 秒。这期间输入框会挂上 `data-harness-loading`，模型按钮显示扫光骨架，不再显示引擎的占位 ✦；探测失败时也会退出骨架。首次挂载在 flatten 阶段同步挂上标记，宿主变为可见的那一刻就已经是骨架。慢路径首次挂载、强制重测、缓存命中三种情况均已实测（已通过）。
- **加载骨架**：`LoadingState` 新增 `list-row` / `inline` 两种变体；`ChatSkeleton` 改用全局 `fmShimmer`；会话列表骨架改为每行 32px，与真实会话行一致。项目页、参考片库、对话页历史与侧栏、工作台右栏历史、项目文件、版本历史、资源选择器、工作流项目菜单、特效库「加入工作流」、GitHub 导入左栏、特效预览、场景编辑器这几处的「正在读取…」文字或转圈，都换成了沿用真实行类名的骨架，实测骨架高度与真实行一致。只有列表为空时才显示骨架，刷新时仍保留一行提示（已通过）。
- **顺带修复**：参考片库原先的 `.rfc-empty-spinner` 从未定义样式，等待期实际只显示两行字；场景编辑器读取源工程时会露出「新建 Remotion 场景」按钮，点下去会覆盖正在读取的工程。
- **验证**：`tsc -b`、`npm run build` 通过；`npm run lint` 与 HEAD 对比，警告都是 267 条，按「文件 + 规则」统计没有新增；`node --test tests/*.test.mjs` 159 项通过。三主题下各骨架块的底色和扫光颜色逐项读数核对（已通过）；三主题带图截图已查验：在预览页挂展示面板，排出 `LoadingState` 的 grid / list-row / inline 三种变体，深色 / 浅色 / 触感下形状和尺寸都正确，没有串色。浅色和触感下骨架块与底色对比偏弱；扫光动画确实在跑（`::after` 上的 `fmShimmer`），但渐变峰值只有 7% 透明度，截图里几乎看不出来，本轮未调。
- **已有问题，本轮未改**：`scripts/check-harness-access.ts` 11 项中 5 项失败。其中 3 项是 `availabilityOf` 从未检查 `probe.access`，另 2 项是当前后端 Claude / Codex 均为可用、与用例前提不符；另外，脚本注释里的环境变量名应为 `VITE_FENGMOTION_API_BASE`。`api-contract-check` 699 项中 1 项失败，原因是上传会话请求体多出 `projectId: null`，来自提交 3ee22e3。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 后端子进程治理与产物生命周期收口

- **子进程树终止与敏感信息脱敏**：在 `ProcessOutput` 统一 `terminate(Process)`（清理后代与父进程，等待回收并保留线程中断标记）与 `redact(String)`（对 Bearer/Authorization、`sk-*`、`api_key`/`token`/`secret`/`password` 及 URL 内嵌凭据脱敏）。已接入 `ProjectFilmRenderer`、`RemotionRenderer`、`WorkflowToolRunner`、`ThumbnailService`、`VideoTimelineProbe`、`SourceTargetInspector`、`ShotCandidateService`、`DshLauncher`、`DshDirectTextModel` 与 `DshModelCatalog`（已通过）。
- **DSH 探活超时与临时文件清理**：修复 `DshLauncher.probeVersion` 先阻塞读流再等待超时的问题，改为重定向到有界临时文件后限时等待并限制 64 KiB 读取；`startSdk` 生成的流式插件临时 overlay 在 `DshProcess.close()` 或启动失败时立即删除，不再依赖进程退出才清理（已通过）。
- **备份与封面缓存收口**：`SceneVersionService.restore`、`SceneElementEditService` 与 `ShotCandidateService.commit` 在数据库提交确认后改用 `commitAndDiscardBackup()` 清理 `.fengmotion/restore-backups/` 副本（提交结果不确定时仍保留 pending 供恢复）；`ProjectPosterController` 在视频替换重生成封面后清理同版本的过期 `.webp` 缓存；`ProjectFilmRenderService` 在捕获快照前提前拒绝无效或符号链接 `renders/` 目录；`SceneElementEditService` 补充空项目目录防御（已通过）。
- **验证**：后端隔离测试 `mvn test` **915 项零失败、1 个可选实测跳过**，Node 测试 `node --test src/test/*.test.mjs` **13 项通过**（新增 `ProcessOutputTest` 2 项、`DshLauncherTest` 3 项及 3 项生命周期断言）。
- **未验证边界与部署状态**：未在 Windows/macOS 实机验证；未触发真实外部模型/Remotion 实渲染；仅源码改动，未重新打包 JAR 或替换运行中的 `8090` 服务及桌面安装资源。

### 2026-11-24 · 三主题配色核对（第三轮：嵌入式输入框 输入框）

- **方形模型按钮白块**：窄输入框里只显示 logo 的 `.fm-model-square`，引擎打包样式给它写死了 `#fff` 底，而原有的胶囊规则用 `:not(.fm-model-square)` 把它排除在外。现在 `composerStyles.ts` 的 `PILL_CSS` 改为跟随 `syncTheme` 写入的 `--theme-elevated` / `--theme-border` / `--theme-hover`。工作台深色下实测为 `#16171b` 底、`rgba(255,255,255,.08)` 描边（已通过）。
- **发送禁用态**：深色规则只认 `aria-label="发送消息"`，引擎实际用的是「发送」，所以从未命中。现在两种都认，并补上浅色 / 触感的禁用态（淡底配半透明墨色箭头）。三主题读数与规则一致（已通过）。
- **切主题闪白**：全局 `html.theme-switching` 进不了 Shadow DOM，输入框会从上一主题的底色自己渐变 160ms。现在 `useComposerMount.ts` 在主题变化时给 composer 加 320ms 的 `data-theme-switching`，`composerThemeCss` 在此期间禁用过渡。浅→深切换实测：+0ms 即为最终深色，过渡为 `none`，320ms 后恢复（已通过）。
- **全前端写死白底扫描**：CSS 命中 18 处、TSX 命中 1 处，逐条核对后均为带回落值的变量 / 渐变、视频画面上的覆盖控件或深色浮层内的按钮，无需修改（已查验）。
- 对话页与工作台右栏两处输入框，深 / 浅 / 触感共 6 张带图截图已查验。前端 `tsc -b`、`npm run lint`（只有原有 warning）、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 三主题配色核对（第二轮）

- **浅色根层串色**：深色 / 触感都在 `<html>` 定义变量，浅色只写在 `body.studio-shell`，`<html>` 层落回 paba 绿色系。`frontend/src/styles/brand.css` 浅色规则补 `html[data-theme="light"]`，实测三主题 `<html>` 与 `body` 变量逐项一致（已通过）。
- **触感误判**：思考动画只认 `dark` / `light`，触感下跟随系统配色；现把 `tactile` 判为浅底（已查验）。
- **写死颜色**：工作流小地图、工作台 12 个组件的 Tailwind 色板与 `hover:text-white` 改为主题 token；画面上的时间码标签等媒体覆盖层保持固定。工作台可见元素底色反常扫描三主题均为 0（已通过）。
- 前端 `tsc -b`、`npm run lint`、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过。工作台三主题截图已查验（带图截图）。
- **触感强调字色**：约 88 条规则把填充用的黄色 `--acc` 当文字 / 图标色，米底上不可读；改为 `var(--acc-fg, var(--acc))`，`--acc-fg` 仅触感定义为 `#7a5b00`，深色 / 浅色回落原值、外观不变（实测已通过）。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · 三主题修复：深色模式 `dark:` 变体恢复生效 + 主题验证接口

- **根因**：Tailwind `dark:` 变体定义为 `&:is(.dark *)`，但全应用只在 `<html>` 写 `data-theme`，从不加 `.dark`；`shared/ui/` 基础组件（按钮、输入框、开关、复选框、标签页、下拉菜单等）里的 `dark:` 样式在深色模式下一直不生效。
- **修复**：`frontend/src/index.css` 的变体改为 `&:is([data-theme="dark"] *, .dark *)`，保留局部 `.dark`（聊天输入框自带开关）。构建产物已查验：43 条 `dark:` 规则都编译成了 `[data-theme=dark]` 选择器。
- **验证接口**：新增 `frontend/src/app/themeDebug.ts`，只在开发构建挂 `window.__fengmotionTheme`（`list / get / set / audit`）。`set` 与设置界面走同一条切换路径，等 `data-theme` 真正落地后才返回，未知主题或超时直接报错，不会静默读到旧主题的值。轮询用 `setTimeout`（实测自动化预览里 `requestAnimationFrame` 不触发）。生产包不包含该接口（已查验）。
- **测试**：新增 `frontend/tests/theme-contract.test.mjs`，5 项已通过；前端 `tsc -b`、`npm run lint`、`npm run build` 已通过，`node --test tests/*.test.mjs` 159 项已通过（154 项原有 + 本轮新增 5 项）。
- **实测**：开发预览三主题切换，读数各不相同（dark 背景 `rgb(0,0,0)`、`dark:` 生效；light / tactile 不生效），已通过。基础组件逐页截图验收未执行（首页没有 shadcn 按钮，需要换页面）。
- 部署状态：仅源码；未替换本机安装资源。

### 2026-11-24 · AI 入口分层与文档同步门禁

建立跨端 AI 协作入口与自动化文档同步校验（决策记录见 [docs/decisions/2026-11-24-agent-doc-sync-workflow.md](docs/decisions/2026-11-24-agent-doc-sync-workflow.md)）：

- 仓库根新增 [AGENTS.md](AGENTS.md) 与 [CLAUDE.md](CLAUDE.md)，`backend/`、`frontend/`、`desktop/` 设立各自子树 `AGENTS.md` / `CLAUDE.md`，统一定义「代码改动 → 项目规划/进度文档落点路由表」、字符预算与 Trivial 豁免口径。
- 新增仓库级决策记录目录 [docs/decisions/](docs/decisions/README.md)。
- 新增零依赖校验脚本 [scripts/verify-docs-sync.mjs](scripts/verify-docs-sync.mjs) 与单元测试 [scripts/verify-docs-sync.test.mjs](scripts/verify-docs-sync.test.mjs)，覆盖入口预算、死链、路径脱敏、`CHANGELOG.md` 唯一置顶 `## 未发布` 校验与按端归属文档同步校验；配套 Git `pre-commit` 钩子、Claude Code `Stop` 钩子（按当前轮 `transcript_path` 精准判定，消除脏工作区误放行与纯问答误拦截，并带 `stop_hook_active` 防循环）、一键启用脚本 [scripts/install-agent-hooks.sh](scripts/install-agent-hooks.sh)，并接入 CI（[.github/workflows/checks.yml](.github/workflows/checks.yml) `docs-contracts`）与 PR 模板。
- 本项为研发流程与文档治理变更，未修改后端/前端/桌面运行时业务代码，未替换本机安装资源。

### 2026-11-24 · 后端连续复核（进行中）

单帧PNG真实解码、素材删除事务保护、损坏场景拒绝与显式历史恢复均已通过隔离测试和真实运行。最近完整构建890项零失败、1跳过，Node30项通过。继续新增后台版本技术核验（文件/媒体规格/轨道/快照），已通过定向回归、待实际成片核验；它明确不等于视觉审片，不启用通用checkExecution或交付通过。没有替换8090的运行JAR，前端设计仍由独立工作负责。

后续已实测技术核验及替换视频失败、版本审阅追加/重放/失效、新版本不继承批准、带独立音轨的镜头预览与提交；最近对应完整构建905项零失败、1跳过。候选元数据彻底丢失后的数据库凭据恢复已补测试，正在下一次组合核验。正式交付签署、可信人工身份与通用视觉审片仍未完成，不能把这些新增接口称作整体交付完成。

本轮补充项目详情内容统计：新增 `GET /api/projects/{id}/content-counts` 聚合当前版本 scenes/compositions、磁盘分镜段数与轨道片段总数，detail 接口按需读文件，list 批量接口保持 0 避免 N+1 IO；`doneScenes` 仍为 0 因版本级审阅无法拆到镜头粒度。新增 `ProjectContentCountsService` + 5 项 HTTP 用例，最新全量打包 **910 项 Java 测试零失败、1 跳过**。尚未实机调接口验证，不替换运行中的 8090 JAR。

### 2026-11-23 · 后端持续补齐（进行中）

本轮按开发、自审、核验后再进入下一项推进：新增源码基线单帧、恢复日志与恢复接口、旧制作/聊天候选隔离、轨道和镜头后台任务、同库单实例保护；实际PNG、真实聊天和旧制作、强杀子进程、后台镜头预览/确认、同库第二实例拒绝均已有验收。还在最终故障注入及接口一致性复核，不作整体完成声明，详见 [持续台账](backend/docs/audits/2026-11-23-backend-completion.md)。本轮未替换8090运行包或桌面安装资源。

最新复核补素材事务回滚不删文件、哈希共用者重新检查、上传和删除目录边界、严格JSON输入、任务完成回执及工作稿读取一致性。最近完整构建885项零失败、1跳过；其后单帧真实PNG解码及导入写锁时点调整已定向通过，待下一次实际运行。以下测试数量保留各轮时点，不作为全项目完成标志。

续轮补齐根目录源码及依赖的完整快照/清单，旧快照范围未知时拒绝危险恢复；真实 Agent 在根目录工程修改标题且不出片，明确渲染 v2 后恢复 v1 内容得到 v3，单帧、热更新、历史只读预览及后台轨道恢复均通过。进一步修复大工程恢复日志容量不一致、上传完成回执后的收尾故障、同号历史覆盖；项目详情和列表接入当前版本真实时长、画布及小数帧率。已补当前时间线/场景读取、视频指纹封面、分镜只读、文档分页与字节预算、归属转移准入、附件流失败清理、旧任务执行基线和取消队列容量。最近隔离全量870项零失败、1跳过，30项Node通过；真实Agent组合及之后确定性组合均通过。预览日志容量与历史保留也已补齐，最后依赖声明及排队拒绝增量继续核验，不将测试数量写成整个后端完成。

### 2026-11-23 · 项目删除准入保护

主要执行入口与物理删除已共用项目准入：创作/出片/旧任务排队起即登记，聊天、同步渲染、预览及工作流写操作持有活动租约；删除期间拒绝新执行。取消运行任务后等线程退出才允许删除，实时预览需先停止；数据库失败释放准入且保留工程，删除同时清理消息幂等记录。新增 12 项回归，隔离全量 `clean package` **759 项零失败、1 项跳过**；新包真实接口验证预览中拒删、停止后可删、删除后不可重启预览，实际渲染/热更新/幂等也通过。本轮未切换 8090；范围及跨进程限制见 [后端记录](backend/docs/audits/2026-11-23-workbench-backend-gaps.md)。以下保留各轮时点。

### 2026-11-23 · 后端缺口首批修复

四条工作台链路曾通过验收，不代表后端整体完成。本轮仅补后端：排队取消立即移除并释放容量，关闭时收尾队列与运行任务，独立取消标记防止吞中断后误提交，已完成任务重放不依赖当前源码目录；历史恢复加入与预览编辑共享的写入锁。显式 draft 的全工程 AI 修改也改为副本执行，锁下复核后应用多文件变更，普通失败回滚。新增 16 项边界测试，最终隔离 `clean package` 共 747 项 Java 测试零失败、1 项跳过；最终构建的真实 DSH Agent 全工程工作稿修改、热更新、明确出片 v2 和重试幂等均通过。当前运行的 8090 未切换到本轮构建。旧制作/普通聊天写入统一、删除的统一在途检查、强杀恢复及服务端工作稿单帧取图仍未完成，详见 [后端缺口与回归证据](backend/docs/audits/2026-11-23-workbench-backend-gaps.md)。

2026-11-23 交付复核：前端 `5173` 返回 HTTP 200，后端 `8090` 健康检查正常，coffee 仍为 v1、`dirty: false`、`operationBusy: false`。当前 `8090` 由另一个 Java 进程提供，原后端 systemd 单元已停止并记录退出码 143；本次未启停现有进程。此前 `/tmp/fm-workbench-delivery.Y9bV9k/` 已清理，历史测试数量属于上次验收结果，本次仅复核服务及工作稿状态，复跑脚本仍在仓库中。

### 2026-11-21 · 工作台源码编辑闭环

本轮四项已实现并逐项验收：[契约](frontend/docs/contracts/workbench-source.md) / [真实验收记录](backend/docs/audits/2026-11-21-workbench-source.md)。实时工作台 AI 请求只修改工作稿，`edited` 结果不登记成片；工作稿状态按源码指纹判定；确认出片使用带版本和源码基线的可查询、幂等后台作业；精准请求携带实际 JSX 原文、文件指纹及位置，在独立副本验证修改范围后写回。旧制作工作流仍保留默认出片行为。

真实 DSH Agent + Remotion 验收已完成：基线 v1 → 手动修改/撤销 → 过期目标拒绝 → 精准 AI 修改且仍为 v1 → 预览热更新 → 明确出片 v2 → 同请求重试仍为 v2。最终视频经 ffprobe 核对为 60 帧；没有改动原 coffee 工程。Java 与实际预览服务的写入互斥也已实测。

最终回归为 **725 项 Java 测试零失败（1 项跳过）、153 项前端测试通过、11 项后端 Node 测试通过，TypeScript / Vite 构建通过**。独立开发后端 `8090` 已更新到验收构建，生产数据的 coffee 场景仍为 v1、工作稿保持 clean。前端代码与构建产物已更新，已有 `5173` Vite 进程继续提供页面；未启动前端 systemd 服务，未更换桌面安装包。构建指纹、备份和部署核对见上述验收记录。

以下 2026-11-20 记录保留各轮当时的状态，不代表本轮仍未接入对应接口。

2026-11-20 实时预览后端增量：已按 [live-preview.md](frontend/docs/contracts/live-preview.md) 实现启动/复用、健康查询和停止，含并发启动去重、三个就绪预览及一个临时启动名额、POST 心跳续期、十分钟空闲回收及后端退出清理。已接桌面资源打包与启动路径；工作台控件、元素拾取和属性面板由前端独立接入。当前开发只覆盖第一、二期的后端配套，不包含第三期源码改写。

本轮验证：隔离目录 `mvn clean package` 共 680 项测试，0 失败、0 错误、1 跳过，其中新增 14 项预览测试。真实 Node 夹具验证启动失败和超时进程树清理；实际预览壳验证共享依赖打包、源码热更新、编译失败保留上次结果及修正恢复。完整 JAR 在独立 SQLite 和 coffee 源码副本上验证 HTTP 启停、复用、健康查询、后端退出清理与源码未修改。桌面壳构建通过；未替换正在运行的后端或安装包，尚未验收工作台画面与 MP4 逐帧一致性。

后续独立审查修复（同日）：取消就绪 PID 与启动句柄强绑定；启动失败由握手流程收尾，回收不抢走失败原因；新预览就绪后才淘汰旧预览，失败保留原有会话；停止等待移出共享锁；HTTP 暂时不响应不杀存活进程；新增关闭码 `live_preview_stopping`，成功/业务错误响应均 `no-store`；共享依赖默认值改为空并按脚本位置定位。已保留前端新增的 `@babel/parser` 检查及父进程消失退出逻辑。

修复后重新验证最新预览脚本：隔离 `clean package` 共 **689 项 Java 测试，0 失败、0 错误、1 跳过**（预览测试现为 23 项）；前端预览/编辑测试 **11 项通过**。真实转发进程 PID 不同仍可启动；强杀转发父进程和完整 Java 服务后预览自动退出；完整 JAR 在 `backend/` 默认路径、独立数据库上通过启动、复用、查询、停止及错误响应不缓存验证。均为 Linux 测试，Windows 强杀后的安装态验收尚未执行。未替换现有运行服务或安装包；复跑入口见 [后端 README](backend/README.md#源码实时预览)。

| 范围 | 已实现 / 已核对 | 仍有边界 |
|---|---|---|
| 自然语言创作 | Agent 改 Remotion 源码、保存快照、渲染并登记版本；对话改工程后可触发渲染 | 依赖已配置的引擎与模型，生成质量需审片 |
| 对话过程 | 阶段正文、工具与推理记录、SSE、后台回复收集与持久化；协议与编排已拆分 | 阶段说明的内容和节奏仍受模型行为影响 |
| 创作任务 | 异步请求、任务身份与会话关联、进度回读、取消及中断状态；轨道恢复和镜头操作另有后台接口 | 旧 `task` 与源码 `creation` 各有生命周期；客户端需主动接入新后台接口 |
| Skill 预设 | JSON 映射生成、节点动作校验、条件输入、草稿编辑与启用、落地项目指引 | 校验不能证明全部自然语言建议正确，仍需人工审阅 |
| 工作流 | 定义/版本/运行数据经本地文档服务保存；关联项目后制作节点调用真实创作 | 其他节点的自动执行能力不同，不等同于通用任意节点执行引擎 |
| 源码与版本 | 渲染使用独立源码快照；历史恢复校验指纹并新增版本 | 无快照的旧视频不能恢复工程；外部资源与共享依赖不全在快照内 |
| 视频轨道 | 两类渲染出口写独立清单；按视频路径、视频 SHA-256 和源码指纹核对；可靠历史版本可补建 | 超限/采集不全回退成片轨；不能从无来源的 MP4 还原元素 |
| 工作台反馈 | 成片播放、片段定位、时间范围与画面区域引用、版本查看 | 当前桌面 UI 尚未接入元素拾取与属性面板 |
| 可视化编辑 | 实时预览读取源码属性、写回/撤销；后端校验精准 JSX 目标；工作稿状态、AI 只改稿与确认出片均已接线 | 精准范围为源码 JSX；跨组件/导入修改需扩大范围；安装态及多平台仍需验收 |
| 桌面交付 | 本机 Linux 桌面已更新轨道修复并完成实测 | 尚不能据此宣称其他机器或所有平台验证完成 |

## 2026-11-19 → 2026-11-20 已完成

### 后端目录与职责整理

- `workflow` 保留需求、纠正和工作稿；创作编排迁入 `creation`；产物与渲染归入 `artifact` / `render`。
- 合并 8 处单实现 `store/impl` 层；项目配置、互斥、指纹、快照与状态归入 `project`。
- 对话拆出 SSE 写入、回复监听、事务保存与耗时统计；DSH 拆出 RPC、逐轮事件与读取循环。
- 工程渲染与版本提交、素材导入、创作参考检索进一步按职责分离。
- 模块路径与依赖无环检查已加入；原有 API 与数据库结构保持兼容。

当前入口规模：`ChatStreamService` 502 行、`DshSdkSession` 194 行、`ProjectCreationService` 448 行、`AssetService` 274 行、`CreateAgentRunner` 392 行。行数用于帮助定位职责，不作为性能或质量指标。

### 通用轨道修复与桌面验证

**根因：** 工作台此前读取项目根目录的一份 `sequences.json`，而不同渲染出口未统一生成它，也没有绑定历史视频版本。

现实现：实际渲染帧采集 → 结构校验 → 保存视频旁的隐藏轨道文件 → 前端按正在播放的视频读取；切换预览时清除旧轨道。源码渲染、内置场景渲染及可靠历史恢复共用该约定。后端专用错误码被客户端归一化导致恢复未触发的问题，也已修正并加入回归。

本机验收记录：

- coffee：900 帧 / 30 fps / 30 秒；恢复出五段连续片段，边界为 0、3、11、19、26.333、30 秒。
- 点击第三段，视频定位到 11 秒，显示 11–19 秒范围及“引用给 AI”；重新进入读取已保存清单。
- 恢复前后视频文件 SHA-256 一致，`project_scenes` 与 `project_scene_versions` 记录一致。
- 独立样例覆盖嵌套、条件序列与实际 MP4 渲染；源码工程和内置场景的后端出片接口均验证自动保存轨道。
- 轨道修复的前后端及 Remotion 资源已更新至本机桌面安装；这不是一次 GitHub Release 发布。

截图见 [README 主图](docs/assets/screenshots/workbench-coffee.png)，来源说明见 [截图记录](docs/assets/screenshots/README.md)。

### 本轮后端查询优化

轨道恢复原本调用 `listVersions()`，加载和解析项目全部历史 `film_json` 后再查找产物。现增加 `findLatestVersionByArtifact(projectId, artifactPath)`，以项目和精确产物路径过滤，按版本降序 `LIMIT 1`。

- 保留恢复产生多个版本共用同一视频时“取最新匹配版本”的行为。
- 不跨项目查找，不返回其他视频快照；空路径和未找到返回空。
- 避免无关历史 JSON 的读取与反序列化；本轮没有宣称 SQL 扫描复杂度或延迟的量化提升。
- 不更改数据库表或公开 HTTP 接口。该项是本轮源码改动，尚未替换桌面已安装 JAR。

### 工程版本的元素声明与文字写回

- 新增按版本读取和[文字写回接口](frontend/docs/contracts/scene-edit-metadata.md)，在源码快照中校验 `src/editable-elements.json`，首版支持稳定 ID 与 `text` 属性。
- 独立两版样例通过 HTTP 和 SQLite 集成测试：各自返回本版标题，读取不会改工作稿或写版本；缺声明、旧来源、指纹不符及无效声明均不提供字段。
- 写回从隔离快照渲染；成功后同步更新工作区的声明文件，提交新快照、视频、轨道和 `element_edit` 版本，后续普通渲染沿用新文字。工作稿或版本冲突时不提交；渲染失败不推进版本，提交失败恢复本次写入的文字，旧快照与旧视频不变。
- 9 项 MockMvc + SQLite 写回用例通过，覆盖再次渲染、在途工作稿变化及提交冲突回滚。测试使用渲染器替身，尚未验收真实 Remotion 样片；未改前端实现或替换桌面资源。
- 独立服务上的 coffee v1 副本返回 `preview_only / manifest_missing`，MP4 接口仍返回 200，副本没有新增版本。未改原工程或安装包。

### 可替换镜头后端样例

- 独立样例固定两段镜头和一条可听配音，只把首段柱状图替换为排名卡片。4 秒局部预览实际渲染 120 帧，7 秒成片逐帧核对时序；片尾 90 帧解码像素一致，330 个音频包的内容与时间戳一致。
- 编译失败、越权修改和过期提交均被拒绝。单次本机实测目标镜头编译及渲染 7.46 秒，成片拼接 42 毫秒；不是普遍性能承诺。仅用预置组件验证，未接真实 Agent、桌面或首次创作链路。[复跑与边界](backend/docs/audits/shot-replacement-pilot.md)

### 首次创作镜头装配试点

- 现有异步创作作业可显式选择 `shot-timeline-v1`。仅开放给尚未出片的项目；Agent 的交付指令改为独立镜头组件、镜头清单和可选旁白，后端校验帧长和素材、生成总装、登记版本与稳定镜头 ID。旧项目及默认创作不变。[接口契约](backend/docs/shot-timeline.md)
- 隔离服务用预置源码实渲染并登记 210 帧、7 秒的有声 v1，轨道清单丢失后能恢复原镜头 ID 与时序；非法入口及已出片项目的新试点请求不推进版本。异步分流和重试用自动化测试验证，未调用真实模型。后端打包成功，Java 659 项通过、1 项跳过，Node 11 项通过。
- 这是全片装配入口，不是已开放的单镜头草稿/确认 API；后续需验证真实 Agent 首次出片，再接版本化镜头替换。未改前端、正式数据库或桌面安装。

### 镜头候选稿闭环

- 新增 `POST .../shot-candidates`：绑定当前场景版本、源码指纹、镜头 ID 和请求 ID，在 `.fengmotion/shot-candidates/` 隔离目录生成候选组件和局部预览；预览不会写工作区、轨道或数据库版本。
- 新增预览读取、显式 `commit` 和 `DELETE` 放弃接口。确认时重新从版本快照装配并渲染完整成片，通过工作区指纹和候选源码哈希复核后，才写回镜头组件、配置、源码快照、视频、轨道和 `shot_edit` 新版本。
- 重复请求复用候选，重复确认不重复推进版本；版本过期、源码变化、渲染失败和提交失败均拒绝或回滚，失败后候选可重试。新增 6 项 HTTP 集成用例，连同元素编辑和声明接口定向回归共 30 项通过。
- 只支持 `shot-timeline-v1` 硬切镜头；不迁移旧工程，不把预览当成已生效版本，也不宣称这是不受信 Agent 代码沙箱。前端暂不接入，桌面安装包未替换。

本轮最终验证：后端 `mvn clean package` 为 **666** 项 Java 测试，0 失败、0 错误、1 跳过；候选稿、元素声明和文字写回定向 HTTP 测试 30 项通过；镜头装配 Node 单元测试 4 项通过。验证使用隔离 SQLite、临时项目目录和渲染器替身，没有写入用户项目或正式数据库。

## 验证记录

| 检查 | 结果 | 范围与时间 |
|---|---|---|
| 后端 `mvn clean package` | 623 项，0 失败 / 0 错误，1 跳过 | 2026-11-20 轨道修复轮次，含此前目录重构 |
| 前端 `node --test tests/*.test.mjs` | 121 项通过 | 2026-11-20 轨道修复轮次；须在 `frontend/` 中执行 |
| Node 桥接与轨道测试 | 7 项通过 | `backend/src/test/*.test.mjs`，轨道修复轮次 |
| TypeScript + Vite 构建 | 通过 | 轨道修复轮次；存在产物体积与依赖指令提示 |
| 桌面实测 | 通过上述 coffee 与真实渲染操作 | 本机 Linux 安装态，非全平台结论 |
| 本轮查询优化定向测试 | 15 项通过 | `ProjectSceneSnapshotTest`、`ProjectTimelineServiceTest`、`ModuleLayoutTest` |
| 后端体系核对全量回归 | 625 项，0 失败 / 0 错误，1 跳过；Node 7 项通过 | 2026-11-20 后续体系梳理，包含查询优化；执行 `mvn test`，未打包或更新桌面 |
| 元素声明接口全量回归 | 635 项，0 失败 / 0 错误，1 跳过；Node 7 项通过 | 2026-11-20，含 10 项新接口用例及独立服务的 coffee 兼容检查；未更新桌面 |
| 元素声明及文字写回全量打包 | Java 649 项，0 失败 / 0 错误 / 1 跳过；Node 7 项通过 | 隔离目录 `mvn clean package`；写回用例使用渲染器替身，未更新桌面 |

以上计数是对应轮次的记录，不代表其他并行工作区改动已经重新全量验收。历史阶段数字保留在各阶段文档中，不累计为本轮测试数。

### 后端体系梳理

新增 [后端体系地图](backend/SYSTEM_MAP.md) 与 [后端开发指南](backend/DEVELOPMENT.md)，梳理模块、六条执行链、接口族、25 张表、项目文件、内存状态和外部运行时，并为功能/优化/文档/测试开发列出入口和验证矩阵。

本轮重新跑过当前后端 625 项 Java 测试（真实 provider 可选项跳过）及 7 项 Node 测试；记录见 [体系核对基线](backend/docs/audits/2026-11-20-system-baseline.md)。只更新文档和测试事实，没有修改业务行为或部署安装包。项目活动检查、能力声明、路径规则、后台任务恢复等差异列为后续专项任务。

## 下一步优先级

1. **真实 Agent 镜头候选**：让 Agent 交付符合镜头组件契约的候选源码，并在受控测试项目走完预览、确认和失败重试。
2. **实时编辑扩展**：继续验证复杂工程、循环实例、动态几何和跨组件修改；已有工作稿/精准目标/确认出片不再依赖元素声明文件。
3. **长任务统一处理**：轨道恢复、镜头预览和完整提交后台化，明确去重、取消、重启中断与重试语义。
4. **产物生命周期和诊断**：统一视频、轨道、封面、源码快照的路径与提交/清理规则，让失败可追踪。
5. **部署与发布一致性**：对齐前端、后端和运行时版本；补干净环境和多平台验收。

各项验收标准见 [ROADMAP.md](ROADMAP.md)。实时工作台已连接源码编辑闭环，旧声明接口继续保留兼容用途；当前安装包部署范围以各轮交付记录为准。

## 文档维护

- 项目整体进度以本页为入口；[前端进度](frontend/docs/dev/开发进度.md) 和 [后端状态](backend/docs/当前实现状态.md) 记录各自范围并链接本页。
- 每轮区分：已实现、已测试、已部署、已发布；需要更新的未发布变更记入 [CHANGELOG.md](CHANGELOG.md)。
- 旧记录保留日期和上下文，不用旧阶段“全是演示”“Agent 未接入”覆盖当前实现，也不把计划写成承诺。
