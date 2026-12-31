package com.fengmotion.server.creation.service;

import com.fengmotion.server.creation.store.CreationTaskStore;

import java.util.*;
import java.util.concurrent.*;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.domain.ProjectCreationActivity;
import com.fengmotion.server.project.domain.ShotTimeline;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.harness.domain.HarnessEngine;
import jakarta.annotation.PreDestroy;

/** A durable request owns execution, not the browser connection. */
@Service
@lombok.extern.slf4j.Slf4j
public class CreationJobs implements ProjectCreationActivity {
    private final LocalStateStore documents;
    private final CreationTaskStore tasks;
    private final ProjectCreationService render;
    private final ProjectRepository projects;
    private final CreationSessionAccess sessionAccess;
    private final ObjectMapper json;
    private final ProjectOperationLock operations;
    private final Map<String, ProjectOperationLock.Lease> activities = new ConcurrentHashMap<>();
    private final Map<String, String> active = new ConcurrentHashMap<>();
    private final Map<String, Thread> workers = new ConcurrentHashMap<>();
    private final Map<String, Future<?>> futures = new ConcurrentHashMap<>();
    private final Set<String> cancellations = ConcurrentHashMap.newKeySet();
    private final Map<String, String> activeProjects = new ConcurrentHashMap<>();
    /** 受理顺序（排队位置按它算）与真正开跑的时间；都只是内存句柄，任务结束即删。 */
    private final Map<String, Long> admitted = new ConcurrentHashMap<>();
    private final Map<String, java.time.Instant> started = new ConcurrentHashMap<>();
    private final java.util.concurrent.atomic.AtomicLong admissions = new java.util.concurrent.atomic.AtomicLong();
    /** 弹性多项目并发池（核心 4 / 峰值 8 / 队列 32，空闲 60s 自动回收），仍由 activeProjects 保证同项目串行写。 */
    private final ThreadPoolExecutor executor = createExecutor();

    private static ThreadPoolExecutor createExecutor() {
        ThreadPoolExecutor pool = new ThreadPoolExecutor(
                4, 8, 60, TimeUnit.SECONDS, new ArrayBlockingQueue<>(32),
                new ThreadPoolExecutor.AbortPolicy());
        pool.allowCoreThreadTimeOut(true);
        return pool;
    }
    /* worker 线程在锁外读它判断「是不是后台关闭导致的失败」，必须 volatile */
    private volatile boolean closed;
    /** 后台关闭 / 重启导致这轮中断的统一说法（对话气泡、横幅、任务记录同一句）：如实、白话、给下一步 */
    static final String SHUTDOWN_INTERRUPTED = "后台重启，这次制作中断了，本轮没有出片；工作稿已保留，可以点「重新出片」再来一次。";

    @org.springframework.beans.factory.annotation.Autowired
    public CreationJobs(LocalStateStore documents, CreationTaskStore tasks, ProjectCreationService render,
                        ProjectRepository projects, CreationSessionAccess sessionAccess, ObjectMapper json,
                        ProjectOperationLock operations) {
        this.documents = documents;
        this.tasks = tasks;
        this.render = render;
        this.projects = projects;
        this.sessionAccess = sessionAccess;
        this.json = json;
        this.operations = operations;
    }

    public CreationJobs(LocalStateStore documents, CreationTaskStore tasks, ProjectCreationService render,
                        ProjectRepository projects, CreationSessionAccess sessionAccess, ObjectMapper json) {
        this(documents, tasks, render, projects, sessionAccess, json, new ProjectOperationLock());
    }

    /** 过程叙述（Agent 边做边说的话）。可选注入：单测不传时任务照常，只是不带叙述 */
    private volatile com.fengmotion.server.creation.store.CreationProgressStore progressStore;
    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setProgressStore(com.fengmotion.server.creation.store.CreationProgressStore progressStore) { this.progressStore = progressStore; }

