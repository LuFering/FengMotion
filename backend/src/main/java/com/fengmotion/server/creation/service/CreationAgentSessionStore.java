package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import lombok.extern.slf4j.Slf4j;

/**
 * 项目内创作 Agent 原生会话绑定存储（{@code .fengmotion/agent-sessions.json}）。
 *
 * <p>对齐 T3 Code 的持久会话模型：同一项目的同一个对话（{@code chatSessionId}）在同引擎、
 * 同工作目录（{@code cwd}）下持续复用底层引擎（DSH / Claude Code / Codex）的原生会话 ID，
 * 让多轮对话（例如回「继续」「按推荐方案做」「改一下背景」）由有完整上下文记忆的 Agent 自主推进，
 * 不再每轮新建失忆进程再靠多层 Markdown 外壳模拟记忆。</p>
 */
@Slf4j
public final class CreationAgentSessionStore {
    static final String RELATIVE_PATH = ".fengmotion/agent-sessions.json";
    private static final int MAX_ENTRIES = 64;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final java.util.concurrent.ConcurrentHashMap<Path, Object> PROJECT_LOCKS =
            new java.util.concurrent.ConcurrentHashMap<>();

    private CreationAgentSessionStore() { }

    private static Object lockFor(Path projectRoot) {
        return PROJECT_LOCKS.computeIfAbsent(projectRoot.toAbsolutePath().normalize(), ignored -> new Object());
    }

    public record Binding(String harness, String cwd, String nativeSessionId, String updatedAt,
                          Long compactedTokens, Long compactedWindow) { }

    /** 压缩只改变当前原生线程的占用，保留历史消息的计费用量。下次 save 自动清除旧水位。 */
    public static void recordCompaction(Path root, String sessionId, Binding expected, Long tokens, Long window) {
        synchronized (lockFor(root)) {
            var entries = readAll(root);
            String key = key(sessionId, expected.harness());
            if (!entries.containsKey(key)) key = sessionId;
            if (!expected.equals(entries.get(key))) return;
            entries.put(key, new Binding(expected.harness(), expected.cwd(), expected.nativeSessionId(),
                    expected.updatedAt(), tokens, window));
            writeAll(root, entries);
        }
    }

    /**
     * 查找该对话在当前引擎与工作目录下已绑定的原生会话 ID。
     * 切换引擎或工作目录变化时返回 empty，避免把不同引擎/目录的会话串在一起。
     */
    public static Optional<Binding> find(Path projectRoot, String chatSessionId, String harness, Path cwd) {
        if (projectRoot == null || isBlank(chatSessionId) || isBlank(harness) || cwd == null) {
            return Optional.empty();
        }
        String normCwd = cwd.toAbsolutePath().normalize().toString();
        synchronized (lockFor(projectRoot)) {
            Map<String, Binding> all = readAll(projectRoot);
            /* 按引擎分开存：Codex → Claude → Codex 来回切换时，各自的原生会话都还在，切回来接着用原来的上下文。
               旧格式（键只有 chatSessionId）仍兼容读取。 */
            Binding existing = all.get(key(chatSessionId, harness));
            if (existing == null) existing = all.get(chatSessionId);
            if (existing == null || isBlank(existing.nativeSessionId())) return Optional.empty();
            if (!harness.equals(existing.harness()) || !normCwd.equals(existing.cwd())) return Optional.empty();
            return Optional.of(existing);
        }
    }

    /**
     * 查找该对话在项目根下可用的原生会话绑定（供手动压缩上下文使用）：
     * 指定引擎时严格匹配，仅旧客户端未指定时取该会话最近更新的一条绑定。
     */
    public static Optional<Binding> findLatest(Path projectRoot, String chatSessionId, String preferredHarness) {
        if (projectRoot == null || isBlank(chatSessionId)) return Optional.empty();
        synchronized (lockFor(projectRoot)) {
            Map<String, Binding> all = readAll(projectRoot);
            if ("deepseek".equals(preferredHarness)) preferredHarness = "dsh-sdk";
            if (!isBlank(preferredHarness)) {
                Binding direct = all.get(key(chatSessionId, preferredHarness));
                if (direct != null && preferredHarness.equals(direct.harness()) && !isBlank(direct.nativeSessionId())) return Optional.of(direct);
            }
            Binding legacy = all.get(chatSessionId);
            if (legacy != null && !isBlank(legacy.nativeSessionId())
                    && (isBlank(preferredHarness) || preferredHarness.equals(legacy.harness()))) {
                return Optional.of(legacy);
            }
            if (!isBlank(preferredHarness)) return Optional.empty();
            String prefix = chatSessionId + KEY_SEPARATOR;
            return all.entrySet().stream()
                    .filter(e -> e.getKey().equals(chatSessionId) || e.getKey().startsWith(prefix))
                    .map(Map.Entry::getValue)
                    .filter(b -> b != null && !isBlank(b.nativeSessionId()))
                    .max(Comparator.comparing(b -> b.updatedAt() == null ? "" : b.updatedAt()));
        }
    }

