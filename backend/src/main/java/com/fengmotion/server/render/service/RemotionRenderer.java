package com.fengmotion.server.render.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * 用统一的 Remotion 工程把「场景数据」渲染成 mp4。
 *
 * <p><strong>为什么是一个统一工程</strong>：每个项目单独装一套 Remotion 依赖，
 * 磁盘与安装时间会随项目数线性增长，版本也容易漂移。这里所有项目共用一个工程，
 * 差异全部通过 JSON props 表达 —— AI 只产出一份场景数据，不碰工程配置。</p>
 *
 * <p><strong>为什么用子进程而不是内嵌 JS 引擎</strong>：Remotion 渲染要起
 * Chromium 逐帧截图，是 CPU 密集且可能长时间运行的任务。放在独立进程里，
 * 超时可以整进程杀掉；跑在 JVM 里则没有可靠的中断手段。</p>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class RemotionRenderer {

    /** 渲染超时：默认 10 分钟。长片或高分辨率会更久，可通过配置调整。 */
    @Value("${fengmotion.remotion.timeout-seconds:600}")
    private long timeoutSeconds;

    /** Node 可执行文件。 */
    @Value("${fengmotion.remotion.node:node}")
    private String nodeBinary;

    /** 统一工程所在目录（含 render.mjs 与 src/）。 */
    @Value("${fengmotion.remotion.project-dir:}")
    private String projectDir;

    /** Remotion 依赖所在目录（复用桌面端的 node_modules，避免再装一套）。 */
    @Value("${fengmotion.remotion.node-modules:}")
    private String nodeModulesDir;

    /** Chromium 可执行文件；留空则由 Remotion 自行下载。 */
    @Value("${fengmotion.remotion.browser:}")
    private String browserExecutable;


    private final ObjectMapper json;

    /** 启动时清扫超过 2 小时的历史残留渲染临时副本（强杀/超时未能跑完 JS finally 遗留的 /tmp/fengmotion-render-*）。 */
    @jakarta.annotation.PostConstruct
    void cleanupStaleRenderTempDirs() {
        String tmp = System.getProperty("java.io.tmpdir");
        if (tmp == null || tmp.isBlank()) return;
        Path tmpDir = Path.of(tmp).toAbsolutePath().normalize();
        if (!Files.isDirectory(tmpDir, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return;
        long cutoffMs = System.currentTimeMillis() - TimeUnit.HOURS.toMillis(2);
        try (var stream = Files.list(tmpDir)) {
            for (Path candidate : stream.toList()) {
                String name = candidate.getFileName().toString();
                if (!name.startsWith("fengmotion-render-")) continue;
                if (Files.isSymbolicLink(candidate) || !Files.isDirectory(candidate, java.nio.file.LinkOption.NOFOLLOW_LINKS)) continue;
                try {
                    if (Files.getLastModifiedTime(candidate, java.nio.file.LinkOption.NOFOLLOW_LINKS).toMillis() >= cutoffMs) continue;
                    try (var walk = Files.walk(candidate)) {
                        for (Path p : walk.sorted(java.util.Comparator.reverseOrder()).toList()) {
                            try { Files.deleteIfExists(p); }
                            catch (java.nio.file.AccessDeniedException ro) { p.toFile().setWritable(true); Files.deleteIfExists(p); }
                        }
                    }
                } catch (IOException ignored) { }
            }
        } catch (IOException ignored) { }
    }

    /**
     * 渲染结果。
     *
     * @param outputPath    产物绝对路径
     * @param durationInFrames 总帧数
     * @param width         宽
     * @param height        高
     * @param fps           帧率
     */
    public record RenderResult(String outputPath, int durationInFrames, int width, int height, double fps, JsonNode sequences) {
        public RenderResult(String outputPath, int durationInFrames, int width, int height, int fps) {
            this(outputPath, durationInFrames, width, height, fps, null);
        }
    }

    public RenderResult render(JsonNode film, Path outputFile, String artifactPath) {
        try {
            RenderResult result = render(film, outputFile);
            JsonNode timeline = result.sequences();
            if (timeline == null || !timeline.isObject()) timeline = VideoTimeline.fromFilm(json, film);
            VideoTimeline.write(json, outputFile, artifactPath, timeline,
                    result.durationInFrames(), result.fps(), null, false);
            return result;
        } catch (RuntimeException failure) {
            try { VideoTimeline.discard(outputFile); } catch (IOException cleanup) { failure.addSuppressed(cleanup); }
            throw failure;
        }
    }

    /**
     * 把场景数据渲染成 mp4。
     *
     * @param film      影片数据（含 scenes/width/height/fps）
     * @param outputFile 输出文件绝对路径
     * @return 渲染结果
     * @throws ApiException 工程不可用、超时或渲染失败时抛出
     */
    public RenderResult render(JsonNode film, Path outputFile) {
        Path project = resolveProjectDir();
        String script = project.resolve("render.mjs").toString();

        Path propsFile = null;
        Path stdoutFile = null;
        Path stderrFile = null;
        try {
            Files.createDirectories(outputFile.getParent());
            // props 走临时文件而不是命令行参数：场景数据可能很长，
            // 命令行长度有系统上限，且引号转义极易出错
            propsFile = Files.createTempFile("fm-film-", ".json");
            Files.writeString(propsFile, film.toString(), StandardCharsets.UTF_8);

            List<String> command = new ArrayList<>();
            command.add(nodeBinary);
            command.add(script);
            command.add("--props");
            command.add(propsFile.toString());
            command.add("--out");
            command.add(outputFile.toString());
            if (browserExecutable != null && !browserExecutable.isBlank()) {
                command.add("--browser");
                command.add(browserExecutable);
            }

            // 使用文件接收两路输出，避免管道写满，也无需在计时等待前阻塞读取。
            stdoutFile = Files.createTempFile("fm-render-stdout-", ".log");
            stderrFile = Files.createTempFile("fm-render-stderr-", ".log");
            ProcessBuilder builder = new ProcessBuilder(command)
                    .directory(project.toFile())
                    .redirectOutput(stdoutFile.toFile())
                    .redirectError(stderrFile.toFile());
            if (nodeModulesDir != null && !nodeModulesDir.isBlank()) {
                builder.environment().put("FENGMOTION_NODE_MODULES", nodeModulesDir);
            }

            Process process = builder.start();
            try {
                if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) {
                    throw new ApiException(HttpStatus.GATEWAY_TIMEOUT, "render_timeout",
                            "渲染超时（超过 " + timeoutSeconds + " 秒）");
                }
            } finally {
                com.fengmotion.server.common.ProcessOutput.terminate(process);
            }
            String stdout = com.fengmotion.server.common.ProcessOutput.read(stdoutFile, 2_097_152).trim();
            String stderr = com.fengmotion.server.common.ProcessOutput.redact(
                    com.fengmotion.server.common.ProcessOutput.tail(stderrFile, 16384).trim());
            if (process.exitValue() != 0) throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY,
                    "render_failed", "渲染进程异常退出：" + tail(stderr, 400));
            log.info("render：node={} project={} stdout长度={} stderr长度={}",
                    nodeBinary, project, stdout.length(), stderr.length());
            return parseResult(stdout, stderr, outputFile);
        } catch (IOException failure) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed",
                    "无法启动渲染进程：" + failure.getMessage());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed", "渲染被中断");
        } finally {
            for (Path temporary : new Path[] {propsFile, stdoutFile, stderrFile}) {
                if (temporary == null) continue;
                try {
                    Files.deleteIfExists(temporary);
                } catch (IOException ignored) {
                    // 临时文件删不掉不影响结果
                }
            }
        }
    }

    /**
     * 解析渲染脚本的输出。
     *
     * @param stdout     标准输出，应为一行 JSON
     * @param stderr     标准错误，失败时用于说明原因
     * @param outputFile 期望的产物路径
     * @return 渲染结果
     */
    private RenderResult parseResult(String stdout, String stderr, Path outputFile) {
        JsonNode result;
        if (stdout.isEmpty()) {
            /* 空 stdout 不是「JSON 写坏了」，而是脚本没给出结果就退出了。
               报「无法解析」会把方向指错（代码本身没问题），
               所以这里如实说「没有输出」并把退出原因带出来。 */
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed",
                    "渲染脚本没有输出结果：" + tail(stderr, 400));
        }
        try {
            result = json.readTree(stdout);
        } catch (IOException malformed) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed",
                    "渲染脚本输出不是合法 JSON：" + tail(stderr, 400));
        }

        if (result == null || !result.isObject() || !result.path("ok").asBoolean(false)) {
            String reason = result == null ? tail(stderr, 400) : result.path("error").asText(tail(stderr, 400));
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "render_failed",
                    "渲染失败：" + reason);
        }
        RenderResultValidation.require(result, outputFile);

        return new RenderResult(
                outputFile.toString(),
                result.path("durationInFrames").asInt(0),
                result.path("width").asInt(0),
                result.path("height").asInt(0),
                result.path("fps").asDouble(0), result.path("sequences"));
    }

    /**
     * 取文本尾部若干字符，用于错误信息（完整日志太长，塞进响应不合适）。
     *
     * @param text  原文
     * @param limit 上限
     * @return 截断后的文本
     */
    private static String tail(String text, int limit) {
        if (text == null || text.isEmpty()) {
            return "（无详细输出）";
        }
        return text.length() <= limit ? text : "…" + text.substring(text.length() - limit);
    }

    /**
     * 定位统一 Remotion 工程目录。
     *
     * @return 工程绝对路径
     */
    private Path resolveProjectDir() {
        return RenderRuntimePaths.script(projectDir,"render.mjs").getParent();
    }
}
