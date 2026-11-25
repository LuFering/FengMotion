package com.fengmotion.server.fx.service.preview;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.render.service.RenderRuntimePaths;
import lombok.RequiredArgsConstructor;

/**
 * 启动 {@code render-fx-preview.mjs}：读场景清单（--list）与常驻渲染进程（--worker）。
 *
 * <p>与出片共用 {@code fengmotion.remotion.*} 配置（node、工程目录、依赖目录、浏览器），
 * 打包态由桌面壳传入，开发态按 user.dir 推断。</p>
 */
@Component
@RequiredArgsConstructor
public class FxPreviewRuntime {
    static final String SCRIPT = "render-fx-preview.mjs";

    @Value("${fengmotion.remotion.node:node}")
    private String nodeBinary;
    @Value("${fengmotion.remotion.project-dir:}")
    private String projectDir;
    @Value("${fengmotion.remotion.node-modules:}")
    private String nodeModulesDir;
    @Value("${fengmotion.remotion.browser:}")
    private String browserExecutable;

    private final ObjectMapper json;

    /** 一条可渲染的原始场景；project + path 与特效条目的 sourceProject + sourcePath 一致。 */
    public record Scene(String key, String project, String path, String fingerprint) { }

    /** 读场景清单与指纹（不打包、不开浏览器，实测约 0.1 秒）。 */
    public List<Scene> list() {
        Path script = RenderRuntimePaths.script(projectDir, SCRIPT);
        Path out = null;
        Path err = null;
        try {
            out = Files.createTempFile("fx-preview-list-", ".json");
            err = Files.createTempFile("fx-preview-list-", ".log");
            Process process = builder(script, List.of("--list"))
                    .redirectOutput(out.toFile()).redirectError(err.toFile()).start();
            try {
                if (!process.waitFor(60, TimeUnit.SECONDS)) throw unavailable("读取场景清单超时");
            } finally {
                ProcessOutput.terminate(process);
            }
            String stdout = ProcessOutput.read(out, 4_194_304).trim();
            String last = stdout.isEmpty() ? "" : stdout.substring(stdout.lastIndexOf('\n') + 1);
            JsonNode result = null;
            try { if (!last.isEmpty()) result = json.readTree(last); } catch (IOException malformed) { result = null; }
            if (result == null || !"catalog".equals(result.path("type").asText())) {
                String reason = result != null ? result.path("error").asText()
                        : ProcessOutput.redact(ProcessOutput.tail(err, 1200).trim());
                throw unavailable("读取场景清单失败：" + reason);
            }
            List<Scene> scenes = new ArrayList<>();
            for (JsonNode scene : result.path("scenes")) {
                String project = scene.path("project").asText();
                String path = scene.path("path").asText();
                String fingerprint = scene.path("fingerprint").asText();
                if (project.isEmpty() || path.isEmpty() || !fingerprint.matches("[a-f0-9]{64}")) continue;
                scenes.add(new Scene(FxPreviewStore.key(project, path), project, path, fingerprint));
            }
            return scenes;
        } catch (IOException failure) {
            throw unavailable("无法启动预览渲染：" + failure.getMessage());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable("读取场景清单被中断");
        } finally {
            for (Path temporary : new Path[] {out, err}) {
                if (temporary == null) continue;
                try { Files.deleteIfExists(temporary); } catch (IOException ignored) { /* 临时文件删不掉不影响结果 */ }
            }
        }
    }

    /**
     * 导入的 TSX 出静帧（--stills）。清单每项 {id, name, file, out}；返回脚本的 results 数组（每项 id / ok / error）。
     * 依赖不全的条目脚本会直接跳过并写明原因，不会硬渲染。
     */
    public JsonNode stills(Path manifest, long timeoutSeconds) {
        Path script = RenderRuntimePaths.script(projectDir, SCRIPT);
        Path out = null;
        Path err = null;
        try {
            out = Files.createTempFile("fx-stills-", ".json");
            err = Files.createTempFile("fx-stills-", ".log");
            List<String> args = new ArrayList<>(List.of("--stills", manifest.toString()));
            if (browserExecutable != null && !browserExecutable.isBlank()) { args.add("--browser"); args.add(browserExecutable); }
            Process process = builder(script, args).redirectOutput(out.toFile()).redirectError(err.toFile()).start();
            try {
                if (!process.waitFor(timeoutSeconds, TimeUnit.SECONDS)) throw unavailable("出静帧超时");
            } finally {
                ProcessOutput.terminate(process);
            }
            String stdout = ProcessOutput.read(out, 1_048_576).trim();
            String last = stdout.isEmpty() ? "" : stdout.substring(stdout.lastIndexOf('\n') + 1);
            JsonNode result = null;
            try { if (!last.isEmpty()) result = json.readTree(last); } catch (IOException malformed) { result = null; }
            if (result == null || !"stills".equals(result.path("type").asText())) {
                String reason = result != null ? result.path("error").asText()
                        : ProcessOutput.redact(ProcessOutput.tail(err, 1200).trim());
                throw unavailable("出静帧失败：" + reason);
            }
            return result.path("results");
        } catch (IOException failure) {
            throw unavailable("无法启动静帧渲染：" + failure.getMessage());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw unavailable("出静帧被中断");
        } finally {
            for (Path temporary : new Path[] {out, err}) {
                if (temporary == null) continue;
                try { Files.deleteIfExists(temporary); } catch (IOException ignored) { /* 临时文件删不掉不影响结果 */ }
            }
        }
    }

    /** 启动常驻渲染进程：stdin 收命令、stdout 回报 JSON 行，stderr 写到 log（每次启动覆盖）。 */
    public Process startWorker(Path log) throws IOException {
        Path script = RenderRuntimePaths.script(projectDir, SCRIPT);
        List<String> args = new ArrayList<>(List.of("--worker"));
        if (browserExecutable != null && !browserExecutable.isBlank()) {
            args.add("--browser");
            args.add(browserExecutable);
        }
        Files.createDirectories(log.getParent());
        return builder(script, args).redirectError(log.toFile()).start();
    }

    private ProcessBuilder builder(Path script, List<String> args) {
        List<String> command = new ArrayList<>();
        command.add(nodeBinary);
        command.add(script.toString());
        command.addAll(args);
        ProcessBuilder builder = new ProcessBuilder(command).directory(script.getParent().toFile());
        if (nodeModulesDir != null && !nodeModulesDir.isBlank()) {
            builder.environment().put("FENGMOTION_NODE_MODULES", nodeModulesDir);
        }
        return builder;
    }

    private static ApiException unavailable(String message) {
        return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "fx_preview_unavailable", message);
    }
}
