package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Set;

/** 权限请求只信结构化操作和全部目标，不从标题、描述推断授权。 */
final class WorkspacePermissions {
    private static final Set<String> PATHS = Set.of("path", "filePath", "file_path");
    private static final Set<String> READ = Set.of("offset", "limit", "pages", "pattern", "glob", "include");
    private static final Set<String> EDIT = Set.of("content", "oldString", "newString", "replaceAll",
            "old_string", "new_string", "replace_all");
    private static final Set<String> PROTECTED = Set.of(".git", ".claude", ".codex", ".agents", ".opencode",
            "project.json", "creation-state.json", "recovery.json", "AGENTS.md", "CLAUDE.md");
    private static final Set<String> SOURCES = Set.of("src", "public", "components", "scenes", "styles", "assets",
            "film.config.json", "package.json");
    static final String LIBRARY = ".fengmotion/tools/library.mjs";
    private static final Set<String> PRIVATE = Set.of(".ssh", ".gnupg", ".aws", ".kube", ".netrc", ".npmrc",
            ".git-credentials", ".env", ".git/config", ".fengmotion/stills-turn");

    private WorkspacePermissions() {}

    static boolean acp(Path root, JsonNode tool) {
        String kind = tool.path("kind").asText("");
        JsonNode input = tool.path("rawInput");
        boolean execute = "execute".equals(kind);
        boolean delete = "delete".equals(kind);
        boolean edit = "edit".equals(kind) || "write".equals(kind);
        boolean read = "read".equals(kind) || "search".equals(kind);
        if (!execute && !edit && !read && !delete) return false;
        boolean found = false;
        if (tool.hasNonNull("locations")) {
            if (!tool.path("locations").isArray()) return false;
            for (var location : tool.path("locations")) {
                if (!permitted(root, location.path("path").textValue(), edit, delete)) return false;
                found = true;
            }
        }
        if (execute) return WorkspaceCommand.permitted(root, input);
        if (tool.hasNonNull("content")) {
            if (!tool.path("content").isArray()) return false;
            for (var item : tool.path("content")) {
                if (!edit || !"diff".equals(item.path("type").asText()) || !item.path("newText").isTextual()
                        || !inside(root, item.path("path").textValue(), true)) return false;
                found = true;
            }
        }
        if (input.isObject()) {
            var fields = input.fields();
            while (fields.hasNext()) {
                var field = fields.next();
                if (PATHS.contains(field.getKey())) {
                    if (!permitted(root, field.getValue().textValue(), edit, delete)) return false;
                    found = true;
                } else if (delete || !(edit ? EDIT : READ).contains(field.getKey()) || !field.getValue().isValueNode()) {
                    return false;
                }
            }
        } else if (!input.isMissingNode() && !input.isNull()) return false;
        return found;
    }

    private static boolean permitted(Path root, String raw, boolean edit, boolean delete) {
        return delete ? removable(root, raw) : inside(root, raw, edit);
    }

    static boolean claude(Path root, String name, JsonNode input) {
        return switch (name) {
            case "Read", "Write", "Edit" -> inside(root, input.path("file_path").textValue(), !"Read".equals(name));
            case "Glob", "Grep" -> inside(root, input.path("path").asText("."), false)
                    && patternInside(root, input.get("Glob".equals(name) ? "pattern" : "glob"));
            case "Bash" -> WorkspaceCommand.permitted(root, input);
            default -> false;
        };
    }

    private static boolean patternInside(Path root, JsonNode value) {
        if (value == null) return true;
        if (!value.isTextual()) return false;
        String pattern = value.textValue();
        if (pattern.contains("\\") || pattern.startsWith("/") || pattern.contains("..") || pattern.startsWith("~")) return false;
        int wildcard = pattern.split("[*?\\[{}]", 2)[0].length();
        int slash = pattern.lastIndexOf('/', wildcard);
        return slash < 0 || inside(root, pattern.substring(0, slash), false);
    }

    /** 只删除具体的工作区临时产物，源码和平台控制文件不接受自动删除授权。 */
    static boolean removable(Path root, String raw) {
        if (!inside(root, raw, true)) return false;
        Path base = root.toAbsolutePath().normalize();
        String first = base.relativize(base.resolve(raw).normalize()).getName(0).toString();
        return !first.equalsIgnoreCase(".fengmotion") && SOURCES.stream().noneMatch(first::equalsIgnoreCase);
    }

    static boolean inside(Path root, String raw, boolean write) {
        if (root == null || raw == null || raw.isBlank() || raw.length() > 4096) return false;
        try {
            Path base = root.toAbsolutePath().normalize();
            Path target = base.resolve(raw);
            if (!target.startsWith(base) || !Files.isDirectory(base, LinkOption.NOFOLLOW_LINKS)) return false;
            // 先逐段核查再归一化，避免 link/../file 在词法归一化时隐藏符号链接。
            Path current = base;
            Path realBase = base.toRealPath();
            for (int i = base.getNameCount(); i < target.getNameCount(); i++) {
                Path part = target.getName(i);
                if (part.toString().equals("..") && !Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) return false;
                current = current.resolve(part).normalize();
                if (!current.startsWith(base) || Files.isSymbolicLink(current)) return false;
                String local = base.relativize(current).toString().replace('\\', '/').toLowerCase(Locale.ROOT);
                if (PRIVATE.contains(local) || local.startsWith(".env.") && !local.equals(".env.example")) return false;
                if (!Files.notExists(current, LinkOption.NOFOLLOW_LINKS) && !current.toRealPath().startsWith(realBase)) return false;
            }
            if (current.equals(base)) return !write;
            Path relative = base.relativize(current);
            String first = relative.getName(0).toString();
            if (write && (PROTECTED.stream().anyMatch(first::equalsIgnoreCase)
                    || first.equalsIgnoreCase(".fengmotion") && !relative.equals(Path.of(".fengmotion", "skill-progress.json")))) return false;
            if (Files.notExists(current, LinkOption.NOFOLLOW_LINKS)) return true;
            if (Files.isDirectory(current, LinkOption.NOFOLLOW_LINKS)) return true;
            if (!Files.isRegularFile(current, LinkOption.NOFOLLOW_LINKS)) return false;
            return !write || !current.getFileSystem().supportedFileAttributeViews().contains("unix")
                    || ((Number) Files.getAttribute(current, "unix:nlink", LinkOption.NOFOLLOW_LINKS)).intValue() == 1;
        } catch (IOException | RuntimeException invalid) {
            return false;
        }
    }

    /** 工作区里的检索工具只有与平台原件逐字节相同才可用。 */
    static boolean installedLibrary(Path root) {
        if (!inside(root, LIBRARY, false) || !inside(root, "retrieval-agent-log.md", true)
                || !inside(root, "reference-usage.md", true)) return false;
        Path file = root.resolve(LIBRARY);
        try (var expected = WorkspacePermissions.class.getResourceAsStream("/creation-tools/library.mjs")) {
            if (expected == null || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return false;
            byte[] original = expected.readAllBytes();
            try (var actual = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
                return java.util.Arrays.equals(original, actual.readNBytes(original.length + 1));
            }
        } catch (IOException invalid) {
            return false;
        }
    }
}
