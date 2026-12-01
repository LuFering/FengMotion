package com.fengmotion.server.creation.service;

import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.imageio.ImageIO;

/**
 * 出片前对试渲染帧做客观的画面检查（第九轮 N-SK-FLOW，RC8）。
 *
 * <p>实测 Agent 回复里说「35 个镜头、白闪、冲击环」，成片高潮 70–86 秒却整段全黑，需求核对照样「全部通过」：
 * 核对只看源码文字，Agent 自检只看代码。这里抽取有限帧，统计亮像素和边界，
 * 相邻异常样本跨度 ≥ 1 秒时回灌确认一次。用户明确要黑场时不查。</p>
 *
 * <p>只做抽样筛查，不评价画面质量。亮像素少且没有足够边界的画面算疑似近黑；
 * 有足够线条或颜色边界时，不因亮面积小就否定画面。</p>
 *
 * <p><strong>空镜</strong>（P 轮音乐片实测）：Agent 手写的几何图形没画出来，却把底光提亮过了亮度线，
 * 41% 时长只有底色渐变也「通过」。这里同时量相邻块的颜色差和原像素边界覆盖的块数，
 * 避免等亮异色和细线被平均掉。低细节只能提示疑似空镜，不能据此断言没有主体；
 * 有意留白、低对比度画面及抽样之间的内容仍需人工确认。</p>
 */
public final class FrameAudit {
    /** 0–255 亮度，高于它算「亮着」。 */
    static final int LUMA_LIT = 40;
    /** 亮着的取样点占比低于它算近黑（0.5%）。 */
    static final double LIT_RATIO = 0.005;
    /** 相邻异常样本的时间跨度达到这么长时提示；不证明中间每帧都异常。 */
    static final double MIN_BLACK_SECONDS = 1.0;
    /** 一次检查最多抽这么多帧：截帧脚本一次的上限，一次调用就够，不多占检查的临时额度。
        短片约每秒一帧；更长的等距抽，90 秒的片子约每 4.3 秒一帧，不能保证发现所有短黑段。 */
    static final int MAX_FRAMES = 24;
    static final int BATCH = 24;
    /** 每边最多 64 个块，用于统计边界在画面中的覆盖范围。 */
    static final int GRID = 64;
    /** 任一 RGB 通道差超过它算边界（0–255）。 */
    static final int EDGE_DELTA = 12;
    /** 边界覆盖不足时仅提示疑似空镜（0.4%）。 */
    static final double DETAIL_MIN = 0.004;
    /** 帧间动态与视觉多样性指纹网格边长（从 64×64 网格二次聚合，不增加像素遍历）。 */
    static final int FP_GRID = 16;
    /** 相邻抽样帧 16×16 RGB 平均绝对差不超过该值（0–255）视为几乎静止（实测静态 PPT 约 1.3–4.8，正常切镜 16–45）。 */
    static final double STATIC_MAD_MAX = 5.0;
    /** 相邻抽样帧中 RGB 任一通道变化超过 EDGE_DELTA 的块占比不超过该值视为几乎静止。 */
    static final double STATIC_CHANGED_MAX = 0.16;
    /** 连续静止/微推拉跨度达到该秒数视为疑似 PPT 静态长镜。 */
    static final double MIN_STATIC_SECONDS = 12.0;
    /** 长片（≥45s）中静止抽样间隔占比超过该比例也判为疑似 PPT。 */
    static final double STATIC_RATIO_WARN = 0.35;
    /** 两帧 16×16 RGB 平均绝对差不超过该值视为同一套视觉画面/景别。 */
    static final double SAME_LOOK_MAD = 9.0;
    /** 单镜时长超过该秒数视为超长镜（供分镜/时间轴静态审计统计）。 */
    static final double OVERLONG_SHOT_SECONDS = 16.0;
    private static final long MAX_PACING_FILE_BYTES = 512L * 1024L;
    private static final Pattern FILE = Pattern.compile("frame-(\\d+)\\.png");
    private static final Pattern WANTS_BLACK = Pattern.compile("黑场|黑屏|全黑|淡出到黑|淡入黑|渐黑|fade to black", Pattern.CASE_INSENSITIVE);
    private static final Pattern BLACK_REQUEST = Pattern.compile(
            "(?:要|用|做|加|留|允许|保留|安排|可以|需要|希望|结尾|开头|片尾|片头).{0,12}$|(?:please|add|use|keep|allow)\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BLACK_OBJECTION = Pattern.compile(
            "不要|不能|不许|禁止|避免|别|不想|不需要|不允许|去掉|取消|修复|修好|解决|消除|去除|没有|出现|变成|怎么|为什么|(?:no|not|never|avoid|remove|fix|without|don['’]?t)\\b", Pattern.CASE_INSENSITIVE);
    private static final Pattern WANTS_STATIC = Pattern.compile(
            "静态画面|静态图|静帧视频|定格|单图|海报视频|幻灯片|PPT|一图流|still image|static poster|slideshow", Pattern.CASE_INSENSITIVE);
    private static final Pattern JS_START_END = Pattern.compile(
            "(?:start|t0)\\s*:\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(?:end|t1)\\s*:\\s*(\\d+(?:\\.\\d+)?)");
    private static final Pattern JS_START_DUR = Pattern.compile(
            "start\\s*:\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*duration\\s*:\\s*(\\d+(?:\\.\\d+)?)");
    private static final Pattern MD_MMSS_RANGE = Pattern.compile(
            "(\\d{1,2}):(\\d{2}(?:\\.\\d+)?)\\s*[–—\\-~至]\\s*(\\d{1,2}):(\\d{2}(?:\\.\\d+)?)");

