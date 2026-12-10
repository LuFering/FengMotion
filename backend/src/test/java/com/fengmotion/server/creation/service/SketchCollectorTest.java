package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SketchCollectorTest {

    @TempDir
    Path root;

    private static byte[] fakePng(int totalBytes) {
        byte[] out = new byte[Math.max(totalBytes, 16)];
        byte[] sig = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
        System.arraycopy(sig, 0, out, 0, sig.length);
        return out;
    }

    private static byte[] fakeJpeg(int totalBytes) {
        byte[] out = new byte[Math.max(totalBytes, 16)];
        out[0] = (byte) 0xFF;
        out[1] = (byte) 0xD8;
        out[2] = (byte) 0xFF;
        out[3] = (byte) 0xE0;
        return out;
    }

    @Test
    void collectsLargeStoryboardPngAbove8MbAndReadsBack() throws Exception {
        // 实测 26 格分镜总览图可达 8.08 MB 以上，旧 8 MB 上限会静默丢图
        byte[] nineMbPng = fakePng(9 * 1024 * 1024);
        Files.write(root.resolve("storyboard.png"), nineMbPng);

        var sketches = SketchCollector.collect(root, root, "req-large-board", 0L);
        assertEquals(1, sketches.size());
        assertEquals("storyboard", sketches.get(0).id());

        var img = SketchCollector.readImage(root, "req-large-board", "storyboard").orElseThrow();
        assertEquals("image/png", img.mediaType());
        assertEquals(nineMbPng.length, img.bytes().length);
    }

    @Test
    void collectsJpegPreviewAndFallsBackToSketchesWhenRootOversized() throws Exception {
        // 1. 仅有 storyboard-preview.jpg 时直接收为 image/jpeg
        Files.write(root.resolve("storyboard-preview.jpg"), fakeJpeg(2048));
        var jpgOnly = SketchCollector.collect(root, root, "req-jpg", 0L);
        assertEquals(1, jpgOnly.size());
        assertEquals("storyboard-preview", jpgOnly.get(0).id());
        var jpgData = SketchCollector.readImage(root, "req-jpg", "storyboard-preview").orElseThrow();
        assertEquals("image/jpeg", jpgData.mediaType());

        // 2. 根目录 storyboard.png 损坏无法复制时，自动回退收集 sketches/*.png，绝不返回空数组
        Files.delete(root.resolve("storyboard-preview.jpg"));
        Files.writeString(root.resolve("storyboard.png"), "not-a-valid-png-header-at-all");
        Files.createDirectories(root.resolve("sketches"));
        Files.write(root.resolve("sketches/01.png"), fakePng(1024));
        Files.write(root.resolve("sketches/02.png"), fakePng(1024));

        var fallback = SketchCollector.collect(root, root, "req-fallback", 0L);
        assertEquals(2, fallback.size());
        assertEquals("01", fallback.get(0).id());
        assertEquals("02", fallback.get(1).id());
    }

    @Test
    void projectPreviewImageAllowsSafeBitmapsAndBlocksTraversalOrCode() throws Exception {
        Files.write(root.resolve("storyboard-preview.jpg"), fakeJpeg(512));
        Files.createDirectories(root.resolve("sketches"));
        Files.write(root.resolve("sketches/01.png"), fakePng(512));
        Files.createDirectories(root.resolve(".fengmotion"));
        Files.write(root.resolve(".fengmotion/secret.png"), fakePng(512));
        Files.writeString(root.resolve("kit.js"), "console.log(1)");

        var okJpg = SketchCollector.readProjectPreviewImage(root, "storyboard-preview.jpg");
        assertTrue(okJpg.isPresent());
        assertEquals("image/jpeg", okJpg.get().mediaType());

        var okPng = SketchCollector.readProjectPreviewImage(root, "./sketches/01.png");
        assertTrue(okPng.isPresent());
        assertEquals("image/png", okPng.get().mediaType());

        assertTrue(SketchCollector.readProjectPreviewImage(root, "../outside.png").isEmpty());
        assertTrue(SketchCollector.readProjectPreviewImage(root, ".fengmotion/secret.png").isEmpty());
        assertTrue(SketchCollector.readProjectPreviewImage(root, "kit.js").isEmpty());
        assertTrue(SketchCollector.readProjectPreviewImage(root, "/etc/passwd").isEmpty());
    }
}
