package com.fengmotion.server.creation.skillworkflow.service;

import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.service.CreationJobs;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowLedger;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowLedger.Status;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowState;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowSummary;
import com.fengmotion.server.creation.skillworkflow.domain.SkillStepArtifact;
import com.fengmotion.server.creation.skillworkflow.domain.SkillWorkflowStep;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.skill.domain.SkillIntegration;
import com.fengmotion.server.skill.service.SkillIntegrationService;

/**
 * 来源技能的步骤运行（契约 skills.md §9）。
 *
 * <p>一条工作流固定的接入步骤落到项目上成为一串可逐条运行、可逐条确认的步骤。每次「运行这一步」
 * 都复用 {@link CreationJobs} 的<strong>只改稿草稿作业</strong>：不渲染、不出整片、不推进下一步；
 * 服务器在作业收尾时读取 Agent 的进度报告，并把产物有界复制到受控目录后登记 hash。完成只有一个来源：
 * 本次作业结果与受控台账，不从旧版本、文件存在或 AI 自述推断整条流程已完成。</p>
 *
 * <p>作业与台账之间用线程局部「本轮步骤上下文」衔接（与技能选择同一做法）：{@link CreationJobs}
 * 收尾时把终态交给 {@link #recordJobOutcome}（只读草稿作业在副本关闭前暂存的报告与产物）；
 * 草稿作业（SourceDraftService）注入步骤指令并按步校验。</p>
 */
@Service
@lombok.extern.slf4j.Slf4j
public class SkillWorkflowService {
    private final ProjectRepository projects;
    private final ProjectWorkflowBindingService bindings;
    private final SkillWorkflowLedgerStore ledgers;
    private final ProjectOperationLock operations;
    private final ProjectSceneRepository scenes;
    private final ObjectMapper json;
    private SkillIntegrationService integrations;
    private org.springframework.beans.factory.ObjectProvider<CreationJobs> jobsProvider;

    public SkillWorkflowService(ProjectRepository projects, ProjectWorkflowBindingService bindings,
                                SkillWorkflowLedgerStore ledgers, ProjectOperationLock operations,
                                ProjectSceneRepository scenes, ObjectMapper json) {
        this.projects = projects;
        this.bindings = bindings;
        this.ledgers = ledgers;
        this.operations = operations;
        this.scenes = scenes;
        this.json = json;
    }

    @Autowired(required = false)
    public void setIntegrations(SkillIntegrationService integrations) { this.integrations = integrations; }

    /**
     * 创建作业入口。用 ObjectProvider + @Lazy 延迟解析：CreationJobs 本身依赖本项目（经 SourceDraftService 读步骤上下文），
     * 直接注入会让 Spring 默认的「禁止循环依赖」在启动时失败。
     */
    @Autowired
    public void setCreationJobs(@org.springframework.context.annotation.Lazy org.springframework.beans.factory.ObjectProvider<CreationJobs> jobs) {
        this.jobsProvider = jobs;
    }

    private CreationJobs jobs() {
        return jobsProvider == null ? null : jobsProvider.getIfAvailable();
    }

    /** 仅供单测直接注入（装配环境走 {@link #setCreationJobs}）。 */
    public void useJobsForTests(CreationJobs jobs) {
        this.jobsProvider = jobs == null ? null : new org.springframework.beans.factory.ObjectProvider<>() {
            @Override public CreationJobs getObject() { return jobs; }
            @Override public CreationJobs getObject(Object... args) { return jobs; }
            @Override public CreationJobs getIfAvailable() { return jobs; }
            @Override public CreationJobs getIfUnique() { return jobs; }
            @Override public java.util.stream.Stream<CreationJobs> stream() { return java.util.stream.Stream.of(jobs); }
        };
    }

    /** POST /skill-workflow/run 的请求体（references 为本轮上传的音频/视频/图片或参考引用，sessionId/userMessageId 用于把步骤执行流与真实 AI 回复绑定回对话）。 */
    public record RunRequest(UUID requestId, Long expectedRevision, Long integrationRevision, String stepId,
                             String instruction, String harness, String model, String reasoningEffort,
                             JsonNode references, String sessionId, String userMessageId) {
        public RunRequest(UUID requestId, Long expectedRevision, Long integrationRevision, String stepId,
                          String instruction, String harness, String model, String reasoningEffort) {
            this(requestId, expectedRevision, integrationRevision, stepId, instruction, harness, model, reasoningEffort, null, null, null);
        }

        public RunRequest(UUID requestId, Long expectedRevision, Long integrationRevision, String stepId,
                          String instruction, String harness, String model, String reasoningEffort,
                          JsonNode references) {
            this(requestId, expectedRevision, integrationRevision, stepId, instruction, harness, model, reasoningEffort, references, null, null);
        }
    }

    /** POST /skill-workflow/confirm 的请求体。 */
    public record ConfirmRequest(UUID requestId, Long expectedRevision, Long integrationRevision, String stepId) { }

    /** POST /skill-workflow/skip 的请求体（跳过不适用于本项目的可选步骤）。 */
    public record SkipRequest(UUID requestId, Long expectedRevision, Long integrationRevision, String stepId,
                              String reason) { }

    /**
     * 一轮草稿作业的步骤上下文（线程局部）。{@code sourceDraft=true} 表示由本服务预登记；
     * 没有预登记的请求带 skillStep 元数据时一律拒绝，不能借用别的入口伪造步骤作业。
     */
    public record StepContext(String projectId, String requestId, String workflowId, String skillId,
                              long integrationRevision, long revision, String stepId, String instruction,
                              boolean checkpoint, List<SkillWorkflowStep> steps, List<String> confirmedArtifacts,
                              boolean sourceDraft, List<SkillStepArtifact> confirmedArtifactRecords) {
        /** 只要路径清单的旧写法（没有登记 hash）。 */
        public StepContext(String projectId, String requestId, String workflowId, String skillId,
                           long integrationRevision, long revision, String stepId, String instruction,
                           boolean checkpoint, List<SkillWorkflowStep> steps, List<String> confirmedArtifacts,
                           boolean sourceDraft) {
            this(projectId, requestId, workflowId, skillId, integrationRevision, revision, stepId, instruction,
                    checkpoint, steps, confirmedArtifacts, sourceDraft, List.of());
        }
    }

    private final ThreadLocal<StepContext> current = new ThreadLocal<>();

    /**
     * 台账写入按项目串行：GET 的惰性对账、run、confirm、作业收尾都可能改同一份台账。
     * 只在「读-改-写台账」这一段持锁；调用 CreationJobs.submit 在锁外（避免锁反转）。
     */
    private final java.util.concurrent.ConcurrentHashMap<String, ReentrantLock> ledgerLocks = new java.util.concurrent.ConcurrentHashMap<>();
    /** 同一线程已持锁（run 里预检与提交要连着做，便于把「先写台账再提交」放在同一段临界区）。 */
    private final ThreadLocal<java.util.Set<String>> heldLocks = ThreadLocal.withInitial(java.util.HashSet::new);
    /** 已写台账、还没提交成功的作业身份（进程内）。GET 看到 running 但在这里为空 = 进程重启后的孤儿，按中断处理。 */
    private final java.util.concurrent.ConcurrentHashMap<String, Long> reservedNotSubmitted = new java.util.concurrent.ConcurrentHashMap<>();

    public java.util.Optional<ProjectWorkflowBindingService.CandidateSkill> candidate(String projectId, String skillId) {
        return bindings.candidateSkill(projectId, skillId);
    }

    public SkillWorkflowState activate(String projectId, String skillId) {
        bindings.activateSkill(projectId, skillId);
        return read(projectId);
    }

    /**
     * 服务端硬闸门：当项目已启动多步来源技能工作流且尚有未完成步骤时，拒绝绕过步骤引擎直接走整片自由对话生成。
     * 允许：1) 全部步骤已完成后的自由微调；2) 带明确局部目标（框选/时间段）的局部修改。
     */
    public void requireNoIncompleteWorkflowBypass(String projectId, Path root, CreateRequest request) {
        if (projectId == null || root == null || request == null) return;
        if (request.skillStepRun()) return;
        if (request.scope() != null || request.target() != null) return;
        var binding = ProjectWorkflowBindingService.readStored(root).orElse(null);
        if (binding == null || binding.integrationRevision() == null) return;
        ObjectNode ledger;
        try {
            ledger = ledgers.read(root);
        } catch (RuntimeException ignored) {
            return;
        }
        if (ledger == null || !matches(ledger, binding.workflowId(), binding.skillId(), binding.integrationRevision())) return;
        JsonNode steps = ledger.path("steps");
        if (!steps.isArray() || steps.size() < 2) return;
        for (JsonNode step : steps) {
            if (!Status.COMPLETED.equals(step.path("state").asText())) {
                String title = step.path("title").asText(step.path("id").asText());
                throw conflict("skill_workflow_step_required",
                        "当前项目正在按「" + binding.name() + "」多步工作流推进（当前停在「" + title
                                + "」），请通过步骤工作流推进或先确认当前步骤，不能跳过工作流直接整片生成");
            }
        }
    }

    private ReentrantLock ledgerLock(String projectId) {
        return ledgerLocks.computeIfAbsent(projectId, key -> new ReentrantLock());
    }

    private <T> T withLedger(String projectId, java.util.function.Supplier<T> body) {
        var held = heldLocks.get();
        if (held.contains(projectId)) return body.get();
        var lock = ledgerLock(projectId);
        lock.lock();
        held.add(projectId);
        try { return body.get(); }
        finally {
            held.remove(projectId);
            lock.unlock();
            if (held.isEmpty()) heldLocks.remove();
        }
    }

    public Optional<StepContext> stepContext() { return Optional.ofNullable(current.get()); }


