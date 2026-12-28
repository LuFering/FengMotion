package com.fengmotion.server.creation.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import com.fengmotion.server.asset.domain.SpeechTranscript;

/**
 * 把字幕（本地转写或用户自带 SRT）写成 Agent 能直接照做的几行文字（进 {@code resources-in-use.md}）。
 *
 * <p><strong>口径</strong>：时间一律给秒；逐字数据在 {@code public/captions/} 的 JSON 与 SRT 里，这里只列全文、
 * 前若干句与用法；没识别到人声或转写没完成时明说，不让 Agent 去编台词或时间戳。</p>
 */
public final class SpeechBrief {
    /** 句子最多列出的条数，其余去字幕文件里读。 */
    static final int MAX_LISTED_SENTENCES = 20;
    /** 全文最多保留的字数（资源清单与接口摘要都用）。 */
    static final int MAX_TEXT = 500;

    private SpeechBrief() { }

    /**
     * 资源证据接口里的字幕摘要（完整逐字数据在工程字幕文件与后端缓存里）。
     *
     * @param status        ok / no_speech / no_audio / capability_unavailable / failed
     * @param reason        非 ok 时的中文原因
     * @param source        字幕来源：asr（本地转写）/ user-srt（用户上传的 SRT）
     * @param durationMs    音频时长（SRT 为最后一条的结束时间）
     * @param speechRatio   语音占比（SRT 为 null）
     * @param captionCount  Caption 条数
     * @param sentenceCount 句数
     * @param text          全文（超长截断）
     * @param captionsPath  工程内 Caption[] JSON（相对工作目录）；没写出时为 null
     * @param srtPath       工程内 SRT（相对工作目录）；没写出时为 null
     * @param sentences     前若干句
     */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Summary(String status, String reason, String source, Long durationMs, Double speechRatio,
                          Integer captionCount, Integer sentenceCount, String text, String captionsPath,
                          String srtPath, List<SpeechTranscript.Sentence> sentences) { }

    static boolean userSrt(SpeechTranscript t) {
        return t != null && (UploadReferences.USER_SRT_MODEL.equals(t.model())
                || UploadReferences.USER_LRC_MODEL.equals(t.model()));
    }

    static boolean userLrc(SpeechTranscript t) {
        return t != null && UploadReferences.USER_LRC_MODEL.equals(t.model());
    }

    /** 生成接口摘要；没有字幕结果时为 null（字段不出现）。 */
    static Summary summary(SpeechTranscript t, CaptionFiles.Written files) {
        if (t == null) return null;
        List<SpeechTranscript.Sentence> sentences = t.sentences();
        String text = truncate(t.text());
        boolean written = t.hasCaptions() && files != null;
        return new Summary(t.status(), t.reason(), userSrt(t) ? "user-srt" : "asr", t.durationMs(), t.speechRatio(),
                t.captions() == null ? null : t.captions().size(),
                sentences == null ? null : sentences.size(),
                text == null || text.isEmpty() ? null : text,
                written ? files.jsonPath() : null, written ? files.srtPath() : null,
                sentences == null ? null
                        : List.copyOf(sentences.subList(0, Math.min(MAX_LISTED_SENTENCES, sentences.size()))));
    }

    /**
     * 描述一条附件里的人声 / 字幕。
     *
     * @param t     转写或 SRT 解析结果；为 null 时返回空串
     * @param files 写进工程的字幕文件；没写出时为 null
     * @param kind  附件类型（audio / video / subtitle）
     * @return 缩进两格的若干行；不需要描述时为空串
     */
    static String describe(SpeechTranscript t, CaptionFiles.Written files, String kind) {
        return describe(t, files, kind, false);
    }

    /**
     * 描述一条附件里的人声 / 字幕。
     * {@code nativePage=true} 时用于原生 HTML/Canvas 技能，不注入 Remotion 的 {@code @remotion/captions} 与 {@code useVideoConfig()} 指令。
     */
    static String describe(SpeechTranscript t, CaptionFiles.Written files, String kind, boolean nativePage) {
        return describe(t, files, kind, nativePage, false);
    }

    /**
     * 描述一条附件里的人声 / 字幕。
     * {@code nativePage=true} 时用于原生 HTML/Canvas 技能；{@code infoOnly=true} 时仅作为资料阅读，
     * 均不注入 Remotion 的 {@code @remotion/captions} 上屏字幕指令。
     */
    static String describe(SpeechTranscript t, CaptionFiles.Written files, String kind, boolean nativePage, boolean infoOnly) {
        if (t == null) return "";
        List<String> lines = new ArrayList<>();
        String source = "audio".equals(kind) ? "这段音频" : "这个视频的音轨";
        switch (t.status() == null ? "" : t.status()) {
            case "ok" -> {
                if (!t.hasCaptions()) return "";
                describeCaptions(t, files, source, lines, nativePage, infoOnly);
            }
            case "no_speech" -> {
                if ("audio".equals(kind)) {
                    lines.add("人声：本机口播语音检测未在伴奏中检出独立说话段（带伴奏歌曲常被口播 VAD 过滤，不代表这是纯音乐），"
                            + "未自动生成歌词字幕；不要编造歌词或时间戳，也不要仅凭此断定为纯音乐。需要歌词时间轴时请使用用户上传的 .lrc/.srt 字幕，或向用户确认后获取。");
                } else {
                    lines.add("人声：系统转写后判断" + source
                            + "里基本没有人声（纯音乐或环境声），没有写字幕文件；不要编造台词、歌词或字幕时间。");
                }
            }
            case "no_audio" -> {
                return "";
            }
            default -> lines.add("转写不可用：" + reason(t) + "。本条没有逐字字幕；需要字幕时不要自己编时间戳，"
                    + "在回复里如实说明字幕没能自动生成（用户可以上传 .lrc / .srt 字幕歌词文件）。");
        }
        StringBuilder sb = new StringBuilder();
        for (String line : lines) sb.append("  ").append(line).append('\n');
        return sb.toString().stripTrailing();
    }

