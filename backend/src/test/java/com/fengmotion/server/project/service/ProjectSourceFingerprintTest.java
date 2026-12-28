package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.Files;
import java.nio.file.Path;
import com.fengmotion.server.common.ApiException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProjectSourceFingerprintTest {
    @TempDir Path root;

    @Test void largeMediaReusesDigestStateAndStillMatchesHistoricalRawByteFormat() throws Exception {
        Path media = Files.createDirectory(root.resolve("public")).resolve("clip.mp4");
        byte[] bytes = new byte[1_048_577];
        Files.write(media, bytes);
        var digest = java.security.MessageDigest.getInstance("SHA-256");
        digest.update(root.relativize(media).toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        digest.update((byte) 0);
        digest.update(bytes);
        digest.update((byte) 0);
        String hash = "files=1;sha256=" + java.util.HexFormat.of().formatHex(digest.digest());
        assertEquals(hash, ProjectSourceFingerprint.compute(root));
        var cache = (java.util.Map<?,?>) org.springframework.test.util.ReflectionTestUtils
                .getField(ProjectSourceFingerprint.class, "LARGE_FILES");
        var first = cache.get(media);
        assertNotNull(first);
        assertEquals(hash, ProjectSourceFingerprint.compute(root));
        assertSame(first, cache.get(media));
        Files.writeString(root.resolve("a.ts"), "/* prefix */");
        assertNotEquals(hash, ProjectSourceFingerprint.compute(root));
        Files.delete(root.resolve("a.ts"));
        bytes[5] = 1;
        Files.write(media, bytes);
        assertNotEquals(hash, ProjectSourceFingerprint.compute(root));
    }

    @Test void verifiedSnapshotsReadBytesEvenWhenMetadataMatches() throws Exception {
        Path media = Files.createDirectory(root.resolve("public")).resolve("clip.mp4");
        var snapshots = new ProjectSourceSnapshots();
        byte[] bytes = new byte[1_048_577];
        Files.write(media, bytes);
        var time = Files.getLastModifiedTime(media);
        var oldHash = ProjectSourceFingerprint.compute(root);
        String previous = snapshots.captureVerified(root, oldHash);
        bytes[42] = 1;
        Files.write(media, bytes);
        Files.setLastModifiedTime(media, time);
        assertThrows(ApiException.class, () -> snapshots.captureVerified(root, oldHash));
        assertEquals(0, Files.readAllBytes(snapshots.resolve(root, previous, oldHash).resolve("public/clip.mp4"))[42]);
        var currentHash = ProjectSourceFingerprint.computeFresh(root);
        var current = snapshots.captureVerified(root, currentHash);
        try (var workspace = snapshots.createStableWorkspace(root, current, currentHash)) {
            Path copy = workspace.path().resolve("public/clip.mp4");
            assertFalse(Files.isSameFile(copy, snapshots.resolve(root, current, currentHash).resolve("public/clip.mp4")));
            Files.writeString(copy, "edited");
        }
        assertEquals(1, Files.readAllBytes(snapshots.resolve(root, current, currentHash).resolve("public/clip.mp4"))[42]);
    }

    @Test void sourceErrorsNameTheRelativeLinkWithoutLeakingItsTarget() throws Exception {
        Path link = Files.createDirectory(root.resolve("public")).resolve("shared.mp4");
        Files.createSymbolicLink(link, root.resolveSibling("private-video"));
        var failure = assertThrows(ApiException.class, () -> ProjectWorktreeService.fingerprint(root));
        assertEquals("source_unreadable", failure.getCode());
        assertTrue(failure.getMessage().contains("符号链接"));
        assertTrue(failure.getMessage().contains("public/shared.mp4"));
        assertFalse(failure.getMessage().contains(root.toString()));
        assertFalse(failure.getMessage().contains("private-video"));
    }
}
