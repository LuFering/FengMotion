package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.test.util.ReflectionTestUtils;

/** 自适应超时：按 stderr 心跳判卡住，按报出的帧数放宽总时长。 */
class ProjectFilmRendererTimeoutTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();

    @Test void onlyActualRenderProgressCanExtendTheDeadline() {
        assertEquals(-1, ProjectFilmRenderer.renderPercent("stage bundle 100%\nprogress 99%\nprogress 101% frames 0/1 encoded 0"));
        assertEquals(73, ProjectFilmRenderer.renderPercent("progress 68% frames 338/450 encoded 238\n"
                + "progress 73% frames 363/450 encoded 250\r\nprogress 72% frames 354/450 encoded 244\n"));
        assertEquals(1542, ProjectFilmRenderer.progressDeadline(900, 73, 5));
        assertEquals(1800, ProjectFilmRenderer.progressDeadline(900, 12, 5));
        assertEquals(900, ProjectFilmRenderer.progressDeadline(900, 73, 61));
        assertEquals(900, ProjectFilmRenderer.progressDeadline(900, 100, 0));
        assertEquals(900, ProjectFilmRenderer.progressDeadline(900, 0, 0));
    }

    @Test void extractErrorReasonDropsProgressLinesAndPrefersMainError() {
        String stderr = """
                stage bundle 6%
                stage bundle 32%
                stage bundle built
                stage render 3600 frames
                progress 0% frames 0/3600 encoded 0
                progress 1% frames 70/3600 encoded 0
                node:internal/process/promises:324
                    triggerUncaughtException(err, true /* fromPromise */);
                    ^

                Error: write EPIPE
                    at WriteWrap.onWriteComplete [as oncomplete] (node:internal/stream_base_commons:51:19) {
                  errno: -32,
                  code: 'EPIPE',
                  syscall: 'write'
                }

                Node.js v26.13.1
                """;
        String extracted = ProjectFilmRenderer.extractErrorReason(stderr);
        assertTrue(extracted.startsWith("Error: write EPIPE"), extracted);
        assertFalse(extracted.contains("stage bundle"));
        assertFalse(extracted.contains("progress 1%"));
        assertFalse(extracted.contains("Node.js v"));

        String nonError = "stage bundle 10%\nprogress 5% frames 10/200 encoded 0\nffmpeg exited with code 234";
        assertEquals("ffmpeg exited with code 234", ProjectFilmRenderer.extractErrorReason(nonError));

        String progressOnly = "stage bundle 10%\nprogress 5% frames 10/200 encoded 0";
        assertFalse(ProjectFilmRenderer.extractErrorReason(progressOnly).isBlank());
    }

    @Test void forwardsProgressFromTheRendererBeforeTheProcessFinishes() throws Exception {
        var project = renderer("process.stderr.write('stage render 60 frames\\nprogress 38% frames 24/60 encoded 17\\n');"
                + "await sleep(2200);done();", 60, 10, 1);
        var samples = new java.util.ArrayList<Integer>();
        project.renderWithProgress(root, new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 640, 360, 30),
                root.resolve("out.mp4"), samples::add);
        assertEquals(java.util.List.of(38), samples);
    }

    @Test void previewPublishesOnlyValidatedVideoAndCleansItsPrivateDirectory() throws Exception {
        var project = renderer("""
                if (process.argv[process.argv.indexOf('--quality')+1] !== 'preview') process.exit(2);
                writeFileSync('scratch', process.env.TMPDIR);
                done();
                """, 60, 10, 1);
        Path output = root.resolve("manual.mp4");
        var result = project.render(root, new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 640, 360, 30),
                output, ProjectFilmRenderer.Quality.PREVIEW);
        assertEquals(output, result.output());
        assertEquals("fixture", Files.readString(output));
        assertTrue(Files.notExists(Path.of(Files.readString(root.resolve("scratch")))));
    }

    @Test void interruptedBackgroundRenderRemovesWorkCopyAndFastStartIntermediate() throws Exception {
        var project = renderer("""
                if (process.argv[process.argv.indexOf('--quality')+1] !== 'background') process.exit(2);
                writeFileSync('scratch', process.env.TMPDIR);
                writeFileSync(output + '.temp.remotion-in-progress', 'partial');
                process.stderr.write('stage render 60 frames\\nprogress 38% frames 24/60 encoded 17\\n');
                await sleep(60_000);
                """, 60, 10, 1);
        Path output = root.resolve("background.mp4");
        try {
            var error = assertThrows(ApiException.class, () -> project.renderWithProgress(root,
                    new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 640, 360, 30), output,
                    ProjectFilmRenderer.Quality.BACKGROUND, ignored -> Thread.currentThread().interrupt()));
            assertEquals("render_interrupted", error.getCode());
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
        assertTrue(Files.notExists(output));
        assertTrue(Files.notExists(Path.of(Files.readString(root.resolve("scratch")))));
    }

    /** 写出产物后按 body 运行；成功时输出一行合法结果。 */
    private ProjectFilmRenderer renderer(String body, long timeout, long stall, double frameBudget) throws Exception {
        String script = "import {writeFileSync} from 'node:fs';"
                + "const output=process.argv[process.argv.indexOf('--out')+1];writeFileSync(output,'fixture');"
                + "const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));"
                + "const done=()=>console.log(JSON.stringify({ok:true,durationInFrames:60,width:640,height:360,fps:30}));"
                + body;
        Files.writeString(root.resolve("render-project.mjs"), script);
        var project = new ProjectFilmRenderer(json);
        ReflectionTestUtils.setField(project, "remotionDir", root.toString());
        ReflectionTestUtils.setField(project, "nodeBinary", "node");
        ReflectionTestUtils.setField(project, "timeoutSeconds", timeout);
        ReflectionTestUtils.setField(project, "stallSeconds", stall);
        ReflectionTestUtils.setField(project, "frameBudgetSeconds", frameBudget);
        return project;
    }

    private ApiException failure(ProjectFilmRenderer project) {
        try {
            project.render(root, new ProjectFilmConfig.FilmConfig("index.tsx", "Main", 640, 360, 30), root.resolve("out.mp4"));
            return null;
        } catch (ApiException error) {
            return error;
        }
    }

    @Test void silentProcessIsStoppedAsStalledBeforeTotalLimit() throws Exception {
        long started = System.nanoTime();
        ApiException error = failure(renderer("await sleep(60_000);done();", 60, 2, 0));
        long seconds = (System.nanoTime() - started) / 1_000_000_000L;
        assertNotNull(error);
        assertEquals("render_timeout", error.getCode());
        assertTrue(error.getMessage().contains("卡住"), error.getMessage());
        assertTrue(seconds < 15, "卡住应在总时长前中止，实际 " + seconds + " 秒");
    }

    @Test void steadyProgressIsNotMistakenForStall() throws Exception {
        ApiException error = failure(renderer(
                "for(let i=0;i<10;i++){process.stderr.write('progress '+i+'%\\n');await sleep(500);}done();", 60, 2, 0));
        assertTrue(error == null || !"render_timeout".equals(error.getCode()),
                () -> "持续输出不应超时：" + error.getMessage());
    }

    @Test void fixedLimitStillAppliesWithoutFrameCount() throws Exception {
        ApiException error = failure(renderer(
                "for(let i=0;i<10;i++){process.stderr.write('progress '+i+'%\\n');await sleep(500);}done();", 2, 0, 1.0));
        assertNotNull(error);
        assertEquals("render_timeout", error.getCode());
        assertTrue(error.getMessage().contains("超过 2 秒"), error.getMessage());
    }

    @Test void reportedFrameCountExtendsTotalLimit() throws Exception {
        ApiException error = failure(renderer(
                "process.stderr.write('stage render 100 frames\\n');"
                        + "for(let i=0;i<10;i++){process.stderr.write('progress '+i+'%\\n');await sleep(500);}done();", 2, 0, 1.0));
        assertTrue(error == null || !"render_timeout".equals(error.getCode()),
                () -> "报出帧数后上限应放宽：" + error.getMessage());
    }
}
