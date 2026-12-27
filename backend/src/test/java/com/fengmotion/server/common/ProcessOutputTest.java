package com.fengmotion.server.common;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.AdditionalAnswers.delegatesTo;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.stream.Stream;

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
        assertTrue(masked.contains("https://alice:[REDACTED]@example.com/repo"));
        assertTrue(masked.contains("渲染失败：文件 ./src/index.tsx 缺少导出"));
        assertNull(ProcessOutput.redact(null));
        assertEquals("", ProcessOutput.redact(""));
    }

    @Test
    void alreadyExitedToolDoesNotScanSystemProcesses() {
        Process completed = mock(Process.class);
        ProcessOutput.terminate(completed);
        verify(completed, never()).descendants();
        verify(completed, never()).destroyForcibly();
    }

    @Test
    void linuxLeafCancellationDoesNotScanSystemProcesses() throws Exception {
        Process tool = new ProcessBuilder("sleep", "30").start();
        try {
            String pid = Long.toString(tool.pid());
            org.junit.jupiter.api.Assumptions.assumeTrue(Files.isReadable(Path.of("/proc", pid, "task", pid, "children")));
            Process probe = mock(Process.class, delegatesTo(tool));
            ProcessOutput.terminate(probe);
            assertFalse(tool.isAlive());
            verify(probe, never()).descendants();
        } finally {
            tool.destroyForcibly().waitFor();
        }
    }

    @Test
    void fallsBackToJavaWhenNativeHandleIsUnavailable() {
        Process process = mock(Process.class);
        ProcessHandle child = mock(ProcessHandle.class);
        when(process.isAlive()).thenReturn(true);
        when(process.toHandle()).thenThrow(new UnsupportedOperationException());
        when(process.descendants()).thenReturn(Stream.of(child));
        assertEquals(List.of(child), ProcessTree.descendants(process));
    }

    @Test
    void discoversGrandchildrenSpawnedFromWorkerThreads() throws Exception {
        Process root = new ProcessBuilder("python3", "-c", """
                import subprocess, threading
                def worker():
                    with subprocess.Popen(["sh", "-c", "sleep 30 & echo $!; wait"], stdout=subprocess.PIPE) as child:
                        print(child.pid, int(child.stdout.readline()), flush=True)
                thread = threading.Thread(target=worker)
                thread.start()
                thread.join()
                """).start();
        try {
            String[] pids = root.inputReader().readLine().split(" ");
            var child = ProcessHandle.of(Long.parseLong(pids[0])).orElseThrow();
            var grandchild = ProcessHandle.of(Long.parseLong(pids[1])).orElseThrow();
            try {
                var found = ProcessTree.descendants(root);
                assertEquals(2, found.size());
                assertTrue(found.containsAll(List.of(child, grandchild)));
            } finally {
                grandchild.destroyForcibly();
                root.waitFor(2, java.util.concurrent.TimeUnit.SECONDS);
            }
        } finally {
            ProcessOutput.terminate(root);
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
}
