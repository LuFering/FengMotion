package com.fengmotion.server.chat.service;

import java.io.IOException;
import java.io.PrintWriter;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.chat.domain.ChatMessage;
import com.fengmotion.server.chat.domain.ChatSession;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.client.DshLauncher;
import com.fengmotion.server.harness.client.DshNarration;
import com.fengmotion.server.harness.client.DshProcess;
import com.fengmotion.server.harness.client.DshSdkSession;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.service.HarnessService;

@Service
public class ChatStreamService {

    private static final org.slf4j.Logger LOG =
            org.slf4j.LoggerFactory.getLogger(ChatStreamService.class);

    private final HarnessService harness;
    private final com.fengmotion.server.harness.client.NativeHarnesses nativeHarnesses;
    private final com.fengmotion.server.upload.service.UploadService uploads;
    private final com.fengmotion.server.project.store.ProjectRepository projects;
    private final HarnessProperties properties;
    private final DshLauncher launcher;
    private final ChatSessionRepository sessions;
    private final ChatMessageRepository messages;
    private final ChatReplyStore replyStore;
    private final ChatSseWriter sse;
    private final ObjectMapper json;
    private final com.fengmotion.server.project.service.ProjectOperationLock operations;

    private final com.fengmotion.server.creation.service.ChatTurnRender turnRender;

    private final ThreadLocal<Runnable> currentFlush = new ThreadLocal<>();
    private final ThreadLocal<com.fengmotion.server.project.service.SourceEditSession> sourceEdit = new ThreadLocal<>();
    /** 这一轮是「只提问」（契约 §12.1）：照常在一次性副本里跑，结束后不写回、不出片。 */
    private final ThreadLocal<Boolean> askTurn = new ThreadLocal<>();

    private boolean asking() { return Boolean.TRUE.equals(askTurn.get()); }

    /** 只提问轮次的出片结论：没有改工程，不出片。 */
    static final String ASK_SKIPPED_MESSAGE = "只提问，未修改工程";

    static final String ASK_INSTRUCTION = "\n本轮用户选择了「只提问」：只回答问题，不要修改、创建或删除任何文件，也不要渲染或出片。"
            + "需要时可以读取工程文件来回答；这一轮的任何写入都不会保存到工程。这些安排属于内部流程，不要在给用户的回复里提。";