    /** 这一轮的过程叙述：已落盘的优先；Agent 已结束、任务还在渲染时从进程内另存的全文读 */
    private String narrationOf(String id, JsonNode data) {
        String saved = data.path("narration").asText(null);
        if (saved != null && !saved.isBlank()) return saved;
        var store = progressStore;
        return store == null ? null : store.peekFinished(id);
    }
    /**
     * 任务视图。{@code state} 语义不变（accepted / running / cancelling / 终态）；排队与过程画面是附加字段：
     * {@code queued} 已受理、还没有执行线程；{@code queueAhead} 排在它前面、同样还没开跑的任务数；
     * {@code startedAt} 真正开跑的时间（排队时为 null）；{@code progressFrame} 最近一次自检帧的元信息。
     * 不在执行中的任务四项都为 null。
     */
    public record Job(String projectId,String requestId,String sessionId,String userMessageId,String state,String phase,JsonNode result,String error,String createdAt,
                      Boolean queued,Integer queueAhead,String startedAt,CreationProgressFrames.Meta progressFrame,String narration,
                      /* 当前阶段（analyzing / rendering …）开始的时间：阶段切换时任务记录的 updated_at 随之刷新，
                         运行中到收尾前没有别的写入，所以就是本阶段起点。不在执行中为 null。前端渲染计时从这里起算 */
                      String phaseStartedAt,
                      /* RC7（契约 creation：失败原因）：errorCode 区分超时 / 没启动 / 中途出错 / 渲染失败；
                         draftKept=true 表示做到一半的改动已留在工作稿，前端可给「继续」。未失败时都为 null。 */
                      String errorCode,Boolean draftKept,
                      /* 运行中本轮已产出的过程画廊（最新在前，最多 12 张）；非运行或无图时为 null。 */
                      List<CreationProgressFrames.Meta> progressFrames, RequestedSelection selection) {}

