package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

import lombok.extern.slf4j.Slf4j;

/**
 * 截帧自检的硬上限（与 {@code remotion/stills-budget.mjs} 配套）。
 *
 * <p>Agent 开工前往工作副本写 {@code .fengmotion/stills-budget.json}；截帧脚本每调用一次记一次，
 * 用完即拒绝出帧并返回中文提示。文件在 .fengmotion 下：不进源码指纹、不随写回进入项目。</p>
 *
 * <p>上限：新建或整片推进默认 6 次，修改类（只改工作稿、带范围、精确目标）默认 3 次；
 * 可用系统属性 / 环境变量 {@code fengmotion.stills.limit}（FENGMOTION_STILLS_LIMIT）与
 * {@code fengmotion.stills.edit-limit}（FENGMOTION_STILLS_EDIT_LIMIT）调整。</p>
 */
@Slf4j
public final class StillsBudget {
    public static final Path FILE = Path.of(".fengmotion", "stills-budget.json");
    public static final int DEFAULT_LIMIT = 12;
    public static final int DEFAULT_EDIT_LIMIT = 6;

    private StillsBudget() { }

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
