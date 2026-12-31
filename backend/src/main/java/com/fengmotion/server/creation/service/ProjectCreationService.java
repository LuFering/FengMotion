package com.fengmotion.server.creation.service;

import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import com.fengmotion.server.project.store.CreationStateStore;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationScope;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.render.service.ProjectFilmRenderer;
import com.fengmotion.server.render.service.VideoTimeline;
import com.fengmotion.server.workflow.service.WorkflowProjectService;

import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.domain.ShotTimeline;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;

import lombok.extern.slf4j.Slf4j;

/**
 * 编排项目源码创作、状态、幂等与工程渲染生命周期。
 */
@Slf4j
@Service
public class ProjectCreationService {

    @org.springframework.beans.factory.annotation.Value("${fengmotion.creation.pace:}")
    private String creationPace;

    static String firstTurnNote(String pace, boolean first, boolean scoped) {
        if (!first || scoped) return "";
        if ("sketch".equals(pace)) return "\n\n本轮先提供方向样帧：按项目约定将候选图和清单写入 sketches/NN/，请用户选择方向后再制作首版。不要生成整片或调用渲染接口。";
        // 不再在 direct 模式下额外塞入“默认直接做首版/不确认方向”的抢跑指令，让模型自然按用户本轮意图沟通或动手。
        return "";
    }

    private final ProjectRepository projects;
    private final ProjectSceneRepository scenes;
    private final CreateAgentRunner agent;
    private final ResourceContextBuilder resourceContexts;
    private final CreationStateStore creationStates;
    private final CreationTaskStore creationTasks;
    private final CreationSessionAccess sessionAccess;

    private final ProjectOperationLock operations;
    private final ProjectFilmRenderService filmRenders;
    private final WorkflowProjectService workflowProject;
    private final SourceTargetService sourceTargets;
    private final SourceDraftService sourceDrafts;
    private final com.fengmotion.server.creation.store.CreationProgressStore progressStore;
    private static final ObjectMapper TRACE_JSON = new ObjectMapper();
    /**
     * 本线程这一轮请求里的技能选择（契约 skills.md §3）。创作入口的参数链已经很长，
     * 与引擎选择一样随调用线程带下去，不再给十几个重载各加一个参数。
     */
    private final ThreadLocal<String> requestedSkill = new ThreadLocal<>();

    /**
     * 带着技能选择执行一轮创作。{@code skill} 为 null 表示「自动」（项目已选用的技能沿用）。
     */
    public CreateOutcome withRequestedSkill(String skill, java.util.function.Supplier<CreateOutcome> body) {
        requestedSkill.set(skill);
        try { return body.get(); }
        finally { requestedSkill.remove(); }
    }

    /**
     * 这一轮按「只提问 / 样帧轮」收尾（awaiting_info），不进渲染。
     *
     * <p>没改工程自然是；另外：指定技能的首轮常按技能流程写需求确认等项目文件（指纹变了），
     * 但还没有可用的出片入口、只出了方向样帧 —— 以前会进渲染、卡在 film.config.json 校验整轮失败，
     * 已生成的样帧也一起丢了。这种情况同样按样帧轮收尾。没有样帧的仍走原校验，不放宽。</p>
     */
    static boolean endsAsAskRound(CreateAgentRunner.AgentOutcome agentResult, boolean draftOnly) {
        if(agentResult.awaitingSkillDecision())return true;
        if (!agentResult.changed()) return true;
        return !draftOnly && !agentResult.hasEntry() && !agentResult.sketches().isEmpty();
    }

    /**
     * 续带结果。
     *
     * @param references 合并后的引用（可能为 null）
     * @param added      从上一轮补进来的附件数
     */
    record Carried(JsonNode references, int added) { }

    /**
     * 把上一轮（只提问）的上传附件并进本轮引用：本轮已带同一 fileId 的不重复；本轮为空时直接沿用上一轮。
     * 只续带 {@code kind=upload}：目标引用、参考片段等按本轮为准。
     */
    static Carried carryUploads(JsonNode current, JsonNode previous) {
        if (previous == null || !previous.isArray() || previous.isEmpty()) return new Carried(current, 0);
        var out = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.arrayNode();
        java.util.Set<String> seen = new java.util.HashSet<>();
        if (current != null && current.isArray()) {
            for (JsonNode ref : current) {
                out.add(ref);
                if ("upload".equals(ref.path("kind").asText())) seen.add(ref.path("fileId").asText());
            }
        }
        int added = 0;
        for (JsonNode ref : previous) {
            if (!"upload".equals(ref.path("kind").asText())) continue;
            String fileId = ref.path("fileId").asText("");
            if (fileId.isBlank() || !seen.add(fileId)) continue;
            out.add(ref.deepCopy());
            added++;
        }
        if (added == 0) return new Carried(current, 0);
        return new Carried(out, added);
    }

    static boolean shouldCarryPreviousUploads(String previousState) {
        return CreateOutcome.AWAITING_INFO.equals(previousState)
                || "failed".equals(previousState)
                || "cancelled".equals(previousState)
                || "interrupted".equals(previousState);
    }

    static int countUploads(JsonNode refs) {
        if (refs == null || !refs.isArray()) return 0;
        int n = 0;
        for (JsonNode ref : refs) if ("upload".equals(ref.path("kind").asText())) n++;
        return n;
    }

    /** 结论里带上本轮实际按哪个技能做（前端显示「本轮按『xxx』技能制作」）；没用技能原样返回。 */
    static JsonNode withSkill(JsonNode conclusion, SkillBrief.Used skill) {
        if (skill == null) return conclusion;
        var node = conclusion instanceof com.fasterxml.jackson.databind.node.ObjectNode object ? object
                : com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode().put("state", "asked");
        var out = node.putObject("skill").put("id", skill.id()).put("name", skill.name()).put("mode", skill.mode());
        /* 第九轮 N-SK-FLOW：内置标记与自动匹配的推荐（前端可显示「自动匹配：xxx（原因）」），旧字段不变。 */
        if (skill.builtin()) out.put("builtin", true);
        if (skill.recommended() != null) {
            out.put("recommended", skill.recommended());
            if (skill.reason() != null) out.put("reason", skill.reason());
            out.put("matchedRecommendation", skill.recommended().equals(skill.name()));
        }
        return node;
    }

    @org.springframework.beans.factory.annotation.Autowired
    public ProjectCreationService(
            ProjectRepository projects,
            ProjectSceneRepository scenes,
            CreateAgentRunner agent,
            ResourceContextBuilder resourceContexts,
            CreationStateStore creationStates,
            CreationTaskStore creationTasks,
            CreationSessionAccess sessionAccess,
            ProjectOperationLock operations,
            ProjectFilmRenderService filmRenders,
            WorkflowProjectService workflowProject,
            SourceTargetService sourceTargets,
            SourceDraftService sourceDrafts,
            com.fengmotion.server.creation.store.CreationProgressStore progressStore) {
        this.projects = projects;
        this.scenes = scenes;
        this.agent = agent;
        this.resourceContexts = resourceContexts;
        this.creationStates = creationStates;
        this.creationTasks = creationTasks;
        this.sessionAccess = sessionAccess;
        this.operations = operations;
        this.filmRenders = filmRenders;
        this.workflowProject = workflowProject;
        this.sourceTargets = sourceTargets;
        this.sourceDrafts = sourceDrafts;
        this.progressStore = progressStore;
    }

