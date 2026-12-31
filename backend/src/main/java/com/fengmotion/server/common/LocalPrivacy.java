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
    // 自定义挂载点要求有下级路径或扩展名，避免把事实卡里的 /settings 等单段路由当成本机文件。
    private static final Pattern LOCAL_REFERENCE = Pattern.compile(
            "(?i)(?:\\bfile:/+|~[\\\\/]|(?<![\\p{L}0-9_./-])/(?!/)(?=[^\\s\"'<>/、，。]*[./])|(?<![:/])//)[^\\s\"'<>]+");
    private static final String USER_NAME = System.getProperty("user.name", "").trim();
    private static final Pattern USER = USER_NAME.isEmpty()
            ? null
            : Pattern.compile("(?i)(?<![\\p{L}0-9_])" + Pattern.quote(USER_NAME) + "(?![\\p{L}0-9_])");
    private static final String SECRET_PREFIX = "(?i)((?<![a-z0-9_])(?:api[_-]?key|passw(?:or)?d|(?:client[_-]?)?secret|"
            + "(?:access|auth|refresh)[_-]?token|token|authorization)\\b[\"']?\\s*[:=]\\s*)";
    private static final String SECRET_VALUE = "([\"']?)(?:(?:Bearer|Basic)\\s+)?";
    private static final Pattern SECRET = Pattern.compile(SECRET_PREFIX + SECRET_VALUE + "[^\\s\"'&#,}]+");
    private static final Pattern PROSE_SECRET = Pattern.compile(SECRET_PREFIX + SECRET_VALUE + "[^\\s\"'&#,}，。；！？]+");
    private static final Pattern QUOTED_SECRET = Pattern.compile(SECRET_PREFIX + "(?:\"(?:[^\"\\\\]++|\\\\.)*+\"?|'[^']*+'?)");
    private static final Pattern SECRET_OPTION = Pattern.compile("(?i)--(?:token|password|api[-_]?key)\\s+[^\\r\\n]+");
    private static final Pattern CREDENTIAL = Pattern.compile(
            "(?<![a-zA-Z0-9_])(?:(?i:Basic)\\s+[a-zA-Z0-9+/]{12,}={0,2}|(?:AKIA|ASIA)[A-Z0-9]{16}"
                    + "|eyJ[\\w-]+\\.[\\w-]+\\.[\\w-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*)");
    private static final Pattern EXPLANATION = Pattern.compile(
            "(?i:token|password)\\s*:\\s*(?:\\.{3}|…+|[A-Za-z][a-z]{0,11}|\\p{IsHan})[\\p{IsHan}\\p{P}]*");

    /** 仅在创作文案中允许普通同名词和标签释义。仍拦截路径、赋值、引号包裹的值及独立密钥。 */
    public static boolean unsafeToolArgument(String text, boolean prose) {
        if (text.contains("normalizedPath") || PATH.matcher(text).find() || LOCAL_REFERENCE.matcher(text).find()
                || SECRET_OPTION.matcher(text).find() || QUOTED_SECRET.matcher(text).find()
                || CREDENTIAL.matcher(text).find() || ProcessOutput.hasInlineCredential(text)) return true;
        if (!prose && USER != null && USER.matcher(text).find()) return true;
        var credentials = (prose ? PROSE_SECRET : SECRET).matcher(text);
        while (credentials.find()) {
            if (!prose || !EXPLANATION.matcher(credentials.group()).matches()) return true;
        }
        return false;
    }

    public static String cleanDiagnostic(String raw) {
        String text = CREDENTIAL.matcher(raw).replaceAll("~");
        text = QUOTED_SECRET.matcher(text).replaceAll("$1~");
        text = SECRET_OPTION.matcher(text).replaceAll("~");
        return clean(LOCAL_REFERENCE.matcher(ProcessOutput.redact(text)).replaceAll("~"));
    }

    /** 仅清洗绝对路径与常见凭据特征，避免短用户名在文件名匹配中误杀正常源码文件。 */
    public static String cleanPathAndSecrets(String raw) {
        if (raw == null || raw.isEmpty()) return raw;
        String text = PATH.matcher(raw.replace("normalizedPath", "…")).replaceAll("~");
        return SECRET.matcher(text).replaceAll("$1$2~");
    }

    public static String clean(String raw) {
        if (raw == null || raw.isEmpty()) return raw;
        String text = PATH.matcher(raw.replace("normalizedPath", "…")).replaceAll("~");
        if (USER != null) text = USER.matcher(text).replaceAll("~");
        return SECRET.matcher(text).replaceAll("$1$2~");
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