    private FrameAudit() { }

    /** 16×16×3 紧凑色彩指纹，用于帧间静止检测与场景复用聚类。 */
    public static final class Fingerprint {
        private final byte[] rgb;

        Fingerprint(byte[] rgb) {
            this.rgb = rgb;
        }

        byte[] rgb() {
            return rgb;
        }

        @Override
        public boolean equals(Object o) {
            return this == o || (o instanceof Fingerprint other && java.util.Arrays.equals(rgb, other.rgb));
        }

        @Override
        public int hashCode() {
            return java.util.Arrays.hashCode(rgb);
        }

        @Override
        public String toString() {
            return FP_GRID + "x" + FP_GRID;
        }
    }

    /**
     * 一帧的统计。
     *
     * @param litRatio    亮像素占比
     * @param detail      颜色边界的块覆盖率或相邻块边界占比，两者取较大值
     * @param fingerprint 16×16 紧凑色彩指纹（可为 null，兼容旧构造器与单测）
     */
    public record Frame(int frame, double litRatio, double detail, Fingerprint fingerprint) {
        public Frame(int frame, double litRatio) { this(frame, litRatio, litRatio < LIT_RATIO ? 0.0 : 1.0, null); }
        public Frame(int frame, double litRatio, double detail) { this(frame, litRatio, detail, null); }
        boolean dark() { return detail < DETAIL_MIN; }
    }

    /** 一组相邻异常样本的范围；nearBlack 区分近黑与只有低细节的疑似空镜。 */
    public record BlackSpan(double fromSeconds, double toSeconds, boolean nearBlack) {
        public BlackSpan(double fromSeconds, double toSeconds) { this(fromSeconds, toSeconds, true); }
        /** 给人看的写法：「第 70–86 秒」。 */
        public String label() {
            return "第 " + UserWords.seconds(String.valueOf(fromSeconds)) + "–" + UserWords.seconds(String.valueOf(toSeconds)) + " 秒";
        }
    }

    /** 连续几乎静止（或仅微弱推拉）的疑似 PPT 区间。 */
    public record StaticSpan(double fromSeconds, double toSeconds, double avgMad, double staticIntervalRatio) {
        public String label() {
            return "第 " + UserWords.seconds(String.valueOf(fromSeconds)) + "–" + UserWords.seconds(String.valueOf(toSeconds)) + " 秒";
        }
    }

    /** 全片抽样视觉多样性统计（检测反复复用 3–4 张静态背景）。 */
    public record VarietyReport(int sampleCount, int uniqueLooks, double durationSeconds, boolean lowVariety) { }

    /** 工程分镜/原生页面镜头表节奏审计（无须出片即可识别超长静态镜）。 */
    public record ShotPacing(int shotCount, double totalSeconds, double longestShotSeconds, double avgShotSeconds,
            int overlongCount, boolean tooSlow, String sourceFile) { }

