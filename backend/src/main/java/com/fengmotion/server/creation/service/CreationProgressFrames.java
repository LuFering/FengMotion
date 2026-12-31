package com.fengmotion.server.creation.service;

import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.DirectoryIteratorException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

/**
 * 运行中创作任务的实时过程画面：既扫描 Remotion 自检帧（{@code qa/passes/NN/frame-xxxxx.png}），
 * 也扫描外部技能制作过程中产出的可视化产物（如 {@code character-sheet.png}、{@code sketches/*.png}、
 * {@code mv/*.png}、{@code previews/}、{@code covers/}、{@code renders/}、{@code out/}、{@code evidence/}），
 * 实时交给工作台与对话过程卡展示。
 *
 * <p><strong>安全边界</strong>：登记的是本任务的工作副本根目录（{@link CreateAgentRunner} 开跑时登记），
 * 只扫描明确允许的目录/文件名白名单，不跟随符号链接，真实路径必须仍在工作副本内；
 * 不接受任何外部传入的路径。登记前已经存在的帧（旧轮次留下的）不算本轮画面。</p>
 *
 * <p><strong>生命周期</strong>：Agent 结束、工作副本即将清理时把最新画面与最近画廊（已缩小）留在内存，
 * 供渲染阶段继续显示；任务结束由 {@link CreationJobs} 清掉，之后一律「不存在」。
 * 非创作作业路径留下的条目 2 小时后清理，不常驻。</p>
 *
 * <p>画面只用于展示进展，不参与任何判定。</p>
 */
public final class CreationProgressFrames {
    /** 过程画面最大宽度：工作台与卡片预览兼顾清晰度与体积。 */
    static final int MAX_WIDTH = 640;
    /** 单轮最多保留的最近过程画廊张数。 */
    static final int MAX_GALLERY = 12;
    /** 单目录单次扫描最多 stat 的候选图数：避免整片渲染期间 frames/ 下 7,500+ 张 PNG 被全量 stat 拖垮磁盘 I/O。 */
    static final int MAX_FLAT_DIR_STAT = 32;
    private static final long MAX_SOURCE_BYTES = 32L * 1024 * 1024;
    private static final Duration RETAIN = Duration.ofHours(2);
    private static final Pattern PASS = Pattern.compile("\\d{1,4}");
    private static final Pattern FRAME = Pattern.compile("frame-\\d{1,7}\\.(?i:png|jpe?g)");
    private static final Pattern IMAGE_NAME = Pattern.compile("[A-Za-z0-9._-]{1,100}\\.(?i:png|jpg|jpeg|webp)");
    private static final Pattern SAFE_KEY = Pattern.compile("[A-Za-z0-9._-]{1,180}");
    private static final Set<String> IGNORED_SUBDIRS = Set.of("node_modules", "dist", "build", "__pycache__", "venv");
    private static final Map<String, String> FLAT_VISUAL_DIRS = Map.of(
            "styles", "风格样图",
            "review", "审片联系表",
            "frames", "渲染帧",
            "previews", "画面预览",
            "renders", "试渲染帧",
            "covers", "封面样图",
            "out", "阶段产出",
            "evidence", "证据截图");
    private static final List<String> PUBLIC_VISUAL_SUBDIRS = List.of("art", "sketches", "stills", "captures");
    private static final Map<String, String> QA_VISUAL_SUBDIRS = Map.of(
            "char", "角色自检",
            "style", "画风自检",
            "styles", "画风自检",
            "dev", "开发自检",
            "review", "审片自检",
            "preview", "预览自检");
    private static final byte[] PNG_MAGIC = {(byte) 137, 80, 78, 71, 13, 10, 26, 10};
    private static final Map<String, Watch> WATCHES = new ConcurrentHashMap<>();
    private static final Map<String, Retained> RETAINED = new ConcurrentHashMap<>();

    private CreationProgressFrames() { }

