package com.fengmotion.server.render.service;

import com.fengmotion.server.project.service.ProjectFilmConfig;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.IntConsumer;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.util.FileSystemUtils;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 渲染项目级 Remotion 工程（agent 写的源码）。
 *
 * <p>与 {@link com.fengmotion.server.render.service.RemotionRenderer} 的分工：
 * 那个渲染内置 {@code Film} + scenes props；这个渲染项目自己的工程入口。
 * 两者共用同一份依赖与同一套踩坑处理（见 {@code render-shared.mjs}）。</p>
 *
 * <p><strong>超时是配置，不是产品规则</strong>：构建 + 渲染的耗时随项目规模与机器
 * 差别很大，写死一个值必然要么误杀要么白等。默认给短片一个保守值，可调。
 * 超时要能区分「超时」与「渲染失败」，并清理整棵进程树 —— 否则会留下
 * 一个占着 CPU 的 Chromium。</p>
 */
@Slf4j
@Component
@RequiredArgsConstructor
public class ProjectFilmRenderer {

    private final ObjectMapper json;

    /** Remotion 工程目录（含 render-project.mjs）。与内置渲染器共用同一配置项。 */
    @Value("${fengmotion.remotion.project-dir:}")
    private String remotionDir;

    /** node 可执行文件。 */
    @Value("${fengmotion.remotion.node:node}")
    private String nodeBinary;

    /** 依赖目录。 */
    @Value("${fengmotion.remotion.node-modules:}")
    private String nodeModules;

    /**
     * 浏览器可执行文件。留空时由渲染脚本查找：共享依赖旁已有且版本一致的浏览器，
     * 否则下载到固定用户缓存目录（FENGMOTION_BROWSER_CACHE 可覆盖），跨次复用。
     *
     * <p>2026-11-24 实测：此前 Remotion 把浏览器下进渲染临时副本、随副本删除，
     * 每次出片都重新下载约 92MB。</p>
     */
    @Value("${fengmotion.remotion.browser:}")
    private String browser;

    /**
     * 画质档位，对应渲染脚本的 {@code --quality}。
     *
     * <p>不叫 draft：{@code outputMode=draft} 已表示「AI 只改工作稿、不出片」。
     * PREVIEW 输出分辨率减半并放宽编码，回报的 composition 宽高不变，
     * 只用于不进入成片的预览（如镜头候选稿）。BACKGROUND 降低优先级和并发，超过 60 秒时进一步缩小画面、加快编码。</p>
     */
    public enum Quality {
        PREVIEW("preview"), FINAL("final"), BACKGROUND("background");

        private final String arg;

        Quality(String arg) { this.arg = arg; }

        public String arg() { return arg; }
    }

    /**
     * 渲染总时长下限（秒），默认 15 分钟。脚本报出帧数后，实际上限取
     * {@code max(本值, 300 + 帧数 × frame-budget-seconds)}。到期时仍在推进可按实测速度延长一次。
     */
    @Value("${fengmotion.remotion.project-timeout-seconds:900}")
    private long timeoutSeconds;

    /**
     * 连续多少秒 stderr 没有新输出即判定卡住；0 关闭。
     *
     * <p>渲染脚本每涨 5% 或每 5 秒写一行进度，打包和浏览器下载也有阶段行，
     * 所以 180 秒无输出基本可以断定进程卡死，不必等满总时长。</p>
     */
    @Value("${fengmotion.remotion.project-stall-seconds:180}")
    private long stallSeconds;

    /**
     * 每帧预算（秒），用于按帧数放宽总时长；0 关闭。
     * 2026-11-24 实测 Autumn 1920×1080 约 0.4 秒/帧，取 1 秒留余量。
     */
    @Value("${fengmotion.remotion.project-frame-budget-seconds:1.0}")
    private double frameBudgetSeconds;

    private static final java.util.regex.Pattern RENDER_FRAMES =
            java.util.regex.Pattern.compile("stage render (\\d+) frames");
    private static final java.util.regex.Pattern RENDER_PROGRESS = java.util.regex.Pattern.compile(
            "(?m)^progress (\\d{1,3})% frames \\d+/\\d+ encoded \\d+$");

    /**
     * 渲染一个项目工程。
     *
     * @param projectRoot 项目根目录
     * @param config      工程配置
     * @param output      输出文件
     * @return 渲染结果
     * @throws ApiException 超时、失败或环境缺失
     */
    public Result render(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output) {
        return render(projectRoot, config, output, Quality.FINAL);
    }