    /**
     * 要试渲染的帧：首、中、尾，加上按秒（片子长时按等距）抽的帧，总数不超过 {@link #MAX_FRAMES}。
     *
     * @param durationInFrames 总帧数
     * @param fps              帧率（≤0 时按 30）
     */
    public static List<Integer> sample(int durationInFrames, double fps) {
        if (durationInFrames <= 0) return List.of(0);
        double rate = fps > 0 ? fps : 30;
        var frames = new TreeSet<Integer>(RenderCheck.frames(durationInFrames));
        double step = Math.max(rate, (double) (durationInFrames - 1) / (MAX_FRAMES - frames.size()));
        for (double f = 0; f < durationInFrames && frames.size() < MAX_FRAMES; f += step) frames.add((int) Math.round(f));
        frames.removeIf(f -> f >= durationInFrames);
        return List.copyOf(frames);
    }

    /** 按截帧脚本一次的上限分批。 */
    public static List<List<Integer>> batches(List<Integer> frames) {
        List<List<Integer>> out = new ArrayList<>();
        for (int i = 0; i < frames.size(); i += BATCH) out.add(List.copyOf(frames.subList(i, Math.min(frames.size(), i + BATCH))));
        return out;
    }

    /** 读目录里 frame-00012.png 这样的帧；读不了的跳过。 */
    public static List<Frame> measureAll(Path dir) {
        List<Frame> out = new ArrayList<>();
        if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return out;
        try (var files = Files.list(dir)) {
            for (Path file : files.sorted().toList()) {
                Matcher name = FILE.matcher(file.getFileName().toString());
                if (!name.matches()) continue;
                try {
                    BufferedImage image = ImageIO.read(file.toFile());
                    if (image != null) {
                        out.add(measure(Integer.parseInt(name.group(1)), image));
                    }
                } catch (IOException | RuntimeException unreadable) {
                    // 读不了的帧不算黑也不算亮
                }
            }
        } catch (IOException unreadable) {
            return out;
        }
        out.sort(java.util.Comparator.comparingInt(Frame::frame));
        return out;
    }

    /** 原像素全覆盖，保留细线边界；透明像素按黑底合成，不能凭隐藏 RGB 判有内容。 */
    static Frame measure(int frame, BufferedImage image) {
        int w = image.getWidth(), h = image.getHeight();
        int cols = Math.min(GRID, w), rows = Math.min(GRID, h);
        double[][][] cells = new double[rows][cols][3];
        int[][] counts = new int[rows][cols];
        boolean[][] edges = new boolean[rows][cols];
        int[] pixels = image.getRGB(0, 0, w, h, null, 0, w);
        int lit = 0;
        for (int y = 0; y < h; y++) {
            int gy = y * rows / h;
            for (int x = 0; x < w; x++) {
                int gx = x * cols / w, i = y * w + x;
                int argb = pixels[i], a = argb >>> 24;
                int r = ((argb >> 16) & 255) * a / 255;
                int g = ((argb >> 8) & 255) * a / 255;
                int b = (argb & 255) * a / 255;
                int rgb = (r << 16) | (g << 8) | b;
                pixels[i] = rgb;
                if (0.2126 * r + 0.7152 * g + 0.0722 * b >= LUMA_LIT) lit++;
                cells[gy][gx][0] += r;
                cells[gy][gx][1] += g;
                cells[gy][gx][2] += b;
                counts[gy][gx]++;
                if ((x > 0 && colorEdge(rgb, pixels[i - 1])) || (y > 0 && colorEdge(rgb, pixels[i - w]))) {
                    edges[gy][gx] = true;
                }
            }
        }
        int covered = 0, boundaries = 0, pairs = 0;
        for (int y = 0; y < rows; y++) for (int x = 0; x < cols; x++) {
            if (edges[y][x]) covered++;
            for (int c = 0; c < 3; c++) cells[y][x][c] /= counts[y][x];
        }
        for (int y = 0; y < rows; y++) for (int x = 0; x < cols; x++) {
            if (x + 1 < cols) {
                pairs++;
                if (colorEdge(cells[y][x], cells[y][x + 1])) boundaries++;
            }
            if (y + 1 < rows) {
                pairs++;
                if (colorEdge(cells[y][x], cells[y + 1][x])) boundaries++;
            }
        }
        double detail = Math.max((double) covered / (rows * cols), pairs == 0 ? 0 : (double) boundaries / pairs);
        return new Frame(frame, (double) lit / pixels.length, detail, downsampleFingerprint(cells, rows, cols));
    }

