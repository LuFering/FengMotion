package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.http.HttpStatus;

import com.fengmotion.server.common.ApiException;

import lombok.extern.slf4j.Slf4j;

/**
 * 出片前的可渲染性检查（第九轮 F1）。
 *
 * <p>实测有一轮 Agent 在模块顶层用了下方才声明的组件，一帧都没截就交付，最终渲染报
 * 「Cannot access 'Hatch' before initialization」，用户白等几分钟拿到失败。这里在写回、出片之前，
 * 用和自检同一个截帧入口在工作副本里渲染首、中、尾 3 帧：打包、选合成、页面求值都走一遍，
 * 能渲染的代码几乎都能过，渲染不了的在几十秒内就暴露。</p>
 *
 * <p><strong>不占 Agent 的自检次数</strong>：截帧脚本按 {@code .fengmotion/stills-budget.json} 计数。
 * 检查前把这个文件原样存下，临时换成「只许 1 次」，检查完原样放回（原来没有就删掉）——
 * 检查用完不扣额度；Agent 的额度用完了，检查照样能跑。没有给脚本加「跳过计数」开关：
 * 那个开关 Agent 也看得见、用得上，硬上限就形同虚设。</p>
 *
 * <p>失败时把精简的报错（一句错误 + 出错文件行）回灌给 Agent 修一次（与需求核对的「回灌一轮」同一做法）；
 * 修完再检查，仍失败就以失败结束，文案说白话，改动保留在工作稿里。</p>
 */
@Slf4j
public final class RenderCheck {
    /** 检查帧的输出目录（相对工作副本）：以点开头，不进源码指纹、不写回，也不算进 qa/passes 轮次。 */
    static final Path OUT_DIR = Path.of(".fengmotion", "render-check");
    /** 失败时的错误码（契约 creation：出片前检查未通过）。 */
    public static final String FAILED = "render_check_failed";
    /** 回灌与失败文案里报错的最大长度：太长的栈只会淹没第一行。 */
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

        /** 回灌修过一次之后的结果：耗时累加上一轮检查的。 */
        Result afterFollowUp(Result first) {
            return new Result(passed, skipped, error, frames, elapsedMs + (first == null ? 0 : first.elapsedMs()), true);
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
        BudgetSnapshot budget = BudgetSnapshot.take(workspace);
        try {
            List<Integer> frames = prober.probe(workspace);
            if (inspect != null) inspect.accept(workspace.resolve(OUT_DIR));
            return new Result(true, false, null, frames, elapsed(start), false);
        } catch (ApiException failure) {
            CreationCancellation.requireRunning();
            if (!CODE_FAILURES.contains(failure.getCode())) {
                log.warn("出片前检查没能执行（{}），交给最终渲染：{}", failure.getCode(), failure.getMessage());
                return new Result(false, true, null, List.of(), elapsed(start), false);
            }
            return new Result(false, false, condense(failure.getMessage()), List.of(), elapsed(start), false);
        } finally {
            budget.restore();
            deleteTree(workspace.resolve(OUT_DIR));
        }
    }

    /** 回灌给 Agent 的指令：报了什么错、怎么修、修完怎么确认。 */
    public static String followUpInstruction(String error) {
        return "\n\n## 出片前检查没通过：画面渲染不出来，请修好再结束\n\n"
                + "后端在出片前试渲染了开头、中间、结尾几帧，渲染直接报错：\n\n```\n" + error + "\n```\n\n"
                + "- 先打开报错里写的文件和行，按报错改：比如「Cannot access 'X' before initialization」通常是"
                + "在模块顶层（组件函数外面）用到了下方才声明的组件或常量——把用到它的地方挪进组件函数里，或把声明挪到使用之前；\n"
                + "- 只修让它渲染不出来的问题，不要借机改画面设计；\n"
                + "- 改完用自检截帧命令截一帧确认能出图（这次截帧照常计入自检次数；次数已用完就直接结束，后端会再检查一次）；\n"
                + "- 回复照常用画面语言写，不要提这次检查和报错。\n";
    }

    /**
     * 回灌后仍渲染不出来时的失败：白话说明，附精简报错，改动保留在工作稿里。
     *
     * @param result 最后一次检查
     * @return 异常
     */
    public static ApiException failure(Result result) {
        String message = "这一版的画面代码有错误，渲染不出来；已经自动让 AI 修过一次，还是没修好，所以这一轮没有出片。"
                + "这一轮的改动保留在工作稿里，可以接着描述问题让 AI 再改，或在工作台查看。"
                + (result.error() == null ? "" : "（报错：" + result.error() + "）");
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, FAILED, message,
                result.error() == null ? Map.of() : Map.of("error", result.error()));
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

    /** 自检预算文件的原样快照。 */
    private record BudgetSnapshot(Path file, byte[] original) {
        static BudgetSnapshot take(Path workspace) {
            Path file = workspace.resolve(StillsBudget.FILE);
            byte[] original = null;
            try {
                if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) && Files.size(file) <= 4096) original = Files.readAllBytes(file);
            } catch (IOException unreadable) {
                original = null;
            }
            /* 临时额度只够这一次检查：即使 Agent 的额度已经用完，检查也能出帧。 */
            StillsBudget.write(workspace, 1);
            return new BudgetSnapshot(file, original);
        }

        void restore() {
            try {
                if (Files.isSymbolicLink(file.getParent())) return;
                if (original == null) {
                    Files.deleteIfExists(file);
                    return;
                }
                Path temp = Files.createTempFile(file.getParent(), "stills-budget", ".restore");
                Files.write(temp, original);
                Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (IOException | RuntimeException failure) {
                log.warn("出片前检查后未能还原自检计数：{}", failure.getMessage());
            }
        }
    }
}