    /**
     * 帧元信息。
     *
     * @param pass      Remotion 自检轮次号（外部技能视觉产物为 0）
     * @param frame     帧文件名
     * @param updatedAt 帧写出时间（ISO-8601）
     * @param etag      内容标识
     * @param label     可读中文标签（如「角色设定表」「画面样图 05」；Remotion 标准帧为 null）
     * @param key       任务内安全帧标识（用于 {@code ?frame=<key>} 精确取图，非文件路径）
     */
    public record Meta(int pass, String frame, String updatedAt, String etag, String label, String key) {
        public Meta(int pass, String frame, String updatedAt, String etag) {
            this(pass, frame, updatedAt, etag, null, null);
        }
    }

    /** 一张已可下发的过程画面（PNG，宽不超过 {@link #MAX_WIDTH}）。 */
    public record Frame(Meta meta, byte[] png, Instant at) { }

    private record Retained(Frame latest, Map<String, Frame> byKey, List<Meta> metas, Instant at) { }

    private record Source(Path file, int pass, String name, String label, String key, long modified, long size) {
        String identity() { return key + ":" + modified + ":" + size; }
        Meta meta() {
            String etag = "\"" + key + "-" + modified + "-" + size + "\"";
            return new Meta(pass, name, Instant.ofEpochMilli(modified).toString(), etag, label, key);
        }
    }

    private static final class Watch {
        private final Path root;
        private final Set<String> baseline;
        private volatile Frame cached;
        private final Map<String, Frame> gallery = new ConcurrentHashMap<>();
        private volatile List<Meta> orderedMetas = List.of();
        Watch(Path root, Set<String> baseline) { this.root = root; this.baseline = baseline; }
    }

    /** Agent 开始在工作副本里工作：登记本任务的工作副本。 */
    static void register(String requestId, Path workspace) {
        if (blank(requestId) || workspace == null) return;
        try {
            Path root = workspace.toRealPath();
            Set<String> baseline = new HashSet<>();
            for (Source source : scan(root)) baseline.add(source.identity());
            RETAINED.remove(requestId);
            WATCHES.put(requestId, new Watch(root, baseline));
        } catch (IOException | RuntimeException ignored) {
            // 登记失败只是没有过程画面，不影响制作
        }
    }

    /** Agent 结束（工作副本即将清理）：留下最新一帧与最近画廊，供渲染阶段继续显示。 */
    static void release(String requestId) {
        if (blank(requestId)) return;
        Watch watch = WATCHES.remove(requestId);
        prune();
        if (watch == null) return;
        Frame last = read(watch);
        if (last != null) {
            Map<String, Frame> snapshot = Map.copyOf(watch.gallery);
            List<Meta> metas = List.copyOf(watch.orderedMetas);
            RETAINED.put(requestId, new Retained(new Frame(last.meta(), last.png(), Instant.now()), snapshot, metas, Instant.now()));
        }
    }

    /** 任务结束：此后一律返回不存在。 */
    public static void clear(String requestId) {
        if (blank(requestId)) return;
        WATCHES.remove(requestId);
        RETAINED.remove(requestId);
    }

    /** 单次扫描得到的过程画面快照（最新帧 + 最近画廊），避免同一次轮询重复扫盘。 */
    public record Snapshot(Meta latest, List<Meta> recent) {
        public static final Snapshot EMPTY = new Snapshot(null, List.of());
    }

    /** 最近一帧的元信息；没有帧为空。 */
    public static Optional<Meta> meta(String requestId) {
        return latest(requestId).map(Frame::meta);
    }

    /** 单次读取最新帧与最近画廊，供 CreationJobs 轮询单次扫盘复用。 */
    public static Snapshot snapshot(String requestId) {
        if (blank(requestId)) return Snapshot.EMPTY;
        Watch watch = WATCHES.get(requestId);
        if (watch != null) {
            Frame last = read(watch);
            return new Snapshot(last == null ? null : last.meta(), watch.orderedMetas);
        }
        Retained retained = RETAINED.get(requestId);
        if (retained == null) return Snapshot.EMPTY;
        return new Snapshot(retained.latest() == null ? null : retained.latest().meta(), retained.metas());
    }

