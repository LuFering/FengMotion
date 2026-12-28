package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import lombok.extern.slf4j.Slf4j;

/**
 * 方向样张：模糊需求的首轮，Agent 在提问的同时做 2–3 张不同方向的静帧，让用户看图选方向。
 *
 * <p><strong>样张不是工程</strong>：Agent 把它们写在工作副本的 {@code sketches/NN/} 下
 * （入口 {@code index.tsx}、截帧出的 PNG 与清单 {@code sketches.json}）。{@code sketches/}
 * 不在源码条目里，不进指纹、不写回、不登记版本 —— 只做样张的一轮仍按「只提问」（awaiting_info）收尾。</p>
 *
 * <p><strong>为什么要后端收集</strong>：工作副本在本轮结束时整个删除，只有源码条目会写回项目。
 * 所以在副本关闭前，把清单里的图片逐张校验后复制到项目的 {@code .fengmotion/sketches/<requestId>/}，
 * 之后由读图接口按「任务 + 样张 id」读取，不接受任何路径参数。</p>
 *
 * <p>清单里的一切都来自模型输出，按不可信输入处理：id / 文件名白名单、只认同目录 PNG、
 * 校验 PNG 文件头、单张与张数上限；不合格的条目跳过，不让一张坏图拖垮整轮回复。</p>
 */
@Slf4j
public final class SketchCollector {

    /** 样张存放目录（相对项目根）。以点开头：不进源码指纹，也不会被渲染副本复制。 */
    public static final Path STORE = Path.of(".fengmotion", "sketches");
    /** 一轮最多展示几张：方向多了反而选不出来。 */
    static final int MAX_SKETCHES = 4;
    /** 单张上限：高分辨率多格分镜总览图（如 26 格 storyboard.png）常见 8–16 MB，放宽到 24 MB。 */
    static final long MAX_BYTES = 24L * 1024 * 1024;

    private static final Pattern ID = Pattern.compile("[a-z0-9][a-z0-9-]{0,39}");
    private static final Pattern FILE = Pattern.compile("[A-Za-z0-9._-]{1,80}\\.(?:png|jpe?g|webp)", Pattern.CASE_INSENSITIVE);
    private static final Pattern PASS = Pattern.compile("\\d{1,3}");
    private static final Pattern REQUEST = Pattern.compile("[A-Za-z0-9._-]{1,120}");
    private static final byte[] PNG = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
    private static final ObjectMapper JSON = new ObjectMapper();

    /** 受控读回的图片载荷及真实 MIME。 */
    public record ImageData(byte[] bytes, String mediaType) { }

    private static final java.util.Map<String, String> STYLE_LABELS = java.util.Map.ofEntries(
            java.util.Map.entry("diorama", "纸艺立体书"),
            java.util.Map.entry("risograph", "Risograph 孔版印刷"),
            java.util.Map.entry("pixel", "像素游戏风"),
            java.util.Map.entry("collage", "纸艺拼贴绘本"),
            java.util.Map.entry("crayon", "蜡笔 / 水彩绘本"),
            java.util.Map.entry("ink-wash", "中国水墨"),
            java.util.Map.entry("shadow-puppet", "皮影戏"),
            java.util.Map.entry("ukiyoe", "浮世绘"),
            java.util.Map.entry("rubber-hose", "1930s 橡皮管卡通"),
            java.util.Map.entry("one-line", "一笔画"),
            java.util.Map.entry("character-sheet", "角色设定图"),
            java.util.Map.entry("character_sheet", "角色设定图"),
            java.util.Map.entry("character-sheet-preview", "角色设定图"),
            java.util.Map.entry("storyboard", "分镜草图"),
            java.util.Map.entry("storyboard-preview", "分镜草图总览"),
            java.util.Map.entry("contact-sheet", "分镜联系表")
    );

    private SketchCollector() { }

    /**
     * 一张样张。
     *
     * @param id          方向标识（用户点选后以 {@code [sketch — id]} 发回）
     * @param label       方向名（与提问表单的选项说法一致）
     * @param description 一句话说明这个方向的画面
     */
    public record Sketch(String id, String label, String description) { }

    /**
     * 从工作副本收集样张并存进项目。取编号最大的 {@code sketches/NN/}（同一轮改过再出，以最后一版为准）。
     */
    public static List<Sketch> collect(Path workspace, Path projectRoot, String requestId) {
        return collect(workspace, projectRoot, requestId, 0L);
    }

