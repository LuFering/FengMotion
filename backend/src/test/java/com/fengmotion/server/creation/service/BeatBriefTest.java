package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis.Segment;

class BeatBriefTest {

    private static AudioBeatAnalysis ok(int beats, double intervalMs, String confidence) {
        List<Long> all = new ArrayList<>();
        List<Long> downs = new ArrayList<>();
        for (int i = 0; i < beats; i++) {
            long t = Math.round(i * intervalMs);
            all.add(t);
            if (i % 4 == 0) downs.add(t);
        }
        return new AudioBeatAnalysis("beat-v1", "ok", null, Math.round(beats * intervalMs), -18.2, -1.0,
                Math.round(600000.0 / intervalMs) / 10.0, confidence, 0L, intervalMs, true, all, downs, "high",
                List.of(new Segment(0, 4000, "rising", -24), new Segment(4000, 12000, "climax", -15)), false, 120L);
    }

    @Test
    @DisplayName("测到节拍：BPM、首拍、逐拍秒数、重拍、30fps 帧数、段落与用法都写清")
    void describesBeats() {
        String text = BeatBrief.describe(ok(24, 500, "high"), true);
        assertTrue(text.contains("约 120 BPM（置信度高，节奏稳定）"), text);
        assertTrue(text.contains("首拍 0.00 秒"), text);
        assertTrue(text.contains("拍点（秒）：0.00, 0.50, 1.00"), text);
        assertTrue(text.contains("（共 24 拍）"), text);
        assertTrue(text.contains("重拍 / 小节起点（按 4/4 假设，重音明显）：0.00, 2.00, 4.00"), text);
        assertTrue(text.contains("每拍 15 帧 @30fps"), text);
        assertTrue(text.contains("0–4 秒 渐强 · 4–12 秒 高潮"), text);
        assertTrue(text.contains("Math.round(beatSec * fps)"), text);
        for (String line : text.split("\n")) assertTrue(line.startsWith("  "), "每行缩进两格：" + line);
    }

    @Test
    @DisplayName("拍点超过 64 个：只列前 64 个并给出规律")
    void truncatesLongBeatLists() {
        String text = BeatBrief.describe(ok(100, 500, "high"), true);
        assertTrue(text.contains("31.50（共 100 拍；只列前 64 个，其余约每 0.500 秒一拍，直到 49.50 秒）"), text);
        String beatLine = text.lines().filter(line -> line.contains("拍点（秒）")).findFirst().orElseThrow();
        assertFalse(beatLine.contains("32.00"), beatLine);
    }

    @Test
    @DisplayName("非整数帧与低置信度：提示逐拍取整、只对齐重要切换")
    void flagsFractionalFramesAndLowConfidence() {
        String text = BeatBrief.describe(ok(16, 60000.0 / 140, "low"), true);
        assertTrue(text.contains("约 12.9 帧（不是整数，逐拍取整）"), text);
        assertTrue(text.contains("置信度低"), text);
    }

    @Test
    @DisplayName("没有节拍 / 分析失败：明说没有，不让 Agent 编 BPM；视频素材不写")
    void describesMissingBeats() {
        var none = new AudioBeatAnalysis("beat-v1", "no_beat", "没有检测到稳定节拍", 8000L, -9.0, -6.0, null, null,
                null, null, null, null, null, null, List.of(new Segment(0, 8000, "steady", -9)), false, 50L);
        String text = BeatBrief.describe(none, true);
        assertTrue(text.contains("没有检测到稳定节拍"), text);
        assertTrue(text.contains("不要假设或编造 BPM"), text);
        assertEquals("", BeatBrief.describe(none, false));
        String failed = BeatBrief.describe(AudioBeatAnalysis.unavailable("beat-v1", "failed", "解码超时"), true);
        assertTrue(failed.contains("未完成（解码超时）"), failed);
        assertEquals("", BeatBrief.describe(null, true));
    }

    @Test
    @DisplayName("接口摘要：拍点截到 64 个并给总数；没有分析时为 null，序列化不出现空字段")
    void summaryIsCompact() throws Exception {
        var summary = BeatBrief.summary(ok(100, 500, "high"));
        assertEquals(100, summary.beatCount());
        assertEquals(64, summary.beatsMs().size());
        assertEquals(25, summary.downbeatsMs().size());
        assertNull(BeatBrief.summary(null));
        String json = new ObjectMapper().writeValueAsString(
                BeatBrief.summary(AudioBeatAnalysis.unavailable("beat-v1", "failed", "解码超时")));
        assertEquals("{\"status\":\"failed\",\"reason\":\"解码超时\"}", json);
        var resolved = new ResourceContextBuilder.ResolvedResource("asset", "a", "b", "visual", null, null, null);
        assertFalse(new ObjectMapper().writeValueAsString(resolved).contains("beats"));
    }

    @Test
    @DisplayName("原生网页技能模式不注入 Remotion useVideoConfig().fps 写法")
    void nativePageOmitsRemotionUsage() {
        String nativeText = BeatBrief.describe(ok(16, 500, "high"), true, true);
        assertTrue(nativeText.contains("按页面当前时间 t（秒）"), nativeText);
        assertFalse(nativeText.contains("useVideoConfig"), nativeText);
    }

    @Test
    void nativePageBriefSkipsRemotionFrameMath() {
        String text = BeatBrief.describe(ok(24, 500, "high"), true, true);
        assertFalse(text.contains("帧换算"));
        assertFalse(text.contains("useVideoConfig"));
        assertTrue(text.contains("拍点"));
    }

    @Test
    void nativeSkillUploadOnlyPointsAtOptionalBeatFileInsteadOfDictatingBeats() {
        var pending = new UploadReferences.Pending("00000000-0000-0000-0000-000000000001", "song.flac", "flac", "audio", "FLAC 无损音频",
                "audio", 1024, "sha", java.nio.file.Path.of("song.flac"), null, null, 250_000L, ok(24, 500, "high"));
        var placed = new UploadReferences.Placed(pending, "public/uploads/song.flac");
        String nativeDesc = UploadReferences.describe(placed, true);
        assertFalse(nativeDesc.contains("以此为准"), "原生技能自带分析工具，平台节拍不能要求「以此为准」：" + nativeDesc);
        assertFalse(nativeDesc.contains("拍点（秒）"), "不在提示词里贴拍点列表：" + nativeDesc);
        assertTrue(nativeDesc.contains("可选参考"), nativeDesc);
        assertTrue(nativeDesc.contains("public/uploads/song.flac"), nativeDesc);
        String remotionDesc = UploadReferences.describe(placed, false);
        assertTrue(remotionDesc.contains("拍点"), "Remotion 路径没有自带分析工具，仍提供节拍：" + remotionDesc);
    }
}
