package com.fengmotion.server.harness.client;

import java.util.concurrent.locks.ReentrantLock;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessCapabilities;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.harness.domain.PermissionMode;
import com.fengmotion.server.harness.service.HarnessService;
import com.fengmotion.server.harness.service.HarnessService.ModelEntry;
import lombok.extern.slf4j.Slf4j;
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
@Slf4j
@Component
public class NativeHarnesses {
    private final ObjectMapper json;
    private final AcpHarnesses acp;
    private final HarnessProperties properties;
    private final LocalApiUrl apiUrl;
    private final String configuredFfmpeg;
    private final Map<String, Probe> cache = new ConcurrentHashMap<>();
    private final Map<String, ReentrantLock> probeLocks = new ConcurrentHashMap<>();
    /** Codex / Claude 长连接热进程池（按 cwd + model + effort + session + 权限模式严格隔离复用，空闲自动回收，退出统一释放）。 */
    private record CodexPoolKey(String cwd, String model, String effort, String threadId, boolean creationNetwork, PermissionMode permissionMode) { }
    private record ClaudePoolKey(String cwd, String model, String effort, String mode, String sessionId, boolean creationNetwork, PermissionMode permissionMode) { }

    public NativeHarnesses(ObjectMapper json, HarnessProperties properties, LocalApiUrl apiUrl) {
        this(json, properties, apiUrl, "");
    }

    @Autowired
    public NativeHarnesses(ObjectMapper json, HarnessProperties properties, LocalApiUrl apiUrl,
                           @Value("${fengmotion.asset.ffmpeg:}") String configuredFfmpeg) {
        this.json = json;
        this.acp = new AcpHarnesses((id, cwd, argument) -> {
            var args = new ArrayList<>(command(id));
            args.add(argument);
            return processBuilder(args, cwd);
        }, json);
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
        ch.heartbeat = () -> { };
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

    /** 驱逐并关闭仍持有同一 Codex 线程的其他热进程，避免跨权限/目录/模型续接时自我抢锁报 ACTIVE_WRITER。 */
    private void evictCodexThread(String threadId) {
        if (threadId == null || threadId.isBlank()) return;
        for (var key : new ArrayList<>(codexPool.keySet())) {
            if (threadId.equals(key.threadId())) {
                WarmChannel stale = codexPool.remove(key);
                if (stale != null) {
                    try { stale.channel.close(); } catch (RuntimeException ignored) { }
                }
            }
        }
    }

    /** 驱逐并关闭仍持有同一 Claude 会话的其他热进程，避免参数切换后残留旧常驻进程。 */
    private void evictClaudeSession(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) return;
        for (var key : new ArrayList<>(claudePool.keySet())) {
            if (sessionId.equals(key.sessionId())) {
                WarmChannel stale = claudePool.remove(key);
                if (stale != null) {
                    try { stale.channel.close(); } catch (RuntimeException ignored) { }
                }
            }
        }
    }
    public record Selection(String harness, String model, String reasoningEffort, String executionMode, PermissionMode permissionMode) {
        public Selection(String harness, String model, String effort, String executionMode) {
            this(harness, model, effort, executionMode, null);
        }
        public Selection(String harness, String model, String reasoningEffort) {
            this(harness, model, reasoningEffort, null);
        }
        public boolean nativeEngine() { return HarnessEngine.selected(harness) != HarnessEngine.DSH; }
    }
    /** 携带原生会话标识与是否成功续接结果的执行返回值，供跨轮持久会话复用。 */
    public record RunResult(String answer, String sessionId, boolean resumed) { }
    /** 手动压缩上下文的结果：携带引擎返回的新上下文水位（如可用）。 */
    public record CompactResult(boolean compacted, String harness, String message, long promptTokens, long contextWindow) { }
    /** 从本地原生会话文件回读到的最近上下文水位（字段未知时为 -1）。 */
    public record SessionUsage(long promptTokens, long cacheReadTokens, long contextWindow) { }
    public record Probe(HarnessDescriptor descriptor, List<ModelEntry> models, Instant at, String reasonCode, boolean stale) {
        public Probe(HarnessDescriptor descriptor, List<ModelEntry> models, Instant at) {
            this(descriptor, models, at, null, false);
        }
    }
    public static boolean supports(String id) {
        return HarnessEngine.find(id).filter(e -> e != HarnessEngine.DSH).isPresent();
    }

    public List<ModelEntry> options(String id, String model) throws IOException {
        if (!HarnessEngine.selected(id).acp()) throw new IllegalArgumentException("该引擎不使用 ACP");
        validate(new Selection(id, model, null));
        return acp.options(id, model, Duration.ofMillis(properties.opencodeOptionsBudgetMs()));
    }
    public Probe probe(String id) {
        if (!supports(id)) throw new IllegalArgumentException("未知引擎");
        var engine = HarnessEngine.selected(id);
        if (!properties.isEnabled()) return result(id, HarnessDescriptor.Status.UNAVAILABLE, "引擎接入已关闭", List.of());
        Probe cached = cache.get(id);
        if (cached != null && cached.at().plusMillis(properties.getProbeCacheMs()).isAfter(Instant.now())) return cached;
        // 按引擎细粒度加锁，探测 Claude 时不阻塞 Codex
        var probeLock = probeLocks.computeIfAbsent(id, ignored -> new ReentrantLock());
        probeLock.lock();
        try {
            Probe old = cache.get(id);
            if (old != null && old.at().plusMillis(properties.getProbeCacheMs()).isAfter(Instant.now())) return old;
            Probe value = engine.acp() ? acp.probe(engine, properties.opencodeProbeBudgetMs()) : probeNative(id);
            if (value.descriptor().status() != HarnessDescriptor.Status.AVAILABLE && old != null && !old.models().isEmpty()) {
                value = new Probe(value.descriptor(), old.models(), value.at(), value.reasonCode(), true);
            }
            cache.put(id, value);
            return value;
        } finally { probeLock.unlock(); }
    }

    // 只消费当前 CLI 公开的能力，模型名、厂商别名和账号套餐均不作为推断依据。
    static List<String> codexModes(JsonNode model) {
        for (JsonNode tier : model.path("serviceTiers")) {
            if ("priority".equals(tier.path("id").asText())) return List.of("standard", "fast");
        }
        for (JsonNode speed : model.path("additionalSpeedTiers")) {
            if ("fast".equals(speed.asText())) return List.of("standard", "fast");
        }
        return List.of("standard");
    }

    static List<String> claudeModes(JsonNode init, JsonNode model, List<String> efforts) {
        var modes = new ArrayList<>(List.of("standard"));
        String reason = init.path("fast_mode_disabled_reason").asText("");
        if (model.path("supportsFastMode").asBoolean() && (reason.isBlank() || "sdk_opt_in_required".equals(reason))) {
            modes.add("fast");
        }
        if (efforts.contains("xhigh")) {
            for (JsonNode cmd : init.path("commands")) {
                if ("workflow-launch-exec".equals(cmd.path("name").asText())) {
                    modes.add("ultracode");
                    break;
                }
            }
        }
        return List.copyOf(modes);
    }