    /** 带步骤上下文执行作业（由 run 在调用 CreationJobs 前使用）。 */
    public <T> T withStep(StepContext context, java.util.function.Supplier<T> body) {
        current.set(context);
        try { return body.get(); }
        finally { current.remove(); }
    }

    /** 作业在跑时的视图（同步「丢响应 / 重启」对账用）；只读，不改台账。 */
    public interface JobViews {
        /** 作业当前状态（accepted / running / cancelling / queued 表示在跑；终态返回终态；不存在返回 null）。 */
        String state(String projectId, String requestId);
        /** 作业的失败说明（没有则 null）。 */
        String error(String projectId, String requestId);
        /** 作业的 Agent 正文回复（没有则 null）。 */
        default String reply(String projectId, String requestId) { return null; }

    }

    private JobViews views;

    /** 装配层接到 CreationJobs；这里不直接依赖它，避免与 CreationJobs → 本服务 形成 Bean 环。 */
    @Autowired(required = false)
    public void setJobViews(JobViews views) { this.views = views; }

    /** 作业是否仍在跑（受理、排队、执行、取消中）。没有作业视图时按「不在跑」处理。 */
    boolean stillRunning(String projectId, String requestId) {
        if (requestId == null || views == null) return false;
        String state = views.state(projectId, requestId);
        // 作业不存在（null）时算「没在跑」；仍在排队 / 执行的几个状态才算在跑。
        return state != null && Set.of("accepted", "running", "cancelling", "queued").contains(state);
    }

    // ------------------------------------------------------------------ GET

    public SkillWorkflowState read(String projectId) {
        return withLedger(projectId, () -> readLocked(projectId));
    }

    /**
     * 批量只读汇总多个项目的来源技能步骤进度；未绑定、项目不存在或技能不可用时跳过，不抛错、不写台账。
     */
    public List<SkillWorkflowSummary> summarize(List<String> projectIds) {
        if (projectIds == null || projectIds.isEmpty()) return List.of();
        List<String> unique = projectIds.stream()
                .filter(Objects::nonNull)
                .map(String::strip)
                .filter(id -> !id.isEmpty())
                .distinct()
                .limit(100)
                .toList();
        List<SkillWorkflowSummary> results = new ArrayList<>();
        for (String projectId : unique) {
            try {
                results.add(toSummary(read(projectId)));
            } catch (ApiException ignored) {
                // 未绑定来源技能、项目不存在或来源不可用时跳过，避免列表页被单个历史项目阻塞。
            }
        }
        return List.copyOf(results);
    }

    private static SkillWorkflowSummary toSummary(SkillWorkflowState state) {
        int total = state.steps().size();
        int completed = 0;
        int checkpoints = 0;
        SkillWorkflowState.Step current = null;
        int currentIndex = -1;
        SkillWorkflowSummary.PreviewArtifact latestPreview = null;
        List<SkillWorkflowSummary.StepDigest> digests = new ArrayList<>(total);

        for (int i = 0; i < total; i++) {
            var step = state.steps().get(i);
            if (step.checkpoint()) checkpoints++;
            if (Status.COMPLETED.equals(step.status())) completed++;
            if (current == null && !Status.COMPLETED.equals(step.status())) {
                current = step;
                currentIndex = i;
            }
            digests.add(new SkillWorkflowSummary.StepDigest(step.id(), step.status(), step.checkpoint()));
            for (var artifact : step.artifacts()) {
                String kind = previewKind(artifact.path());
                if (kind != null) latestPreview = new SkillWorkflowSummary.PreviewArtifact(step.id(), artifact.path(), kind);
            }
        }

        String overall;
        if (state.activeRequestId() != null || state.steps().stream().anyMatch(s -> Status.RUNNING.equals(s.status()))) {
            overall = "running";
        } else if (state.steps().stream().anyMatch(s -> Status.AWAITING_CONFIRMATION.equals(s.status()))) {
            overall = "awaiting_confirmation";
        } else if (state.steps().stream().anyMatch(s -> Status.NEEDS_INPUT.equals(s.status()))) {
            overall = "needs_input";
        } else if (state.steps().stream().anyMatch(s -> Status.FAILED.equals(s.status()))) {
            overall = "failed";
        } else if (state.steps().stream().anyMatch(s -> Status.CANCELLED.equals(s.status()))) {
            overall = "cancelled";
        } else if (total > 0 && completed == total) {
            overall = "completed";
        } else {
            overall = "idle";
        }

        return new SkillWorkflowSummary(
                state.projectId(),
                state.workflowId(),
                state.skillId(),
                state.integrationRevision(),
                state.revision(),
                total,
                completed,
                checkpoints,
                overall,
                current != null ? current.id() : null,
                currentIndex >= 0 ? currentIndex : null,
                current != null ? current.title() : null,
                current != null ? current.status() : null,
                state.canRender(),
                latestPreview,
                List.copyOf(digests));
    }

