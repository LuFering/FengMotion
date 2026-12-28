package com.fengmotion.server.creation.api;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.service.CreationAgentSessionStore;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.ProjectRepository;

class SessionCompactControllerTest {
    @Test void compactOneEngineAndReadAnother(@TempDir Path cwd) throws Exception {
        var projects = mock(ProjectRepository.class);
        when(projects.findById("p")).thenReturn(Optional.of(new Project("p", "Film", null, null, cwd.toString(), Instant.now())));
        var engines = mock(NativeHarnesses.class);
        var lock = new ProjectOperationLock();
        var api = new SessionCompactController(projects, lock, engines);
        CreationAgentSessionStore.save(cwd, "s", "claude", cwd, "c1");
        CreationAgentSessionStore.save(cwd, "s", "codex", cwd, "c2");
        when(engines.readCodexSessionUsage("c2")).thenReturn(Optional.of(new NativeHarnesses.SessionUsage(22000, 1000, 200000)));
        var selection = new NativeHarnesses.Selection("claude", "sonnet", "high");
        when(engines.compactSession(selection, cwd, "c1", Duration.ofMinutes(3))).thenAnswer(call -> {
            assertTrue(lock.isBusy("p"));
            return new NativeHarnesses.CompactResult(true, "claude", "已压缩", 7000, 128000);
        });
        var request = new SessionCompactController.CompactRequest("claude", "sonnet", "high");
        try (var activity = lock.participate("p")) {
            assertEquals("project_busy", assertThrows(ApiException.class, () -> api.compact("p", "s", request)).getCode());
        }
        assertTrue(api.compact("p", "s", request).compacted());
        assertFalse(lock.isBusy("p"));
        assertEquals(7000L, api.contextUsage("p", "s", "claude").promptTokens());
        assertEquals(22000L, api.contextUsage("p", "s", "codex").promptTokens());
        assertFalse(api.contextUsage("p", "s", "opencode").hasSession());
        assertEquals("compact_unsupported", assertThrows(ApiException.class,
                () -> api.compact("p", "s", new SessionCompactController.CompactRequest("opencode", null, null))).getCode());
        verify(engines).validate(selection);
    }
}
