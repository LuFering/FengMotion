package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;

import com.fengmotion.server.common.ApiException;

/** 试渲染辅助工具测试（供显式 Bot 审查任务使用）。 */
class RenderCheckTest {
    static final String TDZ = "渲染失败：Cannot access 'Hatch' before initialization（位置：src/Scene.tsx 第 12 行）";

    @TempDir Path root;

    @Test void probeIncludesAFrameInsideTheChangedCaptionWithoutDroppingRequiredSamples() {
        var meta = new FilmMeta(6000, 640, 360, 10);
        var frames = ProjectFilmRenderService.probeFrames(meta, 1125, 1240);
        assertTrue(frames.containsAll(List.of(0, 12, 3000, 5999)));
        assertTrue(frames.size() <= FrameAudit.MAX_FRAMES);
        assertEquals(FrameAudit.sample(6000, 10), ProjectFilmRenderService.probeFrames(meta, -1, -1));
        assertThrows(ApiException.class, () -> ProjectFilmRenderService.probeFrames(meta, 1125, 1200));
        assertThrows(ApiException.class, () -> ProjectFilmRenderService.probeFrames(meta, 600000, 600300));
    }

    @Test
    @DisplayName("试渲染成功或失败都会清理临时输出目录")
    void cleansOutputDirAfterProbe() throws Exception {
        Path workspace = Files.createDirectories(root.resolve("copy"));
        var passed = RenderCheck.run(ws -> {
            try {
                Files.createDirectories(ws.resolve(RenderCheck.OUT_DIR));
                Files.writeString(ws.resolve(RenderCheck.OUT_DIR).resolve("frame-00000.png"), "png");
                return List.of(0);
            } catch (java.io.IOException e) { throw new java.io.UncheckedIOException(e); }
        }, workspace);
        assertTrue(passed.passed());
        assertFalse(Files.exists(workspace.resolve(RenderCheck.OUT_DIR)));

        var failed = RenderCheck.run(ws -> {
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "render_failed", TDZ);
        }, workspace);
        assertTrue(failed.failed());
        assertTrue(failed.error().contains("Cannot access 'Hatch' before initialization"));

        var skipped = RenderCheck.run(ws -> {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "renderer_unavailable", "无法启动渲染进程");
        }, workspace);
        assertTrue(skipped.skipped());
        assertFalse(skipped.failed());
    }

    @Test
    @DisplayName("首、中、尾三帧；片子很短时去重")
    void framesAreFirstMiddleLast() {
        assertEquals(List.of(0, 75, 149), RenderCheck.frames(150));
        assertEquals(List.of(0, 1), RenderCheck.frames(2));
        assertEquals(List.of(0), RenderCheck.frames(1));
        assertEquals(List.of(0), RenderCheck.frames(0));
    }

    @Test
    @DisplayName("报错精简：去前缀、去本机绝对路径、压成一行、截长")
    void errorIsCondensed() {
        String condensed = RenderCheck.condense("渲染失败：boom at /home/someone/work/fm/copy-123/src/A.tsx\n  at more");
        assertFalse(condensed.contains("/home/someone"));
        assertTrue(condensed.contains("src/A.tsx"));
        assertFalse(condensed.contains("\n"));
        assertTrue(RenderCheck.condense("x".repeat(2000)).length() <= RenderCheck.MAX_ERROR + 1);
        assertEquals("渲染没有完成", RenderCheck.condense(null));
    }
}
