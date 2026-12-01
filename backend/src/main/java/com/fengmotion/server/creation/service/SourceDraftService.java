package com.fengmotion.server.creation.service;

import java.nio.file.Path;
import java.util.function.Function;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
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

    /**
     * @param renderProbe 出片前的可渲染性检查（见 {@link RenderCheck}）；为 null 时不检查（只改工作稿或旧调用方）
     */
    public CreateAgentRunner.AgentOutcome run(Path root, CreateRequest request, String instruction,
            ResourceContextBuilder.ResourceContext resources, CreateAgentRunner agent, String projectId, boolean shotTimeline,
            Function<Path, RequirementChecks.Meta> metaReader, RenderCheck.Prober renderProbe) {
        var step = stepContext(request);
        if (workflowBindings != null && request.skill() == null) {
            var bindings = workflowBindings.getIfAvailable();
            if (bindings != null) bindings.requireForCreation(projectId, root);
        }
        try (var workspace = SourceEditSession.open(snapshots,root,request.sourceHash())) {
            /* 截帧自检硬上限：写在副本 .fengmotion 下，不进指纹、不写回；修改类任务额度更少。 */
            boolean edit = request.draftOnly() || request.scope() != null || request.target() != null;
            StillsBudget.write(workspace.path(), StillsBudget.limit(edit));

            /* 项目笔记（需求确认、调研笔记、决定记录……）带进副本，跑完把改过的写回项目根：
               技能流程靠这些文件跨轮衔接，副本一关就丢等于每轮从头来。 */
            var notes = ProjectNotes.copyIn(root, workspace.path());
            /* 先解析本轮技能计划（只读项目配置与技能目录，不依赖副本内容），判断是否为外部技能工作区：
               不仅 10 步步骤工作流，对话页里绑定/指定的外部技能（如 music-mv）以及已有外部技能产物的项目，
               都必须跨轮同步 mv/、sketches/、character-sheet.png 等非源码工作目录，避免副本关闭或超时把成果清空。 */
            var plannedSkill = SkillBrief.plan(request.skill(), root, skills);
            boolean externalSkill = plannedSkill.chosen() != null && !plannedSkill.chosen().builtin();
            boolean useSkillWorkspace = step.isPresent() || externalSkill || SkillWorkspaceFiles.hasManagedFiles(root);
            var skillFiles = useSkillWorkspace ? SkillWorkspaceFiles.copyIn(root, workspace.path()) : null;
            /* 技能原文整目录只读放进副本 .fengmotion/skills/（不进指纹、不写回）；先解出接入说明，
               以便判断是否为 native-page 工作流（决定上传素材描述是否注入 Remotion 强指令）。 */
            var skillPlan = SkillBrief.recommend(
                    SkillBrief.install(plannedSkill, workspace.path(), skills),
                    instruction, resources);
            var integration=installIntegration(skillPlan,workspace.path());
            boolean nativePage = integration != null && "native-page".equals(integration.spec().path("execution").asText(""));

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

            String workspaceNote = useSkillWorkspace
                    ? "\n本轮在独立工作稿副本中执行。除平台源码目录（src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/JSON）与根目录 .md 笔记外，"
                    + "本技能在项目根下新建的工作子目录与中间产物（如 mv/、sketches/、character-sheet.png、evidence/、fixtures/、lib/、kit/、fonts/、voice/、out/、renders/、covers/、reference-uploads/、lyrics.srt 等）也会跨轮完整保留。"
                    + "制作过程中每产出一张角色设定图、风格样图或场景自检图（写入 sketches/、character-sheet.png、mv/ 等位置），前端工作台都会实时展示给用户观看。"
                    + "不要操作原项目绝对路径。"
                    : "\n本轮在独立工作稿副本中执行。允许写入 src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/样式/JSON配置；"
                    + "根目录的 .md 笔记（如 decisions.md、需求确认.md）会保留到下一轮；其他工程资料作为上下文读取，不会写回。不要操作原项目绝对路径。";
            String scopedInstruction = instruction + SkillBrief.instructionBlock(skillPlan)
                    + integrationInstruction(integration)
                    + stepInstruction(step.orElse(null), stepInputs, nativePage)
                    + RequirementChecks.instructionBlock(requirements) + workspaceNote;
            String startHash = ProjectWorktreeService.fingerprint(workspace.path());
            var stepBaseline=step.isPresent()?StepWriteGuard.capture(workspace.path()):null;
            var allowedWrites=step.map(s->{
                var currentStep=s.steps().stream().filter(v->v.id().equals(s.stepId())).findFirst().orElseThrow();
                boolean lastStep=!s.steps().isEmpty()&&s.steps().get(s.steps().size()-1).id().equals(s.stepId());
                return StepWriteGuard.effectiveAllowed(currentStep.allowedWrites(),currentStep.outputs(),currentStep.instruction(),lastStep);
            }).orElse(java.util.List.of());
            /* RC7：Agent 超时时副本里已有的改动不能随副本一起丢（实测 20 分钟改动全回滚）。
               这一层 try 只为在副本关闭前把改动写回工作稿，见 keepDraft；正文缩进保持原样。 */
            try {
            var outcome = ask(agent, shotTimeline, workspace.path(), scopedInstruction, resources, request.previewImage(), projectId, request);
            requireRunning();
            if(stepBaseline!=null)StepWriteGuard.verify(workspace.path(),stepBaseline,allowedWrites);
            var skillProgress=SkillStepProgress.validate(workspace.path(),integration);
            step.ifPresent(context -> requireStepReport(workspace.path(), context));
            // 工作副本随本方法结束就会被删：产物必须在关闭前，按本次 requestId 暂存到项目受控目录。
            step.ifPresent(context -> stageStepProgress(workspace.path(), root, context, integration));
            boolean awaitingSkillDecision=skillProgress!=null && !"ready".equals(skillProgress.path("state").asText());
            if(awaitingSkillDecision) {metaReader=null;renderProbe=null;requirements=new RequirementChecks.Requirements(java.util.List.of());}

            String reply = outcome.reply();
            long elapsed = outcome.elapsedMs();
            RequirementChecks.Result checks = null;
            if (!requirements.isEmpty() && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                checks = verify(workspace.path(), requirements, metaReader);
                if (checks.hasMissing()) {
                    /* 有「未找到」项：把清单回灌给 Agent 补一轮（只此一次，自检额度沿用本轮剩余）。 */
                    log.info("需求核对未满足，回灌补齐：project={} 缺={}", projectId, checks.missing());
                    var followUp = ask(agent, shotTimeline, workspace.path(),
                            RequirementChecks.followUpInstruction(checks) + workspaceNote, resources, null, projectId, request);
                    requireRunning();
                    if (followUp.reply() != null && !followUp.reply().isBlank()) reply = followUp.reply();
                    elapsed += followUp.elapsedMs();
                    checks = verify(workspace.path(), requirements, metaReader).withFollowUp();
                }
                log.info("需求核对：project={} 通过 {}/{} 缺={} 无法核对={}", projectId, checks.passed(), checks.total(),
                        checks.missing(), checks.unverifiable());
            }
            /* 出片前的可渲染性检查：Agent 改过工程、这轮要出片才做。在写回之前、同一份副本里检查，
               回灌修好的代码随这次写回一起进项目。检查不占 Agent 的自检次数（见 RenderCheck）。 */
            RenderCheck.Result renderCheck = null;
            /* RC8：检查目录删除前量好亮度与颜色边界，留给下面的抽样检查。 */
            var audited = new java.util.concurrent.atomic.AtomicReference<java.util.List<FrameAudit.Frame>>(java.util.List.of());
            java.util.function.Consumer<Path> measure = dir -> audited.set(FrameAudit.measureAll(dir));
            if (renderProbe != null && !request.draftOnly()
                    && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                renderCheck = RenderCheck.run(renderProbe, workspace.path(), measure);
                requireRunning();
                if (renderCheck.failed()) {
                    /* 渲染不了：把精简报错回灌给 Agent 修一次（与需求核对同一做法，只此一次）。 */
                    log.info("出片前检查未通过，回灌修复：project={} 报错={}", projectId, renderCheck.error());
                    var fix = ask(agent, shotTimeline, workspace.path(),
                            RenderCheck.followUpInstruction(renderCheck.error()) + workspaceNote, resources, null, projectId, request);
                    requireRunning();
                    if (fix.reply() != null && !fix.reply().isBlank()) reply = fix.reply();
                    elapsed += fix.elapsedMs();
                    renderCheck = RenderCheck.run(renderProbe, workspace.path(), measure).afterFollowUp(renderCheck);
                    requireRunning();
                }
                log.info("出片前检查：project={} 通过={} 跳过={} 帧={} 耗时={}ms 回灌={}", projectId, renderCheck.passed(),
                        renderCheck.skipped(), renderCheck.frames(), renderCheck.elapsedMs(), renderCheck.followUp());
            }
            /* 回灌修过渲染错误：先前读合成规格时同样报错，时长 / 画幅被记成「无法核对」。
               按修好的代码重新核对一次（只核对，不再回灌），否则通过的片子也会显示「0/2 无法核对」。 */
            if (checks != null && renderCheck != null && renderCheck.followUp() && renderCheck.passed()) {
                boolean followed = checks.followUp();
                checks = verify(workspace.path(), requirements, metaReader);
                if (followed) checks = checks.withFollowUp();
                log.info("出片前检查修复后重新核对：project={} 通过 {}/{} 无法核对={}", projectId, checks.passed(), checks.total(),
                        checks.unverifiable());
            }
            /* RC8：相邻异常样本跨度达到 1 秒时回灌一次；抽样不保证中间每一帧都异常。
               缺帧与低细节留白保留为未确认，不用不完整样本判通过。 */
            var auditSources = RequirementChecks.sources(workspace.path(), request.intent());
            RequirementChecks.Check blackCheckItem = null;
            if (renderCheck != null && renderCheck.passed() && !FrameAudit.allowsBlack(auditSources)) {
                double fps = fpsOf(workspace.path(), metaReader);
                boolean complete = FrameAudit.complete(audited.get(), renderCheck.frames());
                var black = complete ? FrameAudit.longestBlack(audited.get(), fps) : null;
                boolean fixed = false;
                if (black != null) {
                    log.info("出片前抽样发现疑似黑屏或空镜，回灌确认：project={} 段={}", projectId, black.label());
                    var fix = ask(agent, shotTimeline, workspace.path(),
                            FrameAudit.followUpInstruction(black) + workspaceNote, resources, null, projectId, request);
                    requireRunning();
                    if (fix.reply() != null && !fix.reply().isBlank()) reply = fix.reply();
                    elapsed += fix.elapsedMs();
                    fixed = true;
                    audited.set(java.util.List.of());
                    var again = RenderCheck.run(renderProbe, workspace.path(), measure);
                    requireRunning();
                    renderCheck = again.afterFollowUp(renderCheck);
                    complete = again.passed() && FrameAudit.complete(audited.get(), again.frames());
                    black = complete ? FrameAudit.longestBlack(audited.get(), fpsOf(workspace.path(), metaReader)) : null;
                    if (again.passed() && checks != null) {
                        boolean followed = checks.followUp();
                        checks = verify(workspace.path(), requirements, metaReader);
                        if (followed) checks = checks.withFollowUp();
                    }
                }
                blackCheckItem = complete ? FrameAudit.check(black, fixed) : FrameAudit.unavailable();
                checks = RequirementChecks.append(checks, blackCheckItem);
                log.info("出片前画面检查：project={} 抽帧={} 完整={} 疑点={}", projectId, audited.get().size(), complete,
                        black == null ? "无" : black.label());
            }
            /* 反 PPT 静态长镜、画面复用度与分镜节奏检查：防止 4 分钟影片只靠十几个二三十秒静态空镜糊弄通过。 */
            if (renderCheck != null && renderCheck.passed() && !FrameAudit.allowsStatic(auditSources)) {
                double fps = fpsOf(workspace.path(), metaReader);
                boolean complete = FrameAudit.complete(audited.get(), renderCheck.frames());
                var staticSpan = complete ? FrameAudit.longestStatic(audited.get(), fps) : null;
                var variety = complete ? FrameAudit.visualVariety(audited.get(), fps) : null;
                var pacing = FrameAudit.auditShotPacing(workspace.path());
                if (FrameAudit.hasMotionIssue(staticSpan, variety, pacing)) {
                    log.info("出片前动态/节奏检查发现疑似 PPT，回灌修复：project={} static={} looks={}/{} pacing={}",
                            projectId,
                            staticSpan == null ? "无" : staticSpan.label(),
                            variety == null ? 0 : variety.uniqueLooks(),
                            variety == null ? 0 : variety.sampleCount(),
                            pacing == null ? "无" : (pacing.shotCount() + "镜/最长" + pacing.longestShotSeconds() + "s"));
                    var fix = ask(agent, shotTimeline, workspace.path(),
                            FrameAudit.motionFollowUpInstruction(staticSpan, variety, pacing) + workspaceNote,
                            resources, null, projectId, request);
                    requireRunning();
                    if (fix.reply() != null && !fix.reply().isBlank()) reply = fix.reply();
                    elapsed += fix.elapsedMs();
                    audited.set(java.util.List.of());
                    var again = RenderCheck.run(renderProbe, workspace.path(), measure);
                    requireRunning();
                    renderCheck = again.afterFollowUp(renderCheck);
                    boolean reComplete = again.passed() && FrameAudit.complete(audited.get(), again.frames());
                    double reFps = fpsOf(workspace.path(), metaReader);
                    staticSpan = reComplete ? FrameAudit.longestStatic(audited.get(), reFps) : staticSpan;
                    variety = reComplete ? FrameAudit.visualVariety(audited.get(), reFps) : variety;
                    pacing = FrameAudit.auditShotPacing(workspace.path());
                    if (again.passed() && checks != null) {
                        boolean followed = checks.followUp();
                        checks = verify(workspace.path(), requirements, metaReader);
                        if (followed) checks = checks.withFollowUp();
                        if (blackCheckItem != null) {
                            var reBlack = reComplete ? FrameAudit.longestBlack(audited.get(), reFps) : null;
                            checks = RequirementChecks.append(checks, reComplete ? FrameAudit.check(reBlack, false) : FrameAudit.unavailable());
                        }
                    }
                    checks = RequirementChecks.append(checks, FrameAudit.motionCheck(staticSpan, variety, pacing, true));
                    log.info("出片前动态/节奏复查：project={} 仍有疑点={}", projectId,
                            FrameAudit.hasMotionIssue(staticSpan, variety, pacing));
                }
            } else if (renderCheck == null && !awaitingSkillDecision && !FrameAudit.allowsStatic(auditSources)) {
                boolean anyChanged = !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))
                        || (skillFiles != null && SkillWorkspaceFiles.hasChanges(workspace.path(), skillFiles));
                if (anyChanged) {
                    var pacing = FrameAudit.auditShotPacing(workspace.path());
                    if (pacing != null && pacing.tooSlow()) {
                        log.info("工作稿镜头节奏偏慢（疑似 PPT）：project={} file={} 镜数={} 最长={}s 均镜={}s",
                                projectId, pacing.sourceFile(), pacing.shotCount(),
                                pacing.longestShotSeconds(), pacing.avgShotSeconds());
                        checks = RequirementChecks.append(checks, FrameAudit.motionCheck(null, null, pacing, false));
                    }
                }
            }
            /* RC8：要字幕却一帧成片都没截过——「字幕已修好」只是看代码下的结论。 */
            if (checks != null && requirements.items().stream()
                    .anyMatch(i -> RequirementChecks.CAPTIONS.equals(i.kind()) && "on".equals(i.value()))
                    && StillsBudget.used(workspace.path()) == 0) {
                checks = RequirementChecks.append(checks, new RequirementChecks.Check(RequirementChecks.FRAMES, "字幕截帧确认",
                        RequirementChecks.MISSING, "这一轮没有截过一帧成片看字幕，字幕是否看得见、是否对得上没有确认"));
            }
            /* 核对结果在出片前检查之后才写进 qa/：打包缓存键含工作副本全部内容（qa/ 也在内），
               先写会让检查用不上刚才读合成规格时的打包，实测多花约 40 秒重新打包。 */
            if (checks != null) RequirementChecks.writeResult(workspace.path(), checks);
            int stillsUsed = StillsBudget.used(workspace.path());
            /* 方向样张在副本的 sketches/ 下：不进指纹、不写回，副本一关就没了。
               所以写回之前先收集到项目 .fengmotion/sketches/<requestId>/。只改工作稿的轮次不做样张。 */
            var sketches = step.isPresent() ? java.util.List.<SketchCollector.Sketch>of()
                    : SketchCollector.collect(workspace.path(), root, request.requestId());
            var used = SkillBrief.settle(skillPlan, request.skill(), workspace.path(), root).orElse(null);
            skillProgress=SkillStepProgress.validate(workspace.path(),integration);
            step.ifPresent(context -> requireStepReport(workspace.path(), context));
            awaitingSkillDecision=skillProgress!=null&&!"ready".equals(skillProgress.path("state").asText());

            String hash=workspace.apply(()-> { requireRunning();return false; });
            boolean changed=!workspace.beforeHash().equals(hash);
            /* 源码写回成功（或本轮没改源码）之后再写笔记与技能工作目录：写回冲突时整轮作废，不留半截状态。 */
            ProjectNotes.writeBack(workspace.path(), root, notes);
            if (skillFiles != null) SkillWorkspaceFiles.writeBack(workspace.path(), root, skillFiles);
            SkillStepProgress.save(root,skillProgress);
            // 来源技能步骤作业：把工作副本路径一并交回（副本 close 后才删），供步骤收尾时归档源快照不收的产物。
            return new CreateAgentRunner.AgentOutcome(reply, elapsed, outcome.hasEntry(),
                    outcome.hasConfig(), changed, workspace.beforeHash(), hash, checks, stillsUsed, sketches, used, renderCheck,awaitingSkillDecision);
            } catch (com.fengmotion.server.common.ApiException failure) {
                if(step.isPresent())throw failure;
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
            out.append("\n### 末步平台出片桥接要求（native-page）\n")
                    .append("这是本工作流的最后一步：除完成本步技能产出外，请确保使用 `.fengmotion/integrations/")
                    .append(step.skillId()).append(".driver.json` 通过平台 `native-adapter --driver-file` 将最终原生网页桥接到项目根目录 `film.config.json` 与 `src/` 入口，")
                    .append("使 FengMotion 工作台可直接预览并渲染出片。\n");
        }
        if (inputs != null && !inputs.entries().isEmpty()) {
            out.append("\n已确认的前置成果已复制进本轮副本 `.fengmotion/step-inputs/`，直接读取它们，不要重做：\n");
            for (var entry : inputs.entries()) out.append("- `").append(entry.copy()).append("` ← 原登记 `").append(entry.original()).append("`\n");
        }
        if (inputs != null && !inputs.omitted().isEmpty()) {
            out.append("\n注：另有 ").append(inputs.omitted().size())
                    .append(" 份较早步骤的已确认归档因超出本轮副本复制预算未复制到 `.fengmotion/step-inputs/`，它们在项目归档中完好无损，请直接读取当前工作目录里已持久化的工程文件继续。\n");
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

    private com.fengmotion.server.skill.domain.SkillIntegration installIntegration(SkillBrief.Plan plan,Path workspace){
        if(integrations==null||plan.chosen()==null||plan.chosen().builtin())return null;
        var binding=plan.workflowBinding();
        var description=binding!=null&&binding.skillId().equals(plan.chosen().id())&&binding.integrationRevision()!=null
                ?integrations.requireExecutable(plan.chosen().id(),binding.integrationRevision())
                :integrations.read(plan.chosen().id());
        integrations.install(workspace,description,plan.chosen());return description;
    }
    static String integrationInstruction(com.fengmotion.server.skill.domain.SkillIntegration description){
        if(description==null)return "";
        String path=".fengmotion/integrations/"+description.skillId()+".json";
        return "\n\n## 技能接入说明\n完整读取 `"+path+"`；它是独立接入记录，不能取代原始SKILL.md。"
                +"当前修订="+description.revision()+"，状态="+description.status()+"，运行条件已核对="+description.executionReady()+"。尚未检查的项不能自行当成通过。"
                +"按steps原有顺序、来源文件及用户已授权范围推进；checkpoint步骤须展示真实成果并等待用户选择，已有明确授权则按授权继续。"
                +"上一轮进度如有在 .fengmotion/integrations/previous-progress.json。本轮必须将实际进度写入 .fengmotion/skill-progress.json：{integrationRevision,stepId,state:'working'|'awaiting_user'|'ready',artifacts:[项目相对文件路径]}。"
                +"不要为满足流程编造完成记录。正在等待用户时必须返回提问卡，不能直接出整片。辅助技能可继续通过library.mjs按需搜索。"
                +"网页制作如有driver，使用 `.fengmotion/integrations/"+description.skillId()+".driver.json` 作为native-adapter --driver-file，不再按仓库名字选择接法。"
                +"若已配置共享工具，Python与原生页面构建依赖由FENGMOTION_SKILL_PYTHON、FENGMOTION_SKILL_NODE_MODULES传入；Remotion自检仍用项目指引中平台的FENGMOTION_NODE_MODULES，二者用途不同。"
                +"已找到的配套字体等resource-file/resource-dir只读放入.fengmotion/skill-resources；目录资源须连同CSS引用文件完整复制到本片public需要的位置，不能修改原始包。"
                +"requirements.when表示选用该条件分支时必须满足；基础检查通过不等于这些分支已验证。若本轮需要该分支，先核对依赖、模型/服务和用户输入，再执行。"
                +"reviewChecks是待执行的检查清单，文件存在和技术能运行均不代表视觉、内容、听感已经验收。"
                +"长片/MV严禁做成静态PPT：常规镜头3–8秒，不得用10–13个二三十秒静态空镜或3–4套固定背景拼凑整首歌；即使缺少逐句歌词时间轴，也须按2–4小节乐句拆出清晰的故事推进与真实人物/道具/景别动作。"
                +"技能自带的整片节奏/接触表检查脚本（如 video_rhythm.py、contact_sheet.py）在条件具备时必须运行，并在整片多镜覆盖审片后再声称验收，禁止只看3–6张稀疏静帧就放行。\n";
    }

    /**
     * 超时时把副本里已有的改动写回工作稿（源码、笔记与外部技能工作目录），下一轮可以接着做；没有改动或写回失败时原样返回。
     * 只处理超时：其他失败（取消、写回冲突、渲染不了）沿用原来的语义。
     */
    private static com.fengmotion.server.common.ApiException keepDraft(com.fengmotion.server.common.ApiException failure,
            SourceEditSession workspace, String startHash, Path root, ProjectNotes.Baseline notes,
            SkillWorkspaceFiles.Baseline skillFiles, String projectId) {
        if (!AgentFailure.TIMEOUT.equals(failure.getCode())) return failure;
        boolean sourceChanged = !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()));
        boolean skillChanged = skillFiles != null && SkillWorkspaceFiles.hasChanges(workspace.path(), skillFiles);
        if (!sourceChanged && !skillChanged) return AgentFailure.untouched(failure);
        try {
            if (sourceChanged) workspace.apply(() -> false);
            ProjectNotes.writeBack(workspace.path(), root, notes);
            if (skillFiles != null) SkillWorkspaceFiles.writeBack(workspace.path(), root, skillFiles);
            log.info("Agent 超时，已把做到一半的改动写回工作稿：project={}", projectId);
            return AgentFailure.kept(failure);
        } catch (RuntimeException writeFailure) {
            log.warn("Agent 超时后写回工作稿失败：project={} {}", projectId, writeFailure.getMessage());
            failure.addSuppressed(writeFailure);
            return failure;
        }
    }

    private static CreateAgentRunner.AgentOutcome ask(CreateAgentRunner agent, boolean shotTimeline, Path workspace, String instruction,
            ResourceContextBuilder.ResourceContext resources, String image, String projectId, CreateRequest request) {
        return shotTimeline
                ? agent.runShotFilm(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection())
                : agent.run(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection());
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