    /** 将 64×64 均值网格压缩为 16×16×3 色彩指纹，用于帧间静止检测与场景复用聚类。 */
    private static Fingerprint downsampleFingerprint(double[][][] cells, int rows, int cols) {
        double[][][] sum = new double[FP_GRID][FP_GRID][3];
        int[][] cnt = new int[FP_GRID][FP_GRID];
        for (int y = 0; y < rows; y++) {
            int fy = y * FP_GRID / rows;
            for (int x = 0; x < cols; x++) {
                int fx = x * FP_GRID / cols;
                sum[fy][fx][0] += cells[y][x][0];
                sum[fy][fx][1] += cells[y][x][1];
                sum[fy][fx][2] += cells[y][x][2];
                cnt[fy][fx]++;
            }
        }
        byte[] rgb = new byte[FP_GRID * FP_GRID * 3];
        int idx = 0;
        for (int y = 0; y < FP_GRID; y++) {
            for (int x = 0; x < FP_GRID; x++) {
                int n = Math.max(1, cnt[y][x]);
                for (int c = 0; c < 3; c++) {
                    int v = (int) Math.round(Math.max(0.0, Math.min(255.0, sum[y][x][c] / n)));
                    rgb[idx++] = (byte) v;
                }
            }
        }
        return new Fingerprint(rgb);
    }

    private static double fingerprintMad(Fingerprint a, Fingerprint b) {
        byte[] ra = a.rgb(), rb = b.rgb();
        long sum = 0;
        for (int i = 0; i < ra.length; i++) {
            sum += Math.abs((ra[i] & 0xFF) - (rb[i] & 0xFF));
        }
        return (double) sum / ra.length;
    }

    private static double fingerprintChangedRatio(Fingerprint a, Fingerprint b) {
        byte[] ra = a.rgb(), rb = b.rgb();
        int changed = 0, cells = ra.length / 3;
        for (int i = 0; i < ra.length; i += 3) {
            if (Math.abs((ra[i] & 0xFF) - (rb[i] & 0xFF)) > EDGE_DELTA
                    || Math.abs((ra[i + 1] & 0xFF) - (rb[i + 1] & 0xFF)) > EDGE_DELTA
                    || Math.abs((ra[i + 2] & 0xFF) - (rb[i + 2] & 0xFF)) > EDGE_DELTA) {
                changed++;
            }
        }
        return cells == 0 ? 0.0 : (double) changed / cells;
    }

    /**
     * 找出最长的连续静止（或仅微推拉）疑似 PPT 区间。
     *
     * <p>排除纯黑/低细节帧（由 {@link #longestBlack} 单独负责）。满足以下任一条件时告警：
     * 1) 存在连续 ≥ {@link #MIN_STATIC_SECONDS} 秒的静止跨度；
     * 2) 45 秒以上长片中静止抽样间隔占比 ≥ {@link #STATIC_RATIO_WARN} 且最长静止段 ≥ 6 秒。</p>
     */
    public static StaticSpan longestStatic(List<Frame> frames, double fps) {
        if (frames == null || frames.size() < 2) return null;
        double rate = fps > 0 ? fps : 30;
        double totalDuration = (frames.get(frames.size() - 1).frame() - frames.get(0).frame()) / rate;
        int totalIntervals = 0, stillIntervals = 0;
        int runStart = -1, runLast = -1, runCount = 0;
        double runMadSum = 0;
        int bestStart = -1, bestLast = -1, bestCount = 0;
        double bestSpan = -1, bestMadSum = 0;

        for (int i = 1; i < frames.size(); i++) {
            Frame prev = frames.get(i - 1), curr = frames.get(i);
            boolean validPair = prev.fingerprint() != null && curr.fingerprint() != null
                    && !prev.dark() && !curr.dark() && curr.frame() > prev.frame();
            if (!validPair) {
                if (runStart >= 0) {
                    double span = (runLast - runStart) / rate;
                    if (span > bestSpan) {
                        bestSpan = span; bestStart = runStart; bestLast = runLast; bestCount = runCount; bestMadSum = runMadSum;
                    }
                    runStart = -1; runCount = 0; runMadSum = 0;
                }
                continue;
            }
            totalIntervals++;
            double mad = fingerprintMad(prev.fingerprint(), curr.fingerprint());
            double changed = fingerprintChangedRatio(prev.fingerprint(), curr.fingerprint());
            if (mad <= STATIC_MAD_MAX && changed <= STATIC_CHANGED_MAX) {
                stillIntervals++;
                if (runStart < 0) runStart = prev.frame();
                runLast = curr.frame();
                runCount++;
                runMadSum += mad;
            } else if (runStart >= 0) {
                double span = (runLast - runStart) / rate;
                if (span > bestSpan) {
                    bestSpan = span; bestStart = runStart; bestLast = runLast; bestCount = runCount; bestMadSum = runMadSum;
                }
                runStart = -1; runCount = 0; runMadSum = 0;
            }
        }
        if (runStart >= 0) {
            double span = (runLast - runStart) / rate;
            if (span > bestSpan) {
                bestSpan = span; bestStart = runStart; bestLast = runLast; bestCount = runCount; bestMadSum = runMadSum;
            }
        }
        if (bestStart < 0 || totalIntervals == 0) return null;
        double ratio = (double) stillIntervals / totalIntervals;
        boolean longFrozen = bestSpan >= MIN_STATIC_SECONDS - 1e-6;
        boolean choppyPpt = totalDuration >= 45.0 && frames.size() >= 8
                && ratio >= STATIC_RATIO_WARN && bestSpan >= 6.0 - 1e-6;
        if (!longFrozen && !choppyPpt) return null;
        return new StaticSpan(round(bestStart / rate), round(bestLast / rate),
                round(bestMadSum / Math.max(1, bestCount)), round(ratio));
    }

