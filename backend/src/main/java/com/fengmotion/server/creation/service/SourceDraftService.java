package com.fengmotion.server.creation.service;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.List;
import java.util.function.Function;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.render.service.DraftBuildCheck;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.service.ProjectEnvironmentService;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.service.SourceEditSession;
import com.fengmotion.server.skill.service.SkillCatalog;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@Service
@RequiredArgsConstructor
public class SourceDraftService {
    private final ProjectSourceSnapshots snapshots;
    @Autowired(required = false) private DraftBuildCheck draftBuild;
    @Autowired private BotProjectTasks botTasks;
    private com.fengmotion.server.creation.domain.CreationSessionAccess sessionAccess;

    @Autowired
    void setSessionAccess(com.fengmotion.server.creation.domain.CreationSessionAccess sessionAccess) {
        this.sessionAccess = sessionAccess;
    }

    private String switchContext(Path root, CreateRequest request, Path cwd) {
        if (sessionAccess == null || request.userMessageId() == null) return "";
        String engine = com.fengmotion.server.harness.domain.HarnessEngine.selected(request.harness()).id;
        var latest = CreationAgentSessionStore.findLatest(root, request.sessionId(), null);
        if (latest.isEmpty() || engine.equals(latest.get().harness())) return "";
        var previous = CreationAgentSessionStore.find(root, request.sessionId(), engine, cwd);
        java.time.Instant seenAt = null;
        if (previous.isPresent()) {
            try { seenAt = java.time.Instant.parse(previous.get().updatedAt()); }
            catch (java.time.format.DateTimeParseException ignored) { /* old binding without a timestamp */ }
        }
        return sessionAccess.switchContext(request.sessionId(), request.userMessageId(), seenAt);
    }

    /** 可用技能清单；单测与旧装配没有它时一律不列技能。 */
    private SkillCatalog skills;
    private org.springframework.beans.factory.ObjectProvider<ProjectWorkflowBindingService> workflowBindings;
    private com.fengmotion.server.skill.service.SkillIntegrationService integrations;
    @Autowired(required=false)
    public void setIntegrations(com.fengmotion.server.skill.service.SkillIntegrationService integrations){this.integrations=integrations;}
    /** 来源技能步骤运行：用 ObjectProvider 懒取，避免与步骤服务的 Bean 装配环。 */
    private org.springframework.beans.factory.ObjectProvider<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService> skillWorkflow;
    @Autowired(required = false)
    public void setSkillWorkflow(org.springframework.beans.factory.ObjectProvider<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService> skillWorkflow) { this.skillWorkflow = skillWorkflow; }

    @Autowired(required = false)
    public void setSkillCatalog(SkillCatalog skills) { this.skills = skills; }

    /** 通用导演模板清理：原生网页技能项目删掉从没被写过的 lookdev / film-plan / quality-bar 模板副本。 */
    private com.fengmotion.server.workflow.service.WorkflowToolRunner workflowTools;
    @Autowired(required = false)
    public void setWorkflowTools(com.fengmotion.server.workflow.service.WorkflowToolRunner workflowTools) { this.workflowTools = workflowTools; }

    /** 项目 AGENTS.md 生成器：确认是原生网页技能后切到精简指引；单测与旧装配没有它时保持原样。 */
    private com.fengmotion.server.project.service.ProjectDirectoryService directories;
    @Autowired(required = false)
    public void setDirectories(com.fengmotion.server.project.service.ProjectDirectoryService directories) { this.directories = directories; }

