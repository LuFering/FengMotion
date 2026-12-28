package com.fengmotion.server.harness.client;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import com.fengmotion.server.harness.config.HarnessProperties;

/**
 * 启动 {@code dsh} 子进程。
 *
 * <p>本类只负责「把进程拉起来」以及「探测引擎是否可用」，不参与协议对话——
 * 协议由 {@link DshSdkSession} 处理。分开的原因是探测需要频繁做且要能失败，
 * 而对话是有状态的、昂贵的。</p>
 *
 * <p><strong>关于 {@code ELECTRON_RUN_AS_NODE}</p></strong>：这个环境变量会让 Electron
 * 退化成纯 Node，但本后端启动的是 {@code dsh} CLI（Node 程序），不经过 Electron，
 * 因此不受影响。仍显式清除它，是为了避免从 Electron 进程继承该变量时出现
 * 难以排查的行为差异。</p>
 */
@Component
public class DshLauncher {

    private static final org.slf4j.Logger LOG =
            org.slf4j.LoggerFactory.getLogger(DshLauncher.class);

    private final HarnessProperties properties;
    private final LocalApiUrl apiUrl;
    private final String configuredFfmpeg;

    public DshLauncher(HarnessProperties properties, LocalApiUrl apiUrl) {
        this(properties, apiUrl, "");
    }

    @Autowired
    public DshLauncher(HarnessProperties properties, LocalApiUrl apiUrl,
                       @Value("${fengmotion.asset.ffmpeg:}") String configuredFfmpeg) {
        this.properties = properties;
        this.apiUrl = apiUrl;
        this.configuredFfmpeg = configuredFfmpeg == null ? "" : configuredFfmpeg.strip();
    }

    /**
     * 启动一个新的 SDK 子进程。
     *
     * @return 已接管的进程通道
     * @throws IOException 无法启动时抛出（含 {@code dsh} 不在 PATH 的情形）
     */
    public DshProcess startSdk() throws IOException {
        List<String> command = new ArrayList<>();
        command.add(properties.getBin());
        command.add("--profile");
        command.add(properties.getProfile());

        Path patch = properties.patchPath();
        if (patch != null) {
            command.add("--patch");
            command.add(patch.toString());
        }

        // 挂载流式桥接插件：把 token 级帧转写到 stderr。用临时 patch 文件注入，
        // 不改用户自己的 profile —— 插件是后端的一部分，不该污染用户的 DSH 配置。
        Path plugin = properties.streamPluginPath();
        /* 这条日志必须保留：插件没挂上时界面上只是「没有逐字效果」，
           从任何其他地方都看不出是路径没解析到、还是 dsh 没接受 patch 参数。 */
        LOG.info("stream plugin: resolved={} exists={}", plugin,
                plugin != null && java.nio.file.Files.isRegularFile(plugin.resolve("index.js")));
        Path overlay = null;
        if (plugin != null) {
            overlay = resolvePluginOverlay(plugin);
            if (overlay != null) {
                command.add("--patch");
                command.add(overlay.toString());
                LOG.info("stream plugin: overlay={} argCount={}", overlay, command.size());
            } else {
                LOG.warn("stream plugin: overlay 写入失败，退回整段到达模式（无逐字效果）");
            }
        }

        ProcessBuilder builder = new ProcessBuilder(command)
                .directory(properties.workingDirectory().toFile())
                // stderr 单独排空；stdout 留给协议帧。
                .redirectErrorStream(false);

        Map<String, String> environment = builder.environment();
        environment.remove("ELECTRON_RUN_AS_NODE");
        // 清理 Electron/运行时可能注入的冲突 LD_LIBRARY_PATH，避免技能脚本调用 ffmpeg/python 时报系统动态库缺失
        environment.remove("LD_LIBRARY_PATH");
        // 项目指引里的接口示例用这个变量拼地址，见 LocalApiUrl
        apiUrl.applyTo(environment);
        applyBundledFfmpeg(environment);

        Process process = builder.start();
        try {
            return new DshProcess(process, false);
        } catch (IOException | RuntimeException failure) {
            com.fengmotion.server.common.ProcessOutput.terminate(process);
            throw failure;
        }
    }

    private static final java.util.concurrent.ConcurrentHashMap<Path, Path> PLUGIN_OVERLAYS =
            new java.util.concurrent.ConcurrentHashMap<>();

