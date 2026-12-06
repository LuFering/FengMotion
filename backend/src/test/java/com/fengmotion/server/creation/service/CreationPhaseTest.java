package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 创作作业 phase 随 Agent 实际动作推进。
 *
 * <p>实测 730 秒的创作里 phase 全程停在 analyzing：Agent 写代码、自检都看不出来。
 * 阶段只用于展示，是否改了工程仍以源码指纹为准。</p>
 */
@DisplayName("创作阶段推断")
class CreationPhaseTest {

    @Test
    @DisplayName("写文件类工具 → editing；静图/抽帧自检 → checking；一般 bash 命令 → working；读文件不改变阶段")
    void toolsMapToPhases() {
        assertEquals("editing", CreateAgentRunner.phaseForTool("write", "{\"path\":\"src/Scene.tsx\"}"));
        assertEquals("editing", CreateAgentRunner.phaseForTool("edit", null));
        assertEquals("editing", CreateAgentRunner.phaseForTool("apply_patch", ""));
        assertEquals("editing", CreateAgentRunner.phaseForTool("fileChange", ""));
        assertEquals("editing", CreateAgentRunner.phaseForTool("bash", "{\"command\":\"node /x/project-starter.mjs --project .\"}"));
        assertEquals("checking", CreateAgentRunner.phaseForTool("bash",
                "{\"command\":\"node /x/render-project.mjs --project . --stills 0,75 --out-dir qa/passes/01\"}"));
        assertEquals("checking", CreateAgentRunner.phaseForTool("bash",
                "{\"command\":\"node scripts/render_frames.mjs --page mv/index.html --times 0\"}"));
        assertEquals("checking", CreateAgentRunner.phaseForTool("bash",
                "{\"command\":\"python3 scripts/contact_sheet.py --images sketches -o storyboard.png\"}"));
        assertEquals("working", CreateAgentRunner.phaseForTool("bash", "{\"command\":\"python3 scripts/check_env.py\"}"));
        assertNull(CreateAgentRunner.phaseForTool("read", "{\"path\":\"prompt.original.md\"}"));
        assertNull(CreateAgentRunner.phaseForTool(null, null));
    }

    @Test
    @DisplayName("监听器只在阶段变化时回写，回写失败不影响创作")
    void listenerWritesOnlyTransitions() {
        List<String> written = new ArrayList<>();
        var listener = new CreateAgentRunner.ProgressListener(text -> { }, written::add);

        listener.onToolCall("1", "read", "{}");
        listener.onToolCall("2", "write", "{}");
        listener.onToolCall("3", "edit", "{}");
        listener.onToolCall("4", "bash", "render-project.mjs --stills 0");
        listener.onToolCall("5", "edit", "{}");
        assertEquals(List.of("editing", "checking", "editing"), written);

        var failing = new CreateAgentRunner.ProgressListener(text -> { }, phase -> { throw new IllegalStateException("db"); });
        failing.onToolCall("1", "write", "{}");
        assertTrue(true, "回写异常不应抛出");
    }

    @Test
    @DisplayName("没有阶段回写（非作业调用）时照常转发进度文字")
    void noSinkStillForwardsProgress() {
        StringBuilder text = new StringBuilder();
        var listener = new CreateAgentRunner.ProgressListener(text::append);
        listener.onTextDelta("开始");
        listener.onToolCall("1", "write", "{}");
        assertEquals("开始\n", text.toString());
    }

    @Test
    @DisplayName("监听器将底层重试/压缩诊断转发给 ActivitySink，且异常不影响主流程")
    void listenerForwardsDiagnostics() {
        List<String> diags = new ArrayList<>();
        var sink = new CreateAgentRunner.ActivitySink() {
            @Override public void onThinking(String text) { }
            @Override public void onToolCall(String callId, String name, String arguments) { }
            @Override public void onToolResult(String callId, boolean isError) { }
            @Override public void onDiagnostic(String kind, String detail) { diags.add(kind + ":" + detail); }
        };
        var listener = new CreateAgentRunner.ProgressListener(text -> { }, null, sink);
        listener.onDiagnostic("retry", "stream disconnected");
        listener.onDiagnostic("compaction", "已压缩");
        assertEquals(List.of("retry:stream disconnected", "compaction:已压缩"), diags);
    }
}
