package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.project.service.ProjectSourceLayout;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.nio.file.FileVisitResult;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.BasicFileAttributes;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Pattern;

import static java.nio.file.LinkOption.NOFOLLOW_LINKS;

/** 在授权的候选副本内补回缺失图片。保留引用和原件，不按文件名推测替代关系。 */
final class BotAssetRepair extends SimpleFileVisitor<Path> {
    private static final int MAX_ENTRIES = 4096;
    private static final int MAX_SOURCE_BYTES = 1 << 20;
    private static final int MAX_SOURCE_TOTAL = 8 << 20;
    private static final int MAX_REFERENCES = 512;
    private static final int MAX_PIXELS = 16_777_216;
    private static final int MAX_CHOICES = 12;
    private static final Pattern SCRIPT = Pattern.compile(".*\\.(?:[cm]?[jt]sx?)");
    private static final Pattern SEGMENT = Pattern.compile("[\\p{L}\\p{N}\\p{M} _@+().-]+");
    // 只承认独立的 staticFile(字面量)，跳过注释和字符串中的示例。拼接与插值不猜路径。
    private static final Pattern TOKEN = Pattern.compile("(?<![\\p{javaJavaIdentifierPart}.])staticFile\\s*\\(\\s*(['\"`])"
            + "([^'\"`\\\\\\r\\n]{1,300})\\1\\s*\\)|//[^\\r\\n]*|(?s:/\\*.*?(?:\\*/|\\z))|['\"`]");

    private final Path root;
    private final Map<String, String> references = new TreeMap<>();
    private final Set<String> images = new TreeSet<>();
    private int entries;
    private long sourceBytes;

    private BotAssetRepair(Path root) { this.root = root; }

    /** 工具传来的路径和指纹不构成授权。仅接受原话选定的项目文件或本轮明确指定的画面附件。 */
    static void authorize(ObjectNode input, String intent, ResourceContextBuilder.ResourceContext resources) {
        for (String field : List.of("missing", "replacement", "expectedSha256")) {
            if (!input.has(field)) continue;
            String value = input.path(field).asText();
            if (BotProjectTasks.mentioned(intent, value)) continue;
            if (!field.equals("expectedSha256")) {
                String path = value.replaceFirst("^public/", "");
                if (BotProjectTasks.mentioned(intent, path) || BotProjectTasks.mentioned(intent, "public/" + path)) continue;
                if (field.equals("replacement")) {
                    var visual = resources.resolved().stream().filter(r -> "upload".equals(r.kind()) && "visual".equals(r.usage())
                            && r.path() != null && r.path().startsWith("public/uploads/") && format(r.path()) != null).toList();
                    boolean named = visual.stream().anyMatch(r -> r.path().equals("public/" + path) && r.label() != null
                            && BotProjectTasks.mentioned(intent, r.label()) && visual.stream().filter(a -> r.label().equals(a.label())).count() == 1);
                    boolean single = visual.size() == 1 && visual.getFirst().path().equals("public/" + path) && intent != null
                            && intent.matches("(?is).*(?:用|选|use).{0,12}(?:附件|上传|这张|attached|upload).*");
                    if (named || single) continue;
                }
            }
            throw new com.fengmotion.server.common.ApiException(org.springframework.http.HttpStatus.BAD_REQUEST,
                    "confirmation_required", "请确认缺件与替代素材，不能按名称猜测原件。");
        }
    }

    static ObjectNode prepare(Path workspace, ObjectNode input) throws IOException {
        checkRunning();
        if (workspace == null || input == null || !Files.isDirectory(workspace, NOFOLLOW_LINKS)) {
            throw new IOException("无法打开本次核查的工程副本");
        }
        try {
            return new BotAssetRepair(workspace.toAbsolutePath().normalize()).repair(input);
        } catch (Problem | InterruptedIOException failure) {
            throw failure;
        } catch (IOException | SecurityException failure) {
            // 文件系统异常可能含有工作区绝对路径，不能直接交给模型或界面。
            throw new IOException("无法读取或恢复项目图片，请核对文件及目录后重试");
        }
    }

