package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessCapabilities;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import com.fengmotion.server.harness.service.HarnessService.ModelEntry;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import java.io.*;
import java.nio.file.*;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** Local CLI discovery and protocol adapters. No credentials leave the CLI process. */
@Component
public class NativeHarnesses {
    private final ObjectMapper json;
    private final HarnessProperties properties;
    private final LocalApiUrl apiUrl;
    private final String configuredFfmpeg;
    private final Map<String, Probe> cache = new ConcurrentHashMap<>();
    private final Map<String, Object> probeLocks = new ConcurrentHashMap<>();
    /** Codex / Claude 长连接热进程池（按 cwd + model + effort + session + 权限模式严格隔离复用，空闲自动回收，退出统一释放）。 */
    private record CodexPoolKey(String cwd, String model, String effort, String threadId, boolean creationNetwork, boolean readOnlyPlan) { }
    private record ClaudePoolKey(String cwd, String model, String effort, String sessionId, boolean creationNetwork, boolean readOnlyPlan) { }

    public NativeHarnesses(ObjectMapper json, HarnessProperties properties, LocalApiUrl apiUrl) {
        this(json, properties, apiUrl, "");
    }

    @Autowired
    public NativeHarnesses(ObjectMapper json, HarnessProperties properties, LocalApiUrl apiUrl,
                           @Value("${fengmotion.asset.ffmpeg:}") String configuredFfmpeg) {
        this.json = json;
        this.properties = properties;
        this.apiUrl = apiUrl;
        this.configuredFfmpeg = configuredFfmpeg == null ? "" : configuredFfmpeg.strip();
    }
    private static final class WarmChannel {
        final Channel channel;
        volatile long lastUsedMs = System.currentTimeMillis();
        WarmChannel(Channel channel) { this.channel = channel; }
    }
    private final Map<CodexPoolKey, WarmChannel> codexPool = new ConcurrentHashMap<>();
    private final Map<ClaudePoolKey, WarmChannel> claudePool = new ConcurrentHashMap<>();
    private final ScheduledExecutorService poolReaper = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "native-harness-pool-reaper");
        t.setDaemon(true);
        return t;
    });
    {
        poolReaper.scheduleAtFixedRate(this::evictIdleChannels, 60_000L, 60_000L, TimeUnit.MILLISECONDS);
    }

    @jakarta.annotation.PreDestroy
    public void shutdownPools() {
        poolReaper.shutdownNow();
        for (WarmChannel w : codexPool.values()) {
            try { w.channel.close(); } catch (RuntimeException ignored) { }
        }
        codexPool.clear();
        for (WarmChannel w : claudePool.values()) {
            try { w.channel.close(); } catch (RuntimeException ignored) { }
        }
        claudePool.clear();
    }

    private void evictIdleChannels() {
        evictMap(codexPool);
        evictMap(claudePool);
    }

    private <K> void evictMap(Map<K, WarmChannel> pool) {
        long now = System.currentTimeMillis();
        long maxIdleMs = Duration.ofMinutes(10).toMillis();
        for (var entry : pool.entrySet()) {
            WarmChannel w = entry.getValue();
            if (!w.channel.process.isAlive() || now - w.lastUsedMs >= maxIdleMs) {
                if (pool.remove(entry.getKey(), w)) {
                    try { w.channel.close(); } catch (RuntimeException ignored) { }
                }
            }
        }
    }

    private <K> void releaseChannel(Map<K, WarmChannel> pool, K key, Channel ch) {
        if (key == null || ch == null || !ch.process.isAlive()) {
            if (ch != null) ch.close();
            return;
        }
        // 空闲态立即丢弃滞后尾帧并清空缓冲，防止上一轮残余事件串入下一轮复用
        ch.markIdle(true);
        WarmChannel prev = pool.put(key, new WarmChannel(ch));
        if (prev != null && prev.channel != ch) prev.channel.close();
        while (pool.size() > 6) {
            var oldest = pool.entrySet().stream()
                    .min(Comparator.comparingLong(e -> e.getValue().lastUsedMs)).orElse(null);
            if (oldest == null) break;
            if (pool.remove(oldest.getKey(), oldest.getValue())) oldest.getValue().channel.close();
        }
    }
    public record Selection(String harness, String model, String reasoningEffort) {
        public boolean nativeEngine() { return "codex".equals(harness) || "claude".equals(harness); }
    }
    /** 携带原生会话标识与是否成功续接结果的执行返回值，供跨轮持久会话复用。 */
    public record RunResult(String answer, String sessionId, boolean resumed) { }
    public record Probe(HarnessDescriptor descriptor, List<ModelEntry> models, Instant at) { }
    public static boolean supports(String id) { return "codex".equals(id) || "claude".equals(id); }
    public Probe probe(String id) {
        if (!properties.isEnabled()) return result(id, HarnessDescriptor.Status.UNAVAILABLE, "引擎接入已关闭", List.of());
        Probe cached = cache.get(id);
        if (cached != null && cached.at().plusMillis(properties.getProbeCacheMs()).isAfter(Instant.now())) return cached;
        // 按引擎细粒度加锁，探测 Claude 时不阻塞 Codex
        synchronized (probeLocks.computeIfAbsent(id, ignored -> new Object())) {
            Probe old = cache.get(id);
            if (old != null && old.at().plusMillis(properties.getProbeCacheMs()).isAfter(Instant.now())) return old;
            Probe value;
            try (Channel ch = open(id, Path.of(System.getProperty("java.io.tmpdir")))) {
                List<ModelEntry> models = new ArrayList<>();
                long until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(Math.max(500, properties.getProbeTimeoutMs()));
                if (id.equals("codex")) {
                    ch.codexInit(until);
                    String cursor = null;
                    do {
                        ObjectNode params = json.createObjectNode();
                        if (cursor != null) params.put("cursor", cursor);
                        JsonNode response = ch.rpc("model/list", params, until).path("result");
                        for (JsonNode m : response.path("data")) if (!m.path("hidden").asBoolean()) {
                            List<String> efforts = new ArrayList<>();
                            for (JsonNode e : m.path("supportedReasoningEfforts")) efforts.add(e.path("reasoningEffort").asText());
                            models.add(new ModelEntry(m.path("id").asText(), m.path("displayName").asText(m.path("id").asText()),
                                    m.path("isDefault").asBoolean(), null, null, efforts));
                        }
                        cursor = response.path("nextCursor").isTextual() ? response.path("nextCursor").asText() : null;
                        if (models.size() > 2000) throw new IOException("模型目录过大");
                    } while (cursor != null && !cursor.isBlank());
                } else {
                    JsonNode data = ch.claudeInit(until);
                    for (JsonNode m : data.path("models")) {
                        List<String> efforts = new ArrayList<>();
                        for (JsonNode e : m.path("supportedEffortLevels")) efforts.add(e.asText());
                        String label = m.path("resolvedModel").asText(m.path("displayName").asText(m.path("value").asText()));
                        models.add(new ModelEntry(m.path("value").asText(), label, "default".equals(m.path("value").asText()), null, null, efforts));
                    }
                }
                value = result(id, models.isEmpty() ? HarnessDescriptor.Status.MISCONFIGURED : HarnessDescriptor.Status.AVAILABLE,
                        models.isEmpty() ? "程序已找到，但未能读取可用模型，请检查本机引擎配置" : "已载入本机配置，连接与登录将在实际请求时验证", models);
            } catch (Exception ex) {
                value = result(id, HarnessDescriptor.Status.UNAVAILABLE, "无法载入本机引擎：" + ex.getMessage(), List.of());
            }
            cache.put(id, value);
            return value;
        }
    }
    public void refresh() { cache.clear(); }
    private Probe result(String id, HarnessDescriptor.Status status, String note, List<ModelEntry> models) {
        return new Probe(new HarnessDescriptor(id, id.equals("codex") ? "Codex" : "Claude Code", "headless", status,
                null, note, new HarnessCapabilities(HarnessCapabilities.Streaming.TOKEN, HarnessCapabilities.Cancel.PROCESS,
                true, true, false)), List.copyOf(models), Instant.now());
    }
    public void validate(Selection s) {
        if (s == null || !supports(s.harness())) throw new IllegalArgumentException("未知引擎");
        Probe p = probe(s.harness());
        if (p.descriptor().status() != HarnessDescriptor.Status.AVAILABLE) throw new IllegalArgumentException(p.descriptor().note());
        if (s.model() != null && p.models().stream().noneMatch(m -> m.id().equals(s.model()))) throw new IllegalArgumentException("模型不在所选引擎的目录中");
        if (s.reasoningEffort() != null && !List.of("low", "medium", "high", "xhigh", "max", "ultra").contains(s.reasoningEffort())) throw new IllegalArgumentException("无效的推理强度");
    }
    public static String effort(Selection s, List<ModelEntry> models) {
        if (s.reasoningEffort() == null) return null;
        List<String> supported = models.stream().filter(m -> m.id().equals(s.model()) || (s.model() == null && m.isDefault()))
                .findFirst().map(ModelEntry::reasoningEfforts).orElse(List.of());
        List<String> levels = List.of("low", "medium", "high", "xhigh", "max", "ultra");
        for (int i = levels.indexOf(s.reasoningEffort()); i >= 0; i--) if (supported.contains(levels.get(i))) return levels.get(i);
        return supported.isEmpty() ? null : supported.getFirst();
    }
    public String run(Selection s, Path cwd, String prompt, List<DshSdkSession.InlineImage> images,
                      DshSdkSession.Listener listener, Duration budget, Consumer<DshProcess> registered) throws IOException {
        return runDetailed(s, cwd, prompt, images, listener, budget, registered, false, null).answer();
    }

    /** 制作自检需监听本机渲染端口，原生技能也会读取素材/配音服务；文件写入仍限工作副本及临时目录。 */
    public String runCreation(Selection s, Path cwd, String prompt, List<DshSdkSession.InlineImage> images,
                              DshSdkSession.Listener listener, Duration budget, Consumer<DshProcess> registered) throws IOException {
        return runDetailed(s, cwd, prompt, images, listener, budget, registered, true, null).answer();
    }

    public RunResult runCreationSession(Selection s, Path cwd, String prompt, String fallbackPrompt,
                                        List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                        Duration budget, Consumer<DshProcess> registered, String resumeSessionId) throws IOException {
        return runCreationSession(s, cwd, prompt, fallbackPrompt, images, listener, budget, registered, resumeSessionId, null);
    }

    /**
     * 带原生会话续接（Codex {@code thread/resume}、Claude Code {@code --resume}）、三引擎常驻热进程池与
     * 协议级取消注册（{@code cancelKey}）的创作调用。
     */
    public RunResult runCreationSession(Selection s, Path cwd, String prompt, String fallbackPrompt,
                                        List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                        Duration budget, Consumer<DshProcess> registered, String resumeSessionId,
                                        String cancelKey) throws IOException {
        return runCreationSessionLazy(s, cwd, prompt, () -> fallbackPrompt, images, listener, budget, registered, resumeSessionId, cancelKey);
    }

    /**
     * 支持懒加载回退上下文的原生持久会话调用：命中原生 resume 且续接成功时绝不触发昂贵的回退检索/拼装，
     * 仅在首次建会话或旧会话失效降级新会话时才调用 {@code fallbackPromptSupplier}。
     */
    public RunResult runCreationSessionLazy(Selection s, Path cwd, String prompt,
                                            java.util.function.Supplier<String> fallbackPromptSupplier,
                                            List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                            Duration budget, Consumer<DshProcess> registered, String resumeSessionId,
                                            String cancelKey) throws IOException {
        return runCreationSessionLazy(s, cwd, prompt, fallbackPromptSupplier, images, listener, budget, registered, resumeSessionId, cancelKey, false);
    }

    /**
     * 支持只读 Plan 协议权限（{@code readOnlyPlan=true} 时 Claude 使用 {@code --permission-mode plan} 并拒绝写/执行工具，
     * Codex 使用 {@code sandbox: "read-only"} + {@code collaborationMode: plan}）的原生持久会话调用。
     */
    public RunResult runCreationSessionLazy(Selection s, Path cwd, String prompt,
                                            java.util.function.Supplier<String> fallbackPromptSupplier,
                                            List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                            Duration budget, Consumer<DshProcess> registered, String resumeSessionId,
                                            String cancelKey, boolean readOnlyPlan) throws IOException {
        boolean creationNetwork = !readOnlyPlan;
        boolean hasResume = resumeSessionId != null && !resumeSessionId.isBlank();
        if (!hasResume) {
            String fallbackPrompt = fallbackPromptSupplier == null ? null : fallbackPromptSupplier.get();
            String effectivePrompt = (fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
            return runDetailed(s, cwd, effectivePrompt, null, images, listener, budget, registered, creationNetwork, readOnlyPlan, null, cancelKey);
        }
        if ("claude".equals(s.harness())) {
            try {
                return runDetailed(s, cwd, prompt, null, images, listener, budget, registered, creationNetwork, readOnlyPlan, resumeSessionId, cancelKey);
            } catch (CancelledIOException cancelled) {
                throw cancelled;
            } catch (IOException resumeFailure) {
                // 若是用户主动中断则直接向上抛出，不重启新会话；仅在旧 session 不可用时自动回退新会话
                if (Thread.currentThread().isInterrupted()) throw resumeFailure;
                String fallbackPrompt = fallbackPromptSupplier == null ? null : fallbackPromptSupplier.get();
                String effectivePrompt = (fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
                return runDetailed(s, cwd, effectivePrompt, null, images, listener, budget, registered, creationNetwork, readOnlyPlan, null, cancelKey);
            }
        }
        return runDetailed(s, cwd, prompt, fallbackPromptSupplier, images, listener, budget, registered, creationNetwork, readOnlyPlan, resumeSessionId, cancelKey);
    }

    private RunResult runDetailed(Selection s, Path cwd, String prompt, List<DshSdkSession.InlineImage> images,
                                  DshSdkSession.Listener listener, Duration budget, Consumer<DshProcess> registered,
                                  boolean creationNetwork, String resumeSessionId) throws IOException {
        return runDetailed(s, cwd, prompt, (java.util.function.Supplier<String>) null, images, listener, budget, registered, creationNetwork, false, resumeSessionId, null);
    }

    private RunResult runDetailed(Selection s, Path cwd, String prompt, java.util.function.Supplier<String> fallbackPromptSupplier,
                                  List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                  Duration budget, Consumer<DshProcess> registered,
                                  boolean creationNetwork, boolean readOnlyPlan, String resumeSessionId, String cancelKey) throws IOException {
        validate(s);
        boolean unlimited = budget == null || budget.isZero() || budget.isNegative();
        long initUntil = System.nanoTime() + (unlimited ? Duration.ofSeconds(60) : budget).toNanos();
        long until = unlimited ? Channel.NO_DEADLINE : System.nanoTime() + budget.toNanos();
        String selectedEffort = effort(s, probe(s.harness()).models());
        String normCwd = cwd.toAbsolutePath().normalize().toString();
        String modelKey = s.model() == null ? "" : s.model();
        String effortKey = selectedEffort == null ? "" : selectedEffort;

        // Codex / Claude 长连接热进程复用：命中存活 Channel 时跳过冷启进程与初始化握手，Plan 与 Build 严格按 Key 隔离
        boolean warmHit = false;
        Channel ch = null;
        if (resumeSessionId != null && !resumeSessionId.isBlank()) {
            if ("codex".equals(s.harness())) {
                WarmChannel warm = codexPool.remove(new CodexPoolKey(normCwd, modelKey, effortKey, resumeSessionId, creationNetwork, readOnlyPlan));
                if (warm != null) {
                    if (warm.channel.process.isAlive()) { ch = warm.channel; warmHit = true; }
                    else warm.channel.close();
                }
            } else if ("claude".equals(s.harness())) {
                WarmChannel warm = claudePool.remove(new ClaudePoolKey(normCwd, modelKey, effortKey, resumeSessionId, creationNetwork, readOnlyPlan));
                if (warm != null) {
                    if (warm.channel.process.isAlive()) { ch = warm.channel; warmHit = true; }
                    else warm.channel.close();
                }
            }
        }
        if (ch == null) {
            ch = open(s.harness(), cwd, s, resumeSessionId, creationNetwork, readOnlyPlan);
        } else {
            // 重新激活热进程接收新一轮事件并清掉空闲态残帧
            ch.markIdle(false);
        }
        final Channel activeChannel = ch;
        boolean keepCodexWarm = false;
        CodexPoolKey finalCodexKey = null;
        boolean keepClaudeWarm = false;
        ClaudePoolKey finalClaudeKey = null;
        java.util.concurrent.atomic.AtomicBoolean cancelledByRegistry = new java.util.concurrent.atomic.AtomicBoolean(false);
        AutoCloseable cancelReg = () -> { };
        try {
            registered.accept(activeChannel.process);
            activeChannel.heartbeat = listener::onHeartbeat;
            listener.onTurnStarted(1);
            String answer;
            String activeSessionId = null;
            boolean resumed = false;
            if (s.harness().equals("codex")) {
                String thread = null;
                if (warmHit) {
                    thread = resumeSessionId;
                    resumed = true;
                } else {
                    activeChannel.codexInit(initUntil);
                    // 对标 T3 Code：创作执行态使用 danger-full-access 以允许无头 Chromium / Puppeteer / ffmpeg 正常启动，
                    // 只提问（Plan）严格使用 read-only，普通对话沿用 workspace-write。
                    String codexSandbox = readOnlyPlan ? "read-only" : (creationNetwork ? "danger-full-access" : "workspace-write");
                    if (resumeSessionId != null && !resumeSessionId.isBlank()) {
                        ObjectNode resumeParams = json.createObjectNode()
                                .put("threadId", resumeSessionId)
                                .put("cwd", cwd.toString())
                                .put("approvalPolicy", "never")
                                .put("sandbox", codexSandbox);
                        if (s.model() != null) resumeParams.put("model", s.model());
                        try {
                            String resumedId = activeChannel.rpc("thread/resume", resumeParams, initUntil).path("result").path("thread").path("id").asText();
                            if (!resumedId.isBlank()) {
                                thread = resumedId;
                                resumed = true;
                            }
                        } catch (IOException ignored) {
                            // 旧 Codex 线程不存在或不可恢复时自动开启新线程并使用回退上下文
                        }
                    }
                    if (thread == null || thread.isBlank()) {
                        ObjectNode params = json.createObjectNode().put("cwd", cwd.toString()).put("approvalPolicy", "never").put("sandbox", codexSandbox);
                        if (s.model() != null) params.put("model", s.model());
                        thread = activeChannel.rpc("thread/start", params, initUntil).path("result").path("thread").path("id").asText();
                        if (thread.isBlank()) throw new IOException("Codex 未返回会话身份");
                    }
                }
                activeSessionId = thread;
                final String activeThreadId = thread;
                final java.util.concurrent.atomic.AtomicReference<String> activeTurnId = new java.util.concurrent.atomic.AtomicReference<>();
                cancelReg = ActiveProcessRegistry.register(cancelKey, () -> {
                    cancelledByRegistry.set(true);
                    try {
                        ObjectNode params = json.createObjectNode().put("threadId", activeThreadId);
                        String tid = activeTurnId.get();
                        if (tid != null && !tid.isBlank()) params.put("turnId", tid);
                        activeChannel.send(json.createObjectNode().put("id", ++activeChannel.seq).put("method", "turn/interrupt").set("params", params));
                    } catch (IOException ignored) { }
                }, () -> {
                    cancelledByRegistry.set(true);
                    activeChannel.close();
                });

                String fallbackPrompt = (!resumed && fallbackPromptSupplier != null) ? fallbackPromptSupplier.get() : null;
                String effectivePrompt = (!resumed && fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
                ObjectNode turn = json.createObjectNode().put("threadId", thread);
                if (s.model() != null) turn.put("model", s.model());
                turn.put("summary", "auto");
                if (readOnlyPlan) {
                    turn.putObject("sandboxPolicy").put("type", "readOnly");
                    ObjectNode collab = turn.putObject("collaborationMode").put("mode", "plan");
                    ObjectNode settings = collab.putObject("settings");
                    if (s.model() != null) settings.put("model", s.model());
                    if (selectedEffort != null) settings.put("reasoning_effort", selectedEffort);
                } else if (creationNetwork) {
                    turn.putObject("sandboxPolicy").put("type", "dangerFullAccess");
                }
                var input = turn.putArray("input");
                input.addObject().put("type", "text").put("text", effectivePrompt);
                for (var image : images) input.addObject().put("type", "image").put("url", "data:" + image.mimeType() + ";base64," + image.base64());
                if (selectedEffort != null) turn.put("effort", selectedEffort);
                long turnStartReqId = ++activeChannel.seq;
                activeChannel.send(json.createObjectNode().put("id", turnStartReqId).put("method", "turn/start").set("params", turn));
                Map<String, String> texts = new LinkedHashMap<>();
                Map<String, String> finalTexts = new LinkedHashMap<>();
                boolean askedUserQuestion = false;
                boolean sawReasoningText = false;
                while (true) {
                    JsonNode frame = activeChannel.next(until);
                    if (frame.has("error")) throw new IOException(frame.path("error").path("message").asText("Codex 请求失败"));
                    if (frame.path("id").asLong(-1) == turnStartReqId && frame.has("result")) {
                        String startedTurnId = frame.path("result").path("turn").path("id").asText("");
                        if (!startedTurnId.isBlank()) activeTurnId.compareAndSet(null, startedTurnId);
                        continue;
                    }
                    String method = frame.path("method").asText(); JsonNode p = frame.path("params");
                    String eventThreadId = p.path("threadId").asText("");
                    boolean foreignThread = !eventThreadId.isBlank() && !eventThreadId.equals(activeThreadId);
                    // 原生服务端请求处理（含子代理线程的审批请求，避免子代理卡死在等待响应上）
                    if (frame.has("id") && frame.has("method")) {
                        if (isUserQuestionMethod(method)) {
                            if (!foreignThread) {
                                askedUserQuestion = true;
                                String callId = "ask-" + frame.path("id").asText("1");
                                listener.onToolCall(callId, "AskUserQuestion", p.toString());
                                listener.onToolResult(callId, "问题已呈现给用户，等待回复", false);
                            }
                            ObjectNode resp = json.createObjectNode();
                            resp.set("id", frame.get("id"));
                            ObjectNode answers = resp.putObject("result").putObject("answers");
                            if (p.path("questions").isArray()) {
                                for (JsonNode q : p.path("questions")) {
                                    String qid = q.path("id").asText("");
                                    if (!qid.isBlank()) {
                                        answers.putObject(qid).putArray("answers")
                                                .add("问题已呈现在用户界面，请简短总结并立即结束本轮，等待用户在下一轮回答。");
                                    }
                                }
                            }
                            activeChannel.send(resp);
                        } else if (isCodexApprovalMethod(method)) {
                            ObjectNode resp = json.createObjectNode();
                            resp.set("id", frame.get("id"));
                            String decision = readOnlyPlan
                                    ? "decline"
                                    : (creationNetwork
                                        ? (method.startsWith("item/") ? "acceptForSession" : "accept")
                                        : "decline");
                            resp.putObject("result").put("decision", decision);
                            activeChannel.send(resp);
                        } else {
                            activeChannel.send(json.createObjectNode().<ObjectNode>set("id", frame.get("id")).set("error", json.createObjectNode().put("code", -32601).put("message", "此入口尚不支持该交互请求：" + method)));
                        }
                        continue;
                    }
                    // 严格隔离 Codex 内置子代理（subagent）的独立子线程通知：
                    // 子代理的思考、文本、工具与 turn/completed 绝不能混入主对话流或提前截断主轮次。
                    if (foreignThread) continue;
                    if (method.equals("turn/started")) {
                        String startedTurnId = p.path("turn").path("id").asText("");
                        if (!startedTurnId.isBlank()) activeTurnId.set(startedTurnId);
                    }
                    if (method.equals("item/agentMessage/delta")) listener.onTextDelta(p.path("delta").asText());
                    if (method.equals("item/reasoning/summaryPartAdded") && sawReasoningText) {
                        listener.onThinkingDelta("\n\n");
                    }
                    if (method.equals("item/reasoning/summaryTextDelta") || method.equals("item/reasoning/textDelta")) {
                        String delta = p.path("delta").asText("");
                        if (!delta.isEmpty()) {
                            sawReasoningText = true;
                            listener.onThinkingDelta(delta);
                        }
                    }
                    if (method.equals("error")) listener.onDiagnostic("retry", p.path("error").path("message").asText("Codex 正在处理连接错误"));
                    if (method.equals("thread/compacted")) listener.onDiagnostic("compacted", "上下文已自动压缩整理，继续当前任务。");
                    if (method.equals("item/started") || method.equals("item/completed")) {
                        JsonNode item = p.path("item"); String type = item.path("type").asText(); String itemId = item.path("id").asText();
                        if (type.equals("agentMessage") && method.equals("item/completed")) {
                            texts.put(itemId, item.path("text").asText());
                            if ("final_answer".equals(item.path("phase").asText())) finalTexts.put(itemId, item.path("text").asText());
                        }
                        else if (CODEX_TOOL_ITEMS.contains(type)) {
                            if (method.equals("item/started")) listener.onToolCall(itemId, type, extractCodexToolArgs(item));
                            else listener.onToolResult(itemId, extractCodexToolResult(item), "failed".equals(item.path("status").asText()));
                        }
                    }
                    if (method.equals("turn/completed")) {
                        String completedTurnId = p.path("turn").path("id").asText("");
                        String currentTurnId = activeTurnId.get();
                        if (currentTurnId != null && !currentTurnId.isBlank()
                                && !completedTurnId.isBlank() && !completedTurnId.equals(currentTurnId)) {
                            continue;
                        }
                        String status = p.path("turn").path("status").asText();
                        if (!status.equals("completed")) throw new IOException(p.path("turn").path("error").path("message").asText("Codex 任务未完成：" + status));
                        break;
                    }
                }
                // 公开阶段说明仍经delta保留在过程记录；最终回复只用协议标明的结论，旧引擎无phase时兼容原行为。
                answer = String.join("\n\n", (finalTexts.isEmpty() ? texts : finalTexts).values());
                if (answer.isBlank() && askedUserQuestion) {
                    answer = "请先在下方卡片中确认几个问题，确认后我立即继续。";
                }
                if ((creationNetwork || readOnlyPlan) && !thread.isBlank()) {
                    keepCodexWarm = true;
                    finalCodexKey = new CodexPoolKey(normCwd, modelKey, effortKey, thread, creationNetwork, readOnlyPlan);
                }
            } else {
                if (!warmHit) {
                    activeChannel.claudeInit(initUntil);
                }
                cancelReg = ActiveProcessRegistry.register(cancelKey, () -> {
                    cancelledByRegistry.set(true);
                    try {
                        activeChannel.control("interrupt", json.createObjectNode());
                    } catch (IOException ignored) { }
                }, () -> {
                    cancelledByRegistry.set(true);
                    activeChannel.close();
                });

                resumed = resumeSessionId != null && !resumeSessionId.isBlank();
                activeSessionId = resumed ? resumeSessionId : null;
                ObjectNode user = json.createObjectNode().put("type", "user").put("session_id", resumed ? resumeSessionId : "");
                user.putNull("parent_tool_use_id");
                var content = user.putObject("message").put("role", "user").putArray("content");
                content.addObject().put("type", "text").put("text", prompt);
                for (var image : images) content.addObject().put("type", "image").putObject("source").put("type", "base64").put("media_type", image.mimeType()).put("data", image.base64());
                activeChannel.send(user);
                StringBuilder full = new StringBuilder();
                boolean askedUserQuestion = false;
                while (true) {
                    JsonNode frame = activeChannel.next(until); String type = frame.path("type").asText();
                    String sid = frame.path("session_id").asText("");
                    if (!sid.isBlank()) activeSessionId = sid;
                    if (type.equals("stream_event")) {
                        JsonNode event = frame.path("event");
                        if (event.path("type").asText().equals("content_block_delta")) {
                            String deltaType = event.path("delta").path("type").asText();
                            if (deltaType.equals("text_delta")) listener.onTextDelta(event.path("delta").path("text").asText());
                            else if (deltaType.equals("thinking_delta")) {
                                String thinking = event.path("delta").path("thinking").asText("");
                                if (!thinking.isEmpty()) listener.onThinkingDelta(thinking);
                            }
                        }
                    }
                    if (type.equals("assistant")) for (JsonNode block : frame.path("message").path("content")) {
                        if (block.path("type").asText().equals("text")) full.append(block.path("text").asText()).append('\n');
                        if (block.path("type").asText().equals("tool_use")) {
                            String toolName = block.path("name").asText();
                            if (isUserQuestionMethod(toolName)) askedUserQuestion = true;
                            listener.onToolCall(block.path("id").asText(), toolName, block.path("input").toString());
                        }
                    }
                    if (type.equals("user")) for (JsonNode block : frame.path("message").path("content")) {
                        if (block.path("type").asText().equals("tool_result")) {
                            listener.onToolResult(block.path("tool_use_id").asText(), extractClaudeToolResult(block.path("content")), block.path("is_error").asBoolean());
                        }
                    }
                    if (type.equals("control_request")) {
                        JsonNode req = frame.path("request");
                        String toolName = req.path("tool_name").asText("");
                        if (isUserQuestionMethod(toolName)) {
                            askedUserQuestion = true;
                            String callId = "ask-" + frame.path("request_id").asText("1");
                            listener.onToolCall(callId, "AskUserQuestion", req.path("input").toString());
                            listener.onToolResult(callId, "问题已呈现给用户，等待回复", false);
                            activeChannel.send(json.createObjectNode().put("type", "control_response").set("response",
                                    json.createObjectNode().put("subtype", "success")
                                            .put("request_id", frame.path("request_id").asText())
                                            .set("response", json.createObjectNode().put("behavior", "deny")
                                                    .put("message", "结构化问题已直接呈现在用户界面，请简短总结并结束本轮等待用户在下一轮作答。"))));
                        } else if (readOnlyPlan) {
                            // 只提问（Plan）只读模式：禁止模型借工具修改文件或执行写命令
                            activeChannel.send(json.createObjectNode().put("type", "control_response").set("response",
                                    json.createObjectNode().put("subtype", "success")
                                            .put("request_id", frame.path("request_id").asText())
                                            .set("response", json.createObjectNode().put("behavior", "deny")
                                                    .put("message", "当前为只提问（Plan）只读模式，仅允许调查与回答，禁止修改文件或执行写操作。"))));
                        } else if (creationNetwork) {
                            // 创作执行态对齐 T3 Code Full Access：放行脚本/工具调用，不再一刀切 deny 捆住 Claude Code
                            ObjectNode allow = json.createObjectNode().put("behavior", "allow");
                            if (!req.path("input").isMissingNode() && !req.path("input").isNull()) {
                                allow.set("updatedInput", req.path("input"));
                            }
                            activeChannel.send(json.createObjectNode().put("type", "control_response").set("response",
                                    json.createObjectNode().put("subtype", "success")
                                            .put("request_id", frame.path("request_id").asText())
                                            .set("response", allow)));
                        } else {
                            activeChannel.send(json.createObjectNode().put("type", "control_response").set("response", json.createObjectNode().put("subtype", "success").put("request_id", frame.path("request_id").asText()).set("response", json.createObjectNode().put("behavior", "deny").put("message", "需要用户在本机引擎配置中批准此操作"))));
                        }
                    }
                    if (type.equals("system") && frame.path("subtype").asText().equals("api_retry")) {
                        listener.onDiagnostic("retry", "本机引擎正在重试模型请求，请检查其连接和模型配置。");
                    }
                    if (type.equals("result")) {
                        if (!frame.path("permission_denials").isMissingNode() && !frame.path("permission_denials").isEmpty()) {
                            listener.onDiagnostic("permissions", "部分操作被本机引擎权限拒绝，请核对回复与工程结果。");
                        }
                        if (frame.path("is_error").asBoolean()) throw new IOException(frame.path("result").asText(frame.path("errors").toString()));
                        // Include public phase messages, followed by the final response (no duplicated final block).
                        answer = full.toString().strip();
                        if (answer.isBlank()) answer = frame.path("result").asText();
                        if (answer.isBlank() && askedUserQuestion) {
                            answer = "请先在下方卡片中确认几个问题，确认后我立即继续。";
                        }
                        break;
                    }
                }
                if ((creationNetwork || readOnlyPlan) && activeSessionId != null && !activeSessionId.isBlank()) {
                    keepClaudeWarm = true;
                    finalClaudeKey = new ClaudePoolKey(normCwd, modelKey, effortKey, activeSessionId, creationNetwork, readOnlyPlan);
                }
            }
            if (answer.isBlank()) throw new IOException("引擎结束但没有返回回复");
            listener.onTurnEnded(false, null);
            return new RunResult(answer, activeSessionId, resumed);
        } catch (IOException failure) {
            if (cancelledByRegistry.get()) {
                throw new CancelledIOException(failure.getMessage() == null ? "任务已取消" : failure.getMessage(), failure);
            }
            throw failure;
        } finally {
            try { cancelReg.close(); } catch (Exception ignored) { }
            if (keepCodexWarm && finalCodexKey != null) {
                releaseChannel(codexPool, finalCodexKey, activeChannel);
            } else if (keepClaudeWarm && finalClaudeKey != null) {
                releaseChannel(claudePool, finalClaudeKey, activeChannel);
            } else {
                activeChannel.close();
            }
        }
    }

    private static boolean isUserQuestionMethod(String name) {
        if (name == null || name.isBlank()) return false;
        String lower = name.toLowerCase(Locale.ROOT);
        return lower.equals("askuserquestion")
                || lower.equals("ask_user_question")
                || lower.equals("ask_user")
                || lower.contains("requestuserinput")
                || lower.contains("request_user_input");
    }
    private Channel open(String id, Path cwd) throws IOException { return open(id, cwd, null, null, false, false); }
    private Channel open(String id, Path cwd, Selection selection, String resumeSessionId, boolean creationNetwork, boolean readOnlyPlan) throws IOException {
        List<String> command = new ArrayList<>(command(id));
        String claudePermissionMode = readOnlyPlan ? "plan" : (creationNetwork ? "bypassPermissions" : "acceptEdits");
        if (id.equals("codex")) command.add("app-server");
        else Collections.addAll(command, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", claudePermissionMode);
        if (id.equals("claude")) {
            if (resumeSessionId != null && !resumeSessionId.isBlank()) {
                Collections.addAll(command, "--resume", resumeSessionId);
            }
            if (selection != null) {
                if (selection.model() != null) Collections.addAll(command, "--model", selection.model());
                String effort = effort(selection, probe(id).models());
                if (effort != null) Collections.addAll(command, "--effort", effort);
            }
        }
        ProcessBuilder builder = new ProcessBuilder(command).directory(cwd.toFile());
        Map<String, String> environment = builder.environment();
        environment.remove("ELECTRON_RUN_AS_NODE");
        // 与 DshLauncher 对齐：清理 Electron 可能注入的冲突 LD_LIBRARY_PATH 并前置随桌面端附带的 ffmpeg
        environment.remove("LD_LIBRARY_PATH");
        applyBundledFfmpeg(environment);
        apiUrl.applyTo(environment);
        return new Channel(builder.start());
    }

    private void applyBundledFfmpeg(Map<String, String> environment) {
        if (configuredFfmpeg.isEmpty()) return;
        try {
            Path bin = Path.of(configuredFfmpeg);
            if (!bin.isAbsolute() || !Files.isRegularFile(bin)) return;
            Path dir = bin.toAbsolutePath().normalize().getParent();
            if (dir == null || !Files.isDirectory(dir)) return;
            environment.putIfAbsent("FFMPEG", bin.toAbsolutePath().normalize().toString());
            String sep = File.pathSeparator;
            String currentPath = environment.getOrDefault("PATH", "");
            String prefix = dir.toString();
            if (currentPath.isEmpty()) {
                environment.put("PATH", prefix);
            } else if (!currentPath.equals(prefix) && !currentPath.startsWith(prefix + sep)) {
                environment.put("PATH", prefix + sep + currentPath);
            }
        } catch (RuntimeException ignored) { }
    }
    List<String> command(String id) throws IOException {
        String configured = id.equals("codex") ? properties.getCodexBin() : properties.getClaudeBin();
        if (configured != null && !configured.isBlank()) return List.of(configured);
        if (id.equals("codex")) {
            String runtime = System.getenv("CODEX_APP_RUNTIME_CLI_PATH");
            if (runtime != null && Files.isExecutable(Path.of(runtime))) return List.of(runtime);
            Path home = Path.of(System.getProperty("user.home"));
            for (Path candidate : List.of(Path.of("/usr/lib/chatgpt/resources/codex"),
                    Path.of("/Applications/Codex.app/Contents/Resources/codex"), home.resolve(".local/share/codex/codex"))) {
                if (Files.isExecutable(candidate)) return List.of(candidate.toString());
            }
        }
        List<Path> dirs = new ArrayList<>();
        for (String dir : System.getenv().getOrDefault("PATH", "").split(java.util.regex.Pattern.quote(File.pathSeparator))) if (!dir.isBlank()) dirs.add(Path.of(dir));
        Path home = Path.of(System.getProperty("user.home"));
        for (String relative : List.of(".local/bin", ".npm-global/bin", ".cargo/bin", "AppData/Roaming/npm")) dirs.add(home.resolve(relative));
        String bin = id.equals("codex") ? "codex" : "claude";
        for (Path dir : dirs) {
            Path file = dir.resolve(bin);
            if (!Files.isExecutable(file)) continue;
            // Common ACP packaging installs a wrapper named codex. Use its bundled genuine CLI.
            if (id.equals("codex")) {
                try {
                    Path real = file.toRealPath();
                    for (Path parent = real.getParent(); parent != null; parent = parent.getParent()) {
                        Path nested = parent.resolve("node_modules/@openai/codex/bin/codex.js");
                        if (Files.isRegularFile(nested)) return List.of("node", nested.toString());
                        if (parent.equals(home)) break;
                    }
                } catch (IOException brokenLink) {
                    continue;
                }
            }
            return List.of(file.toString());
        }
        throw new IOException("找不到 " + bin + "，请先安装或配置可执行文件路径");
    }

    private static final Set<String> CODEX_TOOL_ITEMS = Set.of(
            "commandExecution", "fileChange", "mcpToolCall", "webSearch",
            "imageView", "dynamicToolCall", "collabAgentToolCall", "plan", "imageGeneration");

    private static boolean isCodexApprovalMethod(String method) {
        if (method == null || method.isBlank()) return false;
        return method.equals("item/commandExecution/requestApproval")
                || method.equals("item/fileChange/requestApproval")
                || method.equals("execCommandApproval")
                || method.equals("applyPatchApproval");
    }

    private static String extractCodexToolArgs(JsonNode item) {
        if (item == null || item.isMissingNode()) return "";
        if (item.has("command")) return item.path("command").asText("");
        if (item.has("query")) return item.path("query").asText("");
        if (item.has("changes")) return item.path("changes").toString();
        if (item.has("tool")) {
            String tool = item.path("tool").asText("");
            JsonNode args = item.path("arguments");
            return args.isMissingNode() || args.isNull() ? tool : tool + " " + args.toString();
        }
        if (item.has("path")) return item.path("path").asText("");
        if (item.has("imagePath")) return item.path("imagePath").asText("");
        if (item.has("prompt")) return item.path("prompt").asText("");
        if (item.has("text")) return item.path("text").asText("");
        return "";
    }

    private static String extractCodexToolResult(JsonNode item) {
        if (item == null || item.isMissingNode()) return "";
        if (item.has("aggregatedOutput")) return item.path("aggregatedOutput").asText("");
        if (item.has("result")) return item.path("result").isTextual() ? item.path("result").asText("") : item.path("result").toString();
        if ("imageView".equals(item.path("type").asText())) {
            String path = item.path("path").asText(item.path("imagePath").asText(""));
            return path.isBlank() ? "已审看图片" : "已审看图片：" + path;
        }
        if ("fileChange".equals(item.path("type").asText()) && item.path("changes").isArray()) {
            List<String> paths = new ArrayList<>();
            for (JsonNode c : item.path("changes")) {
                String p = c.path("path").asText("");
                if (!p.isBlank()) paths.add(p);
            }
            if (!paths.isEmpty()) return "已更新 " + String.join(", ", paths);
        }
        return item.path("status").asText("");
    }

    private static String extractClaudeToolResult(JsonNode content) {
        if (content == null || content.isMissingNode() || content.isNull()) return "";
        if (content.isTextual()) return content.asText("");
        if (content.isArray()) {
            StringBuilder sb = new StringBuilder();
            for (JsonNode part : content) {
                String text = part.isTextual() ? part.asText("") : part.path("text").asText("");
                if (!text.isEmpty()) {
                    if (!sb.isEmpty()) sb.append('\n');
                    sb.append(text);
                }
            }
            return sb.toString();
        }
        return content.toString();
    }

    private final class Channel implements AutoCloseable {
        static final long NO_DEADLINE = Long.MIN_VALUE;
        final DshProcess process;
        final BlockingQueue<JsonNode> frames = new LinkedBlockingQueue<>(2048);
        volatile boolean eof;
        volatile boolean idle;
        final Thread reader;
        long seq = 0;
        long lastHeartbeat = System.nanoTime();
        Runnable heartbeat = () -> { };
        Channel(Process raw) throws IOException {
            process = new DshProcess(raw, true); process.drainStderr(8, null);
            reader = Thread.ofVirtual().start(() -> {
                try { String line; while ((line = process.openStdout().readLine()) != null) { if (idle) continue; try { JsonNode frame = json.readTree(line); if (frame != null && !idle) frames.put(frame); } catch (InterruptedException ex) { Thread.currentThread().interrupt(); break; } catch (IOException ignored) { } } }
                catch (IOException ignored) { } finally { eof = true; }
            });
        }
        void markIdle(boolean value) {
            this.idle = value;
            this.frames.clear();
        }
        void send(JsonNode frame) throws IOException { process.writeLine((ObjectNode)frame); }
        JsonNode next(long until) throws IOException {
            try {
                while (until == NO_DEADLINE || System.nanoTime() - until < 0) {
                    JsonNode frame = frames.poll(100, TimeUnit.MILLISECONDS);
                    if (System.nanoTime() - lastHeartbeat > TimeUnit.SECONDS.toNanos(10)) {
                        lastHeartbeat = System.nanoTime(); heartbeat.run();
                    }
                    if (frame != null) return frame;
                    if (eof) throw new IOException("引擎进程已退出，请检查登录、模型与权限配置");
                }
                throw new IOException("引擎响应超时");
            } catch (InterruptedException ex) { Thread.currentThread().interrupt(); throw new IOException("操作中断", ex); }
        }
        JsonNode rpc(String method, JsonNode params, long until) throws IOException {
            long id = ++seq; send(json.createObjectNode().put("id", id).put("method", method).set("params", params));
            while (true) { JsonNode f = next(until); if (f.path("id").asLong(-1) == id) { if (f.has("error")) throw new IOException(f.path("error").path("message").asText()); return f; } }
        }
        void codexInit(long until) throws IOException {
            ObjectNode params = json.createObjectNode();
            params.putObject("clientInfo").put("name", "fengmotion").put("version", "0.1.3");
            params.putObject("capabilities").put("experimentalApi", true);
            rpc("initialize", params, until);
            send(json.createObjectNode().put("method", "initialized"));
        }
        void control(String subtype, ObjectNode data) throws IOException {
            data.put("subtype", subtype);
            send(json.createObjectNode().put("type", "control_request").put("request_id", Long.toString(++seq)).set("request", data));
        }
        JsonNode claudeInit(long until) throws IOException {
            control("initialize", json.createObjectNode());
            while (true) { JsonNode f = next(until); if (f.path("type").asText().equals("control_response")) { if (!f.path("response").path("subtype").asText().equals("success")) throw new IOException("Claude Code 初始化失败"); return f.path("response").path("response"); } }
        }
        @Override public void close() { process.close(); reader.interrupt(); }
    }

    private static final class CancelledIOException extends IOException {
        CancelledIOException(String message, Throwable cause) { super(message, cause); }
    }
}
