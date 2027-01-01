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
 * 试渲染帧抽样与基础像素测量（供显式 Bot 审查任务使用）。
 */
public final class FrameAudit {
    /** 0–255 亮度，高于它算「亮着」。 */
    static final int LUMA_LIT = 40;
    /** 亮着的取样点占比低于它算近黑（0.5%）。 */
    static final double LIT_RATIO = 0.005;
    /** 相邻异常样本的时间跨度达到这么长时提示；不证明中间每帧都异常。 */
    static final double MIN_BLACK_SECONDS = 1.0;
    /** 一次检查最多抽这么多帧。 */
    static final int MAX_FRAMES = 24;
    static final int BATCH = 24;
    /** 每边最多 64 个块，用于统计边界在画面中的覆盖范围。 */
    static final int GRID = 64;
    /** 任一 RGB 通道差超过它算边界（0–255）。 */
    static final int EDGE_DELTA = 12;
    /** 边界覆盖不足时仅提示疑似空镜（0.4%）。 */
    static final double DETAIL_MIN = 0.004;
    private static final Pattern FILE = Pattern.compile("frame-(\\d+)\\.(?i:png|jpe?g)");

    private FrameAudit() { }

    /**
     * 一帧的统计。
     *
     * @param litRatio 亮像素占比
     * @param detail   颜色边界的块覆盖率或相邻块边界占比，两者取较大值
     */
    public record Frame(int frame, double litRatio, double detail) {
        public Frame(int frame, double litRatio) { this(frame, litRatio, litRatio < LIT_RATIO ? 0.0 : 1.0); }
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
        return new Frame(frame, (double) lit / pixels.length, detail);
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

    /** 没有读全本次实际要求的帧时不能宣称通过，也不能跨缺帧推断连续黑段。 */
    public static boolean complete(List<Frame> measured, List<Integer> expected) {
        return expected != null && !expected.isEmpty() && measured.stream().map(Frame::frame).collect(java.util.stream.Collectors.toSet())
                .containsAll(expected);
    }

    private static double round(double seconds) {
        return Double.parseDouble(String.format(Locale.ROOT, "%.2f", seconds));
    }
}
