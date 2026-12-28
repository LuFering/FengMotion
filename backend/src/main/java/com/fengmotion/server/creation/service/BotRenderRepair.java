package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.project.domain.ShotTimeline;
import com.fengmotion.server.project.service.ProjectFilmConfig;
import com.fengmotion.server.project.service.ProjectSourceLayout;
import com.fengmotion.server.render.service.RenderRuntimePaths;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InterruptedIOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** 在独立候选副本中核对入口和合成。静态结果仍须通过宿主的试渲，才能交付。 */
@Component
final class BotRenderRepair {
    private static final int FILE_LIMIT = 1_048_576;
    private static final String CONFIG = ProjectFilmConfig.FILE_NAME;
    private final ObjectMapper json;
    private final String directory, modules, node;

    BotRenderRepair(ObjectMapper json, @Value("${fengmotion.remotion.project-dir:}") String directory,
                    @Value("${fengmotion.remotion.node-modules:}") String modules,
                    @Value("${fengmotion.remotion.node:node}") String node) {
        this.json = json;
        this.directory = directory;
        this.modules = modules;
        this.node = node;
    }

    ObjectNode prepare(Path workspace, ObjectNode input) throws IOException {
        checkRunning();
        if (workspace == null) throw new IOException("未找到本次试渲的工程副本。");
        workspace = workspace.toAbsolutePath().normalize();
        Path file = workspace.resolve(CONFIG);
        ObjectNode config = readConfig(workspace, file);
        var files = sources(workspace);
        var entries = inspect(files);
        checkRunning();
        if (entries.isEmpty()) throw new IOException("未找到调用 Remotion registerRoot 的工程入口，请先检查源码。");
        String oldEntry = config.path("entry").asText("").trim();
        String oldId = config.path("compositionId").asText("").trim();
        String requested = option(input, "entry");
        // 条件注册等不确定情况不能成为自动切换入口的依据。
        if (!entries.containsKey(oldEntry) && requested.isEmpty() && entries.values().stream().anyMatch(List::isEmpty)) {
            throw uncertain();
        }
        List<String> paths = entries.keySet().stream().sorted().toList();
        String entry = select(paths, oldEntry, requested, "入口");
        if (entry == null) return question("entry", "工程里有多个渲染入口，这次试渲哪一个？", paths);
        List<String> ids = entries.get(entry);
        if (ids.isEmpty()) throw uncertain();
        String id = select(ids, oldId, option(input, "compositionId"), "合成");
        if (id == null) return question("compositionId", "这个入口注册了多个合成，这次试渲哪一个？", ids).put("entry", entry);

        var result = json.createObjectNode().put("entry", entry).put("compositionId", id);
        var changed = result.putArray("changedFiles");
        if (entry.equals(oldEntry) && id.equals(oldId)) return result.put("summary", "入口和合成与注册信息一致，配置保持原样。");
        if (!entry.equals(oldEntry)) config.put("entry", entry);
        if (!id.equals(oldId)) config.put("compositionId", id);
        replace(file, config);
        changed.add(CONFIG);
        return result.put("summary", "试渲入口为 " + entry + "，合成为 " + id + "。");
    }

