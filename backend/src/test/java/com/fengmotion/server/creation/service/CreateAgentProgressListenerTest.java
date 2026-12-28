package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;
import com.fengmotion.server.creation.store.CreationProgressStore;

class CreateAgentProgressListenerTest {
    @Test void streamsPublicTextWithoutRepeatingFullMessageOrExposingReasoning() {
        var out = new StringBuilder();
        var listener = new CreateAgentRunner.ProgressListener(out::append);
        listener.onTextDelta("先检查");
        listener.onTextDelta("画面。");
        listener.onThinkingDelta("私有推理");
        listener.onAssistantMessage("先检查画面。", "私有推理");
        listener.onToolCall("1", "read", "参数");
        listener.onAssistantMessage("接下来调整节奏。", "私有推理");
        assertEquals("先检查画面。\n接下来调整节奏。\n", out.toString());
    }

    @Test void forwardsThinkingAndToolCallsToCreationProgressStore() {
        var store = new CreationProgressStore();
        store.begin("proj-1", "sess-1", "req-1");
        var listener = new CreateAgentRunner.ProgressListener(
                text -> store.append("proj-1", "req-1", text),
                null,
                new CreateAgentRunner.ActivitySink() {
                    @Override public void onThinking(String text) { store.appendThinking("proj-1", "req-1", text); }
                    @Override public void onToolCall(String callId, String name, String arguments) {
                        store.recordToolCall("proj-1", "req-1", callId, name, arguments);
                    }
                    @Override public void onToolResult(String callId, boolean isError) {
                        store.completeToolCall("proj-1", "req-1", callId, isError);
                    }
                });

        listener.onThinkingDelta("先看环境");
        listener.onThinkingDelta("与音频");
        listener.onToolCall("c1", "bash", "{\"command\":\"python3 check_env.py\"}");
        var running = store.get("proj-1", "sess-1");
        assertNotNull(running);
        assertEquals("tool", running.activeActivity());
        assertEquals("bash", running.activeToolName());
        assertEquals(1, running.reasoningSegments().size());
        assertEquals("先看环境与音频", running.reasoningSegments().get(0).text());
        assertEquals(1, running.toolCalls().size());
        assertFalse(running.toolCalls().get(0).done());

        listener.onToolResult("c1", "ok", false);
        listener.onTextDelta("环境检查完成。");
        var after = store.get("proj-1", "sess-1");
        assertNotNull(after);
        assertTrue(after.toolCalls().get(0).done());
        assertFalse(after.toolCalls().get(0).isError());
        assertNull(after.activeToolName());
        assertEquals("环境检查完成。", after.text());
    }

    @Test void emitsSseEventsAndRetainsFinishedTraceForReplyPersistence() throws Exception {
        var store = new CreationProgressStore();
        var events = new java.util.ArrayList<String>();
        try (var ignored = store.subscribe("proj-2", "sess-2", e -> events.add(e.type()))) {
            store.begin("proj-2", "sess-2", "req-2");
            store.appendThinking("proj-2", "req-2", "先检查歌词");
            store.recordToolCall("proj-2", "req-2", "t1", "bash", "{\"command\":\"python3 srt2js.py\"}");
            store.completeToolCall("proj-2", "req-2", "t1", false);
            store.append("proj-2", "req-2", "已完成歌词转换。");
            store.finish("proj-2", "req-2");
        }
        assertEquals(java.util.List.of("snapshot", "thinking", "tool_call", "tool_result", "text", "done"), events);
        var trace = store.peekFinishedTrace("req-2");
        assertNotNull(trace);
        assertEquals("先检查歌词", trace.combinedReasoning());
        assertEquals(1, trace.toolCalls().size());
        assertTrue(trace.toolCalls().get(0).done());
    }

    @Test void normalizesProcessTraceOffsetsToZeroForFinalReplyPersistence() {
        var store = new CreationProgressStore();
        store.begin("proj-3", "sess-3", "req-3");
        store.append("proj-3", "req-3", "中间叙述文字，长度超过零");
        store.appendThinking("proj-3", "req-3", "核对画风配方");
        store.recordToolCall("proj-3", "req-3", "t1", "bash", "{}");
        store.completeToolCall("proj-3", "req-3", "t1", false);
        store.finish("proj-3", "req-3");

        var raw = store.peekFinishedTrace("req-3");
        assertNotNull(raw);
        assertTrue(raw.toolCalls().get(0).textOffset() > 0);
        assertTrue(raw.reasoningSegments().get(0).textOffset() > 0);

        var normalized = raw.forFinalReply();
        assertEquals(0, normalized.toolCalls().get(0).textOffset());
        assertEquals(0, normalized.reasoningSegments().get(0).textOffset());
        assertEquals(raw.toolCalls().get(0).order(), normalized.toolCalls().get(0).order());
        assertEquals(raw.reasoningSegments().get(0).order(), normalized.reasoningSegments().get(0).order());
    }
}