    /** 本轮最近产出的过程画面列表（最新在前，最多 {@link #MAX_GALLERY} 张）。 */
    public static List<Meta> recent(String requestId) {
        if (blank(requestId)) return List.of();
        Watch watch = WATCHES.get(requestId);
        if (watch != null) {
            read(watch);
            return watch.orderedMetas;
        }
        Retained retained = RETAINED.get(requestId);
        return retained == null ? List.of() : retained.metas();
    }

    /** 最近一帧（已缩小）；没有帧、任务未登记或已结束为空。 */
    public static Optional<Frame> latest(String requestId) {
        if (blank(requestId)) return Optional.empty();
        Watch watch = WATCHES.get(requestId);
        if (watch != null) return Optional.ofNullable(read(watch));
        Retained retained = RETAINED.get(requestId);
        return retained == null ? Optional.empty() : Optional.ofNullable(retained.latest());
    }

    /** 按安全 key 读取本轮某张过程画面；key 为空时退回最新一帧。 */
    public static Optional<Frame> frame(String requestId, String key) {
        if (blank(key)) return latest(requestId);
        if (blank(requestId) || !SAFE_KEY.matcher(key).matches()) return Optional.empty();
        Watch watch = WATCHES.get(requestId);
        if (watch != null) {
            read(watch);
            return Optional.ofNullable(watch.gallery.get(key));
        }
        Retained retained = RETAINED.get(requestId);
        return retained == null ? Optional.empty() : Optional.ofNullable(retained.byKey().get(key));
    }

    private static Frame read(Watch watch) {
        List<Source> fresh = new ArrayList<>();
        try {
            for (Source source : scan(watch.root)) {
                if (!watch.baseline.contains(source.identity())) fresh.add(source);
            }
        } catch (IOException | RuntimeException failure) {
            return watch.cached;
        }
        if (fresh.isEmpty()) return watch.cached;
        fresh.sort((a, b) -> newer(a, b) ? -1 : newer(b, a) ? 1 : 0);

        Map<String, Frame> nextGallery = new LinkedHashMap<>();
        List<Meta> nextMetas = new ArrayList<>();
        for (Source source : fresh) {
            if (nextGallery.size() >= MAX_GALLERY) break;
            Meta meta = source.meta();
            Frame existing = watch.gallery.get(meta.key());
            Frame resolved;
            if (existing != null && existing.meta().etag().equals(meta.etag())) {
                resolved = existing;
            } else {
                byte[] png = scaled(source.file());
                if (png != null) {
                    resolved = new Frame(meta, png, Instant.now());
                } else if (existing != null) {
                    // 正在重写半张图：保留该槽位旧缓存
                    resolved = existing;
                } else {
                    continue;
                }
            }
            nextGallery.put(resolved.meta().key(), resolved);
            nextMetas.add(resolved.meta());
        }

        // 保留已显示的最新一帧：最新那张暂时重写失败或被删时不退回更早一轮
        Frame cached = watch.cached;
        Frame candidate = nextMetas.isEmpty() ? null : nextGallery.get(nextMetas.getFirst().key());
        Frame winner = cached;
        if (candidate != null) {
            long candidateTime = Instant.parse(candidate.meta().updatedAt()).toEpochMilli();
            long cachedTime = cached == null ? Long.MIN_VALUE : Instant.parse(cached.meta().updatedAt()).toEpochMilli();
            if (cached == null || candidateTime >= cachedTime) {
                winner = candidate;
            }
        }
        if (winner != null && !nextGallery.containsKey(winner.meta().key())) {
            nextGallery.put(winner.meta().key(), winner);
            nextMetas.addFirst(winner.meta());
        }
        watch.gallery.clear();
        watch.gallery.putAll(nextGallery);
        watch.orderedMetas = List.copyOf(nextMetas);
        watch.cached = winner;
        return winner;
    }

    private static boolean newer(Source a, Source b) {
        if (a.modified() != b.modified()) return a.modified() > b.modified();
        if (a.pass() != b.pass()) return a.pass() > b.pass();
        boolean sheet = a.key().endsWith("__contact-sheet.jpg");
        if (sheet != b.key().endsWith("__contact-sheet.jpg")) return sheet;
        return a.key().compareTo(b.key()) > 0;
    }

