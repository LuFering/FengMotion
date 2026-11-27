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
        assertTrue(check.detail().contains("仍没修好"));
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
        assertEquals(List.of("画面没有长段黑屏"), merged.missing());
        assertEquals(1, RequirementChecks.append(null, FrameAudit.check(null, false)).passed());
        List<FrameAudit.Frame> none = new ArrayList<>();
        assertNull(FrameAudit.longestBlack(none, 30));
    }
}