    private Probe probeNative(String id) {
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
                                m.path("isDefault").asBoolean(), null, null, efforts, codexModes(m)));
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
                    models.add(new ModelEntry(m.path("value").asText(), label, "default".equals(m.path("value").asText()), null, null, efforts, claudeModes(data, m, efforts)));
                }
            }
            return result(id, models.isEmpty() ? HarnessDescriptor.Status.MISCONFIGURED : HarnessDescriptor.Status.AVAILABLE,
                    models.isEmpty() ? "程序已找到，但未能读取可用模型，请检查本机引擎配置" : "已载入本机配置，连接与登录将在实际请求时验证", models);
        } catch (Exception ex) {
            boolean missing = ex instanceof FileNotFoundException;
            var failure = result(id, HarnessDescriptor.Status.UNAVAILABLE,
                    missing ? "未找到可执行文件，请检查安装和配置路径" : "无法启动或读取引擎，请检查本机配置", List.of());
            return new Probe(failure.descriptor(), List.of(), failure.at(), missing ? "not_installed" : "launch_failed", false);
        }
    }

    public void refresh(String id) {
        if (!supports(id)) throw new IllegalArgumentException("未知引擎");
        var probeLock = probeLocks.computeIfAbsent(id, ignored -> new ReentrantLock());
        probeLock.lock();
        try {
            cache.computeIfPresent(id, (key, previous) -> new Probe(previous.descriptor(),
                    previous.models(), Instant.EPOCH, previous.reasonCode(), true));
        } finally { probeLock.unlock(); }
    }
    public void refresh() { cache.keySet().forEach(this::refresh); }
    private Probe result(String id, HarnessDescriptor.Status status, String note, List<ModelEntry> models) {
        var engine = HarnessEngine.selected(id);
        var streaming = engine.acp() ? HarnessCapabilities.Streaming.COMMIT : HarnessCapabilities.Streaming.TOKEN;
        return new Probe(new HarnessDescriptor(id, engine.label, engine.kind, status,
                null, note, new HarnessCapabilities(streaming, HarnessCapabilities.Cancel.PROCESS,
                true, true, false)), List.copyOf(models), Instant.now());
    }
    public void validate(Selection s) {
        if (s == null || !supports(s.harness())) throw new IllegalArgumentException("未知引擎");
        Probe p = probe(s.harness());
        if (p.descriptor().status() != HarnessDescriptor.Status.AVAILABLE) throw new IllegalArgumentException(p.descriptor().note());
        HarnessService.requireSelection(p.models(), s.model(), s.reasoningEffort(), HarnessEngine.selected(s.harness()).acp());
        if (s.executionMode() != null) {
            if (p.models().stream().noneMatch(m -> m.id().equals(s.model()) && m.executionModes().contains(s.executionMode()))) {
                throw new IllegalArgumentException("当前模型不支持所选运行模式，请重新选择");
            }
            if ("ultracode".equals(s.executionMode()) && s.reasoningEffort() != null) {
                throw new IllegalArgumentException("Ultracode 自动设置思考强度，不能再指定其他强度");
            }
        }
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
        return runCreationSessionLazy(s, cwd, prompt, fallbackPromptSupplier, images, listener, budget, registered,
                resumeSessionId, cancelKey, readOnlyPlan ? PermissionMode.PLAN : PermissionMode.FULL_ACCESS, null);
    }

    public RunResult runCreationSessionLazy(Selection s, Path cwd, String prompt,
                                            java.util.function.Supplier<String> fallbackPromptSupplier,
                                            List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                            Duration budget, Consumer<DshProcess> registered, String resumeSessionId,
                                            String cancelKey, PermissionMode mode, ApprovalHandler handler) throws IOException {
        boolean creationNetwork = mode != PermissionMode.PLAN;
        boolean hasResume = resumeSessionId != null && !resumeSessionId.isBlank();
        if (!hasResume) {
            String fallbackPrompt = fallbackPromptSupplier == null ? null : fallbackPromptSupplier.get();
            String effectivePrompt = (fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
            return runDetailed(s, cwd, effectivePrompt, null, images, listener, budget, registered, creationNetwork, mode, handler, null, cancelKey);
        }
        if ("claude".equals(s.harness())) {
            try {
                return runDetailed(s, cwd, prompt, null, images, listener, budget, registered, creationNetwork, mode, handler, resumeSessionId, cancelKey);
            } catch (CancelledIOException cancelled) {
                throw cancelled;
            } catch (IOException resumeFailure) {
                // 只有「续接的会话本身不可用」才降级新会话；轮内失败（上游报错、进程退出、空回复）如实报错，
                // 不再带着首轮完整包装把整轮重做一遍（会丢掉此前确认的画风/角色上下文，且工作量翻倍）。
                if (Thread.currentThread().isInterrupted()) throw resumeFailure;
                if (!isClaudeResumeUnavailable(resumeFailure.getMessage())) throw resumeFailure;
                log.warn("Claude Code 会话续接不可用，降级开启新会话：session={} reason={}", resumeSessionId, resumeFailure.getMessage());
                listener.onDiagnostic("session_reset", "上一段对话的引擎会话已失效，本轮重新开始会话并附上项目上下文。");
                String fallbackPrompt = fallbackPromptSupplier == null ? null : fallbackPromptSupplier.get();
                String effectivePrompt = (fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
                return runDetailed(s, cwd, effectivePrompt, null, images, listener, budget, registered, creationNetwork, mode, handler, null, cancelKey);
            }
        }
        return runDetailed(s, cwd, prompt, fallbackPromptSupplier, images, listener, budget, registered, creationNetwork, mode, handler, resumeSessionId, cancelKey);
    }

    /**
     * 续接 Codex 线程，按错误类别处理失败：已归档先 {@code thread/unarchive} 再续接；正在关闭（上一轮刚被中断）
     * 等待最多 10 秒后重试；被其他客户端占用直接报错（不偷偷开新线程）；线程确实不存在时返回 null，由调用方降级新线程并在界面提示。
     */
    private String resumeCodexThread(Channel ch, String threadId, ObjectNode params, long until,
                                     DshSdkSession.Listener listener) throws IOException {
        long closingDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        boolean unarchived = false;
        while (true) {
            try {
                return ch.openThread("thread/resume", params, until);
            } catch (IOException failure) {
                CodexResumeError kind = classifyCodexResumeError(failure.getMessage());
                if (kind == CodexResumeError.ARCHIVED && !unarchived) {
                    unarchived = true;
                    ch.rpc("thread/unarchive", json.createObjectNode().put("threadId", threadId), until);
                    continue;
                }
                if (kind == CodexResumeError.CLOSING && System.nanoTime() - closingDeadline < 0) {
                    try { Thread.sleep(500); } catch (InterruptedException ex) { Thread.currentThread().interrupt(); throw new IOException("操作中断", ex); }
                    continue;
                }
                if (kind == CodexResumeError.ACTIVE_WRITER) {
                    throw new IOException("这段对话的 Codex 会话正被其他客户端占用，请先关闭那个客户端再发送", failure);
                }
                log.warn("Codex 线程续接失败，降级开启新线程：thread={} kind={} reason={}", threadId, kind, failure.getMessage());
                listener.onDiagnostic("session_reset", "上一段对话的引擎会话已失效，本轮重新开始会话并附上项目上下文。");
                return null;
            }
        }
    }

    private RunResult runDetailed(Selection s, Path cwd, String prompt, List<DshSdkSession.InlineImage> images,
                                  DshSdkSession.Listener listener, Duration budget, Consumer<DshProcess> registered,
                                  boolean creationNetwork, String resumeSessionId) throws IOException {
        return runDetailed(s, cwd, prompt, (java.util.function.Supplier<String>) null, images, listener, budget, registered, creationNetwork, PermissionMode.FULL_ACCESS, null, resumeSessionId, null);
    }

    private static final class TextListener extends NoopListener {
        private final Consumer<String> output;
        private final CodexTurnTools tools;
        private final Runnable thinking;
        TextListener(Consumer<String> output, CodexTurnTools tools, Runnable thinking) {
            this.output = output;
            this.tools = tools;
            this.thinking = thinking;
        }
        @Override public CodexTurnTools codexTools() { return tools; }
        @Override public void onThinkingDelta(String text) { thinking.run(); }
        @Override public void onTextDelta(String text) { output.accept(text); }
    }

    /** Untrusted input is delivered over the protocol only. Never resume or pool this session. */
    public String readText(Selection selection, String prompt, Duration budget, String cancelKey) throws IOException {
        return readText(selection, prompt, budget, cancelKey, List.of(), ignored -> {});
    }

    public String readText(Selection selection, String prompt, Duration budget, String cancelKey,
                           List<DshSdkSession.InlineImage> images, Consumer<String> output) throws IOException {
        return runIsolated(selection, prompt, budget, cancelKey, images, new TextListener(output, null, () -> {}));
    }

    public String runToolOnly(Selection selection, String prompt, CodexTurnTools tools, String key,
                              Runnable thinking) throws IOException {
        return runIsolated(selection, prompt, Duration.ofSeconds(180), key, List.of(),
                new TextListener(ignored -> {}, Objects.requireNonNull(tools), thinking));
    }

    private String runIsolated(Selection selection, String prompt, Duration budget, String cancelKey,
                               List<DshSdkSession.InlineImage> images, TextListener listener) throws IOException {
        Path scratch = Files.createTempDirectory("fm-analysis-");
        try {
            return runDetailed(selection, scratch, prompt, null, images, listener, budget,
                    ignored -> {}, false, PermissionMode.PLAN, null, null, cancelKey).answer();
        } finally {
            org.springframework.util.FileSystemUtils.deleteRecursively(scratch);
        }
    }

    private RunResult runDetailed(Selection s, Path cwd, String prompt, java.util.function.Supplier<String> fallbackPromptSupplier,
                                  List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener,
                                  Duration budget, Consumer<DshProcess> registered,
                                  boolean creationNetwork, PermissionMode permission, ApprovalHandler handler,
                                  String resumeSessionId, String cancelKey) throws IOException {
        boolean readOnlyPlan = permission == PermissionMode.PLAN;
        var permissions = new ToolPermissions(cwd, permission, handler);
        validate(s);
        boolean textOnly = listener instanceof TextListener;
        if (textOnly && HarnessEngine.selected(s.harness()).acp())
            return acp.readText(s, cwd, prompt, listener, budget, cancelKey);
        if (HarnessEngine.selected(s.harness()).acp()) {
            return acp.run(s, cwd, prompt, fallbackPromptSupplier, images, listener, budget, registered,
                    resumeSessionId, cancelKey, creationNetwork, permission, handler);
        }
        boolean unlimited = budget == null || budget.isZero() || budget.isNegative();
        long initUntil = System.nanoTime() + (unlimited ? Duration.ofSeconds(60) : budget).toNanos();
        long until = unlimited ? Channel.NO_DEADLINE : System.nanoTime() + budget.toNanos();
        String selectedEffort = s.reasoningEffort();
        String normCwd = cwd.toAbsolutePath().normalize().toString();
        String modelKey = s.model() == null ? "" : s.model();
        String effortKey = selectedEffort == null ? "" : selectedEffort;

        // Codex / Claude 长连接热进程复用：命中存活 Channel 时跳过冷启进程与初始化握手，Plan 与 Build 严格按 Key 隔离
        boolean warmHit = false;
        Channel ch = null;
        if (resumeSessionId != null && !resumeSessionId.isBlank()) {
            if ("codex".equals(s.harness())) {
                WarmChannel warm = codexPool.remove(new CodexPoolKey(normCwd, modelKey, effortKey, resumeSessionId, creationNetwork, permission));
                if (warm != null) {
                    if (warm.channel.process.isAlive()) { ch = warm.channel; warmHit = true; }
                    else warm.channel.close();
                }
                evictCodexThread(resumeSessionId);
            } else if ("claude".equals(s.harness())) {
                WarmChannel warm = claudePool.remove(new ClaudePoolKey(normCwd, modelKey, effortKey, s.executionMode(), resumeSessionId, creationNetwork, permission));
                if (warm != null) {
                    if (warm.channel.process.isAlive()) { ch = warm.channel; warmHit = true; }
                    else warm.channel.close();
                }
                evictClaudeSession(resumeSessionId);
            }
        }
        if (ch == null) {
            ch = open(s.harness(), cwd, s, resumeSessionId, creationNetwork, permission, textOnly);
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
        AutoCloseable steerReg = () -> { };
        try {
            registered.accept(activeChannel.process);
            activeChannel.heartbeat = listener::onHeartbeat;
            listener.onTurnStarted(1);
            String answer;
            String activeSessionId = null;
            boolean resumed = false;
            if (s.harness().equals("codex")) {
                boolean isolated = textOnly && listener.codexTools() != null;
                var calls = new HashSet<String>();
                var tools = (isolated || creationNetwork && !readOnlyPlan) && cancelKey != null && !cancelKey.isBlank()
                        ? listener.codexTools() : null;
                String thread = null;
                if (warmHit) {
                    thread = resumeSessionId;
                    resumed = true;
                } else {
                    activeChannel.codexInit(initUntil);
                    // 创作按回合权限选择沙箱，普通对话沿用 workspace-write。
                    String codexSandbox = creationNetwork || readOnlyPlan ? permission.sandbox() : "workspace-write";
                    if (resumeSessionId != null && !resumeSessionId.isBlank()) {
                        ObjectNode resumeParams = json.createObjectNode()
                                .put("threadId", resumeSessionId)
                                .put("cwd", cwd.toString())
                                .put("approvalPolicy", permission.policy())
                                .put("sandbox", codexSandbox);
                        if (s.model() != null) resumeParams.put("model", s.model());
                        resumeParams.put("excludeTurns", true);
                        if (tools != null) resumeParams.set("dynamicTools", tools.definitions());
                        String resumedId = resumeCodexThread(activeChannel, resumeSessionId, resumeParams, initUntil, listener);
                        if (resumedId != null && !resumedId.isBlank()) {
                            thread = resumedId;
                            resumed = true;
                        }
                    }
                    if (thread == null || thread.isBlank()) {
                        ObjectNode params = json.createObjectNode().put("cwd", cwd.toString()).put("approvalPolicy", permission.policy()).put("sandbox", codexSandbox);
                        if (s.model() != null) params.put("model", s.model());
                        if (tools != null) params.set("dynamicTools", tools.definitions());
                        if (textOnly) params.put("ephemeral", true);
                        if (isolated) {
                            params.put("isolatedDynamicTools", true)
                                    .put("baseInstructions", "你是 FengMotion 应用内助手，只能使用本轮注册的工具。")
                                    .put("developerInstructions", tools.instructions());
                            params.putArray("environments");
                        }
                        thread = activeChannel.openThread("thread/start", params, initUntil);
                        if (thread.isBlank()) throw new IOException("Codex 未返回会话身份");
                    }
                }
                activeSessionId = thread;
                listener.onNativeSession(thread);
                final String activeThreadId = thread;
                final java.util.concurrent.atomic.AtomicReference<String> activeTurnId = new java.util.concurrent.atomic.AtomicReference<>();
                cancelReg = ActiveProcessRegistry.register(cancelKey, () -> {
                    cancelledByRegistry.set(true);
                    // 先送达中断，避免等待项目任务取消和 SQLite 落盘后才通知引擎。
                    try {
                        ObjectNode params = json.createObjectNode().put("threadId", activeThreadId);
                        String tid = activeTurnId.get();
                        if (tid != null && !tid.isBlank()) params.put("turnId", tid);
                        activeChannel.send(json.createObjectNode().put("id", activeChannel.seq.incrementAndGet()).put("method", "turn/interrupt").set("params", params));
                    } catch (IOException ignored) { }
                    finally { if (tools != null) tools.close(); }
                }, () -> {
                    cancelledByRegistry.set(true);
                    activeChannel.close();
                    if (tools != null) tools.close();
                });
                // Codex turn/steer：turn/steer 以当前回合 id 作前提，回合已切换时由协议拒绝
                if (!readOnlyPlan) steerReg = ActiveSteering.register(cancelKey, text -> {
                    String tid = activeTurnId.get();
                    if (tid == null || tid.isBlank()) throw new IOException("本轮还没开始执行，请稍后再插话");
                    ObjectNode params = json.createObjectNode().put("threadId", activeThreadId).put("expectedTurnId", tid);
                    params.putArray("input").addObject().put("type", "text").put("text", text);
                    activeChannel.send(json.createObjectNode().put("id", activeChannel.seq.incrementAndGet()).put("method", "turn/steer").set("params", params));
                });

                String fallbackPrompt = (!resumed && fallbackPromptSupplier != null) ? fallbackPromptSupplier.get() : null;
                String effectivePrompt = (!resumed && fallbackPrompt != null && !fallbackPrompt.isBlank()) ? fallbackPrompt : prompt;
                if (!isolated && tools != null) effectivePrompt += "\n\n" + tools.instructions();
                ObjectNode turn = json.createObjectNode().put("threadId", thread);
                if (s.model() != null) turn.put("model", s.model());
                turn.put("summary", "auto");
                if (s.executionMode() != null) {
                    turn.put("serviceTierForTurn", "fast".equals(s.executionMode()) ? "priority" : "default");
                }
                turn.put("approvalPolicy", permission.policy());
                if (readOnlyPlan) {
                    turn.putObject("sandboxPolicy").put("type", "readOnly").put("networkAccess", false);
                } else if (permission.interactive()) {
                    turn.putObject("sandboxPolicy").put("type", "workspaceWrite").put("networkAccess", false)
                            .put("excludeTmpdirEnvVar", true).put("excludeSlashTmp", true)
                            .putArray("writableRoots").add(normCwd);
                } else if (creationNetwork) {
                    turn.putObject("sandboxPolicy").put("type", "dangerFullAccess");
                }
                // 构建 Codex turn/start 参数：每轮显式下发协作模式（Schema：优先级高于 model / effort）。
                // 未显式选模型时取 thread/start 或 thread/resume 的实际模型。旧协议可能不回传。
                String collaborationModel = s.model() == null ? activeChannel.threadModel : s.model();
                if (!textOnly && collaborationModel != null && !collaborationModel.isBlank())
                    turn.set("collaborationMode", collaborationMode(readOnlyPlan, collaborationModel, selectedEffort));
                var input = turn.putArray("input");
                input.addObject().put("type", "text").put("text", effectivePrompt);
                for (var image : images) input.addObject().put("type", "image").put("url", "data:" + image.mimeType() + ";base64," + image.base64());
                if (selectedEffort != null) turn.put("effort", selectedEffort);
                long turnStartReqId = activeChannel.seq.incrementAndGet();
                activeChannel.send(json.createObjectNode().put("id", turnStartReqId).put("method", "turn/start").set("params", turn));
                Map<String, JsonNode> changes = new HashMap<>();
                Map<String, String> texts = new LinkedHashMap<>();
                Map<String, String> finalTexts = new LinkedHashMap<>();
                boolean askedUserQuestion = false;
                boolean sawReasoningText = false;
                long retryStartedAt = 0L;
                String lastErrorCode = "";
                int capacityAttempts = 0;
                while (true) {
                    if (retryStartedAt != 0L && System.nanoTime() - retryStartedAt > TimeUnit.MILLISECONDS.toNanos(PROVIDER_RETRY_BUDGET_MS)) {
                        // 上游断流重试预算耗尽：重试预算耗尽，协议中断本轮并如实报错
                        interruptCodex(activeChannel, activeThreadId, activeTurnId.get());
                        throw new ProviderRetryStalledException("上游连接持续中断超过 " + (PROVIDER_RETRY_BUDGET_MS / 60_000) + " 分钟仍未恢复，本轮已停止；已写入的文件保留，可稍后继续。");
                    }
                    JsonNode frame = activeChannel.next(until);
                    if (frame.has("error") && oversized(frame.path("error"))) throw new IOException("payload_too_large");
                    if (frame.has("error")) throw new IOException(frame.path("error").path("message").asText("Codex 请求失败"));
                    if (frame.path("id").asLong(-1) == turnStartReqId && frame.has("result")) {
                        String startedTurnId = frame.path("result").path("turn").path("id").asText("");
                        if (isolated && (startedTurnId.isBlank() || activeTurnId.get() != null))
                            throw new IOException("未能核实隔离回合身份");
                        if (!startedTurnId.isBlank()) activeTurnId.set(startedTurnId);
                        continue;
                    }
                    String method = frame.path("method").asText(); JsonNode p = frame.path("params");
                    String eventThreadId = p.path("threadId").asText("");
                    boolean foreignThread = !eventThreadId.isBlank() && !eventThreadId.equals(activeThreadId);
                    // 原生服务端请求处理（含子代理线程的审批请求，避免子代理卡死在等待响应上）
                    if (frame.has("id") && frame.has("method")) {
                        if ("item/tool/call".equals(method)) {
                            var response = json.createObjectNode();
                            response.set("id", frame.get("id"));
                            long before = System.nanoTime();
                            boolean approved = !cancelledByRegistry.get()
                                    && CodexTurnTools.accepts(tools, activeThreadId, activeTurnId.get(), p)
                                    && (isolated ? calls.add(p.path("callId").asText()) : permissions.dynamicTool(p.path("tool").asText()).allowed());
                            response.set("result", CodexTurnTools.respond(approved && !cancelledByRegistry.get() ? tools : null,
                                    activeThreadId, activeTurnId.get(), p, listener));
                            if (!unlimited) until += System.nanoTime() - before;
                            activeChannel.send(response);
                        } else if (!isolated && isUserQuestionMethod(method)) {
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
                            long before = System.nanoTime();
                            String turnId = p.path("turnId").asText("");
                            boolean current = !foreignThread && (turnId.isEmpty() || activeTurnId.get() == null || turnId.equals(activeTurnId.get()))
                                    && activeThreadId.equals(p.path("conversationId").asText(activeThreadId));
                            var vote = current && creationNetwork && !cancelledByRegistry.get()
                                    ? permissions.codex(method, p, changes.getOrDefault(p.path("itemId").asText(), json.createObjectNode()))
                                    : ApprovalHandler.Decision.deny("只读或回合已结束");
                            if (!unlimited) until += System.nanoTime() - before;
                            boolean allow = vote.allowed() && !cancelledByRegistry.get();
                            var result = resp.putObject("result");
                            if (method.startsWith("item/")) result.put("decision", allow ? "accept" : "decline");
                            else if (allow) result.put("decision", "approved");
                            else result.putObject("decision").putObject("denied").put("rejection",
                                    Objects.requireNonNullElse(vote.reason(), "用户拒绝了本次操作"));
                            activeChannel.send(resp);
                        } else {
                            activeChannel.send(json.createObjectNode().<ObjectNode>set("id", frame.get("id")).set("error", json.createObjectNode().put("code", -32601).put("message", "此入口尚不支持该交互请求：" + method)));
                        }
                        continue;
                    }
                    // 严格隔离 Codex 内置子代理（subagent）的独立子线程通知：
                    // 子代理的思考、文本、工具与 turn/completed 绝不能混入主对话流或提前截断主轮次。
                    if (foreignThread) continue;
                    if (isolated) {
                        // 隔离会话只信任 turn/start 的应答。迟到通知不能绑定或替换轮次。
                        String eventTurn = method.equals("turn/completed")
                                ? p.path("turn").path("id").asText("") : p.path("turnId").asText("");
                        if (!activeThreadId.equals(eventThreadId) || !eventTurn.equals(activeTurnId.get())) continue;
                    }
                    if (method.equals("turn/started")) {
                        String startedTurnId = p.path("turn").path("id").asText("");
                        // 同一热线程的迟到通知不能替换本轮 turn/start 回执绑定的身份。
                        if (!startedTurnId.isBlank()) activeTurnId.compareAndSet(null, startedTurnId);
                    }
                    // 任何真实进展（新条目开始 / 文本增量）都说明上游已恢复，清掉重试计时（对齐 T3 completeProviderRetry）
                    if (retryStartedAt != 0L && (method.equals("item/started") || method.equals("item/agentMessage/delta"))) {
                        retryStartedAt = 0L;
                    }
                    if (!isolated && method.equals("item/agentMessage/delta")) listener.onTextDelta(p.path("delta").asText());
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
                    if (method.equals("error")) {
                        if (oversized(p)) {
                            interruptCodex(activeChannel, activeThreadId, activeTurnId.get());
                            throw new IOException("payload_too_large");
                        }
                        boolean willRetry = !p.has("willRetry") || p.path("willRetry").asBoolean(true);
                        String details = p.path("error").path("additionalDetails").asText("").strip();
                        String baseMsg = p.path("error").path("message").asText("").strip();
                        String msg = !details.isEmpty() ? details : (!baseMsg.isEmpty() ? baseMsg : p.path("message").asText("Codex 正在处理连接错误"));
                        if (isolated) msg = "隔离引擎请求失败";
                        lastErrorCode = codexErrorCode(p.path("error").path("codexErrorInfo"));
                        if (willRetry) {
                            if (retryStartedAt == 0L) retryStartedAt = System.nanoTime();
                            log.warn("Codex 运行期断流重试（willRetry=true）：thread={} message={}", thread, msg);
                            listener.onDiagnostic("retry", msg);
                        } else {
                            log.warn("Codex 运行期错误（willRetry=false）：thread={} message={}", thread, msg);
                            listener.onDiagnostic("interrupted", msg);
                        }
                    }
                    if (method.equals("thread/compacted")) {
                        log.info("Codex 上下文自动压缩完成（旧通知）：thread={}", thread);
                        listener.onDiagnostic("compaction", "上下文已自动压缩整理，继续当前任务。");
                    }
                    if (method.equals("thread/tokenUsage/updated")) {
                        emitCodexTokenUsage(p.path("tokenUsage"), listener);
                    }
                    if (method.equals("item/started") || method.equals("item/completed")) {
                        JsonNode item = p.path("item"); String type = item.path("type").asText(); String itemId = item.path("id").asText();
                        if ("fileChange".equals(type)) {
                            if ("item/started".equals(method)) changes.put(itemId, item);
                            else changes.remove(itemId);
                        }
                        // 线程注册可跨轮保留。即使本轮未授权，也不能从原生通知把委托正文抄入活动流。
                        if (type.equals("dynamicToolCall") && item.path("tool").asText().startsWith("fm_bot_")) continue;
                        if (type.equals("contextCompaction")) {
                            if (method.equals("item/started")) {
                                log.info("Codex 开始自动压缩上下文：thread={}", thread);
                                listener.onDiagnostic("compaction", "正在自动压缩整理上下文…");
                            } else {
                                log.info("Codex 上下文自动压缩完成：thread={}", thread);
                                listener.onDiagnostic("compaction", "上下文已自动压缩整理，继续当前任务。");
                            }
                        } else if (type.equals("agentMessage") && method.equals("item/completed")) {
                            if (!isolated) texts.put(itemId, item.path("text").asText());
                            if ("final_answer".equals(item.path("phase").asText())) finalTexts.put(itemId, item.path("text").asText());
                        }
                        else if (CODEX_TOOL_ITEMS.contains(type)) {
                            if (method.equals("item/started")) listener.onToolCall(itemId, type, permissions.display(extractCodexToolArgs(item)));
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
                        if (!status.equals("completed")) {
                            JsonNode turnError = p.path("turn").path("error");
                            if (oversized(turnError)) throw new IOException("payload_too_large");
                            String code = codexErrorCode(turnError.path("codexErrorInfo"));
                            if (code.isEmpty()) code = lastErrorCode;
                            String message = turnError.path("message").asText("Codex 任务未完成：" + status);
                            // 上游容量不足退避重试：上游容量不足时整轮退避重试（2s 起，指数翻倍，封顶 30s，最多 5 次）
                            if (!isolated && "failed".equals(status) && "serverOverloaded".equals(code) && !cancelledByRegistry.get()
                                    && capacityAttempts < CODEX_CAPACITY_MAX_RETRIES) {
                                capacityAttempts++;
                                long delayMs = Math.min(2_000L * (1L << (capacityAttempts - 1)), 30_000L);
                                listener.onDiagnostic("retry", "上游容量不足，" + (delayMs / 1000) + " 秒后自动重试（第 " + capacityAttempts + "/" + CODEX_CAPACITY_MAX_RETRIES + " 次）");
                                try { Thread.sleep(delayMs); } catch (InterruptedException ex) { Thread.currentThread().interrupt(); throw new IOException("操作中断", ex); }
                                activeTurnId.set(null);
                                retryStartedAt = 0L;
                                texts.clear();
                                finalTexts.clear();
                                ObjectNode retryTurn = turn.deepCopy();
                                ArrayNode retryInput = retryTurn.putArray("input");
                                retryInput.addObject().put("type", "text").put("text", "继续完成上一条请求（上游容量不足导致中断，已经写入的文件保留，接着做即可）。");
                                turnStartReqId = activeChannel.seq.incrementAndGet();
                                activeChannel.send(json.createObjectNode().put("id", turnStartReqId).put("method", "turn/start").set("params", retryTurn));
                                continue;
                            }
                            // 隔离回合不能整轮重放。保留结构化原因，避免供应商的通用文案抹掉分类。
                            if (isolated && Set.of("serverOverloaded", "usageLimitExceeded", "rateLimitExceeded").contains(code))
                                throw new CapacityFailureException(message);
                            throw new IOException(message);
                        }
                        break;
                    }
                }
                // 公开阶段说明仍经delta保留在过程记录；最终回复只用协议标明的结论，旧引擎无phase时兼容原行为。
                answer = String.join("\n\n", (finalTexts.isEmpty() ? texts : finalTexts).values());
                if (isolated) answer = com.fengmotion.server.common.LocalPrivacy.clean(answer);
                if (answer.isBlank() && askedUserQuestion) {
                    answer = "请先在下方卡片中确认几个问题，确认后我立即继续。";
                }
                if ((creationNetwork || readOnlyPlan) && !thread.isBlank()) {
                    keepCodexWarm = true;
                    finalCodexKey = new CodexPoolKey(normCwd, modelKey, effortKey, thread, creationNetwork, permission);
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
                // Claude 实时插话：往运行中的进程写一条 priority=next 的用户消息
                if (!readOnlyPlan) steerReg = ActiveSteering.register(cancelKey, text -> {
                    ObjectNode steerMsg = json.createObjectNode().put("type", "user").put("priority", "next");
                    steerMsg.putNull("parent_tool_use_id");
                    steerMsg.putObject("message").put("role", "user").putArray("content").addObject().put("type", "text").put("text", text);
                    activeChannel.send(steerMsg);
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
                String lastAssistantText = "";
                boolean askedUserQuestion = false;
                long claudeRetryStartedAt = 0L;
                while (true) {
                    if (claudeRetryStartedAt != 0L && System.nanoTime() - claudeRetryStartedAt > TimeUnit.MILLISECONDS.toNanos(PROVIDER_RETRY_BUDGET_MS)) {
                        try { activeChannel.control("interrupt", json.createObjectNode()); } catch (IOException ignored) { }
                        throw new ProviderRetryStalledException("上游连接持续中断超过 " + (PROVIDER_RETRY_BUDGET_MS / 60_000) + " 分钟仍未恢复，本轮已停止；已写入的文件保留，可稍后继续。");
                    }
                    JsonNode frame = activeChannel.next(until); String type = frame.path("type").asText();
                    if (claudeRetryStartedAt != 0L && (type.equals("assistant") || type.equals("stream_event"))) claudeRetryStartedAt = 0L;
                    String sid = frame.path("session_id").asText("");
                    if (!sid.isBlank() && !sid.equals(activeSessionId)) {
                        activeSessionId = sid;
                        listener.onNativeSession(sid);
                    }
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
                    if (type.equals("assistant")) {
                        emitClaudeUsage(frame.path("message").path("usage"), listener);
                        for (JsonNode block : frame.path("message").path("content")) {
                            if (block.path("type").asText().equals("text")) {
                                full.append(block.path("text").asText()).append('\n');
                                if (!block.path("text").asText().isBlank()) lastAssistantText = block.path("text").asText();
                            }
                            if (block.path("type").asText().equals("tool_use")) {
                                String toolName = block.path("name").asText();
                                if (isUserQuestionMethod(toolName)) askedUserQuestion = true;
                                String input = block.path("input").toString();
                                listener.onToolCall(block.path("id").asText(), toolName,
                                        isUserQuestionMethod(toolName) ? input : permissions.display(input));
                            }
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
                        } else {
                            long before = System.nanoTime();
                            var vote = (creationNetwork || readOnlyPlan) && !textOnly && !cancelledByRegistry.get()
                                    && "can_use_tool".equals(req.path("subtype").asText("can_use_tool"))
                                    ? permissions.claude(toolName, req.path("input"))
                                    : ApprovalHandler.Decision.deny("当前会话不允许此操作");
                            if (!unlimited) until += System.nanoTime() - before;
                            var reply = json.createObjectNode().put("type", "control_response");
                            var response = reply.putObject("response").put("subtype", "success");
                            response.set("request_id", frame.get("request_id"));
                            var result = response.putObject("response");
                            if (vote.allowed() && !cancelledByRegistry.get()) {
                                result.put("behavior", "allow").set("updatedInput", req.hasNonNull("input") ? req.get("input") : json.createObjectNode());
                            } else {
                                result.put("behavior", "deny").put("message", vote.reason() == null || vote.reason().isBlank()
                                        ? "用户拒绝了本次操作" : vote.reason());
                            }
                            activeChannel.send(reply);
                        }
                    }
                    if (type.equals("system") && frame.path("subtype").asText().equals("api_retry")) {
                        if (oversized(frame)) throw new IOException("payload_too_large");
                        if (claudeRetryStartedAt == 0L) claudeRetryStartedAt = System.nanoTime();
                        listener.onDiagnostic("retry", "本机引擎正在重试模型请求，请检查其连接和模型配置。");
                    }
                    if (type.equals("result")) {
                        emitClaudeModelContextWindow(frame.path("modelUsage"), listener);
                        if (!frame.path("permission_denials").isMissingNode() && !frame.path("permission_denials").isEmpty()) {
                            listener.onDiagnostic("permissions", "部分操作被本机引擎权限拒绝，请核对回复与工程结果。");
                        }
                        if (frame.path("is_error").asBoolean()) {
                            if (oversized(frame)) throw new IOException("payload_too_large");
                            throw new IOException(frame.path("result").asText(frame.path("errors").toString()));
                        }
                        // 与 Codex 口径一致（只取 phase=final_answer）：最终回复只用 result（即最后一条助手消息），
                        // 过程中的阶段说明已经通过 text_delta 实时进入过程记录，不再把一两个小时的全部文字拼成一条超长回复。
                        answer = frame.path("result").asText("").strip();
                        if (!textOnly && answer.isBlank()) answer = lastAssistantText.strip();
                        if (!textOnly && answer.isBlank()) answer = full.toString().strip();
                        if (answer.isBlank() && askedUserQuestion) {
                            answer = "请先在下方卡片中确认几个问题，确认后我立即继续。";
                        }
                        break;
                    }
                }
                if ((creationNetwork || readOnlyPlan) && activeSessionId != null && !activeSessionId.isBlank()) {
                    keepClaudeWarm = true;
                    finalClaudeKey = new ClaudePoolKey(normCwd, modelKey, effortKey, s.executionMode(), activeSessionId, creationNetwork, permission);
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
            try { steerReg.close(); } catch (Exception ignored) { }
            try { cancelReg.close(); } catch (Exception ignored) { }
            if (!textOnly && keepCodexWarm && finalCodexKey != null) {
                releaseChannel(codexPool, finalCodexKey, activeChannel);
            } else if (!textOnly && keepClaudeWarm && finalClaudeKey != null) {
                releaseChannel(claudePool, finalClaudeKey, activeChannel);
            } else {
                activeChannel.close();
            }
        }
    }

    private void interruptCodex(Channel channel, String activeThreadId, String turnId) {
        try {
            ObjectNode ip = json.createObjectNode().put("threadId", activeThreadId);
            if (turnId != null && !turnId.isBlank()) ip.put("turnId", turnId);
            channel.send(json.createObjectNode().put("id", channel.seq.incrementAndGet()).put("method", "turn/interrupt").set("params", ip));
        } catch (IOException ignored) { }
    }

    public static boolean payloadTooLarge(String message) {
        String text = message == null ? "" : message.toLowerCase(Locale.ROOT);
        return text.contains("payload too large") || text.contains("request entity too large")
                || text.contains("decompressed body exceeds limit") || text.contains("payload_too_large")
                || text.contains("http 413") || text.contains("status 413") || text.contains("status code: 413")
                || text.strip().equals("413");
    }

    private static boolean oversized(JsonNode error) {
        if (payloadTooLarge(error.toString()) || payloadTooLarge(error.asText())) return true;
        for (String key : java.util.List.of("httpStatusCode", "statusCode", "status", "status_code", "http_status", "message")) {
            if (error.findValues(key).stream().anyMatch(value -> "413".equals(value.asText().strip()))) return true;
        }
        return false;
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
    /**
     * Codex app-server 启动参数。关闭 Codex 自带的主动多代理委派，
     * 否则它会注入「Proactive multi-agent delegation」开发者消息，按完整历史 + 同档推理强度 fork 子代理，
     * 一张样图就成倍放大耗时与上下文（实测一轮 4 个子代理）。
     */
    /**
     * 重试总预算（PROVIDER_RETRY_BUDGET_MS）：上游连续断流重试超过这个时长仍没恢复，就中断本轮并如实报错，
     * 不再让界面无限停在「进行中」（实测一轮 28 分钟纯在断流重试）。
     */
    static final long PROVIDER_RETRY_BUDGET_MS = 600_000L;
    /** 上游容量不足自动退避重试上限（CODEX_CAPACITY_MAX_RETRIES）：上游容量不足（serverOverloaded）时整轮自动退避重试的次数上限。 */
    static final int CODEX_CAPACITY_MAX_RETRIES = 5;

    /** 续接旧会话本身失败（会话不存在 / 已失效 / 被占用）：只有这种情况才允许降级开新会话。 */
    static final class ResumeUnavailableException extends IOException {
        ResumeUnavailableException(String message, Throwable cause) { super(message, cause); }
    }

    /** 上游断流重试超过预算仍未恢复。 */
    public static final class ProviderRetryStalledException extends IOException {
        ProviderRetryStalledException(String message) { super(message); }
    }

    /** 隔离回合遇到上游限流或容量不足。 */
    public static final class CapacityFailureException extends IOException {
        CapacityFailureException(String message) { super(message); }
    }

    public static final class ToolIsolationException extends IOException {
        ToolIsolationException() { super("当前 Codex 未确认工具隔离，请升级后重试。"); }
    }

    /** Codex 续接失败的错误分类（区分已归档、正在关闭/活跃写入与线程不存在）。 */
    enum CodexResumeError { ARCHIVED, CLOSING, ACTIVE_WRITER, NOT_FOUND, OTHER }

    static CodexResumeError classifyCodexResumeError(String message) {
        String m = message == null ? "" : message;
        if (m.matches("(?is).*\\bsession \\S+ is archived\\b.*") || m.toLowerCase(Locale.ROOT).contains("codex unarchive")) return CodexResumeError.ARCHIVED;
        if (m.matches("(?is).*\\bthread \\S+ is closing\\b.*")) return CodexResumeError.CLOSING;
        if (m.contains("already has an active writer")) return CodexResumeError.ACTIVE_WRITER;
        if (m.startsWith("thread not found") || m.toLowerCase(Locale.ROOT).contains("no rollout found")
                || m.toLowerCase(Locale.ROOT).contains("not found")) return CodexResumeError.NOT_FOUND;
        return CodexResumeError.OTHER;
    }

    /** Claude Code {@code --resume} 指向的会话已不可用（而不是轮内失败）。 */
    static boolean isClaudeResumeUnavailable(String message) {
        String m = message == null ? "" : message.toLowerCase(Locale.ROOT);
        return m.contains("no conversation found") || m.contains("session not found")
                || m.contains("could not find session") || m.contains("invalid session") || m.contains("not a valid session");
    }

    /** 每轮显式下发的协作模式：Plan 轮为 plan，制作轮为 default，避免 Plan 轮之后线程沿用 plan 模式只规划不动手。 */
    ObjectNode collaborationMode(boolean readOnlyPlan, String model, String effort) {
        ObjectNode collab = json.createObjectNode().put("mode", readOnlyPlan ? "plan" : "default");
        ObjectNode settings = collab.putObject("settings");
        if (model != null) settings.put("model", model);
        if (effort != null) settings.put("reasoning_effort", effort);
        return collab;
    }

    static final List<String> CODEX_APP_SERVER_ARGS = List.of("app-server",
            "-c", "features.multi_agent=false", "-c", "features.multi_agent_v2=false");

    private Channel open(String id, Path cwd) throws IOException { return open(id, cwd, null, null, false, false); }
    private Channel open(String id, Path cwd, Selection selection, String resumeSessionId, boolean creationNetwork, boolean readOnlyPlan) throws IOException {
        return open(id, cwd, selection, resumeSessionId, creationNetwork, readOnlyPlan ? PermissionMode.PLAN : PermissionMode.FULL_ACCESS, false);
    }
    private Channel open(String id, Path cwd, Selection selection, String resumeSessionId, boolean creationNetwork,
                         PermissionMode permission, boolean textOnly) throws IOException {
        List<String> command = new ArrayList<>(command(id));
        String claudePermissionMode = creationNetwork || permission == PermissionMode.PLAN ? permission.claude : "acceptEdits";
        if (id.equals("codex")) command.addAll(CODEX_APP_SERVER_ARGS);
        else Collections.addAll(command, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", claudePermissionMode);
        if (textOnly && id.equals("codex")) Collections.addAll(command,
                "-c", "features.shell_tool=false", "-c", "features.apps=false", "-c", "features.js_repl=false",
                "-c", "mcp_servers={}", "-c", "web_search=\"disabled\"", "-c", "features.hooks=false");
        if (id.equals("claude")) {
            if (permission.interactive()) Collections.addAll(command, "--permission-prompt-tool", "stdio");
            if (textOnly) Collections.addAll(command, "--tools", "", "--strict-mcp-config", "--no-session-persistence",
                    "--settings", "{\"disableAllHooks\":true}");
            if (resumeSessionId != null && !resumeSessionId.isBlank()) {
                Collections.addAll(command, "--resume", resumeSessionId);
            }
            if (selection != null) {
                if (selection.model() != null) Collections.addAll(command, "--model", selection.model());
                String mode = selection.executionMode();
                if (mode != null) {
                    Collections.addAll(command, "--settings", json.createObjectNode().put("fastMode", "fast".equals(mode)).toString());
                }
                String effort = "ultracode".equals(mode) ? "ultracode" : selection.reasoningEffort();
                if (effort != null) Collections.addAll(command, "--effort", effort);
            }
        }
        ProcessBuilder builder = processBuilder(command, cwd);
        String codexHome = properties.getCodexHome();
        if (id.equals("codex") && codexHome != null && !codexHome.isBlank()) {
            builder.environment().put("CODEX_HOME", codexHome);
        }
        return new Channel(builder.start());
    }

    private ProcessBuilder processBuilder(List<String> command, Path cwd) {
        ProcessBuilder builder = new ProcessBuilder(command).directory(cwd.toFile());
        Map<String, String> environment = builder.environment();
        environment.remove("ELECTRON_RUN_AS_NODE");
        // 与 DshLauncher 对齐：清理 Electron 可能注入的冲突 LD_LIBRARY_PATH 并前置随桌面端附带的 ffmpeg
        environment.remove("LD_LIBRARY_PATH");
        applyBundledFfmpeg(environment);
        apiUrl.applyTo(environment);
        return builder;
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
        String configured = switch (HarnessEngine.selected(id)) {
            case CODEX -> properties.getCodexBin();
            case CLAUDE -> properties.getClaudeBin();
            case OPENCODE -> properties.getOpencodeBin();
            default -> throw new IllegalArgumentException("未知引擎");
        };
        if (configured != null && !configured.isBlank()) {
            Path path = Path.of(configured);
            if (path.isAbsolute() && !Files.isRegularFile(path)) throw new FileNotFoundException(id);
            return List.of(configured);
        }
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
        for (String relative : List.of(".local/bin", ".opencode/bin", ".npm-global/bin", ".cargo/bin", "AppData/Roaming/npm")) dirs.add(home.resolve(relative));
        String bin = id;
        for (Path dir : dirs) {
            Path file = dir.resolve(bin);
            if (File.separatorChar == '\\' && !Files.isRegularFile(file)) {
                file = Files.isRegularFile(dir.resolve(bin + ".exe")) ? dir.resolve(bin + ".exe") : dir.resolve(bin + ".cmd");
            }
            if (!Files.isRegularFile(file) || !Files.isExecutable(file)) continue;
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
        throw new FileNotFoundException("找不到 " + bin + "，请先安装或配置可执行文件路径");
    }

    private static final Set<String> CODEX_TOOL_ITEMS = Set.of(
            "commandExecution", "fileChange", "mcpToolCall", "webSearch",
            "imageView", "dynamicToolCall", "collabAgentToolCall", "plan", "imageGeneration");

    /** 将 Codex v2 {@code thread/tokenUsage/updated} 通知上报为标准 {@code onContextWindow} + {@code onUsage}。 */
    static void emitCodexTokenUsage(JsonNode tokenUsage, DshSdkSession.Listener listener) {
        if (tokenUsage == null || !tokenUsage.isObject() || listener == null) return;
        long cw = tokenUsage.path("modelContextWindow").asLong(-1L);
        if (cw > 0) listener.onContextWindow(cw);
        JsonNode breakdown = tokenUsage.path("last");
        if (!breakdown.isObject() || breakdown.isEmpty()) breakdown = tokenUsage.path("total");
        if (!breakdown.isObject() || breakdown.isEmpty()) return;
        long rawInput = breakdown.path("inputTokens").asLong(-1L);
        long cached = Math.max(0L, breakdown.path("cachedInputTokens").asLong(0L));
        long cacheWrite = Math.max(0L, breakdown.path("cacheWriteInputTokens").asLong(0L));
        long output = breakdown.path("outputTokens").asLong(-1L);
        long total = breakdown.path("totalTokens").asLong(-1L);
        // 解析 Codex 回合 token 用量：
        // - 正常回合 Codex 的 inputTokens 已含 cachedInputTokens，拆成未命中部分以免下游 prompt = input + cacheRead 重复计入；
        // - 上下文压缩后 Codex 上报 inputTokens=0、cachedInputTokens=0、totalTokens=<压缩后新上下文长度>，用 totalTokens 承接新水位。
        long nonCachedInput;
        if (rawInput > 0) {
            nonCachedInput = rawInput >= cached ? rawInput - cached : rawInput;
        } else if (cached == 0 && cacheWrite == 0 && total > 0) {
            nonCachedInput = total;
        } else {
            nonCachedInput = rawInput >= 0 ? rawInput : -1L;
        }
        if (nonCachedInput >= 0 || cached > 0 || cacheWrite > 0 || output >= 0) {
            listener.onUsage(new DshSdkSession.Listener.TokenUsage(nonCachedInput, output, cached, cacheWrite, total));
        }
    }

    /** 将 Claude Code {@code assistant.message.usage} 上报为标准 {@code onUsage}。 */
    static void emitClaudeUsage(JsonNode usage, DshSdkSession.Listener listener) {
        if (usage == null || !usage.isObject() || listener == null) return;
        long input = usage.path("input_tokens").asLong(-1L);
        long cached = Math.max(0L, usage.path("cache_read_input_tokens").asLong(0L));
        long cacheWrite = Math.max(0L, usage.path("cache_creation_input_tokens").asLong(0L));
        long output = usage.path("output_tokens").asLong(-1L);
        if (input < 0 && cached == 0 && cacheWrite == 0 && output < 0) return;
        long total = (input >= 0 && output >= 0) ? (input + cached + cacheWrite + output) : -1L;
        listener.onUsage(new DshSdkSession.Listener.TokenUsage(input, output, cached, cacheWrite, total));
    }

    /** 从 Claude Code {@code result.modelUsage} 读取当前模型上下文窗口大小。 */
    static void emitClaudeModelContextWindow(JsonNode modelUsage, DshSdkSession.Listener listener) {
        if (modelUsage == null || !modelUsage.isObject() || listener == null) return;
        var fields = modelUsage.fields();
        while (fields.hasNext()) {
            long cw = fields.next().getValue().path("contextWindow").asLong(-1L);
            if (cw > 0) {
                listener.onContextWindow(cw);
                return;
            }
        }
    }

    /**
     * 只读回查本机 Codex 持久线程落盘日志（{@code $CODEX_HOME/sessions/**\/*<threadId>.jsonl}）中的最后一条 {@code token_count}，
     * 供打开历史会话时立即显示真实上下文水位（不启动任何进程，不改文件）。
     */
    public Optional<SessionUsage> readCodexSessionUsage(String threadId) {
        String home = properties.getCodexHome();
        try {
            Path root = home == null || home.isBlank() ? Path.of(System.getProperty("user.home"), ".codex") : Path.of(home);
            return readCodexSessionUsage(root.resolve("sessions"), threadId);
        } catch (java.nio.file.InvalidPathException invalidHome) {
            return Optional.empty();
        }
    }

    static Optional<SessionUsage> readCodexSessionUsage(Path sessionsRoot, String threadId) {
        if (sessionsRoot == null || threadId == null || !threadId.matches("[A-Za-z0-9_-]{8,128}")) {
            return Optional.empty();
        }
        if (!Files.isDirectory(sessionsRoot, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
        Path rollout = null;
        try (var walk = Files.walk(sessionsRoot, 5)) {
            rollout = walk
                    .filter(p -> Files.isRegularFile(p, LinkOption.NOFOLLOW_LINKS))
                    .filter(p -> {
                        String fn = p.getFileName().toString();
                        return fn.endsWith(".jsonl") && fn.contains(threadId);
                    })
                    .max(Comparator.comparingLong(p -> {
                        try { return Files.getLastModifiedTime(p, LinkOption.NOFOLLOW_LINKS).toMillis(); }
                        catch (IOException e) { return 0L; }
                    }))
                    .orElse(null);
        } catch (IOException | RuntimeException ignored) {
            return Optional.empty();
        }
        if (rollout == null) return Optional.empty();
        ObjectMapper mapper = new ObjectMapper();
        long prompt = -1L;
        long cached = -1L;
        long window = -1L;
        try (var reader = Files.newBufferedReader(rollout)) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (!line.contains("\"token_count\"")) continue;
                try {
                    JsonNode root = mapper.readTree(line);
                    JsonNode payload = root.path("payload");
                    if (!"token_count".equals(payload.path("type").asText())) continue;
                    JsonNode info = payload.path("info");
                    if (!info.isObject()) continue;
                    JsonNode last = info.path("last_token_usage");
                    if (last.isObject()) {
                        long inp = last.path("input_tokens").asLong(-1L);
                        long cache = last.path("cached_input_tokens").asLong(-1L);
                        long total = last.path("total_tokens").asLong(-1L);
                        if (inp > 0) {
                            prompt = inp;
                            cached = Math.max(0L, cache);
                        } else if (total > 0) {
                            // 压缩后 Codex 写入 input_tokens=0、total_tokens=<新上下文长度>
                            prompt = total;
                            cached = 0L;
                        }
                    }
                    long cw = info.path("model_context_window").asLong(-1L);
                    if (cw > 0) window = cw;
                } catch (RuntimeException ignoredLine) { }
            }
        } catch (IOException ignored) {
            return Optional.empty();
        }
        return (prompt > 0 || window > 0) ? Optional.of(new SessionUsage(prompt, cached, window)) : Optional.empty();
    }

    /**
     * 手动压缩原生持久会话上下文：
     * - Codex：发送协议方法 {@code thread/compact/start}，等待 {@code contextCompaction} / {@code thread/compacted} 完成；
     * - Claude Code：向恢复的持久会话发送原生 {@code /compact} 指令并等待完成。
     */
    public CompactResult compactSession(Selection s, Path cwd, String nativeSessionId, Duration timeout) throws IOException {
        if (s == null || !supports(s.harness()) || HarnessEngine.selected(s.harness()).acp()) {
            throw new IOException("当前引擎暂不支持手动压缩上下文");
        }
        if (nativeSessionId == null || nativeSessionId.isBlank()) {
            throw new IOException("当前对话还没有可压缩的引擎会话上下文");
        }
        long effectiveMs = timeout == null || timeout.isZero() || timeout.isNegative() ? 180_000L : timeout.toMillis();
        long until = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(effectiveMs);
        long initUntil = Math.min(until, System.nanoTime() + TimeUnit.SECONDS.toNanos(45));
        String normCwd = cwd.toAbsolutePath().normalize().toString();
        String modelKey = s.model() == null ? "" : s.model();
        String effortKey = s.reasoningEffort() == null ? "" : s.reasoningEffort();

        if ("codex".equals(s.harness())) {
            Channel ch = null;
            CodexPoolKey matchedKey = null;
            for (var key : new ArrayList<>(codexPool.keySet())) {
                if (key.permissionMode() == PermissionMode.FULL_ACCESS && nativeSessionId.equals(key.threadId()) && normCwd.equals(key.cwd())
                        && modelKey.equals(key.model()) && effortKey.equals(key.effort())) {
                    WarmChannel warm = codexPool.remove(key);
                    if (warm != null && warm.channel.process.isAlive()) {
                        ch = warm.channel;
                        matchedKey = key;
                        break;
                    } else if (warm != null) {
                        warm.channel.close();
                    }
                }
            }
            evictCodexThread(nativeSessionId);
            boolean warmHit = ch != null;
            if (ch == null) {
                ch = open("codex", cwd, s, nativeSessionId, true, false);
                matchedKey = new CodexPoolKey(normCwd, modelKey, effortKey, nativeSessionId, true, PermissionMode.FULL_ACCESS);
            } else {
                ch.markIdle(false);
            }
            boolean keepWarm = false;
            try {
                if (!warmHit) {
                    ch.codexInit(initUntil);
                    ObjectNode resumeParams = json.createObjectNode()
                            .put("threadId", nativeSessionId)
                            .put("cwd", cwd.toString())
                            .put("approvalPolicy", "never")
                            .put("sandbox", "danger-full-access")
                            .put("excludeTurns", true);
                    if (s.model() != null) resumeParams.put("model", s.model());
                    String resumedId = resumeCodexThread(ch, nativeSessionId, resumeParams, initUntil, new NoopListener());
                    if (resumedId == null || resumedId.isBlank()) {
                        throw new IOException("底层 Codex 会话已过期，无法压缩上下文");
                    }
                }
                long reqId = ch.seq.incrementAndGet();
                ch.send(json.createObjectNode().put("id", reqId).put("method", "thread/compact/start")
                        .set("params", json.createObjectNode().put("threadId", nativeSessionId)));
                long[] latest = {-1L, -1L};
                var usageCapture = new NoopListener() {
                    @Override public void onUsage(DshSdkSession.Listener.TokenUsage u) {
                        long prompt = Math.max(0L, u.inputTokens()) + Math.max(0L, u.cacheReadTokens()) + Math.max(0L, u.cacheWriteTokens());
                        if (prompt > 0) latest[0] = prompt;
                    }
                    @Override public void onContextWindow(long cw) { if (cw > 0) latest[1] = cw; }
                };
                boolean acked = false;
                boolean sawCompacted = false;
                boolean sawTurnStarted = false;
                boolean turnCompleted = false;
                while (true) {
                    long frameDeadline = sawCompacted
                            ? Math.min(until, System.nanoTime() + TimeUnit.SECONDS.toNanos(5))
                            : until;
                    JsonNode frame;
                    try {
                        frame = ch.next(frameDeadline);
                    } catch (IOException timeoutOrEof) {
                        if (sawCompacted) {
                            break;
                        }
                        throw timeoutOrEof;
                    }
                    if (frame.has("error")) {
                        throw new IOException(frame.path("error").path("message").asText("Codex 压缩上下文失败"));
                    }
                    if (frame.path("id").asLong(-1L) == reqId && frame.has("result")) {
                        acked = true;
                        continue;
                    }
                    String method = frame.path("method").asText("");
                    JsonNode p = frame.path("params");
                    String eventThreadId = p.path("threadId").asText("");
                    if (!eventThreadId.isBlank() && !eventThreadId.equals(nativeSessionId)) {
                        continue;
                    }
                    if (method.equals("turn/started")) {
                        sawTurnStarted = true;
                    } else if (method.equals("thread/tokenUsage/updated")) {
                        emitCodexTokenUsage(p.path("tokenUsage"), usageCapture);
                    } else if (method.equals("thread/compacted")) {
                        sawCompacted = true;
                    } else if (method.equals("item/completed") && "contextCompaction".equals(p.path("item").path("type").asText())) {
                        sawCompacted = true;
                    } else if (method.equals("turn/completed") && (acked || sawCompacted || sawTurnStarted)) {
                        String status = p.path("turn").path("status").asText("");
                        if ("failed".equalsIgnoreCase(status)) {
                            String errMsg = p.path("turn").path("error").path("message").asText("Codex 压缩上下文失败");
                            throw new IOException(errMsg);
                        }
                        turnCompleted = true;
                        break;
                    }
                }
                // 完整消费到 turn/completed 才放回暖连接池，避免残留尾帧污染下一轮对话
                keepWarm = turnCompleted;
                if (latest[0] <= 0 || latest[1] <= 0) {
                    var rolled = readCodexSessionUsage(nativeSessionId);
                    if (rolled.isPresent()) {
                        if (latest[0] <= 0 && rolled.get().promptTokens() > 0) latest[0] = rolled.get().promptTokens();
                        if (latest[1] <= 0 && rolled.get().contextWindow() > 0) latest[1] = rolled.get().contextWindow();
                    }
                }
                return new CompactResult(true, "codex", "上下文已压缩整理，后续对话将继续保持精简记忆。", latest[0], latest[1]);
            } finally {
                if (keepWarm && matchedKey != null) releaseChannel(codexPool, matchedKey, ch);
                else ch.close();
            }
        }

        // Claude Code：复用或恢复会话并发送原生 /compact 命令
        Channel ch = null;
        ClaudePoolKey matchedKey = null;
        for (var key : new ArrayList<>(claudePool.keySet())) {
            if (!Objects.equals(key.mode(), s.executionMode())) continue;
            if (key.permissionMode() == PermissionMode.FULL_ACCESS && nativeSessionId.equals(key.sessionId()) && normCwd.equals(key.cwd())
                    && modelKey.equals(key.model()) && effortKey.equals(key.effort())) {
                WarmChannel warm = claudePool.remove(key);
                if (warm != null && warm.channel.process.isAlive()) {
                    ch = warm.channel;
                    matchedKey = key;
                    break;
                } else if (warm != null) {
                    warm.channel.close();
                }
            }
        }
        evictClaudeSession(nativeSessionId);
        if (ch == null) {
            ch = open("claude", cwd, s, nativeSessionId, true, false);
            matchedKey = new ClaudePoolKey(normCwd, modelKey, effortKey, s.executionMode(), nativeSessionId, true, PermissionMode.FULL_ACCESS);
        } else {
            ch.markIdle(false);
        }
        boolean keepWarm = false;
        try {
            ObjectNode user = json.createObjectNode().put("type", "user").put("session_id", nativeSessionId);
            user.putNull("parent_tool_use_id");
            user.putObject("message").put("role", "user").putArray("content").addObject().put("type", "text").put("text", "/compact");
            ch.send(user);
            long[] latest = {-1L, -1L};
            var usageCapture = new NoopListener() {
                @Override public void onUsage(DshSdkSession.Listener.TokenUsage u) {
                    long prompt = Math.max(0L, u.inputTokens()) + Math.max(0L, u.cacheReadTokens()) + Math.max(0L, u.cacheWriteTokens());
                    if (prompt > 0) latest[0] = prompt;
                }
                @Override public void onContextWindow(long cw) { if (cw > 0) latest[1] = cw; }
            };
            while (true) {
                JsonNode frame = ch.next(until);
                String type = frame.path("type").asText("");
                if (type.equals("assistant")) emitClaudeUsage(frame.path("message").path("usage"), usageCapture);
                if (type.equals("result")) {
                    emitClaudeModelContextWindow(frame.path("modelUsage"), usageCapture);
                    if (frame.path("is_error").asBoolean()) {
                        throw new IOException(frame.path("result").asText("Claude 压缩上下文失败"));
                    }
                    break;
                }
            }
            keepWarm = true;
            return new CompactResult(true, "claude", "上下文已压缩整理，后续对话将继续保持精简记忆。", latest[0], latest[1]);
        } finally {
            if (keepWarm && matchedKey != null) releaseChannel(claudePool, matchedKey, ch);
            else ch.close();
        }
    }

    private static class NoopListener implements DshSdkSession.Listener {
        @Override public void onTurnStarted(int turn) { }
        @Override public void onStepStarted(int turn, int step) { }
        @Override public void onToolCall(String callId, String name, String arguments) { }
        @Override public void onToolResult(String callId, String text, boolean isError) { }
        @Override public void onTextDelta(String text) { }
        @Override public void onThinkingDelta(String text) { }
        @Override public void onAssistantMessage(String text, String reasoning) { }
        @Override public void onTurnEnded(boolean failed, String reason) { }
        @Override public void onIdle() { }
    }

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

    /** 取 Codex {@code CodexErrorInfo} 的错误码：字符串枚举直接返回，对象形式（如 httpConnectionFailed）返回其键名。 */
    static String codexErrorCode(JsonNode info) {
        if (info == null || info.isMissingNode() || info.isNull()) return "";
        if (info.isTextual()) return info.asText("");
        if (info.isObject() && info.fieldNames().hasNext()) return info.fieldNames().next();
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
        /** 请求序号：回合循环、取消与运行中插话可能来自不同线程，必须原子递增。 */
        final java.util.concurrent.atomic.AtomicLong seq = new java.util.concurrent.atomic.AtomicLong();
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
                    if (eof) {
                        // 带上 stderr 末尾几行：Claude Code 找不到 --resume 会话时只在 stderr 报「No conversation found」后退出，
                        // 续接降级判定依赖这段原因
                        String tail = String.join(" | ", process.diagnosticTail()).strip();
                        throw new IOException("引擎进程已退出，请检查登录、模型与权限配置" + (tail.isEmpty() ? "" : "（" + tail + "）"));
                    }
                }
                throw new IOException("引擎响应超时");
            } catch (InterruptedException ex) { Thread.currentThread().interrupt(); throw new IOException("操作中断", ex); }
        }
        private String threadModel;
        String openThread(String method, JsonNode params, long until) throws IOException {
            var result = rpc(method, params, until).path("result");
            if (params.path("isolatedDynamicTools").asBoolean() && !result.path("isolatedDynamicTools").asBoolean())
                throw new ToolIsolationException();
            threadModel = result.path("model").textValue();
            return result.path("thread").path("id").asText();
        }

        JsonNode rpc(String method, JsonNode params, long until) throws IOException {
            long id = seq.incrementAndGet(); send(json.createObjectNode().put("id", id).put("method", method).set("params", params));
            while (true) { JsonNode f = next(until); if (f.path("id").asLong(-1) == id) { if (f.has("error")) throw new IOException(f.path("error").path("message").asText()); return f; } }
        }
        void codexInit(long until) throws IOException {
            ObjectNode params = json.createObjectNode();
            params.putObject("clientInfo").put("name", "fengmotion").put("version", "0.2.3");
            params.putObject("capabilities").put("experimentalApi", true);
            rpc("initialize", params, until);
            send(json.createObjectNode().put("method", "initialized"));
        }
        void control(String subtype, ObjectNode data) throws IOException {
            data.put("subtype", subtype);
            send(json.createObjectNode().put("type", "control_request").put("request_id", Long.toString(seq.incrementAndGet())).set("request", data));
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