    /** 统计全片抽样帧的视觉画面多样性，捕捉整片反复复用 3–4 张固定背景的问题。 */
    public static VarietyReport visualVariety(List<Frame> frames, double fps) {
        if (frames == null || frames.isEmpty()) return new VarietyReport(0, 0, 0.0, false);
        double rate = fps > 0 ? fps : 30;
        double duration = frames.size() >= 2 ? (frames.get(frames.size() - 1).frame() - frames.get(0).frame()) / rate : 0.0;
        List<Fingerprint> valid = new ArrayList<>();
        for (Frame f : frames) {
            if (f.fingerprint() != null && !f.dark()) valid.add(f.fingerprint());
        }
        List<Fingerprint> centers = new ArrayList<>();
        for (Fingerprint fp : valid) {
            boolean matched = false;
            for (Fingerprint c : centers) {
                if (fingerprintMad(fp, c) <= SAME_LOOK_MAD) {
                    matched = true;
                    break;
                }
            }
            if (!matched) centers.add(fp);
        }
        int minExpectedLooks = Math.max(4, (int) Math.floor(duration / 50.0));
        boolean lowVariety = duration >= 60.0 && valid.size() >= 10
                && centers.size() <= minExpectedLooks
                && centers.size() < valid.size() * 0.35;
        return new VarietyReport(valid.size(), centers.size(), round(duration), lowVariety);
    }

    /**
     * 静态审计工作区里的分镜表或原生页面镜头表，检查单镜过长（PPT 式二三十秒长镜头）问题。
     * 不依赖渲染进程，Live-First 草稿与步骤流程中也能即时发现节奏失衡。
     */
    public static ShotPacing auditShotPacing(Path workspace) {
        if (workspace == null || !Files.isDirectory(workspace, LinkOption.NOFOLLOW_LINKS)) return null;
        List<Path> candidates = new ArrayList<>();
        Path nativeRoot = workspace.resolve("public").resolve("native");
        if (Files.isDirectory(nativeRoot, LinkOption.NOFOLLOW_LINKS)) {
            try (var dirs = Files.list(nativeRoot)) {
                for (Path d : dirs.sorted().toList()) {
                    Path index = d.resolve("index.html");
                    if (Files.isRegularFile(index, LinkOption.NOFOLLOW_LINKS)) candidates.add(index);
                }
            } catch (IOException ignored) { }
        }
        Path mvIndex = workspace.resolve("mv").resolve("index.html");
        if (Files.isRegularFile(mvIndex, LinkOption.NOFOLLOW_LINKS)) candidates.add(mvIndex);
        for (Path file : candidates) {
            ShotPacing pacing = parseJsShots(workspace, file);
            if (pacing != null) return pacing;
        }
        Path storyboard = workspace.resolve("storyboard.md");
        if (Files.isRegularFile(storyboard, LinkOption.NOFOLLOW_LINKS)) {
            return parseMarkdownShots(workspace, storyboard);
        }
        return null;
    }

    private static ShotPacing parseJsShots(Path workspace, Path file) {
        String text = readBounded(file);
        if (text == null) return null;
        List<double[]> ranges = new ArrayList<>();
        Matcher m1 = JS_START_END.matcher(text);
        while (m1.find()) {
            double s = Double.parseDouble(m1.group(1)), e = Double.parseDouble(m1.group(2));
            if (e > s && e - s <= 600.0) ranges.add(new double[] {s, e});
        }
        if (ranges.size() < 3) {
            ranges.clear();
            Matcher m2 = JS_START_DUR.matcher(text);
            while (m2.find()) {
                double s = Double.parseDouble(m2.group(1)), d = Double.parseDouble(m2.group(2));
                if (d > 0 && d <= 600.0) ranges.add(new double[] {s, s + d});
            }
        }
        return summarizePacing(workspace.relativize(file).toString().replace('\\', '/'), ranges);
    }

