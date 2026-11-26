package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.project.service.ProjectSourceLayout;

import lombok.extern.slf4j.Slf4j;

/**
 * 需求核对（确定性，不靠模型）。
 *
 * <p>实测 Agent 的截帧自检只看「好不好看」，不核对需求里的具体文字、数值、时长与画幅：
 * 需求写「配文「用户已写下 120 万篇笔记」」，成片却换了一句；进度条要求 1/30，成片点亮了 30 格。
 * 这里从用户原话里提取能机械核对的项，出片前对照工程核对：</p>
 * <ul>
 *   <li>引号文字（「」“”『』）与数值（万/亿、百分比、分数、时刻）：在 src/ 等源码文本里逐字查找
 *       （规范化全半角与空白，去掉注释）。找不到就是「未找到」——这只说明源码里没有这串字，
 *       不假装检查了画面；</li>
 *   <li>时长、画幅：对照合成的实际 durationInFrames / fps / width / height。</li>
 * </ul>
 * <p>规则宁缺勿错：时长要有「10 秒的」「时长 10 秒」这类上下文且全文只有一个值，
 * 画幅只认常见比例或「竖屏/横屏/方形」且不自相矛盾，未加引号的普通数字一律不提。</p>
 *
 * <p>来源按时间顺序：prompt.original.md → corrections.md 的用户原话 → 本轮意图。时长、画幅取最新
 * 来源里的值；文字与数值只出现在较早来源、之后又有新要求时，找不到记为「无法自动核对」
 * （可能已被后来的修改替换），不当作缺失回灌。</p>
 */
@Slf4j
public final class RequirementChecks {
    public static final String TEXT = "text";
    public static final String NUMBER = "number";
    public static final String DURATION = "duration";
    public static final String ASPECT = "aspect";

    public static final String PASSED = "passed";
    public static final String MISSING = "missing";
    public static final String UNVERIFIABLE = "unverifiable";

    /** 写给 Agent 读的需求清单（qa/ 不进源码指纹、不写回项目）。 */
    public static final Path REQUIREMENTS_FILE = Path.of("qa", "requirements.json");
    public static final Path RESULT_FILE = Path.of("qa", "requirement-checks.json");

