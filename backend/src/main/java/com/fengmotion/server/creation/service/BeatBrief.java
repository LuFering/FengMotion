package com.fengmotion.server.creation.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import com.fengmotion.server.asset.domain.AudioBeatAnalysis;

/**
 * 把节拍分析结果写成 Agent 能直接照做的几行文字（进 {@code resources-in-use.md}）。
 *
 * <p><strong>口径</strong>：数值一律给秒（与成片 fps 无关），帧数只按 30fps 举例并给出通用换算式；
 * 没测到节拍时明说「没有」，不让 Agent 去猜一个 BPM。</p>
 */
public final class BeatBrief {
    /** 拍点最多列出的个数，其余给规律。 */
    static final int MAX_LISTED_BEATS = 64;
    static final int MAX_LISTED_DOWNBEATS = 32;
    private static final int EXAMPLE_FPS = 30;

    private BeatBrief() { }

    /**
     * 资源证据接口里的节拍摘要（拍点最多 64 个、重拍最多 32 个，完整数据只在后端缓存里）。
     *
     * @param status         ok / no_beat / no_audio / failed
     * @param reason         非 ok 时的中文原因
     * @param durationMs     分析时长
     * @param loudnessDb     整体响度（dBFS）
     * @param bpm            估计速度
     * @param confidence     high / medium / low
     * @param firstBeatMs    首拍
     * @param beatIntervalMs 平均拍间隔
     * @param beatCount      拍点总数
     * @param beatsMs        前若干拍点
     * @param downbeatsMs    前若干重拍
     * @param segments       响度段落
     */
    @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
    public record Summary(String status, String reason, Long durationMs, Double loudnessDb, Double bpm,
                          String confidence, Long firstBeatMs, Double beatIntervalMs, Integer beatCount,
                          List<Long> beatsMs, List<Long> downbeatsMs, List<AudioBeatAnalysis.Segment> segments) { }

    /** 生成接口摘要；没有分析结果时为 null（字段不出现）。 */
    static Summary summary(AudioBeatAnalysis a) {
        if (a == null) return null;
        List<Long> beats = a.beatsMs();
        List<Long> downs = a.downbeatsMs();
        return new Summary(a.status(), a.reason(), a.durationMs(), a.loudnessDb(), a.bpm(), a.confidence(),
                a.firstBeatMs(), a.beatIntervalMs(), beats == null ? null : beats.size(),
                beats == null ? null : List.copyOf(beats.subList(0, Math.min(MAX_LISTED_BEATS, beats.size()))),
                downs == null ? null : List.copyOf(downs.subList(0, Math.min(MAX_LISTED_DOWNBEATS, downs.size()))),
                a.segments());
    }

    /**
     * 描述一条音频的节拍。
     *
     * @param analysis 分析结果；为 null 时返回空串
     * @param audioPurpose 是否是「用作音频」的上传（视频画面素材只在测到节拍时才写）
     * @return 缩进两格的若干行，末尾无换行；无内容时为空串
     */
    static String describe(AudioBeatAnalysis analysis, boolean audioPurpose) {
        return describe(analysis, audioPurpose, false);
    }

    /**
     * 描述一条音频的节拍。
     * {@code nativePage=true} 时用于原生 HTML/Canvas 技能，不注入 Remotion 的 {@code useVideoConfig().fps} 写法。
     */
    static String describe(AudioBeatAnalysis analysis, boolean audioPurpose, boolean nativePage) {
        if (analysis == null) return "";
        List<String> lines = new ArrayList<>();
        switch (analysis.status() == null ? "" : analysis.status()) {
            case "ok" -> describeBeats(analysis, lines, audioPurpose, nativePage);
            case "no_beat" -> {
                if (!audioPurpose) return "";
                lines.add("节拍：系统分析这段音频后没有检测到稳定节拍（" + reason(analysis) + "）。"
                        + "不要假设或编造 BPM；需要卡点时以画面节奏为准，大的切换可放在段落变化处。");
                addSegments(analysis, lines);
            }
            case "no_audio" -> {
                if (!audioPurpose) return "";
                lines.add("节拍：文件里没有可分析的音轨。");
            }
            default -> {
                if (!audioPurpose) return "";
                lines.add("节拍分析：未完成（" + reason(analysis) + "），本条没有节拍数据；不要假设 BPM。");
            }
        }
        StringBuilder sb = new StringBuilder();
        for (String line : lines) sb.append("  ").append(line).append('\n');
        return sb.toString().stripTrailing();
    }

