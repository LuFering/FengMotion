package com.fengmotion.server.common;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fengmotion.server.project.service.ProjectSourceSnapshots;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ManagedPathsTest {

    @Test
    void allowsSymlinkedAncestorDirectoryAndCapturesSnapshot(@TempDir Path tempDir) throws Exception {
        Path realBase = Files.createDirectories(tempDir.resolve("real-workspace"));
        Path realProject = Files.createDirectories(realBase.resolve("projects/demo"));
        Files.createDirectories(realProject.resolve("src"));
        Files.writeString(realProject.resolve("src/index.ts"), "export const demo = true;\n");

        Path linkedBase = tempDir.resolve("linked-workspace");
        Files.createSymbolicLink(linkedBase, realBase);
        Path root = linkedBase.resolve("projects/demo");

        assertTrue(ManagedPaths.safe(root, root.resolve(".fengmotion/source-snapshots/abc.partial")));
        assertTrue(ManagedPaths.safe(root, root.resolve(".fengmotion/source-snapshots/.objects")));
        assertEquals(root.resolve("renders/out.mp4"), ManagedPaths.child(root, root.resolve("renders/out.mp4")));

        String rel = new ProjectSourceSnapshots().capture(root);
        assertNotNull(rel);
        assertFalse(rel.isBlank());
        assertTrue(Files.isDirectory(root.resolve(rel)));
    }

    @Test
    void rejectsSymlinkedAnchorDirectory(@TempDir Path tempDir) throws Exception {
        Path realProject = Files.createDirectories(tempDir.resolve("real-workspace/projects/demo"));
        Path linkedProject = tempDir.resolve("linked-demo");
        Files.createSymbolicLink(linkedProject, realProject);

        assertFalse(ManagedPaths.safe(linkedProject, linkedProject.resolve(".fengmotion/source-snapshots/abc.partial")));
    }

    @Test
    void rejectsSymlinkedChildrenEvenUnderSymlinkedAncestor(@TempDir Path tempDir) throws Exception {
        Path realBase = Files.createDirectories(tempDir.resolve("real-workspace"));
        Path realProject = Files.createDirectories(realBase.resolve("projects/demo"));
        Path outside = Files.createDirectories(tempDir.resolve("outside"));
        Files.createDirectories(realProject.resolve("renders"));
        Files.createSymbolicLink(realProject.resolve("renders/link"), outside);
        Files.createSymbolicLink(realProject.resolve(".fengmotion"), outside);

        Path linkedBase = tempDir.resolve("linked-workspace");
        Files.createSymbolicLink(linkedBase, realBase);
        Path root = linkedBase.resolve("projects/demo");

        assertFalse(ManagedPaths.safe(root, root.resolve("renders/link")));
        assertFalse(ManagedPaths.safe(root, root.resolve("renders/link/missing/file.mp4")));
        assertFalse(ManagedPaths.safe(root, root.resolve(".fengmotion")));
        assertFalse(ManagedPaths.safe(root, root.resolve(".fengmotion/source-snapshots/abc.partial")));
    }

    @Test
    void rejectsTraversalAndAnchorItself(@TempDir Path tempDir) throws Exception {
        Path root = Files.createDirectories(tempDir.resolve("projects/demo"));

        assertFalse(ManagedPaths.safe(root, root));
        assertFalse(ManagedPaths.safe(root, root.resolve("renders/../file")));
    }
}
