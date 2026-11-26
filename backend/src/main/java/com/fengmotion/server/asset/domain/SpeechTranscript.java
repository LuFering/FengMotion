package com.fengmotion.server.asset.domain;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * 一段音频（或视频音轨）的本地离线转写结果。
 *
 * <p><strong>为什么要有它</strong>：模型听不到人声。做口播视频的逐字字幕、按句推近镜头、关键词卡时，
 * Agent 只能自己编时间戳 —— 编出来的字幕和口型对不上。这里把从音频本身识别出的逐字时间交给 Agent。</p>
 *
 * <p><strong>状态</strong>（{@code status}）：
 * <ul>
 *   <li>{@code ok}：识别到人声，{@code captions} 为逐字字幕</li>
 *   <li>{@code no_speech}：音频能解码但基本没有人声（纯音乐、环境声），不写字幕文件</li>
 *   <li>{@code no_audio}：文件里没有音轨</li>
 *   <li>{@code capability_unavailable}：转写模型或工具未就绪（首次需要下载），不阻塞创作</li>
 *   <li>{@code failed}：解码或识别出错、超时；{@code reason} 说明原因</li>
 * </ul>
 *
 * @param version    结果格式版本（缓存按 sha256 + 版本 + 模型区分）
 * @param status     见上
 * @param reason     非 ok 时的中文原因
 * @param model      识别模型名
 * @param language   语言（zh）
 * @param durationMs 音频时长
 * @param speechMs   VAD 判为语音的总时长
 * @param speechRatio 语音占比 0–1
 * @param punctuated 是否已加标点
 * @param text       全文（带标点）
 * @param captions   逐字字幕，{@code @remotion/captions} 的 Caption 格式
 * @param sentences  按句切分（句末标点 / 长停顿 / 超 2 秒在逗号处断）
 * @param speechSegments VAD 语音段
 * @param elapsedMs  本次转写耗时（命中缓存时为首次耗时）
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
@JsonIgnoreProperties(ignoreUnknown = true)
public record SpeechTranscript(String version, String status, String reason, String model, String language,
                               Long durationMs, Long speechMs, Double speechRatio, Boolean punctuated,
                               String text, List<Caption> captions, List<Sentence> sentences,
                               List<Range> speechSegments, Long elapsedMs) {

    /**
     * 一个字（或一个英文词）。字段名与 {@code @remotion/captions} 的 Caption 一致，可直接交给
     * {@code createTikTokStyleCaptions()}。
     *
     * @param confidence 0–1；模型不给概率时为 null（序列化时保留 null，符合 Caption 类型）
     */
    @JsonInclude(JsonInclude.Include.ALWAYS)
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Caption(String text, long startMs, long endMs, long timestampMs, Double confidence) { }

    /** 一句话：起止时间与它覆盖的逐字下标（闭区间）。 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Sentence(String text, long startMs, long endMs, int firstCaption, int lastCaption) { }

    /** 时间区间（毫秒）。 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Range(long startMs, long endMs) { }

    public SpeechTranscript {
        captions = captions == null ? null : List.copyOf(captions);
        sentences = sentences == null ? null : List.copyOf(sentences);
        speechSegments = speechSegments == null ? null : List.copyOf(speechSegments);
    }

    /** 只有原因、没有数据的结果。 */
    public static SpeechTranscript unavailable(String version, String status, String reason) {
        return new SpeechTranscript(version, status, reason, null, null, null, null, null, null, null,
                null, null, null, null);
    }

    /** 是否有可用字幕。 */
    public boolean hasCaptions() {
        return "ok".equals(status) && captions != null && !captions.isEmpty();
    }

    /** 是否值得缓存：模型未就绪与失败都可能是暂时的。 */
    public boolean cacheable() {
        return "ok".equals(status) || "no_speech".equals(status) || "no_audio".equals(status);
    }

    /** 换上版本、模型与耗时。 */
    public SpeechTranscript stamped(String newVersion, String newModel, long elapsed) {
        return new SpeechTranscript(newVersion, status, reason, newModel, language, durationMs, speechMs, speechRatio,
                punctuated, text, captions, sentences, speechSegments, elapsed);
    }
}
