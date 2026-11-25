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