    /**
     * 从工作副本收集样张并存进项目：
     * <ol>
     *   <li>优先读取 {@code sketches/NN/sketches.json} 显式清单；</li>
     *   <li>若无显式清单，再收集本轮新写入的原生技能视觉样图（{@code styles/*.png}、根目录 {@code character-sheet.png} /
     *       {@code storyboard.png}、扁平 {@code sketches/*.png}），按 {@code turnStartedAtMillis} 过滤旧轮次遗留文件。</li>
     * </ol>
     */
    public static List<Sketch> collect(Path workspace, Path projectRoot, String requestId, long turnStartedAtMillis) {
        if (requestId == null || !REQUEST.matcher(requestId).matches()) return List.of();
        Path pass = latestPass(workspace.resolve("sketches"));
        if (pass != null) {
            List<Sketch> fromManifest = collectManifest(pass, projectRoot, requestId);
            if (!fromManifest.isEmpty()) return fromManifest;
        }
        return collectNativeSkillVisuals(workspace, projectRoot, requestId, turnStartedAtMillis);
    }

    private static List<Sketch> collectManifest(Path pass, Path projectRoot, String requestId) {
        JsonNode manifest;
        try {
            Path file = pass.resolve("sketches.json");
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 64 * 1024) return List.of();
            manifest = JSON.readTree(Files.readString(file));
        } catch (IOException | RuntimeException failure) {
            log.info("样张清单读不了，跳过：{}", failure.getMessage());
            return List.of();
        }
        if (manifest == null || !manifest.isArray()) return List.of();

