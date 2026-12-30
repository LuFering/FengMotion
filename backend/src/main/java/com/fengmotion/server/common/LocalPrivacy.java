package com.fengmotion.server.common;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fasterxml.jackson.databind.node.TextNode;

import java.nio.file.Path;
import java.util.regex.Pattern;

/** 本机路径和身份仅供宿主解析，不能经模型、回执或项目快照传播。 */
public final class LocalPrivacy {
    private LocalPrivacy() {}
    private static final Pattern PATH = Pattern.compile(
            "(?i)(?:(?<![a-z])[a-z]:[\\\\/]|\\\\\\\\|/(?:home|users|private|tmp|var|opt|root|usr|etc|mnt|volumes|srv|workspace|data|applications|system)/)[^\\s\"'<>]+");
    private static final String USER_NAME = System.getProperty("user.name", "").trim();
    private static final Pattern USER = USER_NAME.isEmpty()
            ? null
            : Pattern.compile("(?i)(?<![\\p{L}0-9_])" + Pattern.quote(USER_NAME) + "(?![\\p{L}0-9_])");
    private static final Pattern SECRET = Pattern.compile(
            "(?i)(\\b(?:api[_-]?key|password|secret|access[_-]?token|token|authorization)\\b[\"']?\\s*[:=]\\s*[\"']?)(?:Bearer\\s+)?[^\\s\"'&#,}]+");

    /** 仅清洗绝对路径与常见凭据特征，避免短用户名在文件名匹配中误杀正常源码文件。 */
    public static String cleanPathAndSecrets(String raw) {
        if (raw == null || raw.isEmpty()) return raw;
        String text = PATH.matcher(raw.replace("normalizedPath", "…")).replaceAll("~");
        return SECRET.matcher(text).replaceAll("$1~");
    }

    public static String clean(String raw) {
        if (raw == null || raw.isEmpty()) return raw;
        String text = PATH.matcher(raw.replace("normalizedPath", "…")).replaceAll("~");
        if (USER != null) text = USER.matcher(text).replaceAll("~");
        return SECRET.matcher(text).replaceAll("$1~");
    }

    /** 输入必须是新建的投影视图，不能改写持久的工程候选。 */
    public static JsonNode scrub(JsonNode value) {
        return scrub(value, null);
    }

    /** 已知授权根在常规规则匹配不到的挂载点也必须脱敏。 */
    public static JsonNode scrub(JsonNode value, Path source) {
        if (value instanceof ObjectNode obj) {
            obj.remove("normalizedPath");
            for (var field : obj.properties()) field.setValue(scrub(field.getValue(), source));
        } else if (value instanceof ArrayNode array) {
            for (int i = 0; i < array.size(); i++) array.set(i, scrub(array.get(i), source));
        } else if (value.isTextual()) {
            String text = value.asText();
            if (source != null) {
                String exact = source.toString();
                text = text.replace(exact, "~").replace(exact.replace('\\', '/'), "~");
            }
            return TextNode.valueOf(clean(text));
        }
        return value;
    }
}