    private static ShotPacing parseMarkdownShots(Path workspace, Path file) {
        String text = readBounded(file);
        if (text == null) return null;
        List<double[]> ranges = new ArrayList<>();
        Matcher m = MD_MMSS_RANGE.matcher(text);
        while (m.find()) {
            double s = Integer.parseInt(m.group(1)) * 60.0 + Double.parseDouble(m.group(2));
            double e = Integer.parseInt(m.group(3)) * 60.0 + Double.parseDouble(m.group(4));
            if (e > s && e - s <= 600.0) ranges.add(new double[] {s, e});
        }
        return summarizePacing(workspace.relativize(file).toString().replace('\\', '/'), ranges);
    }

    private static ShotPacing summarizePacing(String sourceFile, List<double[]> ranges) {
        if (ranges.size() < 3) return null;
        double minStart = Double.MAX_VALUE, maxEnd = 0.0, longest = 0.0, sumDur = 0.0;
        int overlong = 0;
        for (double[] r : ranges) {
            double dur = r[1] - r[0];
            minStart = Math.min(minStart, r[0]);
            maxEnd = Math.max(maxEnd, r[1]);
            longest = Math.max(longest, dur);
            sumDur += dur;
            if (dur >= OVERLONG_SHOT_SECONDS) overlong++;
        }
        double total = Math.max(sumDur, maxEnd - minStart);
        double avg = sumDur / ranges.size();
        boolean tooSlow = total >= 60.0 && (longest >= 20.0 || (overlong >= 2 && avg >= 14.0));
        return new ShotPacing(ranges.size(), round(total), round(longest), round(avg), overlong, tooSlow, sourceFile);
    }

    private static String readBounded(Path file) {
        try {
            if (Files.size(file) > MAX_PACING_FILE_BYTES) return null;
            return Files.readString(file);
        } catch (IOException | RuntimeException ignored) {
            return null;
        }
    }

    /** 仅承认明确要求静态/PPT/单图海报视频的说法；否定优先。 */
    public static boolean allowsStatic(List<String> sources) {
        boolean allowed = false;
        if (sources == null) return false;
        for (String source : sources) {
            if (source == null) continue;
            for (String clause : source.split("[，,。.!！?？;；\\n]")) {
                Matcher mention = WANTS_STATIC.matcher(clause);
                boolean mentioned = false, requested = false;
                while (mention.find()) {
                    mentioned = true;
                    String before = clause.substring(0, mention.start());
                    requested |= BLACK_REQUEST.matcher(before).find();
                }
                if (mentioned) allowed = requested && !BLACK_OBJECTION.matcher(clause).find();
            }
        }
        return allowed;
    }

    public static boolean hasMotionIssue(StaticSpan staticSpan, VarietyReport variety, ShotPacing pacing) {
        return staticSpan != null
                || (variety != null && variety.lowVariety())
                || (pacing != null && pacing.tooSlow());
    }

