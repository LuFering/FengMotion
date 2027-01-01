package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import com.fengmotion.server.common.ApiException;

import lombok.extern.slf4j.Slf4j;

/**
 * 试渲染辅助（供显式 Bot 审查任务使用）。
 */
@Slf4j
public final class RenderCheck {
    /** 检查帧的输出目录（相对工作副本）：以点开头，不进源码指纹、不写回。 */
    static final Path OUT_DIR = Path.of(".fengmotion", "render-check");
    /** 回灌与失败文案里报错的最大长度。 */
    static final int MAX_ERROR = 600;

    /** 说明代码本身有问题、值得让 Agent 修的错误码；其余（没有 node、被取消……）不是代码的问题，不回灌。 */
    private static final Set<String> CODE_FAILURES = Set.of("render_failed", "render_timeout",
            "film_config_missing", "film_config_invalid", "film_entry_missing", "film_entry_placeholder",
            "shot_timeline_invalid", "shot_timeline_required", "frame_out_of_range");

    private RenderCheck() { }

    /** 在工作副本里试渲染几帧；渲染不了就抛 {@link ApiException}（错误码见 {@link #CODE_FAILURES}）。 */
    @FunctionalInterface
    public interface Prober {
        /**
         * @param workspace 工作副本根
         * @return 实际渲染了哪些帧
         */
        List<Integer> probe(Path workspace);
    }

    /**
     * 一次检查的结果。
     *
     * @param passed    能渲染
     * @param skipped   没能检查（渲染环境本身不可用）：不拦出片，交给最终渲染如实报
     * @param error     精简报错（通过时为 null）
     * @param frames    渲染了哪些帧
     * @param elapsedMs 检查本身耗时（多次检查时累加）
     * @param followUp  是否已回灌给 Agent 修过一次
     */
    public record Result(boolean passed, boolean skipped, String error, List<Integer> frames, long elapsedMs, boolean followUp) {
        public Result {
            frames = frames == null ? List.of() : List.copyOf(frames);
        }

        /** 应当以失败结束（检查过且没通过）。 */
        public boolean failed() { return !passed && !skipped; }
    }

    /**
     * 检查的帧：首、中、尾（片子很短时去重）。
     *
     * @param durationInFrames 合成总帧数
     * @return 帧号
     */
    public static List<Integer> frames(int durationInFrames) {
        if (durationInFrames <= 0) return List.of(0);
        var frames = new LinkedHashSet<Integer>();
        frames.add(0);
        frames.add(durationInFrames / 2);
        frames.add(durationInFrames - 1);
        return List.copyOf(frames);
    }

    /**
     * 跑一次检查。预算文件在检查前后保持原样（见类说明）。
     *
     * @param prober    试渲染
     * @param workspace 工作副本根
     * @return 结果
     */
    public static Result run(Prober prober, Path workspace) {
        return run(prober, workspace, null);
    }

    /**
     * @param inspect 渲染成功后、删除检查帧之前，拿到帧目录（RC8 画面检查用）；可为 null
     */
    public static Result run(Prober prober, Path workspace, java.util.function.Consumer<Path> inspect) {
        long start = System.nanoTime();
        try {
            List<Integer> frames = prober.probe(workspace);
            if (inspect != null) inspect.accept(workspace.resolve(OUT_DIR));
            return new Result(true, false, null, frames, elapsed(start), false);
        } catch (ApiException failure) {
            CreationCancellation.requireRunning();
            if (!CODE_FAILURES.contains(failure.getCode())) {
                log.warn("试渲染检查没能执行（{}）：{}", failure.getCode(), failure.getMessage());
                return new Result(false, true, null, List.of(), elapsed(start), false);
            }
            return new Result(false, false, condense(failure.getMessage()), List.of(), elapsed(start), false);
        } finally {
            deleteTree(workspace.resolve(OUT_DIR));
        }
    }

    /** 去掉「渲染失败：」前缀、本机路径与多余行，截到 {@link #MAX_ERROR} 字。 */
    static String condense(String message) {
        if (message == null || message.isBlank()) return "渲染没有完成";
        String text = message.strip();
        if (text.startsWith("渲染失败：")) text = text.substring("渲染失败：".length()).strip();
        text = com.fengmotion.server.common.ProcessOutput.redact(text);
        /* 报错里偶尔带工作副本的绝对路径：只留最后两段，既能定位又不暴露本机目录。 */
        text = text.replaceAll("(?:[A-Za-z]:)?(?:[\\\\/][^\\\\/\\s:()（）]+){3,}[\\\\/]([^\\\\/\\s:()（）]+[\\\\/][^\\\\/\\s:()（）]+)", "$1");
        text = text.replaceAll("\\s*\\n\\s*", " ");
        return text.length() <= MAX_ERROR ? text : text.substring(0, MAX_ERROR) + "…";
    }

    private static long elapsed(long start) {
        return (System.nanoTime() - start) / 1_000_000;
    }

    private static void deleteTree(Path dir) {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return;
        try (var paths = Files.walk(dir)) {
            paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                try { Files.deleteIfExists(path); } catch (IOException ignored) { /* 副本随后整体删除 */ }
            });
        } catch (IOException ignored) {
            // 副本关闭时整体删除，这里清不掉不影响结果
        }
    }
}
