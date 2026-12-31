package com.fengmotion.server.project.service;

import com.fengmotion.server.common.ApiException;
import java.nio.file.*;
import java.nio.file.attribute.FileTime;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ProjectCacheTest {
    @TempDir Path root;

    private Path file(String relative) throws Exception {
        Path file = root.resolve(relative);
        Files.createDirectories(file.getParent());
        Files.writeString(file, "test");
        Files.setLastModifiedTime(file, FileTime.fromMillis(1000));
        return file;
    }

    @Test void onlyExpiredManagedArtifactsAreReclaimed() throws Exception {
        var directories = mock(ProjectDirectoryService.class);
        when(directories.readIdentity(root)).thenReturn(java.util.Optional.of("p"));
        var lock = new ProjectOperationLock();
        var service = new ArtifactMaintenance(mock(JdbcTemplate.class), lock, directories);
        var source = file("src/index.tsx");
        var asset = file("public/clip.jpg");
        var film = file("renders/final.mp4");
        var snapshot = file(".fengmotion/source-snapshots/current/src/index.tsx");
        var old = file("qa/passes/01/frame-00001.png");
        var extra = file("qa/passes/01/keep.txt");
        var link = Files.createSymbolicLink(root.resolve("qa/passes/01/frame-00002.jpg"), asset);
        var latest = file("qa/passes/02/contact-sheet.jpg");
        Files.setLastModifiedTime(latest, FileTime.fromMillis(2000));
        String prefix = ".fengmotion/preview-renders/";
        var current = file(prefix + ArtifactMaintenance.previewKey(ProjectWorktreeService.fingerprint(root)) + ".mp4");
        var stale = file(prefix + "0123456789abcdef.mp4");
        var recent = file(prefix + "abcdef0123456789.mp4");
        Files.setLastModifiedTime(recent, FileTime.from(java.time.Instant.now()));
        assertEquals(8, service.cache("p", root, false).reclaimableBytes());
        assertTrue(Files.exists(stale) && Files.exists(old));
        try (var ignored = lock.participate("p")) {
            assertThrows(ApiException.class, () -> service.cache("p", root, true));
        }
        assertThrows(ApiException.class, () -> service.cache("other", root, true));
        assertEquals(8, service.cache("p", root, true).removedBytes());
        assertFalse(Files.exists(stale) || Files.exists(old));
        for (Path keep : java.util.List.of(source, asset, film, snapshot, extra, link, latest, current, recent))
            assertTrue(Files.exists(keep));
        assertEquals(0, service.cache("p", root, true).removedBytes());
    }
}