    /** 记录或更新该对话绑定的原生会话 ID（原子写回，自动裁剪过旧条目）。 */
    public static void save(Path projectRoot, String chatSessionId, String harness, Path cwd, String nativeSessionId) {
        if (projectRoot == null || isBlank(chatSessionId) || isBlank(harness) || cwd == null || isBlank(nativeSessionId)) {
            return;
        }
        String normCwd = cwd.toAbsolutePath().normalize().toString();
        synchronized (lockFor(projectRoot)) {
            Map<String, Binding> all = readAll(projectRoot);
            Binding legacy = all.get(chatSessionId);
            if (legacy != null && harness.equals(legacy.harness())) all.remove(chatSessionId);
            all.put(key(chatSessionId, harness), new Binding(harness, normCwd, nativeSessionId, Instant.now().toString(), null, null));
            trim(all);
            writeAll(projectRoot, all);
        }
    }

    /** A failed resume invalidates only the affected engine, including its legacy binding. */
    public static void clear(Path projectRoot, String chatSessionId, String harness) {
        if (projectRoot == null || isBlank(chatSessionId) || isBlank(harness)) return;
        synchronized (lockFor(projectRoot)) {
            Map<String, Binding> all = readAll(projectRoot);
            var legacy = all.get(chatSessionId);
            boolean removed = all.remove(key(chatSessionId, harness)) != null;
            if (legacy != null && harness.equals(legacy.harness())) {
                all.remove(chatSessionId);
                removed = true;
            }
            if (removed) writeAll(projectRoot, all);
        }
    }

    /** 清除已失效的会话绑定（例如底层 CLI 缓存被清理导致 resume 失败时）。 */
    public static void clear(Path projectRoot, String chatSessionId) {
        if (projectRoot == null || isBlank(chatSessionId)) return;
        synchronized (lockFor(projectRoot)) {
            Map<String, Binding> all = readAll(projectRoot);
            boolean removed = all.remove(chatSessionId) != null;
            removed |= all.keySet().removeIf(k -> k.startsWith(chatSessionId + KEY_SEPARATOR));
            if (removed) {
                writeAll(projectRoot, all);
            }
        }
    }

    private static final String KEY_SEPARATOR = "::";

    static String key(String chatSessionId, String harness) {
        return chatSessionId + KEY_SEPARATOR + harness;
    }

    private static Map<String, Binding> readAll(Path projectRoot) {
        Map<String, Binding> result = new LinkedHashMap<>();
        Path file = safeFile(projectRoot);
        if (file == null || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return result;
        try {
            if (Files.size(file) > 256 * 1024) return result;
            JsonNode root = JSON.readTree(Files.readString(file));
            if (!root.isObject()) return result;
            root.fields().forEachRemaining(entry -> {
                JsonNode val = entry.getValue();
                if (!val.isObject()) return;
                String harness = val.path("harness").asText("");
                String cwd = val.path("cwd").asText("");
                String nativeId = val.path("nativeSessionId").asText("");
                String updatedAt = val.path("updatedAt").asText("");
                if (!harness.isBlank() && !cwd.isBlank() && !nativeId.isBlank()) {
                    result.put(entry.getKey(), new Binding(harness, cwd, nativeId, updatedAt,
                            val.hasNonNull("compactedTokens") ? val.path("compactedTokens").longValue() : null,
                            val.hasNonNull("compactedWindow") ? val.path("compactedWindow").longValue() : null));
                }
            });
        } catch (IOException | RuntimeException failure) {
            log.warn("读取原生会话绑定失败（将视为新会话）：{}", failure.getMessage());
        }
        return result;
    }

    private static void writeAll(Path projectRoot, Map<String, Binding> entries) {
        Path file = safeFile(projectRoot);
        if (file == null) return;
        Path temp = null;
        try {
            Files.createDirectories(file.getParent());
            ObjectNode root = JSON.createObjectNode();
            for (var item : entries.entrySet()) {
                Binding b = item.getValue();
                ObjectNode node = root.putObject(item.getKey());
                node.put("harness", b.harness());
                node.put("cwd", b.cwd());
                node.put("nativeSessionId", b.nativeSessionId());
                if (b.compactedTokens() != null) node.put("compactedTokens", b.compactedTokens());
                if (b.compactedWindow() != null) node.put("compactedWindow", b.compactedWindow());
                node.put("updatedAt", b.updatedAt() == null ? Instant.now().toString() : b.updatedAt());
            }
            temp = Files.createTempFile(file.getParent(), ".agent-sessions-", ".tmp");
            Files.writeString(temp, root.toPrettyString());
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException failure) {
            log.warn("保存原生会话绑定失败（非致命）：{}", failure.getMessage());
        } finally {
            if (temp != null) {
                try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
            }
        }
    }

    private static void trim(Map<String, Binding> entries) {
        if (entries.size() <= MAX_ENTRIES) return;
        var sorted = entries.entrySet().stream()
                .sorted(Comparator.comparing(e -> e.getValue().updatedAt() == null ? "" : e.getValue().updatedAt()))
                .toList();
        int toRemove = entries.size() - MAX_ENTRIES;
        for (int i = 0; i < toRemove; i++) {
            entries.remove(sorted.get(i).getKey());
        }
    }

    private static Path safeFile(Path projectRoot) {
        Path normRoot = projectRoot.toAbsolutePath().normalize();
        Path meta = normRoot.resolve(".fengmotion");
        if (Files.isSymbolicLink(meta)) return null;
        Path file = normRoot.resolve(RELATIVE_PATH);
        if (Files.isSymbolicLink(file)) return null;
        return file;
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
