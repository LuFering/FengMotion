package com.fengmotion.server.chat.service;

import java.time.Instant;
import java.util.Optional;

import org.junit.jupiter.api.Test;

import com.fengmotion.server.chat.api.dto.CreateChatMessageRequest;
import com.fengmotion.server.chat.domain.ChatMessage;
import com.fengmotion.server.chat.domain.ChatSession;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.common.ApiException;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

class CreationSessionBridgeTest {
    private final ChatSessionRepository sessions = mock(ChatSessionRepository.class);
    private final ChatMessageRepository messages = mock(ChatMessageRepository.class);
    private final ChatMessageService replies = mock(ChatMessageService.class);
    private final CreationSessionBridge bridge = new CreationSessionBridge(sessions, messages, replies);

    @Test void acceptsUnscopedRequestsWithoutLookingUpAConversation() {
        bridge.validate("project", null, null);
        verifyNoInteractions(sessions, messages, replies);
    }

    @Test void rejectsIncompleteConversationIdentityBeforeLookingUpMessages() {
        assertThrows(ApiException.class, () -> bridge.validate("project", "session", null));
        assertThrows(ApiException.class, () -> bridge.validate("project", null, "message"));
        verifyNoInteractions(sessions, messages, replies);
    }

    @Test void acceptsOnlyAUserMessageFromTheSpecifiedProjectAndSession() {
        seed("project", "session", ChatMessage.ROLE_USER);
        assertDoesNotThrow(() -> bridge.validate("project", "session", "message"));
        assertThrows(ApiException.class, () -> bridge.validate("other-project", "session", "message"));
        seed("project", "another-session", ChatMessage.ROLE_USER);
        assertThrows(ApiException.class, () -> bridge.validate("project", "session", "message"));
        seed("project", "session", ChatMessage.ROLE_ASSISTANT);
        assertThrows(ApiException.class, () -> bridge.validate("project", "session", "message"));
    }

    @Test void missingSessionOrMessageProducesTheExistingValidationError() {
        when(sessions.findById("session")).thenReturn(Optional.empty());
        ApiException missingSession = assertThrows(ApiException.class, () -> bridge.validate("project", "session", "message"));
        assertEquals("validation_error", missingSession.getCode());
        seed("project", "session", ChatMessage.ROLE_USER);
        when(messages.findById("message")).thenReturn(Optional.empty());
        assertEquals("validation_error", assertThrows(ApiException.class, () -> bridge.validate("project", "session", "message")).getCode());
    }

    @Test void savingReplyPreservesItsRoleTriggerAndIdempotencyKey() {
        bridge.saveReply("session", "message", "request", "已渲染。");
        verify(replies).send(eq("session"),
                eq(new CreateChatMessageRequest("已渲染。", null, null, ChatMessage.ROLE_ASSISTANT, "message")),
                eq("idem-reply-message"));
        bridge.saveReply("session", null, "request", "补充说明");
        verify(replies).send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-request"));
    }

    @Test void storesDiagnosticsOnlyOnTheSpecificReply() {
        var diagnostics = new com.fasterxml.jackson.databind.ObjectMapper().createArrayNode();
        bridge.updateReplyDiagnostics("empty", diagnostics);
        diagnostics.addObject().put("kind", "selection").put("detail", "OpenCode · x/a · high");
        bridge.updateReplyDiagnostics(null, diagnostics);
        bridge.updateReplyDiagnostics("reply", diagnostics);
        verify(messages, only()).updateDiagnostics("reply", diagnostics);
    }

    @Test void savingReplyWithConclusionWritesItOnTheSameMessage() throws Exception {
        var render = new com.fasterxml.jackson.databind.ObjectMapper()
                .readTree("{\"state\":\"rendered\",\"version\":4,\"artifactPath\":\"renders/v4.mp4\"}");
        Instant now = Instant.parse("2026-11-26T00:00:00Z");
        var reply = new ChatMessage("reply", "session", 2, ChatMessage.ROLE_ASSISTANT, "已渲染。", null, null, null, null, now);
        when(replies.send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-message")))
                .thenReturn(new ChatMessageService.Sent(reply, null));
        bridge.saveReply("session", "message", "request", "已渲染。", render);
        verify(messages).updateRender("reply", render);

        bridge.saveReply("session", "message", "request", "已渲染。", null);
        verify(messages, times(1)).updateRender(anyString(), any());
    }

    @Test void failedAttemptUsesPerRequestIdempotencyKeyAndRetryConflictFallsBackToRequestKey() throws Exception {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var failedRender = mapper.readTree("{\"state\":\"failed\",\"message\":\"403\"}");
        Instant now = Instant.parse("2026-12-04T08:03:44Z");
        var failedMsg = new ChatMessage("reply-fail", "session", 2, ChatMessage.ROLE_ASSISTANT, "半截文本", null, null, null, null, now);
        when(replies.send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-attempt-req1")))
                .thenReturn(new ChatMessageService.Sent(failedMsg, null));

        String failId = bridge.saveReplyReturningId("session", "message", "req1", "半截文本", failedRender, null, null, null);
        assertEquals("reply-fail", failId);
        verify(replies).send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-attempt-req1"));

        var okMsg = new ChatMessage("reply-ok", "session", 3, ChatMessage.ROLE_ASSISTANT, "完整回复", null, null, null, null, now);
        when(replies.send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-message")))
                .thenThrow(new ApiException(org.springframework.http.HttpStatus.CONFLICT, "idempotency_conflict", "幂等键已用于不同请求"));
        when(replies.send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-req-req2")))
                .thenReturn(new ChatMessageService.Sent(okMsg, null));

        String okId = bridge.saveReplyReturningId("session", "message", "req2", "完整回复", null, null, null, null);
        assertEquals("reply-ok", okId);
        verify(replies).send(eq("session"), any(CreateChatMessageRequest.class), eq("idem-reply-req-req2"));
    }

    @Test void engineSwitchCarriesOnlyMissedVisibleTurnsAndNeverTheCurrentPrompt() {
        var now = Instant.now();
        var current = new ChatMessage("current", "s", 5, "user", "本次", null, null, null, null, now);
        when(messages.findById("current")).thenReturn(Optional.of(current));
        when(messages.findAfterSeq("s", 0, 16)).thenReturn(java.util.List.of(
                new ChatMessage("a", "s", 1, "user", "已见", null, null, null, null, now.minusSeconds(2)),
                new ChatMessage("b", "s", 2, "assistant", "自己回复", null, null, null, null, now),
                new ChatMessage("c", "s", 3, "user", "变更", null, null, null, null, now),
                new ChatMessage("d", "s", 4, "assistant", "采纳", null, null, null, null, now), current));
        var text = bridge.switchContext("s", "current", now.minusSeconds(1));
        assertTrue(text.contains("变更") && text.contains("采纳"));
        assertFalse(text.contains("已见") || text.contains("自己回复") || text.contains("本次"));
        assertEquals("", bridge.switchContext("other", "current", null));
    }

    private void seed(String project, String messageSession, String role) {
        Instant now = Instant.parse("2026-11-19T00:00:00Z");
        when(sessions.findById("session")).thenReturn(Optional.of(new ChatSession("session", project, "会话", now, now)));
        when(messages.findById("message")).thenReturn(Optional.of(new ChatMessage(
                "message", messageSession, 1, role, "需求", null, null, null, null, now)));
    }
}
