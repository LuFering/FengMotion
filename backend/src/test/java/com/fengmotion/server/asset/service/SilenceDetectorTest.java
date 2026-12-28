package com.fengmotion.server.asset.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.Assumptions;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SilenceDetectorTest {
    @TempDir Path temp;

    @Test
    @DisplayName("解析 silencedetect 日志：成对区间换毫秒，结尾未闭合的用时长收尾，负数夹到 0")
    void parsesLog() {
        String log = String.join("\n",
                "[silencedetect @ 0x1] silence_start: -0.0123",
                "[silencedetect @ 0x1] silence_end: 0.4 | silence_duration: 0.41",
                "size=N/A time=00:00:02.00 bitrate=N/A",
                "[silencedetect @ 0x1] silence_start: 2.5",
                "[silencedetect @ 0x1] silence_end: 3.25 | silence_duration: 0.75",
                "[silencedetect @ 0x1] silence_start: 5.9");
        assertEquals(List.of(new SilenceDetector.Silence(0, 400), new SilenceDetector.Silence(2500, 3250),
                new SilenceDetector.Silence(5900, 6400)), SilenceDetector.parse(log, 6400L));
        /* 不知道时长：结尾未闭合的那段丢掉，不编一个终点 */
        assertEquals(2, SilenceDetector.parse(log, null).size());
        assertEquals(List.of(), SilenceDetector.parse("", 1000L));
    }

    @Test
    @DisplayName("真实 ffmpeg：两段 1 秒正弦之间夹 0.8 秒静音，检测到 ≈1000–1800ms")
    void detectsRealSilence() throws Exception {
        String ffmpeg = System.getProperty("fengmotion.test.ffmpeg", "ffmpeg");
        Path sample = temp.resolve("gap.wav");
        Process process = new ProcessBuilder(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i",
                "aevalsrc='if(lt(t,1)+gt(t,1.8), 0.5*sin(2*PI*440*t), 0)':s=16000:d=2.8", sample.toString())
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        Assumptions.assumeTrue(process.waitFor(30, TimeUnit.SECONDS) && process.exitValue() == 0, "没有可用的 ffmpeg");
        var result = new SilenceDetector(ffmpeg).detect(sample, 2800L);
        assertEquals("ok", result.status(), result.reason());
        assertEquals(1, result.silences().size(), result.silences().toString());
        var gap = result.silences().get(0);
        assertTrue(Math.abs(gap.startMs() - 1000) <= 60 && Math.abs(gap.endMs() - 1800) <= 60, gap.toString());
    }

    @Test
    @DisplayName("ffmpeg 不存在时返回 failed 与中文原因，不抛异常")
    void missingFfmpegFailsSoftly() {
        var result = new SilenceDetector("/nonexistent/ffmpeg-for-test").detect(temp.resolve("x.wav"), null);
        assertEquals("failed", result.status());
        assertTrue(result.reason().contains("ffmpeg"), result.reason());
        assertTrue(result.silences().isEmpty());
    }
}