    /** 只回显请求里的选择。实际回读值由该轮助手消息的 selection 诊断提供。 */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_EMPTY)
    public record RequestedSelection(String harness, String model, String reasoningEffort, String executionMode,
                                     String permissionMode) {
        public RequestedSelection(String harness, String model, String reasoningEffort, String executionMode) {
            this(harness, model, reasoningEffort, executionMode, null);
        }
        public RequestedSelection(String harness, String model, String reasoningEffort) {
            this(harness, model, reasoningEffort, null);
        }
        static RequestedSelection from(JsonNode request) {
            String id = request.path("harness").asText("").strip();
            if (id.isEmpty()) return null;
            boolean plan = "ask".equals(request.path("outputMode").asText()) || CreateRequest.requestsPlan(request.path("intent").textValue());
            return new RequestedSelection(HarnessEngine.find(id).map(h -> h.id).orElse(id),
                    request.path("model").asText(null), request.path("reasoningEffort").asText(null), request.path("executionMode").asText(null),
                    plan ? "plan" : request.path("permissionMode").textValue());
        }
    }
    public synchronized Job submit(String projectId,CreateRequest request) {
        return submit(projectId, request, false);
    }

    @org.springframework.beans.factory.annotation.Value("${fengmotion.creation.default-permission-mode:full_access}")
    private String defaultPermission = "full_access";

    /**
     * 受理一次作业。
     *
     * @param stepRun true 表示来源技能步骤作业：收尾时把终态交给步骤台账（{@link #skillWorkflows()}），
     *                由服务器按本次作业结果与进度报告登记这一步；请求本身仍是普通只改稿草稿作业。
     */
    public synchronized Job submit(String projectId,CreateRequest incoming, boolean stepRun) {
        var normalized = incoming == null ? null : incoming.withDefaultPermission(defaultPermission);
        final var request = !stepRun && normalized != null && shouldInheritPlan(projectId, normalized)
                ? normalized.inheritPlanOnly() : normalized;
        try (var admission = operations.participate(projectId)) {
        if(request==null||request.requestId()==null||request.requestId().isBlank())throw bad("制作请求缺少身份");
        if (request.skillStepRun() != stepRun) throw bad("步骤请求必须从技能步骤入口提交");
        request.validateOutputMode();
        if(request.filmFormat()!=null&&!ShotTimeline.FORMAT.equals(request.filmFormat()))throw bad("不支持的 filmFormat");
        projects.findById(projectId).orElseThrow(()->new ApiException(HttpStatus.NOT_FOUND,"not_found","项目不存在"));
        sessionAccess.validate(projectId,request.sessionId(),request.userMessageId());
        JsonNode payload=json.valueToTree(request);
        var existing=find(request.requestId());
        if(existing!=null){
            if(!projectId.equals(existing.projectId())||!sameRequest(payload,existing.data().get("request")))throw new ApiException(HttpStatus.CONFLICT,"task_idempotency_conflict","请求身份已用于不同内容");
            return get(projectId,request.requestId());
        }
        var engine = HarnessEngine.find(request.harness());
        if (request.harness() != null && !request.harness().isBlank() && engine.isEmpty()) throw bad("未知引擎");
        if (closed) throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,"creation_unavailable","服务正在关闭");
        if(activeProjects.containsKey(projectId))throw new ApiException(HttpStatus.CONFLICT,"project_busy","项目已有制作任务，请等当前任务完成");
        if(request.draftOnly())render.validateDraftRequest(projectId,request);
        ObjectNode envelope=json.createObjectNode();envelope.set("request",payload);envelope.put("state","accepted");envelope.put("createdAt",java.time.Instant.now().toString());
        documents.put("creation-request",request.requestId(),projectId,0,envelope,false);
        log.info("创作任务 project={} request={} state=accepted", projectId, request.requestId());
        active.put(request.requestId(),projectId);activeProjects.put(projectId,request.requestId());
        activities.put(request.requestId(), operations.participateForeground(projectId));
        admitted.put(request.requestId(), admissions.incrementAndGet());
        try{futures.put(request.requestId(), executor.submit(()->execute(projectId,request,stepRun)));}
        catch(RejectedExecutionException full){admitted.remove(request.requestId());active.remove(request.requestId());activeProjects.remove(projectId,request.requestId());finish(request.requestId(),"failed",null,"制作队列已满，请稍后以新请求重试");releaseActivity(request.requestId());}
        return get(projectId,request.requestId());
        }
    }

    private static boolean sameRequest(JsonNode incoming, JsonNode stored) {
        return stored != null && incoming.equals((left, right) -> {
            if (left.isIntegralNumber() && right.isIntegralNumber()) {
                return left.bigIntegerValue().compareTo(right.bigIntegerValue());
            }
            return left.equals(right) ? 0 : 1;
        }, stored);
    }
    private void execute(String projectId,CreateRequest request){
        execute(projectId, request, false);
    }

    private void execute(String projectId,CreateRequest request,final boolean stepRun){
        // 步骤作业在本线程上跑时带步骤上下文：草稿服务据此校验 skillStep 元数据、注入步骤要求。
        var stepService = stepRun && request.skillStepRef() != null ? skillWorkflows() : null;
        // 上下文由步骤服务按可信台账重建（含步骤定义与已确认前置产物），不从客户端 ref 拼。
        var stepContext = stepService == null ? null
                : stepService.contextForRegisteredRequest(projectId, request.requestId()).orElse(null);
        if (stepService != null && stepContext != null) stepService.withStep(stepContext, () -> { executeBody(projectId, request, stepRun); return null; });
        else executeBody(projectId, request, stepRun);
    }

    private void executeBody(String projectId,CreateRequest request,final boolean stepRun){
        ProjectCreationService.CreateOutcome completed=null;
        try(var cancellation=CreationCancellation.watch(()->cancellations.contains(request.requestId()))){
            boolean gone;
            synchronized(this) {
                gone = !active.containsKey(request.requestId());
                if (!gone) {
                    workers.put(request.requestId(), Thread.currentThread());
                    started.put(request.requestId(), java.time.Instant.now());
                    log.info("创作任务 project={} request={} state=running", projectId, request.requestId());
                }
            }
            if (gone) {
                // 已在别的线程收尾；记账在锁外做（台账锁与 this 不交叉持有）。
                try { if(stepRun) rememberStepOutcome(projectId,request.requestId()); }
                finally { synchronized(this) { releaseActivity(request.requestId()); } }
                return;
            }
            if(cancellations.contains(request.requestId()))throw new InterruptedException("制作已取消");
            /* 技能选择随调用线程带进创作服务（契约 skills.md §3）；草稿请求本身带着 skill 字段。
               没带 skill（= 自动）时不包这一层：线程上本来就没有选择，行为与包了完全一样。 */
            java.util.function.Supplier<ProjectCreationService.CreateOutcome> create = () -> request.filmFormat()==null
                    ? render.createThenRender(projectId,request.intent(),request.references(),request.previewImage(),request.baseVersion(),request.correction(),request.requestId(),request.sessionId(),request.userMessageId(),request.engineSelection())
                    : render.createShotFilm(projectId,request);
            var out=(request.draftOnly() || request.askOnly()) ? render.createDraft(projectId,request)
                    : request.skill()==null ? create.get() : render.withRequestedSkill(request.skill(), create);
            completed=out;
            ObjectNode result=result(out,request,storedScope(request.requestId()));
            // Evidence describes resolved inputs, never claims that the Agent actually used them.
            ObjectNode evidence=json.createObjectNode();evidence.put("requestId",request.requestId());evidence.put("projectId",projectId);evidence.put("sessionId",request.sessionId());evidence.put("userMessageId",request.userMessageId());evidence.put("state",out.state());evidence.put("artifactPath",out.artifactPath());
            evidence.set("requested",request.references());evidence.set("resolved",json.valueToTree(out.resources()));evidence.put("usageVerified",false);evidence.set("workflow",request.workflow());
            if(out.artifactPath()!=null)evidence.put("version",out.version());
            documents.put("resource-evidence",request.requestId(),projectId,0,evidence,false);
            finish(request.requestId(),out.state(),result,null);
        }catch(Exception error){
            Thread.interrupted();
            try {
                if(completed!=null) finish(request.requestId(),completed.state(),result(completed,request,storedScope(request.requestId())),null);
                else if(com.fengmotion.server.project.service.SceneCommitVerifier.uncertain(error)) log.warn("制作版本提交待核实 request={}",request.requestId());
                /* 后台关闭时 close() 也会把在跑的任务放进 cancellations：那不是用户点了停止，
                   记成 interrupted 并如实说是后台重启，不能和「已取消」混成一种说法 */
                else if(closed) finish(request.requestId(),"interrupted",null,SHUTDOWN_INTERRUPTED);
                else {
                    boolean cancelled=cancellations.contains(request.requestId());
                    finish(request.requestId(),cancelled?"cancelled":"failed",null,cancelled?"制作已取消，已写入的工程更改仍保留，请核对后继续。":error.getMessage());
                    if (cancelled) markCancelled(projectId, request.requestId());
                    else markFailure(request.requestId(),error);
                }
            } catch(RuntimeException persistence) { log.error("制作结果收尾失败 request={}",request.requestId(),persistence); }
        }
        finally{
            /* 记账要拿步骤台账锁；它不能发生在 synchronized(this) 内（get 也是 synchronized，会造成锁反转）。
               顺序：先在锁内清内存句柄（除活动租约）→ 锁外记账 → 最后释放本作业的项目活动租约，保证记账期间仍是同一个租约。 */
            synchronized(this) { forget(request.requestId());workers.remove(request.requestId());futures.remove(request.requestId());cancellations.remove(request.requestId());active.remove(request.requestId());activeProjects.remove(projectId,request.requestId());Thread.interrupted(); }
            try { if(stepRun) rememberStepOutcome(projectId,request.requestId()); }
            finally { synchronized(this) { releaseActivity(request.requestId()); } }
        }
    }

    /** 来源技能步骤作业的终态交给步骤台账登记（只认步骤服务预登记的请求；失败不影响作业本身的结果）。 */
    private void rememberStepOutcome(String projectId,String requestId){
        var service=skillWorkflows();
        var document=find(requestId);
        if(service==null||document==null)return;
        try {
            String state=document.data().path("state").asText(null);
            String error=document.data().path("error").asText(null);
            String reply=document.data().path("result").path("reply").asText(null);
            // 暂存的报告与产物在作业收尾前已由草稿作业写进项目受控目录，这里不再需要工作副本路径。
            service.recordJobOutcome(projectId,requestId,state,error!=null?error:reply);
        } catch(RuntimeException failure) { log.warn("步骤作业终态未能登记到台账 request={} {}",requestId,failure.getMessage()); }
    }

    /** 步骤服务（可选注入：测试与旧装配没有它时，步骤作业照常跑，只是不登记台账）。 */
    private org.springframework.beans.factory.ObjectProvider<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService> skillWorkflowProvider;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    public void setSkillWorkflows(org.springframework.beans.factory.ObjectProvider<com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService> provider){this.skillWorkflowProvider=provider;}
    private com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService skillWorkflows(){
        return skillWorkflowProvider==null?null:skillWorkflowProvider.getIfAvailable();
    }

    /** 步骤服务只通过本视图读作业状态，不直接依赖 CreationJobs 实现，避免装配环。 */
    @org.springframework.context.annotation.Bean
    /** 供步骤服务读取作业状态（也可在单测里直接装配）。 */
    public com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.JobViews skillWorkflowJobViews(){
        return new com.fengmotion.server.creation.skillworkflow.service.SkillWorkflowService.JobViews(){
            @Override public String state(String projectId,String requestId){
                try {
                    String state = get(projectId, requestId).state();
                    // finish 先写终态，finally 才释放项目。步骤轮询不能在这期间提前解锁下一次运行。
                    // 只遮蔽仍占用该项目的同一请求，重启补记和普通作业查询仍读持久化结果。
                    if (requestId.equals(activeProjects.get(projectId))
                            && Set.of("edited", "rendered", "awaiting_info", "failed", "cancelled", "interrupted").contains(state)) {
                        return "running";
                    }
                    return state;
                } catch (RuntimeException missing) {
                    return null;
                }
            }
            @Override public String error(String projectId,String requestId){
                try{return get(projectId,requestId).error();}catch(RuntimeException missing){return null;}
            }
            @Override public String reply(String projectId,String requestId){
                try{
                    var doc=find(requestId);
                    if(doc==null||!projectId.equals(doc.projectId()))return null;
                    String text=doc.data().path("result").path("reply").asText(null);
                    return text!=null&&!text.isBlank()?text:null;
                }catch(RuntimeException missing){return null;}
            }
        };
    }

    private ObjectNode result(ProjectCreationService.CreateOutcome out,CreateRequest request) {
        return result(out, request, null);
    }

    /** @param storedScope 受理时保存的原始 scope JSON；有则原样回显，避免 BigDecimal 经对象往返后变成 640.0 / 6.4E+2 影响前端核对。 */
    private ObjectNode result(ProjectCreationService.CreateOutcome out,CreateRequest request,JsonNode storedScope) {
        var media=out.render();ObjectNode result=json.createObjectNode();
        result.put("state",out.state()).put("reply",out.reply()).put("agentMs",out.agentMs()).put("artifactPath",out.artifactPath());
        if(out.version()==null) result.putNull("version"); else result.put("version",out.version());
        result.put("durationInFrames",media==null?0:media.durationInFrames()).put("width",media==null?0:media.width())
                .put("height",media==null?0:media.height()).put("fps",media==null?0:media.fps());
        result.set("resources",json.valueToTree(out.resources()));
        result.put("requestId",request.requestId()).put("userMessageId",request.userMessageId());
        // 原样回显修改范围（契约 §12.2），前端据此核对实际执行的范围。优先用受理时保存的 JSON，与重启恢复分支一致。
        if(storedScope!=null&&storedScope.isObject()) result.set("scope",storedScope.deepCopy());
        else if(request.scope()!=null) result.set("scope",json.valueToTree(request.scope()));
        // 需求核对（契约 frontend-cross-module.md §15）：只在这一轮做过核对时出现；自检次数读不到（-1）时不输出。
        if(out.checks()!=null) result.set("checks",json.valueToTree(out.checks()));
        if(out.stillsUsed()>=0) result.put("stillsUsed",out.stillsUsed());
        /* 方向样张（契约 skills.md §5）：只在这一轮真的做了样张时带上；图片由前端按
           GET /projects/{pid}/creation-jobs/{requestId}/sketches/{id} 读取（不回传路径，避免把文件位置交给客户端）。 */
        if(!out.sketches().isEmpty()) result.set("sketches",json.valueToTree(out.sketches()));
        /* 本轮实际按哪个技能做（契约 skills.md §4）：前端显示「本轮按『xxx』技能制作」；没用技能不输出。 */
        if(out.skill()!=null) result.set("skill",json.valueToTree(out.skill()));
        /* 服务端已原子落库的权威助手消息 ID，供前端直接展示并免去重复 POST 补写。 */
        if(out.assistantMessageId()!=null && !out.assistantMessageId().isBlank()) result.put("assistantMessageId", out.assistantMessageId());
        return result;
    }
    private void finish(String id,String state,JsonNode result,String error){
        var before=find(id);if(before==null)return;ObjectNode value=before.data().deepCopy();value.put("state",state);value.set("result",result);value.put("error",error);
        /* 过程叙述随终态一起落盘：刷新、重启后对话里仍能展开「制作过程」 */
        var store=progressStore;
        if(store!=null){String narration=store.takeFinished(id);if(narration!=null&&!narration.isBlank())value.put("narration",narration);}
        documents.put("creation-request",id,before.projectId(),before.revision(),value,false);
        log.info("创作任务 project={} request={} state={}", before.projectId(), id, state);
    }
    /** 上一轮因只读规划停在 awaiting_info 时，本轮表单回答自动继承只读 plan，不提前切入写工程。 */
    private boolean shouldInheritPlan(String projectId, CreateRequest request) {
        if (request.askOnly() || request.sessionId() == null || request.sessionId().isBlank()) return false;
        String intent = request.intent();
        if (intent == null || !intent.strip().toLowerCase(java.util.Locale.ROOT).startsWith("[form answers")) return false;
        return documents.list("creation-request", projectId, 10).stream()
                .filter(doc -> !Objects.equals(doc.id(), request.requestId()))
                .filter(doc -> Objects.equals(doc.data().path("request").path("sessionId").asText(null), request.sessionId()))
                .max(java.util.Comparator.comparing(doc -> doc.data().path("createdAt").asText(doc.updatedAt())))
                .map(doc -> {
                    if (!"awaiting_info".equals(doc.data().path("state").asText(null))) return false;
                    var prev = doc.data().path("request");
                    return "ask".equals(prev.path("outputMode").asText(null))
                            || "plan".equals(prev.path("permissionMode").asText(null))
                            || CreateRequest.requestsPlan(prev.path("intent").asText(null));
                })
                .orElse(false);
    }

    /** 主动取消时标记 errorCode=cancelled，并在项目已有源码/素材文件时标记 draftKept=true 供前端提供「继续这一轮」。 */
    private void markCancelled(String projectId, String id) {
        var before = find(id);
        if (before == null) return;
        ObjectNode value = before.data().deepCopy();
        value.put("errorCode", "cancelled");
        boolean kept = hasDraftFiles(projectId);
        if (kept) value.put("draftKept", true);
        documents.put("creation-request", id, before.projectId(), before.revision(), value, false);
    }

    private boolean hasDraftFiles(String projectId) {
        var project = projects.findById(projectId).orElse(null);
        if (project == null || project.rootPath() == null || project.rootPath().isBlank()) return false;
        java.nio.file.Path root = java.nio.file.Path.of(project.rootPath());
        for (String dirName : List.of("src", "public")) {
            java.nio.file.Path dir = root.resolve(dirName);
            if (!java.nio.file.Files.isDirectory(dir, java.nio.file.LinkOption.NOFOLLOW_LINKS)) continue;
            try (var stream = java.nio.file.Files.list(dir)) {
                if (stream.findAny().isPresent()) return true;
            } catch (java.io.IOException ignored) { }
        }
        return false;
    }

    /** 失败原因与是否留了工作稿（RC7）：只有 ApiException 带错误码。 */
    private void markFailure(String id,Exception error){
        if(!(error instanceof ApiException api))return;
        var before=find(id);if(before==null)return;ObjectNode value=before.data().deepCopy();
        value.put("errorCode",api.getCode());
        Object kept=api.getDetails().get("draftKept");
        if(kept instanceof Boolean flag)value.put("draftKept",flag);
        documents.put("creation-request",id,before.projectId(),before.revision(),value,false);
    }
    private LocalStateStore.Document find(String id){return documents.find("creation-request",id).orElse(null);}
    /** 受理时保存的原始 scope JSON；旧记录或没带范围时为 MissingNode。 */
    private JsonNode storedScope(String id){var doc=find(id);return doc==null?com.fasterxml.jackson.databind.node.MissingNode.getInstance():doc.data().path("request").path("scope");}
    public synchronized Job get(String projectId,String id){
        try(var activity=operations.participate(projectId)) { return getActive(projectId,id); }
    }
    private Job getActive(String projectId,String id){
        var doc=find(id);if(doc==null||!Objects.equals(projectId,doc.projectId()))throw new ApiException(HttpStatus.NOT_FOUND,"not_found","制作请求不存在");
        var req=doc.data().path("request");var task=tasks.findByRequestId(id).orElse(null);String state=doc.data().path("state").asText();
        if(!active.containsKey(id) && !Set.of("edited","rendered","awaiting_info").contains(state) && !"draft".equals(req.path("outputMode").asText())) {
            var recovered=render.recoverRenderResult(projectId,id);
            if(recovered.isPresent()) {
                finish(id,recovered.get().state(),result(recovered.get(),json.convertValue(req,CreateRequest.class),req.path("scope")),null);
                return getActive(projectId,id);
            }
        }
        if(active.containsKey(id)&&!Set.of("edited","rendered","awaiting_info","failed","cancelled").contains(state))state=cancellations.contains(id)?"cancelling":task==null?"accepted":"running";
        else if("accepted".equals(state)||"running".equals(state)){
            if(task!=null&&Set.of("edited","rendered","awaiting_info").contains(task.status())){
                ObjectNode recovered=json.createObjectNode();recovered.put("state",task.status());recovered.put("reply",task.reply());recovered.put("artifactPath",task.artifactPath());if(task.version()!=null)recovered.put("version",task.version());recovered.put("agentMs",0);recovered.put("width",0);recovered.put("height",0);recovered.put("fps",0);recovered.put("durationInFrames",0);recovered.put("requestId",id);recovered.put("userMessageId",task.userMessageId());if(req.hasNonNull("scope"))recovered.set("scope",req.get("scope"));
                finish(id,task.status(),recovered,null);return get(projectId,id);
            }
            state="interrupted";
            try { finish(id, "interrupted", null, SHUTDOWN_INTERRUPTED); }
            catch (RuntimeException ignored) { }
        }
        boolean live=active.containsKey(id)&&Set.of("accepted","running","cancelling").contains(state);
        Boolean queued=live?waiting(id):null;
        Integer ahead=Boolean.TRUE.equals(queued)?queueAhead(id):null;
        var began=live?started.get(id):null;
        var frameSnapshot=live&&!Boolean.TRUE.equals(queued)?CreationProgressFrames.snapshot(id):CreationProgressFrames.Snapshot.EMPTY;
        var frame=frameSnapshot.latest();
        var frames=frameSnapshot.recent();
        return new Job(projectId,id,req.path("sessionId").asText(null),req.path("userMessageId").asText(null),state,task==null?state:task.phase(),doc.data().get("result"),state.equals("interrupted")?SHUTDOWN_INTERRUPTED:doc.data().path("error").asText(null),doc.data().path("createdAt").asText(doc.updatedAt()),
                queued,ahead,began==null?null:began.toString(),frame,narrationOf(id,doc.data()),
                live&&task!=null&&!Boolean.TRUE.equals(queued)&&task.updatedAt()!=null?task.updatedAt().toString():null,
                doc.data().path("errorCode").asText(null),
                doc.data().path("draftKept").isBoolean()?Boolean.valueOf(doc.data().path("draftKept").booleanValue()):null,
                frames.isEmpty()?null:frames, RequestedSelection.from(req));
    }
    public JsonNode evidence(String projectId,String id){
        get(projectId,id);
        return documents.find("resource-evidence",id).filter(d->projectId.equals(d.projectId())).map(LocalStateStore.Document::data).orElse(json.createObjectNode().put("usageVerified",false).put("state","pending"));
    }
    /** 项目是否有已受理、尚未结束的制作请求（含排队中、尚未拿到项目锁的）。 */
    public boolean hasActive(String projectId){return activeProjects.containsKey(projectId);}
    public void requireProject(String projectId) {
        projects.findById(projectId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
    }

    public List<Job> list(String projectId) {
        try (var activity = operations.participate(projectId)) {
            requireProject(projectId);
            return documents.list("creation-request", projectId, 200).stream().map(document -> get(projectId, document.id())).toList();
        }
    }
    public synchronized Job cancel(String projectId,String id) {
        var job=get(projectId,id);
        if(!active.containsKey(id))return job;
        cancellations.add(id);
        var worker=workers.get(id);
        if(worker!=null){
            com.fengmotion.server.harness.client.ActiveProcessRegistry.cancel(id);
            worker.interrupt();
        }
        else {
            finish(id,"cancelled",null,"排队制作已取消，尚未修改工程");
            forget(id);
            var future = futures.remove(id);
            if (future != null) {
                future.cancel(false);
                if (future instanceof Runnable queued) executor.remove(queued);
            }
            active.remove(id);
            activeProjects.remove(projectId,id);
            cancellations.remove(id);
            releaseActivity(id);
        }
        return get(projectId,id);
    }
    private ApiException bad(String message){return new ApiException(HttpStatus.BAD_REQUEST,"validation_error",message);}
    /** 任务结束（完成、失败、取消、关闭）：排队句柄与过程画面一并丢弃，之后过程画面一律「不存在」。 */
    private void forget(String id) {
        admitted.remove(id);
        started.remove(id);
        CreationProgressFrames.clear(id);
    }
    /** 已受理、还没有执行线程的任务。 */
    private boolean waiting(String id) { return active.containsKey(id) && !workers.containsKey(id) && !cancellations.contains(id); }
    /** 排在它前面、同样还没开跑的任务数（全局线程池，跨项目一起排）。 */
    int queueAhead(String id) {
        Long mine = admitted.get(id);
        if (mine == null) return 0;
        int ahead = 0;
        for (var entry : admitted.entrySet()) {
            if (entry.getValue() < mine && waiting(entry.getKey())) ahead++;
        }
        return ahead;
    }
    /**
     * 这一轮的一张方向样张（兼容旧调用方）。
     */
    public Optional<byte[]> sketchImage(String projectId, String id, String sketchId) {
        return sketchImageData(projectId, id, sketchId).map(SketchCollector.ImageData::bytes);
    }

    /**
     * 这一轮的一张方向样张及真实 MIME（PNG / JPEG / WebP）。先校验任务属于该项目，再按「任务 + 样张 id」读，不接受路径。
     * 任务结束后照样可读（样张存在项目 .fengmotion/sketches 下，不随工作副本删除）。
     */
    public Optional<SketchCollector.ImageData> sketchImageData(String projectId, String id, String sketchId) {
        get(projectId, id);
        var project = projects.findById(projectId).orElse(null);
        if (project == null || project.rootPath() == null || project.rootPath().isBlank()) return Optional.empty();
        return SketchCollector.readImage(java.nio.file.Path.of(project.rootPath()).toAbsolutePath().normalize(), id, sketchId);
    }
    /**
     * 运行中插话：把用户的一句话直接插进正在执行的引擎回合（steerTurn）。
     *
     * @return true 已送达引擎；false 本轮不在执行中（排队中 / 已结束），调用方应改为排队发送
     */
    public boolean steer(String projectId, String id, String text) {
        get(projectId, id);
        if (text == null || text.isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "插话内容不能为空");
        if (text.length() > 4000) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "插话内容过长");
        // 不把规划请求插入已经拿到写权限的进程。调用方收到 false 后按新回合排队。
        if (CreateRequest.requestsPlan(text)) return false;
        if (!active.containsKey(id) || !workers.containsKey(id) || cancellations.contains(id)) return false;
        try {
            return com.fengmotion.server.harness.client.ActiveSteering.steer(id, text);
        } catch (java.io.IOException refused) {
            log.info("运行中插话未送达：request={} reason={}", id, refused.getMessage());
            return false;
        }
    }

    /** 最近一帧过程画面（只在任务执行中给出；结束后一律不存在）。 */
    public Optional<CreationProgressFrames.Frame> progressFrame(String projectId, String id) {
        return progressFrame(projectId, id, null);
    }
    /** 指定或最新过程画面（只在任务执行中给出；key 仅限内存白名单标识，不接受路径）。 */
    public Optional<CreationProgressFrames.Frame> progressFrame(String projectId, String id, String frameKey) {
        get(projectId, id);
        if (!active.containsKey(id)) return Optional.empty();
        return CreationProgressFrames.frame(id, frameKey);
    }
    private void releaseActivity(String id) {
        var activity = activities.remove(id);
        if (activity != null) activity.close();
    }

    @PreDestroy public void close(){
        synchronized(this) {
        closed = true;
        for (var entry : List.copyOf(active.entrySet())) {
            cancellations.add(entry.getKey());
            com.fengmotion.server.harness.client.ActiveProcessRegistry.cancel(entry.getKey());
            if (!workers.containsKey(entry.getKey())) {
                try { finish(entry.getKey(), "interrupted", null, SHUTDOWN_INTERRUPTED); }
                catch (RuntimeException failure) { log.error("制作关闭状态保存失败 request={}", entry.getKey(), failure); }
                finally {
                    forget(entry.getKey());
                    active.remove(entry.getKey());
                    activeProjects.remove(entry.getValue(), entry.getKey());
                    releaseActivity(entry.getKey());
                    futures.remove(entry.getKey());
                }
            }
        }
        executor.shutdownNow();
        }
        try { executor.awaitTermination(5,TimeUnit.SECONDS); }
        catch(InterruptedException interrupted) { Thread.currentThread().interrupt(); }
    }
}
