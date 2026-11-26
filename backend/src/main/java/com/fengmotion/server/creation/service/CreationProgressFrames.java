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
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;

/**
 * 运行中创作任务的「最近一帧」：Agent 在工作副本里截帧自检（{@code qa/passes/NN/frame-xxxxx.png}），
 * 这里把最新那张交给界面当过程画面。
 *
 * <p><strong>只读一处</strong>：登记的是本任务的工作副本根目录（{@link CreateAgentRunner} 开跑时登记），
 * 只扫 {@code qa/passes/<数字>/frame-<数字>.png}，不跟随符号链接，真实路径必须仍在工作副本内；
 * 不接受任何外部传入的路径。登记前已经存在的帧（旧轮次留下的）不算本轮画面。</p>
 *
 * <p><strong>生命周期</strong>：Agent 结束、工作副本即将清理时把最后一帧（已缩小）留在内存，
 * 供渲染阶段继续显示；任务结束由 {@link CreationJobs} 清掉，之后一律「不存在」。
 * 非创作作业路径留下的条目 2 小时后清理，不常驻。</p>
 *
 * <p>画面只用于展示进展，不参与任何判定。</p>
 */
public final class CreationProgressFrames {
    /** 过程画面最大宽度：卡片里 16:9 缩略图用不到更大。 */
    static final int MAX_WIDTH = 640;
    private static final long MAX_SOURCE_BYTES = 32L * 1024 * 1024;
    private static final Duration RETAIN = Duration.ofHours(2);
    private static final Pattern PASS = Pattern.compile("\\d{1,4}");
    private static final Pattern FRAME = Pattern.compile("frame-\\d{1,7}\\.png");
    private static final Map<String, Watch> WATCHES = new ConcurrentHashMap<>();
    private static final Map<String, Frame> RETAINED = new ConcurrentHashMap<>();

    private CreationProgressFrames() { }

    /** 帧元信息：第几轮自检（目录号）、帧文件名、帧写出时间、内容标识。 */
    public record Meta(int pass, String frame, String updatedAt, String etag) { }

    /** 一张已可下发的过程画面（PNG，宽不超过 {@link #MAX_WIDTH}）。 */
    public record Frame(Meta meta, byte[] png, Instant at) { }

    private record Source(Path file, int pass, String name, long modified, long size) {
        String identity() { return pass + "/" + name + ":" + modified + ":" + size; }
        Meta meta() {
            return new Meta(pass, name, Instant.ofEpochMilli(modified).toString(),
                    "\"" + pass + "-" + name.substring(0, name.length() - 4) + "-" + modified + "-" + size + "\"");
        }
    }

    private static final class Watch {
        private final Path root;
        private final Set<String> baseline;
        private volatile Frame cached;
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

    /** Agent 结束（工作副本即将清理）：留下最后一帧，供渲染阶段继续显示。 */
    static void release(String requestId) {
        if (blank(requestId)) return;
        Watch watch = WATCHES.remove(requestId);
        prune();
        if (watch == null) return;
        Frame last = read(watch);
        if (last != null) RETAINED.put(requestId, new Frame(last.meta(), last.png(), Instant.now()));
    }

    /** 任务结束：此后一律返回不存在。 */
    public static void clear(String requestId) {
        if (blank(requestId)) return;
        WATCHES.remove(requestId);
        RETAINED.remove(requestId);
    }

    /** 最近一帧的元信息；没有帧为空。 */
    public static Optional<Meta> meta(String requestId) {
        return latest(requestId).map(Frame::meta);
    }

    /** 最近一帧（已缩小）；没有帧、任务未登记或已结束为空。 */
    public static Optional<Frame> latest(String requestId) {
        if (blank(requestId)) return Optional.empty();
        Watch watch = WATCHES.get(requestId);
        if (watch != null) return Optional.ofNullable(read(watch));
        return Optional.ofNullable(RETAINED.get(requestId));
    }

    private static Frame read(Watch watch) {
        Source newest = null;
        try {
            for (Source source : scan(watch.root)) {
                if (watch.baseline.contains(source.identity())) continue;
                if (newest == null || newer(source, newest)) newest = source;
            }
        } catch (IOException | RuntimeException failure) {
            return watch.cached;
        }
        Frame cached = watch.cached;
        if (newest == null) return cached;
        if (cached != null && cached.meta().etag().equals(newest.meta().etag())) return cached;
        // 只往前走：最新那张正在重写（暂时为空、被跳过）或被删时，不退回更早的一轮
        if (cached != null && Instant.parse(cached.meta().updatedAt()).toEpochMilli() > newest.modified()) return cached;
        byte[] png = scaled(newest.file());
        if (png == null) return cached; // 还没写完的半张图：沿用上一帧
        Frame frame = new Frame(newest.meta(), png, Instant.now());
        watch.cached = frame;
        return frame;
    }

    private static boolean newer(Source a, Source b) {
        if (a.modified() != b.modified()) return a.modified() > b.modified();
        if (a.pass() != b.pass()) return a.pass() > b.pass();
        return a.name().compareTo(b.name()) > 0;
    }

    /** 只列 qa/passes/<数字>/frame-<数字>.png 下的普通文件；目录与文件都不跟随链接，真实路径须在根内。 */
    private static List<Source> scan(Path root) throws IOException {
        List<Source> out = new ArrayList<>();
        Path qa = root.resolve("qa");
        Path passes = qa.resolve("passes");
        if (!Files.isDirectory(qa, LinkOption.NOFOLLOW_LINKS) || !Files.isDirectory(passes, LinkOption.NOFOLLOW_LINKS)) return out;
        if (!passes.toRealPath().startsWith(root)) return out;
        try (var dirs = Files.newDirectoryStream(passes)) {
            for (Path dir : dirs) {
                String pass = dir.getFileName().toString();
                if (!PASS.matcher(pass).matches() || !Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) continue;
                try (var files = Files.newDirectoryStream(dir)) {
                    for (Path file : files) {
                        String name = file.getFileName().toString();
                        if (!FRAME.matcher(name).matches()) continue;
                        BasicFileAttributes attributes;
                        try { attributes = Files.readAttributes(file, BasicFileAttributes.class, LinkOption.NOFOLLOW_LINKS); }
                        catch (IOException unreadable) { continue; }
                        if (!attributes.isRegularFile() || attributes.size() <= 0 || attributes.size() > MAX_SOURCE_BYTES) continue;
                        out.add(new Source(file, Integer.parseInt(pass), name, attributes.lastModifiedTime().toMillis(), attributes.size()));
                    }
                }
            }
        } catch (DirectoryIteratorException failure) {
            throw failure.getCause();
        }
        return out;
    }

    /** 读 PNG 并缩到宽 {@link #MAX_WIDTH}；读不出（写入中、不是图片）返回 null。 */
    static byte[] scaled(Path file) {
        try {
            byte[] raw = Files.readAllBytes(file);
            BufferedImage image = ImageIO.read(new ByteArrayInputStream(raw));
            if (image == null || image.getWidth() <= 0 || image.getHeight() <= 0) return null;
            if (image.getWidth() <= MAX_WIDTH) return raw;
            int type = image.getColorModel().hasAlpha() ? BufferedImage.TYPE_INT_ARGB : BufferedImage.TYPE_INT_RGB;
            BufferedImage current = image;
            // 逐级减半再收尾，避免一次缩三倍的锯齿
            while (current.getWidth() / 2 >= MAX_WIDTH) current = resize(current, current.getWidth() / 2, type);
            if (current.getWidth() != MAX_WIDTH) current = resize(current, MAX_WIDTH, type);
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
