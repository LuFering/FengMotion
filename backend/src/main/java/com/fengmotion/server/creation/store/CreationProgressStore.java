package com.fengmotion.server.creation.store;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/** 本进程内的实时说明、思考段与工具调用过程；仅对发起任务的项目和会话可见。 */
@Component
public class CreationProgressStore {
    private static final int MAX_TEXT_CHARS = 12_000;
    private static final int MAX_THINKING_CHARS = 16_000;
    private static final int MAX_TOOL_CALLS = 80;
    private static final int MAX_TOOL_ARGS_CHARS = 1_000;

    private final ConcurrentHashMap<String, Entry> active = new ConcurrentHashMap<>();
    static final int FINISHED_LIMIT = 64;
    /** requestId → 已结束那一轮的全文；按插入顺序淘汰最旧的 */
    private final java.util.Map<String, String> finished = java.util.Collections.synchronizedMap(
            new java.util.LinkedHashMap<>(16, 0.75f, false) {
                @Override protected boolean removeEldestEntry(java.util.Map.Entry<String, String> eldest) { return size() > FINISHED_LIMIT; }
            });

    public void begin(String projectId, String sessionId, String requestId) {
        if (projectId != null && sessionId != null && requestId != null)
            active.put(projectId, new Entry(sessionId, requestId));
    }

    public void append(String projectId, String requestId, String text) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && text != null && !text.isEmpty()) {
            synchronized (entry) {
                entry.openReasoning = null;
                if (!text.isBlank()) entry.activeActivity = "text";
                if (entry.text.length() < MAX_TEXT_CHARS) {
                    entry.text.append(text, 0, Math.min(text.length(), MAX_TEXT_CHARS - entry.text.length()));
                }
            }
        }
    }

    public void appendThinking(String projectId, String requestId, String text) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && text != null && !text.isEmpty()) {
            synchronized (entry) {
                entry.activeActivity = "thinking";
                if (entry.thinkingChars >= MAX_THINKING_CHARS) return;
                int allow = Math.min(text.length(), MAX_THINKING_CHARS - entry.thinkingChars);
                if (entry.openReasoning == null) {
                    entry.openReasoning = new MutableReasoning(entry.text.length(), entry.nextOrder++);
                    entry.reasoningSegments.add(entry.openReasoning);
                }
                entry.openReasoning.text.append(text, 0, allow);
                entry.thinkingChars += allow;
            }
        }
    }

    public void recordToolCall(String projectId, String requestId, String callId, String name, String arguments) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId) && name != null && !name.isBlank()) {
            synchronized (entry) {
                entry.openReasoning = null;
                String safeArgs = truncate(arguments, MAX_TOOL_ARGS_CHARS);
                if (entry.toolCalls.size() >= MAX_TOOL_CALLS) {
                    entry.toolCalls.remove(0);
                }
                entry.toolCalls.add(new MutableToolCall(
                        callId != null && !callId.isBlank() ? callId : ("tool-" + entry.nextOrder),
                        name.strip(),
                        safeArgs,
                        entry.text.length(),
                        entry.nextOrder++));
                entry.activeActivity = "tool";
                entry.activeToolName = name.strip();
                entry.activeToolArgs = safeArgs;
            }
        }
    }

    public void completeToolCall(String projectId, String requestId, String callId, boolean isError) {
        Entry entry = active.get(projectId);
        if (entry != null && entry.requestId.equals(requestId)) {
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
            }
        }
    }

    /**
     * Agent 跑完时调用：实时条目照旧移除，但这一轮的全文按 requestId 另存一份 ——
     * Agent 结束后还要渲染（「正在渲染视频」），以前这一刻叙述就整段消失，刷新后也找不回来。
     * 另存的全文由 {@link #takeFinished} 交给任务记录落盘；只留最近 {@value #FINISHED_LIMIT} 轮，防止无界增长。
     */
    public void finish(String projectId, String requestId) {
        active.computeIfPresent(projectId, (key, entry) -> {
            if (!entry.requestId.equals(requestId)) return entry;
            String text;
            synchronized (entry) { text = entry.text.toString(); }
            if (!text.isBlank()) finished.put(requestId, text);
            return null;
        });
    }

    /** 已结束那一轮的全文（不移除）；渲染阶段任务还没终结时用它继续显示 */
    public String peekFinished(String requestId) {
        return requestId == null ? null : finished.get(requestId);
    }

    /** 取走已结束那一轮的全文（任务收尾落盘时调用一次） */
    public String takeFinished(String requestId) {
        return requestId == null ? null : finished.remove(requestId);
    }

    public Snapshot get(String projectId, String sessionId) {
        Entry entry = active.get(projectId);
        if (entry == null || !entry.sessionId.equals(sessionId)) return null;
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
                    entry.activeActivity, entry.activeToolName, entry.activeToolArgs);
        }
    }

    private static String truncate(String raw, int limit) {
        if (raw == null) return null;
        return raw.length() <= limit ? raw : raw.substring(0, limit) + "…";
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

    private static final class Entry {
        final String sessionId, requestId;
        final StringBuilder text = new StringBuilder();
        final List<MutableToolCall> toolCalls = new ArrayList<>();
        final List<MutableReasoning> reasoningSegments = new ArrayList<>();
        MutableReasoning openReasoning;
        int thinkingChars;
        int nextOrder;
        String activeActivity;
        String activeToolName;
        String activeToolArgs;
        Entry(String sessionId, String requestId) { this.sessionId = sessionId; this.requestId = requestId; }
    }

    public record ToolCall(String callId, String name, String arguments, int textOffset, int order,
                           boolean done, boolean isError) { }

    public record ReasoningSegment(String text, int textOffset, int order) { }

    public record Snapshot(String requestId, String text, List<ToolCall> toolCalls,
                           List<ReasoningSegment> reasoningSegments, String activeActivity,
                           String activeToolName, String activeToolArgs) {
        public Snapshot(String requestId, String text) {
            this(requestId, text, List.of(), List.of(), null, null, null);
        }
    }
}
