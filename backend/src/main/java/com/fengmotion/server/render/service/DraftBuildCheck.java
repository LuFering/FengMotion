package com.fengmotion.server.render.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.project.service.ProjectFilmConfig;

import lombok.extern.slf4j.Slf4j;

/** 只检查已有 Remotion 工作稿。出片、关键帧自检与黑屏审核仍走原渲染链路。 */
@Slf4j
@Component
public class DraftBuildCheck {
    private final ProjectFilmConfig configs;
    private final String directory;
    private final String modules;
    private final String node;

    public DraftBuildCheck() {
        this(new ProjectFilmConfig(new com.fasterxml.jackson.databind.ObjectMapper()), "", "", "node");
    }

    @Autowired
    public DraftBuildCheck(ProjectFilmConfig configs,
            @Value("${fengmotion.remotion.project-dir:}") String directory,
            @Value("${fengmotion.remotion.node-modules:}") String modules,
            @Value("${fengmotion.remotion.node:node}") String node) {
        this.configs = configs;
        this.directory = directory;
        this.modules = modules;
        this.node = node;
    }

    public void verify(Path root) {
        if (Files.notExists(root.resolve(ProjectFilmConfig.FILE_NAME), LinkOption.NOFOLLOW_LINKS)) return;
        ProjectFilmConfig.FilmConfig config;
        try {
            config = configs.read(root);
        } catch (ApiException invalid) {
            if ("film_entry_placeholder".equals(invalid.getCode())) return;
            throw failed(ProcessOutput.redact(invalid.getMessage()));
        }
        if (config.shotTimeline() != null) return;
        Path output = null;
        Process process = null;
        try {
            Path script = RenderRuntimePaths.script(directory, "check-draft.mjs");
            output = Files.createTempFile("fm-draft-build-", ".txt");
            var builder = new ProcessBuilder(node, script.toString(), root.toAbsolutePath().normalize().toString(),
                    config.entry(), config.compositionId())
                    .redirectOutput(output.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
            if (!modules.isBlank()) builder.environment().put("FENGMOTION_NODE_MODULES", Path.of(modules).toAbsolutePath().normalize().toString());
            process = builder.start();
            if (!process.waitFor(10, TimeUnit.SECONDS)) {
                unavailable("超过 10 秒");
                return;
            }
            String message = ProcessOutput.redact(ProcessOutput.read(output, 4096)).strip();
            if (process.exitValue() == 2 && !message.isBlank()) throw failed(message);
            if (process.exitValue() != 0 || !("ok".equals(message) || "dynamic".equals(message))) {
                unavailable("检查器响应异常，退出码 " + process.exitValue());
                return;
            }
            if ("dynamic".equals(message)) log.info("工作稿静态打包已通过，动态合成 ID 需在实时预览或出片时确认");
        } catch (InterruptedException cancelled) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "creation_cancelled", "工作稿检查已中断");
        } catch (ApiException failure) {
            if (!"renderer_unavailable".equals(failure.getCode()) && !"process_output_too_large".equals(failure.getCode())) {
                throw failure;
            }
            unavailable(failure.getCode());
        } catch (IOException | java.nio.file.InvalidPathException | SecurityException failure) {
            unavailable(failure.getClass().getSimpleName());
        } finally {
            ProcessOutput.terminate(process);
            if (output != null) try { Files.deleteIfExists(output); } catch (IOException ignored) { }
        }
    }

    private static ApiException failed(String reason) {
        return new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "draft_build_failed",
                "工作稿编译检查失败，请修复后再预览。" + reason.substring(0, Math.min(480, reason.length())));
    }

    private static void unavailable(String reason) {
        log.warn("draft_check_unavailable 工作稿静态检查未完成（{}），继续保存，预览与出片仍需校验", reason);
    }
}
