package com.fengmotion.server.creation.store;

import com.fengmotion.server.harness.client.ApprovalHandler;
import com.fengmotion.server.creation.store.PendingApprovalStore.ApprovalRequest;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;
import org.springframework.stereotype.Component;

/** 本进程内的实时说明、思考段与工具调用过程；支持只读快照查询与 SSE 增量推送，仅对发起任务的项目和会话可见。 */
@Component
public class CreationProgressStore {
    @org.springframework.beans.factory.annotation.Value("${fengmotion.creation.approval-timeout:PT10M}")
    private java.time.Duration approvalTimeout = java.time.Duration.ofMinutes(10);

    public ApprovalHandler approvals(String projectId, String requestId) {
        Entry entry = projectId == null ? null : active.get(projectId);
        return entry != null && entry.requestId.equals(requestId) ? entry.approvals : null;
    }

    public void decide(String projectId, String requestId, String id, ApprovalHandler.Decision vote) {
        Entry entry = active.get(projectId);
        if (entry == null || !entry.requestId.equals(requestId)) throw PendingApprovalStore.conflict();
        entry.approvals.decide(id, vote);
    }

    public record WaitingTurn(String projectId, String sessionId, String requestId, String approvalId) {}
    public List<WaitingTurn> waitingTurns() {
        return active.values().stream().flatMap(e -> e.pending.stream().limit(1))
                .map(a -> new WaitingTurn(a.projectId(), a.sessionId(), a.requestId(), a.approvalId())).toList();
    }

    static final int MAX_TEXT_CHARS = 120_000;
    static final int MAX_THINKING_CHARS = 160_000;
    static final int MAX_TOOL_CALLS = 300;
    private static final int MAX_TOOL_ARGS_CHARS = 1_000;
    /** 结构化提问工具（AskUserQuestion / requestUserInput）需保留完整 JSON 供前端渲染交互卡片，不得 1000 字硬截断。 */
    private static final int MAX_QUESTION_TOOL_ARGS_CHARS = 32_768;

