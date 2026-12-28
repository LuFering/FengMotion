package com.fengmotion.server.harness.client;

import java.io.BufferedReader;
import java.io.IOException;
import java.time.Duration;
import java.nio.file.Path;
import java.util.function.BiPredicate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.harness.service.HarnessService.ModelEntry;
import com.fengmotion.server.harness.client.DshSdkSession.Listener;

/**
 * ACP v1（JSON-RPC 2.0，stdio 换行分帧）会话客户端。
 *
 * <p>一个实例绑定一个已启动的 ACP 引擎进程。它只负责协议与事件映射：初始化、
 * 新建/续接会话、逐项设置并回读配置、拒绝权限请求、提示词回合、取消与临时
 * {@code options} 会话回收。进程创建、强制关闭与业务接线由外层负责。</p>
 *
 * <p>ACP 的 {@code session/request_permission} 是服务端发起的 JSON-RPC 请求，
 * 必须在等待 {@code session/prompt} 响应期间也能立即回复，因此这里不复用只
 * 缓存通知的 {@link DshRpcTransport}，而是用独立读帧线程 + 单消费者分派循环。</p>
 */
public final class AcpSession {

    private static final int PROTOCOL_VERSION = 1;
    private static final Duration INITIALIZE_TIMEOUT = Duration.ofSeconds(60);
    private static final Duration CLEANUP_TIMEOUT = Duration.ofSeconds(2);
    private static final JsonNode EOF = com.fasterxml.jackson.databind.node.TextNode.valueOf("__ACP_EOF__");

    private static final Listener NOOP = new Listener() {
        @Override public void onTurnStarted(int turn) { }
        @Override public void onStepStarted(int turn, int step) { }
        @Override public void onToolCall(String callId, String name, String arguments) { }
        @Override public void onToolResult(String callId, String text, boolean isError) { }
        @Override public void onTextDelta(String text) { }
        @Override public void onThinkingDelta(String text) { }
        @Override public void onAssistantMessage(String text, String reasoning) { }
        @Override public void onTurnEnded(boolean failed, String reason) { }
        @Override public void onIdle() { }
    };

    private final BiPredicate<Path, JsonNode> permissions;
    private Path workspace;
    private final DshProcess process;
    private final ObjectMapper json;
    private final LinkedBlockingQueue<JsonNode> incoming = new LinkedBlockingQueue<>(2048);

    private volatile String activeSessionId;
    private volatile boolean cancelRequested;
    private volatile boolean stdoutClosed;
    private boolean readerStarted;
    private boolean initialized;
    private JsonNode configOptions = com.fasterxml.jackson.databind.node.MissingNode.getInstance();

    private boolean supportsImage;
    private boolean supportsLoad;
    private boolean supportsResume;
    private boolean supportsClose;
    private boolean supportsDelete;

    public AcpSession(DshProcess process, ObjectMapper json) {
        this(process, json, WorkspacePermissions::acp);
    }

    AcpSession(DshProcess process, ObjectMapper json, com.fengmotion.server.harness.domain.PermissionMode mode, ApprovalHandler handler) {
        this(process, json, (root, tool) -> new ToolPermissions(root, mode, handler).acp(tool).allowed());
    }

    AcpSession(DshProcess process, ObjectMapper json, BiPredicate<Path, JsonNode> permissions) {
        this.permissions = Objects.requireNonNull(permissions);
        this.process = Objects.requireNonNull(process, "process");
        this.json = Objects.requireNonNull(json, "json");
    }

