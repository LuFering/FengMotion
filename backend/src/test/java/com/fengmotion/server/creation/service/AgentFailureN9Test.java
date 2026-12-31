package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 第九轮 N-SK-FLOW：RC7 失败原因区分（超时 / 没启动 / 中途出错），超时留稿可续做。 */
class AgentFailureN9Test {
    @Test void oversizedRequestsCanKeepDraft() {
        for (String message : new String[]{"413 Payload Too Large", "decompressed body exceeds limit", "payload_too_large"}) {
            var error = AgentFailure.from(new IOException(message), true, 1200);
            assertEquals("payload_too_large", error.getCode());
            assertEquals("payload_too_large", AgentFailure.dsh(message).getCode());
            assertEquals(413, error.getStatus().value());
            assertTrue(AgentFailure.draftKept(AgentFailure.kept(error)));
            assertFalse(AgentFailure.draftKept(AgentFailure.untouched(error)));
        }
    }


    @Test
    @DisplayName("RC7：等待超时不再说「无法启动」，给出分钟数与 agent_timeout")
    void timeoutIsNotStartFailure() {
        var failure = AgentFailure.from(new IOException("等待 Agent 完成超时（1200 秒）"), true, 1200);
        assertEquals(AgentFailure.TIMEOUT, failure.getCode());
        assertTrue(failure.getMessage().contains("20 分钟"), failure.getMessage());
        assertFalse(failure.getMessage().contains("无法启动"));
        assertFalse(failure.getMessage().contains("agent"));
    }

    @Test
    @DisplayName("RC7：初始化前失败是「没启动」；之后出错是「中途出错」")
    void startVersusMidway() {
        assertEquals(AgentFailure.START, AgentFailure.from(new IOException("spawn ENOENT"), false, 1200).getCode());
        var midway = AgentFailure.from(new IOException("DSH 子进程已退出，未收到 idle 通知"), true, 1200);
        assertEquals(AgentFailure.FAILED, midway.getCode());
        assertTrue(midway.getMessage().contains("中途出错"));
    }

    @Test
    @DisplayName("RC7：超时留稿带 draftKept，文案可被下一轮识别；没改动时 draftKept=false")
    void keptDraftIsDetectable() {
        var timeout = AgentFailure.from(new IOException("等待 Agent 完成超时（1200 秒）"), true, 1200);
        var kept = AgentFailure.kept(timeout);
        assertEquals(AgentFailure.TIMEOUT, kept.getCode());
        assertTrue(AgentFailure.draftKept(kept));
        assertTrue(AgentFailure.keptMessage(kept.getMessage()));
        assertTrue(kept.getMessage().contains("继续"));
        var untouched = AgentFailure.untouched(timeout);
        assertFalse(AgentFailure.draftKept(untouched));
        assertFalse(AgentFailure.keptMessage(untouched.getMessage()));
        assertTrue(AgentFailure.CONTINUE_NOTE.contains("不要从头重写"));
    }

    @Test
    @DisplayName("未配置硬超时（0 秒）收到外部超时错误时不显示「0 秒」")
    void zeroTimeoutUsesFriendlyDuration() {
        var failure = AgentFailure.from(new IOException("upstream timed out"), true, 0);
        assertEquals(AgentFailure.TIMEOUT, failure.getCode());
        assertTrue(failure.getMessage().contains("较长时间"), failure.getMessage());
        assertFalse(failure.getMessage().contains("0 秒"), failure.getMessage());
    }
}
