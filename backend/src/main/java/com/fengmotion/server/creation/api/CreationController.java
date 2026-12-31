package com.fengmotion.server.creation.api;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.service.CreationJobs;
import com.fengmotion.server.creation.service.ProjectCreationService;
import com.fengmotion.server.creation.store.CreationProgressStore;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.store.CreationStateStore;
import com.fengmotion.server.workflow.service.WorkflowProjectService;

import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/projects/{projectId}")
@RequiredArgsConstructor
public class CreationController {
    private final WorkflowProjectService service;
    private final ProjectCreationService projectRender;
    private final ProjectFilmConfig filmConfig;
    private final CreationJobs jobs;
    private final CreationTaskStore creationTasks;
    private final CreationProgressStore creationProgress;

    @org.springframework.beans.factory.annotation.Value("${fengmotion.creation.default-permission-mode:full_access}")
    private String defaultPermission = "full_access";

    @PostMapping("/creation-jobs/{requestId}/approvals/{approvalId}")
    @org.springframework.web.bind.annotation.ResponseStatus(HttpStatus.NO_CONTENT)
    public void approve(@PathVariable String projectId, @PathVariable String requestId, @PathVariable String approvalId,
                        @RequestBody com.fengmotion.server.harness.client.ApprovalHandler.Decision decision) {
        creationProgress.decide(projectId, requestId, approvalId, decision);
    }

    @GetMapping({"/workflow/creation-progress", "/creation-progress"})
    public CreationProgressStore.Snapshot creationProgress(
            @PathVariable String projectId, @RequestParam String sessionId) {
        var progress = creationProgress.get(projectId, sessionId);
        if (progress == null) jobs.requireProject(projectId);
        return progress == null ? new CreationProgressStore.Snapshot(null, "") : progress;
    }

