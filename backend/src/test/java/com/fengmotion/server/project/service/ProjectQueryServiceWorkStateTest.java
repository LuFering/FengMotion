package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectDataRepository.ProjectData;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProjectQueryServiceWorkStateTest {
    private static final ObjectMapper JSON = new ObjectMapper();

    @TempDir
    Path tempDir;

    private ProjectData data(Path root) {
        return new ProjectData("p1", "鲸鱼", "", "idea", null, null,
                root.toString(), "2026-12-27T09:00:00Z", "2026-12-27T09:05:00Z",
                "etag-1", 1920, 1080, 30.0);
    }

    private LocalStateStore.Document doc(String ns, String state, String phase, boolean askOnly, String updatedAt) throws IOException {
        var node = JSON.createObjectNode().put("state", state);
        if (phase != null) node.put("phase", phase);
        if (askOnly) node.putObject("request").put("askOnly", true);
        return new LocalStateStore.Document(ns, ns + "-1", "p1", 1, node, false, updatedAt);
    }

    @Test
    void derivesIdleAndPreviewReadyFromFilmConfig() throws IOException {
        var idle = ProjectQueryService.deriveWorkState(data(tempDir), null, Map.of());
        assertEquals("idle", idle.state());
        assertFalse(idle.hasWorktree());
        assertEquals(0L, idle.latestRenderVersion());

        Files.writeString(tempDir.resolve(ProjectFilmConfig.FILE_NAME), "{}");
        var ready = ProjectQueryService.deriveWorkState(data(tempDir), null, Map.of());
        assertEquals("preview_ready", ready.state());
        assertTrue(ready.hasWorktree());
    }

    @Test
    void prioritizesRenderingOverCreatingAndAwaitingOverFailed() throws IOException {
        var both = ProjectQueryService.deriveWorkState(data(tempDir), null, Map.of(
                "creation-request", doc("creation-request", "running", "coding", false, "2026-12-27T10:00:00Z"),
                "source-render-request", doc("source-render-request", "running", "rendering", false, "2026-12-27T10:01:00Z")
        ));
        assertEquals("rendering", both.state());
        assertEquals("render", both.activeJobKind());

        var creating = ProjectQueryService.deriveWorkState(data(tempDir), null, Map.of(
                "creation-request", doc("creation-request", "running", "checking", false, "2026-12-27T10:00:00Z")
        ));
        assertEquals("creating", creating.state());
        assertEquals("creation", creating.activeJobKind());
        assertEquals("checking", creating.activeJobPhase());

        var awaiting = ProjectQueryService.deriveWorkState(data(tempDir), null, Map.of(
                "creation-request", doc("creation-request", "awaiting_info", null, false, "2026-12-27T10:00:00Z")
        ));
        assertEquals("awaiting_info", awaiting.state());
    }

    @Test
    void distinguishesRenderedDirtyAndFailedRelativeToRenderTimestamp() throws IOException {
        var scene = new ProjectScene("p1", 2L, JSON.createObjectNode(), "t1", Instant.parse("2026-12-27T10:00:00Z"));

        assertEquals("draft_dirty", ProjectQueryService.deriveWorkState(data(tempDir), scene, Map.of(
                "creation-request", doc("creation-request", "edited", null, false, "2026-12-27T10:01:00Z"))).state());
        var rendered = ProjectQueryService.deriveWorkState(data(tempDir), scene, Map.of(
                "creation-request", doc("creation-request", "completed", null, false, "2026-12-27T09:50:00Z")
        ));
        assertEquals("rendered", rendered.state());
        assertEquals(2L, rendered.latestRenderVersion());

        var askOnlyAfterRender = ProjectQueryService.deriveWorkState(data(tempDir), scene, Map.of(
                "creation-request", doc("creation-request", "completed", null, true, "2026-12-27T10:10:00Z")
        ));
        assertEquals("rendered", askOnlyAfterRender.state());

        var dirty = ProjectQueryService.deriveWorkState(data(tempDir), scene, Map.of(
                "creation-request", doc("creation-request", "completed", null, false, "2026-12-27T10:10:00Z")
        ));
        assertEquals("draft_dirty", dirty.state());

        var failed = ProjectQueryService.deriveWorkState(data(tempDir), scene, Map.of(
                "creation-request", doc("creation-request", "failed", null, false, "2026-12-27T10:15:00Z")
        ));
        assertEquals("failed", failed.state());
    }
}
