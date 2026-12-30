package com.fengmotion.server.project.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import org.springframework.http.HttpStatus;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import static com.fengmotion.server.common.LocalPrivacy.clean;
import static com.fengmotion.server.common.LocalPrivacy.cleanPathAndSecrets;

/** 每次调用从授权记录重建。单文件授权永不扩大到其父目录。 */
final class EnvironmentSource {
    private static final int READ_BYTES = 32 * 1024, SCAN_BYTES = 512 * 1024;
    private static final Pattern PRIVATE = Pattern.compile(
            "(?i)(?:^\\.|.*(?:credentials?|secrets?|passwords?|api[-_]?keys?|private[-_]?keys?|(?:access|refresh)[-_]?tokens?|id_(?:rsa|ecdsa|ed25519|dsa)|keystore|service[-_]?account|auth\\.json)|.*\\.(?:pem|p12|pfx|key|jks|kdbx|ppk|p8)$)");
    private final Path root;
    private final boolean directory;

    EnvironmentSource(Path root) {
        this.root = root;
        this.directory = Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS);
    }

    static ApiException denied() {
        return new ApiException(HttpStatus.FORBIDDEN, "environment_denied", "来源未授权或目标超出可读范围，请核对环境绑定。");
    }

    static boolean hidden(String name) {
        return PRIVATE.matcher(name).find() || ProjectEnvironmentService.IGNORED_DIRS.contains(name.toLowerCase(Locale.ROOT))
                || !cleanPathAndSecrets(name).equals(name);
    }

    static void noLinks(Path root, Path target) {
        if (!target.normalize().equals(target) || !target.startsWith(root)) throw denied();
        Path current = root;
        for (Path part : root.relativize(target)) {
            current = current.resolve(part);
            if (Files.isSymbolicLink(current)) throw denied();
        }
    }

    private Path resolve(String relative) throws IOException {
        if (relative.length() > 512 || relative.matches("(?s).*[\\\\:\\p{Cntrl}].*") || relative.startsWith("/")) throw denied();
        if (!relative.isEmpty()) {
            for (String name : relative.split("/")) if (hidden(name)) throw denied();
        }
        if (!directory && !relative.isEmpty() && !root.getFileName().toString().equals(relative)) throw denied();
        Path file = directory ? root.resolve(relative) : root;
        noLinks(root, file);
        if (!file.toRealPath().startsWith(root) || !directory && !file.equals(root)) throw denied();
        return file;
    }

    private String relative(Path path) {
        return directory ? root.relativize(path).toString().replace('\\', '/') : root.getFileName().toString();
    }

    private static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_arguments", "请检查环境查询参数。");
    }

    ObjectNode query(String tool, JsonNode args) {
        Set<String> fields = switch (tool) {
            case "env_list" -> Set.of("subdir", "maxEntries");
            case "env_read" -> Set.of("relativePath", "startLine", "endLine");
            case "env_search" -> Set.of("query", "subdir", "maxHits");
            default -> throw invalid();
        };
        if (args == null || !args.isObject()) throw invalid();
        for (var entry : args.properties()) {
            String key = entry.getKey();
            if (key.equals("envId")) continue;
            if (!fields.contains(key)) throw invalid();
            var value = entry.getValue();
            if (key.startsWith("max") || key.endsWith("Line")) {
                if (!value.isInt() || value.intValue() < 1) throw invalid();
            } else if (!value.isTextual()) throw invalid();
        }
        var result = JsonNodeFactory.instance.objectNode().put("truncated", false);
        try {
            if ("env_read".equals(tool)) {
                String name = args.path("relativePath").asText("");
                int start = args.path("startLine").asInt(1), end = args.path("endLine").asInt(Integer.MAX_VALUE);
                if (name.isBlank() || start > end) throw invalid();
                Path file = resolve(name);
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || !ProjectEnvironmentService.isTextCandidate(file)) throw denied();
                var data = lines(file);
                var content = new StringBuilder();
                int used = 0, last = start - 1;
                boolean truncated = data.truncated;
                for (int i = start - 1; i < Math.min(end, data.lines.length); i++) {
                    String line = data.lines[i] + "\n";
                    int bytes = line.getBytes(StandardCharsets.UTF_8).length;
                    if (i - start + 1 >= 200 || used + bytes > READ_BYTES) {
                        if (i - start + 1 < 200 && used < READ_BYTES) {
                            content.append(new String(line.getBytes(StandardCharsets.UTF_8), 0, READ_BYTES - used,
                                    StandardCharsets.UTF_8).replaceFirst("\uFFFD$", ""));
                            last = i + 1;
                        }
                        truncated = true;
                        break;
                    }
                    content.append(line);
                    used += bytes;
                    last = i + 1;
                }
                return result.put("relativePath", relative(file)).put("startLine", start).put("endLine", last)
                        .put("content", content.toString()).put("truncated", truncated);
            }
            boolean search = tool.equals("env_search");
            String query = args.path("query").asText("");
            if (search && (query.isBlank() || query.length() > 160)) throw invalid();
            int max = search ? Math.min(60, args.path("maxHits").asInt(20)) : Math.min(200, args.path("maxEntries").asInt(60));
            Path start = resolve(args.path("subdir").asText(""));
            if (directory && !Files.isDirectory(start, LinkOption.NOFOLLOW_LINKS)) throw invalid();
            var items = result.putArray(search ? "hits" : "entries");
            Files.walkFileTree(start, Set.of(), search ? 32 : 1, new SimpleFileVisitor<>() {
                int visited;
                long budget = 12 * 1024 * 1024;
                private FileVisitResult stop() {
                    result.put("truncated", true);
                    return FileVisitResult.TERMINATE;
                }
                @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) {
                    if (++visited > 14000) return stop();
                    return !dir.equals(start) && hidden(dir.getFileName().toString()) ? FileVisitResult.SKIP_SUBTREE : FileVisitResult.CONTINUE;
                }
                @Override public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
                    if (++visited > 14000 || Thread.currentThread().isInterrupted()) return stop();
                    if (attrs.isSymbolicLink() || hidden(file.getFileName().toString()) || (!attrs.isRegularFile() && !attrs.isDirectory()))
                        return FileVisitResult.CONTINUE;
                    if (items.size() >= max) return stop();
                    String path = relative(file);
                    if (path.length() > 512) return FileVisitResult.CONTINUE;
                    if (!search) {
                        items.addObject().put("relativePath", path).put("kind", attrs.isDirectory() ? "directory" : "file");
                    } else if (attrs.isRegularFile() && ProjectEnvironmentService.isTextCandidate(file)) {
                        budget -= Math.min(attrs.size(), SCAN_BYTES);
                        if (budget < 0) return stop();
                        var data = lines(resolve(path));
                        if (data.truncated) result.put("truncated", true);
                        int number = 0;
                        for (String line : data.lines) {
                            number++;
                            int match = line.indexOf(query);
                            if (match < 0) continue;
                            if (items.size() >= max) return stop();
                            items.addObject().put("relativePath", path).put("line", number)
                                    .put("snippet", line.substring(Math.max(0, match - 70), Math.min(line.length(), match + 200)));
                        }
                    }
                    return FileVisitResult.CONTINUE;
                }
                @Override public FileVisitResult visitFileFailed(Path file, IOException e) {
                    result.put("truncated", true);
                    return FileVisitResult.CONTINUE;
                }
            });
            return result;
        } catch (IOException | InvalidPathException | SecurityException failure) {
            throw denied();
        }
    }

    private record Lines(String[] lines, boolean truncated) {}
    private Lines lines(Path file) throws IOException {
        try (var stream = Files.newInputStream(file, LinkOption.NOFOLLOW_LINKS)) {
            byte[] bytes = stream.readNBytes(SCAN_BYTES + 1);
            String text = new String(bytes, 0, Math.min(SCAN_BYTES, bytes.length), StandardCharsets.UTF_8);
            if (text.indexOf('\0') >= 0 || text.contains("PRIVATE KEY-----")) throw denied();
            return new Lines(clean(text.replace(root.toString(), "~")).lines().toArray(String[]::new), bytes.length > SCAN_BYTES);
        }
    }
}
