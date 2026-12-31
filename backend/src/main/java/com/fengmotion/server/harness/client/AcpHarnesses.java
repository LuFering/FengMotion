package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ProcessOutput;
import com.fengmotion.server.harness.client.NativeHarnesses.Probe;
import com.fengmotion.server.harness.client.NativeHarnesses.RunResult;
import com.fengmotion.server.harness.client.NativeHarnesses.Selection;
import com.fengmotion.server.harness.domain.HarnessCapabilities;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import com.fengmotion.server.harness.domain.HarnessDescriptor.Status;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.harness.domain.PermissionMode;
import com.fengmotion.server.harness.service.HarnessService.ModelEntry;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.function.Consumer;
import java.util.function.Supplier;

/** Lightweight CLI discovery is separate from explicit, session-scoped ACP configuration. */
final class AcpHarnesses {
    @FunctionalInterface
    interface Launcher {
        ProcessBuilder build(String id, Path cwd, String argument) throws IOException;
    }

    private final Launcher launcher;
    private final ObjectMapper json;

    AcpHarnesses(Launcher launcher, ObjectMapper json) {
        this.launcher = launcher;
        this.json = json;
    }

    Probe probe(HarnessEngine engine, long timeoutMs) {
        String version = null;
        try {
            long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(Math.max(500, timeoutMs));
            var info = command(engine, "--version", deadline);
            if (info.exit != 0 || info.text.isBlank()) {
                return result(engine, null, Status.UNAVAILABLE, "启动失败，请检查安装和运行环境", "launch_failed", List.of());
            }
            version = info.text.lines().map(String::trim)
                    .filter(line -> line.matches("[\\w .+\\-]{1,80}") && line.matches(".*\\d+\\.\\d+.*"))
                    .findFirst().orElse(null);
            var catalog = command(engine, "models", deadline);
            String lower = catalog.text.toLowerCase(Locale.ROOT);
            if (lower.contains("sign in") || lower.contains("auth required") || lower.contains("please log in")) {
                return result(engine, version, Status.MISCONFIGURED, "请在终端登录 " + engine.id + " 后重新检测", "auth_required", List.of());
            }
            var models = catalog.exit == 0 ? parseModels(catalog.text) : List.<ModelEntry>of();
            if (models.isEmpty()) {
                return result(engine, version, Status.MISCONFIGURED, "未读到可用模型，请检查登录和模型配置", "catalog_unavailable", List.of());
            }
            return result(engine, version, Status.AVAILABLE, "已读取模型目录，实际调用时验证连接", null, models);
        } catch (java.io.FileNotFoundException ex) {
            return result(engine, version, Status.UNAVAILABLE, "未找到 " + engine.id + "，请检查安装和配置路径", "not_installed", List.of());
        } catch (TimeoutException ex) {
            return result(engine, version, Status.UNAVAILABLE, "检测超时，请重新检测", "timeout", List.of());
        } catch (IOException | java.nio.file.InvalidPathException ex) {
            return result(engine, version, Status.UNAVAILABLE, "请检查 " + engine.id + " 的安装路径和启动环境", "launch_failed", List.of());
        }
    }

    private Probe result(HarnessEngine engine, String version, Status status, String note, String reason, List<ModelEntry> models) {
        var capabilities = new HarnessCapabilities(HarnessCapabilities.Streaming.TOKEN,
                HarnessCapabilities.Cancel.GRACEFUL, true, true, true);
        return new Probe(new HarnessDescriptor(engine.id, engine.label, engine.kind, status, version, note, capabilities),
                models, Instant.now(), reason, false);
    }

    static List<ModelEntry> parseModels(String text) {
        var models = new LinkedHashMap<String, ModelEntry>();
        for (String line : text.split("\\R")) {
            String id = line.strip();
            if (id.length() > 256 || !id.matches("[\\w][\\w.:+/@-]*") || !id.contains("/") || id.endsWith("/")) continue;
            models.putIfAbsent(id, new ModelEntry(id, id, false, null, null, null));
            if (models.size() == 2000) break;
        }
        return List.copyOf(models.values());
    }

    private record Output(int exit, String text) { }