    private static void describeCaptions(SpeechTranscript t, CaptionFiles.Written files, String source,
                                         List<String> lines, boolean nativePage, boolean infoOnly) {
        int captions = t.captions().size();
        List<SpeechTranscript.Sentence> sentences = t.sentences() == null ? List.of() : t.sentences();
        if (userSrt(t)) {
            String formatLabel = userLrc(t) ? "LRC 歌词" : "SRT";
            lines.add("字幕（用户上传的 " + formatLabel + "，时间与文字以它为准，不要改动、不要自己编时间戳）：共 " + captions
                    + " 条，到 " + sec(t.durationMs() == null ? 0 : t.durationMs()) + " 秒");
        } else {
            String ratio = t.speechRatio() == null ? "" : "，语音约占 " + Math.round(t.speechRatio() * 100) + "%";
            lines.add("人声（系统从" + source + "本身转写，逐字时间以此为准，不要自己编时间戳）：共 " + captions + " 字、"
                    + sentences.size() + " 句" + ratio
                    + "；标点是按停顿推断的、口语词（呢、啊、嗯）照录，个别字可能识别错 —— 按用户给的文案校正字面，时间不动");
        }
        String text = truncate(t.text());
        if (text != null && !text.isEmpty()) lines.add("全文：" + text);
        if (files != null) {
            if (infoOnly) {
                lines.add("参考字幕文件（仅作内容与时间参考，不要作为上屏字幕渲染）：" + files.srtPath()
                        + (files.jsonPath() != null ? " / " + files.jsonPath() : "") + "。");
            } else if (nativePage) {
                lines.add("字幕文件（已放好，不要移动或改写）：" + files.srtPath() + "（句子级 SRT）与 "
                        + files.jsonPath() + "（毫秒时间轴 JSON），按当前原生技能脚本直接读取。");
            } else {
                String json = staticPath(files.jsonPath());
                String srt = staticPath(files.srtPath());
                lines.add("字幕文件（已放好，不要移动或改写）：" + files.jsonPath() + " 是 @remotion/captions 的 Caption[]"
                        + "（{text,startMs,endMs,timestampMs,confidence}），可直接交给 createTikTokStyleCaptions()；"
                        + files.srtPath() + " 是句子级 SRT（只认 SRT 的 skill / 工具用它，可用 @remotion/captions 的 parseSrt 读）");
                lines.add("读取：public/ 不在打包图里，不能 import；用 staticFile 取：const r = await fetch(staticFile('" + json
                        + "')); const captions = await r.json();（放在 useEffect 里，配合 delayRender / continueRender，"
                        + "渲染与实时预览都可用）；SRT 同理 staticFile('" + srt + "')");
            }
        }
        StringBuilder listed = new StringBuilder("句子（秒）：");
        int shown = Math.min(MAX_LISTED_SENTENCES, sentences.size());
        for (int i = 0; i < shown; i++) {
            SpeechTranscript.Sentence s = sentences.get(i);
            listed.append(i == 0 ? "" : " · ").append(sec(s.startMs())).append('–').append(sec(s.endMs()))
                  .append("「").append(s.text().replace('\n', ' ')).append("」");
        }
        if (sentences.size() > shown) listed.append(" …（共 ").append(sentences.size()).append(" 句，其余见字幕文件）");
        lines.add(listed.toString());
        if (infoOnly) {
            lines.add("用法：仅作歌词/情节与段落时间参考，不要把这些文字铺成上屏字幕。");
        } else if (nativePage) {
            lines.add("用法：推镜头、关键词卡与切换对齐到上述句子边界秒数；剪掉句间停顿时同步平移后续字幕时间。");
        } else {
            lines.add("用法：时间换帧号用 Math.round(ms / 1000 * fps)（fps 取 useVideoConfig().fps）；"
                    + "推镜头、关键词卡、切换放在句子边界；剪掉句间停顿时要同步平移后面所有字幕时间");
        }
    }

    private static String staticPath(String relative) {
        return relative.startsWith("public/") ? relative.substring("public/".length()) : relative;
    }

    private static String truncate(String text) {
        if (text == null) return null;
        String flat = text.replace('\n', ' ').strip();
        return flat.length() > MAX_TEXT ? flat.substring(0, MAX_TEXT) + "…" : flat;
    }

    private static String reason(SpeechTranscript t) {
        return t.reason() == null || t.reason().isBlank() ? "原因未知" : t.reason();
    }

    private static String sec(long ms) {
        return String.format(Locale.ROOT, "%.2f", ms / 1000.0);
    }
}
