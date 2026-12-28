package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

@ExtendWith(OutputCaptureExtension.class)
class DraftBuildCheckTest {
    @TempDir Path root;
    private final ProjectFilmConfig config = new ProjectFilmConfig(new ObjectMapper());

    @BeforeEach void draft() throws Exception {
        Files.writeString(root.resolve("film.config.json"), "{\"entry\":\"src/index.tsx\",\"compositionId\":\"Main\"}");
        Files.createDirectory(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "import {registerRoot} from 'remotion'; registerRoot(Root)");
    }

    private DraftBuildCheck script(String body) throws Exception {
        Files.writeString(root.resolve("check-draft.mjs"), body);
        return new DraftBuildCheck(config, root.toString(), "", "node");
    }

    @Test void unavailableRuntimeAndUnexpectedResponsesWarnWithoutARejection(CapturedOutput output) throws Exception {
        new DraftBuildCheck(config, root.toString(), "", "node").verify(root);
        script("process.exit(1)").verify(root);
        script("console.log('bad protocol')").verify(root);
        script("console.log('x'.repeat(5000))").verify(root);
        new DraftBuildCheck(config, root.toString(), "", root.resolve("missing-node").toString()).verify(root);
        assertEquals(5, output.getAll().lines().filter(line -> line.contains("draft_check_unavailable")).count());
    }

    @Test void timeoutReleasesTheProcessAndKeepsTheDraft(CapturedOutput output) throws Exception {
        script("import fs from 'node:fs'; fs.writeFileSync(process.argv[2]+'/pid', String(process.pid)); setInterval(()=>{}, 60000)").verify(root);
        assertTrue(output.getAll().contains("draft_check_unavailable"));
        long pid = Long.parseLong(Files.readString(root.resolve("pid")));
        assertFalse(ProcessHandle.of(pid).map(ProcessHandle::isAlive).orElse(false));
    }

    @Test void interruptionStillCancelsAndDefiniteErrorsStillFail() throws Exception {
        var broken = script("process.stdout.write('src/index.tsx:3 invalid import'); process.exitCode=2");
        assertEquals("draft_build_failed", assertThrows(ApiException.class, () -> broken.verify(root)).getCode());
        var slow = script("setInterval(()=>{}, 60000)");
        Thread.currentThread().interrupt();
        try {
            assertEquals("creation_cancelled", assertThrows(ApiException.class, () -> slow.verify(root)).getCode());
            assertTrue(Thread.currentThread().isInterrupted());
        } finally {
            Thread.interrupted();
        }
    }
}