    /**
     * 发起一轮 ACP 会话回合。
     *
     * @return 正文、本次会话 ID 与是否成功续接
     */
    public NativeHarnesses.RunResult run(NativeHarnesses.Selection selection, java.nio.file.Path cwd,
                                         String prompt, Supplier<String> fallbackPrompt,
                                         List<DshSdkSession.InlineImage> images,
                                         DshSdkSession.Listener listener, Duration budget,
                                         String resumeId) throws IOException {
        Objects.requireNonNull(selection, "selection");
        Objects.requireNonNull(cwd, "cwd");
        Listener active = listener == null ? NOOP : listener;
        List<DshSdkSession.InlineImage> safeImages = images == null ? List.of() : images;
        boolean unlimited = budget == null || budget.isZero() || budget.isNegative();
        long now = System.nanoTime();
        long overallDeadline = unlimited ? Long.MAX_VALUE : now + budget.toNanos();
        long initDeadline = Math.min(overallDeadline, now + INITIALIZE_TIMEOUT.toNanos());

        ensureInitialized(initDeadline);
        if (!safeImages.isEmpty() && !supportsImage) {
            throw new IOException("当前 ACP 引擎未声明图片输入能力，无法发送图片");
        }

        String cwdText = cwd.toAbsolutePath().normalize().toString();
        boolean hasResume = resumeId != null && !resumeId.isBlank();
        String sessionId;
        boolean resumed = false;
        JsonNode sessionResult;

        if (hasResume) {
            try {
                sessionResult = resumeSession(resumeId, cwdText, initDeadline);
                sessionId = resumeId;
                resumed = true;
            } catch (ResumeUnavailableException | RpcFailure failure) {
                if (Thread.currentThread().isInterrupted() || cancelRequested) {
                    throw failure;
                }
                if (System.nanoTime() >= initDeadline || (failure instanceof RpcFailure rpc && !rpc.sessionMissing())) {
                    throw failure;
                }
                active.onDiagnostic("session_reset",
                        "上一段对话的引擎会话已失效，本轮重新开始会话并附上项目上下文。");
                sessionResult = createSession(cwdText, initDeadline);
                sessionId = requireSessionId(sessionResult);
                resumed = false;
            }
        } else {
            sessionResult = createSession(cwdText, initDeadline);
            sessionId = requireSessionId(sessionResult);
        }

        activeSessionId = sessionId;
        configOptions = extractConfigOptions(sessionResult);
        if (cancelRequested) {
            sendCancelNotification(sessionId);
            throw new IOException("任务已取消");
        }

        applySelection(selection, initDeadline);
        if (cancelRequested) {
            sendCancelNotification(sessionId);
            throw new IOException("任务已取消");
        }

        active.onNativeSession(sessionId);
        reportSelection(active, selection.harness());
        String effectivePrompt = resumed
                ? (prompt == null ? "" : prompt)
                : resolvePrompt(prompt, fallbackPrompt);
        workspace = cwd.toAbsolutePath().normalize();
        try {
            return promptTurn(sessionId, effectivePrompt, safeImages, active, budget, overallDeadline, resumed);
        } finally {
            workspace = null;
        }
    }

