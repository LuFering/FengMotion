package com.fengmotion.server.creation.store;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class CreationProgressStoreTest {
    @Test void progressIsScopedAndLateCompletionCannotClearNextTask() {
        var store = new CreationProgressStore();
        store.begin("project", "session-a", "first");
        store.append("project", "first", "先检查 ");
        store.append("project", "first", "画面。");
        assertEquals("先检查 画面。", store.get("project", "session-a").text());
        assertNull(store.get("project", "session-b"));
        assertNull(store.get("other-project", "session-a"));
        store.begin("project", "session-b", "second");
        store.append("project", "first", "过期消息");
        store.finish("project", "first");
        assertEquals("", store.get("project", "session-b").text());
        store.finish("project", "second");
        assertNull(store.get("project", "session-b"));
    }

    /* 第九轮 N-FE-A：Agent 跑完后还要渲染，叙述不能随 finish 消失；落盘时取走一次 */
    @Test void finishedNarrationSurvivesUntilTaken() {
        var store = new CreationProgressStore();
        store.begin("project", "session-a", "req");
        store.append("project", "req", "先读需求，再定方案。");
        store.finish("project", "req");
        assertNull(store.get("project", "session-a"), "实时条目照旧移除");
        assertEquals("先读需求，再定方案。", store.peekFinished("req"));
        assertEquals("先读需求，再定方案。", store.takeFinished("req"));
        assertNull(store.peekFinished("req"), "取走后不再保留");
    }

    @Test void blankNarrationIsNotKeptAndFinishedIsBounded() {
        var store = new CreationProgressStore();
        store.begin("project", "s", "empty");
        store.finish("project", "empty");
        assertNull(store.peekFinished("empty"));
        for (int i = 0; i < CreationProgressStore.FINISHED_LIMIT + 5; i++) {
            store.begin("project", "s", "r" + i);
            store.append("project", "r" + i, "第" + i + "轮");
            store.finish("project", "r" + i);
        }
        assertNull(store.peekFinished("r0"), "最旧的被淘汰");
        assertEquals("第" + (CreationProgressStore.FINISHED_LIMIT + 4) + "轮", store.peekFinished("r" + (CreationProgressStore.FINISHED_LIMIT + 4)));
    }

    @Test void questionToolArgsSurviveBeyondStandardTruncationLimit() {
        var store = new CreationProgressStore();
        store.begin("project", "s", "req-q");
        StringBuilder bigJson = new StringBuilder("{\"questions\":[");
        for (int i = 0; i < 20; i++) {
            if (i > 0) bigJson.append(',');
            bigJson.append("{\"id\":\"q").append(i).append("\",\"label\":\"请选择第").append(i)
                    .append("项核心风格与节奏配置\",\"type\":\"radio\",\"options\":[\"赛博霓虹高反差夜景风格\",\"极简冷峻留白杂志视觉\",\"胶片颗粒温暖复古纪实感\"]}");
        }
        bigJson.append("]}");
        String questionPayload = bigJson.toString();
        assertTrue(questionPayload.length() > 1500, "测试构造的提问卡 JSON 应超过 1000 字普通上限");

        String longBash = "x".repeat(1500);
        store.recordToolCall("project", "req-q", "call-q", "AskUserQuestion", questionPayload);
        store.recordToolCall("project", "req-q", "call-b", "Bash", longBash);

        var snap = store.get("project", "s");
        assertNotNull(snap);
        assertEquals(questionPayload, snap.toolCalls().get(0).arguments(), "结构化提问工具 JSON 不得被 1000 字截断破坏");
        assertEquals(1001, snap.toolCalls().get(1).arguments().length(), "普通工具参数仍按 1000 字 + 省略号截断");

        store.finish("project", "req-q");
        var trace = store.peekFinishedTrace("req-q");
        assertNotNull(trace);
        assertEquals(questionPayload, trace.forFinalReply().toolCalls().get(0).arguments(), "落盘轨迹中结构化提问 JSON 同样保持完整");
    }

    @Test void sseContinuesStreamingEvenAfterSnapshotBudgetReached() throws Exception {
        var store = new CreationProgressStore();
        var deltas = new java.util.ArrayList<String>();
        var thinkingDeltas = new java.util.ArrayList<String>();
        try (var ignored = store.subscribe("project", "s", ev -> {
            if ("text".equals(ev.type()) && ev.delta() != null) deltas.add(ev.delta());
            if ("thinking".equals(ev.type()) && ev.delta() != null) thinkingDeltas.add(ev.delta());
        })) {
            store.begin("project", "s", "req-long");
            String bigText = "A".repeat(CreationProgressStore.MAX_TEXT_CHARS + 50);
            String bigThinking = "T".repeat(CreationProgressStore.MAX_THINKING_CHARS + 50);
            store.append("project", "req-long", bigText);
            store.append("project", "req-long", "tail-text");
            store.appendThinking("project", "req-long", bigThinking);
            store.appendThinking("project", "req-long", "tail-thinking");
            assertTrue(deltas.contains("tail-text"), "正文快照触顶后仍须继续向 SSE 订阅者推最新 delta");
            assertTrue(thinkingDeltas.contains("tail-thinking"), "思考快照触顶后仍须继续向 SSE 订阅者推最新 delta");
            assertEquals(CreationProgressStore.MAX_TEXT_CHARS, store.get("project", "s").text().length());
        }
    }

    @Test
    void diagnosticEventsStreamAndUpdateActivity() throws Exception {
        CreationProgressStore store = new CreationProgressStore();
        store.begin("project", "s", "req-diag");
        var received = new java.util.ArrayList<CreationProgressStore.StreamEvent>();
        try (var ignored = store.subscribe("project", "s", received::add)) {
            store.recordDiagnostic("project", "req-diag", "retry", "stream disconnected (1/5)");
            store.recordDiagnostic("project", "req-diag", "retry", "falling back to HTTP");
            store.recordDiagnostic("project", "req-diag", "compacted", "上下文已自动压缩");

            var snap = store.get("project", "s");
            assertEquals("diagnostic", snap.activeActivity());
            assertEquals("compaction", snap.activeDiagnosticKind());
            assertEquals("上下文已自动压缩", snap.activeDiagnosticDetail());
            assertEquals(2, snap.diagnostics().size());
            assertEquals("retry", snap.diagnostics().get(0).kind());
            assertEquals("falling back to HTTP", snap.diagnostics().get(0).detail());
            assertEquals("compaction", snap.diagnostics().get(1).kind());
            assertTrue(received.stream().anyMatch(e -> "diagnostic".equals(e.type()) && "falling back to HTTP".equals(e.diagnosticDetail())));

            store.appendThinking("project", "req-diag", "继续思考");
            var after = store.get("project", "s");
            assertEquals("thinking", after.activeActivity());
            assertEquals(null, after.activeDiagnosticDetail());
            assertEquals(2, after.diagnostics().size(), "已有诊断记录应继续保留供用户查看");
        }
    }

    @Test
    void retainsSelectionAfterFinishEvenWhenItIsTheOnlyEvent() {
        var store = new CreationProgressStore();
        store.begin("project", "s", "req-config");
        store.recordDiagnostic("project", "req-config", "selection", "OpenCode · x/a · high");
        store.finish("project", "req-config");
        var trace = store.peekFinishedTrace("req-config");
        assertEquals("OpenCode · x/a · high", trace.forFinalReply().diagnostics().getFirst().detail());
        assertEquals("selection", trace.forInterruptedTurn(0).diagnostics().getFirst().kind());
    }

    @Test
    void contextSnapshotsDoNotAccumulateAsBilledInput() {
        var store = new CreationProgressStore();
        store.begin("project", "s", "req-acp");
        store.recordContextUsed("project", "req-acp", 100);
        store.recordContextUsed("project", "req-acp", 210);
        store.recordUsage("project", "req-acp", 150, 60, 0, 0, 210);
        store.finish("project", "req-acp");
        var usage = store.peekFinishedTrace("req-acp").usage();
        assertEquals(210, usage.promptTokens());
        assertEquals(150, usage.inputTokens());
    }

    @Test
    void usageAndContextWindowPersistIntoFinishedTrace() {
        CreationProgressStore store = new CreationProgressStore();
        store.begin("project", "s", "req-usage");
        store.recordContextWindow("project", "req-usage", 272_000L);
        store.recordUsage("project", "req-usage", 12_000L, 1_500L, 88_000L, 0L, 101_500L);
        store.finish("project", "req-usage");

        var trace = store.peekFinishedTrace("req-usage");
        assertTrue(trace != null && trace.usage() != null);
        assertEquals(100_000L, trace.usage().promptTokens());
        assertEquals(272_000L, trace.usage().contextWindow());
        assertEquals(88_000L, trace.usage().cacheReadTokens());
        var node = trace.usage().toJsonNode();
        assertEquals(100_000L, node.path("promptTokens").asLong());
        assertEquals(272_000L, node.path("contextWindow").asLong());
    }
}
