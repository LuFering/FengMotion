package com.fengmotion.server.common;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.channels.FileChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;

public final class ProcessOutput {
    private static final Pattern BEARER_TOKEN = Pattern.compile("(?i)\\bbearer\\s+[^\\s,;\"']+");
    private static final Pattern PREFIXED_KEY = Pattern.compile("(?i)\\b(?:sk-[\\w.-]+|ghp_\\w{20,}|github_pat_\\w{20,}|AIza[\\w-]{20,})");
    private static final Pattern KEY_VALUE_SECRET = Pattern.compile(
            "(?i)((?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret|password|passwd)[\"']?\\s*[:=]\\s*)"
            + "(?:\"(?:[^\"\\\\]++|\\\\.)*+\"?|'[^']*+'?|[^\\s,;\"'&]+)");
    private static final Pattern URL_CREDENTIALS = Pattern.compile("(?i)\\b([a-z][a-z0-9+.-]*+://)[^\\s/@]+@");
    private static final Pattern HOME = Pattern.compile(
            "(?i)(?:[a-z]:[\\\\/]+users[\\\\/]+|/(?:home|users)/)[^\\\\/\\r\\n\"'<>:]+|/root(?=/|$)");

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

    /** Linux 上 JDK 的 descendants 会扫描整台主机。取消时只走本次任务的进程树。 */
    public static List<ProcessHandle> descendants(Process process) {
        if (!process.isAlive()) return List.of();
        if (Files.isRegularFile(Path.of("/proc/thread-self/children"))) {
            try {
                var tree = new ArrayList<ProcessHandle>();
                var seen = new HashSet<Long>();
                tree.add(process.toHandle());
                for (int i = 0; i < tree.size(); i++) {
                    var parent = tree.get(i);
                    var tasks = Path.of("/proc", Long.toString(parent.pid()), "task");
                    // 子进程归属于创建它的线程，不能只查主线程。校验父句柄以防 PID 复用。
                    try (var threads = Files.newDirectoryStream(tasks)) {
                        for (var thread : threads) {
                            try (var input = new java.io.FileInputStream(thread.resolve("children").toFile())) {
                                var children = new String(input.readAllBytes(), StandardCharsets.US_ASCII).trim();
                                if (children.isEmpty()) continue;
                                for (String token : children.split("\\s+")) {
                                    long pid = Long.parseLong(token);
                                    if (seen.add(pid)) ProcessHandle.of(pid)
                                            .filter(child -> child.parent().filter(parent::equals).isPresent())
                                            .ifPresent(tree::add);
                                }
                            } catch (java.io.FileNotFoundException gone) {
                                if (!Files.notExists(thread)) throw gone;
                            }
                        }
                    } catch (NoSuchFileException gone) {
                        if (parent.isAlive()) throw gone;
                    }
                }
                return List.copyOf(tree.subList(1, tree.size()));
            } catch (IOException | java.nio.file.DirectoryIteratorException | NumberFormatException unavailable) {
                // 受限的 procfs 或不支持 children 的内核沿用 JDK 实现。
            }
        }
        return process.descendants().toList();
    }

    /** 终止进程及其所有后代，等待内核回收并保留当前线程的中断标记。 */
    public static void terminate(Process process) {
        if (process == null) return;
        List<ProcessHandle> descendants = List.of();
        try {
            descendants = descendants(process);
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
                    try { descendants(process).forEach(ProcessHandle::destroyForcibly); }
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

    /** 即使没有键值对或字段名也能识别的凭据。 */
    static boolean hasInlineCredential(String text) {
        return URL_CREDENTIALS.matcher(text).find() || BEARER_TOKEN.matcher(text).find() || PREFIXED_KEY.matcher(text).find();
    }

    /** 脱敏子进程诊断日志与报错文本中的常见凭据，避免把密钥写进日志或 HTTP 错误。 */
    public static String redact(String text) {
        if (text == null || text.isEmpty()) return text;
        String masked = URL_CREDENTIALS.matcher(text).replaceAll("$1[REDACTED]@");
        masked = BEARER_TOKEN.matcher(masked).replaceAll("Bearer [REDACTED]");
        masked = PREFIXED_KEY.matcher(masked).replaceAll("[REDACTED]");
        masked = KEY_VALUE_SECRET.matcher(masked).replaceAll("$1[REDACTED]");
        return HOME.matcher(masked).replaceAll("~");
    }
}