    private ObjectNode repair(ObjectNode input) throws IOException {
        String missing = imageName(input, "missing");
        String replacement = imageName(input, "replacement");
        String expected = input.path("expectedSha256").asText("");
        if (input.hasNonNull("expectedSha256") && (!input.get("expectedSha256").isTextual()
                || !expected.matches("[0-9a-fA-F]{64}"))) throw new Problem("原图片指纹应为 64 位 SHA-256");

        Files.walkFileTree(root, this);
        references.keySet().removeAll(images);
        if (missing != null && !references.containsKey(missing)) throw new Problem("指定图片已存在，或没有找到指向它的静态引用");
        if (references.isEmpty()) throw new Problem("没有找到缺失的 PNG、JPEG 或 GIF 静态图片引用");
        if (missing == null) {
            if (references.size() > 1) return ask("发现多处图片缺失，先恢复哪一张？", references.keySet()).put("field", "missing");
            missing = references.keySet().iterator().next();
        }

        String format = format(missing);
        if (replacement == null) {
            List<String> choices = new ArrayList<>();
            long scanned = 0;
            for (String name : images) {
                checkRunning();
                if (!format.equals(format(name))) continue;
                Path file = root.resolve("public").resolve(name);
                long size = Files.size(file);
                if (size > UploadReferences.MAX_BYTES) throw new Problem("候选图片超过 64 MB，请指定其他图片");
                if ((scanned += size) > UploadReferences.MAX_TOTAL_BYTES) throw new Problem("候选图片合计超过 256 MB，请指定替代图片");
                if (!UploadReferences.headerMatches(file, format)) continue;
                if (expected.isEmpty() || expected.equalsIgnoreCase(UploadReferences.sha256(file))) choices.add(name);
            }
            if (expected.isEmpty()) return ask("缺少「" + missing + "」，请指定替代图片或提供原件指纹。", choices).put("missing", missing);
            if (choices.isEmpty()) throw new Problem("项目中没有与原件指纹一致的图片，请补充原件");
            if (choices.size() > 1) return ask("有多份图片符合原件指纹，使用哪一份？", choices).put("missing", missing);
            replacement = choices.getFirst();
        }
        if (!images.contains(replacement)) throw new Problem("未找到指定的项目图片，请先添加素材");
        if (!format.equals(format(replacement))) throw new Problem("替代图片与缺件的格式不一致，请选择同格式图片");
        String digest = restore(missing, replacement, expected, format);
        ObjectNode result = JsonNodeFactory.instance.objectNode()
                .put("summary", "已在候选副本中补回「" + missing + "」，原图片和源码引用均保留。")
                .put("missing", missing).put("replacement", replacement).put("sha256", digest)
                .put("match", expected.isEmpty() ? "replacement" : "expectedSha256")
                .put("referencedBy", references.get(missing));
        result.putArray("changedFiles").add("public/" + missing);
        return result;
    }

    private String restore(String missing, String replacement, String expected, String format) throws IOException {
        Path source = root.resolve("public").resolve(replacement);
        Path target = root.resolve("public").resolve(missing);
        if (!Files.notExists(target, NOFOLLOW_LINKS)) throw new Problem("缺失的位置已有文件，未覆盖");
        if (Files.size(source) > UploadReferences.MAX_BYTES) throw new Problem("替代图片超过 64 MB");
        if (!UploadReferences.headerMatches(source, format)) throw new Problem("替代图片的内容与文件格式不符");
        String digest = UploadReferences.sha256(source);
        if (!expected.isEmpty() && !expected.equalsIgnoreCase(digest)) throw new Problem("替代图片与原件指纹不符");
        checkRunning();
        Path temp = Files.createTempFile(root, ".asset-", ".tmp");
        try {
            Files.copy(source, temp, NOFOLLOW_LINKS, StandardCopyOption.REPLACE_EXISTING);
            if (!Files.isRegularFile(temp, NOFOLLOW_LINKS) || !digest.equals(UploadReferences.sha256(temp))) {
                throw new Problem("图片在核查过程中发生变化，请重新选择");
            }
            validateImage(temp);
            checkRunning();
            UploadReferences.ensureDirectory(root, root.relativize(target.getParent()).toString());
            Files.move(temp, target); // 不带 REPLACE_EXISTING，绝不覆盖新出现的素材。
            return digest;
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    private static void validateImage(Path file) throws IOException {
        try (var stream = Files.newInputStream(file, NOFOLLOW_LINKS);
             var input = new MemoryCacheImageInputStream(stream)) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw new Problem("无法解码替代图片，请确认文件完整");
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                int width = reader.getWidth(0), height = reader.getHeight(0);
                if (width > 16_384 || height > 16_384 || (long) width * height > MAX_PIXELS) {
                    throw new Problem("替代图片像素过多，请先缩小尺寸");
                }
                reader.read(0);
            } finally {
                reader.dispose();
            }
        } catch (Problem issue) {
            throw issue;
        } catch (IOException | RuntimeException invalid) {
            throw new Problem("替代图片损坏，无法解码");
        }
    }

