package com.fengmotion.server.common;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class ProcessOutputTest {
    @TempDir Path temp;

    @Test
    void redactsCommonCredentialsWithoutAlteringNormalDiagnostics() {
        String raw = "Authorization: Bearer abcdef1234567890 api_key=secret-value-999 sk-ant-1234567890abcdef "
                + "https://alice:topsecret1@example.com/repo 渲染失败：文件 ./src/index.tsx 缺少导出";
        String masked = ProcessOutput.redact(raw);
        assertFalse(masked.contains("abcdef1234567890"));
        assertFalse(masked.contains("secret-value-999"));
        assertFalse(masked.contains("sk-ant-1234567890abcdef"));
        assertFalse(masked.contains("topsecret1"));
        assertTrue(masked.contains("https://[REDACTED]@example.com/repo"));
        assertTrue(masked.contains("渲染失败：文件 ./src/index.tsx 缺少导出"));
        assertNull(ProcessOutput.redact(null));
        assertEquals("", ProcessOutput.redact(""));
    }

    @Test
    void enumeratesOnlyThisTasksChildrenAndGrandchildrenWhenInterrupted() throws Exception {
        var parent = new ProcessBuilder("/bin/sh", "-c",
                "(sleep 30 & echo $!; wait) & echo $!; wait").start();
        try (var reader = parent.inputReader()) {
            var expected = java.util.Set.of(Long.parseLong(reader.readLine()), Long.parseLong(reader.readLine()));
            Thread.currentThread().interrupt();
            var ids = ProcessOutput.descendants(parent).stream().map(ProcessHandle::pid).toList();
            assertTrue(Thread.interrupted());
            assertEquals(2, ids.size());
            assertEquals(expected, java.util.Set.copyOf(ids));
        } finally {
            Thread.interrupted();
            ProcessOutput.terminate(parent);
        }
    }

    @Test
    void terminateKillsProcessAndDescendantsAndPreservesInterrupt() throws Exception {
        Path pidFile = temp.resolve("child.pid");
        Process parent = new ProcessBuilder("/bin/sh", "-c",
                "sleep 30 & echo $! > \"$1\"; wait", "sh", pidFile.toString()).start();
        for (int i = 0; i < 40 && !Files.exists(pidFile); i++) Thread.sleep(25);
        long childPid = Long.parseLong(Files.readString(pidFile).trim());
        assertTrue(ProcessHandle.of(childPid).map(ProcessHandle::isAlive).orElse(false));

        assertTimeoutPreemptively(Duration.ofSeconds(5), () -> ProcessOutput.terminate(parent));
        assertFalse(parent.isAlive());
        for (int i = 0; i < 20 && ProcessHandle.of(childPid).map(ProcessHandle::isAlive).orElse(false); i++) {
            Thread.sleep(25);
        }
        assertFalse(ProcessHandle.of(childPid).map(ProcessHandle::isAlive).orElse(false));

        Process second = new ProcessBuilder("/bin/sh", "-c", "sleep 30").start();
        Thread.currentThread().interrupt();
        try {
            ProcessOutput.terminate(second);
            assertTrue(Thread.interrupted());
            assertFalse(second.isAlive());
        } finally {
            Thread.interrupted();
        }
    }

    @Test void hidesQuotedShortAndEmbeddedSecretsAndHomeComponents() {
        String sample = "Bearer x sk-abc \"api_key\":\"two words\" password='short word' secret=ab "
                + "https://user@example.test/path?api_key=test&ok=1";
        assertEquals("Bearer [REDACTED] [REDACTED] \"api_key\":[REDACTED] password=[REDACTED] secret=[REDACTED] "
                + "https://[REDACTED]@example.test/path?api_key=[REDACTED]&ok=1", ProcessOutput.redact(sample));
        for (String prefix : java.util.List.of("C:" + "\\Users\\", "/" + "home/", "/" + "Users/")) {
            assertEquals("~/src", ProcessOutput.redact(prefix + "Example Person/src"));
        }
    }
}
