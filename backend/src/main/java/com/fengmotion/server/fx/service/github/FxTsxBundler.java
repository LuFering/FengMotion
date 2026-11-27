package com.fengmotion.server.fx.service.github;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fengmotion.server.common.ProcessOutput;
import lombok.extern.slf4j.Slf4j;

/**
 * 把导入的 TSX 连同同仓库依赖合成单文件（第九轮 N-FE-C）：调用 classpath 里的 {@code fx-bundle/bundle-tsx.mjs}。
 *
 * <p>每条产出组件单文件（存进特效库）和预览包装（给出静帧用）。esbuild 只做语法转换与拼接，不执行仓库代码；
 * node 与 node_modules 用渲染同一套配置。打包失败不阻断导入：条目照常入库（存原文件），原因带给预览。</p>
 */
@Component
@Slf4j
public class FxTsxBundler {
    static final String RESOURCE = "/fx-bundle/bundle-tsx.mjs";

    @Value("${fengmotion.remotion.node:node}")
    private String nodeBinary;
    @Value("${fengmotion.remotion.node-modules:}")
    private String nodeModulesDir;

    private final ObjectMapper json;

    public FxTsxBundler(ObjectMapper json) {
        this.json = json;
    }

    /** 一条要打包的组件。root 为仓库快照根目录，entry 为组件文件，hint 为希望预览的导出名。 */
    public record Request(String id, Path root, Path entry, Path out, Path preview, String hint) { }

    /**
     * 结果。ok=false 时组件单文件也没出来（用原文件入库）；previewError 非空时组件单文件有，但预览包装没出来。
     */
    public record Result(boolean ok, int files, String exportName, String error, String previewError) {
        static Result failed(String error) { return new Result(false, 0, null, error, null); }
    }

    public Map<String, Result> bundle(List<Request> requests) {
        Map<String, Result> results = new HashMap<>();
        if (requests == null || requests.isEmpty()) return results;
        Path dir = null;
        try {
            dir = Files.createTempDirectory("fx-bundle-");
            Path script = dir.resolve("bundle-tsx.mjs");
            try (InputStream input = getClass().getResourceAsStream(RESOURCE)) {
                if (input == null) return fail(requests, "打包脚本缺失");
                Files.copy(input, script, StandardCopyOption.REPLACE_EXISTING);
            }
            ArrayNode list = json.createArrayNode();
            for (Request r : requests) {
                list.addObject().put("id", r.id()).put("root", r.root().toAbsolutePath().toString())
                        .put("entry", r.entry().toAbsolutePath().toString()).put("out", r.out().toAbsolutePath().toString())
                        .put("preview", r.preview().toAbsolutePath().toString()).put("hint", r.hint() == null ? "" : r.hint());
            }
            Path manifest = dir.resolve("manifest.json");
            json.writeValue(manifest.toFile(), list);
            Path out = dir.resolve("out.json");
            Path err = dir.resolve("err.log");
            ProcessBuilder builder = new ProcessBuilder(nodeBinary, script.toString(), manifest.toString())
                    .directory(dir.toFile()).redirectOutput(out.toFile()).redirectError(err.toFile());
            if (nodeModulesDir != null && !nodeModulesDir.isBlank()) builder.environment().put("FENGMOTION_NODE_MODULES", nodeModulesDir);
            Process process = builder.start();
            try {
                if (!process.waitFor(90, TimeUnit.SECONDS)) return fail(requests, "打包超时");
            } finally {
                ProcessOutput.terminate(process);
            }
            String stdout = ProcessOutput.read(out, 1_048_576).trim();
            String last = stdout.isEmpty() ? "" : stdout.substring(stdout.lastIndexOf('\n') + 1);
            JsonNode node = null;
            try { if (!last.isEmpty()) node = json.readTree(last); } catch (IOException malformed) { node = null; }
            if (node == null || !"bundled".equals(node.path("type").asText())) {
                String reason = node != null ? node.path("error").asText("打包失败")
                        : ProcessOutput.redact(ProcessOutput.tail(err, 600).trim());
                log.warn("导入组件打包失败：{}", reason);
                return fail(requests, reason.isBlank() ? "打包失败" : reason);
            }
            for (JsonNode r : node.path("results")) {
                String id = r.path("id").asText();
                results.put(id, new Result(r.path("ok").asBoolean(false), r.path("files").asInt(0),
                        r.hasNonNull("exportName") ? r.path("exportName").asText() : null,
                        r.hasNonNull("error") ? r.path("error").asText() : null,
                        r.hasNonNull("previewError") ? r.path("previewError").asText() : null));
            }
            for (Request r : requests) results.putIfAbsent(r.id(), Result.failed("打包没有返回结果"));
            return results;
        } catch (IOException failure) {
            return fail(requests, "无法启动打包：" + failure.getMessage());
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return fail(requests, "打包被中断");
        } finally {
            if (dir != null) FxGithubRepoCache.deleteTree(dir);
        }
    }

    private static Map<String, Result> fail(List<Request> requests, String reason) {
        Map<String, Result> results = new HashMap<>();
        for (Request r : requests) results.put(r.id(), Result.failed(reason));
        return results;
    }
}