    private final ConcurrentHashMap<String, Entry> active = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CopyOnWriteArrayList<Consumer<StreamEvent>>> listeners = new ConcurrentHashMap<>();
    static final int FINISHED_LIMIT = 64;
    /** requestId → 已结束那一轮的全文；按插入顺序淘汰最旧的 */
    private final java.util.Map<String, String> finished = java.util.Collections.synchronizedMap(
            new java.util.LinkedHashMap<>(16, 0.75f, false) {
                @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, String> eldest) { return size() > FINISHED_LIMIT; }
            });
    /** requestId → 已结束那一轮的思考与工具调用轨迹（用于随助手回复落盘） */
    private final java.util.Map<String, FinishedTrace> finishedTraces = java.util.Collections.synchronizedMap(
            new java.util.LinkedHashMap<>(16, 0.75f, false) {
                @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, FinishedTrace> eldest) { return size() > FINISHED_LIMIT; }
            });

    private static String channelKey(String projectId, String sessionId) {
        return projectId + "\u0000" + sessionId;
    }

    /** 订阅某个项目会话的实时创作增量流；支持 Last-Event-ID 断点回放，否则立刻回调一次初始 snapshot。 */
    public AutoCloseable subscribe(String projectId, String sessionId, Consumer<StreamEvent> listener) {
        return subscribe(projectId, sessionId, null, listener);
    }

    public AutoCloseable subscribe(String projectId, String sessionId, String lastEventId, Consumer<StreamEvent> listener) {
        if (projectId == null || sessionId == null || listener == null) return () -> { };
        String key = channelKey(projectId, sessionId);
        var list = listeners.computeIfAbsent(key, ignored -> new CopyOnWriteArrayList<>());
        list.add(listener);
        Entry entry = active.get(projectId);
        if (entry != null && sessionId.equals(entry.sessionId)) {
            List<StreamEvent> replayed = null;
            Snapshot snap = null;
            long snapSeq = 0;
            synchronized (entry) {
                replayed = tryReplay(entry, lastEventId);
                if (replayed == null) {
                    snap = snapshotOf(entry);
                    snapSeq = entry.lastSeq;
                }
            }
            if (replayed != null) {
                for (StreamEvent ev : replayed) {
                    try { listener.accept(ev); } catch (RuntimeException ignored) { }
                }
            } else if (snap != null) {
                try { listener.accept(StreamEvent.snapshot(snap).withSeq(snapSeq)); } catch (RuntimeException ignored) { }
            }
        }
        return () -> {
            var existing = listeners.get(key);
            if (existing != null) {
                existing.remove(listener);
                if (existing.isEmpty()) listeners.remove(key, existing);
            }
        };
    }

    private static List<StreamEvent> tryReplay(Entry entry, String lastEventId) {
        if (lastEventId == null || lastEventId.isBlank()) return null;
        int sep = lastEventId.lastIndexOf(':');
        if (sep <= 0) return null;
        String reqId = lastEventId.substring(0, sep);
        if (!entry.requestId.equals(reqId)) return null;
        long afterSeq;
        try {
            afterSeq = Long.parseLong(lastEventId.substring(sep + 1));
        } catch (NumberFormatException invalid) {
            return null;
        }
        if (afterSeq < entry.minBufferedSeq - 1 || afterSeq > entry.lastSeq
                || afterSeq < entry.approvalSeq || !entry.pending.isEmpty()) return null;
        List<StreamEvent> out = new ArrayList<>();
        for (StreamEvent ev : entry.replay) {
            if (ev.seq() != null && ev.seq() > afterSeq) out.add(ev);
        }
        return out;
    }

    private void emit(String projectId, String sessionId, StreamEvent event) {
        if (projectId == null || sessionId == null || event == null) return;
        StreamEvent sequenced = event;
        Entry entry = active.get(projectId);
        if (entry != null && sessionId.equals(entry.sessionId) && entry.requestId.equals(event.requestId())) {
            synchronized (entry) {
                long seq = ++entry.lastSeq;
                sequenced = event.withSeq(seq);
                if (!"snapshot".equals(event.type())) {
                    entry.replay.addLast(sequenced);
                    while (entry.replay.size() > MAX_REPLAY_EVENTS) {
                        entry.replay.pollFirst();
                    }
                    StreamEvent head = entry.replay.peekFirst();
                    entry.minBufferedSeq = head != null && head.seq() != null ? head.seq() : seq;
                }
            }
        }
        var list = listeners.get(channelKey(projectId, sessionId));
        if (list == null || list.isEmpty()) return;
        for (var listener : list) {
            try { listener.accept(sequenced); } catch (RuntimeException ignored) { }
        }
    }

    public void begin(String projectId, String sessionId, String requestId) {
        if (projectId != null && sessionId != null && requestId != null) {
            Entry entry = new Entry(sessionId, requestId);
            entry.approvals = new PendingApprovalStore(projectId, sessionId, requestId, approvalTimeout, pending -> {
                synchronized (entry) {
                    entry.pending = pending;
                    entry.approvalSeq = entry.lastSeq + 1;
                    emit(projectId, sessionId, StreamEvent.snapshot(snapshotOf(entry)));
                }
            });
            Entry previous = active.put(projectId, entry);
            if (previous != null) previous.approvals.close();
            emit(projectId, sessionId, StreamEvent.snapshot(new Snapshot(requestId, "")));
        }
    }

    public void append(String projectId, String requestId, String text) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && text != null && !text.isEmpty()) {
            synchronized (entry) {
                entry.openReasoning = null;
                if (!text.isBlank()) {
                    entry.activeActivity = "text";
                    entry.activeDiagnosticKind = null;
                    entry.activeDiagnosticDetail = null;
                }
                if (entry.text.length() < MAX_TEXT_CHARS) {
                    int allow = Math.min(text.length(), MAX_TEXT_CHARS - entry.text.length());
                    entry.text.append(text, 0, allow);
                }
            }
            // 即使内存快照触顶，仍继续向在线 SSE 订阅者透传最新 delta，绝不让长任务前端假死不动
            emit(projectId, entry.sessionId, StreamEvent.textDelta(requestId, text));
        }
    }

    public void appendThinking(String projectId, String requestId, String text) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && text != null && !text.isEmpty()) {
            int offset;
            int order;
            synchronized (entry) {
                entry.activeActivity = "thinking";
                entry.activeDiagnosticKind = null;
                entry.activeDiagnosticDetail = null;
                if (entry.openReasoning == null) {
                    entry.openReasoning = new MutableReasoning(entry.text.length(), entry.nextOrder++);
                    entry.reasoningSegments.add(entry.openReasoning);
                }
                if (entry.thinkingChars < MAX_THINKING_CHARS) {
                    int allow = Math.min(text.length(), MAX_THINKING_CHARS - entry.thinkingChars);
                    entry.openReasoning.text.append(text, 0, allow);
                    entry.thinkingChars += allow;
                }
                offset = entry.openReasoning.textOffset;
                order = entry.openReasoning.order;
            }
            emit(projectId, entry.sessionId, StreamEvent.thinkingDelta(requestId, text, offset, order));
        }
    }

    public void recordToolCall(String projectId, String requestId, String callId, String name, String arguments) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && name != null && !name.isBlank()) {
            ToolCall recorded;
            synchronized (entry) {
                entry.openReasoning = null;
                entry.activeDiagnosticKind = null;
                entry.activeDiagnosticDetail = null;
                String cleanName = name.strip();
                String safeArgs = isQuestionTool(cleanName)
                        ? preserveQuestionArgs(arguments, MAX_QUESTION_TOOL_ARGS_CHARS)
                        : truncate(arguments, MAX_TOOL_ARGS_CHARS);
                if (entry.toolCalls.size() >= MAX_TOOL_CALLS) {
                    entry.toolCalls.remove(0);
                }
                String resolvedId = callId != null && !callId.isBlank() ? callId : ("tool-" + entry.nextOrder);
                int offset = entry.text.length();
                int order = entry.nextOrder++;
                entry.toolCalls.add(new MutableToolCall(resolvedId, cleanName, safeArgs, offset, order));
                entry.activeActivity = "tool";
                entry.activeToolName = cleanName;
                entry.activeToolArgs = safeArgs;
                recorded = new ToolCall(resolvedId, cleanName, safeArgs, offset, order, false, false);
            }
            emit(projectId, entry.sessionId, StreamEvent.toolCall(requestId, recorded));
        }
    }

    /** 记录运行期诊断（如上游断流重试、回退 HTTP、上下文自动压缩），实时推送到前端避免长任务假死感。 */
    public void recordDiagnostic(String projectId, String requestId, String kind, String detail) {
        Entry entry = active.get(projectId);
        if (entry == null || !entry.requestId.equals(requestId)) return;
        String cleanKind = normalizeDiagnosticKind(kind);
        String cleanDetail = detail == null || detail.isBlank() ? null : truncate(detail.strip(), 300);
        synchronized (entry) {
            entry.diagnostics.removeIf(d -> cleanKind.equals(d.kind()));
            entry.diagnostics.add(new Diagnostic(cleanKind, cleanDetail));
            entry.activeActivity = "diagnostic";
            entry.activeDiagnosticKind = cleanKind;
            entry.activeDiagnosticDetail = cleanDetail;
        }
        emit(projectId, entry.sessionId, StreamEvent.diagnostic(requestId, cleanKind, cleanDetail));
    }

    private static String normalizeDiagnosticKind(String kind) {
        if (kind == null || kind.isBlank()) return "retry";
        String k = kind.strip().toLowerCase(java.util.Locale.ROOT);
        if ("compacted".equals(k)) return "compaction";
        return k;
    }

    public void completeToolCall(String projectId, String requestId, String callId, boolean isError) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId)) {
            String resolvedCallId = null;
            String nextActivity;
            String nextToolName;
            String nextToolArgs;
            synchronized (entry) {
                MutableToolCall target = null;
                if (callId != null && !callId.isBlank()) {
                    for (int i = entry.toolCalls.size() - 1; i >= 0; i--) {
                        if (callId.equals(entry.toolCalls.get(i).callId)) {
                            target = entry.toolCalls.get(i);
                            break;
                        }
                    }
                }
                if (target == null) {
                    for (int i = entry.toolCalls.size() - 1; i >= 0; i--) {
                        if (!entry.toolCalls.get(i).done) {
                            target = entry.toolCalls.get(i);
                            break;
                        }
                    }
                }
                if (target != null) {
                    target.done = true;
                    target.isError = isError;
                    resolvedCallId = target.callId;
                }
                MutableToolCall stillRunning = null;
                for (int i = entry.toolCalls.size() - 1; i >= 0; i--) {
                    if (!entry.toolCalls.get(i).done) {
                        stillRunning = entry.toolCalls.get(i);
                        break;
                    }
                }
                if (stillRunning != null) {
                    entry.activeActivity = "tool";
                    entry.activeToolName = stillRunning.name;
                    entry.activeToolArgs = stillRunning.arguments;
                } else {
                    entry.activeToolName = null;
                    entry.activeToolArgs = null;
                    if ("tool".equals(entry.activeActivity)) entry.activeActivity = null;
                }
                nextActivity = entry.activeActivity;
                nextToolName = entry.activeToolName;
                nextToolArgs = entry.activeToolArgs;
            }
            emit(projectId, entry.sessionId, StreamEvent.toolResult(
                    requestId, resolvedCallId, isError, nextActivity, nextToolName, nextToolArgs));
        }
    }

    /** 记录本轮最新 token 用量（每次请求覆盖 promptTokens，累加输入输出，供落库与上下文占用环显示）。 */
    public void recordUsage(String projectId, String requestId, long inputTokens, long outputTokens,
                            long cacheReadTokens, long cacheWriteTokens, long totalTokens) {
        if (projectId == null || requestId == null) return;
        Entry entry = active.get(projectId);
        if (entry == null || !entry.requestId.equals(requestId)) return;
        synchronized (entry) {
            if (inputTokens >= 0) entry.sumInput = entry.sumInput < 0 ? inputTokens : entry.sumInput + inputTokens;
            if (outputTokens >= 0) entry.sumOutput = entry.sumOutput < 0 ? outputTokens : entry.sumOutput + outputTokens;
            if (cacheReadTokens >= 0) entry.sumCacheRead = entry.sumCacheRead < 0 ? cacheReadTokens : entry.sumCacheRead + cacheReadTokens;
            if (cacheWriteTokens >= 0) entry.sumCacheWrite = entry.sumCacheWrite < 0 ? cacheWriteTokens : entry.sumCacheWrite + cacheWriteTokens;
            if (totalTokens >= 0) entry.sumTotal = entry.sumTotal < 0 ? totalTokens : entry.sumTotal + totalTokens;
            long prompt = Math.max(0L, inputTokens) + Math.max(0L, cacheReadTokens) + Math.max(0L, cacheWriteTokens);
            if (prompt > 0) entry.lastPromptTokens = prompt;
        }
    }

    /** 记录引擎上报的实际占用量，不计入累计输入。 */
    public void recordContextUsed(String projectId, String requestId, long tokens) {
        if (projectId == null || requestId == null || tokens < 0) return;
        Entry entry = active.get(projectId);
        if (entry == null || !entry.requestId.equals(requestId)) return;
        synchronized (entry) {
            entry.contextUsed = tokens;
        }
    }

    /** 记录本轮当前模型的上下文窗口上限（分母）。 */
    public void recordContextWindow(String projectId, String requestId, long contextWindow) {
        if (projectId == null || requestId == null || contextWindow <= 0) return;
        Entry entry = active.get(projectId);
        if (entry == null || !entry.requestId.equals(requestId)) return;
        synchronized (entry) {
            entry.contextWindow = contextWindow;
        }
    }

    /**
     * Agent 跑完时调用：实时条目照旧移除，但这一轮的全文与思考/工具轨迹按 requestId 另存一份 ——
     * Agent 结束后还要渲染（「正在渲染视频」），且落库助手回复时要保留思考、工具记录与上下文用量。
     */
    public void finish(String projectId, String requestId) {
        Entry current = active.get(projectId);
        if (current != null && current.requestId.equals(requestId)) current.approvals.close();
        final String[] notifySession = new String[1];
        active.computeIfPresent(projectId, (key, entry) -> {
            if (!entry.requestId.equals(requestId)) return entry;
            notifySession[0] = entry.sessionId;
            Snapshot snap = snapshotOf(entry);
            Usage usage = usageOf(entry);
            if (!snap.text().isBlank()) finished.put(requestId, snap.text());
            if (!snap.toolCalls().isEmpty() || !snap.reasoningSegments().isEmpty() || usage != null || !snap.diagnostics().isEmpty()) {
                finishedTraces.put(requestId, new FinishedTrace(snap.toolCalls(), snap.reasoningSegments(), usage, snap.diagnostics()));
            }
            return null;
        });
        if (notifySession[0] != null) {
            emit(projectId, notifySession[0], StreamEvent.done(requestId));
        }
    }

    private static Usage usageOf(Entry entry) {
        synchronized (entry) {
            if (entry.contextUsed < 0 && entry.lastPromptTokens <= 0 && entry.sumInput < 0 && entry.sumOutput < 0 && entry.contextWindow <= 0) {
                return null;
            }
            long prompt = entry.contextUsed >= 0 ? entry.contextUsed : entry.lastPromptTokens;
            return new Usage(prompt, entry.contextWindow, entry.sumInput, entry.sumOutput,
                    entry.sumCacheRead, entry.sumCacheWrite, entry.sumTotal);
        }
    }

    /** 已结束那一轮的全文（不移除）；渲染阶段任务还没终结时用它继续显示 */
    public String peekFinished(String requestId) {
        return requestId == null ? null : finished.get(requestId);
    }

    /** 取走已结束那一轮的全文（任务收尾落盘时调用一次） */
    public String takeFinished(String requestId) {
        return requestId == null ? null : finished.remove(requestId);
    }

    /** 查看已结束那一轮的思考与工具调用轨迹（供助手回复落盘复用） */
    public FinishedTrace peekFinishedTrace(String requestId) {
        return requestId == null ? null : finishedTraces.get(requestId);
    }

    public Snapshot get(String projectId, String sessionId) {
        Entry entry = active.get(projectId);
        if (entry == null || !entry.sessionId.equals(sessionId)) return null;
        return snapshotOf(entry);
    }

    private static Snapshot snapshotOf(Entry entry) {
        synchronized (entry) {
            List<ToolCall> calls = new ArrayList<>(entry.toolCalls.size());
            for (MutableToolCall c : entry.toolCalls) {
                calls.add(new ToolCall(c.callId, c.name, c.arguments, c.textOffset, c.order, c.done, c.isError));
            }
            List<ReasoningSegment> segments = new ArrayList<>(entry.reasoningSegments.size());
            for (MutableReasoning r : entry.reasoningSegments) {
                String body = r.text.toString();
                if (!body.isBlank()) segments.add(new ReasoningSegment(body, r.textOffset, r.order));
            }
            return new Snapshot(entry.requestId, entry.text.toString(), List.copyOf(calls), List.copyOf(segments),
                    entry.activeActivity, entry.activeToolName, entry.activeToolArgs,
                    List.copyOf(entry.diagnostics), entry.activeDiagnosticKind, entry.activeDiagnosticDetail, entry.pending, !entry.pending.isEmpty());
        }
    }

    private static String truncate(String raw, int limit) {
        if (raw == null) return null;
        return raw.length() <= limit ? raw : raw.substring(0, limit) + "…";
    }

    private static boolean isQuestionTool(String name) {
        if (name == null || name.isBlank()) return false;
        String lower = name.toLowerCase(java.util.Locale.ROOT);
        return lower.equals("askuserquestion")
                || lower.endsWith(".askuserquestion")
                || lower.endsWith("_askuserquestion")
                || lower.equals("ask_user_question")
                || lower.equals("request_user_input")
                || lower.equals("requestuserinput")
                || lower.endsWith("/requestuserinput");
    }

    private static String preserveQuestionArgs(String raw, int limit) {
        if (raw == null) return null;
        return raw.length() <= limit ? raw : raw.substring(0, limit);
    }

    private static final class MutableToolCall {
        final String callId, name, arguments;
        final int textOffset, order;
        boolean done;
        boolean isError;
        MutableToolCall(String callId, String name, String arguments, int textOffset, int order) {
            this.callId = callId;
            this.name = name;
            this.arguments = arguments;
            this.textOffset = textOffset;
            this.order = order;
        }
    }

    private static final class MutableReasoning {
        final StringBuilder text = new StringBuilder();
        final int textOffset, order;
        MutableReasoning(int textOffset, int order) {
            this.textOffset = textOffset;
            this.order = order;
        }
    }

    private static final int MAX_REPLAY_EVENTS = 2048;

    private static final class Entry {
        final String sessionId, requestId;
        final StringBuilder text = new StringBuilder();
        final List<MutableToolCall> toolCalls = new ArrayList<>();
        final List<MutableReasoning> reasoningSegments = new ArrayList<>();
        final List<Diagnostic> diagnostics = new ArrayList<>();
        final java.util.ArrayDeque<StreamEvent> replay = new java.util.ArrayDeque<>();
        long lastSeq, approvalSeq;
        PendingApprovalStore approvals;
        volatile List<ApprovalRequest> pending = List.of();
        long minBufferedSeq = 1;
        MutableReasoning openReasoning;
        int thinkingChars;
        int nextOrder;
        String activeActivity;
        String activeToolName;
        String activeToolArgs;
        String activeDiagnosticKind;
        String activeDiagnosticDetail;
        long lastPromptTokens = -1;
        long contextUsed = -1;
        long contextWindow = -1;
        long sumInput = -1;
        long sumOutput = -1;
        long sumCacheRead = -1;
        long sumCacheWrite = -1;
        long sumTotal = -1;
        Entry(String sessionId, String requestId) { this.sessionId = sessionId; this.requestId = requestId; }
    }

    public record ToolCall(String callId, String name, String arguments, int textOffset, int order,
                           boolean done, boolean isError) { }

    public record ReasoningSegment(String text, int textOffset, int order) { }

    public record Diagnostic(String kind, String detail) { }

    public record Usage(long promptTokens, long contextWindow, long inputTokens, long outputTokens,
                        long cacheReadTokens, long cacheWriteTokens, long totalTokens) {
        public com.fasterxml.jackson.databind.node.ObjectNode toJsonNode() {
            var node = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance.objectNode();
            if (promptTokens > 0) node.put("promptTokens", promptTokens);
            if (contextWindow > 0) node.put("contextWindow", contextWindow);
            if (inputTokens >= 0) node.put("inputTokens", inputTokens);
            if (outputTokens >= 0) node.put("outputTokens", outputTokens);
            if (cacheReadTokens >= 0) node.put("cacheReadTokens", cacheReadTokens);
            if (cacheWriteTokens >= 0) node.put("cacheWriteTokens", cacheWriteTokens);
            if (totalTokens >= 0) node.put("totalTokens", totalTokens);
            return node;
        }
    }

    public record FinishedTrace(List<ToolCall> toolCalls, List<ReasoningSegment> reasoningSegments, Usage usage,
                                List<Diagnostic> diagnostics) {
        public FinishedTrace(List<ToolCall> toolCalls, List<ReasoningSegment> reasoningSegments, Usage usage) {
            this(toolCalls, reasoningSegments, usage, List.of());
        }

        public FinishedTrace(List<ToolCall> toolCalls, List<ReasoningSegment> reasoningSegments) {
            this(toolCalls, reasoningSegments, null);
        }

        public String combinedReasoning() {
            if (reasoningSegments == null || reasoningSegments.isEmpty()) return null;
            StringBuilder sb = new StringBuilder();
            for (ReasoningSegment s : reasoningSegments) {
                if (s.text() == null || s.text().isBlank()) continue;
                if (!sb.isEmpty()) sb.append("\n\n");
                sb.append(s.text().strip());
            }
            return sb.isEmpty() ? null : sb.toString();
        }

        /**
         * 供最终正式回复落库使用：创作期间记录的 {@code textOffset} 针对的是「过程叙述全文」，
         * 而落库到助手消息的 {@code text} 只含最终正式回复（不含中间过程叙述）。
         * 将全部轨迹的 {@code textOffset} 归零、保留 {@code order}，使所有思考与工具调用按真实先后归拢在正式回复之前，
         * 绝不会用旧偏移量把最终回复（尤其是其中的 {@code <question-form>}）拦腰切碎。
         */
        public FinishedTrace forFinalReply() {
            List<ToolCall> normalizedTools = toolCalls == null ? List.of() : toolCalls.stream()
                    .map(c -> new ToolCall(c.callId(), c.name(), c.arguments(), 0, c.order(), c.done(), c.isError()))
                    .toList();
            List<ReasoningSegment> normalizedSegments = reasoningSegments == null ? List.of() : reasoningSegments.stream()
                    .map(s -> new ReasoningSegment(s.text(), 0, s.order()))
                    .toList();
            return new FinishedTrace(normalizedTools, normalizedSegments, usage, diagnostics);
        }

        /**
         * 供用户主动停止或中途中断的轮次落库使用：正文即已产出的过程叙述全文，
         * 保留原始 {@code textOffset}（截断到正文长度内）与 {@code order}，使思考、工具与过程说明维持实时流中的交错顺序。
         */
        public FinishedTrace forInterruptedTurn(int maxTextLength) {
            int limit = Math.max(0, maxTextLength);
            List<ToolCall> normalizedTools = toolCalls == null ? List.of() : toolCalls.stream()
                    .map(c -> new ToolCall(c.callId(), c.name(), c.arguments(),
                            Math.min(Math.max(0, c.textOffset()), limit), c.order(), c.done(), c.isError()))
                    .toList();
            List<ReasoningSegment> normalizedSegments = reasoningSegments == null ? List.of() : reasoningSegments.stream()
                    .map(s -> new ReasoningSegment(s.text(),
                            Math.min(Math.max(0, s.textOffset()), limit), s.order()))
                    .toList();
            return new FinishedTrace(normalizedTools, normalizedSegments, usage, diagnostics);
        }
    }

    public record StreamEvent(String type, String requestId, Snapshot snapshot, String delta,
                              Integer textOffset, Integer order, ToolCall toolCall, String callId,
                              Boolean isError, String activeActivity, String activeToolName,
                              String activeToolArgs, Long seq,
                              String diagnosticKind, String diagnosticDetail) {
        public StreamEvent withSeq(long nextSeq) {
            return new StreamEvent(type, requestId, snapshot, delta, textOffset, order, toolCall, callId,
                    isError, activeActivity, activeToolName, activeToolArgs, nextSeq, diagnosticKind, diagnosticDetail);
        }
        public String eventId() {
            return requestId != null && seq != null && seq > 0 ? requestId + ":" + seq : null;
        }
        static StreamEvent snapshot(Snapshot snap) {
            return new StreamEvent("snapshot", snap.requestId(), snap, null, null, null, null, null, null, null, null, null, null, null, null);
        }
        static StreamEvent textDelta(String requestId, String delta) {
            return new StreamEvent("text", requestId, null, delta, null, null, null, null, null, null, null, null, null, null, null);
        }
        static StreamEvent thinkingDelta(String requestId, String delta, int textOffset, int order) {
            return new StreamEvent("thinking", requestId, null, delta, textOffset, order, null, null, null, null, null, null, null, null, null);
        }
        static StreamEvent toolCall(String requestId, ToolCall call) {
            return new StreamEvent("tool_call", requestId, null, null, null, null, call, call.callId(), null, "tool", call.name(), call.arguments(), null, null, null);
        }
        static StreamEvent toolResult(String requestId, String callId, boolean isError,
                                      String activeActivity, String activeToolName, String activeToolArgs) {
            return new StreamEvent("tool_result", requestId, null, null, null, null, null, callId, isError, activeActivity, activeToolName, activeToolArgs, null, null, null);
        }
        static StreamEvent diagnostic(String requestId, String kind, String detail) {
            return new StreamEvent("diagnostic", requestId, null, null, null, null, null, null, null, "diagnostic", null, null, null, kind, detail);
        }
        static StreamEvent done(String requestId) {
            return new StreamEvent("done", requestId, null, null, null, null, null, null, null, null, null, null, null, null, null);
        }
    }

    public record Snapshot(String requestId, String text, List<ToolCall> toolCalls,
                           List<ReasoningSegment> reasoningSegments, String activeActivity,
                           String activeToolName, String activeToolArgs,
                           List<Diagnostic> diagnostics, String activeDiagnosticKind,
                           String activeDiagnosticDetail, List<ApprovalRequest> pendingApprovals, boolean awaitingApproval) {
        public Snapshot(String requestId, String text) {
            this(requestId, text, List.of(), List.of(), null, null, null, List.of(), null, null, List.of(), false);
        }
        public Snapshot(String requestId, String text, List<ToolCall> toolCalls,
                        List<ReasoningSegment> reasoningSegments, String activeActivity,
                        String activeToolName, String activeToolArgs) {
            this(requestId, text, toolCalls, reasoningSegments, activeActivity, activeToolName, activeToolArgs,
                    List.of(), null, null, List.of(), false);
        }
    }
}