    /**
     * 创作与多步技能工作流的实时进度 SSE 流：毫秒级推送思考增量、正文增量与工具调用状态，
     * 消除 2 秒轮询导致的阶梯跳变；断线时前端仍可退回 GET /creation-progress 兜底。
     */
    @GetMapping(value = {"/workflow/creation-progress/stream", "/creation-progress/stream"}, produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter creationProgressStream(
            @PathVariable String projectId,
            @RequestParam String sessionId,
            @org.springframework.web.bind.annotation.RequestHeader(value = "Last-Event-ID", required = false) String lastEventId) {
        jobs.requireProject(projectId);
        SseEmitter emitter = new SseEmitter(30L * 60L * 1000L);
        AtomicBoolean closed = new AtomicBoolean(false);
        final AutoCloseable[] subHolder = new AutoCloseable[1];
        final Thread[] senderHolder = new Thread[1];
        // 有界异步派发队列：慢客户端/网络阻塞不会卡死底层 Agent 事件读取线程
        var queue = new java.util.concurrent.LinkedBlockingQueue<CreationProgressStore.StreamEvent>(512);
        Runnable cleanup = () -> {
            if (!closed.compareAndSet(false, true)) return;
            AutoCloseable sub = subHolder[0];
            if (sub != null) {
                try { sub.close(); } catch (Exception ignored) { }
            }
            queue.clear();
            Thread worker = senderHolder[0];
            if (worker != null && worker != Thread.currentThread()) {
                worker.interrupt();
            }
        };
        emitter.onCompletion(cleanup);
        emitter.onTimeout(() -> { cleanup.run(); try { emitter.complete(); } catch (RuntimeException ignored) { } });
        emitter.onError(ignored -> cleanup.run());
        subHolder[0] = creationProgress.subscribe(projectId, sessionId, lastEventId, event -> {
            if (closed.get()) return;
            if (!queue.offer(event)) {
                // 队列满时优先丢弃旧增量保留终态 done/snapshot，避免背压阻塞 Agent 线程
                if ("done".equals(event.type()) || "snapshot".equals(event.type())) {
                    queue.poll();
                    queue.offer(event);
                }
            }
        });
        senderHolder[0] = Thread.ofVirtual().name("creation-sse-sender").start(() -> {
            try {
                // 让控制器线程先返回 SseEmitter 并完成 Servlet startAsync()，避免初始化竞态触发 Cannot start async: [ERROR]
                Thread.sleep(15);
                while (!closed.get()) {
                    CreationProgressStore.StreamEvent event = queue.poll(15, java.util.concurrent.TimeUnit.SECONDS);
                    if (closed.get()) break;
                    if (event == null) {
                        emitter.send(SseEmitter.event().comment("heartbeat"));
                        continue;
                    }
                    var builder = SseEmitter.event().name(event.type()).data(event);
                    if (event.eventId() != null) builder.id(event.eventId());
                    emitter.send(builder);
                    if ("done".equals(event.type())) {
                        cleanup.run();
                        try { emitter.complete(); } catch (RuntimeException ignored) { }
                        break;
                    }
                }
            } catch (IOException | IllegalStateException broken) {
                cleanup.run();
                if (broken instanceof IOException) {
                    try { emitter.complete(); } catch (RuntimeException ignored) { }
                }
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                cleanup.run();
            }
        });
        return emitter;
    }

    /**
     * 让 agent 改工程并渲染出新版本。
     *
     * <p>一步完成「用户提要求 → AI 改画面 → 看到新片子」。
     * 这是创作链的主入口：agent 读原文与纠正改源码，后端负责渲染与登记版本。</p>
     *
     * @param projectId 项目 ID
     * @param request   可选的本轮意图
     * @return 结果
     */
    @GetMapping("/workflow/creation")
    public CreationStateStore.State creation(
            @PathVariable String projectId,
            @RequestParam(required = false) String requestId) {
        var state = projectRender.creationState(projectId);
        if (requestId != null && !requestId.isBlank()) {
            if (state != null && requestId.equals(state.requestId())) {
                /* 主路径也补上 userMessageId：状态文件里没有这个字段，
                   但任务表有 —— 刷新恢复要靠它把结论挂回正确的消息。 */
                return withUserMessageId(state, requestId);
            }
            var task = creationTasks.findByRequestId(requestId);
            if (task.isPresent()) {
                var t = task.get();
                if (!projectId.equals(t.projectId())) {
                    throw new ResponseStatusException(HttpStatus.NOT_FOUND, "创作任务不属于该项目: " + requestId);
                }
                return new CreationStateStore.State(
                        t.status(), t.intent(), t.reply(), null, t.artifactPath(),
                        t.version(), t.errorMessage(), t.updatedAt().toString(),
                        t.requestId(), t.phase(), t.sessionSaved(), t.userMessageId(), t.sessionId()
                );
            }
            try {
                var job=jobs.get(projectId,requestId);
                String phase=job.phase();String status="accepted".equals(job.state())?"running":job.state();
                var result=job.result();
                return new CreationStateStore.State(status,null,result==null?null:result.path("reply").asText(null),null,result==null?null:result.path("artifactPath").asText(null),result==null||!result.hasNonNull("version")?null:result.path("version").asLong(),job.error(),java.time.Instant.now().toString(),requestId,phase,null,job.userMessageId(),job.sessionId());
            } catch(com.fengmotion.server.common.ApiException e) {
                throw new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到指定创作任务");
            }
        }
        /* 无 requestId 参数：返回最近一次状态，同样补 userMessageId */
        return state == null ? null : withUserMessageId(state, state.requestId());
    }

    /**
     * 按 <strong>项目 + 会话</strong> 列出该会话真实发生过的创作轮次。
     *
     * <p>刷新恢复不能只读「项目最近一次状态」：那个查询不带会话，
     * 最近一次任务可能属于会话 B，却被写进当时打开的会话 A 的作用域。
     * 恢复必须按会话查、并且带着任务自己的 <code>sessionId</code> 回来，
     * 由前端核对「项目、会话、消息」三者都对得上才写。</p>
     *
     * <p>只返回能确定归属的记录：<code>user_message_id</code> 为空的旧任务
     * 一律不返回 —— 没有身份就没有归属，前端也就该降级不显示。</p>
     *
     * @param projectId 项目 ID
     * @param sessionId 会话 ID
     * @return 该会话的创作轮次（按时间正序，便于逐条回填）
     */
    @GetMapping("/workflow/creation-rounds")
    public List<CreationRoundDto> creationRounds(@PathVariable String projectId,
                                                 @RequestParam String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "缺少会话 ID");
        }
        return creationTasks.findByProjectAndSession(projectId, sessionId).stream()
                .filter(t -> t.userMessageId() != null && !t.userMessageId().isBlank())
                .map(t -> new CreationRoundDto(t.requestId(), t.projectId(), t.sessionId(),
                        t.userMessageId(), t.status(), t.reply(), t.version(),
                        t.errorMessage(), t.createdAt().toString(), t.updatedAt().toString()))
                .toList();
    }

    /**
     * 一条创作轮次。
     *
     * @param requestId     创作请求 ID
     * @param projectId     所属项目 —— 前端要与当前项目核对
     * @param sessionId     所属会话 —— 前端要与当前会话核对，绝不拿当前界面会话顶替
     * @param userMessageId 触发这一轮的用户消息 ID —— 唯一可靠的归属依据
     * @param status        轮次状态（rendered / awaiting_info / failed ...）
     * @param reply         agent 说明
     * @param version       产出版本；未渲染为 null
     * @param error         失败原因
     * @param createdAt     创建时间
     * @param updatedAt     更新时间
     */
    public record CreationRoundDto(String requestId, String projectId, String sessionId,
                                   String userMessageId, String status, String reply,
                                   Long version, String error, String createdAt, String updatedAt) {
    }

    /**
     * 给状态快照补上触发它的用户消息 ID。
     *
     * <p>状态文件（creation.json）不记这个字段，但任务表记了。
     * 刷新后前端需要它把「本轮未改动工程」挂回正确的消息 ——
     * 没有就只能降级不显示。查不到就原样返回（不猜）。</p>
     */
    private CreationStateStore.State withUserMessageId(
            CreationStateStore.State state, String requestId) {
        if (state == null || state.userMessageId() != null) return state;
        if (requestId == null || requestId.isBlank()) return state;
        return creationTasks.findByRequestId(requestId)
                .map(t -> new CreationStateStore.State(
                        state.state(), state.intent(), state.reply(), state.references(),
                        state.artifactPath(), state.version(), state.error(), state.updatedAt(),
                        state.requestId(), state.phase(), state.sessionSaved(), t.userMessageId(), t.sessionId()))
                .orElse(state);
    }

    @GetMapping("/workflow/unsaved-replies")
    public List<UnsavedReplyDto> unsavedReplies(
            @PathVariable String projectId,
            @RequestParam(required = false) String sessionId) {
        return creationTasks.findUnsavedByProjectId(projectId, sessionId).stream()
                .map(t -> new UnsavedReplyDto(t.requestId(), t.sessionId(), t.userMessageId(), t.reply(), t.createdAt().toString()))
                .toList();
    }

    public record UnsavedReplyDto(String requestId, String sessionId, String userMessageId, String reply, String createdAt) {}

    @PostMapping("/workflow/creation/{requestId}/sync-reply")
    public Map<String, Object> syncReplyToSession(
            @PathVariable String projectId,
            @PathVariable String requestId) {
        var taskOpt = creationTasks.findByRequestId(requestId);
        if(taskOpt.isEmpty())throw new ResponseStatusException(HttpStatus.NOT_FOUND,"未找到指定创作任务");
        var task = taskOpt.get();
        if (!projectId.equals(task.projectId())) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "创作任务不属于该项目: " + requestId);
        }
        if (task.sessionId() == null || task.sessionId().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "该创作任务未关联会话");
        }
        boolean ok = projectRender.syncTaskReplyToSession(task);
        return Map.of("success", ok, "sessionSaved", ok);
    }

    @PostMapping("/workflow/create")
    public CreateResponse create(@PathVariable String projectId,
                                 @RequestBody(required = false) CreateRequest request) {
        if (request != null && Boolean.TRUE.equals(request.botDispatch())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "Bot 派遣须通过异步 creation-jobs 提交");
        }
        if (request != null && request.filmFormat() != null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "filmFormat 请通过异步 creation-jobs 提交");
        }
        String intent = request == null ? null : request.intent();
        var references = request == null ? null : request.references();
        if (request != null) {
            request = request.withDefaultPermission(defaultPermission);
            request.validateOutputMode();
        }
        var outcome = request != null && (request.draftOnly() || request.askOnly()) ? projectRender.createDraft(projectId, request) : projectRender.createThenRender(
                projectId, intent, references,
                request == null ? null : request.previewImage(),
                request == null ? null : request.baseVersion(),
                request == null ? null : request.correction(),
                request == null ? null : request.requestId(),
                request == null ? null : request.sessionId(),
                request == null ? null : request.userMessageId(),
                request == null ? null : request.engineSelection()
        );
        /* 未渲染时没有 render 结果，尺寸/帧数一律给 0，而不是编一个默认规格 ——
           前端看 state 就知道该显示「等待补充信息」还是播放器。 */
        var render = outcome.render();
        return new CreateResponse(outcome.state(), outcome.reply(), outcome.agentMs(),
                outcome.artifactPath(), outcome.version(),
                render == null ? 0 : render.durationInFrames(),
                render == null ? 0 : render.width(),
                render == null ? 0 : render.height(),
                render == null ? 0 : render.fps(),
                outcome.resources().stream()
                        .map(r -> new UsedResource(r.kind(), r.id(), r.label(), r.usage(),
                                r.path(), r.startMs(), r.endMs()))
                        .toList(),
                /* 回显本次请求身份：前端据此把结果挂到「实际发起修改的那条消息」上，
                   而不是靠「最后一条 AI 回复」推断归属。 */
                request == null ? null : request.requestId(),
                request == null ? null : request.userMessageId());
    }

    @GetMapping("/workflow/preview-image-capability")
    public java.util.Map<String, Boolean> previewImageCapability() {
        return java.util.Map.of("supported", true, "baseVersionCheck", true, "atomicCorrection", true, "correctionRetryId", true);
    }

    /**
     * 这次创作实际用到的资源。
     *
     * <p>返回它是为了让界面与日志能核对「用户选的资源有没有真的传下去」——
     * 消息里保存了引用不等于 agent 用上了，必须能看到解析结果。</p>
     *
     * @param kind    类型
     * @param id      资源 ID
     * @param label   名称
     * @param usage   用途
     * @param path    文件路径（素材）
     * @param startMs 起始毫秒（参考片）
     * @param endMs   结束毫秒（参考片）
     */
    public record UsedResource(String kind, String id, String label, String usage,
                               String path, Long startMs, Long endMs) {
    }

    /**
     * 创作结果。
     *
     * @param state            {@code rendered} 有新片；{@code awaiting_info} agent 只提问未改工程
     * @param reply            agent 说明
     * @param agentMs          agent 耗时
     * @param artifactPath     产物路径；未渲染时为 null
     * @param version          版本号；未渲染时为 null
     * @param durationInFrames 时长帧数；未渲染时为 0
     * @param width            宽；未渲染时为 0
     * @param height           高；未渲染时为 0
     * @param fps              帧率；未渲染时为 0
     * @param resources        本轮用到的三库资源
     * @param requestId        本次创作请求 ID（前端据此核对结果归属）
     * @param userMessageId    触发本次创作的用户消息 ID。
     *                         <p>「未改动工程」这类结论必须能挂到**具体某条消息**上，
     *                         而不是靠「最后一条 AI 回复」推断 —— 否则会把上一轮的结果
     *                         贴到错误的轮次上。前端拿它做归属校验。</p>
     */
    public record CreateResponse(String state, String reply, long agentMs, String artifactPath,
                                 Long version, int durationInFrames,
                                 int width, int height, double fps,
                                 List<UsedResource> resources,
                                 String requestId, String userMessageId) {
    }

    /**
     * 读取项目工程配置。
     *
     * <p>没有配置时返回 {@code ready=false} 而不是 404：
     * 「项目还没有工程」是创作过程的正常阶段，不是错误。</p>
     *
     * @param projectId 项目 ID
     * @return 配置状态
     */
    @GetMapping("/workflow/film")
    public FilmResponse film(@PathVariable String projectId) {
        var state = service.state(projectId);
        var root = java.nio.file.Path.of(state.directory());
        var config = filmConfig.tryRead(root);
        List<String> files;
        try {
            files = projectRender.sourceFiles(projectId);
        } catch (ApiException unavailable) {
            if (config.isPresent() || !"source_unreadable".equals(unavailable.getCode())) throw unavailable;
            files = List.of();
        }
        var latest = latestSource(root, files);
        if (config.isEmpty()) return new FilmResponse(projectId, false, null, null, null, latest);
        var c = config.get();
        return new FilmResponse(projectId, true, c.entry(), c.compositionId(), files, latest);
    }

    public record SourceChange(String file, java.time.Instant updatedAt) {}

    static SourceChange latestSource(java.nio.file.Path root, List<String> files) {
        SourceChange latest = null;
        for (String file : files) {
            if (file.startsWith("public/") || !file.matches(".*[.](tsx?|jsx?|mjs|css|json)$")) continue;
            try {
                var at = java.nio.file.Files.getLastModifiedTime(root.resolve(file),
                        java.nio.file.LinkOption.NOFOLLOW_LINKS).toInstant();
                if (latest == null || at.isAfter(latest.updatedAt())) latest = new SourceChange(file, at);
            } catch (IOException changed) {
                // 工作稿可能正被替换，下一轮再读。
            }
        }
        return latest;
    }

    /**
     * 项目工程配置状态。
     *
     * @param projectId     项目 ID
     * @param ready         是否已有可渲染的工程
     * @param entry         入口文件
     * @param compositionId composition ID
     * @param sourceFiles   参与渲染的源码文件
     */
    public record FilmResponse(String projectId, boolean ready, String entry,
                               String compositionId, List<String> sourceFiles, SourceChange latestSource) {
    }

}
