package com.fengmotion.server.chat.service;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fengmotion.server.chat.api.dto.CreateChatMessageRequest;
import com.fengmotion.server.chat.domain.ChatMessage;
import com.fengmotion.server.chat.store.ChatMessageRepository;
import com.fengmotion.server.chat.store.ChatSessionRepository;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreationSessionAccess;

import lombok.RequiredArgsConstructor;

@Component
@RequiredArgsConstructor
public class CreationSessionBridge implements CreationSessionAccess {
    private final ChatSessionRepository sessions;
    private final ChatMessageRepository messages;
    private final ChatMessageService chatMessages;

    @Override
    public void validate(String projectId, String sessionId, String userMessageId) {
        if (sessionId == null && userMessageId == null) return;
        if (sessionId == null || userMessageId == null) throw bad("会话和用户消息必须同时提供");
        var session = sessions.findById(sessionId).orElseThrow(() -> bad("会话不存在"));
        var message = messages.findById(userMessageId).orElseThrow(() -> bad("用户消息不存在"));
        if (!projectId.equals(session.projectId()) || !session.id().equals(message.sessionId())
                || !ChatMessage.ROLE_USER.equals(message.role())) {
            throw bad("项目、会话与用户消息不匹配");
        }
    }

    @Override
    public String switchContext(String sessionId, String currentMessageId, java.time.Instant seenAt) {
        if (sessionId == null || currentMessageId == null) return "";
        var current = messages.findById(currentMessageId)
                .filter(m -> sessionId.equals(m.sessionId()) && ChatMessage.ROLE_USER.equals(m.role()));
        if (current.isEmpty()) return "";
        long end = current.get().seq();
        var recent = messages.findAfterSeq(sessionId, Math.max(0, end - 17), 16);
        StringBuilder context = new StringBuilder();
        boolean started = false;
        for (var message : recent) {
            if (message.seq() >= end) break;
            if (seenAt != null && !message.createdAt().isAfter(seenAt)) continue;
            boolean user = ChatMessage.ROLE_USER.equals(message.role());
            if (!user && (!started || !ChatMessage.ROLE_ASSISTANT.equals(message.role()))) continue;
            if (message.text() == null || message.text().isBlank()) continue;
            started = true;
            String text = message.text();
            context.append(user ? "用户：" : "助手：")
                    .append(text, 0, Math.min(1500, text.length())).append('\n');
        }
        return context.isEmpty() ? "" : "以下为切换引擎期间的对话记录，仅作背景。以项目当前文件和本轮要求为准。\n"
                + context + "\n本轮要求：\n";
    }

    @Override
    public void saveReply(String sessionId, String userMessageId, String requestId, String reply) {
        saveReply(sessionId, userMessageId, requestId, reply, null);
    }

    /**
     * 回复与出片结论写到同一条消息上。幂等重试拿到的是首次写入的那条消息，
     * 结论照样补写到它上面（同一轮的结论相同，重复写无副作用）。
     */
    @Override
    public void saveReply(String sessionId, String userMessageId, String requestId, String reply,
                          com.fasterxml.jackson.databind.JsonNode render) {
        saveReply(sessionId, userMessageId, requestId, reply, render, null, null, null);
    }

    @Override
    public void saveReply(String sessionId, String userMessageId, String requestId, String reply,
                          com.fasterxml.jackson.databind.JsonNode render,
                          com.fasterxml.jackson.databind.JsonNode toolCalls,
                          String reasoning,
                          com.fasterxml.jackson.databind.JsonNode reasoningSegments) {
        saveReplyReturningId(sessionId, userMessageId, requestId, reply, render, toolCalls, reasoning, reasoningSegments);
    }

    @Override
    public String saveReplyReturningId(String sessionId, String userMessageId, String requestId, String reply,
                                       com.fasterxml.jackson.databind.JsonNode render,
                                       com.fasterxml.jackson.databind.JsonNode toolCalls,
                                       String reasoning,
                                       com.fasterxml.jackson.databind.JsonNode reasoningSegments) {
        return saveReplyReturningId(sessionId, userMessageId, requestId, reply, render, toolCalls, reasoning, reasoningSegments, null);
    }

    @Override
    public String saveReplyReturningId(String sessionId, String userMessageId, String requestId, String reply,
                                       com.fasterxml.jackson.databind.JsonNode render,
                                       com.fasterxml.jackson.databind.JsonNode toolCalls,
                                       String reasoning,
                                       com.fasterxml.jackson.databind.JsonNode reasoningSegments,
                                       com.fasterxml.jackson.databind.JsonNode usage) {
        boolean failedAttempt = render != null
                && ("failed".equals(render.path("state").asText()) || "cancelled".equals(render.path("state").asText()));
        String primaryKey = (failedAttempt && requestId != null && !requestId.isBlank())
                ? "idem-reply-attempt-" + requestId
                : "idem-reply-" + (userMessageId != null && !userMessageId.isBlank() ? userMessageId : requestId);
        var req = new CreateChatMessageRequest(reply, null, null, ChatMessage.ROLE_ASSISTANT, userMessageId);
        ChatMessageService.Sent sent;
        try {
            sent = chatMessages.send(sessionId, req, primaryKey);
        } catch (ApiException conflict) {
            // 历史库中旧失败轮次若已占用 idem-reply-{userMessageId}，重试新请求按 requestId 独立落盘，不丢回复。
            if ("idempotency_conflict".equals(conflict.getCode()) && requestId != null && !requestId.isBlank()) {
                String fallbackKey = "idem-reply-req-" + requestId;
                if (!fallbackKey.equals(primaryKey)) {
                    sent = chatMessages.send(sessionId, req, fallbackKey);
                } else {
                    throw conflict;
                }
            } else {
                throw conflict;
            }
        }
        if (sent != null && sent.message() != null) {
            if (render != null) {
                messages.updateRender(sent.message().id(), render);
            }
            boolean hasProcess = (toolCalls != null && !toolCalls.isEmpty())
                    || (reasoning != null && !reasoning.isBlank())
                    || (reasoningSegments != null && !reasoningSegments.isEmpty());
            if (hasProcess) {
                messages.updateProcess(sent.message().id(),
                        toolCalls != null && !toolCalls.isEmpty() ? toolCalls : null,
                        reasoning != null && !reasoning.isBlank() ? reasoning : null,
                        reasoningSegments != null && !reasoningSegments.isEmpty() ? reasoningSegments : null);
            }
            if (usage != null && !usage.isEmpty()) {
                messages.updateUsage(sent.message().id(), usage);
            }
            return sent.message().id();
        }
        return null;
    }

    @Override
    public void updateReplyDiagnostics(String messageId, com.fasterxml.jackson.databind.JsonNode diagnostics) {
        if (messageId == null || messageId.isBlank() || diagnostics == null || !diagnostics.isArray() || diagnostics.isEmpty()) return;
        messages.updateDiagnostics(messageId, diagnostics);
    }

    private static ApiException bad(String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, "validation_error", message);
    }
}