    /** 只转发渲染器报告的百分比，日志与工程路径留在本机。 */
    public Result renderWithProgress(Path root, ProjectFilmConfig.FilmConfig config, Path output, IntConsumer onProgress) {
        return renderWithProgress(root, config, output, Quality.FINAL, onProgress);
    }

    /** 按指定画质渲染并转发百分比进度。 */
    public Result renderWithProgress(Path root, ProjectFilmConfig.FilmConfig config, Path output,
                                     Quality quality, IntConsumer onProgress) {
        return run(root, config, output, null, quality == null ? Quality.FINAL : quality, false, null, null, onProgress);
    }

    /**
     * 按指定画质渲染项目工程。
     *
     * @param quality 画质档位；null 按 FINAL
     */
    public Result render(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output, Quality quality) {
        return run(projectRoot, config, output, null, quality == null ? Quality.FINAL : quality);
    }

    public Result inspectTimeline(Path projectRoot, ProjectFilmConfig.FilmConfig config) {
        return run(projectRoot, config, null, null, null);
    }

    /** 只读合成元数据（时长、尺寸、帧率），不渲染任何帧；需求核对用。 */
    public Result inspectMeta(Path projectRoot, ProjectFilmConfig.FilmConfig config) {
        return run(projectRoot, config, null, null, null, true);
    }

    public Result renderStill(Path root, ProjectFilmConfig.FilmConfig config, Path output, int frame) {
        if (frame < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "frame_out_of_range", "帧号不能为负数");
        return run(root, config, output, frame, null);
    }

