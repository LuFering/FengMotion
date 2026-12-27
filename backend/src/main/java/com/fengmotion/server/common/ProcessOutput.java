package com.fengmotion.server.common;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;

public final class ProcessOutput {
    private static final Pattern BEARER_HEADER = Pattern.compile("(?i)(authorization\\s*[:=]\\s*bearer\\s+)[^\\s,;\"']+");
    private static final Pattern BEARER_TOKEN = Pattern.compile("(?i)\\bbearer\\s+[A-Za-z0-9._~+/-]{8,}=*");
    private static final Pattern PREFIXED_KEY = Pattern.compile("\\b(?:sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,})\\b");
    private static final Pattern KEY_VALUE_SECRET = Pattern.compile("(?i)((?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd)\\s*[:=]\\s*[\"']?)([^\\s,;\"'&]{4,})([\"']?)");
    private static final Pattern URL_CREDENTIALS = Pattern.compile("([a-zA-Z][a-zA-Z0-9+.-]*://[^\\s:@/]+:)[^\\s@/]+(@)");

    private ProcessOutput() { }

    public static String read(Path file, int maxBytes) throws IOException {
        if (maxBytes < 1) throw new IllegalArgumentException("maxBytes must be positive");
        try (var input = java.nio.file.Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            byte[] bytes = input.readNBytes(maxBytes + 1);
            if (bytes.length > maxBytes) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "process_output_too_large", "工具结果超过允许大小，未作为成功结果提交");
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    public static String tail(Path file, int maxBytes) throws IOException {
        if (maxBytes < 1) throw new IllegalArgumentException("maxBytes must be positive");
        try (var channel = FileChannel.open(file, StandardOpenOption.READ, LinkOption.NOFOLLOW_LINKS)) {
            long size = channel.size();
            channel.position(Math.max(0, size - maxBytes));
            ByteBuffer buffer = ByteBuffer.allocate((int) Math.min(size, maxBytes));
            while (buffer.hasRemaining() && channel.read(buffer) > 0) { }
            return new String(buffer.array(), 0, buffer.position(), StandardCharsets.UTF_8);
        }
    }

    /** 终止进程及其所有后代，等待内核回收并保留当前线程的中断标记。 */
    public static void terminate(Process process) {
        if (process == null) return;
        List<ProcessHandle> descendants = List.of();
        try {
            descendants = ProcessTree.descendants(process);
        } catch (RuntimeException ignored) { }
        boolean interrupted = Thread.interrupted();
        try {
            descendants.forEach(ProcessHandle::destroyForcibly);
            // 父进程需要一次 wait 才能回收已退出的子进程。在容器里同时杀父子可能留下僵尸进程。
            if (!descendants.isEmpty() && process.isAlive()) {
                long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(250);
                while (process.isAlive() && System.nanoTime() < deadline
                        && descendants.stream().anyMatch(ProcessHandle::isAlive)) {
                    try { Thread.sleep(10); }
                    catch (InterruptedException failure) { interrupted = true; break; }
                }
                // 渲染器在等待期间可能重建了工作进程。
                if (process.isAlive()) {
                    try { ProcessTree.descendants(process).forEach(ProcessHandle::destroyForcibly); }
                    catch (RuntimeException ignored) { }
                }
            }
            if (process.isAlive()) process.destroyForcibly();
            try { process.waitFor(2, TimeUnit.SECONDS); }
            catch (InterruptedException failure) { interrupted = true; }
        } finally {
            if (interrupted) Thread.currentThread().interrupt();
        }
        descendants.stream().filter(ProcessHandle::isAlive).forEach(ProcessHandle::destroyForcibly);
    }

    /** 脱敏子进程诊断日志与报错文本中的常见凭据，避免把密钥写进日志或 HTTP 错误。 */
    public static String redact(String text) {
        if (text == null || text.isEmpty()) return text;
        String masked = BEARER_HEADER.matcher(text).replaceAll("$1[REDACTED]");
        masked = BEARER_TOKEN.matcher(masked).replaceAll("Bearer [REDACTED]");
        masked = PREFIXED_KEY.matcher(masked).replaceAll("[REDACTED]");
        masked = KEY_VALUE_SECRET.matcher(masked).replaceAll("$1[REDACTED]$3");
        return URL_CREDENTIALS.matcher(masked).replaceAll("$1[REDACTED]$2");
    }
}
