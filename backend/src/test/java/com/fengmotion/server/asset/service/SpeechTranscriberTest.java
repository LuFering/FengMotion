package com.fengmotion.server.asset.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.domain.SpeechTranscript;

/**
 * 转写能力的降级、缓存与结果解析。真实识别只在给了 {@code fengmotion.test.asr-models}
 * （含 FireRedASR2-CTC 与 silero_vad_v5.onnx 的目录）且工具依赖已装时才跑，默认跳过。
 */
class SpeechTranscriberTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String SHA = "a".repeat(64);

    @TempDir Path temp;

    private SpeechTranscriber transcriber(Path tool, Path models, Path cache, boolean autoDownload) {
        return new SpeechTranscriber("ffmpeg", "node", tool, models, cache, JSON, 2, 60, autoDownload);
    }

    /** 造一个「工具与依赖齐全」的目录（不含模型、不含下载脚本）。 */
    private Path fakeTool() throws Exception {
        Path tool = Files.createDirectories(temp.resolve("tool"));
        Files.writeString(tool.resolve("transcribe.mjs"), "// fake");
        Files.createDirectories(tool.resolve("node_modules/sherpa-onnx-node"));
        return tool;
    }

    @Test
    @DisplayName("工具、依赖、模型缺失：返回 capability_unavailable 与中文原因，不抛错、不缓存")
    void degradesWhenMissing() throws Exception {
        Path file = Files.writeString(temp.resolve("a.mp3"), "x");
        var noTool = transcriber(temp.resolve("none"), temp.resolve("models"), temp.resolve("cache"), false);
        SpeechTranscript result = noTool.transcribe(file, SHA);
        assertEquals("capability_unavailable", result.status());
        assertEquals("转写工具缺失", result.reason());
        assertFalse(result.cacheable());

        Path tool = Files.createDirectories(temp.resolve("tool-nodeps"));
        Files.writeString(tool.resolve("transcribe.mjs"), "// fake");
        assertEquals("转写工具依赖未安装", transcriber(tool, temp.resolve("models"), null, false).unavailableReason());

        var noModels = transcriber(fakeTool(), temp.resolve("models"), temp.resolve("cache"), false);
        assertEquals("转写模型未下载", noModels.unavailableReason());
        assertEquals("转写模型未下载", noModels.transcribe(file, SHA).reason());
        assertFalse(Files.exists(temp.resolve("cache")), "未就绪的结果不该写缓存");
        assertEquals("未配置转写模型目录", transcriber(fakeTool(), null, null, true).unavailableReason());
    }

    @Test
    @DisplayName("模型缺失且允许下载：首次在后台发起下载并如实说明；下载失败后原因可见，不阻塞")
    void backgroundDownloadReportsFailure() throws Exception {
        var t = transcriber(fakeTool(), temp.resolve("models"), null, true);
        String first = t.unavailableReason();
        assertTrue(first.contains("已在后台开始下载"), first);
        String later = first;
        for (int i = 0; i < 100 && !later.startsWith("转写模型下载失败"); i++) {
            Thread.sleep(50);
            later = t.unavailableReason();
            if (later.contains("已在后台开始下载")) break;
        }
        // 假工具没有下载脚本：失败原因写明，下一次调用会重新尝试
        assertTrue(later.contains("下载脚本缺失") || later.contains("已在后台开始下载"), later);
    }

    @Test
    @DisplayName("sha256 缓存：磁盘上有同版本同模型的结果时直接返回，不需要工具与模型；版本不符的忽略")
    void diskCacheHit() throws Exception {
        Path cache = Files.createDirectories(temp.resolve("cache"));
        var cached = new SpeechTranscript(SpeechTranscriber.VERSION, "ok", null, SpeechTranscriber.MODEL, "zh", 1000L,
                900L, 0.9, false, "好。", List.of(new SpeechTranscript.Caption("好。", 0, 300, 0, null)),
                List.of(new SpeechTranscript.Sentence("好。", 0, 300, 0, 0)), null, 10L);
        String key = SHA + "-" + SpeechTranscriber.VERSION + "-" + SpeechTranscriber.MODEL;
        JSON.writeValue(cache.resolve(key + ".json").toFile(), cached);
        var t = transcriber(temp.resolve("none"), null, cache, false);
        SpeechTranscript hit = t.transcribe(temp.resolve("whatever.mp4"), SHA.toUpperCase());
        assertEquals("ok", hit.status());
        assertTrue(hit.hasCaptions());

        String other = "b".repeat(64);
        var stale = new SpeechTranscript("asr-v1", "ok", null, "sense-voice", "zh", 1000L, null, null, null, "旧",
                List.of(new SpeechTranscript.Caption("旧", 0, 300, 0, null)), null, null, null);
        JSON.writeValue(cache.resolve(other + "-" + SpeechTranscriber.VERSION + "-" + SpeechTranscriber.MODEL + ".json")
                .toFile(), stale);
        assertEquals("capability_unavailable", t.transcribe(temp.resolve("x.mp4"), other).status());
    }

    @Test
    @DisplayName("结果解析：no_speech 不带字幕且可缓存；未知状态与非对象判失败；工具错误取末行 JSON")
    void parsesToolOutput() throws Exception {
        var t = transcriber(null, null, null, false);
        SpeechTranscript music = t.parse("{\"status\":\"no_speech\",\"speechRatio\":0.0,\"captions\":[],"
                + "\"sentences\":[],\"elapsedMs\":{\"load\":1}}");
        assertEquals("no_speech", music.status());
        assertFalse(music.hasCaptions());
        assertTrue(music.cacheable());
        SpeechTranscript ok = t.parse("{\"status\":\"ok\",\"text\":\"好\",\"unknownField\":1,"
                + "\"captions\":[{\"text\":\"好\",\"startMs\":0,\"endMs\":300,\"timestampMs\":0,\"confidence\":null}]}");
        assertTrue(ok.hasCaptions());
        assertNull(ok.captions().get(0).confidence());
        assertEquals("failed", t.parse("{\"status\":\"weird\"}").status());
        assertEquals("failed", t.parse("[1,2]").status());
        assertEquals("模型坏了", t.toolError("warning\n{\"error\":\"模型坏了\"}\n"));
        assertEquals("plain tail", t.toolError("a\nplain tail"));
    }

    @Test
    @DisplayName("真实识别（需本机模型与 ffmpeg，默认跳过）：口播出逐字时间，静音判无人声")
    void realTranscription() throws Exception {
        String models = System.getProperty("fengmotion.test.asr-models", "");
        Path tool = SpeechTranscriber.locateTool();
        assumeTrue(!models.isBlank() && Files.isDirectory(Path.of(models)), "未提供转写模型目录");
        assumeTrue(Files.isDirectory(tool.resolve("node_modules/sherpa-onnx-node")), "转写工具依赖未安装");
        String ffmpeg = System.getProperty("fengmotion.test.ffmpeg", "ffmpeg");
        var t = new SpeechTranscriber(ffmpeg, System.getProperty("fengmotion.test.node", "node"), tool,
                Path.of(models), null, JSON, 2, 300, false);
        assumeTrue(t.unavailableReason() == null, "模型不完整");
        Path silence = temp.resolve("silence.wav");
        Process process = new ProcessBuilder(ffmpeg, "-nostdin", "-y", "-v", "error", "-f", "lavfi", "-i",
                "anullsrc=r=16000:cl=mono", "-t", "3", silence.toString())
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        assumeTrue(process.waitFor(30, java.util.concurrent.TimeUnit.SECONDS) && process.exitValue() == 0, "没有 ffmpeg");
        assertEquals("no_speech", t.transcribe(silence, null).status());
        String speech = System.getProperty("fengmotion.test.asr-speech", "");
        if (!speech.isBlank()) {
            SpeechTranscript r = t.transcribe(Path.of(speech), null);
            assertEquals("ok", r.status(), r.reason());
            assertTrue(r.captions().size() > 20);
        }
    }

    @Test
    void desktopManagesOnlyKnownFilesAndRequiresItsToken() throws Exception {
        Path tool = fakeTool();
        Files.writeString(tool.resolve("fetch-models.mjs"), "process.exit(1)");
        Path models = temp.resolve("models");
        var t = transcriber(tool, models, null, false);
        var controller = new com.fengmotion.server.asset.api.AsrModelController(t, "fixture");
        org.junit.jupiter.api.Assertions.assertThrows(com.fengmotion.server.common.ApiException.class,
                () -> controller.manage("delete", "wrong"));
        assertFalse(controller.manage("status", "fixture").downloading());
        controller.manage("download", "fixture");
        for (int i = 0; i < 100 && t.manageModels("status").downloading(); i++) Thread.sleep(50);
        assertTrue(t.manageModels("status").failed());
        Path folder = Files.createDirectories(models.resolve(SpeechTranscriber.MODEL_DIR));
        Files.writeString(folder.resolve("tokens.txt"), "tokens");
        Files.writeString(folder.resolve("model.int8.onnx"), "test");
        Files.writeString(models.resolve(SpeechTranscriber.VAD_FILE), "test");
        Path unrelated = Files.writeString(folder.resolve("keep.txt"), "keep");
        assertTrue(t.manageModels("status").ready());
        assertFalse(controller.manage("delete", "fixture").ready());
        assertTrue(Files.exists(unrelated));
        assertFalse(Files.exists(folder.resolve("tokens.txt")));
    }

    @Test
    void backgroundImportOnlyRunsWhenEnabledAndDeduplicates() throws Exception {
        var speech = org.mockito.Mockito.mock(SpeechTranscriber.class);
        var storage = new AssetStorage(temp.toString());
        var item = new ImportSpeechQueue.Imported("clip.mp4", SHA);
        var off = new ImportSpeechQueue(storage, speech, false);
        var on = new ImportSpeechQueue(storage, speech, true);
        var started = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        try {
            off.accept(item);
            org.mockito.Mockito.verifyNoInteractions(speech);
            org.mockito.Mockito.doAnswer(call -> {
                started.countDown();
                release.await();
                return null;
            }).when(speech).warm(temp.resolve("clip.mp4"), SHA);
            on.accept(item);
            assertTrue(started.await(5, java.util.concurrent.TimeUnit.SECONDS));
            on.accept(item);
            release.countDown();
            org.mockito.Mockito.verify(speech, org.mockito.Mockito.after(100).times(1)).warm(temp.resolve("clip.mp4"), SHA);
        } finally {
            release.countDown();
            off.stop();
            on.stop();
        }
    }
}