    private static final int MAX_ITEMS = 24;
    private static final long MAX_FILE_BYTES = 1_048_576;
    private static final long MAX_TOTAL_BYTES = 8 * 1_048_576;
    private static final Set<String> TEXT_EXTENSIONS = Set.of("ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "css", "md", "txt", "html", "svg");
    private static final Set<String> RATIOS = Set.of("16:9", "9:16", "1:1", "4:3", "3:4", "4:5", "5:4", "21:9", "2:1", "1:2", "3:2", "2:3");

    private static final Pattern QUOTED = Pattern.compile("「([^「」\\n]{1,80})」|“([^“”\\n]{1,80})”|『([^『』\\n]{1,80})』");
    private static final Pattern HTML_COMMENT = Pattern.compile("<!--.*?-->", Pattern.DOTALL);
    private static final Pattern URL = Pattern.compile("https?://\\S+");
    private static final String SECONDS = "(?:秒钟?|s(?![a-zA-Z]))";
    private static final Pattern DURATION_AFTER = Pattern.compile("(\\d+(?:\\.\\d+)?)\\s*" + SECONDS
            + "(?=\\s*(?:的|左右的|长的|视频|短视频|短片|宣传片|开场|片头|动画|广告))");
    private static final Pattern DURATION_BEFORE = Pattern.compile("(?:总时长|时长|总长|片长|长度)\\s*(?:为|是|约|控制在|：|:)?\\s*(\\d+(?:\\.\\d+)?)\\s*" + SECONDS);
    private static final Pattern RATIO = Pattern.compile("(?<![\\d:.])(\\d{1,2})\\s*[:：]\\s*(\\d{1,2})(?![\\d:：.])");
    private static final Pattern BIG_NUMBER = Pattern.compile("(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*(万|亿)");
    private static final Pattern PERCENT = Pattern.compile("(?<![\\d.])(\\d+(?:\\.\\d+)?)\\s*[%％]");
    private static final Pattern FRACTION = Pattern.compile("(?<![\\d/.])(\\d{1,4})\\s*/\\s*(\\d{1,4})(?![\\d/.])");
    private static final Pattern CLOCK = Pattern.compile("(?<![\\d:.])(\\d{1,2})[:：](\\d{2})(?![\\d:：.])");
    private static final Pattern BLOCK_COMMENT = Pattern.compile("/\\*.*?\\*/", Pattern.DOTALL);
    private static final Pattern LINE_COMMENT = Pattern.compile("(?m)(^|[\\s;{}()])//[^\\n]*");

    private static final ObjectMapper JSON = new ObjectMapper();

    private RequirementChecks() { }

    /**
     * 一条可核对的需求项。
     *
     * @param kind    text / number / duration / aspect
     * @param label   给人看的写法（如「30 天早起挑战」、时长 10 秒、画幅 9:16）
     * @param value   核对用的值（文字原文、秒数、比例或 portrait/landscape/square）
     * @param current 出现在最新的需求来源里（只在较早来源里的文字/数值找不到时不算缺失）
     */
    public record Item(String kind, String label, String value, boolean current) { }

    /** 提取结果。 */
    public record Requirements(List<Item> items) {
        @JsonIgnore public boolean isEmpty() { return items.isEmpty(); }
    }

    /** 合成的实际规格。 */
    public record Meta(int durationInFrames, int width, int height, double fps) { }

    /** 单项核对结果。 */
    public record Check(String kind, String label, String status, String detail) { }

    /**
     * 核对汇总，进创作任务结果的 {@code checks} 字段（契约 §14）。
     *
     * @param total        项数
     * @param passed       已满足项数
     * @param missing      未找到项的标签
     * @param unverifiable 无法自动核对项的标签
     * @param items        全部项
     * @param followUp     是否已把缺失项回灌给 Agent 补过一轮
     */
    public record Result(int total, int passed, List<String> missing, List<String> unverifiable,
                         List<Check> items, boolean followUp) {
        @JsonIgnore public boolean hasMissing() { return !missing.isEmpty(); }
        Result withFollowUp() { return new Result(total, passed, missing, unverifiable, items, true); }
    }

    // ---------- 来源与提取 ----------

    /**
     * 按时间顺序读出用户原话：原文正文（去掉模板标题、引用说明与占位）、corrections.md 里的用户原话、本轮意图。
     * 本轮意图与最近一条原话相同时不重复计入。
     */
    public static List<String> sources(Path root, String intent) {
        List<String> out = new ArrayList<>();
        String original = read(root.resolve("prompt.original.md"));
        if (original != null) {
            StringBuilder body = new StringBuilder();
            for (String line : original.split("\n")) {
                String trimmed = line.trim();
                if (trimmed.startsWith("#") || trimmed.startsWith(">") || trimmed.contains("在这里粘贴用户原始")) continue;
                body.append(line).append('\n');
            }
            if (!body.toString().isBlank()) out.add(body.toString());
        }
        String corrections = read(root.resolve("corrections.md"));
        if (corrections != null) {
            StringBuilder said = null;
            for (String line : corrections.split("\n")) {
                String trimmed = line.trim();
                if (trimmed.startsWith("- 用户原话：")) {
                    if (said != null && !said.toString().isBlank()) out.add(said.toString().trim());
                    said = new StringBuilder(trimmed.substring("- 用户原话：".length()));
                } else if (trimmed.startsWith("## ") || trimmed.startsWith("<!--")) {
                    if (said != null && !said.toString().isBlank()) out.add(said.toString().trim());
                    said = null;
                } else if (said != null) {
                    said.append('\n').append(line);
                }
            }
            if (said != null && !said.toString().isBlank()) out.add(said.toString().trim());
        }
        if (intent != null && !intent.isBlank()) {
            String last = out.isEmpty() ? null : out.get(out.size() - 1);
            if (last == null || !normalize(last).equals(normalize(intent))) out.add(intent);
        }
        return out;
    }

    /** 提问卡答案（{@code [form answers — id]}）或方向样张选择（{@code [sketch — id]}）。 */
    static boolean isChoiceMessage(String text) {
        if (text == null) return false;
        String lower = text.strip().toLowerCase(java.util.Locale.ROOT);
        return lower.startsWith("[form answers") || lower.startsWith("[sketch");
    }

    /** 从用户原话里提取可核对项（保守：宁缺勿错）。 */
    public static Requirements extract(List<String> sources) {
        Map<String, Item> found = new LinkedHashMap<>();
        String duration = null;
        String aspect = null;
        for (int i = 0; i < sources.size(); i++) {
            boolean current = i == sources.size() - 1;
            String text = URL.matcher(HTML_COMMENT.matcher(sources.get(i)).replaceAll(" ")).replaceAll(" ");
            if (isChoiceMessage(text)) {
                /* 表单答案 / 样张选择：引号与数字是 Agent 写的选项文案（「技术分解」“静音”「30 小时」），
                   不是要上屏的字；只认其中用户选定的时长与画幅。 */
                String d = durationOf(text);
                if (d != null) duration = d;
                String a = aspectOf(text);
                if (a != null) aspect = a;
                continue;
            }
            Matcher quoted = QUOTED.matcher(text);
            while (quoted.find()) {
                String value = firstGroup(quoted).trim();
                if (normalize(value).isEmpty()) continue;
                put(found, new Item(TEXT, "「" + value + "」", value, current));
            }
            String bare = QUOTED.matcher(text).replaceAll(" ");
            numbers(bare, current, found);
            String d = durationOf(text);
            if (d != null) duration = d;
            String a = aspectOf(text);
            if (a != null) aspect = a;
        }
        List<Item> items = new ArrayList<>();
        if (aspect != null && !aspect.isEmpty()) items.add(new Item(ASPECT, "画幅 " + aspectLabel(aspect), aspect, true));
        if (duration != null && !duration.isEmpty()) items.add(new Item(DURATION, "时长 " + duration + " 秒", duration, true));
        for (Item item : found.values()) {
            if (items.size() >= MAX_ITEMS) break;
            items.add(item);
        }
        return new Requirements(List.copyOf(items));
    }

    private static void numbers(String text, boolean current, Map<String, Item> found) {
        Matcher big = BIG_NUMBER.matcher(text);
        while (big.find()) put(found, new Item(NUMBER, big.group(1) + big.group(2), big.group(1) + big.group(2), current));
        Matcher percent = PERCENT.matcher(text);
        while (percent.find()) put(found, new Item(NUMBER, percent.group(1) + "%", percent.group(1) + "%", current));
        Matcher fraction = FRACTION.matcher(text);
        while (fraction.find()) {
            if ("0".equals(fraction.group(2))) continue;
            String value = fraction.group(1) + "/" + fraction.group(2);
            put(found, new Item(NUMBER, value, value, current));
        }
        Matcher clock = CLOCK.matcher(text);
        while (clock.find()) {
            int hour = Integer.parseInt(clock.group(1));
            int minute = Integer.parseInt(clock.group(2));
            String value = hour + ":" + clock.group(2);
            if (hour > 23 || minute > 59 || RATIOS.contains(value)) continue;
            put(found, new Item(NUMBER, value, value, current));
        }
    }

    private static void put(Map<String, Item> found, Item item) {
        String key = item.kind() + "|" + normalize(item.value());
        Item existing = found.get(key);
        if (existing != null) {
            if (item.current() && !existing.current()) found.put(key, new Item(existing.kind(), existing.label(), existing.value(), true));
            return;
        }
        if (found.size() < MAX_ITEMS) found.put(key, item);
    }

    /** 本段话里的时长：没提为 null，提了多个不同值（可能是分镜时长）为空串。 */
    static String durationOf(String text) {
        var values = new java.util.LinkedHashSet<String>();
        for (Pattern pattern : List.of(DURATION_AFTER, DURATION_BEFORE)) {
            Matcher matcher = pattern.matcher(text);
            while (matcher.find()) values.add(plainNumber(matcher.group(1)));
        }
        if (values.isEmpty()) return null;
        return values.size() == 1 ? values.iterator().next() : "";
    }

    /** 本段话里的画幅：比例（9:16）或朝向（portrait/landscape/square）；没提为 null，自相矛盾为空串。 */
    static String aspectOf(String text) {
        var ratios = new java.util.LinkedHashSet<String>();
        Matcher ratio = RATIO.matcher(text);
        while (ratio.find()) {
            String value = Integer.parseInt(ratio.group(1)) + ":" + Integer.parseInt(ratio.group(2));
            if (RATIOS.contains(value)) ratios.add(value);
        }
        var orientations = new java.util.LinkedHashSet<String>();
        if (text.contains("竖屏") || text.contains("竖版")) orientations.add("portrait");
        if (text.contains("横屏") || text.contains("横版")) orientations.add("landscape");
        if (text.contains("正方形画幅") || text.contains("方形画幅")) orientations.add("square");
        if (ratios.size() > 1 || orientations.size() > 1) return "";
        if (ratios.size() == 1) {
            String value = ratios.iterator().next();
            if (!orientations.isEmpty() && !orientations.contains(orientation(value))) return "";
            return value;
        }
        return orientations.isEmpty() ? null : orientations.iterator().next();
    }

    private static String orientation(String ratio) {
        String[] parts = ratio.split(":");
        int w = Integer.parseInt(parts[0]);
        int h = Integer.parseInt(parts[1]);
        return w > h ? "landscape" : w < h ? "portrait" : "square";
    }

    private static String aspectLabel(String aspect) {
        return switch (aspect) {
            case "portrait" -> "竖屏";
            case "landscape" -> "横屏";
            case "square" -> "方形";
            default -> aspect;
        };
    }

    private static String firstGroup(Matcher matcher) {
        for (int g = 1; g <= matcher.groupCount(); g++) if (matcher.group(g) != null) return matcher.group(g);
        return "";
    }

    private static String plainNumber(String value) {
        java.math.BigDecimal number = new java.math.BigDecimal(value).stripTrailingZeros();
        return number.scale() <= 0 ? number.toBigInteger().toString() : number.toPlainString();
    }

    // ---------- 核对 ----------

    /** 规范化：全半角统一（NFKC）、去空白、小写。 */
    static String normalize(String value) {
        if (value == null) return "";
        return Normalizer.normalize(value, Normalizer.Form.NFKC).replaceAll("\\s+", "").toLowerCase(Locale.ROOT);
    }

    /**
     * 工程源码文本（源码清单内的文本文件，去掉注释后规范化拼接）。读不了（符号链接、特殊文件、超限）返回 null。
     */
    public static String sourceText(Path root) {
        try {
            StringBuilder all = new StringBuilder();
            long total = 0;
            for (Path file : ProjectSourceLayout.files(root)) {
                String name = file.getFileName().toString();
                int dot = name.lastIndexOf('.');
                if (dot < 0 || !TEXT_EXTENSIONS.contains(name.substring(dot + 1).toLowerCase(Locale.ROOT))) continue;
                long size = Files.size(file);
                if (size > MAX_FILE_BYTES) continue;
                total += size;
                if (total > MAX_TOTAL_BYTES) return null;
                String text = Files.readString(file, StandardCharsets.UTF_8);
                text = LINE_COMMENT.matcher(BLOCK_COMMENT.matcher(text).replaceAll(" ")).replaceAll("$1 ");
                all.append(normalize(text)).append('\u0000');
            }
            return all.toString();
        } catch (IOException | RuntimeException failure) {
            log.warn("读取工程源码用于需求核对失败：{}", root, failure);
            return null;
        }
    }

    /**
     * 逐项核对。
     *
     * @param requirements 需求项
     * @param source       {@link #sourceText} 的结果；null 表示源码不可读
     * @param meta         合成实际规格；null 表示读不到
     */
    public static Result verify(Requirements requirements, String source, Meta meta) {
        List<Check> checks = new ArrayList<>();
        for (Item item : requirements.items()) checks.add(check(item, source, meta));
        List<String> missing = new ArrayList<>();
        List<String> unverifiable = new ArrayList<>();
        int passed = 0;
        for (Check check : checks) {
            switch (check.status()) {
                case PASSED -> passed++;
                case MISSING -> missing.add(check.label());
                default -> unverifiable.add(check.label());
            }
        }
        return new Result(checks.size(), passed, List.copyOf(missing), List.copyOf(unverifiable), List.copyOf(checks), false);
    }

    private static Check check(Item item, String source, Meta meta) {
        return switch (item.kind()) {
            case DURATION -> checkDuration(item, meta);
            case ASPECT -> checkAspect(item, meta);
            default -> {
                if (source == null) yield new Check(item.kind(), item.label(), UNVERIFIABLE, "工程源码无法读取");
                boolean found = false;
                for (String variant : variants(item)) if (!variant.isEmpty() && source.contains(variant)) { found = true; break; }
                if (found) yield new Check(item.kind(), item.label(), PASSED, "源码里找到这串字");
                if (!item.current()) yield new Check(item.kind(), item.label(), UNVERIFIABLE, "只见于较早的需求，之后有新的修改要求，可能已被替换");
                yield new Check(item.kind(), item.label(), MISSING, "源码里没有找到这串字（未检查画面，只核对源码文本）");
            }
        };
    }

    /** 数值的等价写法：120万 ↔ 1200000 / 1,200,000。文字只按规范化原文找。 */
    private static List<String> variants(Item item) {
        String value = normalize(item.value());
        if (!NUMBER.equals(item.kind())) return List.of(value);
        Matcher big = Pattern.compile("^(\\d+(?:\\.\\d+)?)(万|亿)$").matcher(value);
        if (big.matches()) {
            java.math.BigDecimal number = new java.math.BigDecimal(big.group(1))
                    .multiply(java.math.BigDecimal.TEN.pow("万".equals(big.group(2)) ? 4 : 8)).stripTrailingZeros();
            if (number.scale() <= 0) {
                String plain = number.toBigInteger().toString();
                return List.of(value, plain, String.format(Locale.ROOT, "%,d", number.toBigInteger()));
            }
        }
        return List.of(value);
    }

    private static Check checkDuration(Item item, Meta meta) {
        if (meta == null || meta.fps() <= 0 || meta.durationInFrames() <= 0) {
            return new Check(DURATION, item.label(), UNVERIFIABLE, "读不到合成的实际时长");
        }
        double expected = Double.parseDouble(item.value());
        double actual = meta.durationInFrames() / meta.fps();
        String detail = String.format(Locale.ROOT, "实际 %.1f 秒（%d 帧 @ %s fps）", actual, meta.durationInFrames(), plainNumber(String.valueOf(meta.fps())));
        double tolerance = Math.max(0.5, 1.0 / meta.fps());
        return new Check(DURATION, item.label(), Math.abs(actual - expected) <= tolerance ? PASSED : MISSING, detail);
    }

    private static Check checkAspect(Item item, Meta meta) {
        if (meta == null || meta.width() <= 0 || meta.height() <= 0) {
            return new Check(ASPECT, item.label(), UNVERIFIABLE, "读不到合成的实际尺寸");
        }
        String detail = "实际 " + meta.width() + "×" + meta.height();
        String actualOrientation = meta.width() > meta.height() ? "landscape" : meta.width() < meta.height() ? "portrait" : "square";
        boolean ok;
        if (item.value().contains(":")) {
            String[] parts = item.value().split(":");
            double expected = Double.parseDouble(parts[0]) / Double.parseDouble(parts[1]);
            double actual = (double) meta.width() / meta.height();
            ok = Math.abs(actual - expected) / expected <= 0.01;
        } else ok = item.value().equals(actualOrientation);
        return new Check(ASPECT, item.label(), ok ? PASSED : MISSING, detail);
    }

    // ---------- 落盘与给 Agent 的文字 ----------

    /** 把需求清单写进工作副本 qa/requirements.json（qa/ 不进源码指纹、不写回）。写不进去不阻断创作。 */
    public static void writeRequirements(Path workspace, Requirements requirements) {
        writeJson(workspace, REQUIREMENTS_FILE, Map.of("items", requirements.items()));
    }

    /** 把核对结果写进工作副本 qa/requirement-checks.json，便于回灌轮次的 Agent 查看。 */
    public static void writeResult(Path workspace, Result result) {
        writeJson(workspace, RESULT_FILE, result);
    }

    private static void writeJson(Path workspace, Path relative, Object value) {
        try {
            Path qa = workspace.resolve("qa");
            if (Files.isSymbolicLink(qa)) throw new IOException("qa 不能是符号链接");
            Files.createDirectories(qa);
            Path target = workspace.resolve(relative);
            if (Files.exists(target, LinkOption.NOFOLLOW_LINKS) && !Files.isRegularFile(target, LinkOption.NOFOLLOW_LINKS)) {
                throw new IOException("目标不是普通文件");
            }
            Files.writeString(target, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(value) + "\n");
        } catch (IOException | RuntimeException failure) {
            log.warn("写入需求核对文件失败：{}", relative, failure);
        }
    }

    /** 给 Agent 的「必须满足的具体项」清单；没有可核对项时为空串。 */
    public static String instructionBlock(Requirements requirements) {
        if (requirements.isEmpty()) return "";
        StringBuilder text = new StringBuilder("\n\n必须满足的具体项（从用户原话逐字提取，后端出片前会对照工程逐项核对；清单也在 qa/requirements.json）：\n");
        for (Item item : requirements.items()) {
            text.append("- ").append(describe(item)).append('\n');
        }
        text.append("引号里的文字与数值要逐字出现在画面文字里（写进 src/ 源码，不要改写、换同义句或拆成图片）；")
                .append("时长与画幅以合成的 durationInFrames / fps / width / height 为准。\n")
                .append("「从 A 涨到 B」这类要求，结尾状态必须停在 B，不要多走。\n")
                .append("分数、百分比、进度（如 1/30、40%）要让画面上的长度、格数或角度与数值成比例：1/30 的进度条只填满三十分之一，")
                .append("不能写着 1/30 却画满整条。后端只能核对文字，比例要你在自检帧里亲眼确认。\n");
        return text.toString();
    }

    private static String describe(Item item) {
        return switch (item.kind()) {
            case DURATION -> "总时长 " + item.value() + " 秒（durationInFrames = " + item.value() + " × fps）";
            case ASPECT -> "画幅 " + aspectLabel(item.value()) + (item.value().contains(":") ? "（width:height = " + item.value() + "）" : "");
            case NUMBER -> "数值 " + item.value() + " 原样出现";
            default -> "文字 " + item.label() + " 逐字出现";
        };
    }

    /** 回灌给 Agent 的补齐指令（只列「未找到」项）。 */
    public static String followUpInstruction(Result result) {
        StringBuilder text = new StringBuilder("出片前核对发现下列用户明确要求的具体项在工程里没有找到：\n");
        for (Check check : result.items()) {
            if (MISSING.equals(check.status())) text.append("- ").append(check.label()).append("：").append(check.detail()).append('\n');
        }
        text.append("""
                请只补齐这些项，其他画面保持不变：引号文字与数值要逐字写进画面文字；时长、画幅改合成参数。
                确实做不到的，在最终回复里平实说明哪一项没做到、为什么。
                自检次数沿用本轮剩余额度，用完就直接结束。最终回复里的秒数与数值以工程里的实际常量为准。
                """);
        return text.toString();
    }

    private static String read(Path file) {
        try {
            if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > MAX_FILE_BYTES) return null;
            return Files.readString(file, StandardCharsets.UTF_8);
        } catch (IOException | RuntimeException failure) {
            return null;
        }
    }
}