    /** 发送协议级取消通知。可在任意线程调用，不抛受检异常。 */
    public void cancel() {
        cancelRequested = true;
        String sessionId = activeSessionId;
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }
        sendCancelNotification(sessionId);
    }

    /**
     * 用一条临时 ACP 会话读取模型目录与当前/指定模型的真实推理强度，随后删除或关闭该临时会话。
     */
    public List<ModelEntry> options(java.nio.file.Path cwd, String model, Duration budget) throws IOException {
        Objects.requireNonNull(cwd, "cwd");
        Duration effectiveBudget = (budget == null || budget.isZero() || budget.isNegative())
                ? INITIALIZE_TIMEOUT : budget;
        long deadline = System.nanoTime() + effectiveBudget.toNanos();
        String cwdText = cwd.toAbsolutePath().normalize().toString();
        String sessionId = null;
        try {
            ensureInitialized(deadline);
            JsonNode created = createSession(cwdText, deadline);
            sessionId = requireSessionId(created);
            activeSessionId = sessionId;
            JsonNode options = extractConfigOptions(created);
            configOptions = options;

            ConfigOption modelOption = findConfigOption(options, "model", List.of("model"));
            if (modelOption == null) {
                throw new IOException("当前 ACP 会话未提供模型配置项，无法读取模型目录");
            }
            Map<String, String> models = selectOptions(modelOption.node.path("options"));
            if (models.isEmpty()) {
                throw new IOException("当前 ACP 会话的模型配置项没有可选模型");
            }

            String requestedModel = model == null || model.isBlank() ? null : model;
            if (requestedModel != null) {
                if (!models.containsKey(requestedModel)) {
                    throw new IOException("所选模型不在当前 ACP 会话的可选列表中：" + requestedModel);
                }
                String currentBefore = modelOption.node.path("currentValue").asText("");
                if (requestedModel.equals(currentBefore)) {
                    verifyConfigOption(options, modelOption.id, requestedModel, "模型");
                } else {
                    options = setConfigOption(modelOption.id, requestedModel, deadline);
                    verifyConfigOption(options, modelOption.id, requestedModel, "模型");
                    configOptions = options;
                }
            }

            ConfigOption currentModelOption = findConfigOption(options, "model", List.of("model"));
            if (currentModelOption == null) {
                currentModelOption = modelOption;
            }
            Map<String, String> latestModels = selectOptions(currentModelOption.node.path("options"));
            if (latestModels.isEmpty()) {
                latestModels = models;
            }
            String currentModel = currentModelOption.node.path("currentValue").asText("");

            List<String> efforts = List.of();
            ConfigOption effortOption = findConfigOption(options, "thought_level",
                    List.of("effort", "reasoning_effort", "reasoningEffort", "thought_level"));
            if (effortOption != null && effortOption.node.path("options").isArray()) {
                efforts = List.copyOf(selectOptions(effortOption.node.path("options")).keySet());
            }

            List<ModelEntry> result = new ArrayList<>();
            for (Map.Entry<String, String> entry : latestModels.entrySet()) {
                boolean selected = entry.getKey().equals(currentModel);
                result.add(new ModelEntry(entry.getKey(), entry.getValue(), selected,
                        null, null, selected ? efforts : null));
            }
            return List.copyOf(result);
        } finally {
            if (sessionId != null) {
                cleanupTemporarySession(sessionId);
            }
        }
    }

    private void ensureInitialized(long deadline) throws IOException {
        if (initialized) {
            return;
        }
        startReader();
        ObjectNode params = json.createObjectNode();
        params.put("protocolVersion", PROTOCOL_VERSION);
        ObjectNode capabilities = params.putObject("clientCapabilities");
        ObjectNode fs = capabilities.putObject("fs");
        fs.put("readTextFile", false);
        fs.put("writeTextFile", false);
        capabilities.put("terminal", false);
        ObjectNode clientInfo = params.putObject("clientInfo");
        clientInfo.put("name", "FengMotion");
        clientInfo.put("version", "1.0.0");

        JsonNode result = request("initialize", params, deadline, null, null, false);
        JsonNode versionNode = result.path("protocolVersion");
        int version = versionNode.asInt(-1);
        if (version != PROTOCOL_VERSION) {
            throw new IOException("不支持的 ACP 协议版本："
                    + (versionNode.isMissingNode() ? "未声明" : versionNode.asText()));
        }
        JsonNode agentCapabilities = result.path("agentCapabilities");
        supportsImage = agentCapabilities.path("promptCapabilities").path("image").asBoolean(false);
        supportsLoad = agentCapabilities.path("loadSession").asBoolean(false);
        JsonNode sessionCapabilities = agentCapabilities.path("sessionCapabilities");
        supportsResume = advertised(sessionCapabilities.get("resume"));
        supportsClose = advertised(sessionCapabilities.get("close"));
        supportsDelete = advertised(sessionCapabilities.get("delete"));
        initialized = true;
    }

    private JsonNode createSession(String cwd, long deadline) throws IOException {
        ObjectNode params = sessionParams(cwd);
        return request("session/new", params, deadline, null, null, false);
    }

    private JsonNode resumeSession(String resumeId, String cwd, long deadline) throws IOException {
        if (!supportsResume && !supportsLoad) {
            throw new ResumeUnavailableException("当前 ACP 引擎未声明会话续接能力");
        }
        ObjectNode params = sessionParams(cwd);
        params.put("sessionId", resumeId);
        // 续接握手期间可能重放历史 session/update（session/load 必然重放），全部丢弃，不能进入本轮正文与工具流。
        if (supportsResume) {
            return request("session/resume", params, deadline, null, null, true);
        }
        return request("session/load", params, deadline, null, null, true);
    }

    private ObjectNode sessionParams(String cwd) {
        ObjectNode params = json.createObjectNode();
        params.put("cwd", cwd);
        params.putArray("mcpServers");
        return params;
    }

    private String requireSessionId(JsonNode result) throws IOException {
        String sessionId = result.path("sessionId").asText("");
        if (sessionId.isBlank()) {
            throw new IOException("ACP 会话响应缺少 sessionId");
        }
        return sessionId;
    }

    private static JsonNode extractConfigOptions(JsonNode result) {
        JsonNode options = result.path("configOptions");
        return options.isArray() ? options : com.fasterxml.jackson.databind.node.MissingNode.getInstance();
    }

    private void applySelection(NativeHarnesses.Selection selection, long deadline) throws IOException {
        JsonNode options = currentConfigOptions();
        String wantedModel = selection.model();
        ConfigOption modelOption = findConfigOption(options, "model", List.of("model"));
        if (wantedModel != null && !wantedModel.isBlank()) {
            if (modelOption == null) {
                throw new IOException("当前 ACP 会话未提供模型配置项，无法确认模型选择：" + wantedModel);
            }
            Map<String, String> available = selectOptions(modelOption.node.path("options"));
            if (!available.containsKey(wantedModel)) {
                throw new IOException("所选模型不在当前 ACP 会话的可选列表中：" + wantedModel);
            }
            if (!wantedModel.equals(modelOption.node.path("currentValue").asText())) {
                options = setConfigOption(modelOption.id, wantedModel, deadline);
            }
            verifyConfigOption(options, modelOption.id, wantedModel, "模型");
            configOptions = options;
        }

        String wantedEffort = selection.reasoningEffort();
        ConfigOption effortOption = findConfigOption(options, "thought_level",
                List.of("effort", "reasoning_effort", "reasoningEffort", "thought_level"));
        // 续接时上轮的显式强度可能仍然保留。只有引擎声明了 default 才能主动复位。
        if (wantedEffort == null && effortOption != null
                && selectOptions(effortOption.node.path("options")).containsKey("default")) {
            wantedEffort = "default";
        }
        if (wantedEffort != null && !wantedEffort.isBlank()) {
            if (effortOption == null) {
                throw new IOException("当前模型未提供推理强度配置项，无法确认强度选择：" + wantedEffort);
            }
            Map<String, String> available = selectOptions(effortOption.node.path("options"));
            if (!available.containsKey(wantedEffort)) {
                throw new IOException("所选推理强度不在当前模型的可选列表中：" + wantedEffort
                        + "（可选：" + String.join(", ", available.keySet()) + "）");
            }
            if (!wantedEffort.equals(effortOption.node.path("currentValue").asText())) {
                options = setConfigOption(effortOption.id, wantedEffort, deadline);
            }
            verifyConfigOption(options, effortOption.id, wantedEffort, "推理强度");
            if (wantedModel != null && modelOption != null) {
                verifyConfigOption(options, modelOption.id, wantedModel, "模型");
            }
            configOptions = options;
        }
    }

    /** 这里只展示引擎最终回读的配置，缺失项不使用请求值代填。 */
    private void reportSelection(Listener listener, String harness) {
        var model = findConfigOption(configOptions, "model", List.of("model"));
        if (model == null) return;
        String modelId = model.node.path("currentValue").asText("");
        if (modelId.isBlank()) return;
        var effort = findConfigOption(configOptions, "thought_level",
                List.of("effort", "reasoning_effort", "reasoningEffort", "thought_level"));
        String value = effort == null ? "" : effort.node.path("currentValue").asText("");
        String detail = com.fengmotion.server.harness.domain.HarnessEngine.selected(harness).label
                + " · " + modelId + (value.isBlank() ? "" : " · " + value);
        listener.onDiagnostic("selection", ProcessOutput.redact(detail));
    }

    private JsonNode setConfigOption(String configId, String value, long deadline) throws IOException {
        ObjectNode params = json.createObjectNode();
        params.put("sessionId", activeSessionId);
        params.put("configId", configId);
        params.put("value", value);
        JsonNode result = request("session/set_config_option", params, deadline, null, null, false);
        JsonNode updated = result.path("configOptions");
        if (!updated.isArray()) {
            throw new IOException("ACP set_config_option 未返回完整 configOptions，configId=" + configId);
        }
        configOptions = updated;
        return updated;
    }

    private static void verifyConfigOption(JsonNode options, String configId, String expected, String label)
            throws IOException {
        if (options == null || !options.isArray()) {
            throw new IOException("ACP " + label + "配置回读缺少 configOptions");
        }
        for (JsonNode option : options) {
            if (configId.equals(option.path("id").asText(""))) {
                String actual = option.path("currentValue").asText("<缺失>");
                if (!expected.equals(actual)) {
                    throw new IOException("ACP " + label + "配置未生效：configId=" + configId
                            + "，期望=" + expected + "，实际=" + actual);
                }
                return;
            }
        }
        throw new IOException("ACP " + label + "配置回读缺少 configId=" + configId);
    }

    private JsonNode currentConfigOptions() {
        return configOptions != null && configOptions.isArray()
                ? configOptions : json.createArrayNode();
    }

    private static boolean advertised(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return false;
        }
        return !node.isBoolean() || node.asBoolean();
    }

    private NativeHarnesses.RunResult promptTurn(String sessionId, String prompt,
                                                 List<DshSdkSession.InlineImage> images,
                                                 Listener listener, Duration budget,
                                                 long deadline, boolean resumed) throws IOException {
        ObjectNode params = json.createObjectNode();
        params.put("sessionId", sessionId);
        ArrayNode blocks = params.putArray("prompt");
        ObjectNode textBlock = json.createObjectNode();
        textBlock.put("type", "text");
        textBlock.put("text", prompt);
        blocks.add(textBlock);
        for (DshSdkSession.InlineImage image : images) {
            if (image == null || image.base64() == null || image.mimeType() == null) {
                continue;
            }
            ObjectNode imageBlock = json.createObjectNode();
            imageBlock.put("type", "image");
            imageBlock.put("data", image.base64());
            imageBlock.put("mimeType", image.mimeType());
            blocks.add(imageBlock);
        }

        listener.onTurnStarted(1);
        TurnMapper mapper = new TurnMapper(listener, workspace);
        JsonNode result;
        try {
            result = request("session/prompt", params, deadline, listener, mapper, false);
        } catch (AcpTimeoutException timeout) {
            sendCancelNotification(sessionId);
            long seconds = budget == null ? 0 : Math.max(1, budget.toSeconds());
            throw new IOException("等待 Agent 完成超时（" + seconds + " 秒）", timeout);
        }

        String stopReason = result.path("stopReason").asText("");
        if (!"end_turn".equals(stopReason)) {
            String reason = stopReasonReason(stopReason);
            listener.onTurnEnded(true, reason);
            listener.onIdle();
            throw new IOException(reason);
        }

        JsonNode usage = result.path("usage");
        if (!usage.isObject()) {
            usage = result.path("_meta").path("usage");
        }
        // usage_update 是快照，优先采用本轮终态统计，避免重复计算上下文占用。
        emitUsage(TurnMapper.hasTokenFields(usage) ? usage : mapper.latestUsage, listener);

        String answer = mapper.answer();
        String reasoning = mapper.reasoning();
        // ACP 发送扁平增量，不能走依赖 DSH turn/step 时间线的回调。
        listener.onAssistantMessage(answer, reasoning);
        if (answer.isBlank()) {
            String reason = "引擎结束但没有返回回复";
            listener.onTurnEnded(true, reason);
            listener.onIdle();
            throw new IOException(reason);
        }
        listener.onTurnEnded(false, null);
        listener.onIdle();
        return new NativeHarnesses.RunResult(answer, sessionId, resumed);
    }

    private static String stopReasonReason(String stopReason) {
        if (stopReason == null || stopReason.isBlank()) {
            return "引擎未返回 stopReason";
        }
        return switch (stopReason) {
            case "cancelled" -> "任务已取消";
            case "max_tokens" -> "模型达到最大输出 token 限制";
            case "max_turn_requests" -> "达到本轮最大引擎请求次数限制";
            case "refusal" -> "引擎拒绝继续处理本轮请求";
            default -> "引擎异常停止：" + stopReason;
        };
    }

    private static String resolvePrompt(String prompt, Supplier<String> fallbackPrompt) {
        String fallback = null;
        if (fallbackPrompt != null) {
            fallback = fallbackPrompt.get();
        }
        if (fallback != null && !fallback.isBlank()) {
            return fallback;
        }
        return prompt == null ? "" : prompt;
    }

    private void cleanupTemporarySession(String sessionId) {
        if (supportsDelete && deleteSession(sessionId)) {
            activeSessionId = null;
            return;
        }
        if (supportsClose) {
            closeSession(sessionId);
        }
        activeSessionId = null;
    }

    private boolean deleteSession(String sessionId) {
        try {
            ObjectNode params = json.createObjectNode();
            params.put("sessionId", sessionId);
            long deadline = System.nanoTime() + CLEANUP_TIMEOUT.toNanos();
            request("session/delete", params, deadline, null, null, false);
            return true;
        } catch (IOException | RuntimeException ignored) {
            return false;
        }
    }

    private void closeSession(String sessionId) {
        try {
            ObjectNode params = json.createObjectNode();
            params.put("sessionId", sessionId);
            long deadline = System.nanoTime() + CLEANUP_TIMEOUT.toNanos();
            request("session/close", params, deadline, null, null, false);
        } catch (IOException | RuntimeException ignored) {
            // 临时会话回收失败不覆盖主结果；调用方最终会关闭进程。
        }
    }

    private void sendCancelNotification(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return;
        }
        try {
            ObjectNode frame = json.createObjectNode();
            frame.put("jsonrpc", "2.0");
            frame.put("method", "session/cancel");
            ObjectNode params = frame.putObject("params");
            params.put("sessionId", sessionId);
            process.writeLine(frame);
        } catch (IOException | RuntimeException ignored) {
            // 通道已关闭时由外层回收进程。
        }
    }

    private void startReader() {
        if (readerStarted) {
            return;
        }
        readerStarted = true;
        BufferedReader stdout = process.openStdout();
        Thread.ofVirtual().name("acp-stdout").start(() -> {
            try {
                String line;
                while ((line = DshProcess.readLine(stdout)) != null) {
                    if (line.isBlank()) {
                        continue;
                    }
                    JsonNode frame;
                    try {
                        frame = json.readTree(line);
                    } catch (IOException malformed) {
                        continue;
                    }
                    if (frame == null || !frame.isObject()) {
                        continue;
                    }
                    if (!incoming.offer(frame)) {
                        incoming.clear();
                        break;
                    }
                }
            } catch (IOException ignored) {
                // 子进程退出或管道关闭
            } finally {
                stdoutClosed = true;
                if (!incoming.offer(EOF)) { incoming.clear(); incoming.offer(EOF); }
            }
        });
    }

    private JsonNode request(String method, JsonNode params, long deadline, Listener listener,
                             TurnMapper mapper, boolean suppressUpdates) throws IOException {
        startReader();
        long id = process.nextRequestId();
        process.sendRequest(id, method, params);
        while (true) {
            JsonNode frame = nextFrame(method, deadline);
            if (frame.has("method")) {
                if (frame.has("id")) {
                    long before = System.nanoTime();
                    handleAgentRequest(frame, listener);
                    if (deadline != Long.MAX_VALUE) deadline += System.nanoTime() - before;
                } else {
                    handleNotification(frame, mapper, suppressUpdates);
                }
                continue;
            }
            if (!frame.has("id")) {
                continue;
            }
            if (frame.path("id").asLong(Long.MIN_VALUE) != id) {
                continue;
            }
            JsonNode error = frame.get("error");
            if (error != null && error.isObject() && !error.isEmpty()) {
                int code = error.path("code").asInt(-32603);
                String message = error.path("message").asText("");
                if (message.isBlank()) {
                    message = "未知错误";
                }
                String detail = ProcessOutput.redact(message);
                throw new RpcFailure(method, code, detail.substring(0, Math.min(500, detail.length())));
            }
            return frame.path("result");
        }
    }

    private JsonNode nextFrame(String method, long deadline) throws IOException {
        JsonNode frame;
        if (deadline == Long.MAX_VALUE) {
            try {
                frame = incoming.take();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IOException("操作中断（等待 " + method + "）", interrupted);
            }
        } else {
            long remaining = deadline - System.nanoTime();
            if (remaining <= 0) {
                throw new AcpTimeoutException(method);
            }
            try {
                frame = incoming.poll(remaining, TimeUnit.NANOSECONDS);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IOException("操作中断（等待 " + method + "）", interrupted);
            }
            if (frame == null) {
                throw new AcpTimeoutException(method);
            }
        }
        if (frame == EOF) {
            if (Thread.currentThread().isInterrupted()) {
                throw new IOException("操作中断（等待 " + method + "）");
            }
            String detail = stdoutClosed ? "ACP 子进程已退出" : "ACP 标准输出已关闭";
            throw new IOException(detail + "，未收到 " + method + " 响应");
        }
        return frame;
    }

    private void handleNotification(JsonNode frame, TurnMapper mapper, boolean suppressUpdates) {
        if (suppressUpdates) {
            return;
        }
        if (!"session/update".equals(frame.path("method").asText(""))) {
            return;
        }
        JsonNode params = frame.path("params");
        String sessionId = params.path("sessionId").asText("");
        String current = activeSessionId;
        if (current == null || current.isBlank()) {
            return;
        }
        if (!sessionId.equals(current)) {
            return;
        }
        JsonNode update = params.path("update");
        if (update == null || !update.isObject()) {
            return;
        }
        if ("config_option_update".equals(update.path("sessionUpdate").asText(""))) {
            JsonNode options = update.path("configOptions");
            if (options.isArray()) {
                configOptions = options;
            }
        }
        if (mapper != null) {
            mapper.accept(update);
        }
    }

    private void handleAgentRequest(JsonNode frame, Listener listener) throws IOException {
        String method = frame.path("method").asText("");
        JsonNode params = frame.path("params");
        ObjectNode response = json.createObjectNode();
        response.put("jsonrpc", "2.0");
        response.set("id", frame.get("id"));

        if ("session/request_permission".equals(method)) {
            boolean current = workspace != null && !cancelRequested && params.path("sessionId").asText("").equals(activeSessionId);
            boolean allowed = current && permissions.test(workspace, params.path("toolCall"));
            String option = current ? optionId(params.path("options"), allowed ? "allow_once" : "reject_once") : null;
            ObjectNode outcome = response.putObject("result").putObject("outcome");
            if (cancelRequested || option == null) {
                outcome.put("outcome", "cancelled");
            } else {
                outcome.put("outcome", "selected").put("optionId", option);
            }
            process.writeLine(response);
            if (listener != null) {
                String detail = !outcome.has("optionId") ? "权限请求已取消"
                        : allowed ? "已单次允许项目内操作" : "已拒绝权限请求";
                listener.onDiagnostic("permission", detail);
            }
            return;
        }

        ObjectNode error = response.putObject("error");
        error.put("code", -32601);
        error.put("message", "客户端不支持该方法：" + method);
        process.writeLine(response);
    }

    private static String optionId(JsonNode options, String kind) {
        if (options == null || !options.isArray()) {
            return null;
        }
        for (JsonNode option : options) {
            String id = option.path("optionId").asText("");
            if (kind.equals(option.path("kind").asText()) && !id.isBlank()) return id;
        }
        return null;
    }

    private static ConfigOption findConfigOption(JsonNode options, String category, List<String> fallbackIds) {
        if (options == null || !options.isArray()) {
            return null;
        }
        for (JsonNode option : options) {
            if (category.equals(option.path("category").asText(""))) {
                String id = option.path("id").asText("");
                if (!id.isBlank()) {
                    return new ConfigOption(id, option);
                }
            }
        }
        for (JsonNode option : options) {
            String id = option.path("id").asText("");
            if (!id.isBlank() && fallbackIds.contains(id)) {
                return new ConfigOption(id, option);
            }
        }
        return null;
    }

    private static Map<String, String> selectOptions(JsonNode node) {
        Map<String, String> values = new LinkedHashMap<>();
        collectSelectOptions(node, values);
        return values;
    }

    private static void collectSelectOptions(JsonNode node, Map<String, String> out) {
        if (node == null || node.isMissingNode() || node.isNull()) {
            return;
        }
        if (node.isArray()) {
            for (JsonNode child : node) {
                collectSelectOptions(child, out);
            }
            return;
        }
        if (!node.isObject()) {
            return;
        }
        if (node.path("options").isArray() && !node.has("value")) {
            collectSelectOptions(node.path("options"), out);
            return;
        }
        if (node.has("value")) {
            String value = node.path("value").asText("");
            if (!value.isBlank()) {
                String name = node.path("name").asText("");
                out.putIfAbsent(value, name.isBlank() ? value : name);
            }
        }
    }

    private static void emitUsage(JsonNode usage, Listener listener) {
        if (usage == null || !usage.isObject() || usage.isEmpty() || listener == null) {
            return;
        }
        long rawInput = longField(usage, "inputTokens", "input_tokens", "input");
        long output = longField(usage, "outputTokens", "output_tokens", "output");
        long cacheRead = longField(usage, "cachedReadTokens", "cacheReadTokens",
                "cached_read_tokens", "cache_read_input_tokens");
        long cacheWrite = longField(usage, "cachedWriteTokens", "cacheWriteTokens",
                "cached_write_tokens", "cache_creation_input_tokens");
        long total = longField(usage, "totalTokens", "total_tokens", "total");
        if (rawInput < 0 && output < 0 && cacheRead < 0 && cacheWrite < 0 && total < 0) {
            return;
        }
        long input = rawInput;
        if (rawInput >= 0 && (cacheRead >= 0 || cacheWrite >= 0)) {
            long cached = Math.max(0L, cacheRead) + Math.max(0L, cacheWrite);
            if (rawInput >= cached) {
                input = rawInput - cached;
            }
        }
        if (total < 0 && rawInput >= 0 && output >= 0) {
            total = rawInput + output;
        }
        listener.onUsage(new Listener.TokenUsage(input, output, cacheRead, cacheWrite, total));
    }

    private static long longField(JsonNode node, String... names) {
        for (String name : names) {
            JsonNode value = node.get(name);
            if (value == null || value.isNull()) {
                continue;
            }
            if (value.isNumber()) {
                return value.asLong();
            }
            if (value.isTextual()) {
                try {
                    return Long.parseLong(value.asText().strip());
                } catch (NumberFormatException ignored) {
                    // 尝试下一个别名
                }
            }
        }
        return -1L;
    }

    private record ConfigOption(String id, JsonNode node) { }

    private static final class ToolState {
        String content = "";
        String status = "";
        boolean resultEmitted;
    }

    private static final class TurnMapper {
        private final Listener listener;
        private JsonNode latestUsage;
        private final StringBuilder answer = new StringBuilder();
        private final StringBuilder reasoning = new StringBuilder();
        private final Map<String, ToolState> tools = new LinkedHashMap<>();

        private final Path root;

        TurnMapper(Listener listener, Path root) {
            this.root = root;
            this.listener = listener;
        }

        String answer() {
            return answer.toString();
        }

        String reasoning() {
            return reasoning.toString();
        }

        void accept(JsonNode update) {
            String type = update.path("sessionUpdate").asText("");
            switch (type) {
                case "agent_message_chunk" -> {
                    String text = contentText(contentOf(update));
                    if (!text.isEmpty()) {
                        answer.append(text);
                        listener.onTextDelta(text);
                    }
                }
                case "agent_thought_chunk" -> {
                    String text = contentText(contentOf(update));
                    if (!text.isEmpty()) {
                        reasoning.append(text);
                        listener.onThinkingDelta(text);
                    }
                }
                case "tool_call" -> onToolCall(update);
                case "tool_call_update" -> onToolCallUpdate(update);
                case "usage_update" -> onUsageUpdate(update);
                case "token_usage" -> emitUsage(update.path("usage"), listener);
                case "session_info_update" -> {
                    String title = update.path("title").asText("");
                    if (!title.isBlank()) {
                        listener.onSessionTitle(title);
                    }
                }
                case "plan" -> {
                    // 计划更新没有对应的现有事件通道，保持静默不伪造正文。
                }
                default -> {
                    // 未知 sessionUpdate 按协议忽略。
                }
            }
        }

        private static JsonNode contentOf(JsonNode update) {
            JsonNode content = update.get("content");
            return content == null ? update : content;
        }

        private void onToolCall(JsonNode update) {
            String callId = update.path("toolCallId").asText("");
            if (callId.isBlank()) {
                return;
            }
            String name = update.path("name").asText("");
            if (name.isBlank()) {
                name = update.path("title").asText("");
            }
            if (name.isBlank()) {
                name = update.path("kind").asText("tool");
            }
            String arguments = rawText(update.get("rawInput"));
            ToolState state = tools.computeIfAbsent(callId, ignored -> new ToolState());
            if (update.has("content") && update.get("content").isArray()) {
                state.content = toolContentText(update.path("content"));
            }
            String status = update.path("status").asText("");
            if (!status.isBlank()) {
                state.status = status;
            }
            listener.onToolCall(callId, ToolPermissions.display(root, name), ToolPermissions.display(root, arguments));
            emitTerminalToolResult(callId, state);
        }

        private void onToolCallUpdate(JsonNode update) {
            String callId = update.path("toolCallId").asText("");
            if (callId.isBlank()) {
                return;
            }
            ToolState state = tools.computeIfAbsent(callId, ignored -> new ToolState());
            if (update.has("content") && update.get("content").isArray()) {
                state.content = toolContentText(update.path("content"));
            } else if (state.content.isBlank() && update.has("rawOutput")) {
                state.content = rawText(update.get("rawOutput"));
            }
            String status = update.path("status").asText("");
            if (!status.isBlank()) {
                state.status = status;
            }
            emitTerminalToolResult(callId, state);
        }

        private void emitTerminalToolResult(String callId, ToolState state) {
            if (state.resultEmitted) {
                return;
            }
            boolean completed = "completed".equals(state.status) || "failed".equals(state.status);
            if (!completed) {
                return;
            }
            state.resultEmitted = true;
            listener.onToolResult(callId, state.content, "failed".equals(state.status));
        }

        private void onUsageUpdate(JsonNode update) {
            long used = update.path("used").asLong(-1L);
            long size = update.path("size").asLong(-1L);
            if (size > 0) {
                listener.onContextWindow(size);
            }
            JsonNode usage = update.path("cumulativeUsage");
            if (!usage.isObject()) {
                usage = update.path("usage");
            }
            if (!usage.isObject() && hasTokenFields(update)) {
                usage = update;
            }
            if (hasTokenFields(usage)) latestUsage = usage;
            if (used >= 0) listener.onContextUsed(used);
        }

        private static boolean hasTokenFields(JsonNode node) {
            return node.has("inputTokens") || node.has("outputTokens") || node.has("totalTokens")
                    || node.has("input_tokens") || node.has("output_tokens") || node.has("total_tokens")
                    || node.has("input") || node.has("output") || node.has("total");
        }

        private String toolContentText(JsonNode content) {
            StringBuilder out = new StringBuilder();
            for (JsonNode item : content) {
                String type = item.path("type").asText("");
                if ("content".equals(type)) {
                    appendToolPart(out, contentText(item.path("content")));
                } else if ("diff".equals(type)) {
                    String path = item.path("path").asText("");
                    if (!path.isBlank()) {
                        appendToolPart(out, path);
                    } else if (item.has("newText")) {
                        appendToolPart(out, rawText(item.get("newText")));
                    }
                } else if ("terminal".equals(type)) {
                    String terminalId = item.path("terminalId").asText("");
                    if (!terminalId.isBlank()) {
                        appendToolPart(out, "terminal:" + terminalId);
                    }
                } else {
                    appendToolPart(out, contentText(item));
                }
            }
            return out.toString();
        }

        private static void appendToolPart(StringBuilder out, String text) {
            if (text == null || text.isEmpty()) {
                return;
            }
            if (out.length() > 0) {
                out.append('\n');
            }
            out.append(text);
        }

        private String rawText(JsonNode node) {
            if (node == null || node.isMissingNode() || node.isNull()) {
                return "";
            }
            return node.isTextual() ? node.asText() : node.toString();
        }

        private String contentText(JsonNode content) {
            if (content == null || content.isMissingNode() || content.isNull()) {
                return "";
            }
            if (content.isTextual()) {
                return content.asText();
            }
            if (content.isArray()) {
                List<String> parts = new ArrayList<>();
                for (JsonNode item : content) {
                    String part = contentText(item);
                    if (!part.isEmpty()) {
                        parts.add(part);
                    }
                }
                return String.join("\n", parts);
            }
            if (!content.isObject()) {
                return "";
            }
            String type = content.path("type").asText("");
            if (content.has("text")) {
                return content.path("text").asText("");
            }
            if ("image".equals(type)) {
                return "[图片]";
            }
            if ("audio".equals(type)) {
                return "[音频]";
            }
            if ("resource_link".equals(type)) {
                String name = content.path("name").asText("");
                return name.isBlank() ? content.path("uri").asText("") : name;
            }
            if ("resource".equals(type)) {
                return content.path("resource").path("text").asText("");
            }
            if (content.has("content")) {
                return contentText(content.get("content"));
            }
            return "";
        }
    }

    private static final class RpcFailure extends IOException {
        final int code;

        RpcFailure(String method, int code, String message) {
            super("ACP 请求失败（" + method + "）：" + code + " " + message);
            this.code = code;
        }

        boolean sessionMissing() {
            String detail = getMessage().toLowerCase(java.util.Locale.ROOT);
            return code == -32601 || (code != -32000 && (detail.contains("session not found")
                    || detail.contains("unknown session") || detail.contains("session expired")
                    || detail.contains("session does not exist")));
        }
    }

    private static final class AcpTimeoutException extends IOException {
        AcpTimeoutException(String method) {
            super("等待 ACP 响应超时（" + method + "）");
        }
    }

    private static final class ResumeUnavailableException extends IOException {
        ResumeUnavailableException(String message) {
            super(message);
        }
    }
}
