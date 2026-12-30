package com.fengmotion.server.project.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.LocalPrivacy;
import com.fengmotion.server.project.service.ProjectEnvironmentService.AssetEntry;
import com.fengmotion.server.project.service.ProjectEnvironmentService.LiveCaptureEntry;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.List;
import java.util.regex.Pattern;

/** 只从受控读取和真实 DOM 生成结构化事实，模型回复不参与序列化。 */
final class EnvironmentFacts {
    private static final ObjectMapper JSON = new ObjectMapper();
    static final Pattern ROUTE = Pattern.compile("\\b(?:path|route|href)\\s*[:=]\\s*['\"](/[^'\"\\s]{0,160})['\"]");
    static final Pattern COMPONENT = Pattern.compile("\\b(?:function|class|const)\\s+([A-Z][\\w$]{0,80})\\b");
    private static final Pattern IMPORT = Pattern.compile("\\bfrom\\s+['\"]([^'\"\\s]{1,180})['\"]");
    static final String INDEX = "env-fact-index.json", MAP = "interaction-map.json";

    private EnvironmentFacts() {}

    record Snapshot(String id, String displaySource, String syncedAt, List<AssetEntry> assets,
                    List<LiveCaptureEntry> liveCaptures, EnvironmentChanges.Diff refreshDiff) {}

    static ObjectNode build(Snapshot env, Path files, EnvironmentSource source, List<String> names) throws IOException {
        var facts = JSON.createObjectNode().put("authority", "fact").put("envId", env.id())
                .put("source", env.displaySource()).put("syncedAt", env.syncedAt());
        facts.set("assets", JSON.valueToTree(env.assets()));
        if (env.refreshDiff() != null) facts.set("refreshDiff", JSON.valueToTree(env.refreshDiff()));
        var sources = facts.putArray("sources");
        var topology = facts.putArray("topology");
        for (String path : names) {
            if (sources.size() >= 120 || Thread.currentThread().isInterrupted()) throw new IOException();
            var ref = sources.addObject().put("relativePath", path);
            try {
                var read = source.query("env_read", JSON.createObjectNode().put("relativePath", path));
                ref.put("truncated", read.path("truncated").asBoolean());
                int line = 0;
                for (var text : read.path("content").asText().lines().toList()) {
                    line++;
                    for (var pattern : new Pattern[]{ROUTE, COMPONENT, IMPORT}) {
                        var match = pattern.matcher(text);
                        while (match.find() && topology.size() < 400) {
                            topology.addObject().put("kind", pattern == ROUTE ? "route" : pattern == IMPORT ? "import" : "component")
                                    .put("name", match.group(1)).put("relativePath", path).put("line", line);
                        }
                    }
                }
            } catch (ApiException unavailable) {
                ref.put("unavailable", true);
            }
        }

        var map = JSON.createObjectNode().put("authority", "fact").put("envId", env.id());
        var states = map.putArray("states");
        String previous = null;
        for (var capture : env.liveCaptures()) {
            String id = capture.id();
            if (!validCapture(id)) throw EnvironmentSource.denied();
            var dom = load(files, "live-captures/" + id + "-dom.json");
            var state = states.addObject().put("id", id).put("label", capture.label()).put("theme", capture.theme())
                    .put("url", dom.path("url").asText()).put("domPath", capture.domPath()).put("imageStaticPath", capture.imageStaticPath());
            if (previous != null && id.substring(0, 12).equals(previous.substring(0, 12)))
                state.put("from", previous);
            previous = id;
            state.set("actions", dom.path("actions").isArray() ? dom.get("actions") : JSON.createArrayNode());
            var controls = state.putArray("controls");
            for (var node : dom.path("nodes")) {
                if (controls.size() == 120) break;
                String name = node.path("label").asText(node.path("text").asText(""));
                if (!name.isBlank() && node.path("rect").isObject())
                    controls.addObject().put("name", name).put("role", node.path("role").asText(node.path("tag").asText()))
                            .set("rect", node.get("rect"));
            }
        }
        save(files, MAP, map);
        save(files, INDEX, facts);
        return pair(facts, map);
    }

    static boolean validCapture(String id) {
        return id != null && id.matches("cap-[a-f0-9]{8}(-[2-8])?");
    }

    static ObjectNode read(Path files) throws IOException {
        return pair(load(files, INDEX), load(files, MAP));
    }

    private static ObjectNode pair(JsonNode facts, JsonNode interactions) {
        var pair = JSON.createObjectNode();
        pair.set("index", facts);
        pair.set("interactions", interactions);
        return pair;
    }

    private static JsonNode load(Path files, String name) throws IOException {
        Path file = files.resolve(name);
        EnvironmentSource.noLinks(files, file);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 2_000_000) throw new IOException();
        var value = JSON.readTree(Files.readString(file));
        if (!value.isObject() || (!name.startsWith("live-captures/") && !"fact".equals(value.path("authority").asText()))) throw new IOException();
        return LocalPrivacy.scrub(value);
    }

    private static void save(Path files, String name, ObjectNode data) throws IOException {
        Path temp = Files.createTempFile(files, ".facts-", ".tmp");
        try {
            Files.writeString(temp, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(LocalPrivacy.scrub(data)));
            Files.move(temp, files.resolve(name), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(temp);
        }
    }
}
