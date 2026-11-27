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
 * 核对只看源码文字，Agent 自检只看代码。这里按秒抽帧，统计每帧「亮着的像素」占比，
 * 连续近黑跨度 ≥ 1 秒就判不通过、回灌一次。用户明确要黑场时不查。</p>
 *
 * <p>只看亮度，不评价好不好看：「近黑」= 亮度 ≥ {@value #LUMA_LIT} 的取样点不到 {@value #LIT_RATIO}，
 * 画面中间只剩一个小点也算近黑（音乐片 29–42 秒就是这样）。</p>
 */
public final class FrameAudit {
    /** 0–255 亮度，高于它算「亮着」。 */
    static final int LUMA_LIT = 40;
    /** 亮着的取样点占比低于它算近黑（0.5%）。 */
    static final double LIT_RATIO = 0.005;
    /** 连续近黑达到这么长判不通过。 */
    static final double MIN_BLACK_SECONDS = 1.0;
    /** 一次检查最多抽这么多帧：截帧脚本一次的上限，一次调用就够，不多占检查的临时额度。
        24 秒以内的片子每秒一帧；更长的等距抽，90 秒的片子约每 3.9 秒一帧，十几秒的黑段照样抓得到。 */
    static final int MAX_FRAMES = 24;
    static final int BATCH = 24;
    /** 每边取样点数：64×64 足够判断大面积亮暗，读一张 1080p PNG 不到 50ms。 */
    private static final int GRID = 64;
    private static final Pattern FILE = Pattern.compile("frame-(\\d+)\\.png");
    private static final Pattern WANTS_BLACK = Pattern.compile("黑场|黑屏|全黑|淡出到黑|淡入黑|渐黑|fade to black", Pattern.CASE_INSENSITIVE);

    private FrameAudit() { }

    /** 一帧的亮度统计。 */
    public record Frame(int frame, double litRatio) {
        boolean dark() { return litRatio < LIT_RATIO; }
    }

    /** 一段连续近黑。 */
    public record BlackSpan(double fromSeconds, double toSeconds) {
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
                    if (image != null) out.add(new Frame(Integer.parseInt(name.group(1)), litRatio(image)));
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

    /** 亮着的取样点占比。 */
    static double litRatio(BufferedImage image) {
        int w = image.getWidth(), h = image.getHeight();
        if (w <= 0 || h <= 0) return 0;
        int lit = 0, total = 0;
        for (int gy = 0; gy < GRID; gy++) {
            int y = (int) ((gy + 0.5) * h / GRID);
            for (int gx = 0; gx < GRID; gx++) {
                int x = (int) ((gx + 0.5) * w / GRID);
                int rgb = image.getRGB(x, y);
                int r = (rgb >> 16) & 0xff, g = (rgb >> 8) & 0xff, b = rgb & 0xff;
                double luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                if (luma >= LUMA_LIT) lit++;
                total++;
            }
        }
        return (double) lit / total;
    }

    /** 最长的一段连续近黑（跨度 ≥ {@link #MIN_BLACK_SECONDS}）；没有返回 null。只有一帧黑不算（转场常见）。 */
    public static BlackSpan longestBlack(List<Frame> frames, double fps) {
        double rate = fps > 0 ? fps : 30;
        BlackSpan best = null;
        int start = -1, last = -1;
        for (int i = 0; i <= frames.size(); i++) {
            boolean dark = i < frames.size() && frames.get(i).dark();
            if (dark) {
                if (start < 0) start = frames.get(i).frame();
                last = frames.get(i).frame();
                continue;
            }
            if (start >= 0) {
                double span = (last - start) / rate;
                if (span >= MIN_BLACK_SECONDS - 1e-6 && (best == null || span > best.toSeconds() - best.fromSeconds())) {
                    best = new BlackSpan(round(start / rate), round(last / rate));
                }
            }
            start = -1;
        }
        return best;
    }

    /** 用户原话里要黑场：不做近黑检查。 */
    public static boolean allowsBlack(List<String> sources) {
        return sources != null && sources.stream().anyMatch(s -> s != null && WANTS_BLACK.matcher(s).find());
    }

    /** 回灌给 Agent 的指令。 */
    public static String followUpInstruction(BlackSpan span) {
        return "\n\n## 出片前检查：成片有一段几乎全黑\n\n"
                + "后端按秒试渲染了成片，" + span.label() + "的画面几乎全黑（只剩极少亮像素），用户没有要求黑场。\n"
                + "- 用自检截帧命令截这一段中间的一帧亲眼看，找出原因（常见：嵌套 Sequence 里用了绝对帧号，内容落到段外；"
                + "from/durationInFrames 算错；透明度一直是 0）；\n"
                + "- 只修让这段变黑的问题，其他画面不要动；修完再截一帧确认这段有内容；\n"
                + "- 回复照常用画面语言写，只说你实际在截帧里看到的内容，不要描述成片里没有的东西。\n";
    }

    /** 写进需求核对的一项（契约 §14 的 checks.items，kind = frames）。 */
    public static RequirementChecks.Check check(BlackSpan black, boolean followUp) {
        String label = "画面没有长段黑屏";
        if (black == null) {
            return new RequirementChecks.Check(RequirementChecks.FRAMES, label, RequirementChecks.PASSED,
                    "出片前按秒试渲染，没有发现连续 1 秒以上几乎全黑的画面");
        }
        return new RequirementChecks.Check(RequirementChecks.FRAMES, label, RequirementChecks.MISSING,
                black.label() + "几乎全黑" + (followUp ? "（已让 AI 修过一次，仍没修好）" : ""));
    }

    private static double round(double seconds) {
        return Double.parseDouble(String.format(Locale.ROOT, "%.2f", seconds));
    }
}
