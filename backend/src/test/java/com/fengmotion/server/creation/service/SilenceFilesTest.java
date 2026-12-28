package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.asset.service.SilenceDetector;

class SilenceFilesTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    @TempDir Path temp;

    private static SilenceDetector.Result ok(SilenceDetector.Silence... silences) {
        return new SilenceDetector.Result("ok", null, List.of(silences));
    }

    @Test
    @DisplayName("写 public/analysis/<资产名>.silences.json：kit useSilences 能直接读的格式（毫秒）；内容不变不重写")
    void writesKitFormat() throws Exception {
        String path = SilenceFiles.write(temp, "talk", ok(new SilenceDetector.Silence(1200, 1900)));
        assertEquals("public/analysis/talk.silences.json", path);
        Path file = temp.resolve(path);
        var tree = JSON.readTree(file.toFile());
        assertEquals(SilenceDetector.VERSION, tree.path("version").asText());
        assertEquals(1200, tree.path("silences").get(0).path("startMs").asLong());
        assertEquals(1900, tree.path("silences").get(0).path("endMs").asLong());
        var mtime = Files.getLastModifiedTime(file);
        Thread.sleep(20);
        SilenceFiles.write(temp, "talk", ok(new SilenceDetector.Silence(1200, 1900)));
        assertEquals(mtime, Files.getLastModifiedTime(file));
        /* 没有静音也写空列表：这是有效结论，组件据此不剪 */
        SilenceFiles.write(temp, "quiet-free", ok());
        assertEquals(0, JSON.readTree(temp.resolve("public/analysis/quiet-free.silences.json").toFile()).path("silences").size());
    }

    @Test
    @DisplayName("检测失败不写文件；目标是符号链接时拒绝")
    void failedOrSymlinkNotWritten() throws Exception {
        assertNull(SilenceFiles.write(temp, "a", new SilenceDetector.Result("failed", "x", List.of())));
        assertNull(SilenceFiles.write(temp, "a", null));
        assertFalse(Files.exists(temp.resolve("public/analysis/a.silences.json")));
        Path dir = Files.createDirectories(temp.resolve("public/analysis"));
        Path outside = Files.writeString(temp.resolve("outside.txt"), "keep");
        Files.createSymbolicLink(dir.resolve("b.silences.json"), outside);
        assertThrows(IOException.class, () -> SilenceFiles.write(temp, "b", ok()));
        assertEquals("keep", Files.readString(outside));
    }

    @Test
    @DisplayName("放置进成片的口播：写静音文件，描述里给出 useSilences / useCaptions 用法；仅参考的不写")
    void placeWritesSilencesAndDescribes() throws Exception {
        Path source = Files.write(temp.resolve("src.mp4"), new byte[] {0, 0, 0, 24, 'f', 't', 'y', 'p', 'i', 's', 'o', 'm'});
        var silences = ok(new SilenceDetector.Silence(3000, 3600));
        var visual = new UploadReferences.Pending("00000000-0000-0000-0000-000000000001", "口播 talk.mp4", "mp4",
                "video", "MP4 视频", "visual", 12, UploadReferences.sha256(source), source, null, null, 29000L, null, null, silences);
        Path work = Files.createDirectories(temp.resolve("work"));
        var placed = UploadReferences.place(work, List.of(visual)).get(0);
        assertTrue(Files.isRegularFile(work.resolve("public/analysis/talk.silences.json")));
        String description = UploadReferences.describe(placed);
        assertTrue(description.contains("useSilences('analysis/talk.silences.json')"), description);
        assertTrue(description.contains("1 段"), description);

        var reference = new UploadReferences.Pending("00000000-0000-0000-0000-000000000002", "参考.mp4", "mp4",
                "video", "MP4 视频", "reference", 12, UploadReferences.sha256(source), source, null, null, 29000L, null, null, silences);
        Path work2 = Files.createDirectories(temp.resolve("work-ref"));
        UploadReferences.place(work2, List.of(reference));
        assertFalse(Files.exists(work2.resolve("public/analysis")));
    }
}
