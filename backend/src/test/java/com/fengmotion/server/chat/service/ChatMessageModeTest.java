package com.fengmotion.server.chat.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.time.Instant;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.chat.api.dto.ChatMessageResponse;
import com.fengmotion.server.chat.api.dto.CreateChatMessageRequest;
import com.fengmotion.server.chat.domain.ChatMessage;
import com.fengmotion.server.chat.domain.ChatSession;
import com.fengmotion.server.chat.store.ChatMessageIdempotencyRepository;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.common.ApiException;

/** 发送模式 mode（契约 §12.1）：ask 存到用户消息上并随历史读回；缺省 / edit 为修改；其他值 400。 */
class ChatMessageModeTest {
    private final ChatSessionRepository sessions = mock(ChatSessionRepository.class);
    private final ChatMessageRepository messages = mock(ChatMessageRepository.class);
    private final ChatMessageService service = new ChatMessageService(sessions, messages,
            mock(ChatMessageIdempotencyRepository.class), new ObjectMapper());

    private void ready() {
        when(sessions.findById("s")).thenReturn(Optional.of(new ChatSession("s", "p", "对话", Instant.now(), Instant.now())));
        when(messages.append(any())).thenAnswer(call -> call.getArgument(0));
    }

    private static CreateChatMessageRequest request(String mode) {
        return new CreateChatMessageRequest("三个方块是什么颜色？", null, null, null, null, null, mode);
    }

    @Test void askModeIsStoredAndReturned() {
        ready();
        ChatMessage saved = service.send("s", request("ask"), null).message();
        assertEquals("ask", saved.mode());
        assertTrue(saved.askOnly());
        assertEquals("ask", ChatMessageResponse.from(saved).mode());
    }

    @Test void absentOrEditModeMeansModifyAndIsStoredAsNull() {
        ready();
        assertNull(service.send("s", request(null), null).message().mode());
        assertNull(service.send("s", request("edit"), null).message().mode());
        assertNull(ChatMessageResponse.from(service.send("s", request(null), null).message()).mode(), "修改模式不出现 mode 字段");
    }

    @Test void unknownModeIsRejectedWithoutWriting() {
        ready();
        var failure = assertThrows(ApiException.class, () -> service.send("s", request("readonly"), null));
        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatus());
        assertEquals("validation_error", failure.getCode());
        verify(messages, never()).append(any());
    }

    @Test void withRenderKeepsMode() {
        var message = new ChatMessage("m", "s", 1, ChatMessage.ROLE_USER, "问", null, null, null, null, null, null, null,
                null, null, null, null, null, "ask", Instant.now());
        assertEquals("ask", message.withRender(null).mode());
    }
}