    private static void describeBeats(AudioBeatAnalysis a, List<String> lines, boolean audioPurpose, boolean nativePage) {
        List<Long> beats = a.beatsMs();
        double interval = a.beatIntervalMs() == null ? 60000.0 / a.bpm() : a.beatIntervalMs();
        String source = audioPurpose ? "这段音频" : "这个视频的音轨";
        lines.add("节拍（系统从" + source + "本身测得，卡点以此为准，不要按经验或用户口述去猜）：约 "
                + trimNumber(a.bpm()) + " BPM（置信度" + confidence(a.confidence())
                + (Boolean.TRUE.equals(a.tempoSteady()) ? "，节奏稳定" : "，拍间隔有波动，务必用下面逐拍时间而不是按间隔累加")
                + "）· 首拍 " + sec(a.firstBeatMs()) + " 秒 · 平均拍间隔 " + String.format(Locale.ROOT, "%.3f", interval / 1000) + " 秒");
        StringBuilder listed = new StringBuilder("拍点（秒）：");
        int shown = Math.min(MAX_LISTED_BEATS, beats.size());
        for (int i = 0; i < shown; i++) {
            if (i > 0) listed.append(", ");
            listed.append(sec(beats.get(i)));
        }
        listed.append("（共 ").append(beats.size()).append(" 拍");
        if (beats.size() > shown) {
            listed.append("；只列前 ").append(shown).append(" 个，其余约每 ")
                  .append(String.format(Locale.ROOT, "%.3f", interval / 1000)).append(" 秒一拍，直到 ")
                  .append(sec(beats.getLast())).append(" 秒");
        }
        listed.append("）");
        lines.add(listed.toString());
        List<Long> downbeats = a.downbeatsMs();
        if (downbeats != null && !downbeats.isEmpty()) {
            StringBuilder down = new StringBuilder("重拍 / 小节起点（按 4/4 假设");
            down.append("high".equals(a.downbeatConfidence()) ? "，重音明显" : "，各拍力度相近，按首拍起算，属推断");
            down.append("）：");
            int count = Math.min(MAX_LISTED_DOWNBEATS, downbeats.size());
            for (int i = 0; i < count; i++) {
                if (i > 0) down.append(", ");
                down.append(sec(downbeats.get(i)));
            }
            if (downbeats.size() > count) down.append(" …（共 ").append(downbeats.size()).append(" 个）");
            lines.add(down.toString());
        }
        double framesPerBeat = interval * EXAMPLE_FPS / 1000;
        long rounded = Math.round(framesPerBeat);
        if (!nativePage) lines.add("帧换算：每拍 " + (Math.abs(framesPerBeat - rounded) < 0.05 ? rounded + " 帧"
                : "约 " + String.format(Locale.ROOT, "%.1f", framesPerBeat) + " 帧（不是整数，逐拍取整）")
                + " @" + EXAMPLE_FPS + "fps；工程 fps 不同时按实际 fps 换算");
        addSegments(a, lines);
        if ("low".equals(a.confidence())) {
            lines.add("注意：节拍置信度低，拍点可能不准；只把最重要的切换对齐到重拍，其余不要强行卡点。");
        }
        if (nativePage) {
            lines.add("用法：切换、出字、重音动作对齐到上述秒数拍点，重要切换放在重拍上；"
                    + "按页面当前时间 t（秒）或逐拍数组直接定位，不要用固定步长累加，避免漂移。");
        } else {
            lines.add("用法：切换、出字、重音动作放在拍点所在帧上，重要切换放在重拍上；"
                    + "把上面的秒数写成常量数组，用 Math.round(beatSec * fps) 换成帧号（fps 取 useVideoConfig().fps），"
                    + "不要用固定帧数累加，避免漂移。");
        }
    }

    private static void addSegments(AudioBeatAnalysis a, List<String> lines) {
        if (a.segments() == null || a.segments().isEmpty()) return;
        List<String> parts = new ArrayList<>();
        for (AudioBeatAnalysis.Segment segment : a.segments()) {
            parts.add(secShort(segment.startMs()) + "–" + secShort(segment.endMs()) + " 秒 " + segmentLabel(segment.kind()));
        }
        String loud = a.loudnessDb() == null ? "" : "（整体响度 " + trimNumber(a.loudnessDb()) + " dBFS）";
        lines.add("段落（按响度粗分）" + loud + "：" + String.join(" · ", parts));
    }

    private static String reason(AudioBeatAnalysis a) {
        return a.reason() == null || a.reason().isBlank() ? "原因未知" : a.reason();
    }

    private static String confidence(String value) {
        return switch (value == null ? "" : value) {
            case "high" -> "高";
            case "medium" -> "中";
            default -> "低";
        };
    }

    private static String segmentLabel(String kind) {
        return switch (kind == null ? "" : kind) {
            case "quiet" -> "安静";
            case "rising" -> "渐强";
            case "climax" -> "高潮";
            case "falling" -> "渐弱";
            default -> "平稳";
        };
    }

    private static String sec(Long ms) {
        return ms == null ? "?" : String.format(Locale.ROOT, "%.2f", ms / 1000.0);
    }

    private static String secShort(long ms) {
        double s = ms / 1000.0;
        return Math.abs(s - Math.round(s)) < 0.005 ? String.valueOf(Math.round(s)) : String.format(Locale.ROOT, "%.1f", s);
    }

    private static String trimNumber(Double v) {
        if (v == null) return "?";
        return Math.abs(v - Math.round(v)) < 0.05 ? String.valueOf(Math.round(v)) : String.format(Locale.ROOT, "%.1f", v);
    }
}
