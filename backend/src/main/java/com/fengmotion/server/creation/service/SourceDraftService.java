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

    @Autowired(required = false)
    public void setSkillCatalog(SkillCatalog skills) { this.skills = skills; }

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
        try (var workspace = SourceEditSession.open(snapshots,root,request.sourceHash())) {
            /* 上传附件放进这份副本：public/uploads 随 Agent 的改动一起写回、进入指纹与版本快照。
               放完记下基线 —— Agent 没改代码时，只多出附件不算改动。 */
            var prepared = UploadReferences.prepare(workspace.path(), resources);
            if (prepared != resources) workspace.markPrepared();
            resources = prepared;
            /* 截帧自检硬上限：写在副本 .fengmotion 下，不进指纹、不写回；修改类任务额度更少。 */
            boolean edit = request.draftOnly() || request.scope() != null || request.target() != null;
            StillsBudget.write(workspace.path(), StillsBudget.limit(edit));

            /* 项目笔记（需求确认、调研笔记、决定记录……）带进副本，跑完把改过的写回项目根：
               技能流程靠这些文件跨轮衔接，副本一关就丢等于每轮从头来。 */
            var notes = ProjectNotes.copyIn(root, workspace.path());
            /* 技能原文整目录只读放进副本 .fengmotion/skills/（不进指纹、不写回）；清单拼进本轮指令。 */
            var skillPlan = SkillBrief.recommend(
                    SkillBrief.install(SkillBrief.plan(request.skill(), root, skills), workspace.path(), skills),
                    instruction, resources);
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

            String workspaceNote = "\n本轮在独立工作稿副本中执行。允许写入 src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/样式/JSON配置；"
                    + "根目录的 .md 笔记（如 decisions.md、需求确认.md）会保留到下一轮；其他工程资料作为上下文读取，不会写回。不要操作原项目绝对路径。";
            String scopedInstruction = instruction + SkillBrief.instructionBlock(skillPlan)
                    + RequirementChecks.instructionBlock(requirements) + workspaceNote;
            String startHash = ProjectWorktreeService.fingerprint(workspace.path());
            var outcome = ask(agent, shotTimeline, workspace.path(), scopedInstruction, resources, request.previewImage(), projectId, request);
            requireRunning();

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
            if (renderProbe != null && !request.draftOnly()
                    && !startHash.equals(ProjectWorktreeService.fingerprint(workspace.path()))) {
                renderCheck = RenderCheck.run(renderProbe, workspace.path());
                requireRunning();
                if (renderCheck.failed()) {
                    /* 渲染不了：把精简报错回灌给 Agent 修一次（与需求核对同一做法，只此一次）。 */
                    log.info("出片前检查未通过，回灌修复：project={} 报错={}", projectId, renderCheck.error());
                    var fix = ask(agent, shotTimeline, workspace.path(),
                            RenderCheck.followUpInstruction(renderCheck.error()) + workspaceNote, resources, null, projectId, request);
                    requireRunning();
                    if (fix.reply() != null && !fix.reply().isBlank()) reply = fix.reply();
                    elapsed += fix.elapsedMs();
                    renderCheck = RenderCheck.run(renderProbe, workspace.path()).afterFollowUp(renderCheck);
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
            /* 核对结果在出片前检查之后才写进 qa/：打包缓存键含工作副本全部内容（qa/ 也在内），
               先写会让检查用不上刚才读合成规格时的打包，实测多花约 40 秒重新打包。 */
            if (checks != null) RequirementChecks.writeResult(workspace.path(), checks);
            int stillsUsed = StillsBudget.used(workspace.path());
            /* 方向样张在副本的 sketches/ 下：不进指纹、不写回，副本一关就没了。
               所以写回之前先收集到项目 .fengmotion/sketches/<requestId>/。只改工作稿的轮次不做样张。 */
            var sketches = request.draftOnly() ? java.util.List.<SketchCollector.Sketch>of()
                    : SketchCollector.collect(workspace.path(), root, request.requestId());
            var used = SkillBrief.settle(skillPlan, request.skill(), workspace.path(), root).orElse(null);

            String hash=workspace.apply(()-> { requireRunning();return false; });
            boolean changed=!workspace.beforeHash().equals(hash);
            /* 源码写回成功（或本轮没改源码）之后再写笔记：写回冲突时整轮作废，笔记也不该留下半截。 */
            ProjectNotes.writeBack(workspace.path(), root, notes);
            return new CreateAgentRunner.AgentOutcome(reply, elapsed, outcome.hasEntry(),
                    outcome.hasConfig(), changed, workspace.beforeHash(), hash, checks, stillsUsed, sketches, used, renderCheck);
        }
    }

    private static CreateAgentRunner.AgentOutcome ask(CreateAgentRunner agent, boolean shotTimeline, Path workspace, String instruction,
            ResourceContextBuilder.ResourceContext resources, String image, String projectId, CreateRequest request) {
        return shotTimeline
                ? agent.runShotFilm(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection())
                : agent.run(workspace, instruction, resources, image, projectId, request.sessionId(), request.requestId(), request.engineSelection());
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