    /**
     * 一次打包渲染多帧 PNG（出片前的可渲染性检查用，与 Agent 自检同一个 {@code --stills} 入口）。
     *
     * @param root   工程目录（Agent 的工作副本）
     * @param config 工程配置
     * @param frames 帧号（1–24 个）
     * @param outDir 输出目录：必须在工程目录内、不在源码目录里
     * @return 渲染结果（无视频产物）
     */
    public Result renderStills(Path root, ProjectFilmConfig.FilmConfig config, List<Integer> frames, Path outDir) {
        if (frames == null || frames.isEmpty() || frames.size() > 24 || frames.stream().anyMatch(f -> f == null || f < 0)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "frame_out_of_range", "需要 1–24 个非负帧号");
        }
        return run(root, config, null, null, null, false, frames, outDir, null);
    }

    /** quality 为 null 时不传 --quality（取帧、只读轨道不出视频）。 */
    private Result run(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output, Integer frame,
                       Quality quality) {
        return run(projectRoot, config, output, frame, quality, false);
    }

    private Result run(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output, Integer frame,
                       Quality quality, boolean metaOnly) {
        return run(projectRoot, config, output, frame, quality, metaOnly, null, null, null);
    }

    private Result run(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output, Integer frame,
                       Quality quality, boolean metaOnly, List<Integer> stills, Path stillsDir, IntConsumer onProgress) {
        return run(projectRoot, config, output, frame, quality, metaOnly, stills, stillsDir, onProgress, null);
    }

    public JsonNode inspectCaptionBounds(Path root, ProjectFilmConfig.FilmConfig config, JsonNode cues) {
        Path input = null;
        try {
            input = Files.createTempFile("fm-caption-cues-", ".json");
            json.writeValue(input.toFile(), cues);
            return run(root, config, null, null, null, false, null, null, null, input).sequences();
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "caption_input_failed", "无法准备字幕检查");
        } finally {
            deleteQuietly(input);
        }
    }

    private Result run(Path projectRoot, ProjectFilmConfig.FilmConfig config, Path output, Integer frame,
                       Quality quality, boolean metaOnly, List<Integer> stills, Path stillsDir, IntConsumer onProgress,
                       Path captionInput) {
        Path script = resolveScript();

        List<String> command = new ArrayList<>();
        command.add(nodeBinary);
        command.add(script.toString());
        command.add("--project");
        command.add(projectRoot.toString());
        command.add("--entry");
        command.add(config.entry());
        command.add("--composition");
        command.add(config.compositionId());
        if (captionInput != null) { command.add("--caption-cues"); command.add(captionInput.toString()); }
        if (frame != null) { command.add("--frame"); command.add(frame.toString()); }
        if (config.shotTimeline() != null) {
            command.add("--shot-timeline");
            command.add(json.valueToTree(config.shotTimeline()).toString());
        }
        if (stills != null) {
            command.add("--stills");
            command.add(stills.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(",")));
            command.add("--stills-format");
            command.add("png");
            command.add("--out-dir");
            command.add(stillsDir.toString());
        } else if (output == null) {
            command.add(metaOnly ? "--meta-only" : "--timeline-only");
            command.add("true");
        }
        if (browser != null && !browser.isBlank()) {
            command.add("--browser");
            command.add(browser);
        }

        Path stdoutFile = null;
        Path stderrFile = null;
        Path previewTemp = null;
        Process process = null;
        try {
            Path renderOutput = output;
            if (output != null) {
                Files.createDirectories(output.getParent());
                if (quality == Quality.PREVIEW || quality == Quality.BACKGROUND) {
                    // 中断会强杀 Node，JS 的 finally 可能来不及执行。工作副本、编码中间文件和
                    // Fast Start 写在 MP4 旁的临时文件统一放到本次预览独占的目录。
                    previewTemp = Files.createTempDirectory("fengmotion-render-");
                    renderOutput = previewTemp.resolve("preview.mp4");
                }
                command.add("--out");
                command.add(renderOutput.toString());
                if (frame == null && quality != null) {
                    command.add("--quality");
                    command.add(quality.arg());
                }
            }
            /* 输出重定向到文件而不是管道：bundle 与 Remotion 的日志很多，
               管道写满会阻塞子进程，表现为「渲染卡住」。 */
            stdoutFile = Files.createTempFile("fm-proj-render-out-", ".log");
            stderrFile = Files.createTempFile("fm-proj-render-err-", ".log");
            ProcessBuilder builder = new ProcessBuilder(command)
                    .directory(projectRoot.toFile())
                    .redirectOutput(stdoutFile.toFile())
                    .redirectError(stderrFile.toFile());
            if (nodeModules != null && !nodeModules.isBlank()) {
                builder.environment().put("FENGMOTION_NODE_MODULES", Path.of(nodeModules).toAbsolutePath().normalize().toString());
            }
            if (previewTemp != null) {
                for (String key : List.of("TMPDIR", "TEMP", "TMP")) {
                    builder.environment().put(key, previewTemp.toString());
                }
            }

            process = builder.start();
            String timedOut;
            try {
                timedOut = awaitRender(process, stderrFile, onProgress);
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                killTree(process);
                throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "render_interrupted",
                        "渲染被中断");
            }
            if (timedOut != null) {
                /* 超时必须杀掉整棵进程树：node 会拉起 Chromium，
                   只杀父进程会留下占满 CPU 的孤儿。 */
                killTree(process);
                String tail = com.fengmotion.server.common.ProcessOutput.redact(readTail(stderrFile));
                log.warn("项目工程渲染超时（{}）：{}", timedOut, tail);
                throw new ApiException(HttpStatus.GATEWAY_TIMEOUT, "render_timeout", timedOut);
            }

            String stdout = com.fengmotion.server.common.ProcessOutput.read(stdoutFile, 2_097_152).trim();
            String stderr = com.fengmotion.server.common.ProcessOutput.tail(stderrFile, 16384);
            Result result = parse(stdout, stderr, process.exitValue(), renderOutput, output);
            if (previewTemp != null) {
                try {
                    Files.move(renderOutput, output, StandardCopyOption.REPLACE_EXISTING);
                } catch (IOException failure) {
                    throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "preview_render_io", "无法保存预览视频");
                }
            }
            return result;
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "renderer_unavailable",
                    "无法启动渲染进程（需要 node）：" + failure.getMessage());
        } finally {
            killTree(process);
            deleteQuietly(stdoutFile);
            deleteQuietly(stderrFile);
            if (previewTemp != null) {
                try { FileSystemUtils.deleteRecursively(previewTemp); }
                catch (IOException failure) { log.warn("预览渲染临时目录清理失败", failure); }
            }
        }
    }

    /**
     * 等待渲染进程结束，同时按 stderr 增长判断是否仍在推进。
     *
     * @return null 表示正常结束；否则为给用户看的超时原因
     */
    private String awaitRender(Process process, Path stderrFile, IntConsumer onProgress) throws InterruptedException {
        long start = System.nanoTime();
        long limitSeconds = timeoutSeconds;
        boolean scaled = frameBudgetSeconds <= 0;
        boolean extended = false;
        int percent = -1;
        long lastAdvance = start;
        long lastSize = -1;
        long lastChange = start;
        for (;;) {
            if (process.waitFor(1, TimeUnit.SECONDS)) return null;
            long now = System.nanoTime();
            long size = sizeOf(stderrFile);
            if (size != lastSize) {
                lastSize = size;
                lastChange = now;
                String tail = progressTail(stderrFile);
                if (!scaled) {
                    Integer frames = renderFrames(tail);
                    if (frames != null) {
                        limitSeconds = Math.max(timeoutSeconds, 300 + (long) Math.ceil(frames * frameBudgetSeconds));
                        scaled = true;
                    }
                }
                int next = renderPercent(tail);
                if (next > percent) {
                    lastAdvance = now;
                    percent = next;
                    if (onProgress != null) onProgress.accept(next);
                }
            }
            if (stallSeconds > 0 && now - lastChange > TimeUnit.SECONDS.toNanos(stallSeconds)) {
                return "渲染卡住（连续 " + stallSeconds + " 秒没有进度输出）。可以调大 "
                        + "fengmotion.remotion.project-stall-seconds 后重试。";
            }
            if (now - start > TimeUnit.SECONDS.toNanos(limitSeconds)) {
                if (scaled && frameBudgetSeconds > 0 && !extended) {
                    long revised = progressDeadline(limitSeconds, percent, TimeUnit.NANOSECONDS.toSeconds(now - lastAdvance));
                    if (revised > limitSeconds) {
                        log.info("出片进度 {}%，总时限由 {} 秒延至 {} 秒", percent, limitSeconds, revised);
                        limitSeconds = revised;
                        extended = true;
                        continue;
                    }
                }
                return "渲染超时（超过 " + limitSeconds + " 秒）。可以调大 "
                        + "fengmotion.remotion.project-timeout-seconds 后重试。";
            }
        }
    }

    private static long sizeOf(Path file) {
        try {
            return Files.size(file);
        } catch (IOException unreadable) {
            return -1;
        }
    }

    /** 仅给最近仍在推进的渲染一次余量，按当前速度估计并留 25%，最多为原时限的两倍。 */
    static long progressDeadline(long limit, int percent, long secondsSinceAdvance) {
        if (percent <= 0 || percent >= 100 || secondsSinceAdvance > 60) return limit;
        return (long) Math.ceil(limit * Math.min(2.0, 125.0 / percent));
    }

    static int renderPercent(String tail) {
        int percent = -1;
        var matcher = RENDER_PROGRESS.matcher(tail);
        while (matcher.find()) {
            int value = Integer.parseInt(matcher.group(1));
            if (value <= 100) percent = Math.max(percent, value);
        }
        return percent;
    }

    private static String progressTail(Path file) {
        try {
            return com.fengmotion.server.common.ProcessOutput.tail(file, 16384);
        } catch (IOException unreadable) {
            return "";
        }
    }

    private static Integer renderFrames(String tail) {
        try {
            var matcher = RENDER_FRAMES.matcher(tail);
            return matcher.find() ? Integer.valueOf(matcher.group(1)) : null;
        } catch (NumberFormatException unreadable) {
            return null;
        }
    }

    /**
     * 解析渲染脚本输出。
     *
     * <p>stdout 只应有最后一行 JSON。解析不了时把 stderr 尾巴带出来 ——
     * 真正原因（缺依赖、esbuild 报错、入口语法错）都在那里，
     * 只回一句「输出不是 JSON」等于没有信息。</p>
     *
     * @param stdout    标准输出
     * @param stderr    标准错误
     * @param exitCode  退出码
     * @param renderOutput 脚本实际生成的文件
     * @param output    交给调用方的产物
     * @return 结果
     */
    private Result parse(String stdout, String stderr, int exitCode, Path renderOutput, Path output) {
        JsonNode node = null;
        int lastLine = stdout.lastIndexOf('\n');
        String candidate = lastLine >= 0 ? stdout.substring(lastLine + 1) : stdout;
        try {
            node = json.readTree(candidate);
        } catch (Exception ignored) {
            try {
                node = json.readTree(stdout);
            } catch (Exception alsoFailed) {
                node = null;
            }
        }

        if (exitCode != 0 || node == null || !node.path("ok").asBoolean(false)) {
            String reason = node != null ? node.path("error").asText("") : "";
            if (reason.isBlank()) reason = extractErrorReason(stderr);
            reason = com.fengmotion.server.common.ProcessOutput.redact(reason);
            if (reason.startsWith("frame_out_of_range:")) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "frame_out_of_range", reason);
            }
            log.warn("项目工程渲染失败 exit={} 原因={}", exitCode, reason);
            throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "render_failed",
                    "渲染失败：" + (reason.isBlank() ? "未得到可解析的输出" : reason));
        }

        RenderResultValidation.require(node, renderOutput);

        return new Result(
                output,
                node.path("durationInFrames").asInt(0),
                node.path("width").asInt(0),
                node.path("height").asInt(0),
                node.path("fps").asDouble(0),
                node.path("sequences"),
                node.path("dependencies"));
    }

    /**
     * 定位渲染脚本。
     *
     * @return 脚本路径
     */
    private Path resolveScript() {
        return RenderRuntimePaths.script(remotionDir,"render-project.mjs");
    }

    /**
     * 杀掉进程及其所有后代。
     *
     * @param process 进程
     */
    private void killTree(Process process) {
        com.fengmotion.server.common.ProcessOutput.terminate(process);
    }

    /**
     * 读日志尾部。
     *
     * @param file 文件
     * @return 末尾若干行
     */
    private String readTail(Path file) {
        try {
            return readTailFrom(com.fengmotion.server.common.ProcessOutput.tail(file, 4096));
        } catch (IOException unreadable) {
            return "";
        }
    }

    /**
     * 从渲染 stderr 中过滤正常的进度与版本行，优先提炼真正的错误主行与上下文。
     *
     * <p>例如 {@code stage bundle 6% / progress 1% ... Error: write EPIPE} 应直接返回
     * {@code Error: write EPIPE ...}，避免前端截断时只看到进度日志。</p>
     */
    static String extractErrorReason(String stderr) {
        if (stderr == null || stderr.isBlank()) return "";
        List<String> lines = new ArrayList<>();
        for (String rawLine : stderr.split("\\R")) {
            String line = rawLine.strip();
            if (line.isEmpty()) continue;
            if (line.matches("(?i)^stage\\s+.*$")
                    || line.matches("(?i)^progress\\s+\\d+%.*$")
                    || line.matches("^Node\\.js\\s+v[\\d.]+$")) {
                continue;
            }
            lines.add(line);
        }
        if (lines.isEmpty()) {
            String trimmed = stderr.trim();
            return trimmed.length() <= 800 ? trimmed : trimmed.substring(trimmed.length() - 800);
        }
        int errIdx = -1;
        for (int i = 0; i < lines.size(); i++) {
            if (lines.get(i).matches("^(?:[A-Z]\\w*Error|Error|Exception|FATAL|ERR!):.*$")) {
                errIdx = i;
                break;
            }
        }
        if (errIdx >= 0) {
            String joined = String.join("\n", lines.subList(errIdx, lines.size()));
            return joined.length() <= 800 ? joined : joined.substring(0, 800);
        }
        String joined = String.join("\n", lines);
        return joined.length() <= 800 ? joined : joined.substring(joined.length() - 800);
    }

    /**
     * 取文本最后几行。
     *
     * @param text 文本
     * @return 末尾最多 800 字
     */
    private String readTailFrom(String text) {
        String trimmed = text == null ? "" : text.trim();
        return trimmed.length() <= 800 ? trimmed : trimmed.substring(trimmed.length() - 800);
    }

    /**
     * 静默删除。
     *
     * @param path 路径
     */
    private void deleteQuietly(Path path) {
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 清理失败不影响结果
        }
    }

    /**
     * 渲染结果。
     *
     * @param output           产物路径
     * @param durationInFrames 时长帧数
     * @param width            宽
     * @param height           高
     * @param fps              帧率
     */
    public record Result(Path output, int durationInFrames, int width, int height, double fps, JsonNode sequences, JsonNode dependencies) {
        public Result(Path output, int durationInFrames, int width, int height, double fps, JsonNode sequences) {
            this(output, durationInFrames, width, height, fps, sequences, null);
        }
        public Result(Path output, int durationInFrames, int width, int height, int fps) {
            this(output, durationInFrames, width, height, fps, null, null);
        }
    }
}
