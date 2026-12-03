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

    static final String ASK_INSTRUCTION = "\n## 交互模式：只提问 / Plan（只读）\n"
            + "本轮用户选择了「只提问」：只读调查并回答问题或给出方案，不要修改、创建或删除任何工程文件，也不要渲染或出片。"
            + "需要时可以读取工程文件来回答；本轮若意外修改源码会被基线快照自动还原。这些安排属于内部流程，不要在给用户的回复里提。";

    private final ThreadLocal<String> acquiredSourceProject = new ThreadLocal<>();

    private com.fengmotion.server.project.service.SourceEditSession openSourceEdit(String sessionId) {
        var session = sessions.findById(sessionId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "会话不存在"));
        var root = projectRootFor(session);
        if (root == null || !java.nio.file.Files.isDirectory(root)) return null;
        String projectId = session.projectId();
        boolean locked = false;
        if (projectId != null && !projectId.isBlank()) {
            if (asking()) {
                // 只提问/Plan 模式下若已有写任务占用工程，不再拍基线/回滚，避免误伤并发创作工作区
                if (operations.isBusy(projectId)) return null;
                try {
                    operations.acquire(projectId);
                    locked = true;
                } catch (ApiException busy) {
                    return null;
                }
            } else {
                // 改工程模式必须持有项目级写锁，与 CreationJobs / SceneElementEditService 严格互斥
                operations.acquire(projectId);
                locked = true;
            }
        }
        try {
            // 直接在真实项目目录工作 + 拍基线快照作为安全网，与创作链路共享恒定 cwd 与持久原生会话
            var edit = com.fengmotion.server.project.service.SourceEditSession.openDirect(
                    new com.fengmotion.server.project.service.ProjectSourceSnapshots(), root, null);
            sourceEdit.set(edit);
            if (locked) acquiredSourceProject.set(projectId);
            return edit;
        } catch (RuntimeException failure) {
            if (locked) operations.release(projectId);
            throw failure;
        }
    }

    private void releaseSourceProjectLock() {
        String projectId = acquiredSourceProject.get();
        if (projectId != null) {
            acquiredSourceProject.remove();
            operations.release(projectId);
        }
    }

    private void applySourceEdit(String sessionId) {
        applySourceEdit(sessionId, null);
    }

    private void applySourceEdit(String sessionId, String prompt) {
        var edit = sourceEdit.get();
        if (edit == null) return;
        try {
            // 只提问（Plan 模式）：强制按开工前基线快照还原，即使模型违规改写也保证项目零修改
            if (asking()) {
                edit.rollbackToBaseline();
                return;
            }
            String afterHash = edit.apply(() -> wasStopped(sessionId));
            if (afterHash != null && !afterHash.equals(edit.beforeHash())) {
                String cpId = com.fengmotion.server.project.service.SourceCheckpointService.recordCheckpoint(
                        edit.snapshotStore(), edit.projectRoot(), sessionId, null, prompt,
                        edit.baselineRelative(), edit.beforeHash(), afterHash);
                if (cpId != null) edit.retainBaseline();
            }
        } finally {
            // 源码提交或回滚完成后立即释放写锁，允许随后的自动出片（ChatTurnRender）正常获取项目锁
            releaseSourceProjectLock();
        }
    }

    private void rollbackSourceEdit() {
        var edit = sourceEdit.get();
        if (edit != null) {
            try { edit.rollbackToBaseline(); } catch (RuntimeException ignored) { }
        }
    }

    /** 本轮附件放进副本后的说明；随 sourceEditInstruction 一起交给 Agent。 */
    private final ThreadLocal<String> uploadNote = new ThreadLocal<>();
    private com.fengmotion.server.creation.service.UploadReferences uploadReferences;
    private com.fengmotion.server.harness.client.DshSessionPool sessionPool;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setUploadReferences(com.fengmotion.server.creation.service.UploadReferences uploadReferences) {
        this.uploadReferences = uploadReferences;
    }

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    public void setSessionPool(com.fengmotion.server.harness.client.DshSessionPool sessionPool) {
        this.sessionPool = sessionPool;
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
        if (asking()) return ASK_INSTRUCTION;
        return sourceEdit.get() == null ? "" : "\n你当前直接在项目目录工作。改完源码即可，出片由应用处理，不要自行渲染；这些安排属于内部流程，不要在给用户的回复里提。";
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
        // 优先走协议级优雅中断（DSH session/cancel、Codex turn/interrupt、Claude interrupt），
        // 宽限 350ms 未收尾再由 ActiveProcessRegistry 强关进程；未登记的旧路径直接关闭进程。
        if (!com.fengmotion.server.harness.client.ActiveProcessRegistry.cancel("chat:" + sessionId, 350L)) {
            process.close();
        }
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
            releaseSourceProjectLock();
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
            java.nio.file.Path projectRoot = projectRootFor(session);
            java.nio.file.Path cwd = java.nio.file.Path.of(workingDirectoryFor(session)).toAbsolutePath().normalize();
            String directPrompt = text + sourceEditInstruction() + "\n开始或切换主要方向前先简短说明接下来做什么，不要披露内部推理。";
            java.util.function.Supplier<String> fallbackPromptSupplier = () -> conversationHistory(sessionId) + "本轮要求：\n" + directPrompt;
            ChatReplyListener listener = replyListener(writer, sessionId, false);
            partial = listener;
            String renderBefore = turnRender == null || asking() ? null : turnRender.before(session.projectId(), projectRoot);
            var existingNative = projectRoot == null
                    ? java.util.Optional.<com.fengmotion.server.creation.service.CreationAgentSessionStore.Binding>empty()
                    : com.fengmotion.server.creation.service.CreationAgentSessionStore.find(projectRoot, sessionId, engine, cwd);
            String reply;
            String nativeSid = null;
            if (projectRoot != null) {
                var result = nativeHarnesses.runCreationSessionLazy(
                        new com.fengmotion.server.harness.client.NativeHarnesses.Selection(engine, model, effort),
                        cwd,
                        existingNative.isPresent() ? directPrompt : fallbackPromptSupplier.get(),
                        fallbackPromptSupplier,
                        inlineImages(attachments),
                        listener,
                        turnBudget(),
                        process -> {
                            active[0] = process;
                            if (runningTurns.putIfAbsent(sessionId, process) != null) throw new IllegalStateException("该会话已有正在执行的回复");
                            cleanupStopMark(sessionId);
                        },
                        existingNative.map(com.fengmotion.server.creation.service.CreationAgentSessionStore.Binding::nativeSessionId).orElse(null),
                        "chat:" + sessionId,
                        asking());
                reply = result.answer();
                nativeSid = result.sessionId();
            } else {
                reply = nativeHarnesses.run(
                        new com.fengmotion.server.harness.client.NativeHarnesses.Selection(engine, model, effort),
                        cwd, fallbackPromptSupplier.get(), inlineImages(attachments), listener, turnBudget(), process -> {
                            active[0] = process;
                            if (runningTurns.putIfAbsent(sessionId, process) != null) throw new IllegalStateException("该会话已有正在执行的回复");
                            cleanupStopMark(sessionId);
                        });
            }
            if (wasStopped(sessionId)) {
                rollbackSourceEdit();
                saveStopped(sessionId, listener, null);
                sse.writeStopped(writer);
            } else {
                applySourceEdit(sessionId, text);
                if (projectRoot != null && nativeSid != null && !nativeSid.isBlank()) {
                    com.fengmotion.server.creation.service.CreationAgentSessionStore.save(projectRoot, sessionId, engine, cwd, nativeSid);
                }
                var saved = replyStore.append(sessionId, reply, listener.collectedReasoning(), listener.collectedToolCalls(), listener.collectedTodos(), listener.collectedUsage(), listener.collectedDeliverables(), listener.collectedReasoningSegments(), null, listener.collectedDiagnostics());
                sessions.bindHarnessSession(sessionId, "external:" + engine);
                listener.emitPhase("done", null, null); sse.writeCompleted(writer, saved);
                renderAfterTurn(session, renderBefore, text, writer, saved.id());
            }
        } catch (Exception ex) {
            rollbackSourceEdit();
            if (wasStopped(sessionId)) {
                saveStopped(sessionId, partial, null);
                sse.writeStopped(writer);
            } else {
                saveUnfinished(sessionId,partial,null,ex.getMessage()==null?"引擎执行失败":ex.getMessage(),writer);
                sse.writeError(writer, ex instanceof ApiException api?api.getCode():"agent_error", ex.getMessage() == null ? "引擎执行失败" : ex.getMessage());
            }
        } finally {
            releaseSourceProjectLock();
            sourceEdit.remove(); uploadNote.remove();
            if (active[0] != null) runningTurns.remove(sessionId, active[0]);
            sse.writeEnd(writer); currentFlush.remove();
        }
    }

    private static final int HISTORY_MAX_MESSAGES = 20;
    private static final int HISTORY_MAX_ITEM_CHARS = 4_000;
    private static final int HISTORY_MAX_TOTAL_CHARS = 32_000;

    private String conversationHistory(String sessionId) {
        java.util.ArrayDeque<ChatMessage> recent = new java.util.ArrayDeque<>(HISTORY_MAX_MESSAGES);
        long cursor = 0;
        while (true) {
            var page = messages.findAfterSeq(sessionId, cursor, 200);
            if (page.isEmpty()) break;
            for (ChatMessage m : page) {
                cursor = m.seq();
                if (recent.size() == HISTORY_MAX_MESSAGES) recent.removeFirst();
                recent.addLast(m);
            }
        }
        StringBuilder history = new StringBuilder(HISTORY_PREFIX + "，仅作上下文（保留最近窗口）；请回答最后的本轮要求。\n");
        int used = 0;
        for (ChatMessage m : recent) {
            String raw = m.text() == null ? "" : m.text();
            String clipped = raw.length() > HISTORY_MAX_ITEM_CHARS
                    ? raw.substring(0, HISTORY_MAX_ITEM_CHARS) + "…（过长已截断）"
                    : raw;
            if (used + clipped.length() > HISTORY_MAX_TOTAL_CHARS) {
                int remain = HISTORY_MAX_TOTAL_CHARS - used;
                if (remain <= 0) break;
                clipped = clipped.substring(0, remain) + "…";
            }
            history.append(m.role()).append(": ").append(clipped).append("\n\n");
            used += clipped.length();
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
    private static final java.util.concurrent.ScheduledExecutorService RENDER_HEARTBEAT_POOL =
            java.util.concurrent.Executors.newScheduledThreadPool(1, task -> {
                Thread thread = new Thread(task, "chat-render-heartbeat");
                thread.setDaemon(true);
                return thread;
            });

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
        var heartbeatTask = new java.util.concurrent.atomic.AtomicReference<java.util.concurrent.ScheduledFuture<?>>();
        try {
            var result = turnRender.renderIfChanged(session.projectId(), root, before, prompt, () -> {
                writeRender(out, "rendering", null, null, "正在渲染这一轮的改动…");
                heartbeatTask.set(RENDER_HEARTBEAT_POOL.scheduleAtFixedRate(() -> {
                    currentFlush.set(flush);
                    try {
                        sse.writeFrame(out, "heartbeat", json.createObjectNode().put("type", "heartbeat"));
                    } finally {
                        currentFlush.remove();
                    }
                }, renderHeartbeatMillis, renderHeartbeatMillis, java.util.concurrent.TimeUnit.MILLISECONDS));
            });
            cancelHeartbeat(heartbeatTask);
            result.ifPresent(r -> {
                ObjectNode conclusion = renderConclusion(r.state(), r.version(), r.artifactPath(), r.message());
                persistRender(replyMessageId, conclusion);
                writeRenderFrame(out, conclusion);
            });
        } finally {
            cancelHeartbeat(heartbeatTask);
        }
    }

    private static void cancelHeartbeat(java.util.concurrent.atomic.AtomicReference<java.util.concurrent.ScheduledFuture<?>> ref) {
        var future = ref.getAndSet(null);
        if (future != null) future.cancel(false);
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

        // 统一原生持久会话：绑定项目时优先与创作链路共享 CreationAgentSessionStore（同一项目目录 cwd + 同一 nativeSessionId），
        // 提问（Plan）与修改（Default）共享同一份完整记忆，不再因为有项目目录就强行废掉 resume。
        java.nio.file.Path projectRoot = projectRootFor(session);
        String workingDirectory = workingDirectoryFor(session);
        java.nio.file.Path cwdPath = java.nio.file.Path.of(workingDirectory).toAbsolutePath().normalize();
        var sharedBinding = projectRoot == null
                ? java.util.Optional.<com.fengmotion.server.creation.service.CreationAgentSessionStore.Binding>empty()
                : com.fengmotion.server.creation.service.CreationAgentSessionStore.find(projectRoot, sessionId, "dsh-sdk", cwdPath);
        boolean legacyContinuation = sharedBinding.isEmpty()
                && session.harnessSessionId() != null
                && !session.harnessSessionId().isBlank()
                && !session.harnessSessionId().startsWith("external:");
        boolean continuation = sharedBinding.isPresent() || legacyContinuation;
        boolean importHistory = !continuation && session.harnessSessionId() != null && session.harnessSessionId().startsWith("external:");
        final boolean initialImportHistory = importHistory;
        String harnessSessionId = sharedBinding.map(com.fengmotion.server.creation.service.CreationAgentSessionStore.Binding::nativeSessionId)
                .orElseGet(() -> legacyContinuation
                        ? session.harnessSessionId()
                        : (projectRoot != null
                                ? "fm-create-" + sessionId + "-" + UUID.randomUUID().toString().substring(0, 8)
                                : "fm-" + sessionId + (initialImportHistory ? "-" + UUID.randomUUID() : "")));

        DshProcess process = null;
        com.fengmotion.server.harness.client.DshSessionPool.Lease poolLease = null;
        boolean keepWarm = false;
        AtomicBoolean finished = new AtomicBoolean(false);
        // 进程或协议中途失败时也要把已经说的、做的存下来，所以提到 try 外面
        ChatReplyListener listener = null;
        String renderBefore = null;
        // 分段计时：回答「每轮的进程启动到底占多少」这个问题。
        ChatTurnTiming timing = new ChatTurnTiming();
        try {
            String effectiveModel = model == null ? properties.getModel() : model;
            String effectiveEffort = resolveEffort(model, reasoningEffort);
            DshSdkSession driver;
            boolean reusedWarmProcess = false;
            if (sessionPool != null) {
                var poolKey = new com.fengmotion.server.harness.client.DshSessionPool.Key(
                        harnessSessionId, workingDirectory, properties.getProvider(), effectiveModel, effectiveEffort);
                poolLease = sessionPool.borrow(poolKey, launcher, json, Duration.ofSeconds(10));
                process = poolLease.process();
                driver = poolLease.driver();
                reusedWarmProcess = poolLease.reused();
                timing.markSpawned();
                if (runningTurns.putIfAbsent(sessionId, process) != null) {
                    sse.writeError(writer, "session_busy", SESSION_BUSY_MESSAGE);
                    sse.writeEnd(writer);
                    finished.set(true);
                    return;
                }
                cleanupStopMark(sessionId);
                final DshSdkSession activeDriver = driver;
                poolLease.setFrameHook(frame -> {
                    timing.markFirstDeltaIfText(frame);
                    activeDriver.acceptStreamFrame(frame);
                });
                renderBefore = turnRender == null || asking() ? null : turnRender.before(session.projectId(), projectRoot);
                timing.markReady();
            } else {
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

                driver = new DshSdkSession(
                        process, json, properties.getProvider(), effectiveModel, effectiveEffort);
                // stderr 必须在 driver 之后开始排空：插件把 token 级帧写在这里，
                // 需要直接灌进 driver 的队列，读到的帧才不会被当成诊断日志丢掉。
                process.drainStderr(200, frame -> {
                    timing.markFirstDeltaIfText(frame);
                    driver.acceptStreamFrame(frame);
                });

                // 这一轮之后要判断工程改没改，好决定是否自动出片
                renderBefore = turnRender == null || asking() ? null : turnRender.before(session.projectId(), projectRoot);
                driver.initialize(workingDirectory, Duration.ofSeconds(10));
                timing.markReady();
            }

            if (continuation && !reusedWarmProcess) {
                try {
                    driver.resume(harnessSessionId, Duration.ofSeconds(30));
                } catch (IOException resumeFailure) {
                    if (sharedBinding.isPresent()) {
                        LOG.warn("DSH 共享会话续接失败（{}），自动降级为新会话并附历史上下文：session={}",
                                resumeFailure.getMessage(), sessionId);
                        com.fengmotion.server.creation.service.CreationAgentSessionStore.clear(projectRoot, sessionId);
                        harnessSessionId = "fm-create-" + sessionId + "-" + UUID.randomUUID().toString().substring(0, 8);
                        continuation = false;
                        importHistory = true;
                    } else {
                        throw resumeFailure;
                    }
                }
            }
            if (!continuation) {
                sessions.bindHarnessSession(sessionId, harnessSessionId);
            }

            final PrintWriter out = writer;
            listener = replyListener(out, sessionId, true);
            List<DshSdkSession.InlineImage> images = inlineImages(attachments);
            LOG.info("prompt images: attachmentsPresent={} resolved={}",
                    attachments != null, images.size());
            String promptBody = (importHistory ? conversationHistory(sessionId) + "\n本轮要求：\n" : "")
                    + userText + sourceEditInstruction() + DshNarration.inlineFallback(cwdPath);
            final DshSdkSession activeDriver = driver;
            final String activeSid = harnessSessionId;
            final DshProcess activeProc = process;
            final com.fengmotion.server.harness.client.DshSessionPool.Lease activeLease = poolLease;
            DshSdkSession.Outcome outcome;
            try (var cancelReg = com.fengmotion.server.harness.client.ActiveProcessRegistry.register(
                    "chat:" + sessionId,
                    () -> activeDriver.cancel(activeSid),
                    () -> {
                        if (activeLease != null && sessionPool != null) sessionPool.discard(activeLease);
                        else activeProc.close();
                    })) {
                outcome = driver.prompt(
                        harnessSessionId,
                        promptBody,
                        images,
                        listener,
                        turnBudget());
            } catch (Exception cancelCloseIgnored) {
                if (cancelCloseIgnored instanceof IOException io) throw io;
                if (cancelCloseIgnored instanceof RuntimeException re) throw re;
                throw new IOException(cancelCloseIgnored.getMessage(), cancelCloseIgnored);
            }

            if (outcome.failed()) {
                rollbackSourceEdit();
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
                keepWarm = true;
                if (projectRoot != null) {
                    com.fengmotion.server.creation.service.CreationAgentSessionStore.save(
                            projectRoot, sessionId, "dsh-sdk", cwdPath, harnessSessionId);
                }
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
            rollbackSourceEdit();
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
            rollbackSourceEdit();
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
            if (process != null) {
                runningTurns.remove(sessionId, process);
                if (poolLease != null && sessionPool != null) {
                    if (keepWarm) sessionPool.release(poolLease);
                    else sessionPool.discard(poolLease);
                } else {
                    process.close();
                }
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