    private com.fengmotion.server.project.service.SourceEditSession openSourceEdit(String sessionId) {
        var session = sessions.findById(sessionId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));
        var root = projectRootFor(session);
        if (root == null || !java.nio.file.Files.isDirectory(root)) return null;
        var edit = com.fengmotion.server.project.service.SourceEditSession.open(new com.fengmotion.server.project.service.ProjectSourceSnapshots(), root, null);
        sourceEdit.set(edit);
        return edit;
    }

    private void applySourceEdit(String sessionId) {
        // 只提问：副本里的任何改动都不写回，随会话关闭丢弃（SourceEditSession.close）。
        if (asking()) return;
        var edit = sourceEdit.get();
        if (edit != null) edit.apply(() -> wasStopped(sessionId));
    }

    /** 本轮附件放进副本后的说明；随 sourceEditInstruction 一起交给 Agent。 */
    private final ThreadLocal<String> uploadNote = new ThreadLocal<>();
    private com.fengmotion.server.creation.service.UploadReferences uploadReferences;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setUploadReferences(com.fengmotion.server.creation.service.UploadReferences uploadReferences) {
        this.uploadReferences = uploadReferences;
    }

    /**
     * 把这条消息的附件放进本轮副本：修改轮放进 public/uploads（随改动写回工程），
     * 只提问轮一律放进不写回的 reference-uploads/ 供只读查看。没有副本（会话无工程）时不落盘。
     */
    private void prepareAttachments(JsonNode attachments) {
        var edit = sourceEdit.get();
        if (edit == null || uploadReferences == null) return;
        String note = uploadReferences.placeChatAttachments(edit.path(), attachments, asking());
        if (!note.isEmpty()) {
            uploadNote.set(note);
            edit.markPrepared();
        }
    }

    private String sourceEditInstruction() {
        String note = uploadNote.get();
        return sourceEditBaseInstruction() + (note == null ? "" : note);
    }

    private String sourceEditBaseInstruction() {
        if (asking()) return (sourceEdit.get() == null ? "" : "\n历史记录中的绝对工程路径已过期，不要访问。") + ASK_INSTRUCTION;
        return sourceEdit.get() == null ? "" : "\n本轮在独立源码副本执行，当前工作目录是唯一可写工程。历史记录中的绝对工程路径已过期，不要访问。"
                + "允许修改 src/、public/、components/、scenes/、styles/、assets/ 及根目录源码/样式/JSON配置；项目身份、创作状态和说明资料不写回。改完即可，出片由应用处理，不要自行渲染；这些安排属于内部流程，不要在给用户的回复里提。";
    }

    @org.springframework.beans.factory.annotation.Autowired
    public ChatStreamService(HarnessService harness,
                             com.fengmotion.server.harness.client.NativeHarnesses nativeHarnesses,
                             com.fengmotion.server.upload.service.UploadService uploads,
                             com.fengmotion.server.project.store.ProjectRepository projects,
                             HarnessProperties properties, DshLauncher launcher,
                             ChatSessionRepository sessions, ChatMessageRepository messages,
                             TransactionTemplate transactions, ObjectMapper json,
                             com.fengmotion.server.creation.service.ChatTurnRender turnRender,
                             com.fengmotion.server.project.service.ProjectOperationLock operations) {
        this.harness = harness;
        this.nativeHarnesses = nativeHarnesses;
        this.uploads = uploads;
        this.projects = projects;
        this.properties = properties;
        this.launcher = launcher;
        this.sessions = sessions;
        this.messages = messages;
        this.json = json;
        this.turnRender = turnRender;
        this.operations = operations;
        this.replyStore = new ChatReplyStore(messages, sessions, transactions);
        this.sse = new ChatSseWriter(json, currentFlush::get);
    }

    public ChatStreamService(HarnessService harness,
                             com.fengmotion.server.harness.client.NativeHarnesses nativeHarnesses,
                             com.fengmotion.server.upload.service.UploadService uploads,
                             com.fengmotion.server.project.store.ProjectRepository projects,
                             HarnessProperties properties, DshLauncher launcher,
                             ChatSessionRepository sessions, ChatMessageRepository messages,
                             TransactionTemplate transactions, ObjectMapper json,
                             com.fengmotion.server.creation.service.ChatTurnRender turnRender) {
        this(harness, nativeHarnesses, uploads, projects, properties, launcher, sessions, messages,
                transactions, json, turnRender, new com.fengmotion.server.project.service.ProjectOperationLock());
    }

    public com.fengmotion.server.project.service.ProjectOperationLock.Lease participate(String sessionId) {
        var session = sessions.findById(sessionId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));
        var activity = operations.participate(session.projectId());
        try {
            sessions.findById(sessionId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));
            if (session.projectId() != null && !session.projectId().isBlank()) {
                projects.findById(session.projectId()).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
            }
            return activity;
        } catch (RuntimeException failure) { activity.close(); throw failure; }
    }

    ChatReplyListener replyListener(PrintWriter out, String sessionId, boolean ordered) {
        return new ChatReplyListener(out, ordered, json, sse, title -> sessions.updateTitle(sessionId, title));
    }

    /** 续聊时拼在本轮要求前的历史包装语开头；引擎拿它命名的会话标题不是用户的话，见 {@link ChatReplyListener#onSessionTitle}。 */
    static final String HISTORY_PREFIX = "以下是此会话历史";

    public static final String SESSION_BUSY_MESSAGE = "上一轮回复还在执行，结束后可在消息记录里查看结果；要中止请点停止。";

    private final java.util.Map<String, DshProcess> runningTurns =
            new java.util.concurrent.ConcurrentHashMap<>();

    @jakarta.annotation.PreDestroy public void close() {
        for(var entry:runningTurns.entrySet()) {
            stoppedTurns.put(entry.getKey(),System.currentTimeMillis());
            entry.getValue().close();
        }
    }

    private final java.util.Map<String, Long> stoppedTurns =
            new java.util.concurrent.ConcurrentHashMap<>();

    private static final long STOP_MARK_TTL_MS = 60_000L;

    public boolean isAvailable(String id) { return harness.isAvailable(id); }

    public boolean isAvailable() {
        return harness.isAvailable();
    }

    static final List<String> EFFORT_LEVELS = List.of("low", "medium", "high", "max", "ultra");

    public void validateSelection(String id, String model, String reasoningEffort) {
        if (com.fengmotion.server.harness.client.NativeHarnesses.supports(id)) {
            try { nativeHarnesses.validate(new com.fengmotion.server.harness.client.NativeHarnesses.Selection(id, model, reasoningEffort)); }
            catch (IllegalArgumentException ex) { throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", ex.getMessage()); }
        } else if (id == null || id.isBlank() || id.equals("deepseek") || id.equals(HarnessService.DSH_ID)) validateSelection(model, reasoningEffort);
        else throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "未知引擎");
    }

    public void validateSelection(String model, String reasoningEffort) {
        if (model != null && (model.isBlank() || model.length() > 256
                || harness.listModels(HarnessService.DSH_ID).stream().noneMatch(entry -> entry.id().equals(model)))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "模型不在当前引擎的可选目录中");
        }
        if (reasoningEffort != null && !EFFORT_LEVELS.contains(reasoningEffort)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "推理强度无效");
        }
    }

    String resolveEffort(String model, String requested) {
        if (requested == null || !EFFORT_LEVELS.contains(requested)) {
            return null;
        }
        String effectiveModel = model == null || model.isBlank() ? properties.getModel() : model;
        List<String> supported = harness.listModels(HarnessService.DSH_ID).stream()
                .filter(entry -> entry.id().equals(effectiveModel))
                .findFirst()
                .map(HarnessService.ModelEntry::reasoningEfforts)
                .orElse(null);
        if (supported == null) {
            return requested;
        }
        for (int level = EFFORT_LEVELS.indexOf(requested); level >= 0; level--) {
            if (supported.contains(EFFORT_LEVELS.get(level))) {
                return EFFORT_LEVELS.get(level);
            }
        }
        // 连比它更低的档位都没有（例如模型只支持 high）：用它最低的那一档，
        // 而不是丢掉选择让引擎自己猜 —— 那样界面显示与实际生效会对不上。
        for (String level : EFFORT_LEVELS) {
            if (supported.contains(level)) {
                return level;
            }
        }
        return null;
    }

    private Duration turnBudget() {
        return TURN_SAFETY_CAP;
    }

    private static final Duration TURN_SAFETY_CAP = Duration.ofHours(6);

    public boolean stop(String sessionId) {
        DshProcess process = runningTurns.get(sessionId);
        if (process == null) {
            // 没有在跑的轮次：不是错误，前端不该因此弹错。常见于
            // 「点停止」与「这轮刚好自己结束」撞在一起。
            cleanupStopMark(sessionId);
            return false;
        }
        stoppedTurns.put(sessionId, System.currentTimeMillis());
        LOG.info("stop requested: session={} alive={}", sessionId, process.isAlive());
        process.close();
        awaitTurnEnd(sessionId, process);
        return true;
    }

    /** 停止后最多等这么久，让这一轮把已输出的内容存完 */
    private static final long STOP_SETTLE_MS = 5_000L;

    /**
     * 等这一轮收尾（存下已输出内容、从 runningTurns 移除）再返回。
     * 前端收到 /stop 的确认就会断开本地流并重读历史；不等的话会读到一份还没有这条回复的历史，
     * 界面上的半截回复随之消失。超时不报错：最坏情况是前端稍后重读才看到。
     */
    private void awaitTurnEnd(String sessionId, DshProcess process) {
        long deadline = System.currentTimeMillis() + STOP_SETTLE_MS;
        while (runningTurns.get(sessionId) == process && System.currentTimeMillis() < deadline) {
            try {
                Thread.sleep(25);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return;
            }
        }
    }

    private boolean wasStopped(String sessionId) {
        Long at = stoppedTurns.get(sessionId);
        if (at == null) {
            return false;
        }
        if (System.currentTimeMillis() - at > STOP_MARK_TTL_MS) {
            cleanupStopMark(sessionId);
            return false;
        }
        return true;
    }

    private void cleanupStopMark(String sessionId) {
        stoppedTurns.remove(sessionId);
    }

    public void stream(String sessionId, PrintWriter writer, String userText, Runnable flush) {
        stream(sessionId, writer, userText, null, flush);
    }

    public void stream(String sessionId, PrintWriter writer, String userText,
                       com.fasterxml.jackson.databind.JsonNode attachments, Runnable flush) {
        stream(sessionId, writer, userText, attachments, null, null, flush);
    }

    public void stream(String sessionId, PrintWriter writer, String userText,
                       JsonNode attachments, String model, String reasoningEffort, Runnable flush) {
        currentFlush.set(flush);
        try (var activity = participate(sessionId); var edit = openSourceEdit(sessionId)) {
            prepareAttachments(attachments);
            doStream(sessionId, writer, userText, attachments, model, reasoningEffort);
        } finally {
            sourceEdit.remove(); uploadNote.remove();
            currentFlush.remove();
        }
    }

    /**
     * 带发送模式的回复流入口。{@code ask=true} 时这一轮强制只读：Agent 在一次性副本里运行并被告知只回答，
     * 结束后副本丢弃、不写回工程、不触发自动出片，助手消息的出片结论记为 skipped。
     */
    public void stream(String sessionId, PrintWriter writer, String text, JsonNode attachments,
                       String engine, String model, String effort, boolean ask, Runnable flush) {
        askTurn.set(ask);
        try {
            stream(sessionId, writer, text, attachments, engine, model, effort, flush);
        } finally {
            askTurn.remove();
        }
    }

    public void stream(String sessionId, PrintWriter writer, String text, JsonNode attachments,
                       String engine, String model, String effort, Runnable flush) {
        if (!com.fengmotion.server.harness.client.NativeHarnesses.supports(engine)) {
            stream(sessionId, writer, text, attachments, model, effort, flush); return;
        }
        currentFlush.set(flush);
        DshProcess[] active = {null};
        ChatReplyListener partial = null;
        try (var activity = participate(sessionId); var edit = openSourceEdit(sessionId)) {
            prepareAttachments(attachments);
            ChatSession session = sessions.findById(sessionId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));
            StringBuilder history = new StringBuilder(conversationHistory(sessionId));
            history.append("本轮要求：\n").append(text).append("\n开始或切换主要方向前先简短说明接下来做什么，不要披露内部推理。");
            ChatReplyListener listener = replyListener(writer, sessionId, false);
            partial = listener;
            String renderBefore = turnRender == null || asking() ? null : turnRender.before(session.projectId(), projectRootFor(session));
            String reply = nativeHarnesses.run(new com.fengmotion.server.harness.client.NativeHarnesses.Selection(engine, model, effort),
                    java.nio.file.Path.of(workingDirectoryFor(session)), history + sourceEditInstruction(), inlineImages(attachments), listener, turnBudget(), process -> {
                        active[0] = process;
                        if (runningTurns.putIfAbsent(sessionId, process) != null) throw new IllegalStateException("该会话已有正在执行的回复");
                        cleanupStopMark(sessionId);
                    });
            if (wasStopped(sessionId)) {
                saveStopped(sessionId, listener, null);
                sse.writeStopped(writer);
            } else {
                applySourceEdit(sessionId);
                var saved = replyStore.append(sessionId, reply, null, listener.collectedToolCalls(), listener.collectedTodos(), listener.collectedUsage(), listener.collectedDeliverables(), null, null, listener.collectedDiagnostics());
                sessions.bindHarnessSession(sessionId, "external:" + engine);
                listener.emitPhase("done", null, null); sse.writeCompleted(writer, saved);
                renderAfterTurn(session, renderBefore, text, writer, saved.id());
            }
        } catch (Exception ex) {
            if (wasStopped(sessionId)) {
                saveStopped(sessionId, partial, null);
                sse.writeStopped(writer);
            } else {
                saveUnfinished(sessionId,partial,null,ex.getMessage()==null?"引擎执行失败":ex.getMessage(),writer);
                sse.writeError(writer, ex instanceof ApiException api?api.getCode():"agent_error", ex.getMessage() == null ? "引擎执行失败" : ex.getMessage());
            }
        } finally {
            sourceEdit.remove(); uploadNote.remove();
            if (active[0] != null) runningTurns.remove(sessionId, active[0]);
            sse.writeEnd(writer); currentFlush.remove();
        }
    }

    private String conversationHistory(String sessionId) {
        StringBuilder history = new StringBuilder(HISTORY_PREFIX + "，仅作上下文；请回答最后的本轮要求。\n");
        long cursor = 0;
        while (true) {
            var page = messages.findAfterSeq(sessionId, cursor, 200);
            if (page.isEmpty()) break;
            for (ChatMessage m : page) {
                cursor = m.seq();
                history.append(m.role()).append(": ").append(m.text()).append("\n\n");
            }
        }
        return history.toString();
    }

    /**
     * 用户中途停止：已输出的正文、工具调用、思考照原样存下，状态记为 stopped。
     * 不加「没有完成」的说明文字，也不发 completed 帧 —— 界面按状态显示「已停止」，
     * 前端在 /stop 确认后重读历史拿到这条消息。什么都还没输出时不存。
     */
    void saveStopped(String sessionId, ChatReplyListener listener, String reasoning) {
        if (listener == null) return;
        String text = listener.collectedText();
        var tools = listener.collectedToolCalls();
        if ((text == null || text.isBlank()) && tools.isEmpty() && (reasoning == null || reasoning.isBlank())) return;
        replyStore.append(sessionId, text, reasoning, tools, listener.collectedTodos(), listener.collectedUsage(),
                listener.collectedDeliverables(), listener.collectedReasoningSegments(), ChatMessage.STATUS_STOPPED,
                listener.collectedDiagnostics());
    }

    /** @return 存下的那条回复；什么都还没输出、没有存时为 null */
    ChatMessage saveUnfinished(String sessionId, ChatReplyListener listener, String reasoning, String reason, PrintWriter out) {
        if (listener == null) return null;
        String text = listener.collectedText();
        var tools = listener.collectedToolCalls();
        if ((text == null || text.isBlank()) && tools.isEmpty()) return null;
        String body = (text == null || text.isBlank() ? "" : text + "\n\n") + "> 这一轮没有完成：" + reason;
        ChatMessage saved = replyStore.append(sessionId, body, reasoning, tools, listener.collectedTodos(),
                listener.collectedUsage(), listener.collectedDeliverables(), listener.collectedReasoningSegments(),
                null, listener.collectedDiagnostics());
        sse.writeCompleted(out, saved);
        return saved;
    }

    private java.nio.file.Path projectRootFor(ChatSession session) {
        String projectId = session.projectId();
        if (projectId == null || projectId.isBlank()) return null;
        return projects.findById(projectId).map(project -> project.rootPath())
                .filter(root -> root != null && !root.isBlank())
                .map(root -> java.nio.file.Path.of(root).toAbsolutePath().normalize())
                .orElse(null);
    }

    void renderAfterTurn(ChatSession session, String before, String prompt, PrintWriter out) {
        renderAfterTurn(session, before, prompt, out, null);
    }

    /**
     * 改了工程就出片，并把最终结论记到这一轮的助手消息上。
     *
     * <p><strong>时序</strong>：回复先落库、先发 completed（前端立刻能读到正文），
     * 出片要再等 10~60 秒。结论出来后<strong>先</strong>按 {@code replyMessageId} 补写到同一条消息，
     * <strong>再</strong>发 render 帧 —— 前端收到 render 帧时重读历史，一定已带 render 字段。
     * 「正在渲染」只是过程帧，不落库；补写失败不影响帧下发（只少了刷新后的回看）。</p>
     *
     * @param replyMessageId 这一轮存下的助手消息；没有存消息时为 null（只发帧）
     */
    void renderAfterTurn(ChatSession session, String before, String prompt, PrintWriter out, String replyMessageId) {
        if (asking()) {
            // 只提问：不比较指纹、不出片；结论照常先写库再发帧，界面据此显示「没出片」。
            ObjectNode conclusion = renderConclusion("skipped", null, null, ASK_SKIPPED_MESSAGE);
            persistRender(replyMessageId, conclusion);
            writeRenderFrame(out, conclusion);
            return;
        }
        if (turnRender == null || before == null) return;
        java.nio.file.Path root = projectRootFor(session);
        if (root == null) return;
        Runnable flush = currentFlush.get();
        var ticker = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(task -> {
            Thread thread = new Thread(task, "chat-render-heartbeat");
            thread.setDaemon(true);
            return thread;
        });
        try {
            var result = turnRender.renderIfChanged(session.projectId(), root, before, prompt, () -> {
                writeRender(out, "rendering", null, null, "正在渲染这一轮的改动…");
                ticker.scheduleAtFixedRate(() -> {
                    currentFlush.set(flush);
                    sse.writeFrame(out, "heartbeat", json.createObjectNode().put("type", "heartbeat"));
                }, renderHeartbeatMillis, renderHeartbeatMillis, java.util.concurrent.TimeUnit.MILLISECONDS);
            });
            stopTicker(ticker);
            result.ifPresent(r -> {
                ObjectNode conclusion = renderConclusion(r.state(), r.version(), r.artifactPath(), r.message());
                persistRender(replyMessageId, conclusion);
                writeRenderFrame(out, conclusion);
            });
        } finally {
            stopTicker(ticker);
        }
    }

    private static void stopTicker(java.util.concurrent.ScheduledExecutorService ticker) {
        ticker.shutdownNow();
        try {
            ticker.awaitTermination(2, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        }
    }

    long renderHeartbeatMillis = 15_000;

    private void writeRender(PrintWriter out, String state, Long version, String artifactPath, String message) {
        writeRenderFrame(out, renderConclusion(state, version, artifactPath, message));
    }

    /** render 帧与消息上 render 字段共用的形状：没有的字段省略。 */
    ObjectNode renderConclusion(String state, Long version, String artifactPath, String message) {
        ObjectNode data = json.createObjectNode();
        data.put("state", state);
        if (version != null) data.put("version", version);
        if (artifactPath != null) data.put("artifactPath", artifactPath);
        if (message != null) data.put("message", message);
        return data;
    }

    private void writeRenderFrame(PrintWriter out, ObjectNode conclusion) {
        ObjectNode data = json.createObjectNode();
        data.put("type", "render");
        data.setAll(conclusion);
        sse.writeFrame(out, "render", data);
    }

    /** 结论补写到这一轮的回复上；写库失败只记日志，不拦帧。 */
    private void persistRender(String replyMessageId, ObjectNode conclusion) {
        if (replyMessageId == null || messages == null) return;
        try {
            if (!messages.updateRender(replyMessageId, conclusion)) {
                LOG.warn("出片结论未写入：消息不存在 message={}", replyMessageId);
            }
        } catch (RuntimeException failure) {
            LOG.warn("出片结论写入失败 message={}", replyMessageId, failure);
        }
    }

    private String workingDirectoryFor(ChatSession session) {
        if (sourceEdit.get() != null) return sourceEdit.get().path().toString();
        String projectId = session.projectId();
        if (projectId != null && !projectId.isBlank()) {
            var project = projects.findById(projectId);
            if (project.isPresent()) {
                String root = project.get().rootPath();
                if (root != null && !root.isBlank()) {
                    return root;
                }
            }
        }
        // 项目没有根目录（或会话没有归属）时退回全局目录：宁可产物落在公共位置，
        // 也不要因为缺路径让整轮对话失败。
        return properties.workingDirectory().toString();
    }

    private List<DshSdkSession.InlineImage> inlineImages(com.fasterxml.jackson.databind.JsonNode attachments) {
        if (attachments == null || !attachments.isArray()) {
            return List.of();
        }
        List<DshSdkSession.InlineImage> images = new java.util.ArrayList<>();
        for (com.fasterxml.jackson.databind.JsonNode item : attachments) {
            // 前端的附件形状以 fileId 指向上传结果；缺字段就跳过，不做猜测
            String fileId = item.path("fileId").asText(null);
            String mimeType = item.path("mimeType").asText(null);
            if (fileId == null || mimeType == null) {
                continue;
            }
            DshSdkSession.InlineImage image = uploads.asInlineImage(fileId, mimeType);
            if (image != null) {
                images.add(image);
            }
        }
        return images;
    }

    private void doStream(String sessionId, PrintWriter writer, String userText,
                          JsonNode attachments, String model, String reasoningEffort) {
        // 先做前置校验：引擎不可用或会话不存在时直接抛错，由 Controller 返回错误信封，
        // 而不是先建一条永远不会有内容的连接。
        if (!harness.isAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "agent_unavailable",
                    "Agent 未接入或不可用");
        }
        ChatSession session = sessions.findById(sessionId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));

        // 会话标识与「是否已在本引擎上创建过」是两件事：DSH 的会话是持久化的，
        // 子进程却是每次请求新起的。已存在的会话必须用 session/resume 续接，
        // 否则直接 prompt 会被 DSH 以「already exists」拒绝（实测）。
        boolean importHistory = sourceEdit.get() != null || (session.harnessSessionId() != null && session.harnessSessionId().startsWith("external:"));
        boolean continuation = session.harnessSessionId() != null
                && !session.harnessSessionId().isBlank() && !importHistory;
        String harnessSessionId = continuation
                ? session.harnessSessionId()
                : "fm-" + sessionId + (importHistory ? "-" + UUID.randomUUID() : "");

        DshProcess process = null;
        AtomicBoolean finished = new AtomicBoolean(false);
        // 进程或协议中途失败时也要把已经说的、做的存下来，所以提到 try 外面
        ChatReplyListener listener = null;
        String renderBefore = null;
        // 分段计时：回答「每轮的进程启动到底占多少」这个问题。
        // 只有分得清 spawn / resume / 首 token / 总时长，才能判断要不要上常驻进程；
        // 当前决定是按 A 方案（每轮一个进程），这组数据用来验证该决定是否成立。
        ChatTurnTiming timing = new ChatTurnTiming();
        try {
            process = launcher.startSdk();
            timing.markSpawned();

            if (runningTurns.putIfAbsent(sessionId, process) != null) {
                sse.writeError(writer, "session_busy", SESSION_BUSY_MESSAGE);
                sse.writeEnd(writer);
                finished.set(true);
                return;
            }
            // 新一轮开始即清掉上一轮的停止标记，避免旧的「已停止」污染本轮的失败判断。
            cleanupStopMark(sessionId);

            DshSdkSession driver = new DshSdkSession(
                    process, json, properties.getProvider(),
                    model == null ? properties.getModel() : model, resolveEffort(model, reasoningEffort));
            // stderr 必须在 driver 之后开始排空：插件把 token 级帧写在这里，
            // 需要直接灌进 driver 的队列，读到的帧才不会被当成诊断日志丢掉。
            process.drainStderr(200, frame -> {
                timing.markFirstDeltaIfText(frame);
                driver.acceptStreamFrame(frame);
            });

            String workingDirectory = workingDirectoryFor(session);
            // 这一轮之后要判断工程改没改，好决定是否自动出片
            renderBefore = turnRender == null || asking() ? null : turnRender.before(session.projectId(), projectRootFor(session));
            driver.initialize(workingDirectory, Duration.ofSeconds(10));
            timing.markReady();

            if (continuation) {
                // 续接：加载历史并修复可能被中断的最后一轮。失败就如实报错，
                // 不静默降级成新会话——那会让用户以为在续聊，其实上下文已丢。
                driver.resume(harnessSessionId, Duration.ofSeconds(30));
            } else {
                // 首次：绑定标识，后续轮次据此走续接分支。
                sessions.bindHarnessSession(sessionId, sourceEdit.get() == null ? harnessSessionId : "external:isolated");
            }

            final PrintWriter out = writer;
            // listener 提到局部变量：成功收尾时的 done 帧也要经过它，才能与执行期间的
            // 阶段帧共用去重状态，避免同一个 phase 发两次。
            listener = replyListener(out, sessionId, true);
            List<DshSdkSession.InlineImage> images = inlineImages(attachments);
            LOG.info("prompt images: attachmentsPresent={} resolved={}",
                    attachments != null, images.size());
            DshSdkSession.Outcome outcome = driver.prompt(
                    harnessSessionId,
                    (importHistory ? conversationHistory(sessionId) + "\n本轮要求：\n" : "") + userText + sourceEditInstruction() + DshNarration.inlineFallback(java.nio.file.Path.of(workingDirectory)),
                    images,
                    listener,
                    turnBudget());

            if (outcome.failed()) {
                // 失败：发错误帧，不落库、不发 completed。前端据此显示失败而不是「已完成」。
                // 但「用户主动停止」不是失败 —— 用 stopped 帧区分，否则界面会
                // 报「Agent 执行失败」，用户还以为是自己把引擎弄坏了。
                if (wasStopped(sessionId)) {
                    saveStopped(sessionId, listener, outcome.reasoning());
                    sse.writeStopped(out);
                } else {
                    String reason = outcome.failure() == null ? "Agent 执行失败" : outcome.failure();
                    ChatMessage unfinished = saveUnfinished(sessionId, listener, outcome.reasoning(), reason, out);
                    if (sourceEdit.get() == null || asking()) renderAfterTurn(session, renderBefore, userText, out,
                            unfinished == null ? null : unfinished.id());
                    sse.writeError(out, "agent_error", reason);
                }
                sse.writeEnd(out);
            } else {
                applySourceEdit(sessionId);
                // 成功：先把助手消息落库，再发 completed。顺序很重要——先落库保证
                // 前端拿到 completed 时，历史接口一定已经能读到这条消息。
                ChatMessage saved = replyStore.append(
                        sessionId, listener.publicText.text(), outcome.reasoning(),
                        listener.collectedToolCalls(), listener.collectedTodos(),
                        listener.collectedUsage(), listener.collectedDeliverables(),
                        listener.collectedReasoningSegments(), null, listener.collectedDiagnostics());
                // 先发 done 表达「本回合结束」，再发 completed 携带正文。
                // 前端契约里 done 是收尾 phase，缺了它界面会停在「正在思考」。
                listener.emitPhase("done", null, null);
                sse.writeCompleted(out, saved);
                // 出片在回复落库之后才结束：结论按消息 ID 补写到这条回复上，再发 render 帧。
                renderAfterTurn(session, renderBefore, userText, out, saved.id());
                sse.writeEnd(out);
            }
            finished.set(true);
        } catch (IOException failure) {
            // 用户停止会让子进程 stdout 立刻关闭，这条路径与真实故障无法从异常本身区分，
            // 所以先查停止标记：是用户停的就报「已停止」，不是才报通信失败。
            if (wasStopped(sessionId)) {
                saveStopped(sessionId, listener, null);
                sse.writeStopped(writer);
            } else {
                // 进程/协议层失败：已经说的、做的照样存下来并出片，再发错误帧，不假装完成。
                String reason = failure.getMessage() == null ? "与引擎通信失败" : failure.getMessage();
                ChatMessage unfinished = saveUnfinished(sessionId, listener, null, reason, writer);
                if (sourceEdit.get() == null || asking()) renderAfterTurn(session, renderBefore, userText, writer,
                        unfinished == null ? null : unfinished.id());
                sse.writeError(writer, "agent_unavailable", reason);
            }
            sse.writeEnd(writer);
            finished.set(true);
        } catch (ApiException failure) {
            if (wasStopped(sessionId)) {
                saveStopped(sessionId, listener, null);
                sse.writeStopped(writer);
            } else {
                saveUnfinished(sessionId, listener, null, failure.getMessage(), writer);
                sse.writeError(writer, failure.getCode(), failure.getMessage());
            }
            sse.writeEnd(writer);
            finished.set(true);
        } finally {
            timing.markFinished();
            logTurnTiming(sessionId, continuation, timing);
            // 这里是唯一关进程的地方：一轮跑在 ChatTurns 的线程里，跑完才回到这里
            if (process != null) {
                runningTurns.remove(sessionId, process);
                process.close();
            }
            // 极端情况下（例如写帧时抛出 unchecked）确保连接被关闭而不是悬挂。
            if (!finished.get()) {
                sse.writeEnd(writer);
            }
        }
    }

    private void logTurnTiming(String sessionId, boolean continuation, ChatTurnTiming timing) {
        try {
            LOG.info("turn timing session={} resume={} spawn={}ms handshake={}ms firstToken={}ms total={}ms",
                    sessionId,
                    continuation,
                    timing.spawnMillis(),
                    timing.handshakeMillis(),
                    timing.firstTokenMillis(),
                    timing.totalMillis());
        } catch (RuntimeException ignored) {
            // 观测失败不影响业务。
        }
    }

}
