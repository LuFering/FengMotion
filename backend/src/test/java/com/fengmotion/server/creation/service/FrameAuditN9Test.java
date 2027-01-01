package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import javax.imageio.ImageIO;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 试渲染帧像素抽样测量测试（供显式 Bot 审查任务使用）。 */
class FrameAuditN9Test {

    private static void png(Path dir, int frame, boolean bright, boolean centerDot) throws Exception {
        BufferedImage image = new BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(bright ? new Color(200, 120, 60) : Color.BLACK);
        g.fillRect(0, 0, 320, 180);
        if (bright) {
            g.setColor(Color.WHITE);
            g.setStroke(new java.awt.BasicStroke(3));
            g.drawRect(100, 50, 120, 80);
        }
        if (centerDot) {
            g.setColor(Color.WHITE);
            g.fillOval(158, 88, 4, 4);
        }
        g.dispose();
        ImageIO.write(image, "png", dir.resolve(String.format("frame-%05d.png", frame)).toFile());
    }

    @Test
    @DisplayName("连续 1 秒以上几乎全黑（含中间只剩一个小点）判为近黑段，给出秒数")
    void findsLongBlackSpan(@TempDir Path dir) throws Exception {
        for (int s = 0; s < 10; s++) png(dir, s * 30, s < 4 || s > 7, s == 5);
        var frames = FrameAudit.measureAll(dir);
        assertEquals(10, frames.size());
        var black = FrameAudit.longestBlack(frames, 30);
        assertNotNull(black);
        assertEquals(4.0, black.fromSeconds());
        assertEquals(7.0, black.toSeconds());
        assertEquals("第 4–7 秒", black.label());
    }

    @Test
    @DisplayName("只有一帧黑（转场）不算")
    void singleDarkFrameIsTransition(@TempDir Path dir) throws Exception {
        for (int s = 0; s < 6; s++) png(dir, s * 30, s != 3, false);
        assertNull(FrameAudit.longestBlack(FrameAudit.measureAll(dir), 30));
        List<FrameAudit.Frame> none = new ArrayList<>();
        assertNull(FrameAudit.longestBlack(none, 30));
    }

    @Test
    @DisplayName("抽帧含首中尾、不越界、不超过一次截帧上限；短片每秒一帧")
    void sampleBounds() {
        var longFilm = FrameAudit.sample(2700, 30);
        assertTrue(longFilm.size() <= FrameAudit.MAX_FRAMES);
        assertTrue(longFilm.contains(0) && longFilm.contains(1350) && longFilm.contains(2699));
        assertTrue(longFilm.stream().allMatch(f -> f >= 0 && f < 2700));
        assertEquals(1, FrameAudit.batches(longFilm).size());
        var shortFilm = FrameAudit.sample(300, 30);
        for (int f = 0; f < 300; f += 30) assertTrue(shortFilm.contains(f), "缺 " + f);
        assertEquals(List.of(0), FrameAudit.sample(0, 30));
    }

    private static void flat(Path dir, int frame, Color top, Color bottom) throws Exception {
        BufferedImage image = new BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setPaint(new java.awt.GradientPaint(0, 0, top, 0, 180, bottom));
        g.fillRect(0, 0, 320, 180);
        g.dispose();
        ImageIO.write(image, "png", dir.resolve(String.format("frame-%05d.png", frame)).toFile());
    }

    @Test
    @DisplayName("底光提亮过了亮度线但只有渐变没有主体的连续画面判为低细节")
    void brightButEmptyIsEmpty(@TempDir Path dir) throws Exception {
        for (int s = 0; s < 8; s++) {
            if (s >= 3 && s <= 6) flat(dir, s * 30, new Color(70, 40, 110), new Color(20, 10, 40));
            else png(dir, s * 30, true, false);
        }
        var frames = FrameAudit.measureAll(dir);
        var span = FrameAudit.longestBlack(frames, 30);
        assertNotNull(span, frames.toString());
        assertEquals(3.0, span.fromSeconds());
        assertEquals(6.0, span.toSeconds());
        assertTrue(frames.get(4).litRatio() > FrameAudit.LIT_RATIO);
        assertTrue(frames.get(0).detail() > FrameAudit.DETAIL_MIN);
        assertFalse(span.nearBlack());
    }

    @Test
    @DisplayName("等亮度的红绿主体仍有颜色边界，不误判为空镜")
    void equallyBrightColorsStillHaveContent() {
        var image = new BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(new Color(0, 76, 0));
        g.fillRect(0, 0, 320, 180);
        g.setColor(Color.RED);
        g.fillRect(80, 45, 160, 90);
        g.dispose();
        assertFalse(FrameAudit.measure(0, image).dark());
    }

    @Test
    @DisplayName("缺帧不能算完整")
    void incompleteSamplesAreNotComplete() {
        var frame = new FrameAudit.Frame(0, 1.0, 1.0);
        assertFalse(FrameAudit.complete(List.of(frame), List.of(0, 30)));
        assertFalse(FrameAudit.complete(List.of(), List.of()));
        assertTrue(FrameAudit.complete(List.of(frame), List.of(0)));
    }
}
