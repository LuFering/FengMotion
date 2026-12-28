package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * 记录每个对话最近一次发给原生会话的技能身份（{@code .fengmotion/session-skills.json}）。
 *
 * <p>续轮只发用户原话，技能说明只在首轮全量指令里；会话中途换技能或接入修订变化时，靠它判断要不要在续轮补发一次技能块。
 * 读写失败一律当作「没有记录」：多补发一次只是冗余，不会让模型拿错技能。</p>
 */
final class SkillSessionMarker {
    static final String RELATIVE_PATH = ".fengmotion/session-skills.json";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int MAX_ENTRIES = 64;

    private SkillSessionMarker() { }

    static synchronized String read(Path projectRoot, String chatSessionId) {
        if (projectRoot == null || chatSessionId == null || chatSessionId.isBlank()) return null;
        JsonNode root = load(projectRoot);
        JsonNode value = root.path(chatSessionId);
        return value.isTextual() ? value.asText() : null;
    }

    static synchronized void write(Path projectRoot, String chatSessionId, String signature) {
        if (projectRoot == null || chatSessionId == null || chatSessionId.isBlank() || signature == null) return;
        Path file = safeFile(projectRoot);
        if (file == null) return;
        JsonNode loaded = load(projectRoot);
        ObjectNode root = loaded instanceof ObjectNode object ? object : JSON.createObjectNode();
        if (signature.equals(root.path(chatSessionId).asText(null))) return;
        root.remove(chatSessionId);
        root.put(chatSessionId, signature);
        while (root.size() > MAX_ENTRIES) root.remove(root.fieldNames().next());
        Path temp = null;
        try {
            Files.createDirectories(file.getParent());
            temp = Files.createTempFile(file.getParent(), ".session-skills-", ".tmp");
            Files.writeString(temp, root.toPrettyString());
            Files.move(temp, file, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException ignored) {
            // 记录写不进去只会让下一轮多补发一次技能块
        } finally {
            if (temp != null) {
                try { Files.deleteIfExists(temp); } catch (IOException ignored) { }
            }
        }
    }

    private static JsonNode load(Path projectRoot) {
        Path file = safeFile(projectRoot);
        if (file == null || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return JSON.createObjectNode();
        try {
            if (Files.size(file) > 64 * 1024) return JSON.createObjectNode();
            JsonNode node = JSON.readTree(Files.readString(file));
            return node != null && node.isObject() ? node : JSON.createObjectNode();
        } catch (IOException | RuntimeException failure) {
            return JSON.createObjectNode();
        }
    }

    private static Path safeFile(Path projectRoot) {
        Path root = projectRoot.toAbsolutePath().normalize();
        if (Files.isSymbolicLink(root.resolve(".fengmotion"))) return null;
        Path file = root.resolve(RELATIVE_PATH);
        return Files.isSymbolicLink(file) ? null : file;
    }
}