    /**
     * 解析并缓存一份可复用的流式插件 patch 文件（按规范化插件入口路径去重），
     * 避免每次启动 DSH 都新建并删除临时文件；JVM 退出时由 {@code deleteOnExit()} 自动清理。
     *
     * @param pluginDir 插件目录（含 index.js）
     * @return 可复用的 patch 路径；失败时 null
     */
    private Path resolvePluginOverlay(Path pluginDir) {
        Path entry = pluginDir.resolve("index.js").toAbsolutePath().normalize();
        if (!java.nio.file.Files.isRegularFile(entry)) {
            return null;
        }
        Path cached = PLUGIN_OVERLAYS.get(entry);
        if (cached != null && java.nio.file.Files.isRegularFile(cached)) {
            return cached;
        }
        return PLUGIN_OVERLAYS.compute(entry, (key, existing) -> {
            if (existing != null && java.nio.file.Files.isRegularFile(existing)) {
                return existing;
            }
            try {
                Path overlay = java.nio.file.Files.createTempFile("fengmotion-stream-", ".patch.yml");
                overlay.toFile().deleteOnExit();
                String content = """
                        - insert:
                            - id: fengmotion-stream
                              name: "%s"
                        """.formatted(key);
                java.nio.file.Files.writeString(overlay, content, java.nio.charset.StandardCharsets.UTF_8);
                return overlay;
            } catch (IOException failure) {
                return null;
            }
        });
    }

    private static void deleteQuietly(Path path) {
        if (path == null) return;
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) { }
    }

    /**
     * 若后端配置了随桌面端附带的 ffmpeg 可执行文件，将其父目录前置到子进程 PATH 并设置 FFMPEG，
     * 避免技能脚本优先命中缺动态库的系统 ffmpeg。
     */
    private void applyBundledFfmpeg(Map<String, String> environment) {
        if (configuredFfmpeg.isEmpty()) return;
        try {
            Path bin = Path.of(configuredFfmpeg);
            if (!bin.isAbsolute() || !Files.isRegularFile(bin)) return;
            Path dir = bin.toAbsolutePath().normalize().getParent();
            if (dir == null || !Files.isDirectory(dir)) return;
            environment.putIfAbsent("FFMPEG", bin.toAbsolutePath().normalize().toString());
            String sep = java.io.File.pathSeparator;
            String currentPath = environment.getOrDefault("PATH", "");
            String prefix = dir.toString();
            if (currentPath.isEmpty()) {
                environment.put("PATH", prefix);
            } else if (!currentPath.equals(prefix) && !currentPath.startsWith(prefix + sep)) {
                environment.put("PATH", prefix + sep + currentPath);
            }
        } catch (RuntimeException ignored) {
            // 配置路径非合法文件系统路径时不影响 dsh 启动
        }
    }

    /**
     * 探测引擎版本。
     *
     * <p>用 {@code dsh --version} 而不是 {@code --dump-config}：后者会加载整棵插件树，
     * 在配置有错时既慢又会失败，而版本探测只需要确认「命令存在且能跑」。</p>
     *
     * @return 版本字符串；探测失败时返回 null
     */
    public String probeVersion() {
        List<String> command = List.of(properties.getBin(), "--version");
        Path outputFile = null;
        Process process = null;
        try {
            outputFile = Files.createTempFile("fm-dsh-probe-", ".log");
            process = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .redirectOutput(outputFile.toFile())
                    .start();
            if (!process.waitFor(properties.getProbeTimeoutMs(), TimeUnit.MILLISECONDS)) {
                return null;
            }
            if (process.exitValue() != 0) {
                return null;
            }
            String text = com.fengmotion.server.common.ProcessOutput.read(outputFile, 65536).trim();
            return text.isEmpty() ? null : text;
        } catch (IOException | com.fengmotion.server.common.ApiException unavailable) {
            return null;
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        } finally {
            com.fengmotion.server.common.ProcessOutput.terminate(process);
            deleteQuietly(outputFile);
        }
    }

    /**
     * 判断 {@code dsh} 可执行文件是否可见。
     *
     * @return 配置里给的是绝对路径时检查文件存在；否则交给版本探测判定
     */
    public boolean isBinReachable() {
        Path configured = Path.of(properties.getBin());
        if (configured.isAbsolute()) {
            return Files.isExecutable(configured);
        }
        // 相对或裸命令名（例如 dsh）：不做 PATH 解析，交给 probeVersion 实测。
        return true;
    }
}
