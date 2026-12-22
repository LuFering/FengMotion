package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.asset.domain.SpeechTranscript;
import com.fengmotion.server.asset.service.SpeechTranscriber;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.upload.service.UploadService;

/** 字幕文件：SRT 解析/写出、用户自带 SRT 进工程、转写结果写进 public/captions、资源清单口径。 */
class CaptionFilesTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir Path temp;

    private static final String SRT = "﻿1\r\n00:00:00,066 --> 00:00:01,950\r\n<i>可能很多朋友觉得</i>\r\n\r\n"
            + "2\r\n00:00:02.0 --> 00:00:04,500\r\n{\\an8}我干了这么多年\r\n博主的工作\r\n\r\n"
            + "3\r\n00:00:05,000 --> 00:00:05,000\r\n零时长丢弃\r\n\r\n"
            + "4\r\n00:00:06,000 --> 00:00:07,000\r\n\r\n";

    @Test
    @DisplayName("SRT 解析：BOM/CRLF/点号毫秒/一位小数、去标签与样式码、多行合并、零时长与空文本丢弃")
    void parsesSrt() {
        var captions = CaptionFiles.parseSrt(SRT.getBytes(StandardCharsets.UTF_8));
        assertEquals(2, captions.size());
        assertEquals(new SpeechTranscript.Caption("可能很多朋友觉得", 66, 1950, 66, 1.0), captions.get(0));
        assertEquals("我干了这么多年\n博主的工作", captions.get(1).text());
        assertEquals(2000, captions.get(1).startMs());
        assertEquals(4500, captions.get(1).endMs());
    }

    @Test
    @DisplayName("SRT 解析：非 UTF-8 与没有有效条目都拒绝")
    void rejectsBadSrt() {
        assertThrows(IllegalArgumentException.class,
                () -> CaptionFiles.parseSrt(new byte[] {(byte) 0xC4, (byte) 0xE3, 0x0A}));
        assertThrows(IllegalArgumentException.class,
                () -> CaptionFiles.parseSrt("只是普通文本\n".getBytes(StandardCharsets.UTF_8)));
    }

    @Test
    @DisplayName("SRT 写出：一句一条、时间格式 HH:MM:SS,mmm，写出后能被同一解析器读回")
    void writesSrtRoundTrip() {
        var sentences = List.of(new SpeechTranscript.Sentence("可能很多朋友呢觉得，", 66, 1950, 0, 8),
                new SpeechTranscript.Sentence("后面一句。", 3_723_004, 3_725_000, 9, 12),
                new SpeechTranscript.Sentence(" ", 4_000_000, 4_000_500, 13, 13));
        String srt = CaptionFiles.toSrt(sentences);
        assertTrue(srt.startsWith("1\n00:00:00,066 --> 00:00:01,950\n可能很多朋友呢觉得，\n\n2\n01:02:03,004 --> "), srt);
        assertFalse(srt.contains("\n3\n"), srt);
        var back = CaptionFiles.parseSrt(srt.getBytes(StandardCharsets.UTF_8));
        assertEquals(2, back.size());
        assertEquals(3_723_004, back.get(1).startMs());
    }

    private static SpeechTranscript asr() {
        var captions = List.of(new SpeechTranscript.Caption("可", 66, 146, 66, null),
                new SpeechTranscript.Caption("能。", 146, 400, 146, null));
        return new SpeechTranscript(SpeechTranscriber.VERSION, "ok", null, "fire-red", "zh", 29000L, 28400L, 0.983, false, "可能。",
                captions, List.of(new SpeechTranscript.Sentence("可能。", 66, 400, 0, 1)), null, 7000L);
    }

    @Test
    @DisplayName("转写结果写进 public/captions/<资产名>.json 与 .srt：JSON 是 Caption[]（confidence 保留 null），内容相同不重写")
    void writesProjectFiles() throws Exception {
        Path work = Files.createDirectories(temp.resolve("work"));
        var written = CaptionFiles.write(work, "talk", asr());
        assertEquals("public/captions/talk.json", written.jsonPath());
        assertEquals("public/captions/talk.srt", written.srtPath());
        JsonNode json = JSON.readTree(work.resolve(written.jsonPath()).toFile());
        assertTrue(json.isArray());
        assertEquals(2, json.size());
        for (String field : List.of("text", "startMs", "endMs", "timestampMs", "confidence")) {
            assertTrue(json.get(0).has(field), field);
        }
        assertTrue(json.get(0).get("confidence").isNull());
        assertTrue(Files.readString(work.resolve(written.srtPath())).contains("00:00:00,066 --> 00:00:00,400\n可能。"));
        long modified = Files.getLastModifiedTime(work.resolve(written.jsonPath())).toMillis();
        Thread.sleep(20);
        CaptionFiles.write(work, "talk", asr());
        assertEquals(modified, Files.getLastModifiedTime(work.resolve(written.jsonPath())).toMillis());
        assertNull(CaptionFiles.write(work, "none", SpeechTranscript.unavailable(SpeechTranscriber.VERSION, "no_speech", null)));
        assertFalse(Files.exists(work.resolve("public/captions/none.json")));
    }

    @Test
    @DisplayName("资源清单：有字幕时给全文、句子表、两个文件与 staticFile 读法；无人声与不可用如实写明")
    void describesForAgent() {
        var files = new CaptionFiles.Written("public/captions/talk.json", "public/captions/talk.srt");
        String text = SpeechBrief.describe(asr(), files, "video");
        assertTrue(text.contains("不要自己编时间戳"), text);
        assertTrue(text.contains("全文：可能。"), text);
        assertTrue(text.contains("staticFile('captions/talk.json')"), text);
        assertTrue(text.contains("public/captions/talk.srt"), text);
        assertTrue(text.contains("0.07–0.40「可能。」"), text);
        assertTrue(text.contains("标点是按停顿推断的"), text);
        String videoSilent = SpeechBrief.describe(SpeechTranscript.unavailable(SpeechTranscriber.VERSION, "no_speech", null), null, "video");
        assertTrue(videoSilent.contains("基本没有人声") && videoSilent.contains("没有写字幕文件"), videoSilent);
        String music = SpeechBrief.describe(SpeechTranscript.unavailable(SpeechTranscriber.VERSION, "no_speech", null), null, "audio");
        assertTrue(music.contains("不代表这是纯音乐") && music.contains(".lrc/.srt"), music);
        String missing = SpeechBrief.describe(SpeechTranscript.unavailable(SpeechTranscriber.VERSION, "capability_unavailable",
                "转写模型未下载"), null, "video");
        assertTrue(missing.contains("转写不可用：转写模型未下载"), missing);
        var summary = SpeechBrief.summary(asr(), files);
        assertEquals("asr", summary.source());
        assertEquals("public/captions/talk.srt", summary.srtPath());
    }

    @Test
    @DisplayName("LRC 解析与 nativePage 同步：支持多时间戳、同时间戳双语合并、增强逐字时间与根目录 lyrics.srt")
    void parsesLrcAndMirrorsRootLyricsForNativePage() throws Exception {
        String lrc = """
                [ti:Call You Tonight]
                [ar:Whitney Houston]
                [00:05.50][00:25.00]I wanna call you tonight
                [00:05.50]今晚我想打给你
                [00:10.25]<00:10.25>Under <00:10.80>the <00:11.10>neon <00:11.70>lights
                """;
        var parsed = CaptionFiles.parseLrc(lrc.getBytes(StandardCharsets.UTF_8));
        assertEquals(3, parsed.captions().size());
        assertEquals(5500, parsed.captions().get(0).startMs());
        assertEquals("I wanna call you tonight\n今晚我想打给你", parsed.captions().get(0).text());
        assertEquals(10250, parsed.captions().get(1).startMs());
        assertEquals("Under the neon lights", parsed.captions().get(1).text());
        assertEquals(25000, parsed.captions().get(2).startMs());
        assertTrue(parsed.hasWordTimings());
        assertEquals(4, parsed.wordLines().get(1).chars().size());
        assertEquals(10.8, parsed.wordLines().get(1).chars().get(1).t0(), 0.001);

        Path uploadRoot = Files.createDirectories(temp.resolve("lrc-uploads"));
        UploadService uploads = new UploadService(uploadRoot.toString());
        var stored = uploads.store(new org.springframework.mock.web.MockMultipartFile(
                "file", "call-you-tonight.lrc", "application/octet-stream", lrc.getBytes(StandardCharsets.UTF_8)));
        assertTrue(uploads.resolve(stored.id()).getFileName().toString().endsWith(".lrc"));

        var refs = new UploadReferences(uploads, null);
        ObjectNode node = JSON.createObjectNode().put("kind", "upload").put("fileId", stored.id()).put("name", "call-you-tonight.lrc");
        var pending = refs.resolve(node);
        assertEquals("subtitle", pending.kind());
        assertEquals("information", pending.purpose());

        Path work = Files.createDirectories(temp.resolve("lrc-work"));
        var placed = UploadReferences.place(work, List.of(pending), true);
        assertEquals(1, placed.size());
        assertTrue(Files.isRegularFile(work.resolve("lyrics.srt")));
        assertTrue(Files.isRegularFile(work.resolve("lyrics-words.json")));
        assertTrue(Files.readString(work.resolve("lyrics.srt")).contains("I wanna call you tonight"));
        String desc = UploadReferences.describe(placed.get(0), true);
        assertTrue(desc.contains("lyrics.srt") && desc.contains("lyrics-words.json"), desc);
        assertFalse(desc.contains("useVideoConfig"), "原生网页技能不应注入 Remotion useVideoConfig().fps：" + desc);
        assertFalse(desc.contains("@remotion/captions"), "原生网页技能不应注入 @remotion/captions：" + desc);
        assertFalse(desc.contains("staticFile("), "原生网页技能不应注入 staticFile()：" + desc);
        assertFalse(desc.contains("句子（秒）"), "原生技能只交代歌词文件在哪，不在提示词里贴歌词全文：" + desc);
        assertTrue(desc.contains("以它为准"), "用户自己给的歌词时间轴仍以用户为准：" + desc);
    }

    @Test
    @DisplayName("用户上传 .srt：不跑模型，原文件作资料，解析结果写进 public/captions；坏文件 400")
    void userSrtUpload() throws Exception {
        Path uploadRoot = Files.createDirectories(temp.resolve("uploads"));
        var references = new UploadReferences(new UploadService(uploadRoot.toString()), null);
        String id = UUID.randomUUID().toString();
        Files.write(uploadRoot.resolve(id + ".srt"), SRT.getBytes(StandardCharsets.UTF_8));
        ObjectNode ref = JSON.createObjectNode().put("kind", "upload").put("fileId", id).put("name", "talk subs.srt")
                .put("purpose", "visual");
        var pending = references.resolve(ref);
        assertEquals("subtitle", pending.kind());
        assertEquals("information", pending.purpose());
        assertEquals(UploadReferences.USER_SRT_MODEL, pending.speech().model());
        Path work = Files.createDirectories(temp.resolve("work-srt"));
        var placed = UploadReferences.place(work, List.of(pending)).get(0);
        assertTrue(placed.relativePath().startsWith("reference-uploads/"), placed.relativePath());
        assertEquals("public/captions/talk-subs.json", placed.captions().jsonPath());
        assertEquals(2, JSON.readTree(work.resolve("public/captions/talk-subs.json").toFile()).size());
        String description = UploadReferences.describe(placed);
        assertTrue(description.contains("用户上传的 SRT"), description);
        assertTrue(description.contains("public/captions/talk-subs.json"), description);
        assertTrue(description.contains("public/captions/talk-subs.srt"), description);
        assertTrue(description.contains("仅作内容与时间参考"), description);
        assertFalse(description.contains("staticFile("), description);
        assertFalse(description.contains("@remotion/captions"), description);
        assertEquals("user-srt", UploadReferences.resolved(placed).speech().source());

        String bad = UUID.randomUUID().toString();
        Files.write(uploadRoot.resolve(bad + ".srt"), "没有时间轴".getBytes(StandardCharsets.UTF_8));
        var failure = assertThrows(ApiException.class, () -> references.resolve(
                JSON.createObjectNode().put("kind", "upload").put("fileId", bad).put("name", "bad.srt")));
        assertTrue(failure.getMessage().contains("无法解析"), failure.getMessage());
    }

    @Test
    @DisplayName("进成片的视频有转写字幕时，字幕按放进工程的文件名写进 public/captions；仅参考的不写")
    void filmUploadWritesCaptions() throws Exception {
        Path source = Files.write(temp.resolve("src.mp4"), new byte[] {0, 0, 0, 24, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'});
        var visual = new UploadReferences.Pending("00000000-0000-0000-0000-000000000001", "口播 talk.mp4", "mp4",
                "video", "MP4 视频", "visual", 12, UploadReferences.sha256(source), source, null, null, 29000L, null, asr());
        Path work = Files.createDirectories(temp.resolve("work-film"));
        var placed = UploadReferences.place(work, List.of(visual)).get(0);
        assertEquals("public/uploads/talk.mp4", placed.relativePath());
        assertEquals("public/captions/talk.json", placed.captions().jsonPath());
        var reference = new UploadReferences.Pending("00000000-0000-0000-0000-000000000002", "参考.mp4", "mp4",
                "video", "MP4 视频", "reference", 12, UploadReferences.sha256(source), source, null, null, 29000L, null, asr());
        Path work2 = Files.createDirectories(temp.resolve("work-ref"));
        assertNull(UploadReferences.place(work2, List.of(reference)).get(0).captions());
        assertFalse(Files.exists(work2.resolve("public/captions")));
    }
}