    private Output command(HarnessEngine engine, String argument, long deadline) throws IOException, TimeoutException {
        Process process = launcher.build(engine.id, Path.of(System.getProperty("java.io.tmpdir")), argument)
                .redirectErrorStream(true).start();
        int max = 1024 * 1024;
        FutureTask<byte[]> output = new FutureTask<>(() -> process.getInputStream().readNBytes(max + 1));
        Thread.startVirtualThread(output);
        try {
            process.getOutputStream().close();
            if (!process.waitFor(Math.max(0L, deadline - System.nanoTime()), TimeUnit.NANOSECONDS)) throw new TimeoutException();
            byte[] bytes = output.get(Math.max(0L, deadline - System.nanoTime()), TimeUnit.NANOSECONDS);
            if (bytes.length > max) throw new IOException("模型目录过大");
            return new Output(process.exitValue(), new String(bytes, StandardCharsets.UTF_8));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IOException("探测已取消", ex);
        } catch (java.util.concurrent.ExecutionException ex) {
            throw new IOException("无法读取模型目录", ex);
        } finally {
            ProcessOutput.terminate(process);
            output.cancel(true);
        }
    }

    private DshProcess open(String id, Path cwd) throws IOException {
        var builder = launcher.build(id, cwd, "acp");
        return new DshProcess(builder.redirectError(ProcessBuilder.Redirect.DISCARD).start(), true);
    }

    List<ModelEntry> options(String id, String model, Duration timeout) throws IOException {
        Path cwd = Files.createTempDirectory("fm-acp-options-");
        try {
            var process = open(id, cwd);
            try {
                return new AcpSession(process, json).options(cwd, model, timeout);
            } finally {
                process.close();
            }
        } finally {
            org.springframework.util.FileSystemUtils.deleteRecursively(cwd.toFile());
        }
    }

    /** Only for the registered OpenCode CLI in a fresh, empty working directory. */
    RunResult readText(Selection selection, Path cwd, String prompt, DshSdkSession.Listener listener,
                       Duration budget, String cancelKey) throws IOException {
        var builder = launcher.build(selection.harness(), cwd, "acp");
        var env = builder.environment();
        env.put("OPENCODE_DISABLE_PROJECT_CONFIG", "1");
        env.put("OPENCODE_DISABLE_EXTERNAL_SKILLS", "1");
        env.put("OPENCODE_CONFIG_CONTENT", "{\"permission\":{\"*\":\"deny\"},\"tools\":{\"*\":false}}");
        env.put("OPENCODE_PERMISSION", "{\"*\":\"deny\"}");
        var process = new DshProcess(builder.redirectError(ProcessBuilder.Redirect.DISCARD).start(), true);
        var session = new AcpSession(process, json, (root, tool) -> false);
        try (var registration = ActiveProcessRegistry.register(cancelKey, session::cancel, process::close)) {
            return session.run(selection, cwd, prompt, null, List.of(), listener, budget, null);
        } catch (Exception failure) {
            throw new IOException("只读分析中断", failure);
        } finally { process.close(); }
    }

    RunResult run(Selection selection, Path cwd, String prompt, Supplier<String> fallback,
                  List<DshSdkSession.InlineImage> images, DshSdkSession.Listener listener, Duration budget,
                  Consumer<DshProcess> registered, String resumeId, String cancelKey, boolean creation,
                  PermissionMode mode, ApprovalHandler handler) throws IOException {
        var builder = launcher.build(selection.harness(), cwd, "acp");
        builder.environment().put("OPENCODE_PERMISSION", "{\"*\":\"ask\"}");
        var process = new DshProcess(builder.redirectError(ProcessBuilder.Redirect.DISCARD).start(), true);
        var session = creation || mode == PermissionMode.PLAN ? new AcpSession(process, json, mode, handler)
                : new AcpSession(process, json, (root, tool) -> false);
        try {
            registered.accept(process);
            try (var registration = ActiveProcessRegistry.register(cancelKey, session::cancel, process::close)) {
                return session.run(selection, cwd, prompt, fallback, images, listener, budget, resumeId);
            } catch (IOException | RuntimeException ex) {
                throw ex;
            } catch (Exception ex) {
                throw new IOException("无法释放引擎任务", ex);
            }
        } finally {
            process.close();
        }
    }
}
