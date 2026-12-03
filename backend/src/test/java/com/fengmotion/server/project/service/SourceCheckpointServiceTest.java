package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.store.ProjectRepository;

class SourceCheckpointServiceTest {

    @TempDir
    Path temp;

    @Test
    void recordsDiffsAndRevertsTurnChangesWithSafetyCheckpoint() throws Exception {
        Path root = temp.resolve("proj-cp");
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/Main.tsx"), "export const title = 'v1';\nexport const color = 'blue';\n");

        ProjectSourceSnapshots snapshots = new ProjectSourceSnapshots();
        ProjectRepository projects = mock(ProjectRepository.class);
        when(projects.findById("p1")).thenReturn(Optional.of(new Project("p1", "Demo", null, null, root.toString(), Instant.now())));
        SourceCheckpointService service = new SourceCheckpointService(projects, new ProjectOperationLock(), snapshots);

        String cpId;
        try (var edit = SourceEditSession.openDirect(snapshots, root, null)) {
            Files.writeString(root.resolve("src/Main.tsx"), "export const title = 'v2';\nexport const color = 'blue';\nexport const sub = 'ok';\n");
            Files.writeString(root.resolve("src/Extra.tsx"), "export const extra = 1;\n");
            String afterHash = edit.apply(() -> false);
            cpId = SourceCheckpointService.recordCheckpoint(
                    snapshots, root, "sess-1", "req-1", "把标题改成 v2 并新增 Extra",
                    edit.baselineRelative(), edit.beforeHash(), afterHash);
            assertNotNull(cpId);
            edit.retainBaseline();
        }

        var list = service.list("p1");
        assertEquals(1, list.size());
        assertEquals(cpId, list.getFirst().id());
        assertEquals(2, list.getFirst().files().size());

        var diff = service.diff("p1", cpId);
        assertEquals(2, diff.files().size());
        var mainDiff = diff.files().stream().filter(f -> f.path().equals("src/Main.tsx")).findFirst().orElseThrow();
        assertEquals("modified", mainDiff.status());
        assertFalse(mainDiff.binary());
        assertTrue(mainDiff.patch().contains("-export const title = 'v1';"));
        assertTrue(mainDiff.patch().contains("+export const title = 'v2';"));

        var reverted = service.revert("p1", cpId);
        assertNotNull(reverted.safetyCheckpointId());
        assertEquals("export const title = 'v1';\nexport const color = 'blue';\n",
                Files.readString(root.resolve("src/Main.tsx")));
        assertFalse(Files.exists(root.resolve("src/Extra.tsx")));
        // 回退本身也产生了一条防误操作安全检查点，允许再次撤销回退
        assertEquals(2, service.list("p1").size());
    }
}
