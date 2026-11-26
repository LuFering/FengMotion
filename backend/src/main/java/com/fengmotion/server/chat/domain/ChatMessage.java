package com.fengmotion.server.chat.domain;

import java.time.Instant;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * 一条会话消息。
 *
 * <p>消息是只追加的记录：写入后不再修改正文。{@code seq} 在所属会话内严格递增，
 * 既是消息的稳定次序，也是历史翻页的键；它不对外暴露，客户端用不透明游标翻页。</p>
 *
 * <p>参考 {@code dsh-session-persistence} 的会话日志设计：连续序号、只追加、
 * 读取方只看到已提交前缀。区别在于本项目的存储是 SQLite 表而不是 JSONL 文件，
 * 事件粒度为「一条完整消息」，暂不支持把流式增量逐步落盘。</p>
 *
 * <p>{@code references} 与 {@code attachments} 是前端提交的结构化引用和附件元信息，
 * 形状由契约（agent.md §3）决定，服务端只负责原样保存与返回，不解释其中字段。</p>
 *
 * @param id          消息 ID
 * @param sessionId   所属会话 ID
 * @param seq         会话内递增序号，从 1 开始
 * @param role        角色：user / assistant / system
 * @param text        正文
 * @param taskId      该消息触发的任务；只聊天时为 null
 * @param references  结构化引用；没有时为 null
 * @param attachments 附件元信息；没有时为 null
 * @param toolCalls   这条助手回复执行过的工具调用（JSON 数组）；没有调用时为 null
 * @param reasoning   这条助手回复的思考过程正文；没有推理时为 null。
 *                    只对助手消息有值：思考是模型的产出，用户消息没有「思考」可记。
 * @param todos       模型排的任务清单（JSON 数组）；没有清单时为 null。
 * @param usage       这条回复的 token 用量（JSON 对象，含 promptTokens 等）；
 *                    没有用量记录时为 null。
 * @param deliverables 这条回复交付的文件（JSON 数组，present 工具）；
 *                     没有交付时为 null。
 * @param reasoningSegments 思考按阶段的分段（JSON 数组，每项 textOffset / order / text），
 *                     用于把每段思考放回它那一阶段的正文前面；旧消息或没有推理时为 null。
 * @param status      回复状态：{@link #STATUS_STOPPED} 表示用户中途停止，已输出的内容照样保留；
 *                     正常完成时为 null。
 * @param diagnostics 这一轮的过程诊断（JSON 数组，每项 kind / detail；kind 为 compaction、max-tokens、retry、interrupted），
 *                     同一种只留最后一条；没有诊断或旧消息为 null。落库后重开会话仍能显示在这条回复下面。
 * @param render      这一轮的出片结论（JSON 对象，形状同 SSE render 帧：state / version / artifactPath / message，
 *                     state 只存终态 rendered、edited、failed、skipped）；没有结论或旧消息为 null。
 *                     它是正文之外唯一允许事后补写的字段：对话流里出片在回复落库之后才结束。
 * @param mode        用户消息的发送模式：{@link #MODE_ASK} 表示「只提问」，这一轮强制只读；
 *                     缺省（null）为修改工程。助手消息恒为 null。
 * @param createdAt   创建时间
 */
public record ChatMessage(
        String id,
        String sessionId,
        long seq,
        String role,
        String text,
        String taskId,
        JsonNode references,
        JsonNode attachments,
        JsonNode toolCalls,
        String reasoning,
        JsonNode todos,
        JsonNode usage,
        JsonNode deliverables,
        JsonNode reasoningSegments,
        String status,
        JsonNode diagnostics,
        JsonNode render,
        String mode,
        Instant createdAt) {

    /** 只提问：这一轮只回答，不修改工程、不出片。 */
    public static final String MODE_ASK = "ask";

    /** 这条用户消息是否「只提问」。 */
    public boolean askOnly() { return MODE_ASK.equals(mode); }

    /** 不带发送模式的完整构造：mode 为 null（修改工程）。助手消息与旧调用方都走这里。 */
    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            String reasoning,
            JsonNode todos,
            JsonNode usage,
            JsonNode deliverables,
            JsonNode reasoningSegments,
            String status,
            JsonNode diagnostics,
            JsonNode render,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning, todos, usage,
                deliverables, reasoningSegments, status, diagnostics, render, null, createdAt);
    }

    /** 不带出片结论的完整构造：结论为 null。用户消息与旧调用方都走这里。 */
    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            String reasoning,
            JsonNode todos,
            JsonNode usage,
            JsonNode deliverables,
            JsonNode reasoningSegments,
            String status,
            JsonNode diagnostics,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning, todos, usage,
                deliverables, reasoningSegments, status, diagnostics, null, createdAt);
    }

    /** 换上出片结论的副本；其余字段不变。 */
    public ChatMessage withRender(JsonNode value) {
        return new ChatMessage(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning,
                todos, usage, deliverables, reasoningSegments, status, diagnostics, value, mode, createdAt);
    }

    /** 回复状态：用户中途停止。正常完成时 status 为 null。 */
    public static final String STATUS_STOPPED = "stopped";

    /** 系统角色只供内部使用，不下发展示；判断时集中在这里，避免各处散写字符串。 */
    public static final String ROLE_USER = "user";
    public static final String ROLE_ASSISTANT = "assistant";
    public static final String ROLE_SYSTEM = "system";

    /** 不带诊断的完整构造：诊断为 null。用户消息与旧调用方都走这里。 */
    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            String reasoning,
            JsonNode todos,
            JsonNode usage,
            JsonNode deliverables,
            JsonNode reasoningSegments,
            String status,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning, todos, usage,
                deliverables, reasoningSegments, status, null, createdAt);
    }

    /** 不带状态的完整构造：状态为 null，即正常完成。 */
    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            String reasoning,
            JsonNode todos,
            JsonNode usage,
            JsonNode deliverables,
            JsonNode reasoningSegments,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning, todos, usage,
                deliverables, reasoningSegments, null, createdAt);
    }

    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, null, null, null, null, null, createdAt);
    }

    /** 不带思考分段的写法：用户消息与旧调用方都走这里。 */
    public ChatMessage(
            String id,
            String sessionId,
            long seq,
            String role,
            String text,
            String taskId,
            JsonNode references,
            JsonNode attachments,
            JsonNode toolCalls,
            String reasoning,
            JsonNode todos,
            JsonNode usage,
            JsonNode deliverables,
            Instant createdAt) {
        this(id, sessionId, seq, role, text, taskId, references, attachments, toolCalls, reasoning, todos, usage,
                deliverables, null, createdAt);
    }
}
