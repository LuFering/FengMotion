package com.fengmotion.server.asset.domain;

import java.util.List;

import com.fasterxml.jackson.annotation.JsonInclude;

/**
 * 一段音频（或视频音轨）的节拍与响度分析结果。
 *
 * <p><strong>为什么要有它</strong>：模型听不到音乐。用户上传配乐做卡点片时，Agent 只能相信用户写的 BPM；
 * 用户没写、或者音乐有前奏 / 变速时就只能猜。这里把「从音频本身测得的事实」交给 Agent：
 * 速度、每个拍点的时间、重拍、响度段落。</p>
 *
 * <p><strong>状态</strong>（{@code status}）：
 * <ul>
 *   <li>{@code ok}：测到了稳定节拍，{@code bpm} 与 {@code beatsMs} 可用</li>
 *   <li>{@code no_beat}：音频能解码，但没有稳定节拍（持续音、人声、静音等），只给响度与段落</li>
 *   <li>{@code no_audio}：文件里没有可解码的音轨</li>
 *   <li>{@code failed}：解码失败或超时；{@code reason} 说明原因，不影响创作</li>
 * </ul>
 *
 * @param version            分析算法版本（缓存按 sha256 + 版本区分）
 * @param status             ok / no_beat / no_audio / failed
 * @param reason             非 ok 时的中文原因
 * @param durationMs         参与分析的时长（毫秒）
 * @param loudnessDb         整体平均响度（RMS，dBFS）
 * @param peakDb             峰值（dBFS）
 * @param bpm                估计速度；非 ok 时为 null
 * @param confidence         high / medium / low
 * @param firstBeatMs        第一拍时间
 * @param beatIntervalMs     平均拍间隔
 * @param tempoSteady        节奏是否稳定（拍间隔变化小）
 * @param beatsMs            全部拍点（毫秒）
 * @param downbeatsMs        重拍 / 小节起点（按 4/4 假设）
 * @param downbeatConfidence high / low（low 表示各拍力度相近，按首拍起算）
 * @param segments           按响度包络的粗分段
 * @param partial            是否只分析了开头一部分（超长音频）
 * @param elapsedMs          本次分析耗时（命中缓存时为首次分析耗时）
 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record AudioBeatAnalysis(String version, String status, String reason, Long durationMs,
                                Double loudnessDb, Double peakDb, Double bpm, String confidence,
                                Long firstBeatMs, Double beatIntervalMs, Boolean tempoSteady,
                                List<Long> beatsMs, List<Long> downbeatsMs, String downbeatConfidence,
                                List<Segment> segments, Boolean partial, Long elapsedMs) {

    /**
     * 响度段落。
     *
     * @param startMs 起点
     * @param endMs   终点
     * @param kind    quiet 安静 / rising 渐强 / climax 高潮 / falling 渐弱 / steady 平稳
     * @param meanDb  段内平均响度（dBFS）
     */
    public record Segment(long startMs, long endMs, String kind, double meanDb) { }

    public AudioBeatAnalysis {
        beatsMs = beatsMs == null ? null : List.copyOf(beatsMs);
        downbeatsMs = downbeatsMs == null ? null : List.copyOf(downbeatsMs);
        segments = segments == null ? null : List.copyOf(segments);
    }

    /** 只有原因、没有数据的结果（no_audio / failed）。 */
    public static AudioBeatAnalysis unavailable(String version, String status, String reason) {
        return new AudioBeatAnalysis(version, status, reason, null, null, null, null, null, null, null, null,
                null, null, null, null, null, null);
    }

    /** 是否测到了可用的拍点。 */
    public boolean beatsAvailable() {
        return "ok".equals(status) && bpm != null && beatsMs != null && !beatsMs.isEmpty();
    }

    /** 结果是否值得缓存：失败（超时、解码出错）可能是暂时的，下次重新分析。 */
    public boolean cacheable() {
        return !"failed".equals(status);
    }

    /** 换上本次耗时。 */
    public AudioBeatAnalysis withElapsed(long elapsed) {
        return new AudioBeatAnalysis(version, status, reason, durationMs, loudnessDb, peakDb, bpm, confidence,
                firstBeatMs, beatIntervalMs, tempoSteady, beatsMs, downbeatsMs, downbeatConfidence, segments,
                partial, elapsed);
    }
}