    /**
     * 扫描工作副本中白名单位置的过程图。目录与文件都不跟随链接，真实路径须在根内。
     */
    private static List<Source> scan(Path root) throws IOException {
        List<Source> out = new ArrayList<>();
        scanQaPasses(root, out);
        scanQaRootImages(root, out);
        scanQaVisualSubdirs(root, out);
        scanPublicVisualDirs(root, out);
        scanSketches(root, out);
        scanMvDir(root, out);
        for (var entry : FLAT_VISUAL_DIRS.entrySet()) {
            scanFlatVisualDir(root, entry.getKey(), entry.getValue(), out);
        }
        scanRootVisualFiles(root, out);
        return out;
    }

    /** 过程自检图：扫描 qa/ 根目录直接存放的图片（如 world.jpg、grid14.jpg、track-review.jpg）。 */
    private static void scanQaRootImages(Path root, List<Source> out) throws IOException {
        Path qa = root.resolve("qa");
        if (!isSafeDir(root, qa)) return;
        List<Path> matched = new ArrayList<>();
        try (var entries = Files.newDirectoryStream(qa)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (IMAGE_NAME.matcher(name).matches()) matched.add(entry);
            }
        } catch (DirectoryIteratorException ignored) { }
        if (matched.size() > MAX_FLAT_DIR_STAT) {
            matched.sort((a, b) -> compareNaturalDesc(a.getFileName().toString(), b.getFileName().toString()));
            matched = matched.subList(0, MAX_FLAT_DIR_STAT);
        }
        for (Path entry : matched) {
            String name = entry.getFileName().toString();
            // 保留原有契约：散落在 qa/ 根目录的裸 frame-xxxxx.* 不作为有效自检帧下发。
            if (FRAME.matcher(name).matches()) continue;
            BasicFileAttributes attributes = safeImageAttributes(entry);
            if (attributes == null) continue;
            String key = safeKey("qa__root__" + name);
            if (key != null) {
                out.add(new Source(entry, 0, name, "过程自检 · " + stem(name), key,
                        attributes.lastModifiedTime().toMillis(), attributes.size()));
            }
        }
    }

    /** 制作中途产出的视觉素材目录：public/art、public/sketches、public/stills、public/captures。 */
    private static void scanPublicVisualDirs(Path root, List<Source> out) throws IOException {
        Path pub = root.resolve("public");
        if (!isSafeDir(root, pub)) return;
        for (String subName : PUBLIC_VISUAL_SUBDIRS) {
            Path sub = pub.resolve(subName);
            if (!isSafeDir(root, sub)) continue;
            List<Path> matched = new ArrayList<>();
            try (var entries = Files.newDirectoryStream(sub)) {
                for (Path entry : entries) {
                    String name = entry.getFileName().toString();
                    if (IMAGE_NAME.matcher(name).matches()) matched.add(entry);
                }
            } catch (DirectoryIteratorException ignored) { }
            if (matched.size() > MAX_FLAT_DIR_STAT) {
                matched.sort((a, b) -> compareNaturalDesc(a.getFileName().toString(), b.getFileName().toString()));
                matched = matched.subList(0, MAX_FLAT_DIR_STAT);
            }
            for (Path entry : matched) {
                String name = entry.getFileName().toString();
                BasicFileAttributes attributes = safeImageAttributes(entry);
                if (attributes == null) continue;
                String key = safeKey("public__" + subName + "__" + name);
                if (key != null) {
                    out.add(new Source(entry, 0, name, "视觉素材 · " + stem(name), key,
                            attributes.lastModifiedTime().toMillis(), attributes.size()));
                }
            }
        }
    }

    /** 外部技能在 qa/ 下的命名字检子目录（如 qa/char/*.png、qa/style/*.png），与 Remotion qa/passes 互不干扰。 */
    private static void scanQaVisualSubdirs(Path root, List<Source> out) throws IOException {
        Path qa = root.resolve("qa");
        if (!isSafeDir(root, qa)) return;
        for (var entry : QA_VISUAL_SUBDIRS.entrySet()) {
            Path sub = qa.resolve(entry.getKey());
            if (!isSafeDir(root, sub)) continue;
            try (var files = Files.newDirectoryStream(sub)) {
                for (Path file : files) {
                    String fn = file.getFileName().toString();
                    if (!IMAGE_NAME.matcher(fn).matches()) continue;
                    BasicFileAttributes attributes = safeImageAttributes(file);
                    if (attributes == null) continue;
                    String key = safeKey("qa__" + entry.getKey() + "__" + fn);
                    if (key != null) {
                        out.add(new Source(file, 0, fn, entry.getValue() + " · " + stem(fn), key,
                                attributes.lastModifiedTime().toMillis(), attributes.size()));
                    }
                }
            } catch (DirectoryIteratorException ignored) { }
        }
    }

    /** Remotion 自检帧：只认数字轮次下的单帧和联系表。 */
    private static void scanQaPasses(Path root, List<Source> out) throws IOException {
        Path qa = root.resolve("qa");
        Path passes = qa.resolve("passes");
        if (!isSafeDir(root, qa) || !isSafeDir(root, passes)) return;
        try (var dirs = Files.newDirectoryStream(passes)) {
            for (Path dir : dirs) {
                String pass = dir.getFileName().toString();
                if (!PASS.matcher(pass).matches() || !isSafeDir(root, dir)) continue;
                try (var files = Files.newDirectoryStream(dir)) {
                    for (Path file : files) {
                        String name = file.getFileName().toString();
                        boolean sheet = name.equals("contact-sheet.jpg");
                        if (!sheet && !FRAME.matcher(name).matches()) continue;
                        BasicFileAttributes attributes = safeImageAttributes(file);
                        if (attributes == null) continue;
                        String key = "qa__passes__" + pass + "__" + name;
                        out.add(new Source(file, Integer.parseInt(pass), name, sheet ? "自检联系表" : null, key,
                                attributes.lastModifiedTime().toMillis(), attributes.size()));
                    }
                }
            }
        } catch (DirectoryIteratorException failure) {
            throw failure.getCause();
        }
    }

    /** 外部技能样图目录：sketches/*.png|jpg|webp 与 sketches/<数字>/*.png|jpg|webp。 */
    private static void scanSketches(Path root, List<Source> out) throws IOException {
        Path sketches = root.resolve("sketches");
        if (!isSafeDir(root, sketches)) return;
        try (var entries = Files.newDirectoryStream(sketches)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (name.startsWith(".")) continue;
                if (PASS.matcher(name).matches() && isSafeDir(root, entry)) {
                    int passNum = Integer.parseInt(name);
                    try (var files = Files.newDirectoryStream(entry)) {
                        for (Path file : files) {
                            String fn = file.getFileName().toString();
                            if (!IMAGE_NAME.matcher(fn).matches()) continue;
                            BasicFileAttributes attributes = safeImageAttributes(file);
                            if (attributes == null) continue;
                            String label = "第 " + passNum + " 组样图 · " + stem(fn);
                            String key = safeKey("sketches__" + name + "__" + fn);
                            if (key != null) {
                                out.add(new Source(file, passNum, fn, label, key,
                                        attributes.lastModifiedTime().toMillis(), attributes.size()));
                            }
                        }
                    }
                } else if (IMAGE_NAME.matcher(name).matches()) {
                    BasicFileAttributes attributes = safeImageAttributes(entry);
                    if (attributes == null) continue;
                    String label = "画面样图 " + stem(name);
                    String key = safeKey("sketches__" + name);
                    if (key != null) {
                        out.add(new Source(entry, 0, name, label, key,
                                attributes.lastModifiedTime().toMillis(), attributes.size()));
                    }
                }
            }
        } catch (DirectoryIteratorException ignored) { }
    }

    /** 外部技能原生场景目录：mv/*.png|jpg|webp 与 1 层子目录中的图档。 */
    private static void scanMvDir(Path root, List<Source> out) throws IOException {
        Path mv = root.resolve("mv");
        if (!isSafeDir(root, mv)) return;
        try (var entries = Files.newDirectoryStream(mv)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (name.startsWith(".") || IGNORED_SUBDIRS.contains(name)) continue;
                if (isSafeDir(root, entry)) {
                    try (var files = Files.newDirectoryStream(entry)) {
                        for (Path file : files) {
                            String fn = file.getFileName().toString();
                            if (!IMAGE_NAME.matcher(fn).matches()) continue;
                            BasicFileAttributes attributes = safeImageAttributes(file);
                            if (attributes == null) continue;
                            String key = safeKey("mv__" + name + "__" + fn);
                            if (key != null) {
                                out.add(new Source(file, 0, fn, "场景画面 · " + stem(fn), key,
                                        attributes.lastModifiedTime().toMillis(), attributes.size()));
                            }
                        }
                    }
                } else if (IMAGE_NAME.matcher(name).matches()) {
                    BasicFileAttributes attributes = safeImageAttributes(entry);
                    if (attributes == null) continue;
                    String key = safeKey("mv__" + name);
                    if (key != null) {
                        out.add(new Source(entry, 0, name, "场景画面 · " + stem(name), key,
                                attributes.lastModifiedTime().toMillis(), attributes.size()));
                    }
                }
            }
        } catch (DirectoryIteratorException ignored) { }
    }

    private static void scanFlatVisualDir(Path root, String dirName, String prefix, List<Source> out) throws IOException {
        Path dir = root.resolve(dirName);
        if (!isSafeDir(root, dir)) return;
        List<Path> matched = new ArrayList<>();
        try (var entries = Files.newDirectoryStream(dir)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (IMAGE_NAME.matcher(name).matches()) matched.add(entry);
            }
        } catch (DirectoryIteratorException ignored) { }
        if (matched.size() > MAX_FLAT_DIR_STAT) {
            // 数千帧渲染目录（如 frames/000001.png..007500.png）按自然数字倒序只 stat 尾部最新的一批，避免全量 stat
            matched.sort((a, b) -> compareNaturalDesc(a.getFileName().toString(), b.getFileName().toString()));
            matched = matched.subList(0, MAX_FLAT_DIR_STAT);
        }
        for (Path entry : matched) {
            String name = entry.getFileName().toString();
            BasicFileAttributes attributes = safeImageAttributes(entry);
            if (attributes == null) continue;
            String key = safeKey(dirName + "__" + name);
            if (key != null) {
                out.add(new Source(entry, 0, name, prefix + " · " + stem(name), key,
                        attributes.lastModifiedTime().toMillis(), attributes.size()));
            }
        }
    }

    /** 自然数字倒序比较文件名：007500.png / frame-1000.png 排在 frame-999.png 之前，纯内存比较零磁盘 stat。 */
    static int compareNaturalDesc(String a, String b) {
        return compareNaturalAsc(b, a);
    }

    private static int compareNaturalAsc(String a, String b) {
        int ia = 0, ib = 0, la = a.length(), lb = b.length();
        while (ia < la && ib < lb) {
            char ca = a.charAt(ia), cb = b.charAt(ib);
            if (Character.isDigit(ca) && Character.isDigit(cb)) {
                int sa = ia, sb = ib;
                while (ia < la && Character.isDigit(a.charAt(ia))) ia++;
                while (ib < lb && Character.isDigit(b.charAt(ib))) ib++;
                int za = sa, zb = sb;
                while (za < ia && a.charAt(za) == '0') za++;
                while (zb < ib && b.charAt(zb) == '0') zb++;
                int lenDiff = Integer.compare(ia - za, ib - zb);
                if (lenDiff != 0) return lenDiff;
                for (int k = 0; k < ia - za; k++) {
                    int digitDiff = Character.compare(a.charAt(za + k), b.charAt(zb + k));
                    if (digitDiff != 0) return digitDiff;
                }
            } else {
                if (ca != cb) return Character.compare(ca, cb);
                ia++;
                ib++;
            }
        }
        return Integer.compare(la - ia, lb - ib);
    }

    /** 根目录白名单视觉图档（角色设定表、联系表、分镜图、定调图、样图预览）。 */
    private static void scanRootVisualFiles(Path root, List<Source> out) throws IOException {
        try (var entries = Files.newDirectoryStream(root)) {
            for (Path entry : entries) {
                String name = entry.getFileName().toString();
                if (!IMAGE_NAME.matcher(name).matches()) continue;
                String label = rootVisualLabel(name);
                if (label == null) continue;
                BasicFileAttributes attributes = safeImageAttributes(entry);
                if (attributes == null) continue;
                String key = safeKey("root__" + name);
                if (key != null) {
                    out.add(new Source(entry, 0, name, label, key,
                            attributes.lastModifiedTime().toMillis(), attributes.size()));
                }
            }
        } catch (DirectoryIteratorException ignored) { }
    }

    private static String rootVisualLabel(String fileName) {
        String lower = fileName.toLowerCase(Locale.ROOT);
        if (lower.startsWith("character-sheet") || lower.startsWith("character_sheet")) return "角色设定表";
        if (lower.startsWith("contact-sheet") || lower.startsWith("contact_sheet")) return "分镜联系表";
        if (lower.startsWith("storyboard")) return "分镜图";
        if (lower.startsWith("lookdev")) return "风格定调图";
        if (lower.startsWith("style-") || lower.startsWith("style_")) return "风格样图 · " + stem(fileName);
        if (lower.startsWith("preview")) return "画面预览";
        return null;
    }

    private static boolean isSafeDir(Path root, Path dir) throws IOException {
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS) || Files.isSymbolicLink(dir)) return false;
        return dir.toRealPath().startsWith(root);
    }

    private static BasicFileAttributes safeImageAttributes(Path file) {
        try {
            if (Files.isSymbolicLink(file)) return null;
            BasicFileAttributes attributes = Files.readAttributes(file, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS);
            if (!attributes.isRegularFile() || attributes.size() <= 0 || attributes.size() > MAX_SOURCE_BYTES) return null;
            return attributes;
        } catch (IOException unreadable) {
            return null;
        }
    }

    private static String stem(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot) : fileName;
    }

    private static String safeKey(String raw) {
        if (raw == null || !SAFE_KEY.matcher(raw).matches()) return null;
        return raw;
    }

    /** 读图片并缩到宽 {@link #MAX_WIDTH} 输出 PNG；读不出（写入中、不是图片）返回 null。 */
    static byte[] scaled(Path file) {
        try {
            byte[] raw = Files.readAllBytes(file);
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(raw));
            if (image == null || image.getWidth() <= 0 || image.getHeight() <= 0) return null;
            boolean alreadyPng = raw.length >= PNG_MAGIC.length
                    && Arrays.equals(Arrays.copyOf(raw, PNG_MAGIC.length), PNG_MAGIC);
            if (alreadyPng && image.getWidth() <= MAX_WIDTH) return raw;
            int type = image.getColorModel().hasAlpha() ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB;
            BufferedImage current = image;
            // 逐级减半再收尾，避免一次缩三倍的锯齿
            while (current.getWidth() / 2 >= MAX_WIDTH) current = resize(current, current.getWidth() / 2, type);
            if (current.getWidth() > MAX_WIDTH) current = resize(current, MAX_WIDTH, type);
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!ImageIO.write(current, "png", bytes)) return null;
            return bytes.toByteArray();
        } catch (IOException | RuntimeException failure) {
            return null;
        }
    }

    private static BufferedImage resize(BufferedImage source, int width, int type) {
        int height = Math.max(1, Math.round(source.getHeight() * (float) width / source.getWidth()));
        BufferedImage out = new BufferedImage(width, height, type);
        var graphics = out.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BILINEAR);
            graphics.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
            graphics.drawImage(source, 0, 0, width, height, null);
        } finally {
            graphics.dispose();
        }
        return out;
    }

    private static void prune() {
        Instant cutoff = Instant.now().minus(RETAIN);
        RETAINED.entrySet().removeIf(entry -> entry.getValue().at().isBefore(cutoff));
    }

    private static boolean blank(String value) { return value == null || value.isBlank(); }
}
