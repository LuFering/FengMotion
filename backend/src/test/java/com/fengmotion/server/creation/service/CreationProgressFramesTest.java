package com.fengmotion.server.creation.service;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Instant;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class CreationProgressFramesTest {
    @TempDir Path dir;

    @AfterEach void cleanup() {
        for (String id : new String[] {"r-none", "r-new", "r-link", "r-names", "r-end", "r-scale", "r-keep", "r-skill", "r-skill-link"}) CreationProgressFrames.clear(id);
    }

    private static void png(Path file, int width, int height, long modifiedMillis) throws Exception {
        Files.createDirectories(file.getParent());
        ImageIO.write(new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB), "png", file.toFile());
        Files.setLastModifiedTime(file, FileTime.fromMillis(modifiedMillis));
    }

    @Test void contactSheetLeadsThePassAndNewPassTakesOver() throws Exception {
        CreationProgressFrames.register("r-new", dir);
        png(dir.resolve("qa/passes/01/frame-00000.jpg"), 64, 36, 1000);
        Path sheet = dir.resolve("qa/passes/01/contact-sheet.jpg");
        ImageIO.write(new BufferedImage(960, 540, BufferedImage.TYPE_INT_RGB), "jpeg", sheet.toFile());
        Files.setLastModifiedTime(sheet, FileTime.fromMillis(1000));
        var frame = CreationProgressFrames.latest("r-new").orElseThrow();
        assertEquals("contact-sheet.jpg", frame.meta().frame());
        assertEquals("自检联系表", frame.meta().label());
        assertEquals(640, ImageIO.read(new ByteArrayInputStream(frame.png())).getWidth());
        png(dir.resolve("qa/passes/02/frame-00002.jpg"), 64, 36, 2000);
        assertEquals(2, CreationProgressFrames.meta("r-new").orElseThrow().pass());
    }

    @Test void noFrameUntilAgentWritesOne() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-none", ws);
        assertTrue(CreationProgressFrames.latest("r-none").isEmpty());
        Files.createDirectories(ws.resolve("qa/passes/01"));
        assertTrue(CreationProgressFrames.latest("r-none").isEmpty());
        assertTrue(CreationProgressFrames.latest("never-registered").isEmpty());
        assertTrue(CreationProgressFrames.latest(null).isEmpty());
    }

    @Test void newestFrameWinsAndPreexistingFramesAreIgnored() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        long t = Instant.now().toEpochMilli() - 60_000;
        png(ws.resolve("qa/passes/01/frame-00000.png"), 64, 36, t); // 旧轮次留下的
        CreationProgressFrames.register("r-new", ws);
        assertTrue(CreationProgressFrames.latest("r-new").isEmpty());
        png(ws.resolve("qa/passes/02/frame-00010.png"), 64, 36, t + 1_000);
        png(ws.resolve("qa/passes/02/frame-00075.png"), 64, 36, t + 2_000);
        var meta = CreationProgressFrames.meta("r-new").orElseThrow();
        assertEquals(2, meta.pass());
        assertEquals("frame-00075.png", meta.frame());
        String first = meta.etag();
        assertEquals(first, CreationProgressFrames.meta("r-new").orElseThrow().etag(), "内容不变 ETag 不变");
        png(ws.resolve("qa/passes/03/frame-00000.png"), 64, 36, t + 3_000);
        var next = CreationProgressFrames.meta("r-new").orElseThrow();
        assertEquals(3, next.pass());
        assertNotEquals(first, next.etag());
    }

    @Test void frameNeverGoesBackWhenNewestIsBeingRewritten() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-new", ws);
        long t = Instant.now().toEpochMilli() - 60_000;
        png(ws.resolve("qa/passes/02/frame-00000.png"), 64, 36, t);
        Path third = ws.resolve("qa/passes/03/frame-00000.png");
        png(third, 64, 36, t + 5_000);
        assertEquals(3, CreationProgressFrames.meta("r-new").orElseThrow().pass());
        Files.write(third, new byte[0]); // Agent 正在重写这一张
        assertEquals(3, CreationProgressFrames.meta("r-new").orElseThrow().pass(), "不退回第 2 轮");
        Files.delete(third);
        assertEquals(3, CreationProgressFrames.meta("r-new").orElseThrow().pass(), "被删也保留已显示的最新一帧");
    }

    @Test void symlinksOutsideWorkspaceAreNeverRead() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        Path outside = dir.resolve("outside");
        png(outside.resolve("frame-00001.png"), 64, 36, Instant.now().toEpochMilli());
        CreationProgressFrames.register("r-link", ws);
        Files.createDirectories(ws.resolve("qa/passes/01"));
        Files.createSymbolicLink(ws.resolve("qa/passes/01/frame-00002.png"), outside.resolve("frame-00001.png"));
        Files.createSymbolicLink(ws.resolve("qa/passes/02"), outside);
        assertTrue(CreationProgressFrames.latest("r-link").isEmpty(), "文件链接与目录链接都不跟随");

        Path ws2 = Files.createDirectories(dir.resolve("ws2"));
        Files.createDirectories(ws2.resolve("qa"));
        Files.createSymbolicLink(ws2.resolve("qa/passes"), outside.getParent());
        CreationProgressFrames.register("r-link", ws2);
        assertTrue(CreationProgressFrames.latest("r-link").isEmpty(), "passes 本身是链接也不读");
    }

    @Test void onlyFramePngsUnderNumberedPassesCount() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-names", ws);
        long t = Instant.now().toEpochMilli();
        png(ws.resolve("qa/passes/latest/frame-00001.png"), 64, 36, t);
        png(ws.resolve("qa/passes/01/thumb.png"), 64, 36, t);
        png(ws.resolve("qa/passes/01/frame-1.png.bak"), 64, 36, t);
        png(ws.resolve("qa/frame-00001.png"), 64, 36, t);
        png(ws.resolve("src/frame-00001.png"), 64, 36, t);
        assertTrue(CreationProgressFrames.latest("r-names").isEmpty());
        Files.createDirectories(ws.resolve("qa/passes/04"));
        Files.writeString(ws.resolve("qa/passes/04/frame-00009.png"), "not a png");
        assertTrue(CreationProgressFrames.latest("r-names").isEmpty(), "读不出的半张图不下发");
    }

    @Test void endedJobHasNoFrameEvenIfWorkspaceRemains() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-end", ws);
        png(ws.resolve("qa/passes/01/frame-00000.png"), 64, 36, Instant.now().toEpochMilli());
        assertTrue(CreationProgressFrames.latest("r-end").isPresent());
        CreationProgressFrames.clear("r-end");
        assertTrue(CreationProgressFrames.latest("r-end").isEmpty());
    }

    @Test void lastFrameSurvivesWorkspaceCleanupUntilJobEnds() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-keep", ws);
        Path frame = ws.resolve("qa/passes/01/frame-00000.png");
        png(frame, 64, 36, Instant.now().toEpochMilli());
        CreationProgressFrames.release("r-keep");
        Files.delete(frame);
        assertEquals("frame-00000.png", CreationProgressFrames.meta("r-keep").orElseThrow().frame(), "渲染阶段仍显示 Agent 最后一帧");
        CreationProgressFrames.clear("r-keep");
        assertTrue(CreationProgressFrames.latest("r-keep").isEmpty());
    }

    @Test void wideFramesAreScaledTo640() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws"));
        CreationProgressFrames.register("r-scale", ws);
        png(ws.resolve("qa/passes/01/frame-00000.png"), 1920, 1080, Instant.now().toEpochMilli());
        var image = ImageIO.read(new ByteArrayInputStream(CreationProgressFrames.latest("r-scale").orElseThrow().png()));
        assertEquals(640, image.getWidth());
        assertEquals(360, image.getHeight());
    }

    @Test void discoversExternalSkillVisualsAndGalleryByKey() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws-skill"));
        long t = Instant.now().toEpochMilli() - 60_000;
        png(ws.resolve("sketches/old.png"), 64, 36, t); // 登记前已有，不计入本轮
        CreationProgressFrames.register("r-skill", ws);
        assertTrue(CreationProgressFrames.latest("r-skill").isEmpty());

        png(ws.resolve("character-sheet.png"), 128, 72, t + 1_000);
        png(ws.resolve("sketches/01.png"), 128, 72, t + 2_000);
        png(ws.resolve("mv/preview.png"), 128, 72, t + 3_000);
        png(ws.resolve("styles/a-rain-glass.png"), 128, 72, t + 4_000);
        png(ws.resolve("qa/char/profile.png"), 128, 72, t + 5_000);

        var latest = CreationProgressFrames.meta("r-skill").orElseThrow();
        assertEquals("profile.png", latest.frame());
        assertEquals("角色自检 · profile", latest.label());

        var recent = CreationProgressFrames.recent("r-skill");
        assertEquals(5, recent.size());
        assertEquals("角色自检 · profile", recent.get(0).label());
        assertEquals("风格样图 · a-rain-glass", recent.get(1).label());
        assertEquals("场景画面 · preview", recent.get(2).label());
        assertEquals("画面样图 01", recent.get(3).label());
        assertEquals("角色设定表", recent.get(4).label());

        // 按安全 key 可取到任意一张历史过程图，非法路径 key 被拒绝
        assertTrue(CreationProgressFrames.frame("r-skill", recent.get(4).key()).isPresent());
        assertTrue(CreationProgressFrames.frame("r-skill", "../character-sheet.png").isEmpty());

        // release 后画廊仍存活直至 clear
        CreationProgressFrames.release("r-skill");
        Files.delete(ws.resolve("character-sheet.png"));
        assertEquals(5, CreationProgressFrames.recent("r-skill").size());
        assertTrue(CreationProgressFrames.frame("r-skill", recent.get(4).key()).isPresent());
    }

    @Test void externalSkillSymlinksAreIgnored() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws-slink"));
        Path outside = dir.resolve("outside-slink");
        png(outside.resolve("01.png"), 64, 36, Instant.now().toEpochMilli());
        CreationProgressFrames.register("r-skill-link", ws);
        Files.createDirectories(ws.resolve("sketches"));
        Files.createSymbolicLink(ws.resolve("sketches/01.png"), outside.resolve("01.png"));
        Files.createSymbolicLink(ws.resolve("character-sheet.png"), outside.resolve("01.png"));
        assertTrue(CreationProgressFrames.latest("r-skill-link").isEmpty());
    }

    @Test void discoversQaRootImagesAndPublicVisualDirsAndRejectsSymlinks() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws-extra"));
        Path outside = dir.resolve("outside-extra");
        png(outside.resolve("leak.png"), 64, 36, Instant.now().toEpochMilli());
        CreationProgressFrames.register("r-extra", ws);

        long now = Instant.now().toEpochMilli();
        png(ws.resolve("qa/world.jpg"), 128, 72, now + 1_000);
        png(ws.resolve("public/art/land0.webp"), 128, 72, now + 2_000);
        Files.createSymbolicLink(ws.resolve("qa/leak.jpg"), outside.resolve("leak.png"));
        Files.createSymbolicLink(ws.resolve("public/art/leak.png"), outside.resolve("leak.png"));

        var snap = CreationProgressFrames.snapshot("r-extra");
        assertNotNull(snap.latest());
        var labels = snap.recent().stream().map(CreationProgressFrames.Meta::label).toList();
        assertTrue(labels.contains("过程自检 · world"), "应发现 qa/ 根目录过程图：" + labels);
        assertTrue(labels.contains("视觉素材 · land0"), "应发现 public/art 过程素材图：" + labels);
        assertFalse(labels.stream().anyMatch(l -> l != null && l.contains("leak")), "软链文件必须被忽略：" + labels);
    }

    @Test void hugeFramesDirectoryCapsStatAndStillFindsNewestTailFrameInSingleSnapshot() throws Exception {
        Path ws = Files.createDirectories(dir.resolve("ws-frames"));
        CreationProgressFrames.register("r-frames-cap", ws);
        long base = Instant.now().toEpochMilli() - 10_000;
        Path framesDir = Files.createDirectories(ws.resolve("frames"));
        byte[] tinyPng;
        {
            var baos = new java.io.ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(16, 9, BufferedImage.TYPE_INT_RGB), "png", baos);
            tinyPng = baos.toByteArray();
        }
        // 写入 80 张编号帧（超过 MAX_FLAT_DIR_STAT=32），验证自然数字倒序能准确命中尾部最新帧 000080.png
        for (int i = 1; i <= 80; i++) {
            Path f = framesDir.resolve(String.format("%06d.png", i));
            Files.write(f, tinyPng);
            Files.setLastModifiedTime(f, FileTime.fromMillis(base + i * 10L));
        }
        try {
            var snap = CreationProgressFrames.snapshot("r-frames-cap");
            assertNotNull(snap.latest());
            assertEquals("000080.png", snap.latest().frame());
            assertEquals(CreationProgressFrames.MAX_GALLERY, snap.recent().size());
            assertEquals("000080.png", snap.recent().get(0).frame());
        } finally {
            CreationProgressFrames.clear("r-frames-cap");
        }
    }
}