    @Override public FileVisitResult preVisitDirectory(Path dir, BasicFileAttributes attrs) throws IOException {
        visitEntry();
        if (dir.equals(root)) return FileVisitResult.CONTINUE;
        Path rel = root.relativize(dir);
        if (!ProjectSourceLayout.contains(rel)) return FileVisitResult.SKIP_SUBTREE;
        if (rel.getNameCount() > 24) throw new Problem("项目目录层级过深，未继续核查");
        return FileVisitResult.CONTINUE;
    }

    @Override public FileVisitResult visitFile(Path file, BasicFileAttributes attrs) throws IOException {
        visitEntry();
        Path rel = root.relativize(file);
        if (!ProjectSourceLayout.contains(rel)) return FileVisitResult.CONTINUE;
        if (!attrs.isRegularFile()) throw new Problem("项目含有符号链接或特殊文件，无法核查素材");
        if (rel.startsWith("public")) {
            String name = root.resolve("public").relativize(file).toString().replace('\\', '/');
            if (allowed(name)) images.add(name);
        } else if (SCRIPT.matcher(file.getFileName().toString()).matches()) {
            if (attrs.size() > MAX_SOURCE_BYTES || (sourceBytes += attrs.size()) > MAX_SOURCE_TOTAL) {
                throw new Problem("工程源码超过图片核查上限，请缩小核查范围");
            }
            scan(Files.readString(file), rel.toString().replace('\\', '/'));
        }
        return FileVisitResult.CONTINUE;
    }

    private void visitEntry() throws IOException {
        checkRunning();
        if (++entries > MAX_ENTRIES) throw new Problem("工程文件数量超过核查上限");
    }

    private void scan(String source, String file) throws IOException {
        var token = TOKEN.matcher(source);
        int next = 0;
        while (token.find(next)) {
            next = token.end();
            if (token.group(2) != null) {
                String name = token.group(2);
                if (allowed(name)) references.putIfAbsent(name, file);
                if (references.size() > MAX_REFERENCES) throw new Problem("项目静态图片引用超过 512 处，未继续核查");
            } else if (next == token.start() + 1) {
                char quote = source.charAt(token.start());
                while (next < source.length()) {
                    char current = source.charAt(next++);
                    if (current == quote) break;
                    if (current == '\\' && next < source.length()) next++;
                }
            }
        }
    }

    private static String imageName(ObjectNode input, String field) throws IOException {
        if (!input.hasNonNull(field)) return null;
        String name = input.get(field).textValue();
        if (name != null && name.startsWith("public/")) name = name.substring(7);
        if (name == null || !allowed(name)) throw new Problem("请指定项目 public 目录下的 PNG、JPEG 或 GIF 图片相对路径");
        return name;
    }

    private static boolean allowed(String name) {
        if (name.length() > 300 || format(name) == null || name.startsWith("public/")) return false;
        for (String part : name.split("/", -1)) {
            if (!SEGMENT.matcher(part).matches() || part.startsWith(".") || part.endsWith(".") || !part.equals(part.strip())) return false;
        }
        return true;
    }

    private static String format(String name) {
        if (name.lastIndexOf('.') <= name.lastIndexOf('/') + 1) return null;
        return switch (name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT)) {
            case "jpeg", "jpg" -> "jpg";
            case "png" -> "png";
            case "gif" -> "gif";
            default -> null;
        };
    }

    private static ObjectNode ask(String question, Iterable<String> options) {
        var result = JsonNodeFactory.instance.objectNode().put("question", question).put("field", "replacement");
        var choices = result.putArray("choices");
        for (String name : options) {
            if (choices.size() == MAX_CHOICES) {
                result.put("question", question + "这里只列出前 12 项，也可以直接提供项目内相对路径。");
                break;
            }
            choices.add(name);
        }
        return result;
    }

    private static void checkRunning() throws InterruptedIOException {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("素材核查已停止");
    }

    private static final class Problem extends IOException {
        Problem(String message) { super(message); }
    }
}