    @Autowired(required = false)
    public void setWorkflowBindings(org.springframework.beans.factory.ObjectProvider<ProjectWorkflowBindingService> bindings) { this.workflowBindings = bindings; }

    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId) {
        return run(root, request, instruction, resources, agent, projectId, false);
    }

    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId, boolean shotTimeline) {
        return run(root, request, instruction, resources, agent, projectId, shotTimeline, null);
    }

    /**
     * @param metaReader 读合成实际规格（时长、尺寸）的回调；为 null 时不做需求核对（只改工作稿或旧调用方）
     */
    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId, boolean shotTimeline,
            Function<Path, RequirementChecks.Meta> metaReader) {
        return run(root, request, instruction, resources, agent, projectId, shotTimeline, metaReader, null);
    }

    static final String ASK_INSTRUCTION = "\n\n## 交互模式：只提问 / Plan（只读）\n"
            + "本轮仅输出并整理方案或回答，结束后等待用户确认。禁止在同一回合修改 src/ 或 film.config.json。只读调查并回答问题或给出方案，不要修改、创建或删除任何工程文件，也不要渲染或出片。"
            + "需要时可以读取工程文件来回答；本轮若意外修改源码会被基线快照自动还原。这些安排属于内部流程，不要在给用户的回复里提。";

    /** 制作/改稿轮的跨轮多轨约束；首轮大指令与精简续轮都会带上，避免旧 AGENTS.md 缺失新规则。 */
    static final String MULTITRACK_DRAFT_RULES = "\n\n## 真实多轨与改稿范围\n"
            + "- 工程为 Remotion 或原生网页时，新制作默认把可独立控制的叠层（背景、主体/角色、前景、图形/卡片、字幕/文字、音视频素材）拆成真实、命名且稳定可辨的轨道："
            + "Remotion 用各自同级 `<Sequence name=\"…\" from={…} durationInFrames={…}>`，原生网页用 `window.fengmotionTimeline`（schemaVersion 1、timeUnit seconds、唯一稳定 id 与可辨名称、kind、真实 start/duration、同轨不重叠、最多 60 轨/400 片段）。"
            + "只保留真实存在的层，不要求也不生成空轨、空 Sequence 或假轨；单层画面保留真实整片轨即可，母带混音不拆假音轨。\n"
            + "- 旧工程默认不重构轨道；只有用户主动要求多轨化时才拆分或补声明，且只重构分组与命名，保持原画面内容、总时长、帧时序、叠放顺序与动画不变，不重新卡点。\n"
            + "- 目标改稿只改指定时间段/区域/JSX 片段，保留其他轨道、叠层、音频、字幕、样式与时间轴不动。";

    /**
     * @param renderProbe 出片前的可渲染性检查（见 {@link RenderCheck}）；为 null 时不检查（只改工作稿或旧调用方）
     */
    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId, boolean shotTimeline,
            Function<Path, RequirementChecks.Meta> metaReader, RenderCheck.Prober renderProbe) {
        return run(root, request, instruction, resources, agent, projectId, shotTimeline, metaReader, renderProbe, false);
    }

    CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId, boolean shotTimeline,
            Function<Path, RequirementChecks.Meta> metaReader, RenderCheck.Prober renderProbe, boolean directionOnly) {
        if (request != null && request.askOnly()) {
            return runAskOnly(root, request, instruction, resources, agent, projectId);
        }
        var step = stepContext(request);
        /* 环境/绑定核对：步骤面板（严格分步）仍是硬关卡；自然对话里降级为一行提示交给模型自己判断（
           技能就是工作目录里的文件，缺什么由 agent 读到时如实报告），不再在用户说「继续」时整轮 409、模型都没启动。 */
        List<String> environmentNotes = new java.util.ArrayList<>();
        if (workflowBindings != null && request.skill() == null) {
            var bindings = workflowBindings.getIfAvailable();
            if (bindings != null) {
                try {
                    bindings.requireForCreation(projectId, root);
                } catch (com.fengmotion.server.common.ApiException unavailable) {
                    if (step.isPresent()) throw unavailable;
                    log.warn("项目工作流绑定核对未通过，自然对话继续：project={} reason={}", projectId, unavailable.getMessage());
                    environmentNotes.add("项目绑定的工作流核对未通过（" + unavailable.getMessage() + "）；按技能目录里现有文件继续，遇到缺失时如实告诉用户。");
                }
            }
        }
        // 从步骤页直接启动的新项目还没有原始需求。只在已登记的制作作业内初始化，
        // 使用台账里的首条用户原话，不把技能说明、后续步骤指令或重试意见写成原文。
        if (step.isPresent() && workflowTools != null
                && Files.notExists(root.resolve("prompt.original.md"), LinkOption.NOFOLLOW_LINKS)) {
            workflowTools.initPromptFirstProject(root, projectId, step.get().originalBrief());
        }
        boolean usePersistentSession = step.isEmpty() && request.sessionId() != null && !request.sessionId().isBlank();
        try (var workspace = usePersistentSession
                ? SourceEditSession.openDirect(snapshots, root, request.sourceHash())
                : SourceEditSession.open(snapshots, root, request.sourceHash())) {
            boolean direct = workspace.isDirect();
            /* 项目笔记与外部技能工作目录：直接工作模式下原地读写零搬运，仅隔离副本模式才需要拷进拷出。 */
            var notes = direct ? null : ProjectNotes.copyIn(root, workspace.path());
            var plannedSkill = SkillBrief.plan(request.skill(), root, skills);
            boolean externalSkill = plannedSkill.chosen() != null && !plannedSkill.chosen().builtin();
            boolean useSkillWorkspace = step.isPresent() || externalSkill || SkillWorkspaceFiles.hasManagedFiles(root);
            var skillFiles = (!direct && useSkillWorkspace) ? SkillWorkspaceFiles.copyIn(root, workspace.path()) : null;
            /* 技能原文整目录只读放进副本 .fengmotion/skills/（不进指纹、不写回）；先解出接入说明，
               以便判断是否为 native-page 工作流（决定上传素材描述是否注入 Remotion 强指令）。 */
            var skillPlan = SkillBrief.recommend(
                    SkillBrief.install(plannedSkill, workspace.path(), skills, direct),
                    instruction, resources);
            var integration=installIntegration(skillPlan,workspace.path(),step.isPresent(),environmentNotes);
            boolean nativePage = integration != null && "native-page".equals(integration.spec().path("execution").asText(""));
            /* 原生网页技能不需要 Remotion 起步、组件库、截帧自检这些通用指引：本轮起把项目 AGENTS.md 切成精简版，
               让技能自身的范例与流程成为唯一的画法来源（不往模型上下文叠平台规则）。 */
            if (nativePage && directories != null) {
                directories.upgradeAgentGuide(workspace.path(), projectId, true);
                if (!direct) directories.upgradeAgentGuide(root, projectId, true);
            }
            if (nativePage && workflowTools != null) {
                var removed = workflowTools.removeUntouchedGenericDrafts(root);
                if (!direct) workflowTools.removeUntouchedGenericDrafts(workspace.path());
                if (!removed.isEmpty()) log.info("原生技能项目移除未使用的通用导演模板：project={} files={}", projectId, removed);
            }

            /* 上传附件放进这份副本：public/uploads 随改动写回、进入指纹与版本快照；
               普通内置对话模式下 Agent 没改代码时调用 markPrepared() 不触发无意义写回；
               但外部技能工作区（含步骤工作流与对话页外部技能）中用户首轮上传音频/视频后 Agent 往往先提问（awaiting_user）
               或只写笔记，必须保留上传文件落盘，绝不能因 markPrepared() 随副本一起删掉。 */
            var prepared = UploadReferences.prepare(workspace.path(), resources, nativePage);
            if (prepared != resources && !useSkillWorkspace) workspace.markPrepared();
            resources = prepared;

            /* 已确认的前置产物在项目 .fengmotion/ 下，不会随源码副本带进来：本轮开始前安全复制进副本的
               .fengmotion/step-inputs/，并把映射写进步骤上下文，保证下一步真的能读到上一步的文件。 */
            StepInputs.Result stepInputs = step.map(context -> StepInputs.prepare(root, workspace.path(), context)).orElse(null);
            /* 前置产物缺了 / 内容变了：明确停在这一步，让用户回到那一步重做，而不是让 AI 凭记忆猜着继续。 */
            if (stepInputs != null && stepInputs.conflicted()) {
                throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.CONFLICT,
                        "skill_step_prerequisite_conflict",
                        stepInputs.missing().isEmpty()
                                ? "前一步的产物内容变了，不能继续；请回到那一步重新运行"
                                : "前一步的产物不见了，不能继续；请回到那一步重新运行");
            }
            if (step.isPresent()) writeStepContext(workspace.path(), step.get(), stepInputs, nativePage);
            SkillStepProgress.prepare(root,workspace.path(),integration);
            if (skillPlan.recommendation() != null) {
                log.info("本轮推荐技能：project={} skill={} 原因={}", projectId, skillPlan.recommendation().skill().name(),
                        skillPlan.recommendation().reason());
            }
            if (skillPlan.mode() != SkillBrief.Mode.NONE) {
                log.info("本轮技能：project={} mode={} 列出 {} 个", projectId, skillPlan.mode(), skillPlan.listed().size());
            }

            /* 需求核对只在会出片的轮次做：从用户原话提取可核对项，列进指令并写进 qa/requirements.json。 */
            boolean checking = metaReader != null && !request.draftOnly();
            var requirements = checking
                    ? RequirementChecks.extract(RequirementChecks.sources(workspace.path(), request.intent()),
                            resources.resolved().stream().anyMatch(r -> "upload".equals(r.kind()) && "audio".equals(r.usage())))
                    : new RequirementChecks.Requirements(java.util.List.of());
            /* RC5：用户说片长别动，动手前先记下现在的长度，出片前按它核对。 */
            if (requirements.keepsDuration()) requirements = requirements.withBaseline(baseline(workspace.path(), metaReader));
            if (!requirements.isEmpty()) RequirementChecks.writeRequirements(workspace.path(), requirements);

            String workspaceNote = direct
                    ? "\n你当前直接在项目根目录工作，所有源码、笔记、音频、歌词及技能工作目录（如 mv/、styles/、sketches/、character-sheet.png 等）的改动都会就地持久保留。"
                    + (useSkillWorkspace ? "制作过程中产出的角色设定图、风格样图或场景自检图（写入 sketches/、character-sheet.png、mv/ 等位置）会实时呈现在工作台。" : "")
                    : (useSkillWorkspace
                    ? "\n本轮在独立工作稿副本中执行。除平台源码目录（src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/JSON）与根目录 .md 笔记外，"
                    + "本技能在项目根下新建的工作子目录与中间产物（如 mv/、sketches/、character-sheet.png、evidence/、fixtures/、lib/、kit/、fonts/、voice/、out/、renders/、covers/、reference-uploads/、lyrics.srt 等）也会跨轮完整保留。"
                    + "制作过程中每产出一张角色设定图、风格样图或场景自检图（写入 sketches/、character-sheet.png、mv/ 等位置），前端工作台都会实时展示给用户观看。"
                    + "不要操作原项目绝对路径。"
                    : "\n本轮在独立工作稿副本中执行。允许写入 src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/样式/JSON配置；"
                    + "根目录的 .md 笔记（如 decisions.md、需求确认.md）会保留到下一轮；其他工程资料作为上下文读取，不会写回。不要操作原项目绝对路径。");
            if (!directionOnly && !request.draftOnly() && !request.askOnly() && !nativePage && step.isEmpty()) {
                workspaceNote += "\n本轮为平台出片模式：完成源码与 `--stills` 截帧自检后直接回复交稿即可，平台会在你结束后自动执行完整 MP4 渲染与版本登记；不要自己运行不带 `--stills` 的 `render-project.mjs` 渲染整片 MP4。";
            }
            String effectiveInstruction = adaptExternalSkillDraftInstruction(instruction, externalSkill, step.isPresent(), request.draftOnly(), nativePage, integration);
            String history = usePersistentSession ? switchContext(root, request, workspace.path()) : "";
            String scopedInstruction = history + effectiveInstruction + SkillBrief.instructionBlock(skillPlan)
                    + integrationInstruction(integration, step.isPresent())
                    + stepInstruction(step.orElse(null), stepInputs, nativePage)
                    + RequirementChecks.instructionBlock(requirements)
                    + (shotTimeline ? "" : MULTITRACK_DRAFT_RULES) + workspaceNote
                    + (environmentNotes.isEmpty() ? "" : "\n\n" + String.join("\n", environmentNotes));
            String resumeTurnPrompt = usePersistentSession ? buildResumeTurnPrompt(request, instruction, externalSkill) : null;
            if (resumeTurnPrompt != null) resumeTurnPrompt = history + resumeTurnPrompt;
            if (resumeTurnPrompt != null && !environmentNotes.isEmpty()) resumeTurnPrompt += "\n\n" + String.join("\n", environmentNotes);
            /* 续轮只发用户原话；会话中途换了技能（或停用旧技能切回通用流）时，原生会话里还是旧技能的说明 —— 这一轮补发一次明确变更。 */
            String skillSignature = skillSignature(skillPlan, integration);
            String previousSignature = usePersistentSession ? SkillSessionMarker.read(root, request.sessionId()) : null;
            if (resumeTurnPrompt != null && usePersistentSession && !skillSignature.equals(previousSignature)) {
                String skillBlock = SkillBrief.instructionBlock(skillPlan) + integrationInstruction(integration, false);
                if (!skillBlock.isBlank()) {
                    resumeTurnPrompt += "\n\n## 本轮起改用的技能（与此前不同，以这里为准）" + skillBlock;
                } else if (previousSignature != null && !previousSignature.isBlank() && skillPlan.mode() == SkillBrief.Mode.NONE) {
                    resumeTurnPrompt += "\n\n## 本轮起已停用此前技能，切回通用工作流\n不再沿用旧技能的步骤与模板，按 AGENTS.md 与用户当前要求自由推进。";
                }
            }
            if (usePersistentSession) SkillSessionMarker.write(root, request.sessionId(), skillSignature);
            String startHash = ProjectWorktreeService.fingerprint(workspace.path());
            var stepBaseline=step.isPresent()?StepWriteGuard.capture(workspace.path()):null;
            var allowedWrites=step.map(s->{
                var currentStep=s.steps().stream().filter(v->v.id().equals(s.stepId())).findFirst().orElseThrow();
                boolean lastStep=!s.steps().isEmpty()&&s.steps().get(s.steps().size()-1).id().equals(s.stepId());
                return StepWriteGuard.effectiveAllowed(currentStep.allowedWrites(),currentStep.outputs(),currentStep.instruction(),lastStep);
            }).orElse(java.util.List.of());
            /* RC7：Agent 超时时副本里已有的改动不能随副本一起丢（实测 20 分钟改动全回滚）。
               这一层 try 只为在副本关闭前把改动写回工作稿，见 keepDraft；正文缩进保持原样。 */
            final var effectiveResources = resources;
            long turnStartedAtMillis = System.currentTimeMillis();
            try {
            boolean skillsOff = skillPlan.mode() == SkillBrief.Mode.NONE;
            java.util.function.Supplier<CreateAgentRunner.AgentOutcome> run = () -> ask(agent, shotTimeline,
                    workspace.path(), scopedInstruction, effectiveResources, request.previewImage(), projectId, request, skillsOff);
            CreateAgentRunner.AgentOutcome outcome;
            int stillsUsed;
            boolean edit = request.draftOnly() || request.scope() != null || request.target() != null;
            try (var budget = StillsBudget.open(workspace.path(), direct ? 24 : StillsBudget.limit(edit))) {
                if (usePersistentSession && Boolean.TRUE.equals(request.botDispatch())) {
                    try (var bots = new BotTurn(root, projectId, request, botTasks, effectiveResources)) {
                        outcome = agent.withPersistentSession(root, request.sessionId(), resumeTurnPrompt, bots, run);
                    }
                } else if (usePersistentSession) {
                    outcome = withEnvironment(agent, root, projectId, request.sessionId(), resumeTurnPrompt, run);
                } else {
                    outcome = run.get();
                }
                stillsUsed = budget.used();
            }
            requireRunning();
            if(stepBaseline!=null)StepWriteGuard.verify(workspace.path(),stepBaseline,allowedWrites);
            var skillProgress=SkillStepProgress.validate(workspace.path(),integration,step.isPresent());
            step.ifPresent(context -> requireStepReport(workspace.path(), context));
            // 工作副本随本方法结束就会被删：产物必须在关闭前，按本次 requestId 暂存到项目受控目录。
            step.ifPresent(context -> stageStepProgress(workspace.path(), root, context, integration));
            boolean awaitingSkillDecision=skillProgress!=null && !"ready".equals(skillProgress.path("state").asText());
            if(awaitingSkillDecision) {metaReader=null;renderProbe=null;requirements=new RequirementChecks.Requirements(java.util.List.of());}
            /* 原生网页技能有自己的出图 / 试片 / 自检脚本：平台不再对它跑 Remotion 试渲染与需求核对（那套是给 Remotion 工程的），
               更不会因为 Remotion 检查不过就把技能的一轮判失败。 */
            if(nativePage) {metaReader=null;renderProbe=null;requirements=new RequirementChecks.Requirements(java.util.List.of());}

            String reply = outcome.reply();
            long elapsed = outcome.elapsedMs();
            RequirementChecks.Result checks = null;
            if (!requirements.isEmpty() && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                // 只记录客观核对结果，不再背着用户偷偷发起多轮隐藏回灌重跑
                checks = verify(workspace.path(), requirements, metaReader);
                log.info("需求核对：project={} 通过 {}/{} 缺={} 无法核对={}", projectId, checks.passed(), checks.total(),
                        checks.missing(), checks.unverifiable());
            }
            /* 出片前的可渲染性检查：仅做客观检查并记录结果，不再背着用户静默触发隐藏二次/三次重跑。 */
            RenderCheck.Result renderCheck = null;
            var audited = new java.util.concurrent.atomic.AtomicReference<java.util.List<FrameAudit.Frame>>(java.util.List.of());
            java.util.function.Consumer<Path> measure = dir -> audited.set(FrameAudit.measureAll(dir));
            if (renderProbe != null && !request.draftOnly()
                    && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                renderCheck = RenderCheck.run(renderProbe, workspace.path(), measure);
                requireRunning();
                log.info("出片前检查：project={} 通过={} 跳过={} 帧={} 耗时={}ms", projectId, renderCheck.passed(),
                        renderCheck.skipped(), renderCheck.frames(), renderCheck.elapsedMs());
            }
            if (renderCheck != null && renderCheck.passed()
                    && !FrameAudit.allowsBlack(RequirementChecks.sources(workspace.path(), request.intent()))) {
                double fps = fpsOf(workspace.path(), metaReader);
                boolean complete = FrameAudit.complete(audited.get(), renderCheck.frames());
                var black = complete ? FrameAudit.longestBlack(audited.get(), fps) : null;
                checks = RequirementChecks.append(checks, complete ? FrameAudit.check(black, false) : FrameAudit.unavailable());
                log.info("出片前画面检查：project={} 抽帧={} 完整={} 疑点={}", projectId, audited.get().size(), complete,
                        black == null ? "无" : black.label());
            }
            /* RC8：要字幕却一帧成片都没截过——「字幕已修好」只是看代码下的结论。 */
            if (checks != null && requirements.items().stream()
                    .anyMatch(i -> RequirementChecks.CAPTIONS.equals(i.kind()) && "on".equals(i.value()))
                    && stillsUsed == 0) {
                checks = RequirementChecks.append(checks, new RequirementChecks.Check(RequirementChecks.FRAMES, "字幕截帧确认",
                        RequirementChecks.MISSING, "这一轮没有截过一帧成片看字幕，字幕是否看得见、是否对得上没有确认"));
            }
            /* 核对结果在出片前检查之后才写进 qa/：打包缓存键含工作副本全部内容（qa/ 也在内），
               先写会让检查用不上刚才读合成规格时的打包，实测多花约 40 秒重新打包。 */
            if (checks != null) RequirementChecks.writeResult(workspace.path(), checks);
            /* 方向样张在副本的 sketches/ 下：不进指纹、不写回，副本一关就没了。
               所以写回之前先收集到项目 .fengmotion/sketches/<requestId>/。只改工作稿的轮次不做样张。 */
            var sketches = step.isPresent() ? java.util.List.<SketchCollector.Sketch>of()
                    : SketchCollector.collect(workspace.path(), root, request.requestId(), turnStartedAtMillis);
            var used = SkillBrief.settle(skillPlan, request.skill(), workspace.path(), root).orElse(null);
            skillProgress=SkillStepProgress.validate(workspace.path(),integration,step.isPresent());
            step.ifPresent(context -> requireStepReport(workspace.path(), context));
            awaitingSkillDecision=skillProgress!=null&&!"ready".equals(skillProgress.path("state").asText());

            if (request.draftOnly() && !nativePage && !shotTimeline && draftBuild != null
                    && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                draftBuild.verify(workspace.path());
                requireRunning();
            }
            String hash=workspace.apply(()-> { requireRunning();return false; });
            boolean changed=!workspace.beforeHash().equals(hash);
            if (changed && direct) {
                String cpId = com.fengmotion.server.project.service.SourceCheckpointService.recordCheckpoint(
                        snapshots, root, request.sessionId(), request.requestId(), request.intent(),
                        workspace.baselineRelative(), workspace.beforeHash(), hash);
                if (cpId != null) workspace.retainBaseline();
            }
            /* 源码写回成功（或本轮没改源码）之后再写笔记与技能工作目录；直接工作模式下原地持久，无需搬运。 */
            if (!direct && notes != null) ProjectNotes.writeBack(workspace.path(), root, notes);
            if (!direct && skillFiles != null) SkillWorkspaceFiles.writeBack(workspace.path(), root, skillFiles);
            SkillStepProgress.save(root,skillProgress);
            if (!step.isPresent() && skillProgress != null && skillWorkflow != null) {
                var wf = skillWorkflow.getIfAvailable();
                if (wf != null) {
                    try {
                        wf.syncNaturalProgress(projectId, root, request.requestId(), skillProgress, reply);
                    } catch (RuntimeException syncFailure) {
                        log.warn("自然对话步骤进度同步到工作流台账失败（不影响本轮结果）：project={} err={}", projectId, syncFailure.getMessage());
                    }
                }
            }
            // 来源技能步骤作业：把工作副本路径一并交回（副本 close 后才删），供步骤收尾时归档源快照不收的产物。
            return new CreateAgentRunner.AgentOutcome(reply, elapsed, outcome.hasEntry(),
                    outcome.hasConfig(), changed, workspace.beforeHash(), hash, checks, stillsUsed, sketches, used, renderCheck,awaitingSkillDecision);
            } catch (com.fengmotion.server.common.ApiException failure) {
                if (direct) {
                    // 直接工作模式下，任何失败（超时、停止、上游中断、引擎报错）都保留现场并记录 Turn Checkpoint：
                    // 基线快照只覆盖平台源码目录（src/ public/ styles/ …），回滚会撤掉 styles/ 却留下 mv/、song.md，
                    // 而原生引擎会话仍记得自己写过这些文件 —— 文件、记忆与进度三方对不上。保留现场 + 一键回退才一致。
                    boolean cancelled = "creation_cancelled".equals(failure.getCode()) || CreationCancellation.isCancelled();
                    workspace.keepOnClose();
                    String afterHash = ProjectWorktreeService.fingerprint(workspace.path());
                    boolean sourceChanged = !workspace.beforeHash().equals(afterHash);
                    if (sourceChanged) {
                        try {
                            String cpId = com.fengmotion.server.project.service.SourceCheckpointService.recordCheckpoint(
                                    snapshots, root, request.sessionId(), request.requestId(),
                                    cancelled ? "[已停止] " + (request.intent() == null ? "" : request.intent()) : request.intent(),
                                    workspace.baselineRelative(), workspace.beforeHash(), afterHash);
                            if (cpId != null) workspace.retainBaseline();
                        } catch (RuntimeException cpFailure) {
                            log.warn("中断保稿记录检查点失败（不影响现场保留）：project={} err={}", projectId, cpFailure.getMessage());
                        }
                    }
                    if (AgentFailure.TIMEOUT.equals(failure.getCode()) || AgentFailure.PAYLOAD.equals(failure.getCode())) {
                        throw sourceChanged ? AgentFailure.kept(failure) : AgentFailure.untouched(failure);
                    }
                    if (!cancelled && sourceChanged && AgentFailure.FAILED.equals(failure.getCode())) {
                        throw AgentFailure.kept(failure);
                    }
                    throw failure;
                }
                /* 步骤轮次超时同样保稿：几十分钟画出的样图 / 草图不能随副本一起删掉。越界、进度报告错误等仍按原规则拒绝。 */
                throw keepDraft(failure, workspace, startHash, root, notes, skillFiles, projectId);
            }
        }
    }

    /**
     * 本轮的来源技能步骤上下文。请求带了 skillStep 元数据却没有由步骤服务预登记（线程上没有上下文、
     * 或身份对不上）时直接拒绝：不能借用普通制作 / 对话入口伪造一次「步骤作业」。
     */
    private java.util.Optional<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext> stepContext(CreateRequest request) {
        var service = skillWorkflow == null ? null : skillWorkflow.getIfAvailable();
        var context = service == null ? java.util.Optional.<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext>empty() : service.stepContext();
        if (!request.skillStepRun()) return context;
        var ref = request.skillStepRef();
        var expected = context.orElse(null);
        if (expected == null || ref == null || !java.util.Objects.equals(expected.requestId(), request.requestId())
                || !java.util.Objects.equals(expected.stepId(), ref.stepId())
                || !java.util.Objects.equals(expected.workflowId(), ref.workflowId())
                || !java.util.Objects.equals(expected.skillId(), ref.skillId())
                || expected.integrationRevision() != ref.integrationRevision()
                || expected.revision() != ref.revision())
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.CONFLICT, "skill_step_context_invalid",
                    "这一步没有经过服务端登记，已拒绝执行；请从步骤面板重新运行");
        if (!request.draftOnly()) throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                "validation_error", "来源技能步骤只能修改工作稿，不能直接出片");
        return context;
    }

    /** 工作副本里的步骤上下文（与指令同内容，便于 Agent 中途回看）。 */
    private static void writeStepContext(Path workspace,
            com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext step,
            StepInputs.Result inputs, boolean nativePage) {
        try {
            java.nio.file.Files.writeString(workspace.resolve(".fengmotion/step-context.md"), stepInstruction(step, inputs, nativePage));
        } catch (java.io.IOException failure) {
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.CONFLICT, "skill_step_context_invalid",
                    "无法在工作副本写步骤要求，已停止这一步");
        }
    }

    /** 步骤指令块。 */
    private static String stepInstruction(com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext step,
            StepInputs.Result inputs, boolean nativePage) {
        if (step == null) return "";
        StringBuilder out = new StringBuilder("\n\n## 来源技能步骤运行（只做这一步）\n\n")
                .append("当前步骤：**").append(com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.title(step.steps(), step.stepId()))
                .append("**（id `").append(step.stepId()).append("`，接入修订 ").append(step.integrationRevision()).append("）。\n")
                .append("完整要求见 `.fengmotion/step-context.md`。只完成这一步；不推进后续步骤。\n")
                .append("本步要求的画面、样帧、短试片、音频/混音、自检截图等都要用技能原工具真实做出来并登记为成果（可以是图片、音频、mp4 文件）；")
                .append("但不要通过平台接口提交 FengMotion 正式成片版本，正式成片由用户在工作台显式发起。\n")
                .append("做完后必须写 `.fengmotion/skill-progress.json`：{\"integrationRevision\":").append(step.integrationRevision())
                .append(",\"stepId\":\"").append(step.stepId()).append("\",\"state\":\"ready\",\"artifacts\":[\"项目相对路径\"]}。")
                .append("仍在做或要用户回答时写 working / awaiting_user——服务器不会把它们当成完成。\n");
        var currentStep=step.steps().stream().filter(s->s.id().equals(step.stepId())).findFirst().orElseThrow();
        boolean lastStep=!step.steps().isEmpty()&&step.steps().get(step.steps().size()-1).id().equals(step.stepId());
        var scope=StepWriteGuard.effectiveAllowed(currentStep.allowedWrites(),currentStep.outputs(),currentStep.instruction(),lastStep);
        out.append("本步允许改写到平台源码与笔记的文件/目录：").append(scope).append("。其余已有影片源码、时长和音轨不许改；越界会拒绝整轮写回。新样图和报告可放qa/或sketches/，列进产物清单归档。\n");
        if (nativePage && lastStep) {
            out.append("\n这是本工作流的最后一步：技能自己渲染、配好音的成片就是交付物，用户可在工作台直接登记为版本；")
                    .append("想接入工作台实时预览时，可选用 `.fengmotion/integrations/").append(step.skillId())
                    .append(".driver.json` 作为 `native-adapter --driver-file`。\n");
        }
        if (inputs != null && !inputs.entries().isEmpty()) {
            out.append("\n已完成的前置成果已复制进本轮副本 `.fengmotion/step-inputs/`，直接读取它们，不要重做：\n");
            for (var entry : inputs.entries()) out.append("- `").append(entry.copy()).append("` ← 原登记 `").append(entry.original()).append("`\n");
        }
        if (inputs != null && !inputs.omitted().isEmpty()) {
            out.append("\n注：另有 ").append(inputs.omitted().size())
                    .append(" 份较早步骤的已完成归档因超出本轮副本复制预算未复制到 `.fengmotion/step-inputs/`，它们在项目归档中完好无损，请直接读取当前工作目录里已持久化的工程文件继续。\n");
        }
        return out.toString();
    }

    /**
     * 在关闭工作副本之前，把这一轮的进度报告与它声称产出的文件复制到
     * {@code <项目>/.fengmotion/skill-workflow-staging/<requestId>/}。作业收尾时步骤服务只读这份暂存，
     * 不会再碰已删除的工作副本；报告与产物的来源仍以本 requestId 为唯一绑定。
     */
    private static void stageStepProgress(Path workspace, Path projectRoot,
            com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext step,
            com.fengmotion.server.skill.domain.SkillIntegration integration) {
        com.fengmotion.server.creation.skillworkflow.service.SkillStepProgressReport.stageReview(
                workspace, projectRoot, step.requestId(), step.stepId(), integration == null ? null : integration.revision());
    }

    private static void requireStepReport(Path workspace,
            com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.StepContext step) {
        boolean wrongStep = false;
        try {
            var report = SkillStepProgress.read(workspace);
            wrongStep = report != null && !step.stepId().equals(report.path("stepId").asText(null));
        } catch (RuntimeException failure) {
            // 报告损坏由 SkillStepProgress.validate 负责报错，这里只补步骤归属。
        }
        if (wrongStep) throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.CONFLICT, "skill_step_report_mismatch",
                "进度报告写的不是这一步，已拒绝把这一轮算作当前步骤");
    }

    private com.fengmotion.server.skill.domain.SkillIntegration installIntegration(SkillBrief.Plan plan,Path workspace,
            boolean strict,List<String> environmentNotes){
        if(integrations==null||plan.chosen()==null||plan.chosen().builtin())return null;
        var binding=plan.workflowBinding();
        com.fengmotion.server.skill.domain.SkillIntegration description;
        if(binding!=null&&binding.skillId().equals(plan.chosen().id())&&binding.integrationRevision()!=null){
            try{
                description=integrations.requireExecutable(plan.chosen().id(),binding.integrationRevision());
            }catch(com.fengmotion.server.common.ApiException notReady){
                if(strict)throw notReady;
                log.warn("技能接入运行条件核对未通过，自然对话按当前接入说明继续：skill={} reason={}",plan.chosen().id(),notReady.getMessage());
                environmentNotes.add("技能运行环境核对未通过（"+notReady.getMessage()+"）；照常按技能推进，脚本或依赖缺失时如实告诉用户缺什么。");
                description=readIntegrationOrNull(plan.chosen().id());
                if(description==null)return null;
            }
        }else{
            description=integrations.read(plan.chosen().id());
        }
        try{
            integrations.install(workspace,description,plan.chosen());
        }catch(com.fengmotion.server.common.ApiException installFailure){
            if(strict)throw installFailure;
            log.warn("技能接入说明写入工作目录失败，自然对话继续：skill={} reason={}",plan.chosen().id(),installFailure.getMessage());
            environmentNotes.add("技能配套资源未能全部就位（"+installFailure.getMessage()+"）；用到时如实告诉用户。");
        }
        return description;
    }

    private com.fengmotion.server.skill.domain.SkillIntegration readIntegrationOrNull(String skillId){
        try{return integrations.read(skillId);}catch(RuntimeException ignored){return null;}
    }
    /** 本轮发给模型的技能身份：技能 id + 接入修订号；没有外部技能时为空串。 */
    static String skillSignature(SkillBrief.Plan plan, com.fengmotion.server.skill.domain.SkillIntegration integration) {
        if (plan == null || plan.chosen() == null) return "";
        return plan.chosen().id() + "@" + (integration == null ? "-" : integration.revision());
    }

    static String integrationInstruction(com.fengmotion.server.skill.domain.SkillIntegration description){
        return integrationInstruction(description, true);
    }

    static String integrationInstruction(com.fengmotion.server.skill.domain.SkillIntegration description, boolean strictStepRun){
        if(description==null)return "";
        if (!strictStepRun) {
            return "\n\n## 技能接入说明\n"
                    + "按原始 SKILL.md 的步骤顺序和用户自然对话意图推进（已完成步骤直接复用项目目录已有产物，不要从头重跑；只在确实缺少必要信息时提问）。\n"
                    + "- 阶段进度同步：每完成一个阶段，更新 `.fengmotion/skill-progress.json`（{\"integrationRevision\":"
                    + description.revision()
                    + ",\"stepId\":\"<步骤ID>\",\"state\":\"working\"|\"awaiting_user\"|\"ready\",\"artifacts\":[\"项目相对路径\"]}）。\n"
                    + "- 共享运行环境：Python 与原生页面构建依赖（含 puppeteer-core 等）已预装并通过 `FENGMOTION_SKILL_PYTHON`、`FENGMOTION_SKILL_NODE_MODULES`（已加入 `NODE_PATH`）传入，无需反复排查或自行安装；配套字体等只读资源在 `.fengmotion/skill-resources/`。\n"
                    + "- 成片：技能自己渲染、配好音的视频就是交付物（用户可在工作台直接登记为版本）；想接入工作台实时预览时，可用 `.fengmotion/integrations/"
                    + description.skillId() + ".driver.json` 作为 `native-adapter --driver-file`（可选）。\n";
        }
        String path=".fengmotion/integrations/"+description.skillId()+".json";
        String progressGuidance = "按steps原有顺序、来源文件及用户已授权范围推进，仅在确实缺少必要信息时向用户提问。"
                  + "上一轮进度如有在 .fengmotion/integrations/previous-progress.json。本轮必须将实际进度写入 .fengmotion/skill-progress.json：{integrationRevision,stepId,state:'working'|'awaiting_user'|'ready',artifacts:[项目相对文件路径]}。"
                  + "不要为满足流程编造完成记录。需要用户补充信息或分幕制作完成阶段性成果时写awaiting_user或working并列出已产出的中间artifacts。";
        return "\n\n## 技能接入说明\n完整读取 `"+path+"`；它是独立接入记录，不能取代原始SKILL.md。"
                +"当前修订="+description.revision()+"，状态="+description.status()+"，运行条件已核对="+description.executionReady()+"。尚未检查的项不能自行当成通过。"
                + progressGuidance
                +"辅助技能可继续通过library.mjs按需搜索。"
                +"网页制作如有driver，使用 `.fengmotion/integrations/"+description.skillId()+".driver.json` 作为native-adapter --driver-file，不再按仓库名字选择接法。"
                +"若已配置共享工具，Python与原生页面构建依赖（含 puppeteer-core 等）已预装并由 `FENGMOTION_SKILL_PYTHON`、`FENGMOTION_SKILL_NODE_MODULES`（已加入 `NODE_PATH`）传入，无需反复排查依赖路径或自行安装；若画风示范依赖 `p5.brush` 等页面模板库，请先按原模板实跑验证，切勿未经测试就退化为平涂加噪点替代。Remotion自检仍用项目指引中平台的 `FENGMOTION_NODE_MODULES`，二者用途不同。"
                +"已找到的配套字体等resource-file/resource-dir只读放入.fengmotion/skill-resources；目录资源须连同CSS引用文件完整复制到本片public需要的位置，不能修改原始包。"
                +"requirements.when表示选用该条件分支时必须满足；基础检查通过不等于这些分支已验证。若本轮需要该分支，先核对依赖、模型/服务和用户输入，再执行。"
                +"reviewChecks是待执行的检查清单，文件存在和技术能运行均不代表视觉、内容、听感已经验收。\n";
    }

    static String adaptExternalSkillDraftInstruction(String instruction, boolean externalSkill, boolean strictStepRun,
            boolean draftOnly, boolean nativePage, com.fengmotion.server.skill.domain.SkillIntegration integration) {
        if (!externalSkill || strictStepRun || !draftOnly || instruction == null) return instruction;
        /* 只把「不要渲染」的通用工作稿禁令换成技能可用的口径；原生页面的最终桥接方式已在技能接入说明里给出，这里不再重复。 */
        return instruction.replace(ProjectCreationService.DRAFT_WORKFLOW_NOTE, "")
                + "\n\n本轮按外部技能自然推进：技能自带的出图、试片、音画分析与自检脚本照常使用，"
                + "但不要直接调用 FengMotion 平台渲染接口或登记正式成片版本。";
    }

    /** 构造自然持久会话续接时的干净本轮用户指令（保留局部修改范围，不带历史套壳与多层系统模板）。 */
    static String buildResumeTurnPrompt(CreateRequest request, String fullInstruction) {
        return buildResumeTurnPrompt(request, fullInstruction, false);
    }

    /** 构造续轮指令；启用外部技能时不再每轮重复追加草稿禁令，由技能自身 SKILL.md 决定试片与渲染节奏。 */
    static String buildResumeTurnPrompt(CreateRequest request, String fullInstruction, boolean externalSkill) {
        String raw = request == null ? null : UserWords.forAgent(UserWords.withoutLoopback(request.intent()));
        StringBuilder out = new StringBuilder((raw == null || raw.isBlank()) ? "按已有进展继续推进。" : raw.strip());
        if (request != null && request.scope() != null && fullInstruction != null) {
            String marker = "## 本轮修改范围（结构化参数，后端已校验）";
            int idx = fullInstruction.indexOf(marker);
            if (idx >= 0) {
                int end = fullInstruction.indexOf("\n\n本轮仅修改工作稿", idx);
                String scopeSection = (end > idx ? fullInstruction.substring(idx, end) : fullInstruction.substring(idx)).strip();
                out.append("\n\n").append(scopeSection);
            }
        }
        if (request != null && request.askOnly()) {
            out.append(ASK_INSTRUCTION);
        } else if (request != null && request.draftOnly() && !externalSkill) {
            out.append("\n\n（注：本轮仅在工作稿里推进与保存产物，不通过平台接口提交正式成片版本；截关键帧自检照常做。）");
        }
        if (request != null && !request.askOnly() && !externalSkill && request.scope() == null) {
            out.append(MULTITRACK_DRAFT_RULES);
        }
        return out.toString();
    }

    private CreateAgentRunner.AgentOutcome withEnvironment(CreateAgentRunner agent, Path root, String projectId,
            String session, String resumePrompt, java.util.function.Supplier<CreateAgentRunner.AgentOutcome> run) {
        if (botTasks == null || ProjectEnvironmentService.buildPromptBrief(root).isBlank())
            return agent.withPersistentSession(root, session, resumePrompt, run);
        try (var tools = botTasks.environmentTools(projectId)) {
            return agent.withPersistentSession(root, session, resumePrompt, tools, run);
        }
    }

    /**
     * 只提问 / Plan 模式：走同一套项目持久会话与进度流，但强制底层只读权限 + 结束基线回滚，保证项目零修改。
     */
    private CreateAgentRunner.AgentOutcome runAskOnly(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId) {
        boolean usePersistentSession = request.sessionId() != null && !request.sessionId().isBlank();
        try (var workspace = usePersistentSession
                ? SourceEditSession.openDirect(snapshots, root, null)
                : SourceEditSession.open(snapshots, root, null)) {
            String basePrompt = (instruction == null || instruction.isBlank()) ? "请回答用户的问题。" : instruction.strip();
            String history = usePersistentSession ? switchContext(root, request, workspace.path()) : "";
            String askInstruction = history + basePrompt + ASK_INSTRUCTION;
            String resumeTurnPrompt = usePersistentSession ? history + buildResumeTurnPrompt(request, instruction) : null;
            try {
                java.util.function.Supplier<CreateAgentRunner.AgentOutcome> run = () -> ask(agent, false, workspace.path(),
                        askInstruction, resources, request.previewImage(), projectId, request, false);
                var outcome = agent.withReadOnly(true, () -> usePersistentSession
                        ? withEnvironment(agent, root, projectId, request.sessionId(), resumeTurnPrompt, run) : run.get());
                requireRunning();
                return new CreateAgentRunner.AgentOutcome(
                        outcome.reply(), outcome.elapsedMs(), outcome.hasEntry(), outcome.hasConfig(),
                        false, workspace.beforeHash(), workspace.beforeHash(), null, 0,
                        java.util.List.of(), null, null, false);
            } finally {
                try {
                    workspace.rollbackToBaseline();
                } catch (RuntimeException rollbackFailure) {
                    log.warn("只提问模式回滚基线失败：project={} err={}", projectId, rollbackFailure.getMessage());
                }
            }
        }
    }

    /**
     * 超时时把副本里已有的改动写回工作稿（源码、笔记与外部技能工作目录），下一轮可以接着做；没有改动或写回失败时原样返回。
     * 只处理超时和上下文超限：其他失败（取消、写回冲突、渲染不了）沿用原来的语义。
     */
    private static com.fengmotion.server.common.ApiException keepDraft(com.fengmotion.server.common.ApiException failure,
            SourceEditSession workspace, String startHash, Path root, ProjectNotes.Baseline notes,
            SkillWorkspaceFiles.Baseline skillFiles, String projectId) {
        if (!AgentFailure.TIMEOUT.equals(failure.getCode()) && !AgentFailure.PAYLOAD.equals(failure.getCode())) return failure;
        boolean sourceChanged = !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()));
        boolean skillChanged = skillFiles != null && SkillWorkspaceFiles.hasChanges(workspace.path(), skillFiles);
        if (!sourceChanged && !skillChanged) return AgentFailure.untouched(failure);
        try {
            if (sourceChanged) workspace.apply(() -> false);
            ProjectNotes.writeBack(workspace.path(), root, notes);
            if (skillFiles != null) SkillWorkspaceFiles.writeBack(workspace.path(), root, skillFiles);
            log.info("Agent 中断，已把做到一半的改动写回工作稿：project={}", projectId);
            return AgentFailure.kept(failure);
        } catch (RuntimeException writeFailure) {
            log.warn("Agent 中断后写回工作稿失败：project={} {}", projectId, writeFailure.getMessage());
            failure.addSuppressed(writeFailure);
            return failure;
        }
    }

    private static CreateAgentRunner.AgentOutcome ask(CreateAgentRunner agent, boolean shotTimeline, Path workspace, String instruction,
            ResourceContextBuilder.ResourceContext resources, String image, String projectId, CreateRequest request,
            boolean skillsOff) {
        agent.markSkillsOff(skillsOff);
        try {
            return shotTimeline
                    ? agent.runShotFilm(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection())
                    : agent.run(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection());
        } finally {
            agent.markSkillsOff(false);
        }
    }

    /** 近黑检查换算秒数用的帧率；读不到按 30。 */
    private static double fpsOf(Path workspace, Function<Path, RequirementChecks.Meta> metaReader) {
        if (metaReader == null) return 30;
        var meta = baseline(workspace, metaReader);
        return meta == null || meta.fps() <= 0 ? 30 : meta.fps();
    }

    /** Agent 动手前的合成规格（「片长不变」的基准）；读不到返回 null，核对时记为无法核对。 */
    private static RequirementChecks.Meta baseline(Path workspace, Function<Path, RequirementChecks.Meta> metaReader) {
        try {
            return metaReader.apply(workspace);
        } catch (RuntimeException failure) {
            requireRunning();
            log.warn("读取改动前的合成规格失败（片长不变记为无法核对）：{}", failure.getMessage());
            return null;
        }
    }

    /** 对照工作副本核对；读不到规格时时长/画幅记为「无法自动核对」，不阻断出片。 */
    private static RequirementChecks.Result verify(Path workspace, RequirementChecks.Requirements requirements,
            Function<Path, RequirementChecks.Meta> metaReader) {
        RequirementChecks.Meta meta = null;
        try {
            meta = metaReader.apply(workspace);
        } catch (RuntimeException failure) {
            requireRunning();
            log.warn("需求核对读取合成规格失败（时长/画幅记为无法核对）：{}", failure.getMessage());
        }
        return RequirementChecks.verify(requirements, RequirementChecks.sourceText(workspace), meta);
    }

    private static void requireRunning() {
        CreationCancellation.requireRunning();
    }
}
