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
    private static final Pattern FILE = Pattern.compile("frame-(\\d+)\\.(?i:png|jpe?g)");
    private static final Pattern WANTS_BLACK = Pattern.compile("黑场|黑屏|全黑|淡出到黑|淡入黑|渐黑|fade to black", Pattern.CASE_INSENSITIVE);
    private static final Pattern BLACK_REQUEST = Pattern.compile(
            "(?:要|用|做|加|留|允许|保留|安排|可以|需要|希望|结尾|开头|片尾|片头).{0,12}$|(?:please|add|use|keep|allow)\\s*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern BLACK_OBJECTION = Pattern.compile(
            "不要|不能|不许|禁止|避免|别|不想|不需要|不允许|去掉|取消|修复|修好|解决|消除|去除|没有|出现|变成|怎么|为什么|(?:no|not|never|avoid|remove|fix|without|don['’]?t)\\b", Pattern.CASE_INSENSITIVE);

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