    private static String previewKind(String path) {
        if (path == null) return null;
        String lower = path.toLowerCase();
        if (lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".webp") || lower.endsWith(".gif") || lower.endsWith(".avif")) return "image";
        if (lower.endsWith(".mp4") || lower.endsWith(".webm") || lower.endsWith(".mov")) return "video";
        return null;
    }

    private SkillWorkflowState readLocked(String projectId) {
        try (var activity = operations.participate(projectId)) {
            Path root = root(projectId);
            var binding = bindings.read(projectId);
            if (binding == null) throw unavailable("这个项目还没有应用工作流；请先把含接入说明的来源技能工作流应用到项目");
            if (!binding.available()) throw unavailable(binding.unavailableReason());
            ObjectNode ledger = ledgers.read(root);
            if (ledger == null) {
                // 尚未开始：直接按当前绑定给一份全是 pending 的视图，不写磁盘。
                var description = requireIntegration(binding.skillId(), binding.integrationRevision());
                ObjectNode planned = plan(binding.workflowId(), binding.skillId(), description.revision(), description.spec());
                reorient(projectId, planned, binding, description);
                return state(projectId, planned);
            }
            boolean changed = reorient(projectId, ledger, binding, requireIntegration(binding.skillId(),binding.integrationRevision()));
            if (changed) ledgers.write(root, ledger);
            // syncRunning 自己会重读 / 写台账（对账收尾），返回后必须用最新的那份，不能再用旧 ObjectNode 覆盖。
            syncRunning(projectId, binding);
            ObjectNode latest = ledgers.read(root);
            if (latest == null) throw corrupted();
            boolean artifacts = refreshArtifacts(root, latest);
            if (artifacts) {latest.put("revision",latest.path("revision").asLong()+1);ledgers.write(root, latest);}
            return state(projectId, latest);
        }
    }

    // ------------------------------------------------------------------ run

    public SkillWorkflowState run(String projectId, RunRequest request) {
        // 注意：这里不整体持台账锁。reserve / 回读各自在内部 withLedger，中间提交 CreationJobs 时必须完全在锁外，
        // 否则作业收尾对账（也拿台账锁）会形成锁反转。
        return runLocked(projectId, request);
    }

    /**
     * 一次运行拆成三段，确保台账锁与项目租约不会交叉持有：
     * <ol>
     *   <li>{@link #reserve}（持台账锁 + 项目租约）：校验、占位、把这一步标 running、写台账，返回未提交的作业；</li>
     *   <li><b>锁外</b>提交 CreationJobs（此时仍持同一个项目租约，其他配置类操作不能插进来）；</li>
     *   <li>{@link #afterReserved}（重新持台账锁）：回读状态；提交失败则把这一步按原历史恢复成待处理。</li>
     * </ol>
     * 作业收尾对账（{@link #recordJobOutcome}）会拿台账锁，所以它绝不能发生在任何台账锁内。
     */
    private SkillWorkflowState runLocked(String projectId, RunRequest request) {
        var jobs = jobs();
        if (jobs == null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "creation_unavailable", "制作服务尚未就绪");
        var requestId = request == null || request.requestId() == null ? null : request.requestId().toString();
        Reservation reserved;
        SkillWorkflowState early;
        try (var activity = operations.participate(projectId)) {
            // 项目租约跨「台账写入 → 提交 → 回读」一直持有，期间绑定 / 普通任务不会插进同一个项目。
            var outcome = reserve(projectId, request, requestId, jobs);
            if (outcome.state() != null) return outcome.state();
            reserved = outcome.reserved();
            try {
                // 锁外：真正提交。submit 自己会再取一次项目参与计数，不会与上面的租约冲突。
                withStep(reserved.context(), () -> jobs.submit(projectId, reserved.request(), true));
            } catch (RuntimeException failure) {
                reservedNotSubmitted.remove(requestId);
                withLedger(projectId, () -> {
                    ObjectNode latest = ledgers.read(root(projectId));
                    if (latest != null && requestId.equals(latest.path("pendingRequestId").asText(null))) {
                        ObjectNode restored = reserved.previous().deepCopy();
                        restored.put("revision",latest.path("revision").asLong()+1);
                        ledgers.write(root(projectId),restored);
                    }
                    return null;
                });
                throw failure;
            }
            reservedNotSubmitted.remove(requestId);
            early = withLedger(projectId, () -> {
                syncRunning(projectId, bindings.read(projectId));
                ObjectNode latest = ledgers.read(root(projectId));
                if (latest == null) throw corrupted();
                return state(projectId, latest);
            });
        }
        return early;
    }

    /** reserve 的两种结果：已回执的视图（同请求重试），或待提交的作业。 */
    private record Reservation(String projectId, String requestId, CreateRequest request, StepContext context, ObjectNode previous) { }

    private record ReserveOutcome(SkillWorkflowState state, Reservation reserved) { }

    /** 持台账锁完成预检与占位；不提交作业。 */
    private ReserveOutcome reserve(String projectId, RunRequest request, String requestId, CreationJobs jobs) {
        return withLedger(projectId, () -> {
            Path root = root(projectId);
            var binding = bindings.read(projectId);
            if (binding == null) throw unavailable("这个项目还没有应用工作流；请先把含接入说明的来源技能工作流应用到项目");
            validateRun(request);
            if (!binding.available()) throw unavailable(binding.unavailableReason());
            if (!Objects.equals(binding.integrationRevision(),request.integrationRevision())) throw stale();
            ObjectNode ledger = ledgers.read(root);
            var description = requireIntegration(binding.skillId(), binding.integrationRevision());
            boolean planned;
            if (ledger == null) {
                ledger = plan(binding.workflowId(), binding.skillId(), description.revision(), description.spec());
                planned = true;
            } else {
                planned = reorient(projectId, ledger, binding, description);
            }
            requireCurrent(ledger, binding);

            int index = indexOf(ledger, request.stepId());
            ObjectNode step = (ObjectNode) ledger.path("steps").get(index);
            var prior = priorArtifacts(ledger, index);
            var priorRecords = priorArtifactRecords(ledger, index);

            long revision = ledger.path("revision").asLong();
            long integrationRevision = ledger.path("integrationRevision").asLong();
            // 请求身份不随台账修订变化：丢响应后的重试、迟到的重复请求都按同一请求回执。
            Identity identity = Identity.of(request, integrationRevision);
            if (identity.matches(step)) {
                // 暂存存在不等于作业已经成功；只依据真实终态对账。
                syncRunning(projectId, binding);
                ObjectNode latest = ledgers.read(root);
                return new ReserveOutcome(state(projectId, latest == null ? ledger : latest), null);
            }
            /* 同一 requestId 换了内容（或指到别的步骤）：明确拒绝，不把它当新的一次运行。 */
            if (requestId.equals(step.path("requestId").asText(null))) {
                throw new ApiException(HttpStatus.CONFLICT, "task_idempotency_conflict", "这个请求身份已用于不同内容，请用新的请求身份");
            }
            if (requestId.equals(ledger.path("pendingRequestId").asText(null))) {
                throw new ApiException(HttpStatus.CONFLICT, "task_idempotency_conflict", "这个请求身份正在处理另一步骤");
            }
            for(var other:ledger.path("steps")) {
                if(requestId.equals(other.path("requestId").asText(null)) || requestId.equals(other.path("confirmRequestId").asText(null)))
                    throw conflict("task_idempotency_conflict","这个请求身份已用于其他步骤");
                for(var attempt:other.path("history"))if(requestId.equals(attempt.path("requestId").asText(null))||requestId.equals(attempt.path("confirmRequestId").asText(null)))
                    throw conflict("task_idempotency_conflict","这个请求身份属于之前的步骤尝试，请重新读取");
            }

            if (request.expectedRevision() != revision) throw revisionConflict();
            // 用户在两次 GET 之间删掉 / 替换了前置或本步已登记的文件：先按 hash 核对，不能绕过。
            if (refreshArtifacts(root, ledger)) {
                ledger.put("revision", ledger.path("revision").asLong() + 1);
                ledgers.write(root, ledger);
                throw conflict("skill_step_artifact_changed", "有产物在登记之后被改动过，请重新读取步骤后再运行");
            }
            verifyPrerequisites(root, ledger, index);

            requireRunnable(projectId, ledger, index, true, root);
            if (jobs.hasActive(projectId)) throw busy();
            if (operations.isBusy(projectId) || ledger.hasNonNull("pendingRequestId")) throw busy();

            String sourceHash = ProjectWorktreeService.fingerprint(root);
            long baseVersion = currentVersion(projectId);

            ObjectNode previous=ledger.deepCopy();
            appendHistory(step,step.deepCopy());
            identity.stamp(step);
            /* 步骤定义的 instruction 是接入说明里的固定要求，绝不能改；
               用户这一轮的要求单独放在 userInstruction。 */
            step.put("userInstruction", request.instruction().strip());
            step.put("state", Status.RUNNING);
            step.put("requestId", requestId);
            step.put("startedAt", Instant.now().toString());
            step.put("baseSourceHash", sourceHash);
            step.put("baseVersion", baseVersion);
            /* 重做（含「提出修改」重做等待确认的步骤）会撤销旧的确认 / 待确认候选。 */
            step.remove(List.of("message", "finishedAt", "artifacts", "sourceHash", "jobState", "confirmRequestId", "confirmedAt", "confirmedVia", "skippedReason"));
            for (int later = index + 1; later < ledger.path("steps").size(); later++) {
                if (!Status.PENDING.equals(ledger.path("steps").get(later).path("state").asText())) invalidate((ObjectNode) ledger.path("steps").get(later));
            }
            if (index == 0 && !ledger.path("originalBrief").isTextual()) {
                // 首步的需求原话就是这条工作流的原始需求：落进台账，不随本轮 instruction 用完即弃。
                    ledger.put("originalBrief", request.instruction().strip());
                ledger.put("originalBriefAt", Instant.now().toString());
            }
            ledger.put("pendingRequestId", requestId);
            ledger.put("revision", revision + 1);
            ledger.put("updatedAt", Instant.now().toString());

            StepContext context = new StepContext(projectId, requestId, binding.workflowId(), binding.skillId(),
                    integrationRevision, revision + 1, request.stepId(), request.instruction().strip(),
                    step.path("checkpoint").asBoolean(), frozenSteps(ledger), prior, true, priorRecords);
            String sid = request.sessionId() == null || request.sessionId().isBlank() ? null : request.sessionId().strip();
            String msgId = request.userMessageId() == null || request.userMessageId().isBlank() ? null : request.userMessageId().strip();
            CreateRequest creation = new CreateRequest(instructionOf(ledger, index, request.instruction().strip(), prior, existingUploads(root)),
                    request.references(), null, baseVersion, null, requestId, sid, msgId,
                    request.harness(), request.model(), request.reasoningEffort(),
                    stepWorkflow(binding, integrationRevision, revision), null, "draft", sourceHash,
                    null, null, binding.skillId(), stepMetadata(binding, integrationRevision, revision + 1, request.stepId()));
            ledgers.write(root, ledger);
            reservedNotSubmitted.put(requestId, System.nanoTime());
            return new ReserveOutcome(null, new Reservation(projectId, requestId, creation, context, previous));
        });
    }

    /**
     * 提交失败（未受理）：只把这一次占位退回原状（保留历史足迹），不清空其他步骤的尝试或整份历史。
     */
    private void restoreReservation(String projectId, String requestId) {
        Path root = root(projectId);
        ObjectNode latest = ledgers.read(root);
        if (latest == null || !requestId.equals(latest.path("pendingRequestId").asText(null))) return;
        int index = indexOfRequest(latest, requestId);
        if (index < 0) return;
        ObjectNode step = (ObjectNode) latest.path("steps").get(index);
        ObjectNode before = step.deepCopy();
        step.put("state", Status.PENDING);
        step.remove(List.of("requestId", "requestBodyHash", "startedAt", "finishedAt", "baseSourceHash", "baseVersion", "userInstruction", "jobState"));
        step.put("message", "这次没有受理，可以按原样重新运行这一步");
        appendHistory(step, before);
        latest.remove("pendingRequestId");
        latest.put("revision", latest.path("revision").asLong() + 1);
        latest.put("updatedAt", Instant.now().toString());
        ledgers.write(root, latest);
    }

    // ------------------------------------------------------------------ confirm

    public SkillWorkflowState confirm(String projectId, ConfirmRequest request) {
        return withLedger(projectId, () -> confirmLocked(projectId, request));
    }

    private SkillWorkflowState confirmLocked(String projectId, ConfirmRequest request) {
        String requestId = request == null || request.requestId() == null ? null : request.requestId().toString();
        if (requestId == null) throw bad("确认请求缺少身份");
        try (var activity = operations.participate(projectId)) {
            Path root = root(projectId);
            var binding = bindings.read(projectId);
            if (binding == null) throw unavailable("这个项目还没有应用工作流；请先把含接入说明的来源技能工作流应用到项目");
            if (!binding.available()) throw unavailable(binding.unavailableReason());
            if (request.integrationRevision()==null || !Objects.equals(binding.integrationRevision(),request.integrationRevision())) throw stale();
            ObjectNode ledger = ledgers.read(root);
            if (ledger == null) throw conflict("skill_step_not_confirmable", "还没有开始任何步骤，没有可确认的产物");
            requireIntegration(binding.skillId(), binding.integrationRevision());
            requireCurrent(ledger, binding);
            int index = indexOf(ledger, request.stepId());
            ObjectNode step = (ObjectNode) ledger.path("steps").get(index);

            boolean already = Status.COMPLETED.equals(step.path("state").asText())
                    && requestId.equals(step.path("confirmRequestId").asText(null));
            if (already) {
                // 相同确认重试：只刷新产物核对，不再改台账。
                refreshArtifacts(root, ledger);
                return state(projectId, ledger);
            }
            if (request.expectedRevision() == null || request.expectedRevision() != ledger.path("revision").asLong()) throw revisionConflict();
            if (request.integrationRevision() != null && request.integrationRevision() != ledger.path("integrationRevision").asLong())
                throw conflict("skill_workflow_binding_changed", "接入说明修订已变化，请重新读取步骤后再确认");
            if (!Status.AWAITING_CONFIRMATION.equals(step.path("state").asText())) {
                throw conflict("skill_step_not_confirmable", "这一步不在等待确认的状态，不能确认");
            }
            long revision = ledger.path("revision").asLong();
            var artifacts = SkillWorkflowLedger.records(ledger.path("steps")).get(index).artifacts();
            if (artifacts.isEmpty()) throw conflict("skill_step_artifact_changed", "这一步没有登记到可核对的产物，不能确认");
            if (!SkillStepProgressReport.unchanged(root, artifacts)) throw conflict("skill_step_artifact_changed", "产物的内容在这次确认前被改动过，请重新运行这一步");

            ObjectNode before = step.deepCopy();
            step.put("state", Status.COMPLETED);
            step.put("confirmedAt", Instant.now().toString());
            step.put("confirmRequestId", requestId);
            step.remove("message");
            appendHistory(step, before);
            ledger.put("revision", revision + 1);
            ledger.put("updatedAt", Instant.now().toString());
            ledgers.write(root, ledger);
            return state(projectId, ledger);
        }
    }

    // ------------------------------------------------------------------ skip

    public SkillWorkflowState skip(String projectId, SkipRequest request) {
        return withLedger(projectId, () -> skipLocked(projectId, request));
    }

    private SkillWorkflowState skipLocked(String projectId, SkipRequest request) {
        String requestId = request == null || request.requestId() == null ? null : request.requestId().toString();
        if (requestId == null || request.stepId() == null || request.stepId().isBlank()) {
            throw bad("跳过步骤需要请求身份与步骤标识");
        }
        try (var activity = operations.participate(projectId)) {
            Path root = root(projectId);
            var binding = bindings.read(projectId);
            if (binding == null) throw unavailable("这个项目还没有应用工作流；请先把含接入说明的来源技能工作流应用到项目");
            if (!binding.available()) throw unavailable(binding.unavailableReason());
            if (request.integrationRevision() == null || !Objects.equals(binding.integrationRevision(), request.integrationRevision())) {
                throw stale();
            }
            ObjectNode ledger = ledgers.read(root);
            var description = requireIntegration(binding.skillId(), binding.integrationRevision());
            if (ledger == null) {
                ledger = plan(binding.workflowId(), binding.skillId(), description.revision(), description.spec());
                reorient(projectId, ledger, binding, description);
            } else {
                reorient(projectId, ledger, binding, description);
            }
            requireCurrent(ledger, binding);
            int index = indexOf(ledger, request.stepId());
            ObjectNode step = (ObjectNode) ledger.path("steps").get(index);

            boolean already = Status.COMPLETED.equals(step.path("state").asText())
                    && requestId.equals(step.path("confirmRequestId").asText(null))
                    && "user_skipped".equals(step.path("confirmedVia").asText(null));
            if (already) return state(projectId, ledger);

            if (request.expectedRevision() == null || request.expectedRevision() != ledger.path("revision").asLong()) {
                throw revisionConflict();
            }
            if (ledger.hasNonNull("pendingRequestId")) throw busy();
            requireRunnable(projectId, ledger, index, false, root);

            String reason = request.reason() == null || request.reason().isBlank()
                    ? "当前项目不适用此步骤，已由用户跳过"
                    : request.reason().strip();
            if (reason.length() > 500) reason = reason.substring(0, 500);

            long revision = ledger.path("revision").asLong();
            ObjectNode before = step.deepCopy();
            step.put("state", Status.COMPLETED);
            step.put("confirmedAt", Instant.now().toString());
            step.put("confirmRequestId", requestId);
            step.put("confirmedVia", "user_skipped");
            step.put("skippedReason", reason);
            step.put("message", "已跳过：" + reason);
            step.remove("artifacts");
            String contentHash = contentHash(root);
            if (contentHash != null) step.put("sourceHash", contentHash);
            appendHistory(step, before);
            ledger.put("revision", revision + 1);
            ledger.put("updatedAt", Instant.now().toString());
            ledgers.write(root, ledger);
            return state(projectId, ledger);
        }
    }

    // ------------------------------------------------------------------ 作业对账（由 CreationJobs 收尾调用）

    /**
     * 一次步骤作业的终态。只认本服务预登记的请求（台账里登记着同一个 requestId）；
     * failed/cancelled/interrupted 如实记录，绝不标 completed。
     */
    /**
     * 自然对话模式下，将 Agent 写入 `.fengmotion/skill-progress.json` 的阶段进度同步到步骤台账，
     * 使工作台「步骤审看面板 / 工作流流程图」实时反映对话已推进到的真实步骤与产物，不再始终显示 0/N。
     */
    public void syncNaturalProgress(String projectId, Path projectRoot, String requestId, JsonNode skillProgress, String message) {
        if (projectId == null || projectRoot == null || skillProgress == null || !skillProgress.isObject()) return;
        String stepId = skillProgress.path("stepId").asText("").strip();
        String progressState = skillProgress.path("state").asText("").strip();
        long reportedRev = skillProgress.path("integrationRevision").asLong(-1);
        if (stepId.isEmpty() || progressState.isEmpty()) return;
        withLedger(projectId, () -> {
            var stored = ProjectWorkflowBindingService.readStored(projectRoot).orElse(null);
            if (stored == null || stored.integrationRevision() == null || stored.skillId() == null) return null;
            if (reportedRev > 0 && reportedRev != stored.integrationRevision()) return null;
            ObjectNode ledger = ledgers.read(projectRoot);
            if (ledger == null || !matches(ledger, stored.workflowId(), stored.skillId(), stored.integrationRevision())) {
                SkillIntegration description;
                try {
                    description = requireIntegration(stored.skillId(), stored.integrationRevision());
                } catch (RuntimeException unavailable) {
                    return null;
                }
                if (ledger != null) {
                    if (ledger.hasNonNull("pendingRequestId")) return null;
                    ledgers.archive(projectRoot, ledger);
                }
                long nextRev = ledger == null ? 1L : ledger.path("revision").asLong(1L) + 1L;
                ledger = plan(stored.workflowId(), stored.skillId(), description.revision(), description.spec());
                ledger.put("revision", nextRev);
                renameProject(projectId, ledger);
            }
            if (ledger.hasNonNull("pendingRequestId")) return null;
            int targetIdx = indexOf(ledger, stepId);
            if (targetIdx < 0) return null;

            String now = Instant.now().toString();
            String safeReqId = (requestId == null || requestId.isBlank()) ? "natural-" + System.currentTimeMillis() : requestId.strip();
            // 自然对话推进到后续步骤时，把此前仍停留在 pending/awaiting_confirmation/needs_input 的前置步骤记为已完成
            for (int i = 0; i < targetIdx; i++) {
                ObjectNode prev = (ObjectNode) ledger.path("steps").get(i);
                String prevState = prev.path("state").asText(Status.PENDING);
                if (!Status.COMPLETED.equals(prevState)) {
                    prev.put("state", Status.COMPLETED);
                    prev.put("confirmedAt", now);
                    prev.put("confirmedVia", "natural-chat");
                }
            }

            ObjectNode step = (ObjectNode) ledger.path("steps").get(targetIdx);
            boolean checkpoint = step.path("checkpoint").asBoolean();
            String mappedState = switch (progressState) {
                case "ready" -> checkpoint ? Status.AWAITING_CONFIRMATION : Status.COMPLETED;
                case "skipped" -> Status.COMPLETED;
                case "awaiting_user" -> checkpoint ? Status.AWAITING_CONFIRMATION : Status.NEEDS_INPUT;
                case "working" -> Status.NEEDS_INPUT;
                default -> null;
            };
            if (mappedState == null) return null;

            ObjectNode before = step.deepCopy();
            step.put("state", mappedState);
            step.put("requestId", safeReqId);
            step.put("finishedAt", now);
            step.put("jobState", "awaiting_user".equals(progressState) ? "awaiting_info" : "edited");
            if (Status.COMPLETED.equals(mappedState)) {
                step.put("confirmedAt", now);
                step.put("confirmedVia", "skipped".equals(progressState) ? "skipped" : "natural-chat");
            }
            if (message != null && !message.isBlank()) {
                step.put("message", message.length() > 1200 ? message.substring(0, 1200) + "…" : message);
            }
            // 将本步产物归档到受控目录（与硬步骤同源），后续步骤修改 song.md 等文件不会误触发 refreshArtifacts 失效
            var archived = SkillStepProgressReport.archiveOptionalArtifacts(skillProgress, projectRoot, projectRoot, safeReqId, stepId);
            if (!archived.isEmpty()) {
                ArrayNode artifacts = step.putArray("artifacts");
                for (var artifact : archived) {
                    artifacts.addObject()
                            .put("path", artifact.path())
                            .put("sha256", artifact.sha256())
                            .put("sizeBytes", artifact.sizeBytes());
                }
                String contentHash = contentHash(projectRoot);
                if (contentHash != null) step.put("sourceHash", contentHash);
            }
            appendHistory(step, before);
            ledger.put("revision", ledger.path("revision").asLong(1L) + 1L);
            ledger.put("updatedAt", now);
            ledgers.write(projectRoot, ledger);
            return null;
        });
    }

    public void recordJobOutcome(String projectId, String requestId, String state, String message) {
        // 作业收尾时本线程仍持有该作业的项目活动租约，这里不再重复参与（重复参与会被判成项目忙）。
        if (projectId == null || requestId == null) return;
        withLedger(projectId, () -> { recordLocked(projectId, requestId, state, message); return null; });
    }

    private void recordLocked(String projectId, String requestId, String state, String message) {
        Path root;
        try {
            root = root(projectId);
        } catch (RuntimeException failure) {
            // 台账都没法定位时，至少在作业记录里留下失败原因，不让「作业成功但没登记」无声丢失。
            log.warn("步骤作业终态无法定位项目目录 project={} request={} state={}: {}", projectId, requestId, state, failure.getMessage());
            return;
        }
        ObjectNode ledger;
        try {
            ledger = ledgers.read(root);
        } catch (RuntimeException failure) {
            log.warn("步骤台账不可读，步骤作业终态未登记 project={} request={} state={}: {}", projectId, requestId, state, failure.getMessage());
            return;
        }
        if (ledger == null || !requestId.equals(ledger.path("pendingRequestId").asText(null))) return;
        int index = indexOfRequest(ledger, requestId);
        if (index < 0) return;
        ObjectNode step = (ObjectNode) ledger.path("steps").get(index);
        ObjectNode before = step.deepCopy();
        boolean settled = Set.of("edited", "awaiting_info").contains(state);

        if (!settled) {
            String next = switch (state == null ? "" : state) {
                case "failed", "interrupted" -> Status.FAILED;
                case "cancelled" -> Status.CANCELLED;
                default -> Status.NEEDS_INPUT;
            };
            String failureMsg = Objects.requireNonNullElse(message, "这次作业没有完成，这一步没有完成");
            ObjectNode priorConfirmed = restorablePriorConfirmation(root, step);
            if (priorConfirmed != null) {
                // 重做失败/取消时，若上一版已是待确认且归档产物仍完好，保留上一版成果与待确认态，只把失败记入历史
                ObjectNode failedAttempt = before.deepCopy();
                failedAttempt.put("state", next);
                failedAttempt.put("message", failureMsg);
                failedAttempt.put("finishedAt", Instant.now().toString());
                failedAttempt.put("jobState", state);
                appendHistory(step, failedAttempt);
                restoreAwaitingConfirmation(step, priorConfirmed,
                        "重做未完成（" + failureMsg + "）；已保留上一版待确认成果，可直接确认进入下一步或重新提出修改。");
            } else {
                step.put("state", next);
                step.put("message", failureMsg);
                appendHistory(step, before);
            }
        } else {
            /* edited 只说明「工程改了」，不等于这一步做完了：还要看 Agent 的进度报告是否属于这一步、是否 ready、产物是否真实。 */
            long integrationRevision = ledger.path("integrationRevision").asLong();
            String stepId = step.path("id").asText();
            SkillStepProgressReport.Archive report;
            try {
                // 只读本 requestId 的暂存（工作副本早已关闭）；不再按时间或「最新一份」猜来源。
                report = SkillStepProgressReport.fromStaging(root, requestId, stepId, integrationRevision);
            } catch (RuntimeException failure) {
                report = new SkillStepProgressReport.Archive(SkillStepProgressReport.Outcome.NEEDS_INPUT,
                        "无法核对进度报告，这一步不能算完成", List.of(), null, null);
            }
            if (report.completed()) {
                ArrayNode artifacts = step.putArray("artifacts");
                for (var artifact : report.artifacts()) {
                    artifacts.addObject().put("path", artifact.path()).put("sha256", artifact.sha256()).put("sizeBytes", artifact.sizeBytes());
                }
                String contentHash = contentHash(root);
                if (contentHash != null) step.put("sourceHash", contentHash);
                /* 报告与产物都核对通过：这一步的作业确实做完了。checkpoint 由服务器转「等用户确认」；
                   无需确认的步骤直接记完成（同样是本次作业的结果，不是自述）。之后的步骤仍要用户点「运行」才继续。 */
                boolean skipped = "skipped".equals(report.state());
                step.put("state", step.path("checkpoint").asBoolean() ? Status.AWAITING_CONFIRMATION : Status.COMPLETED);
                if (!Status.AWAITING_CONFIRMATION.equals(step.path("state").asText())) {
                    step.put("confirmedAt", Instant.now().toString());
                    step.put("confirmedVia", skipped ? "skipped" : "server");
                }
                if (skipped) step.put("skippedReason", report.skippedReason());
                else step.remove("skippedReason");
                if(message!=null&&!message.isBlank())step.put("message",message);else step.remove("message");
            } else {
                step.put("state", Status.NEEDS_INPUT);
                step.put("message", message!=null&&!message.isBlank()?message+"\n\n"+report.message():report.message());
                if (!report.artifacts().isEmpty()) {
                    ArrayNode interim = step.putArray("artifacts");
                    for (var artifact : report.artifacts()) {
                        interim.addObject().put("path", artifact.path()).put("sha256", artifact.sha256()).put("sizeBytes", artifact.sizeBytes());
                    }
                    String contentHash = contentHash(root);
                    if (contentHash != null) step.put("sourceHash", contentHash);
                } else {
                    step.remove("artifacts");
                }
            }
            appendHistory(step, before);
        }
        boolean restoredPrior = !settled && Status.AWAITING_CONFIRMATION.equals(step.path("state").asText());
        if (!restoredPrior) {
            step.put("finishedAt", Instant.now().toString());
            step.put("jobState", state);
        }
        ledger.remove("pendingRequestId");
        ledger.put("revision", ledger.path("revision").asLong() + 1);
        ledger.put("updatedAt", Instant.now().toString());
        settleStale(ledger);
        ledgers.write(root, ledger);
        SkillStepProgressReport.clearStaging(root, requestId);
    }

    /** 检查重做前最后一条历史是否为「待确认」且归档产物仍完整未变。 */
    private ObjectNode restorablePriorConfirmation(Path root, ObjectNode step) {
        JsonNode history = step.path("history");
        if (!history.isArray() || history.isEmpty()) return null;
        JsonNode latest = history.get(0);
        if (!(latest instanceof ObjectNode prior)) return null;
        if (!Status.AWAITING_CONFIRMATION.equals(prior.path("state").asText())) return null;
        var priorArtifacts = SkillWorkflowLedger.artifacts(prior.path("artifacts"));
        if (priorArtifacts.isEmpty()) return null;
        if (!SkillStepProgressReport.unchanged(root, priorArtifacts)) return null;
        return prior;
    }

    private static void restoreAwaitingConfirmation(ObjectNode step, ObjectNode prior, String notice) {
        step.put("state", Status.AWAITING_CONFIRMATION);
        step.set("artifacts", prior.path("artifacts").deepCopy());
        if (prior.path("requestId").isTextual()) step.put("requestId", prior.path("requestId").asText());
        if (prior.path("sourceHash").isTextual()) step.put("sourceHash", prior.path("sourceHash").asText());
        if (prior.path("finishedAt").isTextual()) step.put("finishedAt", prior.path("finishedAt").asText());
        if (prior.path("jobState").isTextual()) step.put("jobState", prior.path("jobState").asText());
        if (prior.path("skippedReason").isTextual()) step.put("skippedReason", prior.path("skippedReason").asText());
        step.put("message", notice);
    }

    /**
     * 运行中的步骤：作业已经走到终态但台账还没记上（丢响应、重启）时，按作业终态补记；
     * 作业已不存在则如实标失败，不留在 running 假装在跑。
     *
     * <p>收尾对账 {@link #recordLocked} 会重读并写台账、清暂存；所以这里对每次补记都重新读取台账，
     * 绝不把旧 {@code ObjectNode} 写回去覆盖刚登记的结果。</p>
     *
     * @return 台账是否有改动
     */
    boolean syncRunning(String projectId, ProjectWorkflowBindingService.Binding binding) {
        boolean changed = false;
        ObjectNode ledger = ledgers.read(root(projectId));
        if (ledger == null) return false;
        String pending = ledger.path("pendingRequestId").asText(null);
        for (var step : ledger.path("steps")) {
            if (!Status.RUNNING.equals(step.path("state").asText())) continue;
            String requestId = step.path("requestId").asText(null);
            // 刚预留、还没提交（或正卡在提交之间）的作业不能被判成「作业已不存在」。
            if (requestId != null && reservedNotSubmitted.containsKey(requestId)) continue;
            String jobState = requestId == null || views == null ? null : views.state(projectId, requestId);
            if (jobState == null) {
                // 重读最新台账再改，避免覆盖别处刚写入的内容。
                ledger = ledgers.read(root(projectId));
                if (ledger == null) return changed;
                int index = indexOfRequest(ledger, requestId);
                if (index < 0 || !Status.RUNNING.equals(ledger.path("steps").get(index).path("state").asText())) continue;
                ObjectNode node = (ObjectNode) ledger.path("steps").get(index);
                ObjectNode before = node.deepCopy();
                node.put("state", Status.FAILED);
                node.put("message", "这一步的作业已不存在（后台可能重启过），请重新运行");
                appendHistory(node, before);
                ledger.remove("pendingRequestId");
                ledger.put("revision", ledger.path("revision").asLong() + 1);
                ledgers.write(root(projectId), ledger);
                changed = true;
                continue;
            }
            boolean settled = List.of("edited", "rendered", "awaiting_info").contains(jobState);
            boolean broken = List.of("failed", "cancelled", "interrupted").contains(jobState);
            if ((settled || broken) && requestId.equals(ledger.path("pendingRequestId").asText(null))) {
                // recordLocked 自己重读 / 写台账并清暂存；之后必须重新读取，后面的循环用新对象。
                recordLocked(projectId, requestId, jobState, settled ? views.reply(projectId, requestId) : views.error(projectId, requestId));
                ledger = ledgers.read(root(projectId));
                if (ledger == null) return true;
                changed = true;
            }
        }
        return changed;
    }

    /** 由接入说明的步骤冻结一份全新台账（全部 pending）。 */
    ObjectNode plan(String workflowId, String skillId, long integrationRevision, JsonNode spec) {
        ObjectNode ledger = json.createObjectNode();
        ledger.put("schema", SkillWorkflowLedger.SCHEMA);
        ledger.put("revision", 1L);
        ledger.putNull("projectId");
        ledger.put("workflowId", workflowId);
        ledger.put("skillId", skillId);
        ledger.put("integrationRevision", integrationRevision);
        ledger.put("createdAt", Instant.now().toString());
        ledger.put("updatedAt", Instant.now().toString());
        ArrayNode steps = ledger.putArray("steps");
        for (var item : spec.path("steps")) {
            if (!item.path("id").isTextual()) continue;
            ObjectNode step = steps.addObject();
            step.put("id", item.path("id").asText());
            step.put("title", item.path("title").asText(""));
            step.put("instruction", item.path("instruction").asText(""));
            step.put("sourceRef", item.path("sourceRef").asText(""));
            step.put("checkpoint", item.path("checkpoint").asBoolean());
            ArrayNode outputs = step.putArray("outputs");
            if (item.path("outputs").isArray()) item.path("outputs").forEach(output -> outputs.add(output.asText()));
            var writes=step.putArray("allowedWrites");if(item.has("allowedWrites"))item.path("allowedWrites").forEach(writes::add);
            step.put("state", Status.PENDING);
        }
        if (steps.isEmpty()) throw conflict("skill_workflow_unavailable", "这份工作流的接入说明没有可运行的步骤；请先在接入说明里整理步骤");
        return ledger;
    }

    /** 台账属于当前绑定与接入修订时返回 true。 */
    boolean matches(ObjectNode ledger, String workflowId, String skillId, Long integrationRevision) {
        return ledger != null && Objects.equals(ledger.path("workflowId").asText(), workflowId)
                && Objects.equals(ledger.path("skillId").asText(), skillId)
                && integerEquals(ledger.path("integrationRevision"), integrationRevision);
    }

    /**
     * 绑定或接入修订变了：旧进度不再可信。一次都没跑过的台账（全部 pending）可以按新修订原地重排；
     * 已经有过运行 / 完成记录的，只能整份标 stale 并要求重新应用，不把旧完成悄悄搬进新修订。
     *
     * @return 台账是否被改写
     */
    boolean reorient(String projectId, ObjectNode ledger, ProjectWorkflowBindingService.Binding binding,
                     SkillIntegration description) {
        if (matches(ledger, binding.workflowId(), binding.skillId(), binding.integrationRevision())) {
            ledger.put("stale", false);
            return renameProject(projectId, ledger);
        }
        if(ledger.hasNonNull("pendingRequestId"))throw stale();
        var nextDescription=description!=null?description:requireIntegration(binding.skillId(),binding.integrationRevision());
        ledgers.archive(root(projectId),ledger);
        ObjectNode next=plan(binding.workflowId(),binding.skillId(),nextDescription.revision(),nextDescription.spec());
        next.put("revision",ledger.path("revision").asLong()+1);renameProject(projectId,next);
        ledger.removeAll();ledger.setAll(next);return true;
    }

    private boolean renameProject(String projectId, ObjectNode ledger) {
        if (projectId.equals(ledger.path("projectId").asText())) return false;
        ledger.put("projectId", projectId);
        return true;
    }

    /** 台账必须仍属于当前绑定与接入修订；否则明确要求重新应用，不用旧进度继续跑。 */
    void requireCurrent(ObjectNode ledger, ProjectWorkflowBindingService.Binding binding) {
        if (ledger.path("stale").asBoolean()
                || !matches(ledger, binding.workflowId(), binding.skillId(), binding.integrationRevision())) throw stale();
    }

    SkillIntegration requireIntegration(String skillId, Long integrationRevision) {
        if (integrations == null) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "skill_integration_unavailable", "接入说明服务不可用，请稍后重试");
        if(integrationRevision==null||integrationRevision<1)throw unavailable("请先检查接入说明并重新应用工作流，再按步骤制作");
        return integrations.requireExecutable(skillId, integrationRevision);
    }

    /** 单测：按真实台账读这一步之前的已确认产物。 */
    public List<String> priorArtifactsForTest(String stepId) {
        return priorArtifactsForTest("p-1", stepId);
    }

    /** 单测：读取指定项目里某一步之前的已确认产物。 */
    public List<String> priorArtifactsForTest(String projectId, String stepId) {
        ObjectNode ledger = ledgers.read(root(projectId));
        return ledger == null ? List.of() : priorArtifacts(ledger, indexOf(ledger, stepId));
    }

    /**
     * 由服务端按可信台账重建一次作业的完整步骤上下文（步骤定义 + 已确认前置产物），
     * 不接受客户端传来的步骤列表 / 前置清单：客户端只提供身份，其余读台账。
     *
     * @param projectId 项目
     * @param requestId 作业身份（台账 pendingRequestId 必须与之一致）
     */
    public Optional<StepContext> contextForRegisteredRequest(String projectId, String requestId) {
        if (projectId == null || requestId == null) return Optional.empty();
        try {
            ObjectNode ledger = ledgers.read(root(projectId));
            if (ledger == null || !requestId.equals(ledger.path("pendingRequestId").asText(null))) return Optional.empty();
            int index = indexOfRequest(ledger, requestId);
            if (index < 0) return Optional.empty();
            var step = ledger.path("steps").get(index);
            return Optional.of(new StepContext(projectId, requestId, ledger.path("workflowId").asText(),
                    ledger.path("skillId").asText(), ledger.path("integrationRevision").asLong(),
                    ledger.path("revision").asLong(), step.path("id").asText(),
                    step.path("userInstruction").asText(step.path("instruction").asText("")),
                    step.path("checkpoint").asBoolean(), frozenSteps(ledger), priorArtifacts(ledger, index), true,
                    priorArtifactRecords(ledger, index)));
        } catch (RuntimeException failure) {
            return Optional.empty();
        }
    }

    int indexOf(ObjectNode ledger, String stepId) {
        JsonNode steps = ledger.path("steps");
        if (stepId != null && !stepId.isBlank() && steps.isArray()) {
            for (int i = 0; i < steps.size(); i++) if (stepId.equals(steps.get(i).path("id").asText())) return i;
        }
        throw conflict("skill_step_invalid", "步骤不存在或已变化，请重新读取步骤");
    }

    int indexOfRequest(ObjectNode ledger, String requestId) {
        JsonNode steps = ledger.path("steps");
        for (int i = 0; i < steps.size(); i++) if (requestId.equals(steps.get(i).path("requestId").asText(null))) return i;
        return -1;
    }

    /** 这一步能否运行：不能跳过前置步骤；本步的可重做状态见契约。 */
    void requireRunnable(String projectId, ObjectNode ledger, int index, boolean allowRedo, Path root) {
        JsonNode steps = ledger.path("steps");
        for (int i = 0; i < index; i++) {
            if (!Status.COMPLETED.equals(steps.get(i).path("state").asText())) {
                throw conflict("skill_step_locked", "前一步还没有完成并确认，不能跳到这一步");
            }
        }
        verifyPrerequisites(root, ledger, index);

        ObjectNode step = (ObjectNode) steps.get(index);
        String state = step.path("state").asText();
        if (Status.RUNNING.equals(state)) {
            /* 作业还在跑：等它结束（或用户取消），不在这里重复提交。
               作业已经不存在（丢响应 / 重启后还没收尾）也算「没在跑」，由调用方先对账再决定。 */
            if (stillRunning(projectId, step.path("requestId").asText(null))) throw busy();
            throw conflict("skill_step_not_confirmable", "这一步的作业已结束但台账还没更新，请重新读取步骤后再运行");
        }
        if (Status.AWAITING_CONFIRMATION.equals(state) && !allowRedo) {
            throw conflict("skill_step_not_confirmable", "这一步等待你确认产物；要按新意见重做请用「提出修改」，或先确认再继续");
        }
        // 已完成、pending、needs_input、failed、cancelled、stale 都可以运行 / 重新运行。
    }

    /** 已确认前置步骤的产物清单（注入当前步骤指令）。 */
    List<String> priorArtifacts(ObjectNode ledger, int index) {
        List<String> out = new ArrayList<>();
        var records = SkillWorkflowLedger.records(ledger.path("steps"));
        for (int i = 0; i < index && i < records.size(); i++) {
            if (!Status.COMPLETED.equals(records.get(i).status())) continue;
            for (var artifact : records.get(i).artifacts()) out.add(artifact.path());
        }
        return List.copyOf(out);
    }

    /** 已确认前置步骤的产物（含登记 hash），用于运行前核对与 step-inputs 复制。 */
    List<SkillStepArtifact> priorArtifactRecords(ObjectNode ledger, int index) {
        List<SkillStepArtifact> out = new ArrayList<>();
        var records = SkillWorkflowLedger.records(ledger.path("steps"));
        for (int i = 0; i < index && i < records.size(); i++) {
            if (!Status.COMPLETED.equals(records.get(i).status())) continue;
            out.addAll(records.get(i).artifacts());
        }
        return List.copyOf(out);
    }

    /**
     * 运行前核对所有前置产物的登记 hash：用户删掉 / 换了前置文件后，不能直接 POST 下一步让 AI 靠猜继续。
     * 不符就明确报前置冲突，并要求回到那一步重新运行。
     */
    void verifyPrerequisites(Path root, ObjectNode ledger, int index) {
        if (root == null) return; // 只在有项目根时按 hash 核对
        var records = SkillWorkflowLedger.records(ledger.path("steps"));
        for (int i = 0; i < index && i < records.size(); i++) {
            var record = records.get(i);
            if (!Status.COMPLETED.equals(record.status())) continue;
            for (var artifact : record.artifacts()) {
                var now = SkillStepProgressReport.measure(root, artifact.path());
                if (now == null) throw conflict("skill_step_prerequisite_conflict",
                        "前一步的产物不见了（" + artifact.path() + "）；请回到那一步重新运行后再继续");
                if (!now.sha256().equals(artifact.sha256()) || now.sizeBytes() != artifact.sizeBytes())
                    throw conflict("skill_step_prerequisite_conflict",
                            "前一步的产物内容变了（" + artifact.path() + "）；请回到那一步重新运行后再继续");
            }
        }
    }

    /** 步骤标题（给指令块用；找不到时退回 id）。 */
    public static String title(List<SkillWorkflowStep> steps, String stepId) {
        return steps.stream().filter(step -> step.id().equals(stepId)).map(SkillWorkflowStep::title)
                .filter(title -> !title.isBlank()).findFirst().orElse(stepId);
    }

    List<SkillWorkflowStep> frozenSteps(ObjectNode ledger) {
        List<SkillWorkflowStep> out = new ArrayList<>();
        for (var step : ledger.path("steps")) {
            List<String> outputs = new ArrayList<>();
            for (var output : step.path("outputs")) outputs.add(output.asText());
            List<String> allowedWrites=new ArrayList<>();step.path("allowedWrites").forEach(v->allowedWrites.add(v.asText()));
            out.add(new SkillWorkflowStep(step.path("id").asText(), step.path("title").asText(""),
                    step.path("instruction").asText(""), step.path("sourceRef").asText(""),
                    step.path("checkpoint").asBoolean(), outputs, allowedWrites));
        }
        return List.copyOf(out);
    }

    /**
     * 注入草稿作业的步骤指令：只做当前步、不得推进、不得出片，必须按本次作业写报告，
     * 并列出已确认的前置产物，让 Agent 直接接着用真正做过的东西，而不是重做整条流程。
     */
    String instructionOf(ObjectNode ledger, int index, String userInstruction, List<String> priorArtifacts, List<String> uploads) {
        JsonNode step = ledger.path("steps").get(index);
        String skillId = ledger.path("skillId").asText();
        long revision = ledger.path("integrationRevision").asLong();
        StringBuilder out = new StringBuilder();
        out.append("## 来源技能步骤运行（只做这一步）\n\n")
                .append("工作流技能：`").append(skillId).append("`（接入修订 ").append(revision).append("）。先完整读取 `")
                .append(".fengmotion/integrations/").append(skillId).append(".json`，再读技能原文 `SKILL.md` 与这一步出处写的来源文件。\n\n")
                .append("当前步骤：**").append(step.path("title").asText()).append("**（id `").append(step.path("id").asText()).append("`）\n")
                .append("步骤说明：").append(step.path("instruction").asText("")).append("\n")
                .append("来源：`").append(step.path("sourceRef").asText("")).append("`\n")
                .append("用户这一步的要求：").append(userInstruction).append("\n\n");
        if (ledger.path("originalBrief").isTextual()) out.append("本流程最初的用户要求：").append(ledger.path("originalBrief").asText()).append("\n\n");
        if (uploads != null && !uploads.isEmpty()) {
            out.append("项目中已有的用户上传素材与参考/字幕文件（跨步骤保留，可直接读取使用）：\n");
            for (String path : uploads) out.append("- `").append(path).append("`\n");
            out.append("\n");
        }
        if (!priorArtifacts.isEmpty()) {
            out.append("前几步**已经做完并由用户确认**的产物。它们在项目里，且本轮开始前已复制进副本的 `.fengmotion/step-inputs/`：\n");
            for (String path : priorArtifacts) out.append("- `").append(path).append("`（副本内：`.fengmotion/step-inputs/").append(path).append("`）\n");
            out.append("直接读取这些文件继续做，不要重做前面已经确认的内容。\n\n");
        }
        List<String> next = new ArrayList<>();
        for (int i = index + 1; i < ledger.path("steps").size(); i++) next.add(ledger.path("steps").get(i).path("id").asText());
        if (!next.isEmpty()) out.append("后面的步骤（").append(String.join("、", next)).append("）这一次**不要做**。\n");
        out.append("\n这是「制作并交付本步成果」的一轮，不是只谈方案：本步要求的画面、样帧、短试片、音频/混音、自检截图等，")
                .append("都要用技能原工具真实做出来并作为成果登记（可以是图片、音频、mp4 等文件）。\n\n")
                .append("边界与优先级：\n")
                .append("1. **本步骤指令优先级高于项目根目录 `AGENTS.md` 中的单轮/Remotion 通用规则**：`AGENTS.md` 里「同一轮做到出片」的说法不适用于本多步流程；")
                .append("只做这一步，绝不推进后续步骤，也不要在原生页面技能里白建用不上的 Remotion 模板文件。\n")
                .append("2. **不要**通过平台接口提交 FengMotion 正式成片版本或替用户出片——正式成片仍由用户在实时工作台显式发起。")
                .append("本步自己导出的 mp4 / 试片只作为供审核的成果文件，不是正式版本；进入整片搭建/最终步骤时须确保项目 `film.config.json` 与 `src/` 渲染入口桥接完整，便于工作台直接预览与出片。\n")
                .append("3. 做完后必须写 `.fengmotion/skill-progress.json`：{\"integrationRevision\":").append(revision)
                .append(",\"stepId\":\"").append(step.path("id").asText())
                .append("\",\"state\":\"ready\",\"artifacts\":[\"项目相对路径\", ...]}；artifacts 只写这一步真实写出、服务器可读到的文件。\n")
                .append("4. 仍在做（例如长片分幕制作先完成第一幕）或需要用户回答时写 state \"working\" / \"awaiting_user\"，并把已做出的中间成果（如 `song.md`、第一幕试片或样图）写进 artifacts——")
                .append("服务器会保留这些中间成果在工作台展示给用户，并等待用户回复或点击继续，不会误判为整步完成。\n")
                .append("5. 若原文条件下的某一步确实不适用于本项目，写 state \"skipped\" 并给出 \"skippedReason\"（引用原文依据），")
                .append("并把说明写成 `.md` 文件放进 artifacts——没有依据的空答复不算完成。\n")
                .append("6. 报告里只写确实属于这一步的进度，不要为满足流程编造完成记录。\n")
                .append("7. **视觉/样图/场景制作必先查库与审美底线**：本步若涉及方向样图、画风设计、角色设定、分镜构图或编写画面代码，")
                .append("动手前必须先执行 `node .fengmotion/tools/library.mjs search --kinds capability,skill --query \"<中英文题材与风格关键词>\"` 检索已有风格与动效配方，")
                .append("并用 `library.mjs read`（含 `--path` 精读 `demo/` 下的实际渲染源码/Shader，不能只看 `STYLE.md` 文字）精读至少 1–2 个高匹配条目后再动笔（禁止画完再补刷记录）；")
                .append("代码绘制优先采用电影感中近景/特写/前景景深构图并充分利用 WebGL / Three.js / Shader / 高精细分层矢量，方向样图每张最多聚焦打磨 2–3 轮，严禁交付矩形大衣积木人、火柴棍腿、悬空剪影、等宽火柴盒楼群或翻车草图，也不要在 `brief.md` 或回复中写入本机用户目录绝对路径。\n");
        return out.toString();
    }

    private static List<String> existingUploads(Path root) {
        List<String> out = new ArrayList<>();
        collectUploadDir(root, "public/uploads", "", out, 20);
        collectUploadDir(root, "public/captions", "（已解析字幕）", out, 10);
        collectUploadDir(root, "reference-uploads", "（仅参考/资料，不直接进成片）", out, 15);
        return List.copyOf(out);
    }

    private static void collectUploadDir(Path root, String relativeDir, String note, List<String> out, int limit) {
        Path dir = root.resolve(relativeDir);
        if (!java.nio.file.Files.isDirectory(dir, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return;
        try (var stream = java.nio.file.Files.list(dir)) {
            stream.filter(p -> java.nio.file.Files.isRegularFile(p, java.nio.file.LinkOption.NOFOLLOW_LINKS))
                    .map(p -> relativeDir + "/" + p.getFileName().toString() + note)
                    .sorted()
                    .limit(limit)
                    .forEach(out::add);
        } catch (java.io.IOException ignored) {
        }
    }

    private ObjectNode stepWorkflow(ProjectWorkflowBindingService.Binding binding, long integrationRevision, long revision) {
        ObjectNode workflow = json.createObjectNode();
        workflow.put("id", binding.workflowId());
        workflow.put("name", binding.workflowName());
        workflow.put("skillId", binding.skillId());
        workflow.put("integrationRevision", integrationRevision);
        workflow.put("revision", revision);
        return workflow;
    }

    private ObjectNode stepMetadata(ProjectWorkflowBindingService.Binding binding, long integrationRevision, long revision, String stepId) {
        ObjectNode meta = json.createObjectNode();
        meta.put("workflowId", binding.workflowId());
        meta.put("skillId", binding.skillId());
        meta.put("integrationRevision", integrationRevision);
        meta.put("stepId", stepId);
        meta.put("revision", revision);
        return meta;
    }

    /** 前面步骤重做后，后面的步骤（含旧产物）一律失效，等前面完成后逐条重跑。 */
    void invalidate(ObjectNode step) {
        ObjectNode before = step.deepCopy();
        step.put("state", Status.STALE);
        step.put("message", "前面的步骤被重做，这一步的产物已失效，请等前面完成后重新运行");
        step.remove(List.of("artifacts", "sourceHash", "confirmedAt", "confirmRequestId", "jobState"));
        appendHistory(step, before);
    }

    /** 每一步保留最近几次尝试（快照在真实来源，这里只留状态足迹，最多 {@link SkillWorkflowLedger#HISTORY} 条）。 */
    void appendHistory(ObjectNode step, ObjectNode before) {
        ArrayNode history = step.path("history").isArray() ? (ArrayNode) step.path("history") : step.putArray("history");
        ObjectNode entry = before.deepCopy();
        entry.remove("history");
        history.insert(0, entry);
        while (history.size() > SkillWorkflowLedger.HISTORY) history.remove(history.size() - 1);
    }

    /**
     * 产物登记之后文件被改动：不能继续当作已确认的产物。已完成的步骤同时退回待处理，
     * 防止用户拿着被替换过的文件点「确认并继续」。
     */
    boolean refreshArtifacts(Path root, ObjectNode ledger) {
        boolean changed = false;
        var records = SkillWorkflowLedger.records(ledger.path("steps"));
        for (int i = 0; i < records.size(); i++) {
            var record = records.get(i);
            if (record.artifacts().isEmpty()) continue;
            if (!Set.of(Status.AWAITING_CONFIRMATION, Status.COMPLETED).contains(record.status())) continue;
            if (SkillStepProgressReport.unchanged(root, record.artifacts())) continue;
            ObjectNode node = (ObjectNode) ledger.path("steps").get(i);
            ObjectNode before = node.deepCopy();
            node.put("state", Status.NEEDS_INPUT);
            node.put("message", "登记的产物在这次核对前被改动过，请重新运行这一步");
            appendHistory(node, before);
            for(int later=i+1;later<ledger.path("steps").size();later++){
                ObjectNode following=(ObjectNode)ledger.path("steps").get(later);
                if(!Status.PENDING.equals(following.path("state").asText())&&!Status.RUNNING.equals(following.path("state").asText()))invalidate(following);
            }
            changed = true;
        }
        return changed;
    }

    /** 重做导致失效的步骤仍保留「请等前面完成后重新运行」的说明；完成前面后用户可以直接重跑它们。 */
    boolean settleStale(ObjectNode ledger) {
        return false;
    }

    boolean jobSettled(ObjectNode ledger, ObjectNode step) {
        String jobState = step.path("jobState").asText(null);
        return Set.of("edited", "awaiting_info").contains(jobState);
    }

    SkillWorkflowState state(String projectId, ObjectNode ledger) {
        boolean canRender = !ledger.path("stale").asBoolean();
        String renderReadyReason = null;
        List<SkillWorkflowState.Step> steps = new ArrayList<>();
        String lastSourceHash = null;
        for (var record : SkillWorkflowLedger.records(ledger.path("steps"))) {
            JsonNode node = null;
            for (var candidate : ledger.path("steps")) if (candidate.path("id").asText().equals(record.id())) { node = candidate; break; }
            if (node == null) continue;
            List<String> outputs = new ArrayList<>();
            for (var output : node.path("outputs")) outputs.add(output.asText());
            if (Status.COMPLETED.equals(record.status()) && node.path("sourceHash").isTextual()) lastSourceHash = node.path("sourceHash").asText();
            String skippedReason = node.path("skippedReason").isTextual() ? node.path("skippedReason").asText(null) : null;
            steps.add(new SkillWorkflowState.Step(record.id(), node.path("title").asText(""), node.path("instruction").asText(""),
                    node.path("sourceRef").asText(""), node.path("checkpoint").asBoolean(), List.copyOf(outputs),
                    record.status(), record.requestId(), record.artifacts(), record.message(), skippedReason));
        }
        if (steps.isEmpty() || steps.stream().anyMatch(step -> !Status.COMPLETED.equals(step.status()))) {
            canRender = false;
        } else {
            try {
                Path projectRoot = root(projectId);
                if (!java.nio.file.Files.isRegularFile(projectRoot.resolve(com.fengmotion.server.project.service.ProjectFilmConfig.FILE_NAME))) {
                    canRender = false;
                    renderReadyReason = "所有步骤已完成，但项目尚未生成可渲染的 film.config.json 工程配置；请先补齐平台渲染桥接再出片";
                } else if (lastSourceHash != null && !lastSourceHash.equals(contentHash(projectRoot))) {
                    canRender = false;
                    renderReadyReason = "最后一步完成后工作稿发生过改动，请重跑或确认受影响步骤后再出片";
                }
            } catch (RuntimeException failure) {
                canRender = false;
                renderReadyReason = "无法核对项目工程配置，暂时不能确认是否可出片";
            }
        }
        Long integrationRevision = ledger.path("integrationRevision").isIntegralNumber() ? ledger.path("integrationRevision").asLong() : null;
        return new SkillWorkflowState(projectId, ledger.path("workflowId").asText(null), ledger.path("skillId").asText(null),
                integrationRevision, ledger.path("revision").asLong(), ledger.path("pendingRequestId").asText(null),
                List.copyOf(steps), canRender, steps.size(), renderReadyReason);
    }

    // ------------------------------------------------------------------ 基础

    private Path root(String projectId) {
        return ProjectWorktreeService.root(projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在")));
    }

    /** 工作稿内容 hash：源码指纹 + 项目根 .md 笔记（Agent 的步骤产物常是笔记，指纹不含它们）。 */
    String contentHash(Path root) {
        return SkillStepProgressReport.contentFingerprint(root);
    }

    private long currentVersion(String projectId) {
        var current = scenes.find(projectId).orElse(null);
        if (current != null && !current.present()) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                "scene_corrupt", "当前场景记录损坏，未启动模型，请核对历史版本");
        return current == null ? 0 : current.version();
    }

    private static void validateRun(RunRequest request) {
        if (request == null || request.requestId() == null || request.expectedRevision() == null || request.integrationRevision() == null
                || request.stepId() == null || request.stepId().isBlank() || request.instruction() == null
                || request.instruction().isBlank() || request.instruction().length() > 8000) {
            throw bad("运行步骤需要请求身份、当前修订号、接入修订号、步骤以及这一步的要求");
        }
    }

    private static boolean integerEquals(JsonNode node, Long value) {
        if (node == null || !node.isIntegralNumber()) return value == null;
        return value != null && node.asLong() == value;
    }

    private static ApiException bad(String message) { return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", message); }
    private static ApiException unavailable(String message) { return new ApiException(HttpStatus.CONFLICT, "skill_workflow_unavailable", message); }
    private static ApiException conflict(String code, String message) { return new ApiException(HttpStatus.CONFLICT, code, message); }
    private static ApiException busy() { return new ApiException(HttpStatus.CONFLICT, "project_busy", "项目还有制作或预览在跑，请等这一轮结束后再运行这一步"); }
    private static ApiException revisionConflict() { return conflict("skill_workflow_revision_conflict", "步骤状态已在其他页面更新，请重新读取后再操作"); }
    private static ApiException stale() { return conflict("skill_workflow_stale", "工作流或接入说明已变化，这份步骤进度已失效，请重新应用到项目"); }
    private static ApiException corrupted() { return conflict("skill_workflow_corrupt", "步骤台账已损坏，请核对 .fengmotion/skill-workflow.json"); }

    /** 一次运行的请求身份：同一 requestId 的同一内容重试必须回执，不同内容必须拒绝。 */
    record Identity(String requestId, String bodyHash) {
        static Identity of(RunRequest request, long integrationRevision) {
            String refs = request.references() == null || request.references().isNull() ? "" : request.references().toString();
            String raw = request.requestId().toString() + "|" + integrationRevision + "|" + request.stepId() + "|"
                    + request.instruction().strip() + "|" + request.harness() + "|" + request.model() + "|"
                    + request.reasoningEffort() + "|" + refs;
            return new Identity(request.requestId().toString(), sha256(raw));
        }

        boolean matches(ObjectNode step) {
            return requestId.equals(step.path("requestId").asText(null)) && bodyHash.equals(step.path("requestBodyHash").asText(null));
        }

        void stamp(ObjectNode step) {
            step.put("requestId", requestId);
            step.put("requestBodyHash", bodyHash);
        }

        private static String sha256(String value) {
            try {
                return java.util.HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256")
                        .digest(value.getBytes(java.nio.charset.StandardCharsets.UTF_8)));
            } catch (java.security.NoSuchAlgorithmException missing) {
                throw new IllegalStateException(missing);
            }
        }
    }

    /**
     * 读取一个步骤的受控产物（GET .../artifacts?path=…）。
     *
     * <p>只开放 {@code .fengmotion/skill-workflow-artifacts/} 下的常规文件，不开放其他隐藏目录：
     * 通用产物接口按规则拒绝点目录，这里补一条只读、受限的通道，路径逐级拒绝符号链接，并核对
     * 内容 hash 与台账登记一致（被替换过的文件不返回）。</p>
     */
    public ArtifactContent artifact(String projectId, String stepId, String path) {
        var resolved = artifactFile(projectId, stepId, path);
        try {
            return new ArtifactContent(java.nio.file.Files.readAllBytes(resolved.file()), resolved.path());
        } catch (java.io.IOException failure) {
            throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "产物不存在");
        }
    }

    /** 以路径形式返回受控产物，供 HTTP 层按流式 FileSystemResource 输出，避免百兆视频整块载入 JVM 堆。 */
    public ArtifactFile artifactFile(String projectId, String stepId, String path) {
        return withLedger(projectId, () -> artifactFileLocked(projectId, stepId, path));
    }

    private ArtifactFile artifactFileLocked(String projectId, String stepId, String path) {
        try (var activity = operations.participate(projectId)) {
            Path root = root(projectId);
            ObjectNode ledger = ledgers.read(root);
            if (ledger == null) throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "还没有开始任何步骤");
            var records = SkillWorkflowLedger.records(ledger.path("steps"));
            var record = records.stream().filter(item -> item.id().equals(stepId)).findFirst()
                    .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "步骤不存在"));
            var artifact = record.artifacts().stream().filter(item -> item.path().equals(path)).findFirst()
                    .orElseThrow(() -> conflict("skill_step_artifact_unknown", "这个文件不是这一步登记过的产物"));
            if (!artifact.path().startsWith(SkillStepProgressReport.ARTIFACTS + "/"))
                throw conflict("skill_step_artifact_unknown", "这个文件不在受控产物目录里");
            SkillStepArtifact now = SkillStepProgressReport.measure(root, artifact.path());
            if (now == null || !now.sha256().equals(artifact.sha256()))
                throw conflict("skill_step_artifact_changed", "产物的内容与登记的不一致，已拒绝读取");
            Path file = root.toAbsolutePath().normalize();
            for (Path part : Path.of(artifact.path())) {
                file = file.resolve(part);
                if (java.nio.file.Files.isSymbolicLink(file)) throw conflict("skill_step_artifact_changed", "产物路径不安全");
            }
            if (!java.nio.file.Files.isRegularFile(file, java.nio.file.LinkOption.NOFOLLOW_LINKS)) {
                throw new ApiException(HttpStatus.NOT_FOUND, "not_found", "产物不存在");
            }
            return new ArtifactFile(file, artifact.path());
        }
    }

    /** 受控产物内容（只读）。 */
    public record ArtifactContent(byte[] bytes, String path) { }

    /** 受控产物文件句柄（用于流式传输）。 */
    public record ArtifactFile(Path file, String path) { }
}
