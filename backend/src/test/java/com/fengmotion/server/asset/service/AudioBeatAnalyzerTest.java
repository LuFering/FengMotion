package com.fengmotion.server.asset.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.AudioBeatAnalysis;

/**
 * 用 ffmpeg 现场合成的节拍音验证节拍分析：BPM 误差 ≤ 2，拍点偏差 ≤ 40ms，
 * 持续音不给 BPM，ffmpeg 不可用时只降级不抛错。
 *
 * <p>ffmpeg 路径取系统属性 {@code fengmotion.test.ffmpeg}，默认 PATH 里的 {@code ffmpeg}；
 * 两者都不可用时跳过依赖解码的用例（降级用例照常运行）。</p>
 */
class AudioBeatAnalyzerTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static String ffmpeg;

    @TempDir Path temp;

    @BeforeAll
    static void findFfmpeg() {
        String candidate = System.getProperty("fengmotion.test.ffmpeg", "ffmpeg");
        try {
            Process process = new ProcessBuilder(candidate, "-version")
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                    .redirectError(ProcessBuilder.Redirect.DISCARD).start();
            if (process.waitFor(10, TimeUnit.SECONDS) && process.exitValue() == 0) ffmpeg = candidate;
        } catch (Exception unavailable) {
            ffmpeg = null;
        }
    }

    /**
     * 合成节拍音：每拍一个 1 kHz 衰减短音，小节第一拍更响（4/4），可带一段安静前奏。
     *
     * @param bpm     速度
     * @param introSec 前奏秒数（期间只有很轻的低音持续音）
     * @param seconds 总时长
     */
    private Path beats(String name, double bpm, double introSec, double seconds, String codec) throws Exception {
        double period = 60.0 / bpm;
        String tick = String.format(Locale.ROOT,
                "if(lt(mod(T,%1$.6f),%2$.6f),0.9,0.5)*sin(2*PI*1000*t)*exp(-30*mod(T,%2$.6f))",
                4 * period, period);
        String expr = String.format(Locale.ROOT, "if(lt(t,%1$.3f),0.02*sin(2*PI*110*t),%2$s+0.02*sin(2*PI*110*t))",
                introSec, tick.replace("T", "(t-" + String.format(Locale.ROOT, "%.3f", introSec) + ")"));
        Path out = temp.resolve(name);
        run(List.of(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi",
                "-i", "aevalsrc='" + expr + "':s=44100:d=" + seconds, "-ac", "2", "-c:a", codec, out.toString()));
        return out;
    }

    private static void run(List<String> command) throws Exception {
        Process process = new ProcessBuilder(command).redirectErrorStream(true)
                .redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        assertTrue(process.waitFor(30, TimeUnit.SECONDS), "ffmpeg 超时");
        assertEquals(0, process.exitValue(), "ffmpeg 生成测试音频失败：" + command);
    }

    private static void assertBeatsMatch(AudioBeatAnalysis result, double bpm, double introSec, double seconds) {
        assertEquals("ok", result.status(), () -> "应测到节拍：" + result.reason());
        assertTrue(Math.abs(result.bpm() - bpm) <= 2, () -> "BPM 误差过大：" + result.bpm() + " vs " + bpm);
        double periodMs = 60000.0 / bpm;
        long expected = (long) Math.floor((seconds - introSec) * 1000 / periodMs);
        assertTrue(result.beatsMs().size() >= expected - 2,
                () -> "拍点太少：" + result.beatsMs().size() + "，应约 " + expected);
        for (long beat : result.beatsMs()) {
            double k = Math.round((beat - introSec * 1000) / periodMs);
            double error = Math.abs(beat - (introSec * 1000 + k * periodMs));
            assertTrue(error <= 40, () -> "拍点 " + beat + "ms 偏离理论拍点 " + error + "ms");
            assertTrue(beat >= introSec * 1000 - 40, () -> "前奏里不应有拍点：" + beat);
        }
        assertTrue(Math.abs(result.firstBeatMs() - introSec * 1000) <= 40,
                () -> "首拍应在 " + introSec + " 秒附近：" + result.firstBeatMs());
    }

    @ParameterizedTest(name = "{0} BPM")
    @ValueSource(doubles = { 90, 120, 140 })
    @DisplayName("合成节拍：BPM 误差 ≤ 2，拍点偏差 ≤ 40ms，重拍按小节第一拍")
    void detectsSyntheticTempo(double bpm) throws Exception {
        assumeTrue(ffmpeg != null, "没有可用的 ffmpeg");
        Path file = beats("beat-" + (int) bpm + ".wav", bpm, 0, 10, "pcm_s16le");
        AudioBeatAnalysis result = new AudioBeatAnalyzer(ffmpeg, (Path) null, JSON).analyze(file, null);
        assertBeatsMatch(result, bpm, 0, 10);
        assertEquals("high", result.confidence());
        assertTrue(result.tempoSteady());
        assertEquals("high", result.downbeatConfidence());
        double barMs = 4 * 60000.0 / bpm;
        for (long downbeat : result.downbeatsMs()) {
            double k = Math.round(downbeat / barMs);
            assertTrue(Math.abs(downbeat - k * barMs) <= 40, () -> "重拍应落在小节起点：" + downbeat);
        }
        assertTrue(Math.abs(result.durationMs() - 10000) <= 50);
    }

    @Test
    @DisplayName("带 1 秒安静前奏的 MP3：首拍在 1 秒处，前奏里没有拍点")
    void skipsQuietIntro() throws Exception {
        assumeTrue(ffmpeg != null, "没有可用的 ffmpeg");
        Path file = beats("intro-120.mp3", 120, 1, 9, "libmp3lame");
        AudioBeatAnalysis result = new AudioBeatAnalyzer(ffmpeg, (Path) null, JSON).analyze(file, null);
        assertBeatsMatch(result, 120, 1, 9);
        assertFalse(result.segments().isEmpty());
        assertEquals("quiet", result.segments().getFirst().kind(), () -> "前奏应分为安静段：" + result.segments());
    }

    @Test
    @DisplayName("纯持续音：没有 BPM，状态 no_beat 并说明原因，仍给响度")
    void sustainedToneHasNoTempo() throws Exception {
        assumeTrue(ffmpeg != null, "没有可用的 ffmpeg");
        Path file = temp.resolve("tone.wav");
        run(List.of(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi",
                "-i", "aevalsrc=0.5*sin(2*PI*440*t):s=44100:d=8", "-c:a", "pcm_s16le", file.toString()));
        AudioBeatAnalysis result = new AudioBeatAnalyzer(ffmpeg, (Path) null, JSON).analyze(file, null);
        assertEquals("no_beat", result.status());
        assertNull(result.bpm());
        assertNotNull(result.reason());
        assertNotNull(result.loudnessDb());
        assertFalse(result.beatsAvailable());
    }

    @Test
    @DisplayName("按 sha256 缓存：第二次直接命中内存，换一个实例从磁盘缓存读出")
    void cachesBySha() throws Exception {
        assumeTrue(ffmpeg != null, "没有可用的 ffmpeg");
        Path file = beats("cache.wav", 120, 0, 6, "pcm_s16le");
        String sha = "a".repeat(64);
        Path cache = temp.resolve("cache");
        var analyzer = new AudioBeatAnalyzer(ffmpeg, cache, JSON);
        AudioBeatAnalysis first = analyzer.analyze(file, sha);
        assertSame(first, analyzer.analyze(file, sha));
        assertTrue(Files.isRegularFile(cache.resolve(sha + "-" + AudioBeatAnalyzer.VERSION + ".json")));
        AudioBeatAnalysis fromDisk = new AudioBeatAnalyzer("missing-ffmpeg-binary", cache, JSON).analyze(file, sha);
        assertEquals(first.bpm(), fromDisk.bpm());
        assertEquals(first.beatsMs(), fromDisk.beatsMs());
    }

    @Test
    @DisplayName("ffmpeg 不可用：返回 failed 与原因，不抛错，也不写缓存")
    void degradesWithoutFfmpeg() throws Exception {
        Path file = temp.resolve("any.mp3");
        Files.write(file, new byte[] { 'I', 'D', '3', 0 });
        Path cache = temp.resolve("cache-fail");
        String sha = "b".repeat(64);
        AudioBeatAnalysis result = new AudioBeatAnalyzer("missing-ffmpeg-binary", cache, JSON).analyze(file, sha);
        assertEquals("failed", result.status());
        assertNotNull(result.reason());
        assertFalse(Files.exists(cache.resolve(sha + "-" + AudioBeatAnalyzer.VERSION + ".json")));
    }

    @Test
    @DisplayName("没有音轨的视频：no_audio")
    void videoWithoutAudio() throws Exception {
        assumeTrue(ffmpeg != null, "没有可用的 ffmpeg");
        Path file = temp.resolve("silent.mp4");
        run(List.of(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=1",
                "-c:v", "mpeg4", file.toString()));
        AudioBeatAnalysis result = new AudioBeatAnalyzer(ffmpeg, (Path) null, JSON).analyze(file, null);
        assertEquals("no_audio", result.status());
    }
}
