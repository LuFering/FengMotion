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

/** 第九轮 N-SK-FLOW：RC8 出片前按秒试渲染找长段近黑，结果并进需求核对。 */
class FrameAuditN9Test {

    private static void png(Path dir, int frame, boolean bright, boolean centerDot) throws Exception {
        BufferedImage image = new BufferedImage(320, 180, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(bright ? new Color(200, 120, 60) : Color.BLACK);
        g.fillRect(0, 0, 320, 180);
        if (bright) {
            /* 有内容的画面：一个线框图形（P 轮起纯色铺满也算空镜） */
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
    @DisplayName("RC8：连续 1 秒以上几乎全黑（含中间只剩一个小点）判为近黑段，给出秒数")
    void findsLongBlackSpan(@TempDir Path dir) throws Exception {
        for (int s = 0; s < 10; s++) png(dir, s * 30, s < 4 || s > 7, s == 5);
        var frames = FrameAudit.measureAll(dir);
        assertEquals(10, frames.size());
        var black = FrameAudit.longestBlack(frames, 30);
        assertNotNull(black);
        assertEquals(4.0, black.fromSeconds());
        assertEquals(7.0, black.toSeconds());
        assertEquals("第 4–7 秒", black.label());
        var check = FrameAudit.check(black, true);
        assertEquals(RequirementChecks.MISSING, check.status());
        assertTrue(check.detail().contains("仍有疑点"));
    }

    @Test
    @DisplayName("RC8：只有一帧黑（转场）不算；全亮通过")
    void singleDarkFrameIsTransition(@TempDir Path dir) throws Exception {
        for (int s = 0; s < 6; s++) png(dir, s * 30, s != 3, false);
        assertNull(FrameAudit.longestBlack(FrameAudit.measureAll(dir), 30));
        assertEquals(RequirementChecks.PASSED, FrameAudit.check(null, false).status());
    }

    @Test
    @DisplayName("RC8：抽帧含首中尾、不越界、不超过一次截帧上限；短片每秒一帧")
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

    @Test
    @DisplayName("RC8：用户要黑场时不查；画面检查项并进已有核对结果")
    void allowsBlackAndAppend() {
        assertTrue(FrameAudit.allowsBlack(List.of("结尾淡出到黑")));
        assertFalse(FrameAudit.allowsBlack(List.of("做一个 15 秒的竖屏宣传片")));
        var base = RequirementChecks.verify(new RequirementChecks.Requirements(List.of(
                new RequirementChecks.Item(RequirementChecks.DURATION, "时长 30 秒", "30", true))), "",
                new RequirementChecks.Meta(900, 1080, 1920, 30));
        var merged = RequirementChecks.append(base, FrameAudit.check(new FrameAudit.BlackSpan(70, 86), false));
        assertEquals(2, merged.total());
        assertEquals(1, merged.passed());
        assertEquals(List.of("画面黑屏与空镜抽样检查"), merged.missing());
        assertEquals(1, RequirementChecks.append(null, FrameAudit.check(null, false)).passed());
        List<FrameAudit.Frame> none = new ArrayList<>();
        assertNull(FrameAudit.longestBlack(none, 30));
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
    @DisplayName("P 轮：底光提亮过了亮度线、但只有渐变没有主体的连续画面算空镜；一条细线框就算有内容")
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
        assertTrue(frames.get(4).litRatio() > FrameAudit.LIT_RATIO, "这几帧亮度过线，只是没有内容");
        assertTrue(frames.get(0).detail() > FrameAudit.DETAIL_MIN, "线框帧有内容");
        assertFalse(span.nearBlack());
        assertEquals(RequirementChecks.UNVERIFIABLE, FrameAudit.check(span, true).status(), "低细节也可能是有意留白");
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
    @DisplayName("高清横竖屏与 4K 的细线框不因亮面积小或块均值稀释而误判")
    void thinOutlinesSurviveResolutionAndLumaChanges() {
        for (int[] size : List.of(new int[] {1920, 1080}, new int[] {1080, 1920}, new int[] {3840, 2160})) {
            for (Color color : List.of(Color.WHITE, new Color(0, 200, 255))) {
                var image = new BufferedImage(size[0], size[1], BufferedImage.TYPE_INT_RGB);
                var g = image.createGraphics();
                g.setColor(color);
                g.setStroke(new java.awt.BasicStroke(3));
                int side = Math.min(size[0], size[1]) / 3;
                g.drawRect((size[0] - side) / 2, (size[1] - side) / 2, side, side);
                g.dispose();
                assertFalse(FrameAudit.measure(0, image).dark(), size[0] + "x" + size[1] + " " + color);
            }
        }
    }

    @Test
    @DisplayName("奇偶位置的单像素线均可见，不因隔列取样消失")
    void onePixelLinesAreNotSkipped() {
        for (int x : List.of(650, 651)) {
            var image = new BufferedImage(1280, 720, BufferedImage.TYPE_INT_RGB);
            var g = image.createGraphics();
            g.setColor(new Color(70, 40, 110));
            g.fillRect(0, 0, 1280, 720);
            g.setColor(Color.WHITE);
            g.drawLine(x, 0, x, 719);
            g.dispose();
            assertFalse(FrameAudit.measure(0, image).dark(), "x=" + x);
        }
    }

    @Test
    @DisplayName("纯色、平滑渐变与透明隐藏图形仍需确认，微小图不会越界")
    void emptyAndTransparentFramesStaySuspicious() {
        for (int[] size : List.of(new int[] {1, 1}, new int[] {17, 9}, new int[] {1920, 1080})) {
            var image = new BufferedImage(size[0], size[1], BufferedImage.TYPE_INT_ARGB);
            var g = image.createGraphics();
            g.setColor(Color.ORANGE);
            g.fillRect(0, 0, size[0], size[1]);
            g.dispose();
            assertTrue(FrameAudit.measure(0, image).dark());
        }
        var transparent = new BufferedImage(320, 180, BufferedImage.TYPE_INT_ARGB);
        for (int y = 30; y < 150; y++) for (int x = 30; x < 290; x++) transparent.setRGB(x, y, 0x00ffffff);
        var measured = FrameAudit.measure(0, transparent);
        assertEquals(0.0, measured.litRatio());
        assertEquals(0.0, measured.detail());
    }

    @Test
    @DisplayName("不要黑屏、修复黑屏和后续取消黑场不能关闭检查；明确黑场请求可识别")
    void blackRequestsRespectNegationAndCorrections() {
        for (String text : List.of("不要黑屏", "修复第 70 到 86 秒的黑屏", "不要渐黑", "出现了黑屏", "没有黑屏", "Don't fade to black")) {
            assertFalse(FrameAudit.allowsBlack(List.of(text)), text);
        }
        for (String text : List.of("结尾淡出到黑", "保留一秒黑场", "请加黑场转场", "Please fade to black")) {
            assertTrue(FrameAudit.allowsBlack(List.of(text)), text);
        }
        assertFalse(FrameAudit.allowsBlack(List.of("结尾淡出到黑", "改成不要黑场")));
        assertTrue(FrameAudit.allowsBlack(List.of("不要黑场", "改为结尾淡出到黑")));
    }

    @Test
    @DisplayName("缺帧不能算通过；低细节是待确认，近黑才是缺失")
    void incompleteSamplesAreNotProofOfPassing() {
        var frame = new FrameAudit.Frame(0, 1.0, 1.0);
        assertFalse(FrameAudit.complete(List.of(frame), List.of(0, 30)));
        assertFalse(FrameAudit.complete(List.of(), List.of()));
        assertTrue(FrameAudit.complete(List.of(frame), List.of(0)));
        assertEquals(RequirementChecks.UNVERIFIABLE, FrameAudit.unavailable().status());
        assertEquals(RequirementChecks.MISSING, FrameAudit.check(new FrameAudit.BlackSpan(3, 6, true), false).status());
        assertEquals(RequirementChecks.UNVERIFIABLE, FrameAudit.check(new FrameAudit.BlackSpan(3, 6, false), false).status());
        assertTrue(FrameAudit.check(null, false).detail().contains("抽样"));
    }
}