    /** 发现疑似 PPT / 静态长镜 / 背景单调复用时回灌给 Agent 的指令。 */
    public static String motionFollowUpInstruction(StaticSpan staticSpan, VarietyReport variety, ShotPacing pacing) {
        StringBuilder sb = new StringBuilder("\n\n## 出片前节奏与动态检查：画面疑似静态 PPT 或镜头过长，请按叙事重排并补足动作\n\n");
        if (staticSpan != null) {
            sb.append("- **连续静止/微推拉区间**：").append(staticSpan.label())
                    .append(" 的相邻抽样帧几乎没有实质变化（平均色差 ").append(staticSpan.avgMad())
                    .append("，全片静止抽样占比 ").append((int) Math.round(staticSpan.staticIntervalRatio() * 100)).append("%）。\n");
        }
        if (variety != null && variety.lowVariety()) {
            sb.append("- **画面重复度过高**：约 ").append(UserWords.seconds(String.valueOf(variety.durationSeconds())))
                    .append(" 秒片长在 ").append(variety.sampleCount()).append(" 个抽样点中仅出现约 ")
                    .append(variety.uniqueLooks()).append(" 套视觉构图，存在反复复用少量静态背景的问题。\n");
        }
        if (pacing != null && pacing.tooSlow()) {
            sb.append("- **分镜/时间轴单镜过长**（`").append(pacing.sourceFile()).append("`）：覆盖约 ")
                    .append(UserWords.seconds(String.valueOf(pacing.totalSeconds()))).append(" 秒仅拆了 ")
                    .append(pacing.shotCount()).append(" 镜，最长单镜达 ")
                    .append(UserWords.seconds(String.valueOf(pacing.longestShotSeconds()))).append(" 秒，均镜 ")
                    .append(UserWords.seconds(String.valueOf(pacing.avgShotSeconds()))).append(" 秒（超过 16 秒的超长镜 ")
                    .append(pacing.overlongCount()).append(" 个）。\n");
        }
        sb.append("\n请直接修复以上问题，不要用微弱推拉（如 `scale 1.00→1.06`）或只画眨眼来敷衍：\n")
                .append("1. 将超过 12 秒的静态长镜头按乐句/情绪拆分为 3–8 秒的叙事节拍，通过景别切换（全景→中景→近景/特写）、机位角度、光线变化与人物/道具真实动作推进剧情；\n")
                .append("2. 分镜里写到的动作（如推推子、伸手、转身、眼神变化、道具特写）必须在代码里真实演出来，并让相邻镜头有清晰的因果衔接；\n")
                .append("3. 改完后截关键时刻的帧（覆盖改动段与前后切点）亲眼核对，确保肉眼可见的镜头推进与叙事连贯性。\n");
        return sb.toString();
    }

    /** 写进需求核对的动态/节奏检查项（kind = frames）。 */
    public static RequirementChecks.Check motionCheck(StaticSpan staticSpan, VarietyReport variety, ShotPacing pacing, boolean followUp) {
        String label = "画面动态与叙事节奏检查";
        if (!hasMotionIssue(staticSpan, variety, pacing)) {
            return new RequirementChecks.Check(RequirementChecks.FRAMES, label, RequirementChecks.PASSED,
                    followUp ? "复查后未发现超长静止段或单调复用背景" : "抽样画面与镜头节奏未发现明显 PPT 式静止停滞");
        }
        List<String> notes = new ArrayList<>();
        if (staticSpan != null) {
            notes.add(staticSpan.label() + "画面几乎静止（全片静止间隔约 "
                    + (int) Math.round(staticSpan.staticIntervalRatio() * 100) + "%）");
        }
        if (variety != null && variety.lowVariety()) {
            notes.add("抽样 " + variety.sampleCount() + " 帧仅约 " + variety.uniqueLooks() + " 套画面构图，疑似反复复用静态背景");
        }
        if (pacing != null && pacing.tooSlow()) {
            notes.add("镜头表最长单镜 " + UserWords.seconds(String.valueOf(pacing.longestShotSeconds()))
                    + " 秒、均镜 " + UserWords.seconds(String.valueOf(pacing.avgShotSeconds()))
                    + " 秒（" + pacing.shotCount() + " 镜）");
        }
        return new RequirementChecks.Check(RequirementChecks.FRAMES, label, RequirementChecks.UNVERIFIABLE,
                String.join("；", notes) + (followUp ? "（已复查一次，仍偏静态，请播放确认）" : "（疑似 PPT 静态节奏，请确认）"));
    }

    private static boolean colorEdge(int a, int b) {
        return Math.abs((a >> 16 & 255) - (b >> 16 & 255)) > EDGE_DELTA
                || Math.abs((a >> 8 & 255) - (b >> 8 & 255)) > EDGE_DELTA
                || Math.abs((a & 255) - (b & 255)) > EDGE_DELTA;
    }

    private static boolean colorEdge(double[] a, double[] b) {
        return Math.abs(a[0] - b[0]) > EDGE_DELTA || Math.abs(a[1] - b[1]) > EDGE_DELTA
                || Math.abs(a[2] - b[2]) > EDGE_DELTA;
    }

    /** 最长的一组相邻异常样本（跨度 ≥ {@link #MIN_BLACK_SECONDS}）；单帧异常不算（转场常见）。 */
    public static BlackSpan longestBlack(List<Frame> frames, double fps) {
        double rate = fps > 0 ? fps : 30;
        BlackSpan best = null;
        int start = -1, last = -1;
        boolean nearBlack = true;
        for (int i = 0; i <= frames.size(); i++) {
            boolean dark = i < frames.size() && frames.get(i).dark();
            if (dark) {
                if (start < 0) start = frames.get(i).frame();
                last = frames.get(i).frame();
                nearBlack &= frames.get(i).litRatio() < LIT_RATIO;
                continue;
            }
            if (start >= 0) {
                double span = (last - start) / rate;
                if (span >= MIN_BLACK_SECONDS - 1e-6 && (best == null || span > best.toSeconds() - best.fromSeconds())) {
                    best = new BlackSpan(round(start / rate), round(last / rate), nearBlack);
                }
            }
            start = -1;
            nearBlack = true;
        }
        return best;
    }

