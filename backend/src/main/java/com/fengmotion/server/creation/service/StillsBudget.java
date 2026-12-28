package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import com.fengmotion.server.common.ApiException;

/** 每个创作轮次在后端计数。工程只持有临时编号，旧 JSON 只供独立工具与正式出片检查使用。 */
@Slf4j
public final class StillsBudget {
    public static final Path FILE = Path.of(".fengmotion", "stills-budget.json");
    public static final int DEFAULT_LIMIT = 12;
    public static final int DEFAULT_EDIT_LIMIT = 6;

    static final Path PERMIT = Path.of(".fengmotion", "stills-turn");
    private static final ConcurrentHashMap<String, Turn> ACTIVE = new ConcurrentHashMap<>();

    private StillsBudget() { }

    public record Usage(boolean ok, int used, int limit) { }

    static Turn open(Path workspace, boolean edit) {
        return open(workspace, limit(edit));
    }

    private static Path canonicalPath(Path path) {
        try {
            return path.toRealPath();
        } catch (IOException unavailable) {
            return path.toAbsolutePath().normalize();
        }
    }

    static Turn open(Path workspace, int limit) {
        Turn turn = new Turn(canonicalPath(workspace), limit);
        Path control = turn.root.resolve(".fengmotion");
        Path temp = null;
        try {
            if (Files.isSymbolicLink(control)) throw new IOException("预算目录不可用");
            Files.createDirectories(control);
            temp = Files.createTempFile(control, "stills-turn-", ".tmp");
            Files.writeString(temp, turn.permit);
            Files.move(temp, turn.root.resolve(PERMIT), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            ACTIVE.put(turn.permit, turn);
        } catch (IOException failure) {
            // 对话与非截帧操作仍可进行，缺少有效编号时受控截帧命令会拒绝执行。
            log.warn("未能启用本轮截帧自检：{}", failure.getMessage());
        } finally {
            if (temp != null) try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
        }
        return turn;
    }

    public static Usage consume(String permit, String project) {
        Turn turn = permit == null ? null : ACTIVE.get(permit);
        if (turn == null || project == null || project.isBlank()) throw invalid();
        try {
            Path supplied = Path.of(project);
            if (!supplied.isAbsolute() || !turn.root.equals(canonicalPath(supplied))) throw invalid();
        } catch (java.nio.file.InvalidPathException | SecurityException malformed) {
            throw invalid();
        }
        return turn.take();
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.FORBIDDEN, "stills_budget_inactive", "当前工作区没有有效的截帧轮次");
    }

    static final class Turn implements AutoCloseable {
        private final String permit = UUID.randomUUID().toString();
        private final Path root;
        private final int limit;
        private int used;

        private Turn(Path root, int limit) {
            this.root = root;
            this.limit = limit;
        }

        private synchronized Usage take() {
            if (ACTIVE.get(permit) != this) throw invalid();
            if (used >= limit) return new Usage(false, used, limit);
            return new Usage(true, ++used, limit);
        }

        synchronized int used() { return used; }

        @Override public synchronized void close() {
            if (!ACTIVE.remove(permit, this)) return;
            Path file = root.resolve(PERMIT);
            try {
                if (!Files.isSymbolicLink(file.getParent()) && Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)
                        && Files.size(file) == permit.length() && permit.equals(Files.readString(file))) {
                    Files.deleteIfExists(file);
                }
            } catch (IOException failure) {
                log.warn("清理已失效的截帧编号失败：{}", failure.getMessage());
            }
        }
    }

    /** 当前生效的上限。 */
    public static int limit(boolean edit) {
        return edit ? configured("fengmotion.stills.edit-limit", "FENGMOTION_STILLS_EDIT_LIMIT", DEFAULT_EDIT_LIMIT)
                : configured("fengmotion.stills.limit", "FENGMOTION_STILLS_LIMIT", DEFAULT_LIMIT);
    }

    /**
     * 在工作副本里写入预算（已用 0 次）。写不进去不阻断创作：截帧脚本找不到文件时会按默认上限重建。
     *
     * @param workspace 工作副本根
     * @param limit     上限
     */
    public static void write(Path workspace, int limit) {
        try {
            Path control = workspace.resolve(".fengmotion");
            if (Files.isSymbolicLink(control)) throw new IOException(".fengmotion 不能是符号链接");
            Files.createDirectories(control);
            Path target = workspace.resolve(FILE);
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) && !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
                throw new IOException("预算文件不是普通文件");
            }
            Path temp = Files.createTempFile(control, "stills-budget", ".tmp");
            Files.writeString(temp, "{\"limit\":" + limit + ",\"used\":0}\n");
            Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException | RuntimeException failure) {
            log.warn("写入自检上限失败，将由截帧脚本按默认上限处理：{}", workspace, failure);
        }
    }

    /**
     * 读出副本里已用的次数（写进日志与任务结果；读不到返回 -1）。
     *
     * @param workspace 工作副本根
     * @return 已用次数
     */
    public static int used(Path workspace) {
        try {
            Path file = workspace.resolve(FILE);
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 4096) return -1;
            var matcher = java.util.regex.Pattern.compile("\"used\"\\s*:\\s*(\\d+)").matcher(Files.readString(file));
            return matcher.find() ? Integer.parseInt(matcher.group(1)) : -1;
        } catch (IOException | RuntimeException failure) {
            return -1;
        }
    }

    private static int configured(String property, String env, int fallback) {
        String value = System.getProperty(property);
        if (value == null || value.isBlank()) value = System.getenv(env);
        if (value == null || value.isBlank()) return fallback;
        try {
            int parsed = Integer.parseInt(value.trim());
            return parsed >= 0 && parsed <= 100 ? parsed : fallback;
        } catch (NumberFormatException failure) {
            return fallback;
        }
    }
}