        Path target = projectRoot.resolve(STORE).resolve(requestId);
        List<Sketch> out = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JsonNode item : manifest) {
            if (out.size() >= MAX_SKETCHES) break;
            String id = text(item, "id", 40);
            String fileName = text(item, "file", 84);
            String label = text(item, "label", 40);
            if (id == null || !ID.matcher(id).matches() || !seen.add(id)) continue;
            if (fileName == null || !FILE.matcher(fileName).matches() || label == null || label.isBlank()) continue;
            Path image = pass.resolve(fileName);
            if (!copyVerifiedImage(image, target, id)) continue;
            String description = text(item, "description", 120);
            out.add(new Sketch(id, label.strip(), description == null ? "" : description.strip()));
        }
        if (!out.isEmpty()) log.info("收集方向样张 {} 张：request={}", out.size(), requestId);
        return List.copyOf(out);
    }

    private record VisualCandidate(Path file, String prefix, long mtime) { }

    /** 收集原生多步技能（如 music-mv）本轮产出的 styles/*.png|jpg|webp、根目录确认图与扁平 sketches/*。 */
    private static List<Sketch> collectNativeSkillVisuals(Path workspace, Path projectRoot, String requestId, long turnStartedAtMillis) {
        List<VisualCandidate> primary = new ArrayList<>();
        long cutoff = turnStartedAtMillis > 0 ? turnStartedAtMillis - 1_500L : 0L;

        // 1. styles/*（画风对比样图；若已有独立单张风格图，自动过滤 compare/grid 等拼图合集）
        List<VisualCandidate> styleCandidates = new ArrayList<>();
        addDirImages(workspace.resolve("styles"), "画风样图", cutoff, styleCandidates);
        List<VisualCandidate> singleStyles = styleCandidates.stream()
                .filter(c -> !isCompositeComparisonName(c.file().getFileName().toString()))
                .toList();
        primary.addAll(singleStyles.isEmpty() ? styleCandidates : singleStyles);
        // 2. 根目录标准确认图（每组优先主图，缺或未命中时退到同组 preview.jpg，避免同一张图重复出现）
        addFirstMatchingRootImage(workspace, cutoff, primary,
                List.of("character-sheet.png", "character_sheet.png", "character-sheet-preview.jpg", "character-sheet.jpg"));
        addFirstMatchingRootImage(workspace, cutoff, primary,
                List.of("storyboard.png", "storyboard-preview.jpg", "storyboard.jpg"));
        addFirstMatchingRootImage(workspace, cutoff, primary,
                List.of("contact-sheet.png", "contact-sheet.jpg"));

        Path target = projectRoot.resolve(STORE).resolve(requestId);
        List<Sketch> out = copyCandidates(primary, target);

        // 3. 兜底：若风格图/总览图均不存在或因超限/损坏未成功复制，再回退到扁平 sketches/*.{png,jpg,webp}
        if (out.isEmpty()) {
            List<VisualCandidate> fallback = new ArrayList<>();
            addDirImages(workspace.resolve("sketches"), "草图", cutoff, fallback);
            out = copyCandidates(fallback, target);
        }
        if (!out.isEmpty()) log.info("收集技能视觉样图 {} 张：request={}", out.size(), requestId);
        return List.copyOf(out);
    }

    private static void addFirstMatchingRootImage(Path workspace, long cutoff, List<VisualCandidate> out, List<String> names) {
        int before = out.size();
        for (String name : names) {
            addSingleImage(workspace.resolve(name), "", cutoff, out);
            if (out.size() > before) return;
        }
    }

    private static List<Sketch> copyCandidates(List<VisualCandidate> candidates, Path target) {
        if (candidates.isEmpty()) return List.of();
        // 按修改时间与文件名排序，保证多张样图顺序稳定
        candidates.sort(java.util.Comparator.comparingLong(VisualCandidate::mtime)
                .thenComparing(c -> c.file().getFileName().toString()));
        List<Sketch> out = new ArrayList<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (VisualCandidate c : candidates) {
            if (out.size() >= MAX_SKETCHES) break;
            String fn = c.file().getFileName().toString();
            String stem = stripImageExtension(fn);
            String slug = toSafeId(stem);
            if (slug == null || !seen.add(slug)) continue;
            if (!copyVerifiedImage(c.file(), target, slug)) continue;
            String known = STYLE_LABELS.get(stem.toLowerCase(java.util.Locale.ROOT));
            String label = known != null ? known : stem;
            String desc = c.prefix().isEmpty() ? fn : (c.prefix() + " · " + fn);
            out.add(new Sketch(slug, label, desc));
        }
        return out;
    }

    private static void addDirImages(Path dir, String prefix, long cutoff, List<VisualCandidate> out) {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(dir)) return;
        try (var stream = Files.newDirectoryStream(dir)) {
            for (Path entry : stream) {
                addSingleImage(entry, prefix, cutoff, out);
            }
        } catch (IOException ignored) { }
    }

    private static void addSingleImage(Path file, String prefix, long cutoff, List<VisualCandidate> out) {
        if (file == null || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file)) return;
        String fn = file.getFileName().toString();
        if (!FILE.matcher(fn).matches()) return;
        try {
            long mtime = Files.getLastModifiedTime(file, LinkOption.NOFOLLOW_LINKS).toMillis();
            if (cutoff > 0 && mtime < cutoff) return;
            out.add(new VisualCandidate(file, prefix, mtime));
        } catch (IOException ignored) { }
    }

    private static boolean copyVerifiedImage(Path image, Path target, String id) {
        try {
            if (!Files.isRegularFile(image, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(image)) return false;
            long size = Files.size(image);
            if (size < 12 || size > MAX_BYTES) return false;
            byte[] bytes = Files.readAllBytes(image);
            String ext = detectImageExt(bytes);
            if (ext == null) return false;
            Files.createDirectories(target);
            Path temp = target.resolve(id + ext + ".tmp");
            Files.write(temp, bytes);
            Files.move(temp, target.resolve(id + ext), java.nio.file.StandardCopyOption.REPLACE_EXISTING,
                    java.nio.file.StandardCopyOption.ATOMIC_MOVE);
            return true;
        } catch (IOException | RuntimeException failure) {
            log.info("样张 {} 存不进项目，跳过：{}", id, failure.getMessage());
            return false;
        }
    }

    private static String detectImageExt(byte[] bytes) {
        if (bytes.length >= PNG.length && Arrays.equals(Arrays.copyOf(bytes, PNG.length), PNG)) return ".png";
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) return ".jpg";
        if (bytes.length >= 12
                && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return ".webp";
        return null;
    }

    private static String detectPreviewMediaType(byte[] bytes) {
        String ext = detectImageExt(bytes);
        if (".png".equals(ext)) return "image/png";
        if (".jpg".equals(ext)) return "image/jpeg";
        if (".webp".equals(ext)) return "image/webp";
        if (bytes.length >= 6 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8'
                && (bytes[4] == '7' || bytes[4] == '9') && bytes[5] == 'a') return "image/gif";
        return null;
    }

    private static String stripImageExtension(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot) : fileName;
    }

    private static boolean isCompositeComparisonName(String fileName) {
        if (fileName == null) return false;
        String stem = stripImageExtension(fileName).toLowerCase(java.util.Locale.ROOT);
        return stem.equals("compare") || stem.equals("comparison") || stem.equals("grid")
                || stem.equals("montage") || stem.equals("overview") || stem.equals("all")
                || stem.equals("all-styles") || stem.equals("contact-sheet") || stem.equals("contact_sheet")
                || stem.startsWith("compare-") || stem.startsWith("compare_")
                || stem.endsWith("-compare") || stem.endsWith("_compare")
                || stem.endsWith("-preview");
    }

    private static String toSafeId(String stem) {
        if (stem == null || stem.isBlank()) return null;
        String clean = stem.toLowerCase(java.util.Locale.ROOT)
                .replaceAll("[^a-z0-9]+", "-")
                .replaceAll("^-+|-+$", "");
        if (clean.length() > 40) clean = clean.substring(0, 40).replaceAll("-+$", "");
        return !clean.isEmpty() && ID.matcher(clean).matches() ? clean : null;
    }

    /**
     * 读一张已收集的样张（兼容历史仅返回字节的调用方）。
     */
    public static Optional<byte[]> read(Path projectRoot, String requestId, String id) {
        return readImage(projectRoot, requestId, id).map(ImageData::bytes);
    }

    /**
     * 读一张已收集的样张及其真实 MIME（支持 PNG / JPEG / WebP）。
     */
    public static Optional<ImageData> readImage(Path projectRoot, String requestId, String id) {
        if (requestId == null || id == null || !REQUEST.matcher(requestId).matches() || !ID.matcher(id).matches()) {
            return Optional.empty();
        }
        Path base = projectRoot.resolve(STORE).normalize();
        Path dir = base.resolve(requestId);
        for (String ext : List.of(".png", ".jpg", ".webp")) {
            Path file = dir.resolve(id + ext).normalize();
            if (!file.startsWith(base)) continue;
            try {
                if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(file)) continue;
                byte[] bytes = Files.readAllBytes(file);
                String mime = detectPreviewMediaType(bytes);
                if (mime != null) return Optional.of(new ImageData(bytes, mime));
            } catch (IOException ignored) { }
        }
        return Optional.empty();
    }

    /**
     * 受控只读：按项目相对路径读取对话 Markdown 中引用的项目图片（如 {@code storyboard-preview.jpg}、{@code sketches/01.png}）。
     *
     * <p>严禁路径穿越、符号链接、读取隐藏目录（{@code .fengmotion}/{@code .git}）或非图片文件，且校验文件魔数与大小上限。</p>
     */
    public static Optional<ImageData> readProjectPreviewImage(Path projectRoot, String relativePath) {
        if (projectRoot == null || relativePath == null || relativePath.isBlank()
                || relativePath.length() > 300 || relativePath.contains("\\") || relativePath.indexOf('\0') >= 0) {
            return Optional.empty();
        }
        String trimmed = relativePath.strip();
        if (trimmed.startsWith("./")) trimmed = trimmed.substring(2);
        String lower = trimmed.toLowerCase(java.util.Locale.ROOT);
        if (!(lower.endsWith(".png") || lower.endsWith(".jpg") || lower.endsWith(".jpeg")
                || lower.endsWith(".webp") || lower.endsWith(".gif"))) {
            return Optional.empty();
        }
        Path rel;
        try {
            rel = Path.of(trimmed);
        } catch (RuntimeException invalid) {
            return Optional.empty();
        }
        if (rel.isAbsolute() || rel.getNameCount() == 0 || !rel.normalize().equals(rel)) return Optional.empty();
        String first = rel.getName(0).toString();
        if (first.startsWith(".") || "node_modules".equals(first)) return Optional.empty();
        for (Path part : rel) {
            String s = part.toString();
            if (".".equals(s) || "..".equals(s)) return Optional.empty();
        }
        Path root = projectRoot.toAbsolutePath().normalize();
        Path file = root;
        for (Path part : rel) {
            file = file.resolve(part);
            if (Files.isSymbolicLink(file)) return Optional.empty();
        }
        try {
            if (!file.startsWith(root) || !Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) return Optional.empty();
            if (!file.toRealPath().startsWith(root.toRealPath())) return Optional.empty();
            long size = Files.size(file);
            if (size < 6 || size > MAX_BYTES) return Optional.empty();
            byte[] bytes = Files.readAllBytes(file);
            String mime = detectPreviewMediaType(bytes);
            if (mime == null) return Optional.empty();
            return Optional.of(new ImageData(bytes, mime));
        } catch (IOException | RuntimeException failure) {
            return Optional.empty();
        }
    }

    /** 编号最大的样张轮次目录；没有为 null。 */
    private static Path latestPass(Path dir) {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return null;
        try (var entries = Files.list(dir)) {
            return entries.filter(p -> Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS))
                    .filter(p -> PASS.matcher(p.getFileName().toString()).matches())
                    .max(java.util.Comparator.comparingInt(p -> Integer.parseInt(p.getFileName().toString())))
                    .orElse(null);
        } catch (IOException failure) {
            return null;
        }
    }

    private static String text(JsonNode item, String field, int max) {
        if (item == null || !item.isObject()) return null;
        JsonNode value = item.get(field);
        if (value == null || !value.isTextual()) return null;
        String s = value.asText();
        return s.length() > max ? s.substring(0, max) : s;
    }
}