    public ProjectCreationService(
            ProjectRepository projects,
            ProjectSceneRepository scenes,
            CreateAgentRunner agent,
            ResourceContextBuilder resourceContexts,
            CreationStateStore creationStates,
            CreationTaskStore creationTasks,
            CreationSessionAccess sessionAccess,
            ProjectOperationLock operations,
            ProjectFilmRenderService filmRenders,
            WorkflowProjectService workflowProject,
            SourceTargetService sourceTargets,
            SourceDraftService sourceDrafts) {
        this(projects, scenes, agent, resourceContexts, creationStates, creationTasks, sessionAccess,
                operations, filmRenders, workflowProject, sourceTargets, sourceDrafts, null);
    }

    public ProjectCreationService(ProjectRepository projects, ProjectSceneRepository scenes, CreateAgentRunner agent,
            ResourceContextBuilder resourceContexts, CreationStateStore creationStates, CreationTaskStore creationTasks,
            CreationSessionAccess sessionAccess, ProjectOperationLock operations, ProjectFilmRenderService filmRenders,
            WorkflowProjectService workflowProject, SourceTargetService sourceTargets) {
        this(projects, scenes, agent, resourceContexts, creationStates, creationTasks, sessionAccess, operations,
                filmRenders, workflowProject, sourceTargets, new SourceDraftService(new ProjectSourceSnapshots()));
    }

    public ProjectCreationService(ProjectRepository projects, ProjectSceneRepository scenes, CreateAgentRunner agent,
            ResourceContextBuilder resourceContexts, CreationStateStore creationStates, CreationTaskStore creationTasks,
            CreationSessionAccess sessionAccess, ProjectOperationLock operations, ProjectFilmRenderService filmRenders,
            WorkflowProjectService workflowProject) {
        this(projects, scenes, agent, resourceContexts, creationStates, creationTasks, sessionAccess, operations,
                filmRenders, workflowProject, null);
    }

    public ProjectCreationService(
            com.fengmotion.server.project.store.ProjectRepository projects,
            com.fengmotion.server.project.store.ProjectSceneRepository scenes,
            ProjectFilmConfig configs,
            ProjectFilmRenderer filmRenderer,
            CreateAgentRunner agent,
            ResourceContextBuilder resourceContexts,
            ObjectMapper json,
            CreationStateStore creationStates,
            ProjectOperationLock operations,
            ProjectSourceSnapshots sourceSnapshots,
            WorkflowProjectService workflowProject) {
        this(projects, scenes, agent, resourceContexts, creationStates, null, null, operations,
                new ProjectFilmRenderService(projects, scenes, configs, filmRenderer,
                        json, creationStates, sourceSnapshots), workflowProject);
    }

    /**
     * 渲染项目工程并提交为新版本。
     *
     * @param projectId 项目 ID
     * @param prompt    触发这次渲染的用户要求；可为 null
     * @return 结果
     */
    public RenderOutcome render(String projectId, String prompt) {
        operations.acquire(projectId);
        try {
            RenderOutcome outcome = renderUnlocked(projectId, prompt);
            try {
                Path root = Path.of(projects.findById(projectId).orElseThrow().rootPath()).toAbsolutePath().normalize();
                var previous = creationStates.read(root);
                creationStates.write(root, creationStates.state(CreateOutcome.RENDERED, prompt,
                        "已重新渲染当前工程。", previous == null ? null : previous.references(),
                        outcome.artifactPath(), outcome.version(), null));
            } catch (RuntimeException statusFailure) {
                log.warn("渲染已提交，但状态保存失败：{}", projectId, statusFailure);
            }
            return outcome;
        } finally {
            operations.release(projectId);
        }
    }

    private RenderOutcome renderUnlocked(String projectId, String prompt) {
        return renderUnlocked(projectId, prompt, false);
    }

    private RenderOutcome renderUnlocked(String projectId, String prompt, boolean shotTimeline) {
        ProjectFilmRenderService.RenderResult result = shotTimeline
                ? filmRenders.render(projectId, prompt, true) : filmRenders.render(projectId, prompt);
        return new RenderOutcome(result.artifactPath(), result.version(), result.entry(),
                result.compositionId(), result.result(), result.renderMs());
    }

    private RenderOutcome renderCreation(String projectId,String prompt,boolean shotTimeline,String requestId) {
        var result=filmRenders.renderCreation(projectId,prompt,shotTimeline,requestId);
        return new RenderOutcome(result.artifactPath(),result.version(),result.entry(),result.compositionId(),result.result(),result.renderMs());
    }

    public Optional<CreateOutcome> recoverRenderResult(String projectId,String requestId) {
        if(requestId==null || requestId.isBlank()) return Optional.empty();
        return scenes.findVersionByCreationRequest(projectId,requestId).map(version->{
            String reply="已恢复此前完成的成片 v"+version.version();
            if(creationTasks!=null) {
                var task=creationTasks.findByRequestId(requestId).orElse(null);
                if(task!=null && task.reply()!=null) reply=task.reply();
                creationTasks.updateCompleted(requestId,CreateOutcome.RENDERED,"completed",reply,version.artifactPath(),version.version(),task!=null && task.sessionSaved());
            }
            return new CreateOutcome(CreateOutcome.RENDERED,reply,0,version.artifactPath(),version.version(),null,List.of());
        });
    }

