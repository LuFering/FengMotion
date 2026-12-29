package com.fengmotion.server.render.service;

import static org.junit.jupiter.api.Assertions.*;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class PreviewLogSinkTest {
    @TempDir Path root;

    @Test void noisyChildIsDrainedWithoutGrowingLogsOrBlockingItsExit() throws Exception {
        Path stdout = root.resolve("stdout.log");
        Path stderr = root.resolve("stderr.log");
        var child = new ProcessBuilder("node", "-e", "console.log('ready');process.stdout.write('x'.repeat(2000000));process.stderr.write('y'.repeat(2000000));").start();
        try (var out = PreviewLogSink.start(child.getInputStream(), stdout, 16384);
             var err = PreviewLogSink.start(child.getErrorStream(), stderr, 16384)) {
            assertTrue(child.waitFor(5, TimeUnit.SECONDS));
            assertEquals(0, child.exitValue());
            for (int attempt = 0; attempt < 100 && (Files.size(stdout) < 16384 || Files.size(stderr) < 16384); attempt++) Thread.sleep(10);
            assertEquals(16384, Files.size(stdout));
            assertEquals(16384, Files.size(stderr));
            assertTrue(Files.readString(stdout).startsWith("ready\n"));
        } finally { child.destroyForcibly(); }
    }

    @Test void filtersAcrossChunksAndAtEofBeforeWriting() throws Exception {
        Path file = root.resolve("file.log");
        String input = "x".repeat(8188) + " Bearer hidden\npassword='last line'";
        try (var sink = PreviewLogSink.start(new java.io.ByteArrayInputStream(input.getBytes()), file, 16384)) {
            for (int i = 0; i < 100 && !Files.readString(file).contains("password"); i++) Thread.sleep(10);
            assertEquals("x".repeat(8188) + " Bearer [REDACTED]\npassword=[REDACTED]", Files.readString(file));
        }
    }

    @Test void startupPrunesOnlyOwnedLogsAndRejectsLinkedParent() throws Exception {
        Path logs = Files.createDirectories(root.resolve("logs/live-preview"));
        var launcher = new LivePreviewLauncher(null, "", "", "", "", root.toString());
        for (int i = 0; i < 33; i++) Files.createFile(logs.resolve(java.util.UUID.randomUUID() + ".stdout.log"));
        Path big = logs.resolve(java.util.UUID.randomUUID() + ".stderr.log");
        try (var file = new java.io.RandomAccessFile(big.toFile(), "rw")) { file.setLength(21L << 20); }
        Path keep = Files.createFile(logs.resolve("manual.log"));
        launcher.pruneLogs();
        try (var files = Files.list(logs)) { assertTrue(files.count() <= 31); }
        assertTrue(Files.exists(keep));
        assertFalse(Files.exists(big));
        Path old = Files.createFile(logs.resolve(java.util.UUID.randomUUID() + ".stdout.log"));
        Files.setLastModifiedTime(old, java.nio.file.attribute.FileTime.fromMillis(1));
        Path data = Files.createDirectory(root.resolve("other"));
        Files.createSymbolicLink(data.resolve("logs"), logs.getParent());
        new LivePreviewLauncher(null, "", "", "", "", data.toString()).pruneLogs();
        assertTrue(Files.exists(old));
        launcher.pruneLogs();
        assertFalse(Files.exists(old));
    }

    @Test void lockedAndLinkedFilesSurviveHistoryPruning() throws Exception {
        var logs = Files.createDirectories(root.resolve("logs/live-preview"));
        var launcher = new LivePreviewLauncher(null, "", "", "", "", root.toString());
        Path active = logs.resolve(java.util.UUID.randomUUID() + ".stdout.log");
        Path target = Files.writeString(root.resolve("target"), "keep");
        Path link = Files.createSymbolicLink(logs.resolve(java.util.UUID.randomUUID() + ".stderr.log"), target);
        try (var input = new java.io.PipedInputStream();
             var writer = new java.io.PipedOutputStream(input);
             var sink = PreviewLogSink.start(input, active, 16384)) {
            Files.setLastModifiedTime(active, java.nio.file.attribute.FileTime.fromMillis(1));
            launcher.pruneLogs();
            assertTrue(Files.exists(active));
            assertTrue(Files.isSymbolicLink(link));
            assertEquals("keep", Files.readString(target));
        }
        launcher.pruneLogs();
        assertFalse(Files.exists(active));
    }
}
