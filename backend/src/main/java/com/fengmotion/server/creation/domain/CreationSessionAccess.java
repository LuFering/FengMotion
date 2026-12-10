package com.fengmotion.server.creation.domain;

public interface CreationSessionAccess {
    void validate(String projectId, String sessionId, String userMessageId);

    void saveReply(String sessionId, String userMessageId, String requestId, String reply);

    /**
     * 保存助手回复，并把这一轮的出片结论记在同一条消息上。
     *
     * @param render 出片结论（state / version / artifactPath / message，形状同对话流 render 帧）；
     *               null 表示这一轮没有结论（例如只追问、没改工程）
     */
    default void saveReply(String sessionId, String userMessageId, String requestId, String reply,
                           com.fasterxml.jackson.databind.JsonNode render) {
        saveReply(sessionId, userMessageId, requestId, reply);
    }

    /**
     * 保存助手回复，并同步记录出片结论与本轮思考/工具调用轨迹。
     */
    default void saveReply(String sessionId, String userMessageId, String requestId, String reply,
                           com.fasterxml.jackson.databind.JsonNode render,
                           com.fasterxml.jackson.databind.JsonNode toolCalls,
                           String reasoning,
                           com.fasterxml.jackson.databind.JsonNode reasoningSegments) {
        saveReply(sessionId, userMessageId, requestId, reply, render);
    }

    /**
     * 保存助手回复并返回服务端落库后的权威消息 ID（旧实现未覆写时返回 null，仍保持向后兼容）。
     */
    default String saveReplyReturningId(String sessionId, String userMessageId, String requestId, String reply,
                                        com.fasterxml.jackson.databind.JsonNode render,
                                        com.fasterxml.jackson.databind.JsonNode toolCalls,
                                        String reasoning,
                                        com.fasterxml.jackson.databind.JsonNode reasoningSegments) {
        saveReply(sessionId, userMessageId, requestId, reply, render, toolCalls, reasoning, reasoningSegments);
        return null;
    }

    /**
     * 保存助手回复并补写本轮上下文/token 用量，返回落库后的消息 ID。
     */
    default String saveReplyReturningId(String sessionId, String userMessageId, String requestId, String reply,
                                        com.fasterxml.jackson.databind.JsonNode render,
                                        com.fasterxml.jackson.databind.JsonNode toolCalls,
                                        String reasoning,
                                        com.fasterxml.jackson.databind.JsonNode reasoningSegments,
                                        com.fasterxml.jackson.databind.JsonNode usage) {
        return saveReplyReturningId(sessionId, userMessageId, requestId, reply, render, toolCalls, reasoning, reasoningSegments);
    }

    /**
     * 更新会话最后一条助手消息的上下文用量（手动压缩上下文后回写新水位）。
     */
    default void updateLatestAssistantUsage(String sessionId, com.fasterxml.jackson.databind.JsonNode usage) { }
}
