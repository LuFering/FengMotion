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
}
