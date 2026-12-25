package com.fengmotion.server.harness.client;

import java.io.IOException;
import java.time.Duration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

public class DshSdkSession {

    static final Duration HEARTBEAT_INTERVAL = Duration.ofSeconds(15);

    Duration heartbeatInterval = HEARTBEAT_INTERVAL;

    public static final Duration DEFAULT_TIMEOUT = Duration.ofSeconds(180);

    public interface Listener {

        default CodexTurnTools codexTools() { return null; }

        default void onHeartbeat() { }

        void onTurnStarted(int turn);

        void onStepStarted(int turn, int step);

        void onToolCall(String callId, String name, String arguments);

        void onToolResult(String callId, String text, boolean isError);

        void onTextDelta(String text);

        default void onTextDelta(int turn, int step, String attempt, String text) { onTextDelta(text); }

        void onThinkingDelta(String text);

        void onAssistantMessage(String text, String reasoning);

        default void onAssistantMessage(int turn, int step, String text, String reasoning) { onAssistantMessage(text, reasoning); }

        default boolean collectAfterHandoff() { return false; }

        /**
         * 原生引擎刚拿到（或确认续接到）会话 ID 时回调，早于本轮结束。
         * 调用方据此立即保存会话绑定：即使本轮随后失败或被停止，下一轮也能续接同一段上下文。
         */
        default void onNativeSession(String sessionId) { }

        default void onSessionTitle(String title) {
            // 默认忽略
        }

        default void onUsage(TokenUsage usage) {
            // 默认忽略
        }

        record TokenUsage(long inputTokens, long outputTokens, long cacheReadTokens,
                          long cacheWriteTokens, long totalTokens) {
        }

        /** 当前上下文占用量快照，与本轮计费输入分开。 */
        default void onContextUsed(long tokens) { }

        default void onContextWindow(long contextWindow) {
            // 默认忽略
        }

        default void onToolsTokens(long toolsTokens) {
            // 默认忽略
        }

        default void onContextBreakdown(ContextBreakdown breakdown) {
            // 默认忽略
        }

        default void onJob(JobInfo job) {
            // 默认忽略
        }

        default void onDeliverables(java.util.List<Deliverable> files) {
            // 默认忽略
        }

        record Deliverable(String path, String description) {
        }

        record ContextBreakdown(long systemTokens, long memoryTokens, long filesTokens,
                                long resultsTokens, long chatTokens) {
        }

        record JobInfo(String jobId, String kind, String label, String status,
                       long durationMs, String detail) {
        }

        void onTurnEnded(boolean failed, String reason);

        default void onDiagnostic(String kind, String detail) {
            // 默认忽略
        }

        void onIdle();
    }

    public record Outcome(String text, String reasoning, boolean failed, String failure) {
    }

    public record InlineImage(String base64, String mimeType) {

        private static final java.util.Set<String> ALLOWED =
                java.util.Set.of("image/png", "image/jpeg", "image/webp", "image/gif");

        public static boolean isSupported(String mimeType) {
            return mimeType != null && ALLOWED.contains(mimeType.toLowerCase(java.util.Locale.ROOT));
        }
    }

    private final DshRpcTransport transport;
    private final ObjectMapper json;
    private final String provider;
    private final String model;
    private final String reasoningEffort;
    private final ContextBreakdownMeter breakdownMeter = new ContextBreakdownMeter();
    private String lastSessionId;
    private String lastSelection;
    private String cwd;

    public DshSdkSession(DshProcess channel, ObjectMapper json, String provider, String model) {
        this(channel, json, provider, model, null);
    }

    public DshSdkSession(DshProcess channel, ObjectMapper json, String provider, String model,
                         String reasoningEffort) {
        this.transport = new DshRpcTransport(channel, json);
        this.json = json;
        this.provider = provider;
        this.model = model;
        this.reasoningEffort = reasoningEffort;
    }

    public void acceptStreamFrame(JsonNode frame) {
        transport.acceptStreamFrame(frame);
    }

    public String initialize(String cwd, Duration timeout) throws IOException {
        this.cwd = cwd;
        ObjectNode params = json.createObjectNode();
        params.put("cwd", cwd);
        params.put("provider", provider);
        params.put("model", model);
        if (reasoningEffort != null) {
            params.put("reasoningEffort", reasoningEffort);
        }
        JsonNode result = transport.request("initialize", params, timeout);
        JsonNode serverInfo = result.path("serverInfo");
        String name = serverInfo.path("name").asText("");
        if (name.isEmpty()) {
            throw new IOException("initialize 响应缺少 serverInfo.name");
        }
        return name;
    }

    public void resume(String sessionId, Duration timeout) throws IOException {
        ObjectNode params = json.createObjectNode();
        params.put("sessionId", sessionId);
        transport.request("session/resume", params, timeout);
    }

    /** 发送协议级取消通知（session/cancel），优先优雅中断而不粗暴强杀热进程。 */
    public void cancel(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) return;
        try {
            ObjectNode params = json.createObjectNode();
            params.put("sessionId", sessionId);
            transport.notify("session/cancel", params);
        } catch (IOException ignored) {
            // 通道已关或不支持时交由上层关闭进程
        }
    }

    public boolean isAlive() {
        return transport.isAlive();
    }

    public Outcome prompt(String sessionId, String text, Listener listener, Duration timeout)
            throws IOException {
        return prompt(sessionId, text, java.util.List.of(), listener, timeout);
    }

    public Outcome prompt(String sessionId, String text, java.util.List<InlineImage> images,
                          Listener listener, Duration timeout)
            throws IOException {
        return prompt(sessionId, text, images, listener, timeout, null, null);
    }

    public Outcome prompt(String sessionId, String text, java.util.List<InlineImage> images,
                          Listener listener, Duration timeout,
                          Duration foreground, Runnable onHandoff)
            throws IOException {
        ObjectNode params = json.createObjectNode();
        params.put("sessionId", sessionId);
        ArrayNode blocks = params.putArray("contentBlocks");
        ObjectNode block = json.createObjectNode();
        block.put("type", "text");
        block.put("text", text);
        blocks.add(block);

        if (images != null) {
            for (InlineImage image : images) {
                ObjectNode imageBlock = json.createObjectNode();
                imageBlock.put("type", "image");
                imageBlock.put("data", image.base64());
                imageBlock.put("mimeType", image.mimeType());
                blocks.add(imageBlock);
            }
        }
        Duration handshakeTimeout = (timeout == null || timeout.isZero() || timeout.isNegative())
                ? Duration.ofSeconds(60) : timeout;
        transport.clearStreamFrames();
        transport.request("session/prompt", params, handshakeTimeout);
        DshTurnEvents events = new DshTurnEvents(sessionId, cwd, breakdownMeter);
        Outcome result = new DshTurnReader(transport, events, heartbeatInterval)
                .read(listener, timeout, foreground, onHandoff);
        // SDK 只在配置变化时重发 header。只沿用同一进程、同一会话的实际回读。
        if (!sessionId.equals(lastSessionId)) lastSelection = null;
        lastSessionId = sessionId;
        if (events.selection() != null) lastSelection = events.selection();
        else if (lastSelection != null && !result.failed()) {
            listener.onDiagnostic("selection", lastSelection + "（沿用本会话上次回读）");
        }
        return result;
    }

}
