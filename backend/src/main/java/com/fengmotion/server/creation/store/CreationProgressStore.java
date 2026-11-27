package com.fengmotion.server.creation.store;

import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

/** 本进程内的实时说明；仅对发起任务的项目和会话可见。 */
@Component
public class CreationProgressStore {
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
                if (entry.text.length() < 12000) entry.text.append(text, 0, Math.min(text.length(), 12000 - entry.text.length()));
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
        synchronized (entry) { return new Snapshot(entry.requestId, entry.text.toString()); }
    }

    private static final class Entry {
        final String sessionId, requestId;
        final StringBuilder text = new StringBuilder();
        Entry(String sessionId, String requestId) { this.sessionId = sessionId; this.requestId = requestId; }
    }
    public record Snapshot(String requestId, String text) { }
}