    /** 仅承认明确要求黑场的说法；后续否定或报错优先，单提黑屏不等于允许。 */
    public static boolean allowsBlack(List<String> sources) {
        boolean allowed = false;
        if (sources == null) return false;
        for (String source : sources) {
            if (source == null) continue;
            for (String clause : source.split("[，,。.!！?？;；\\n]")) {
                Matcher mention = WANTS_BLACK.matcher(clause);
                boolean mentioned = false, requested = false;
                while (mention.find()) {
                    mentioned = true;
                    String before = clause.substring(0, mention.start());
                    requested |= BLACK_REQUEST.matcher(before).find()
                            || before.isBlank() && clause.substring(mention.end()).isBlank()
                                && (mention.group().equals("淡出到黑") || mention.group().equalsIgnoreCase("fade to black"));
                }
                if (mentioned) allowed = requested && !BLACK_OBJECTION.matcher(clause).find();
            }
        }
        return allowed;
    }

    /** 回灌给 Agent 的指令。 */
    public static String followUpInstruction(BlackSpan span) {
        return "\n\n## 出片前抽样检查：有疑似黑屏或缺少主体的画面，请截帧确认\n\n"
                + "后端最多抽取 24 帧，" + span.label() + "的相邻样本亮度或细节较少，可能只剩底色 / 渐变；抽样不证明整段都没有内容。\n"
                + "- 用自检截帧命令截这一段中间的一帧亲眼看，找出原因（常见：嵌套 Sequence 里用了绝对帧号，内容落到段外；"
                + "from/durationInFrames 算错；透明度一直是 0；手写 SVG 写错——`<polygon points>` 只收「x,y x,y」，"
                + "「M x,y L …」这种路径要用 `<path d>`，写错整个图形不显示）；\n"
                + "- 这一段确实是有意留白（例如只剩一圈柔光的安静段），就在 decisions.md 写明理由后保留，不要为过检查硬加东西；低细节的抽样仍会标为待确认，笔记不会让它自动通过；\n"
                + "- 只修确认缺失的主体，其他画面不要动；修完再截一帧确认；\n"
                + "- 回复照常用画面语言写，只说你实际在截帧里看到的内容，不要描述成片里没有的东西。\n";
    }

    /** 写进需求核对的一项（契约 §14 的 checks.items，kind = frames）。 */
    public static RequirementChecks.Check check(BlackSpan black, boolean followUp) {
        String label = "画面黑屏与空镜抽样检查";
        if (black == null) {
            return new RequirementChecks.Check(RequirementChecks.FRAMES, label, RequirementChecks.PASSED,
                    "在最多 24 帧抽样中未发现持续的疑似黑屏或空镜；未覆盖的画面仍需播放确认");
        }
        return new RequirementChecks.Check(RequirementChecks.FRAMES, label,
                black.nearBlack() ? RequirementChecks.MISSING : RequirementChecks.UNVERIFIABLE,
                black.label() + (black.nearBlack() ? "的抽样画面几乎全黑" : "的抽样画面细节较少，疑似缺少主体或有意留白，请确认")
                        + (followUp ? "（已复查一次，仍有疑点）" : ""));
    }

    /** 没有读全本次实际要求的帧时不能宣称通过，也不能跨缺帧推断连续黑段。 */
    public static boolean complete(List<Frame> measured, List<Integer> expected) {
        return expected != null && !expected.isEmpty() && measured.stream().map(Frame::frame).collect(java.util.stream.Collectors.toSet())
                .containsAll(expected);
    }

    public static RequirementChecks.Check unavailable() {
        return new RequirementChecks.Check(RequirementChecks.FRAMES, "画面黑屏与空镜抽样检查", RequirementChecks.UNVERIFIABLE,
                "本轮抽样帧未能完整读取，画面是否存在黑屏或空镜尚未确认");
    }

    private static double round(double seconds) {
        return Double.parseDouble(String.format(Locale.ROOT, "%.2f", seconds));
    }
}
