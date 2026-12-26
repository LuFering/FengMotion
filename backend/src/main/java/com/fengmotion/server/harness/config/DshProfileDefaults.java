package com.fengmotion.server.harness.config;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Set;

import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

/** 只提取 DSH 声明的默认路由。模型列表及实际可用性始终由 SDK 确认。 */
final class DshProfileDefaults {
    private record Route(String provider, String model) { }
    private static final Route LEGACY = new Route("agent2api-ecs", "deepseek-v4.1-flash");

    static void configure(HarnessProperties properties) {
        boolean auto = "auto".equals(properties.getPatch());
        if (auto) properties.setPatch(null);
        try {
            Route route = resolve(properties, auto);
            if (route == null) return;
            if (properties.getProvider() == null) properties.setProvider(route.provider());
            if (properties.getModel() == null && route.provider().equals(properties.getProvider())) {
                properties.setModel(route.model());
            }
        } catch (InvalidPathException ignored) {
            // 无效路径由引擎探测报告，不阻断其他引擎或后端启动。
        }
    }

    private static Route resolve(HarnessProperties properties, boolean auto) {
        // 显式补丁失效也不能转用其他 profile。旧安装可能只在补丁中注册 provider。
        if (properties.patchPath() != null) return route(read(properties.patchPath()), false);
        if (properties.getDshHome() == null) return null;
        Path home = Path.of(properties.getDshHome()).normalize();
        if (!home.isAbsolute()) return null;
        Path profiles = home.resolve("profiles");
        boolean sdk = "sdk".equals(properties.getProfile());
        Path desktop = profiles.resolve("desktop/cordis.patch.yml");
        if (auto && sdk && Files.exists(desktop)) {
            properties.setPatch(desktop.toString());
            return route(read(desktop), false);
        }
        // 活跃 profile 自行加载这层。只有默认 SDK 没有配置时才查找可共享的纯模型补丁。
        Path profile = profiles.resolve(properties.getProfile()).normalize();
        if (!profiles.equals(profile.getParent())) return null;
        Path patch = profile.resolve("cordis.patch.yml");
        List<?> entries = Files.notExists(patch) ? List.of() : read(patch);
        if (entries == null || !entries.isEmpty()) return route(entries, false);
        if (!auto || !sdk) return null;
        Path shared = profiles.resolve("acp/cordis.patch.yml");
        Route candidate = route(read(shared), true);
        if (candidate == null || (properties.getProvider() != null
                && !candidate.provider().equals(properties.getProvider()))) return null;
        properties.setPatch(shared.toString());
        return candidate;
    }

    private static List<?> read(Path file) {
        if (!Files.isRegularFile(file)) return null;
        LoaderOptions options = new LoaderOptions();
        options.setCodePointLimit(1_048_576);
        options.setMaxAliasesForCollections(10);
        options.setAllowDuplicateKeys(false);
        try (var input = Files.newBufferedReader(file)) {
            Object value = new Yaml(new SafeConstructor(options)).load(input);
            return value instanceof List<?> entries ? entries : null;
        } catch (IOException | RuntimeException ignored) {
            // 解析异常可能包含配置原文，不写入日志或响应。
            return null;
        }
    }

    private static Route route(List<?> entries, boolean shared) {
        if (entries == null || entries.isEmpty()) return null;
        Route route = null;
        boolean providerDeclared = false;
        for (Object item : entries) {
            if (!(item instanceof Map<?, ?> entry)) return null;
            boolean providerEntry = "llm-pi-ai".equals(entry.get("id"));
            boolean defaultEntry = "agent-default-model".equals(entry.get("id"));
            // 只复用模型配置，拒绝启动器、额外插件和插入指令。
            if (shared && ((!providerEntry && !defaultEntry) || !entry.keySet().equals(Set.of("id", "config"))
                    || !(entry.get("config") instanceof Map<?, ?>))) return null;
            if (providerEntry) providerDeclared = true;
            if (!defaultEntry) continue;
            if (route != null || !(entry.get("config") instanceof Map<?, ?> config)
                    || !(config.get("provider") instanceof String provider) || provider.isBlank()
                    || !(config.get("model") instanceof String model) || model.isBlank()) return null;
            route = new Route(provider.strip(), model.strip());
        }
        return route == null && !shared && providerDeclared ? LEGACY : route;
    }
}
