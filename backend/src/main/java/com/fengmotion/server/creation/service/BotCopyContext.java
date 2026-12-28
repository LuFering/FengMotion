package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.harness.client.DshSdkSession.InlineImage;
import com.fengmotion.server.project.domain.Project;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;

/** 从已授权的本轮引用和派单时冻结的工作稿提取事实。不传路径、源码、URL 或整个项目文件。 */
record BotCopyContext(ObjectNode facts, List<InlineImage> images) {
    private record Item(String name, String purpose, Path file) {}

    static BotCopyContext build(ObjectMapper json, Project project, Path workspace, CreateRequest request,
                                ResourceContextBuilder.ResourceContext resources, String harness) throws IOException {
        var facts = json.createObjectNode().put("project", limit(project.name(), 120))
                .put("spec", ProjectCreationService.projectSpecNote(project))
                .put("constraints", limit(request.intent(), 1600));
        var draft = facts.putObject("draft");
        if (request.baseVersion() != null) draft.put("version", request.baseVersion());
        var config = workspace.resolve("film.config.json");
        if (regular(config) && Files.size(config) <= 256_000) {
            try {
                var data = json.readTree(config.toFile());
                for (var node : List.of(data, data.path("shotTimeline"), data.path("meta"))) {
                    for (String key : List.of("title", "compositionId", "width", "height", "durationInFrames", "fps")) {
                        if (node.path(key).isNumber()) draft.set(key, node.get(key));
                        else if (node.path(key).isTextual()) draft.put(key, limit(node.get(key).asText(), 96));
                    }
                    if (node.path("shots").isArray()) {
                        draft.put("shotCount", node.path("shots").size());
                        var titles = draft.putArray("shots");
                        for (var shot : node.path("shots")) {
                            var title = shot.path("title").asText(shot.path("text").asText(""));
                            if (!title.isBlank() && titles.size() < 16) titles.add(limit(title, 100));
                        }
                    }
                }
            } catch (com.fasterxml.jackson.core.JsonProcessingException ignored) { draft.put("config", "未能解析"); }
        }
        var inventory = new LinkedHashMap<String, Item>();
        var library = facts.putArray("library");
        if (resources != null) {
            for (var resource : resources.resolved()) {
                if ("upload".equals(resource.kind())) {
                    inventory.put(resource.path() == null ? resource.id() : resource.path(),
                            new Item(resource.label(), resource.usage(), null));
                } else if (library.size() < 20) library.addObject().put("name", limit(resource.label(), 100))
                        .put("purpose", limit(resource.usage(), 80));
            }
            for (var pending : resources.uploads())
                inventory.put(pending.fileId(), new Item(pending.name(), pending.purpose(), null));
        }
        for (String name : List.of(UploadReferences.FILM_DIR, UploadReferences.REFERENCE_DIR)) {
            var dir = workspace.resolve(name);
            if (Files.isSymbolicLink(dir.getParent()) || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) continue;
            try (var files = Files.list(dir)) {
                for (var file : files.filter(BotCopyContext::regular).sorted().toList()) {
                    String key = name + "/" + file.getFileName();
                    var old = inventory.get(key);
                    String purpose = name.equals(UploadReferences.REFERENCE_DIR) ? "仅参考"
                            : key.matches("(?i).*\\.(mp3|wav|m4a|aac|ogg|flac)$") ? "音频" : "入片素材";
                    inventory.put(key, old == null ? new Item(file.getFileName().toString(), purpose, file)
                            : new Item(old.name, old.purpose, file));
                }
            }
        }
        var list = facts.putArray("uploads");
        var images = new ArrayList<InlineImage>();
        boolean vision = "codex".equals(harness) || "claude".equals(harness);
        if (vision && request.previewImage() != null) {
            images.addAll(CreateAgentRunner.previewImages(request.previewImage()));
            facts.put("currentFrameImage", 1);
        }
        facts.put("uploadCount", inventory.size());
        for (var asset : inventory.values()) {
            if (list.size() >= 64) { facts.put("truncated", true); break; }
            var item = list.addObject().put("name", limit(asset.name, 140)).put("purpose", limit(asset.purpose, 80));
            if (!vision || images.size() >= 4 || asset.file == null || Files.size(asset.file) > 900_000) continue;
            var name = asset.file.getFileName().toString().toLowerCase(Locale.ROOT);
            if (!name.matches(".*\\.(png|jpe?g)$")) continue;
            var mime = name.endsWith(".png") ? "image/png" : "image/jpeg";
            try {
                images.addAll(CreateAgentRunner.previewImages("data:" + mime + ";base64," +
                        Base64.getEncoder().encodeToString(Files.readAllBytes(asset.file))));
                item.put("imageIndex", images.size());
            } catch (com.fengmotion.server.common.ApiException invalid) {
                item.put("preview", "不可用");
            }
        }
        return new BotCopyContext(facts, List.copyOf(images));
    }

    private static boolean regular(Path file) { return Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS); }
    private static String limit(String value, int size) {
        return value == null ? "" : value.substring(0, Math.min(value.length(), size));
    }
}