    private static void checkRunning() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("入口核对已停止。");
    }

    private static IOException uncertain() {
        return new IOException("无法确认入口注册的全部合成，请检查根组件、重复注册或动态合成 ID。");
    }

    private static String option(ObjectNode input, String key) throws IOException {
        if (input == null || !input.hasNonNull(key)) return "";
        if (!input.get(key).isTextual()) throw new IOException("请从提供的入口或合成中选择一项。");
        return input.get(key).textValue().trim();
    }

    private static String select(List<String> choices, String current, String requested, String label) throws IOException {
        if (!requested.isEmpty() && !choices.contains(requested)) throw new IOException("所选" + label + "未在工程中注册，请重新选择。");
        if (choices.contains(current)) {
            if (!requested.isEmpty() && !current.equals(requested)) throw new IOException("当前" + label + "有效，修复任务不会切换" + label + "。");
            return current;
        }
        if (!requested.isEmpty()) return requested;
        return choices.size() == 1 ? choices.getFirst() : null;
    }

    private ObjectNode question(String field, String message, List<String> choices) {
        var result = json.createObjectNode().put("question", message).put("field", field);
        result.set("choices", json.valueToTree(choices));
        return result;
    }

    private ObjectNode readConfig(Path workspace, Path file) throws IOException {
        if (!Files.isDirectory(workspace, LinkOption.NOFOLLOW_LINKS) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) {
            throw new IOException("请先提供工程内的 film.config.json，工程和配置不能使用符号链接。");
        }
        ObjectNode config;
        try {
            config = json.readerFor(ObjectNode.class).with(DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY,
                    DeserializationFeature.FAIL_ON_TRAILING_TOKENS, DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS)
                    .readValue(text(file));
        } catch (IOException failure) {
            throw new IOException("无法读取 film.config.json，请检查 JSON 格式、重复字段和文件大小（最多 1 MiB）。");
        }
        if (config == null) throw new IOException("film.config.json 必须是 JSON 对象。");
        if (ShotTimeline.FORMAT.equals(config.path("format").textValue())) {
            throw new IOException("多镜头工程由工作台装配，不能自定义入口或合成。");
        }
        return config;
    }

    private static String text(Path file) throws IOException {
        try (var stream = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            byte[] bytes = stream.readNBytes(FILE_LIMIT + 1);
            if (bytes.length > FILE_LIMIT) throw new IOException("文件超过解析上限");
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
        }
    }

    private ObjectNode sources(Path workspace) throws IOException {
        var files = json.createObjectNode();
        List<Path> paths;
        try { paths = ProjectSourceLayout.files(workspace); }
        catch (IOException | UncheckedIOException | SecurityException failure) {
            throw new IOException("无法核对工程文件，请检查访问权限、符号链接或特殊文件。");
        }
        long size = 0;
        for (Path path : paths) {
            checkRunning();
            Path relative = workspace.relativize(path);
            String name = relative.toString().replace(java.io.File.separatorChar, '/');
            if (!name.matches(".+\\.(tsx|ts|jsx|js|mjs|cjs)") || name.endsWith(".d.ts")) continue;
            if (!ProjectSourceLayout.contains(relative) || name.contains("\\") || name.chars().anyMatch(Character::isISOControl)) {
                throw new IOException("工程源码路径无效，请检查文件名。");
            }
            String code;
            try { code = text(path); }
            catch (IOException | SecurityException failure) {
                throw new IOException("无法读取工程源码，请检查 UTF-8 编码和单文件大小（最多 1 MiB）。");
            }
            if (name.startsWith("src/") && code.contains(ProjectFilmConfig.STARTER_PLACEHOLDER)) {
                throw new IOException("工程仍带有起步骨架的占位标记，请先完成实际画面。");
            }
            size += code.getBytes(StandardCharsets.UTF_8).length;
            if (files.size() >= 512 || size > 8L * FILE_LIMIT) throw new IOException("源码超过本次核对范围（最多 512 个文件、共 8 MiB）。");
            files.put(name, code);
        }
        return files;
    }

    private Map<String, List<String>> inspect(ObjectNode files) throws IOException {
        Process process = null;
        try {
            Path script = RenderRuntimePaths.script(directory, "inspect-bot-compositions.mjs");
            var builder = new ProcessBuilder(node, script.toString()).redirectError(ProcessBuilder.Redirect.DISCARD);
            if (!modules.isBlank()) builder.environment().put("FENGMOTION_NODE_MODULES", Path.of(modules).toAbsolutePath().normalize().toString());
            process = builder.start();
            var parser = process;
            // 将读写管道一并纳入超时，解析器只收到已筛选的文本，不能自行遍历工作稿。
            var exchange = new FutureTask<>(() -> {
                try (var input = parser.getOutputStream()) { json.writeValue(input, files); }
                try (var output = parser.getInputStream()) {
                    byte[] bytes = output.readNBytes(FILE_LIMIT + 1);
                    if (bytes.length > FILE_LIMIT) throw new IOException();
                    return json.readValue(bytes, new TypeReference<Map<String, List<String>>>() {});
                }
            });
            Thread.startVirtualThread(exchange);
            var result = exchange.get(10, TimeUnit.SECONDS);
            if (!process.waitFor(1, TimeUnit.SECONDS) || process.exitValue() != 0 || result == null
                    || result.keySet().stream().anyMatch(key -> !files.has(key))) throw new IOException();
            return result;
        } catch (InterruptedException stopped) {
            Thread.currentThread().interrupt();
            throw new InterruptedIOException("入口核对已停止。");
        } catch (TimeoutException timeout) {
            throw new IOException("入口核对超时，请检查源码后重试。");
        } catch (ApiException | IOException | ExecutionException | IllegalArgumentException | SecurityException failure) {
            throw new IOException("源码解析器不可用，请检查 Node 和共享 Babel 依赖。");
        } finally { ProcessOutput.terminate(process); }
    }

    private void replace(Path file, ObjectNode config) throws IOException {
        try {
            Path temp = Files.createTempFile(file.getParent(), ".bot-repair-", ".tmp");
            try {
                byte[] bytes = (json.writerWithDefaultPrettyPrinter().writeValueAsString(config) + "\n").getBytes(StandardCharsets.UTF_8);
                if (bytes.length > FILE_LIMIT) throw new IOException();
                Files.write(temp, bytes);
                checkRunning();
                Files.move(temp, file, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
            } finally { Files.deleteIfExists(temp); }
        } catch (InterruptedIOException stopped) {
            throw stopped;
        } catch (IOException | SecurityException failure) {
            throw new IOException("未能写入候选配置，请检查文件大小和工程目录权限。");
        }
    }
}