    /**
     * 让 agent 改工程，然后渲染出新版本。
     *
     * <p>这是「用户提要求 → AI 改画面 → 看到新片子」的完整一步。
     * 顺序不能反：先让 agent 改源码，再渲染 —— 反过来渲的是旧代码。</p>
     *
     * <p><strong>agent 改完但没出片要如实报</strong>：它可能只解释了思路没动文件，
     * 也可能改了却没写对 film.config.json。这时不能当成成功，
     * 否则用户会以为「已经改好了」，其实画面上什么都没变。</p>
     *
     * @param projectId 项目 ID
     * @param intent    这一轮要做什么；null 表示按现有需求与纠正推进
     * @return 结果
     */
    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references) {
        return createThenRender(projectId, intent, references, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage) {
        return createThenRender(projectId, intent, references, previewImage, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion) {
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion, String correction) {
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, correction, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion, String correction, String requestId) {
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, correction, requestId, null, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion, String correction, String requestId, String sessionId, String userMessageId) {
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, correction, requestId, sessionId, userMessageId, null);
    }

    public CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion,
            String correction, String requestId, String sessionId, String userMessageId,
            com.fengmotion.server.harness.client.NativeHarnesses.Selection selection) {
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, correction,
                requestId, sessionId, userMessageId, selection, false);
    }

    CreateOutcome createShotFilm(String projectId, CreateRequest request) {
        return createThenRender(projectId, request.intent(), request.references(), request.previewImage(),
                request.baseVersion(), request.correction(), request.requestId(), request.sessionId(),
                request.userMessageId(), request.engineSelection(), true);
    }

    public CreateOutcome createDraft(String projectId, CreateRequest request) {
        request.validateOutputMode();
        return createThenRender(projectId, request.intent(), request.references(), request.previewImage(),
                request.baseVersion(), request.correction(), request.requestId(), request.sessionId(),
                request.userMessageId(), request.engineSelection(), false, request);
    }

    private long currentVersion(String projectId) {
        var current = scenes.find(projectId).orElse(null);
        if (current != null && !current.present()) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                "scene_corrupt", "当前场景记录损坏，未启动模型，请核对历史版本");
        return current == null ? 0 : current.version();
    }

    public void validateDraftRequest(String projectId, CreateRequest request) {
        request.validateOutputMode();
        if (!request.draftOnly() || request.sourceHash() == null) return;
        long actualVersion = currentVersion(projectId);
        if (request.baseVersion() != actualVersion) throw new ApiException(HttpStatus.CONFLICT, "version_conflict", "项目版本已变化，请重新选择目标");
        var project = projects.findById(projectId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        Path root = com.fengmotion.server.project.service.ProjectWorktreeService.root(project);
        if (!request.sourceHash().equals(com.fengmotion.server.project.service.ProjectWorktreeService.fingerprint(root))) {
            throw new ApiException(HttpStatus.CONFLICT, "source_changed", "工作稿已变化，请重新读取目标后提交");
        }
        if (request.target() != null) sourceTargets.validate(root, request.target());
        if (request.sourceTargets() != null) sourceTargets.validateBatch(root, request.sourceTargets());
        if (request.scope() != null) {
            request.scope().validateAgainst(versionSpec(projectId, actualVersion));
            // 多条批注：每条 film 片段都要逐项核对成片旁的轨道清单（live 的只按工作稿校验）。
            for (var filmScope : request.scope().filmClips()) validateFilmClip(project, request, filmScope);
        }
        // 画面区域批注的参考拼图与单范围截图走同一套 JPEG / PNG 校验：受理时即拒绝坏图，不等到 Agent 启动后失败。
        if (request.previewImage() != null) CreateAgentRunner.previewImages(request.previewImage());
    }

    /** @param scope 要核对的范围；单范围请求就是 request.scope()，多条批注时是其中一条 film 片段。 */
    private void validateFilmClip(Project project, CreateRequest request, CreationScope scope) {
        var clip = scope.clip();
        var range = scope.timeRange();
        var conflict = new ApiException(HttpStatus.CONFLICT, "source_changed", "成片轨道与当前工作稿不一致，请在实时预览重新选择片段");
        String path = scenes.findVersion(project.id(), request.baseVersion())
                .map(version -> version.artifactPath()).orElseThrow(() -> conflict);
        var manifest = VideoTimeline.read(TRACE_JSON, VideoTimeline.projectVideo(project.rootPath(), path), path)
                .orElseThrow(() -> conflict);
        if (!"sequences".equals(manifest.path("detail").asText())
                || !request.sourceHash().equals(manifest.path("sourceHash").asText())) throw conflict;
        // 清单 ID 可以区分两条记录，但源码里没有这些 ID。相同名称和帧区间不能只凭轨道顺序猜。
        boolean matched = false;
        int candidates = 0;
        for (var track : manifest.path("tracks")) {
            if (!clip.trackName().equals(track.path("name").asText())) continue;
            for (var item : track.path("clips")) {
                double start = item.path("start").asDouble();
                if (!clip.clipName().equals(item.path("name").asText()) || Math.round(start * 1000) != range.startMs()
                        || Math.round((start + item.path("duration").asDouble()) * 1000) != range.endMs()) continue;
                candidates++;
                matched |= clip.trackId().equals(track.path("id").asText()) && clip.clipId().equals(item.path("id").asText());
            }
        }
        if (!matched) throw conflict;
        if (candidates > 1) throw new ApiException(HttpStatus.CONFLICT, "source_changed",
                "多个片段的轨道名、片段名和时间完全相同，请先给片段或父级设置不同的名称");
    }

    /**
     * 当前版本的片长、画面尺寸与帧率，供修改范围校验与换算帧号。
     * 只认已出片版本记录里的实测规格（output）；读不到的项为 null，对应上限不校验，不拿默认值冒充。
     */
    com.fengmotion.server.creation.domain.CreationScope.VersionSpec versionSpec(String projectId, long version) {
        var current = scenes.find(projectId).orElse(null);
        if (current == null || current.version() != version || current.film() == null) {
            return com.fengmotion.server.creation.domain.CreationScope.VersionSpec.unknown(version);
        }
        JsonNode film = current.film();
        JsonNode output = "project-render".equals(film.path("kind").asText()) ? film.path("output") : film;
        Integer width = output.path("width").isIntegralNumber() && output.path("width").intValue() > 0 ? output.path("width").intValue() : null;
        Integer height = output.path("height").isIntegralNumber() && output.path("height").intValue() > 0 ? output.path("height").intValue() : null;
        double fpsValue = output.path("fps").isNumber() ? output.path("fps").doubleValue() : Double.NaN;
        Double fps = Double.isFinite(fpsValue) && fpsValue >= 1 && fpsValue <= 240 ? fpsValue : null;
        Long durationMs = null;
        JsonNode frames = output.path("durationInFrames");
        if (fps != null && frames.isIntegralNumber() && frames.longValue() > 0) durationMs = Math.round(frames.longValue() / fps * 1000);
        return new com.fengmotion.server.creation.domain.CreationScope.VersionSpec(version, durationMs, width, height, fps);
    }

    private CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion,
            String correction, String requestId, String sessionId, String userMessageId,
            com.fengmotion.server.harness.client.NativeHarnesses.Selection selection, boolean shotTimeline) {
        // 旧的内部调用可能绕过 CreateRequest 路由，也必须在写纠正记录和进入渲染前分流。
        if (CreateRequest.requestsPlan(intent) || selection != null
                && selection.permissionMode() == com.fengmotion.server.harness.domain.PermissionMode.PLAN) {
            return createDraft(projectId, new CreateRequest(intent, references, previewImage, expectedVersion,
                    correction, requestId, sessionId, userMessageId, selection == null ? null : selection.harness(),
                    selection == null ? null : selection.model(), selection == null ? null : selection.reasoningEffort(),
                    null, null, "ask"));
        }
        return createThenRender(projectId, intent, references, previewImage, expectedVersion, correction,
                requestId, sessionId, userMessageId, selection, shotTimeline, null);
    }

    private CreateOutcome createThenRender(String projectId, String intent, JsonNode references, String previewImage, Long expectedVersion,
            String correction, String requestId, String sessionId, String userMessageId,
            com.fengmotion.server.harness.client.NativeHarnesses.Selection selection, boolean shotTimeline, CreateRequest draftRequest) {
        boolean askOnly = draftRequest != null && draftRequest.askOnly();
        boolean draftOnly = draftRequest != null && draftRequest.draftOnly();
        boolean nonRenderMode = draftOnly || askOnly;
        if (selection != null) agent.validateSelection(selection);
        operations.acquire(projectId);
        try {
            if (requestId != null && !requestId.isBlank()) {
                String requestHash = computeFingerprint(projectId, intent, references, previewImage, expectedVersion, correction);
                if (shotTimeline) requestHash += "|film=" + ShotTimeline.FORMAT;
                if (askOnly) requestHash += "|output=ask";
                else if (draftOnly) requestHash += "|output=draft";
                if (draftOnly) requestHash += "|source=" + draftRequest.sourceHash() + "|target=" + draftRequest.target();
                if (draftOnly && Boolean.TRUE.equals(draftRequest.botDispatch())) requestHash += "|botDispatch=true";
                if (draftOnly && draftRequest.sourceTargets() != null) {
                    requestHash += "|sourceTargets=" + computeFingerprint(projectId, null,
                            TRACE_JSON.valueToTree(draftRequest.sourceTargets()), null, expectedVersion, null);
                }
                if (draftOnly && draftRequest.scope() != null) requestHash += "|scope=" + draftRequest.scope();
                /* 来源技能步骤：步骤身份 / 接入修订 / 台账修订都进幂等指纹，同一 requestId 不能复用到别的步骤。 */
                if (draftRequest != null && draftRequest.skillStepRun()) requestHash += "|skillStep=" + draftRequest.skillStep();
                if (selection != null) requestHash += "|engine=" + selection.harness() + "|model=" + selection.model() + "|effort=" + selection.reasoningEffort();
                if (selection != null && selection.permissionMode() != null && !askOnly) requestHash += "|permission=" + selection.permissionMode().wire();
                if (selection != null && selection.executionMode() != null) requestHash += "|mode=" + selection.executionMode();
                String skillChoice = nonRenderMode && draftRequest.skill() != null ? draftRequest.skill() : requestedSkill.get();
                if (skillChoice != null) requestHash += "|skill=" + skillChoice;
                var existingTask = creationTasks.findByRequestId(requestId);
                if (existingTask.isPresent()) {
                    var task = existingTask.get();
                    if (!requestHash.equals(task.requestHash())) {
                        throw new ApiException(HttpStatus.CONFLICT, "task_idempotency_conflict",
                                "请求 ID 已用于不同创作任务");
                    }
                    if(!nonRenderMode) {
                        var recovered=recoverRenderResult(projectId,requestId);
                        if(recovered.isPresent()) return recovered.get();
                    }
                    if (CreateOutcome.EDITED.equals(task.status()) || CreateOutcome.RENDERED.equals(task.status()) || CreateOutcome.AWAITING_INFO.equals(task.status())) {
                        log.info("创作请求 requestId={} 此前已完成，命中服务端任务幂等，直接返回已有结果", requestId);
                        return new CreateOutcome(task.status(), task.reply(), 0L,
                                task.artifactPath(), task.version(), null, List.of());
                    }
                    if ("running".equalsIgnoreCase(task.status())) {
                        log.warn("创作请求 requestId={} 仍处于 running 状态但此前执行未正常收尾，重置为中断失败状态", requestId);
                        creationTasks.updateFailed(requestId, "任务执行异常中断，请重新提交");
                        return new CreateOutcome("failed", "任务执行异常中断，请重新提交", 0L,
                                task.artifactPath(), task.version(), null, List.of());
                    }
                    if ("failed".equalsIgnoreCase(task.status())) {
                        log.warn("创作请求 requestId={} 此前已执行失败，直接返回失败状态", requestId);
                        return new CreateOutcome("failed", task.errorMessage() != null ? task.errorMessage() : task.reply(), 0L,
                                task.artifactPath(), task.version(), null, List.of());
                    }
                } else {
                    try {
                        creationTasks.insert(requestId, projectId, sessionId, userMessageId, requestHash,
                                "running", "analyzing", intent);
                    } catch (Exception ex) {
                        var raceCheck = creationTasks.findByRequestId(requestId);
                        if (raceCheck.isPresent()) {
                            var raceTask = raceCheck.get();
                            if (!requestHash.equals(raceTask.requestHash())) {
                                throw new ApiException(HttpStatus.CONFLICT, "task_idempotency_conflict",
                                        "请求 ID 已用于不同创作任务");
                            }
                            if ("running".equalsIgnoreCase(raceTask.status())) {
                                throw new ApiException(HttpStatus.CONFLICT, "task_already_running",
                                        "该创作任务正在执行中，请勿重复提交");
                            }
                            if (CreateOutcome.EDITED.equals(raceTask.status()) || CreateOutcome.RENDERED.equals(raceTask.status()) || CreateOutcome.AWAITING_INFO.equals(raceTask.status())) {
                                return new CreateOutcome(raceTask.status(), raceTask.reply(), 0L,
                                        raceTask.artifactPath(), raceTask.version(), null, List.of());
                            }
                        }
                        log.error("无法登记创作任务，中止执行以防止幂等失效：requestId={} ex={}", requestId, ex.getMessage());
                        throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "task_registration_failed",
                                "无法登记创作任务，中止执行以确保幂等保护: " + ex.getMessage());
                    }
                }
            }
            try {
                long actualVersion = currentVersion(projectId);
                if (expectedVersion != null || shotTimeline) {
                    if (expectedVersion != null && actualVersion != expectedVersion) {
                        throw new ApiException(HttpStatus.CONFLICT, "version_conflict", "项目版本已变化，请刷新预览并重新选择修改目标。");
                    }
                    if (shotTimeline && actualVersion != 0) {
                        throw new ApiException(HttpStatus.CONFLICT, "shot_film_requires_new_project", "镜头装配试点只用于尚未出片的项目");
                    }
                }
                if (previewImage != null) CreateAgentRunner.previewImages(previewImage);
                if (draftOnly) validateDraftRequest(projectId, draftRequest);
                /* RC5：corrections.md 只记用户原话；时间段前缀、目标 JSON 是界面拼的，不是用户说的。只提问轮次不写纠正。 */
                String saidCorrection = askOnly ? null : UserWords.said(correction);
                if (isRealCorrection(saidCorrection)) workflowProject.recordCorrection(projectId, saidCorrection, requestId);
                return createUnlocked(projectId, intent, references, previewImage, requestId, sessionId, userMessageId, selection, shotTimeline, draftRequest);
            } catch (RuntimeException failure) {
                if (requestId != null && !requestId.isBlank() && !com.fengmotion.server.project.service.SceneCommitVerifier.uncertain(failure)) {
                    creationTasks.updateFailed(requestId, failure.getMessage());
                }
                throw failure;
            }
        } finally {
            operations.release(projectId);
        }
    }

    public static String computeFingerprint(String projectId, String intent, JsonNode references,
                                            String previewImage, Long baseVersion, String correction) {
        try {
            java.security.MessageDigest digest = java.security.MessageDigest.getInstance("SHA-256");
            digest.update(projectId.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (intent != null) digest.update(intent.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (references != null) digest.update(references.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (previewImage != null) digest.update(previewImage.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (baseVersion != null) digest.update(baseVersion.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            digest.update((byte) 0);
            if (correction != null) digest.update(correction.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest.digest());
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public boolean syncTaskReplyToSession(CreationTaskStore.Record task) {
        if (task == null || task.sessionId() == null || task.reply() == null || task.reply().isBlank()) {
            return false;
        }
        if ("failed".equals(task.status())) {
            // 失败任务的错误信息仅作为报错提示，严禁作为 AI 助手创作回复写入会话历史
            return false;
        }
        boolean ok = recordAssistantReplyToSession(task.sessionId(), task.userMessageId(), task.requestId(), task.reply(),
                conclusionOf(task.status(), task.version(), task.artifactPath()));
        if (ok) {
            creationTasks.updateSessionSaved(task.requestId(), true);
        }
        return ok;
    }

    /**
     * 这一轮的出片结论，形状同对话流 render 帧（state / version / artifactPath / message，没有的字段省略）。
     * 只追问、没改工程（awaiting_info）没有结论，返回 null —— 与对话流「源码没变不发 render 帧」一致。
     */
    static JsonNode renderConclusion(String state, Long version, String artifactPath, String message) {
        var node = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        node.put("state", state);
        if (version != null) node.put("version", version);
        if (artifactPath != null) node.put("artifactPath", artifactPath);
        if (message != null) node.put("message", message);
        return node;
    }

    /**
     * 只提问又做了方向样张的一轮：结论 state=asked，带 sketches（id / label / description）。
     * 存进会话消息，刷新后前端照样画样张卡；没有样张返回 null（与原来「只提问不写结论」一致）。
     */
    static JsonNode sketchConclusion(java.util.List<SketchCollector.Sketch> sketches, String requestId) {
        if (sketches == null || sketches.isEmpty()) return null;
        var node = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
        node.put("state", "asked");
        /* 样帧图片按「任务 + 样帧 id」读（GET .../creation-jobs/{requestId}/sketches/{id}），刷新后前端要靠它拼地址。 */
        if (requestId != null) node.put("requestId", requestId);
        var list = node.putArray("sketches");
        for (var sketch : sketches) {
            list.addObject().put("id", sketch.id()).put("label", sketch.label()).put("description", sketch.description());
        }
        return node;
    }

    /** 按任务记录的状态还原结论；用于手动同步回复。 */
    static JsonNode conclusionOf(String status, Long version, String artifactPath) {
        if (CreateOutcome.RENDERED.equals(status) && version != null) {
            return renderConclusion(CreateOutcome.RENDERED, version, artifactPath, "已出片 v" + version + "。");
        }
        if (CreateOutcome.EDITED.equals(status)) {
            return renderConclusion(CreateOutcome.EDITED, null, null, EDITED_MESSAGE);
        }
        return null;
    }

    static final String EDITED_MESSAGE = "工作稿已修改，确认满意后再出片。";
    /* 只禁出片与登记版本；截几张关键帧亲眼看画面是自检，不算出片（实测一律禁渲染时模型全程盲画，断颈、穿模都没发现）。 */
    static final String DRAFT_WORKFLOW_NOTE = "\n\n本轮仅修改工作稿。不要出片、不要登记版本；保存源码后说明改动，用户将通过实时预览审阅并显式出片。"
            + "截关键帧自检不算出片：照常用 AGENTS.md 给的截帧命令截几张关键帧，亲眼看过画面、修掉穿帮再交付。";

    private record SavedReply(boolean saved, String messageId) { }

    /** 本线程当前这一轮 Agent 的用时（毫秒），供写回复结论时带上；每轮开始前清空。 */
    private static final ThreadLocal<Long> TURN_ELAPSED = new ThreadLocal<>();

    /** 「继续」「可以」「按推荐做」这类推进话术：不是纠正，记进去会被模型按「较新纠正优先」误读。 */
    private static final java.util.regex.Pattern ACKNOWLEDGEMENT = java.util.regex.Pattern.compile(
            "^(?:好的?|好呀|行|可以|没问题|ok|okay|继续|接着做|继续做|下一步|开始|开始吧|执行|就这样|确认|同意|都行|"
            + "按推荐(?:的|方案)?(?:做|来)?|就按推荐|你看着办|你定|你来定|直接做)[。！!.~～\\s]*$",
            java.util.regex.Pattern.CASE_INSENSITIVE);

    /**
     * 只把真正的纠正记进 corrections.md：结构化表单答案（如方向卡片）是对提问的回答，已在对话与 decisions 里；
     * 单纯的推进话术也不是纠正。其余（「背景太暗」「女主换短发」）照常追加。
     */
    static boolean isRealCorrection(String said) {
        if (said == null) return false;
        String text = said.strip();
        if (text.isEmpty()) return false;
        if (text.startsWith("[form answers")) return false;
        return !ACKNOWLEDGEMENT.matcher(text).matches();
    }

    private boolean recordAssistantReplyToSession(String sessionId, String userMessageId, String requestId, String reply,
                                                  JsonNode render) {
        return recordAssistantReply(sessionId, userMessageId, requestId, reply, render).saved();
    }

    private SavedReply recordAssistantReply(String sessionId, String userMessageId, String requestId, String reply,
                                            JsonNode render) {
        return recordAssistantReply(sessionId, userMessageId, requestId, reply, render, false);
    }

    private SavedReply recordAssistantReply(String sessionId, String userMessageId, String requestId, String reply,
                                            JsonNode render, boolean preserveOffsets) {
        if (sessionId == null || sessionId.isBlank() || reply == null || reply.isBlank()) {
            return new SavedReply(false, null);
        }
        /* 这一轮真实用时（Agent 开始到结束）：对话里过程折成一行「用时 N 分」时用；拿不到就不写，前端只显示动作数。 */
        Long elapsed = TURN_ELAPSED.get();
        if (elapsed != null && elapsed > 0 && render instanceof com.fasterxml.jackson.databind.node.ObjectNode obj && !obj.has("elapsedMs")) {
            obj.put("elapsedMs", elapsed);
        }
        try {
            JsonNode toolCalls = null;
            String reasoning = null;
            JsonNode reasoningSegments = null;
            JsonNode usage = null;
            JsonNode diagnostics = null;
            if (progressStore != null && requestId != null && !requestId.isBlank()) {
                var rawTrace = progressStore.peekFinishedTrace(requestId);
                if (rawTrace != null) {
                    var trace = preserveOffsets ? rawTrace.forInterruptedTurn(reply.length()) : rawTrace.forFinalReply();
                    if (!trace.diagnostics().isEmpty()) diagnostics = TRACE_JSON.valueToTree(trace.diagnostics());
                    if (trace.toolCalls() != null && !trace.toolCalls().isEmpty()) {
                        toolCalls = TRACE_JSON.valueToTree(trace.toolCalls());
                    }
                    reasoning = trace.combinedReasoning();
                    if (trace.reasoningSegments() != null && !trace.reasoningSegments().isEmpty()) {
                        reasoningSegments = TRACE_JSON.valueToTree(trace.reasoningSegments());
                    }
                    if (trace.usage() != null) {
                        var u = trace.usage().toJsonNode();
                        if (!u.isEmpty()) usage = u;
                    }
                }
            }
            String messageId = sessionAccess.saveReplyReturningId(sessionId, userMessageId, requestId, reply, render,
                    toolCalls, reasoning, reasoningSegments, usage);
            if (messageId != null && diagnostics != null) {
                sessionAccess.updateReplyDiagnostics(messageId, diagnostics);
            }
            log.info("已自动将创作助手回复持久化到服务端会话：sessionId={}, taskId={}, messageId={}",
                    sessionId, userMessageId, messageId);
            return new SavedReply(true, messageId);
        } catch (Exception ex) {
            log.warn("自动落盘创作助手回复到会话失败（非致命）：{}", ex.getMessage());
            return new SavedReply(false, null);
        }
    }

    private void markSessionSaved(String requestId) {
        if (creationTasks == null || requestId == null || requestId.isBlank()) return;
        try { creationTasks.updateSessionSaved(requestId, true); }
        catch (RuntimeException failure) { log.warn("回复已存入会话，但任务标记失败 request={}", requestId, failure); }
    }

    /** 运行中状态只对本进程有效，重启遗留的运行记录应告诉用户本轮已中断。 */
    public CreationStateStore.State creationState(String projectId) {
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null) return null;
        var state = creationStates.read(Path.of(project.rootPath()).toAbsolutePath().normalize());
        if (state != null && "running".equals(state.state()) && !operations.isBusy(projectId)) {
            return creationStates.state("interrupted", state.intent(), state.reply(), state.references(),
                    state.artifactPath(), state.version(), "上次创作已中断，请检查工程后继续或重新渲染", state.requestId(), "interrupted");
        }
        return state;
    }

    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage) {
        return createUnlocked(projectId, intent, references, previewImage, null, null, null);
    }

    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage, String requestId) {
        return createUnlocked(projectId, intent, references, previewImage, requestId, null, null);
    }

    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage, String requestId, String sessionId, String userMessageId) {
        return createUnlocked(projectId, intent, references, previewImage, requestId, sessionId, userMessageId, null);
    }
    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage, String requestId,
            String sessionId, String userMessageId, com.fengmotion.server.harness.client.NativeHarnesses.Selection selection) {
        return createUnlocked(projectId, intent, references, previewImage, requestId, sessionId, userMessageId, selection, false);
    }

    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage, String requestId,
            String sessionId, String userMessageId, com.fengmotion.server.harness.client.NativeHarnesses.Selection selection, boolean shotTimeline) {
        return createUnlocked(projectId, intent, references, previewImage, requestId, sessionId, userMessageId,
                selection, shotTimeline, null);
    }

    private CreateOutcome createUnlocked(String projectId, String intent, JsonNode references, String previewImage, String requestId,
            String sessionId, String userMessageId, com.fengmotion.server.harness.client.NativeHarnesses.Selection selection,
            boolean shotTimeline, CreateRequest draftRequest) {
        boolean askOnly = draftRequest != null && draftRequest.askOnly();
        boolean draftOnly = draftRequest != null && draftRequest.draftOnly();
        boolean nonRenderMode = draftOnly || askOnly;
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        String rootPath = project.rootPath();
        if (rootPath == null || rootPath.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "项目还没有目录");
        }
        Path root = Path.of(rootPath).toAbsolutePath().normalize();

        /* 资源必须先解析成 agent 能读懂的描述再交出去。
           直接把 ID 列表丢给 agent，它无从知道用户到底想「用进画面」还是「只借鉴」；
           查不到也要在这里报错，不能跳过 —— 用户会以为资源已经用上了。 */
        var previous = creationStates.read(root);
        // Continuation is scoped to its originating session, never the last job of another conversation.
        var previousTask=previous==null||previous.requestId()==null?null:creationTasks.findByRequestId(previous.requestId()).orElse(null);
        boolean sameSession=previousTask!=null && java.util.Objects.equals(sessionId,previousTask.sessionId());
        /* 工程状态与提示词不带本机回环地址（端口每次启动不同）：前端带进来的成片地址只留相对路径。 */
        intent = UserWords.withoutLoopback(intent);
        references = UserWords.withoutLoopback(references);
        JsonNode effectiveRefs = references == null || references.isNull()
                ? previous == null || !sameSession ? null : previous.references() : references;
        /* RC1（第九轮 N-SK-FLOW）：回答提问卡的这一轮，前端会带上「整片工程修改」目标引用，references 不为空，
           上一轮（只提问、没写回工程）的上传附件就被整体丢掉 —— 音乐片静音的直接原因。
           续接 awaiting_info 时把上一轮的 upload 引用并进本轮（同一文件不重复），走同一条 prepare 复制进副本。 */
        boolean continuing = !askOnly && previous != null && sameSession && CreateOutcome.AWAITING_INFO.equals(previous.state());
        boolean carryPrevious = !askOnly && previous != null && sameSession && shouldCarryPreviousUploads(previous.state());
        int carriedUploads = 0;
        if (carryPrevious) {
            var carried = carryUploads(effectiveRefs, previous.references());
            carriedUploads = carried.added();
            effectiveRefs = carried.references();
            if (carriedUploads > 0) log.info("续接{}轮：带上上一轮附件 {} 个：project={}",
                    continuing ? "提问" : "失败/中断重试", carriedUploads, projectId);
        }
        var resources = resourceContexts.build(effectiveRefs);
        int uploadsThisRound = countUploads(effectiveRefs);
        /* RC5：系统拼的定位文字改写成白话（改动范围 / 被指的画面时间），不给 Agent 看裸 id 与「时长 Z 秒」。 */
        String instruction = UserWords.forAgent(intent);
        /* RC7：上一轮超时、改动留在了工作稿里：这一轮（多半是用户说「继续」）接着做，不要从头来。 */
        if (!askOnly && previousTask != null && sameSession && "failed".equals(previousTask.status())
                && AgentFailure.keptMessage(previousTask.errorMessage())) {
            instruction = AgentFailure.CONTINUE_NOTE + (instruction == null ? "按已有要求继续" : instruction);
        }
        if (continuing) {
            /* 连续几轮都在对齐方向时，最初的需求原话不能丢：沿本会话的任务记录往回取整段问答。
               取不到（旧数据没有会话任务）就退回只拼上一轮。 */
            var rounds = DirectionContext.pendingRounds(
                    creationTasks.findByProjectAndSession(projectId, sessionId), sessionId, requestId);
            instruction = rounds.isEmpty()
                    ? "上一轮用户要求：\n" + previous.intent()
                        + "\nAgent 上一轮的说明/问题：\n" + previous.reply()
                        + "\n用户本轮补充：\n" + (intent == null ? "按已有要求继续" : intent)
                        + "\n" + DirectionContext.uploadNote(uploadsThisRound, carriedUploads)
                    : DirectionContext.instruction(rounds, intent, uploadsThisRound, carriedUploads);
        }
        if (draftOnly && draftRequest.scope() != null) {
            // 范围以结构化段落进提示（契约 §12.2）：不依赖前端在用户原话后拼的那句时间说明。
            instruction = (instruction == null ? "按已有要求修改工程" : instruction) + "\n\n"
                    + draftRequest.scope().promptBlock(versionSpec(projectId, currentVersion(projectId)), previewImage != null)
                    + "\n多轨保留：本次是目标改稿，只改上述指定范围内的片段/画面；其余时间段、轨道、叠层、音频、字幕、样式与共享结构保持不动。"
                    + "若旧工程被用户明确要求多轨化，只重构分组与命名，保持原画面内容与帧时序不变。\n";
        }
        String specNote = projectSpecNote(project);
        if (!specNote.isEmpty()) {
            instruction = (instruction == null ? "按已有要求推进工程" : instruction) + specNote;
        }
        if (draftOnly) instruction = (instruction == null ? "按已有要求修改工程" : instruction) + (draftRequest.skillStepRun()
                /* 来源技能步骤：本步要求的样帧 / 试片 / 混音 / 自检必须真实做出来（技能原工具照常可用）；
                   禁止的只是「通过平台提交正式成片版本」，正式成片仍由用户在工作台显式发起。 */
                ? "\n\n本轮只交付这一步的成果：可以用技能原工具生成样帧、短试片、音频/混音、自检截图，并把它们作为本步成果登记；"
                    + "但不要通过平台接口提交 FengMotion 正式成片版本或替用户出片，也不要推进后续步骤。"
                : DRAFT_WORKFLOW_NOTE);
        String paceNote = firstTurnNote(creationPace, previous == null && creationPace != null
                        && !creationPace.isBlank() && currentVersion(projectId) == 0,
                askOnly || (draftOnly && (draftRequest.skillStepRun() || draftRequest.target() != null
                        || draftRequest.scope() != null || draftRequest.sourceTargets() != null)));
        boolean waitForDirection = !paceNote.isEmpty() && "sketch".equals(creationPace);
        if (!paceNote.isEmpty()) instruction = (instruction == null ? "" : instruction) + paceNote;
        creationStates.write(root, creationStates.state("running", intent, null, effectiveRefs, null, null, null, requestId, "analyzing"));
        if (requestId != null && !requestId.isBlank()) {
            creationTasks.updatePhase(requestId, "analyzing");
        }
        String reply = null;
        TURN_ELAPSED.remove();
        try {
            var sourceRequest = (nonRenderMode ? draftRequest : new CreateRequest(intent, references, previewImage,
                    null, null, requestId, sessionId, userMessageId, selection == null ? null : selection.harness(),
                    selection == null ? null : selection.model(), selection == null ? null : selection.reasoningEffort())
                    .withDefaultPermission(selection == null || selection.permissionMode() == null ? "full_access" : selection.permissionMode().wire()))
                    .withSkill(nonRenderMode && draftRequest.skill() != null ? draftRequest.skill() : requestedSkill.get())
                    /* 步骤元数据全程保留在请求上（草稿作业按它校验「只做这一步」）。 */
                    .withSkillStep(draftOnly ? draftRequest.skillStep() : null);
            var agentResult = waitForDirection
                    ? sourceDrafts.run(root, sourceRequest, instruction, resources, agent, projectId, shotTimeline, null, null, true)
                    : draftOnly && (draftRequest.target() != null || draftRequest.sourceTargets() != null)
                    ? sourceTargets.run(root, draftRequest, instruction, resources, agent, projectId)
                    : sourceDrafts.run(root, sourceRequest, instruction, resources, agent, projectId, shotTimeline,
                            nonRenderMode ? null : filmRenders::readMeta, nonRenderMode ? null : filmRenders::probeRenderable);
            reply = agentResult.reply();
            TURN_ELAPSED.set(agentResult.elapsedMs());
            if (askOnly) {
                JsonNode skipped = renderConclusion("skipped", null, null, "只提问，未修改工程");
                var savedReply = recordAssistantReply(sessionId, userMessageId, requestId, reply, skipped);
                creationStates.write(root, creationStates.state(CreateOutcome.AWAITING_INFO,
                        intent, reply, effectiveRefs, null, null, null, requestId, "awaiting_info", savedReply.saved()));
                if (requestId != null && !requestId.isBlank()) {
                    creationTasks.updateCompleted(requestId, CreateOutcome.AWAITING_INFO, "awaiting_info", reply, null, null, savedReply.saved());
                }
                return new CreateOutcome(CreateOutcome.AWAITING_INFO, reply, agentResult.elapsedMs(), null, null, null,
                        resources.resolved(), null, 0, List.of(), agentResult.skill(), savedReply.messageId());
            }
            // 新项目尚无入口也能正常追问；先判断是否改动，再校验可渲染性。
            // 若技能停点（awaiting_user）且本轮已真实改动了可预览工作稿（changed && hasEntry），
            // 则不进自动渲染，但按 EDITED 结案，避免前端误报「本轮没有改动工程」。
            boolean editedAwaitingDecision = agentResult.awaitingSkillDecision()
                    && agentResult.changed() && agentResult.hasEntry();
            if (waitForDirection || (endsAsAskRound(agentResult, draftOnly) && !editedAwaitingDecision)) {
                /* 只提问（或只做了方向样张）：样张挂在会话消息的结论上，刷新后照样显示；没有样张不写结论。 */
                JsonNode asked = withSkill(sketchConclusion(agentResult.sketches(), requestId), agentResult.skill());
                var savedReply = recordAssistantReply(sessionId, userMessageId, requestId, reply, asked);
                creationStates.write(root, creationStates.state(CreateOutcome.AWAITING_INFO,
                        intent, reply, effectiveRefs, null, null, null, requestId, "awaiting_info", savedReply.saved()));
                if (requestId != null && !requestId.isBlank()) {
                    creationTasks.updateCompleted(requestId, CreateOutcome.AWAITING_INFO, "awaiting_info", reply, null, null, savedReply.saved());
                }
                return new CreateOutcome(CreateOutcome.AWAITING_INFO, reply, agentResult.elapsedMs(), null, null, null,
                        resources.resolved(), null, agentResult.stillsUsed(), agentResult.sketches(), agentResult.skill(), savedReply.messageId());
            }

            if (agentResult.changed()) scenes.recordDraft(projectId);
            if (draftOnly || editedAwaitingDecision) {
                JsonNode conclusion = renderConclusion(CreateOutcome.EDITED, null, null, EDITED_MESSAGE);
                if (!agentResult.sketches().isEmpty() && conclusion instanceof com.fasterxml.jackson.databind.node.ObjectNode obj) {
                    obj.put("requestId", requestId);
                    var list = obj.putArray("sketches");
                    for (var sketch : agentResult.sketches()) {
                        list.addObject().put("id", sketch.id()).put("label", sketch.label()).put("description", sketch.description());
                    }
                }
                var savedReply = recordAssistantReply(sessionId, userMessageId, requestId, reply,
                        withSkill(conclusion, agentResult.skill()));
                creationStates.write(root, creationStates.state(CreateOutcome.EDITED, intent, reply,
                        effectiveRefs, null, null, null, requestId, "edited", savedReply.saved()));
                if (requestId != null && !requestId.isBlank()) {
                    creationTasks.updateCompleted(requestId, CreateOutcome.EDITED, "edited", reply, null, null, savedReply.saved());
                }
                return new CreateOutcome(CreateOutcome.EDITED, reply, agentResult.elapsedMs(),
                        null, null, null, resources.resolved(), null, agentResult.stillsUsed(), agentResult.sketches(), agentResult.skill(), savedReply.messageId());
            }

            /* 出片前检查回灌一次后仍渲染不出来：不再跑注定失败的整片渲染，直接以白话原因结束。
               改动已随工作副本写回项目，用户可以接着改。 */
            if (agentResult.renderCheck() != null && agentResult.renderCheck().failed()) {
                throw RenderCheck.failure(agentResult.renderCheck());
            }

            creationStates.write(root, creationStates.state("running", intent, reply, effectiveRefs, null, null, null, requestId, "rendering"));
            if (requestId != null && !requestId.isBlank()) {
                creationTasks.updatePhase(requestId, "rendering");
            }

            if (!shotTimeline) filmRenders.validateConfig(root);
            RenderOutcome rendered = renderCreation(projectId, intent, shotTimeline,requestId);
            var savedReply = recordAssistantReply(sessionId, userMessageId, requestId, reply,
                    withSkill(renderConclusion(CreateOutcome.RENDERED, rendered.version(), rendered.artifactPath(),
                            "已出片 v" + rendered.version() + "。"), agentResult.skill()));
            try {
                creationStates.write(root, creationStates.state(CreateOutcome.RENDERED, intent, reply,
                        effectiveRefs, rendered.artifactPath(), rendered.version(), null, requestId, "completed", savedReply.saved()));
            } catch (RuntimeException statusFailure) {
                log.warn("视频版本已提交，但创作状态保存失败：{}", projectId, statusFailure);
            }
            if (requestId != null && !requestId.isBlank()) {
                creationTasks.updateCompleted(requestId, CreateOutcome.RENDERED, "completed", reply, rendered.artifactPath(), rendered.version(), savedReply.saved());
            }

            return new CreateOutcome(CreateOutcome.RENDERED, reply, agentResult.elapsedMs(),
                    rendered.artifactPath(), rendered.version(), rendered.result(), resources.resolved(),
                    agentResult.checks(), agentResult.stillsUsed(), null, agentResult.skill(), savedReply.messageId());
        } catch (RuntimeException failure) {
            if(!nonRenderMode) {
                try {
                    var recovered=recoverRenderResult(projectId,requestId);
                    if(recovered.isPresent()) {
                        // 版本其实已提交（之后的步骤失败）：回复可能还没存，补存并带上出片结论。
                        var found=recovered.get();
                        if(reply!=null && recordAssistantReplyToSession(sessionId, userMessageId, requestId, reply,
                                renderConclusion(CreateOutcome.RENDERED, found.version(), found.artifactPath(),
                                        "已出片 v" + found.version() + "。"))) markSessionSaved(requestId);
                        return found;
                    }
                } catch(RuntimeException lookupFailure) {
                    failure.addSuppressed(lookupFailure);
                }
            }
            if(com.fengmotion.server.project.service.SceneCommitVerifier.uncertain(failure)) throw failure;
            boolean cancelled = (failure instanceof ApiException api && "creation_cancelled".equals(api.getCode()))
                    || CreationCancellation.isCancelled()
                    || Thread.currentThread().isInterrupted();
            // 无论草稿还是整片：只要已产出正式回复、过程叙述或思考/工具轨迹，取消或中途失败时都把已发生过程原子落盘，
            // 点击「停止」后此前所有思考、工具调用与阶段说明完整保留，不从会话里蒸发。
            String partialNarration = (progressStore != null && requestId != null && !requestId.isBlank())
                    ? progressStore.peekFinished(requestId) : null;
            var partialTrace = (progressStore != null && requestId != null && !requestId.isBlank())
                    ? progressStore.peekFinishedTrace(requestId) : null;
            boolean hasTrace = partialTrace != null
                    && ((partialTrace.toolCalls() != null && !partialTrace.toolCalls().isEmpty())
                        || (partialTrace.reasoningSegments() != null && !partialTrace.reasoningSegments().isEmpty()));
            boolean hasPartialText = partialNarration != null && !partialNarration.isBlank();
            boolean hasFinalReply = reply != null && !reply.isBlank();
            if (hasFinalReply || (cancelled && (hasPartialText || hasTrace)) || (!cancelled && (hasPartialText || hasTrace))) {
                String persistedReply = hasFinalReply
                        ? reply
                        : hasPartialText
                            ? partialNarration
                            : (cancelled ? "已停止本轮制作。" : "本轮制作中途中断。");
                boolean preserveOffsets = !hasFinalReply;
                String state = cancelled ? "cancelled" : "failed";
                String note = cancelled
                        ? "制作已停止，此前产生的过程记录与已写入的工程更改均已保留。"
                        : (!nonRenderMode && hasFinalReply
                            ? "出片失败：" + (failure.getMessage() == null ? "渲染没有完成" : failure.getMessage())
                            : "制作中途失败：" + (failure.getMessage() == null ? "执行未完成" : failure.getMessage()));
                try {
                    if (recordAssistantReply(sessionId, userMessageId, requestId, persistedReply,
                            renderConclusion(state, null, null, note), preserveOffsets).saved()) {
                        markSessionSaved(requestId);
                    }
                } catch (RuntimeException saveFailure) {
                    failure.addSuppressed(saveFailure);
                }
            }
            String nextState = cancelled ? "cancelled" : "failed";
            String stateMessage = cancelled
                    ? "制作已停止，此前产生的过程记录与已写入的工程更改均已保留。"
                    : failure.getMessage();
            try {
                creationStates.write(root, creationStates.state(nextState, intent, reply, effectiveRefs,
                        null, null, stateMessage, requestId, nextState));
            } catch (RuntimeException statusFailure) {
                failure.addSuppressed(statusFailure);
            }
            if (requestId != null && !requestId.isBlank()) {
                if (cancelled) creationTasks.updateCancelled(requestId, stateMessage);
                else creationTasks.updateFailed(requestId, failure.getMessage());
            }
            throw failure;
        }
    }

    /**
     * agent 改工程 + 渲染的结果。
     *
     * @param state       结果状态：{@code rendered} 有新片；{@code awaiting_info} agent 在等用户补充信息
     * @param reply       agent 的说明
     * @param agentMs     agent 耗时
     * @param artifactPath 产物路径（未渲染时为 null）
     * @param version     版本号（未渲染时为 null）
     * @param render      渲染规格（未渲染时为 null）
     * @param resources   本轮用到的三库资源
     */
    public record CreateOutcome(String state, String reply, long agentMs, String artifactPath,
                                Long version, ProjectFilmRenderer.Result render,
                                java.util.List<ResourceContextBuilder.ResolvedResource> resources,
                                RequirementChecks.Result checks, int stillsUsed,
                                java.util.List<SketchCollector.Sketch> sketches, SkillBrief.Used skill,
                                String assistantMessageId) {

        public CreateOutcome {
            sketches = sketches == null ? java.util.List.of() : java.util.List.copyOf(sketches);
        }

        /** 不带服务端助手消息 ID 的旧重载。 */
        public CreateOutcome(String state, String reply, long agentMs, String artifactPath,
                             Long version, ProjectFilmRenderer.Result render,
                             java.util.List<ResourceContextBuilder.ResolvedResource> resources,
                             RequirementChecks.Result checks, int stillsUsed,
                             java.util.List<SketchCollector.Sketch> sketches, SkillBrief.Used skill) {
            this(state, reply, agentMs, artifactPath, version, render, resources, checks, stillsUsed, sketches, skill, null);
        }

        /** 不带技能记录的写法：本轮没有用技能。 */
        public CreateOutcome(String state, String reply, long agentMs, String artifactPath,
                             Long version, ProjectFilmRenderer.Result render,
                             java.util.List<ResourceContextBuilder.ResolvedResource> resources,
                             RequirementChecks.Result checks, int stillsUsed,
                             java.util.List<SketchCollector.Sketch> sketches) {
            this(state, reply, agentMs, artifactPath, version, render, resources, checks, stillsUsed, sketches, null, null);
        }

        /** 不带方向样张的写法。 */
        public CreateOutcome(String state, String reply, long agentMs, String artifactPath,
                             Long version, ProjectFilmRenderer.Result render,
                             java.util.List<ResourceContextBuilder.ResolvedResource> resources,
                             RequirementChecks.Result checks, int stillsUsed) {
            this(state, reply, agentMs, artifactPath, version, render, resources, checks, stillsUsed, null, null, null);
        }

        /** 不带需求核对的写法（旧调用方）：checks 为 null，自检次数未知记 -1。 */
        public CreateOutcome(String state, String reply, long agentMs, String artifactPath,
                             Long version, ProjectFilmRenderer.Result render,
                             java.util.List<ResourceContextBuilder.ResolvedResource> resources) {
            this(state, reply, agentMs, artifactPath, version, render, resources, null, -1, null, null, null);
        }

        /** 已出新片。 */
        public static final String RENDERED = "rendered";
        public static final String EDITED = "edited";

        /** agent 没有改动工程，通常在等用户补充信息。 */
        public static final String AWAITING_INFO = "awaiting_info";

        /** 本轮没有渲染：版本与产物都为空，前端据此显示「等待补充」而不是播放器。 */
        public static CreateOutcome awaitingInfo(String reply, long agentMs,
                java.util.List<ResourceContextBuilder.ResolvedResource> resources) {
            return new CreateOutcome(AWAITING_INFO, reply, agentMs, null, null, null, resources);
        }
    }

    /**
     * 列出项目里参与渲染的源码文件（供界面显示「这一版改了哪些文件」）。
     *
     * @param projectId 项目 ID
     * @return 相对路径列表
     */
    public List<String> sourceFiles(String projectId) {
        Project project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null) return List.of();
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        return filmRenders.sourceFiles(root);
    }

    /**
     * 将项目已持久化的画面规格格式化为附给 Agent 的结构化上下文说明，
     * 避免前端把「画面规格：...」拼进用户对话消息。未显式设置任何规格时返回空字符串。
     */
    static String projectSpecNote(Project project) {
        if (project == null) return "";
        boolean hasSize = project.width() != null && project.width() > 0
                && project.height() != null && project.height() > 0;
        boolean hasFps = project.fps() != null && Double.isFinite(project.fps())
                && project.fps() >= 1 && project.fps() <= 240;
        boolean hasDuration = project.targetDurationMs() != null && project.targetDurationMs() > 0;
        if (!hasSize && !hasFps && !hasDuration) return "";
        var parts = new java.util.ArrayList<String>();
        if (hasSize) parts.add("分辨率 " + project.width() + "×" + project.height());
        if (hasFps) parts.add("帧率 " + formatSpecNumber(project.fps()) + " fps");
        if (hasDuration) parts.add("目标时长 " + formatSpecNumber(project.targetDurationMs() / 1000.0) + " 秒");
        return "\n\n项目当前画面规格：" + String.join("，", parts)
                + "。除非用户本轮明确要求更改，否则制作与配置 film.config.json 时请遵循此规格。";
    }

    private static String formatSpecNumber(double value) {
        return value == Math.rint(value) ? String.valueOf((long) value) : String.valueOf(value);
    }

    /**
     * 渲染结果。
     *
     * @param artifactPath   产物相对路径
     * @param version        提交的版本号
     * @param entry          使用的入口
     * @param compositionId  使用的 composition
     * @param result         渲染规格
     * @param renderMs       耗时毫秒
     */
    public record RenderOutcome(String artifactPath, long version, String entry,
                                String compositionId, ProjectFilmRenderer.Result result,
                                long renderMs) {
    }
}
