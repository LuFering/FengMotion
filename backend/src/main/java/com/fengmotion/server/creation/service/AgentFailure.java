package com.fengmotion.server.creation.service;

import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

import org.springframework.http.HttpStatus;

import com.fengmotion.server.common.ApiException;

/**
 * 创作 Agent 失败的分类与白话文案（第九轮 N-SK-FLOW，RC7）。
 *
 * <p>实测两次 1200 秒超时都报「无法启动创作 agent：等待 Agent 完成超时（1200 秒）」：Agent 明明跑了 20 分钟，
 * 文案却说没启动；改动随工作副本一起丢掉，也没有「继续」。这里按失败原因给出错误码与白话：</p>
 * <ul>
 *   <li>{@link #TIMEOUT}：做到一半超时。副本里已有改动时由 {@link SourceDraftService} 写回工作稿，
 *       错误详情带 {@code draftKept=true}，下一轮自动提示 Agent 接着做（{@link #CONTINUE_NOTE}）；</li>
 *   <li>{@link #PAYLOAD}：上游拒绝请求体，压缩后才续做；</li>
 *   <li>{@link #START}：引擎没起来（初始化之前就失败），这一轮什么都没做；</li>
 *   <li>{@link #FAILED}：中途出错停下。</li>
 * </ul>
 * <p>渲染失败另有 {@code render_check_failed} / {@code render_failed}，不在这里。</p>
 */
public final class AgentFailure {
    public static final String TIMEOUT = "agent_timeout";
    public static final String START = "agent_start_failed";
    public static final String PAYLOAD = "payload_too_large";
    public static final String FAILED = "agent_failed";
    /** 写进失败文案的固定说法：下一轮据此判断上一轮留下了工作稿（任务记录只存了文案）。 */
    static final String KEPT_MARK = "这一轮已经做好的改动保留在工作稿里";
    /** 上一轮中断且留了工作稿时，下一轮指令开头加的一段。 */
    static final String CONTINUE_NOTE = """
            ## 接着上一轮做

            上一轮制作中断了，已经做好的改动保留在当前工程里（源码与笔记都在）。
            先读一遍现有源码和 decisions.md，接着把没做完的部分做完；不要从头重写，也不要推翻已经做好的部分。
            时间有限：先把用户最在意的那几项做完、截帧确认，再做锦上添花的部分。

            """;
    private static final int MAX_DETAIL = 200;

    private AgentFailure() { }

    static ApiException dsh(String message) {
        if (com.fengmotion.server.harness.client.NativeHarnesses.payloadTooLarge(message)) return oversized();
        return new ApiException(HttpStatus.BAD_GATEWAY, "create_agent_failed",
                "创作 agent 执行失败：" + (message == null ? "未知原因" : message));
    }

    private static ApiException oversized() {
        return new ApiException(HttpStatus.PAYLOAD_TOO_LARGE, PAYLOAD,
                "本轮对话里的图片或上下文体积超出了通道限制。请压缩上下文后继续。");
    }

    /**
     * @param failure        引擎抛出的异常
     * @param started        引擎已初始化（之后的失败不叫「没启动」）
     * @param timeoutSeconds 本轮超时设置
     */
    public static ApiException from(Exception failure, boolean started, long timeoutSeconds) {
        String raw = failure == null || failure.getMessage() == null ? "" : failure.getMessage();
        if (com.fengmotion.server.harness.client.NativeHarnesses.payloadTooLarge(raw)) return oversized();
        String lower = raw.toLowerCase(Locale.ROOT);
        /* 上游重试预算耗尽：不是「做太久」的超时，而是连接一直没恢复；如实说明，按普通中途出错处理（工作稿照常保留）。 */
        if (raw.contains("上游连接持续中断")) {
            return new ApiException(HttpStatus.BAD_GATEWAY, FAILED, raw, Map.of("reason", "provider_retry_stalled"));
        }
        if (raw.contains("超时") || lower.contains("timeout") || lower.contains("timed out")) {
            return new ApiException(HttpStatus.GATEWAY_TIMEOUT, TIMEOUT,
                    "这一轮制作做了 " + duration(timeoutSeconds) + "还没做完，已经停下。", Map.of("reason", "timeout"));
        }
        if (!started) {
            return new ApiException(HttpStatus.BAD_GATEWAY, START,
                    "AI 没能启动，这一轮还没开始制作，工程没有改动。请稍后重试；一直这样请检查设置里的模型与密钥。",
                    Map.of("reason", "start"));
        }
        return new ApiException(HttpStatus.BAD_GATEWAY, FAILED,
                "AI 制作中途出错停下了（" + condense(raw) + "）。可以直接重试。", Map.of("reason", "agent"));
    }

    /** 制作中断，但副本里已有改动并已写回工作稿。 */
    public static ApiException kept(ApiException failure) {
        Map<String, Object> details = new LinkedHashMap<>(failure.getDetails());
        details.put("draftKept", true);
        return new ApiException(failure.getStatus(), failure.getCode(),
                failure.getMessage() + KEPT_MARK + (PAYLOAD.equals(failure.getCode()) ? "。" : "，说「继续」就会接着做，不会从头来。"), details);
    }

    /** 制作中断，工程还没被改动。 */
    public static ApiException untouched(ApiException failure) {
        Map<String, Object> details = new LinkedHashMap<>(failure.getDetails());
        details.put("draftKept", false);
        return new ApiException(failure.getStatus(), failure.getCode(),
                failure.getMessage() + (PAYLOAD.equals(failure.getCode()) ? "工程还没被改动。" : "工程还没被改动，可以重试，或把要求拆成几步分开发。"), details);
    }

    /** 任务记录里的失败文案说明上一轮留下了工作稿。 */
    public static boolean keptMessage(String message) {
        return message != null && message.contains(KEPT_MARK);
    }

    public static boolean draftKept(Exception failure) {
        return failure instanceof ApiException api && Boolean.TRUE.equals(api.getDetails().get("draftKept"));
    }

    static String duration(long seconds) {
        if (seconds <= 0) return "较长时间";
        return seconds >= 60 ? seconds / 60 + " 分钟" : seconds + " 秒";
    }

    private static String condense(String raw) {
        String text = com.fengmotion.server.common.ProcessOutput.redact(raw == null ? "" : raw.strip())
                .replaceAll("\\s*\\n\\s*", " ");
        if (text.isBlank()) return "原因不明";
        return text.length() <= MAX_DETAIL ? text : text.substring(0, MAX_DETAIL) + "…";
    }
}
