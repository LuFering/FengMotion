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
    /** 成片要带音频（用户上传了用作音频的文件，或明确要配乐）。第九轮 N-SK-FLOW。 */
    public static final String AUDIO = "audio";
    /** 字幕：on = 要字幕且要看得见；off = 明确不要字幕。 */
    public static final String CAPTIONS = "captions";
    /** 用户明确不要的元素（只能在画面上确认，后端列出但不假装核对过）。 */
    public static final String EXCLUDED = "excluded";
    /** 用户说「片长别动」：成片长度要与改动前一致（RC5）。value 是改动前的秒数，读不到为空串。 */
    public static final String DURATION_KEPT = "duration_kept";
    /** 成片画面的客观检查（按秒试渲染找长段近黑、要字幕时是否截帧看过），RC8。 */
    public static final String FRAMES = "frames";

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
    /** 引号前紧贴画风/风格/模式/选项引导词时，引号内是创作选项而非必须印上屏幕的文案。 */
    private static final Pattern STYLE_OR_OPTION_LEAD = Pattern.compile(
            "(?:画风|风格|质感|色调|配色|情绪|氛围|基调|镜头|运镜|模式|节奏|选项|方案|方向|技能|模板)"
                    + "(?:选|选择|用|走|偏|按|为|是|改(?:成|为)|换(?:成|为))?[：:\\s]*$");
    /** 引号前后紧贴故事/剧情/意象/氛围描述语境时，引号内是叙事概括而非必须印上屏幕的字。 */
    private static final Pattern NARRATIVE_OR_MOOD_LEAD = Pattern.compile(
            "(?:讲|讲述|表现|展现|描绘|表达|围绕|呈现|演绎|刻画)(?:一(?:段|个|场|幕|种))?[：:\\s]*$"
                    + "|(?:故事|剧情|情节|主题|意象|意境|叙事|氛围|感觉|气质)(?:是|为|围绕|讲|表现|像)?[：:\\s]*$");
    private static final Pattern NARRATIVE_OR_MOOD_TRAIL = Pattern.compile(
            "^\\s*的(?:连贯|完整|简短|浪漫|温柔|电影感|动画|复古|都市|雨夜)?(?:故事|剧情|情节|叙事|意象|意境|主题|氛围|感觉|画面|质感|风格|画风|效果|节奏|体验|情绪)");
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
    /** 音视频截取区间（如「01:14 到 01:29」「0:42–1:12」）或播控起止提示，不是必须印在画面里的时钟数值。 */
    private static final Pattern CLOCK_RANGE_AFTER = Pattern.compile("^\\s*(?:到|至|~|～|—|–|-)\\s*\\d{1,2}[:：]\\d{2}");
    private static final Pattern CLOCK_RANGE_BEFORE = Pattern.compile("\\d{1,2}[:：]\\d{2}\\s*(?:到|至|~|～|—|–|-)\\s*$");
    private static final Pattern CLOCK_CLIP_BEFORE = Pattern.compile(
            "(?:从|截取|裁剪|片段|副歌|高潮|主歌|前奏|间奏|尾奏|音频|歌曲|原曲|配乐|起播|定位到?|第|约|卡点|位置|处)[：:\\s（(]*$");
    private static final Pattern CLOCK_DISPLAY_BEFORE = Pattern.compile(
            "(?:显示|写着|写上|标明|屏幕|时钟|表盘|闹钟|倒计时|上屏|打出|露出)[：:\\s「“]*$");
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
        @JsonIgnore public boolean keepsDuration() { return items.stream().anyMatch(i -> DURATION_KEPT.equals(i.kind())); }

        /** 片长不变项填上改动前的实际长度（Agent 动手前读的合成规格）；读不到保持空值，核对时记为无法核对。 */
        public Requirements withBaseline(Meta before) {
            if (before == null || before.fps() <= 0 || before.durationInFrames() <= 0) return this;
            String secs = String.format(Locale.ROOT, "%.3f", before.durationInFrames() / before.fps()).replaceAll("[.]?0+$", "");
            List<Item> out = new ArrayList<>();
            for (Item item : items) out.add(DURATION_KEPT.equals(item.kind())
                    ? new Item(DURATION_KEPT, "片长不变（改动前 " + secs + " 秒）", secs, true) : item);
            return new Requirements(List.copyOf(out));
        }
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

    /** 在已有核对结果后追加一项（RC8 画面检查）；base 为 null 时只有这一项。 */
    public static Result append(Result base, Check extra) {
        List<Check> items = new ArrayList<>(base == null ? List.of() : base.items());
        items.add(extra);
        List<String> missing = new ArrayList<>();
        List<String> unverifiable = new ArrayList<>();
        int passed = 0;
        for (Check check : items) {
            switch (check.status()) {
                case PASSED -> passed++;
                case MISSING -> missing.add(check.label());
                default -> unverifiable.add(check.label());
            }
        }
        return new Result(items.size(), passed, List.copyOf(missing), List.copyOf(unverifiable), List.copyOf(items),
                base != null && base.followUp());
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
                    if (said != null) addSaid(out, said.toString());
                    said = new StringBuilder(trimmed.substring("- 用户原话：".length()));
                } else if (trimmed.startsWith("## ") || trimmed.startsWith("<!--")) {
                    if (said != null) addSaid(out, said.toString());
                    said = null;
                } else if (said != null) {
                    said.append('\n').append(line);
                }
            }
            if (said != null) addSaid(out, said.toString());
        }
        /* RC5：本轮意图里前端拼的时间段前缀、目标 JSON 不是用户原话，剥掉再算。 */
        String own = intent == null ? null : UserWords.said(intent);
        if (own != null && !own.isBlank()) {
            String last = out.isEmpty() ? null : out.get(out.size() - 1);
            if (last == null || !normalize(last).equals(normalize(own))) out.add(own);
        }
        return out;
    }

    /** corrections.md 的一条「用户原话」：旧工程里被原样记下的系统前缀同样剥掉（RC5）。 */
    private static void addSaid(List<String> out, String raw) {
        String own = UserWords.said(raw);
        if (own != null && !own.isBlank()) out.add(own.trim());
    }

    /** 提问卡答案（{@code [form answers — id]}）或方向样张选择（{@code [sketch — id]}）。 */
    static boolean isChoiceMessage(String text) {
        if (text == null) return false;
        String lower = text.strip().toLowerCase(java.util.Locale.ROOT);
        return lower.startsWith("[form answers") || lower.startsWith("[sketch");
    }

    /** 表单沿用前端的「- 题目: 答案」格式；只有答案及其续行表达用户意图，题目和机器头不算。 */
    private static String selectedAnswers(String text) {
        if (!text.strip().toLowerCase(Locale.ROOT).startsWith("[form answers")) return text;
        StringBuilder answers = new StringBuilder();
        boolean inAnswer = false;
        for (String line : text.strip().split("\n")) {
            if (line.startsWith("- ")) {
                int separator = line.indexOf(": ", 2);
                inAnswer = separator > 2;
                if (inAnswer) answers.append(line.substring(separator + 2)).append('\n');
            } else if (inAnswer) {
                answers.append(line).append('\n');
            }
        }
        return answers.toString();
    }

    /** 从用户原话里提取可核对项（保守：宁缺勿错）。 */
    public static Requirements extract(List<String> sources) {
        return extract(sources, false);
    }

    /**
     * @param audioAttached 本轮带了「用作音频」的上传（用户给了歌，成片就必须有这首歌）
     */
    public static Requirements extract(List<String> sources, boolean audioAttached) {
        Map<String, Item> found = new LinkedHashMap<>();
        String duration = null;
        String aspect = null;
        /* 第九轮 N-SK-FLOW：音频 / 字幕 / 明确不要的元素。null = 没提；取最新一次提及。 */
        Boolean audio = audioAttached ? Boolean.TRUE : null;
        Boolean captions = null;
        Map<String, Item> excluded = new LinkedHashMap<>();
        for (int i = 0; i < sources.size(); i++) {
            boolean current = i == sources.size() - 1;
            String text = URL.matcher(HTML_COMMENT.matcher(sources.get(i)).replaceAll(" ")).replaceAll(" ");
            /* 题目可能是「要不要价格 / 配乐 / 字幕」；这些态度只从选中答案提取。 */
            String selected = selectedAnswers(text);
            Boolean audioSaid = audioOf(selected);
            if (audioSaid != null) audio = audioSaid;
            Boolean captionsSaid = captionsOf(selected);
            if (captionsSaid != null) captions = captionsSaid;
            exclusions(selected, current, excluded);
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
                String before = text.substring(Math.max(0, quoted.start() - 16), quoted.start());
                String after = text.substring(quoted.end(), Math.min(text.length(), quoted.end() + 20));
                if (STYLE_OR_OPTION_LEAD.matcher(before).find()
                        || NARRATIVE_OR_MOOD_LEAD.matcher(before).find()
                        || NARRATIVE_OR_MOOD_TRAIL.matcher(after).find()) continue;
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
        /* RC5：最新一轮用户原话说「片长别动」，以它为准：旧的时长要求作废，改核对「与改动前一致」。 */
        boolean keepLength = !sources.isEmpty() && UserWords.keepsDuration(sources.get(sources.size() - 1));
        if (keepLength) duration = null;
        if (duration != null && !duration.isEmpty()) items.add(new Item(DURATION, "时长 " + duration + " 秒", duration, true));
        if (keepLength) items.add(new Item(DURATION_KEPT, "片长不变（与改动前一致）", "", true));
        if (Boolean.TRUE.equals(audio)) items.add(new Item(AUDIO, "成片带音频（用户给的音乐 / 配乐）", "on", true));
        if (captions != null) items.add(captions
                ? new Item(CAPTIONS, "字幕可见", "on", true)
                : new Item(CAPTIONS, "不加字幕", "off", true));
        for (Item item : excluded.values()) {
            if (items.size() >= MAX_ITEMS) break;
            items.add(item);
        }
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
            if (isClipTimestamp(text, clock.start(), clock.end())) continue;
            put(found, new Item(NUMBER, value, value, current));
        }
    }

    /** 区分「音频/视频截取起止点」与「需要印在画面上的时刻数值」：区间或音视频切段语境跳过，除非显式要求显示。 */
    private static boolean isClipTimestamp(String text, int start, int end) {
        String before = text.substring(Math.max(0, start - 20), start);
        if (CLOCK_DISPLAY_BEFORE.matcher(before).find()) return false;
        String after = text.substring(end, Math.min(text.length(), end + 16));
        if (CLOCK_RANGE_AFTER.matcher(after).find() || CLOCK_RANGE_BEFORE.matcher(before).find()) return true;
        return CLOCK_CLIP_BEFORE.matcher(before).find();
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

    private static final Pattern NO_AUDIO = Pattern.compile("(?<!要)(?:无声版|静音版|不要(?:音乐|配乐|背景音乐|声音)|不加(?:音乐|配乐)|不需要(?:音乐|配乐))");
    private static final Pattern WANT_AUDIO = Pattern.compile("(?<!要不要)(?:这首歌|这段音乐|这首曲子|配乐|背景音乐|bgm|卡点|用(?:我)?上传的(?:音乐|歌))", Pattern.CASE_INSENSITIVE);
    private static final Pattern NO_CAPTIONS = Pattern.compile("(?<!要)(?:不加字幕|不要字幕|无字幕|不需要字幕|不用字幕)");
    private static final Pattern WANT_CAPTIONS = Pattern.compile("(?<!要不要)(?:(?:加|配)上?字幕|逐字(?:高亮)?(?:大)?字幕|大字幕|字幕风格|整句白字)");
    /** 明确不要的元素及有限的加回说法；不从单纯提到元素、问题或无关修改里推断撤销。 */
    private record ExclusionRule(Pattern negative, Pattern positive, String label) { }

    private static ExclusionRule exclusionRule(String negative, String elements, String label) {
        String priceWithAmount = elements.contains("价格")
                ? "|(?:价格|首发价)\\s*[¥￥]?\\s*\\d+(?:\\.\\d+)?\\s*元?\\s*(?:加上|加回|放回|显示出来)" : "";
        return new ExclusionRule(Pattern.compile("(?<!要)(?:" + negative + ")"),
                Pattern.compile("(?:显示|展示|加上|加回|添加|保留|恢复|放上|放回|要)\\s*(?:" + elements + ")"
                        + "|(?:" + elements + ")\\s*(?:加上|加回|放回|显示出来)" + priceWithAmount), label);
    }

    private static final List<ExclusionRule> EXCLUSIONS = List.of(
            exclusionRule("不要任何文字|不出现任何文字|不要文字|全片不出现文字|画面上不要字|纯画面不要字",
                    "文字|字|字幕|标题|文案|价格|首发价|英文|人名条|关键词卡", "画面上不出现任何文字"),
            exclusionRule("不要价格|不显示价格|不放价格", "价格|首发价", "不出现价格"),
            exclusionRule("不要英文|不出现英文", "英文", "不出现英文"),
            exclusionRule("不要水印|不加水印", "水印", "不出现水印"),
            exclusionRule("不要人名条|不加人名条", "人名条", "不加人名条"),
            exclusionRule("不要关键词卡|不加关键词卡|都不要", "关键词卡|人名条", "不加关键词卡 / 人名条"),
            exclusionRule("不要logo|不放logo|不要标志", "logo|标志", "不出现 Logo"));

    private static final Pattern NEGATED_ADDITION = Pattern.compile("(?:不|别|没|没有|不要|不用|不需|不需要|不想|无需|要不要|不要把|别把)(?:再|继续)?(?:把)?\\s*$");

    /** 本段话对音频的态度：明确不要为 false，明确要为 true，没提为 null。 */
    static Boolean audioOf(String text) {
        if (text == null) return null;
        if (NO_AUDIO.matcher(text).find()) return false;
        return WANT_AUDIO.matcher(text).find() ? Boolean.TRUE : null;
    }

    /** 本段话对字幕的态度。 */
    static Boolean captionsOf(String text) {
        if (text == null) return null;
        if (NO_CAPTIONS.matcher(text).find()) return false;
        return WANT_CAPTIONS.matcher(text).find() ? Boolean.TRUE : null;
    }

    private static void exclusions(String text, boolean current, Map<String, Item> out) {
        if (text == null) return;
        String lower = text.toLowerCase(Locale.ROOT);
        for (ExclusionRule rule : EXCLUSIONS) {
            if (rule.negative().matcher(lower).find()) {
                out.put(rule.label(), new Item(EXCLUDED, rule.label(), rule.label(), current));
            } else {
                Matcher addition = rule.positive().matcher(lower);
                while (addition.find()) {
                    if (!NEGATED_ADDITION.matcher(lower.substring(0, addition.start())).find()) {
                        out.remove(rule.label());
                        break;
                    }
                }
            }
        }
    }

    /** 数字前面是比较 / 频率说法时，说的是阈值或间隔，不是片长（「超过 0.25 秒的停顿」「每 2 秒的切换」）。 */
    private static final Pattern NOT_LENGTH_BEFORE = Pattern.compile("(?:超过|大于|小于|少于|多于|不到|不超过|低于|高于|每隔?|间隔|以内|最多|最少|至少)\\s*$");
    /** 第11秒、9秒和11秒、77到84秒都是定位；不能回灌成目标片长。 */
    private static final Pattern POSITION_BEFORE = Pattern.compile("(?:第|在|到|至|前|后)\\s*$|\\d+(?:\\.\\d+)?\\s*(?:秒钟?|s)?\\s*(?:和|与|及|、|到|至|[-–—~～])\\s*$");
    /** 数字后面说的是停顿、间隔、单个镜头等局部时长，不是片长（「0.3 秒的停顿」「2 秒的镜头」）。 */
    private static final Pattern NOT_LENGTH_AFTER = Pattern.compile("^\\s*(?:秒钟?|s)?\\s*(?:以上|以下|以内)?\\s*(?:的|左右的)?\\s*(?:停顿|间隔|空白|静音|空隙|气口|镜头|一个镜头|切换|一切|淡入|淡出|转场|过渡|动画时长|图形|画面|位置|主体|字幕)");

    /** 本段话里的时长：没提为 null，提了多个不同值（可能是分镜时长）为空串。 */
    static String durationOf(String text) {
        var values = new java.util.LinkedHashSet<String>();
        for (Pattern pattern : List.of(DURATION_AFTER, DURATION_BEFORE)) {
            Matcher matcher = pattern.matcher(text);
            while (matcher.find()) {
                /* 宁缺勿错（P 轮口播实测：表单答「剪掉超过 0.25 秒的停顿」被当成片长 0.25 秒回灌，Agent 把片子剪成 8 帧）。 */
                String before = text.substring(Math.max(0, matcher.start(1) - 24), matcher.start(1));
                String after = text.substring(matcher.end(1));
                if (NOT_LENGTH_BEFORE.matcher(before).find() || NOT_LENGTH_AFTER.matcher(after).find()) continue;
                if (pattern == DURATION_AFTER && POSITION_BEFORE.matcher(before).find()) continue;
                if (Double.parseDouble(matcher.group(1)) < 1) continue;
                values.add(plainNumber(matcher.group(1)));
            }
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
            case DURATION_KEPT -> checkKept(item, meta);
            case ASPECT -> checkAspect(item, meta);
            case AUDIO -> checkAudio(item, source);
            case CAPTIONS -> checkCaptions(item, source);
            /* 「不要的元素」只能看画面确认：列进清单提醒 Agent 截帧看，后端不假装核对过。 */
            case EXCLUDED -> new Check(EXCLUDED, item.label(), UNVERIFIABLE, "只能在画面上确认，请在自检帧里亲眼看");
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

    /**
     * 音频：源码里要有挂音频的组件，并引用 public/uploads 下的文件（静音片的直接原因是根本没挂 &lt;Audio&gt;）。
     * 只核对源码，不解码成片 —— 成片音轨是否全零在渲染后另查。
     */
    private static Check checkAudio(Item item, String source) {
        if (source == null) return new Check(AUDIO, item.label(), UNVERIFIABLE, "工程源码无法读取");
        boolean mounted = source.contains("<audio") || source.contains("<html5audio");
        boolean upload = source.contains("uploads/");
        if (mounted && upload) return new Check(AUDIO, item.label(), PASSED, "源码里挂了 <Audio> 且引用了 public/uploads 下的文件");
        return new Check(AUDIO, item.label(), MISSING, mounted
                ? "源码里有 <Audio>，但没有引用 public/uploads 下用户上传的文件"
                : "源码里没有 <Audio>：成片会是静音的");
    }

    /** 字幕：要字幕时源码里要有字幕组件或读字幕文件；明确不要时不能有。是否「看得见」要看帧。 */
    private static Check checkCaptions(Item item, String source) {
        if (source == null) return new Check(CAPTIONS, item.label(), UNVERIFIABLE, "工程源码无法读取");
        boolean present = source.contains("tiktokcaptions") || source.contains("createtiktokstylecaptions")
                || source.contains("usecaptions(") || source.contains("captions/") || source.contains("parsesrt(");
        if ("off".equals(item.value())) {
            return new Check(CAPTIONS, item.label(), present ? MISSING : PASSED,
                    present ? "用户说不要字幕，源码里却有字幕组件" : "源码里没有字幕组件");
        }
        return new Check(CAPTIONS, item.label(), present ? PASSED : MISSING, present
                ? "源码里有字幕组件（是否看得见、是否同步请在自检帧里确认；startMs/endMs 是毫秒）"
                : "源码里没有字幕组件，也没有读 public/captions 下的字幕文件");
    }

    /** 片长不变：对照改动前的长度，容差 1.5 帧（不是「约等于」，是没动）。 */
    private static Check checkKept(Item item, Meta meta) {
        if (item.value() == null || item.value().isBlank()) {
            return new Check(DURATION_KEPT, item.label(), UNVERIFIABLE, "读不到改动前的片长");
        }
        if (meta == null || meta.fps() <= 0 || meta.durationInFrames() <= 0) {
            return new Check(DURATION_KEPT, item.label(), UNVERIFIABLE, "读不到合成的实际时长");
        }
        double expected = Double.parseDouble(item.value());
        double actual = meta.durationInFrames() / meta.fps();
        String detail = String.format(Locale.ROOT, "改动前 %s 秒，现在 %.2f 秒（%d 帧）", item.value(), actual, meta.durationInFrames());
        return new Check(DURATION_KEPT, item.label(), Math.abs(actual - expected) <= 1.5 / meta.fps() ? PASSED : MISSING, detail);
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
        boolean hasText = false;
        boolean hasNumber = false;
        boolean hasSpec = false;
        for (Item item : requirements.items()) {
            text.append("- ").append(describe(item)).append('\n');
            if (TEXT.equals(item.kind())) {
                hasText = true;
            } else if (NUMBER.equals(item.kind())) {
                hasNumber = true;
            } else if (DURATION.equals(item.kind()) || DURATION_KEPT.equals(item.kind()) || ASPECT.equals(item.kind())) {
                hasSpec = true;
            }
        }
        if (hasText || hasNumber) {
            text.append("引号里的文字与数值要逐字出现在画面文字里（写进 src/ 源码，不要改写、换同义句或拆成图片）");
            text.append(hasSpec ? "；时长与画幅以合成的 durationInFrames / fps / width / height 为准。\n" : "。\n");
        } else if (hasSpec) {
            text.append("时长与画幅以合成的 durationInFrames / fps / width / height 为准。\n");
        }
        if (hasNumber) {
            text.append("「从 A 涨到 B」这类要求，结尾状态必须停在 B，不要多走。\n")
                    .append("分数、百分比、进度（如 1/30、40%）要让画面上的长度、格数或角度与数值成比例：1/30 的进度条只填满三十分之一，")
                    .append("不能写着 1/30 却画满整条。后端只能核对文字，比例要你在自检帧里亲眼确认。\n");
        }
        return text.toString();
    }

    private static String describe(Item item) {
        return switch (item.kind()) {
            case DURATION_KEPT -> item.value().isBlank()
                    ? "片长不变：不改 durationInFrames，各段加起来的总长度保持改动前的样子"
                    : "片长不变：保持改动前的 " + item.value() + " 秒，不改 durationInFrames";
            case DURATION -> "总时长 " + item.value() + " 秒（durationInFrames = " + item.value() + " × fps）";
            case ASPECT -> "画幅 " + aspectLabel(item.value()) + (item.value().contains(":") ? "（width:height = " + item.value() + "）" : "");
            case NUMBER -> "数值 " + item.value() + " 原样出现";
            case AUDIO -> "成片要有声音：在根 Composition 挂 <Audio src={staticFile('uploads/<文件名>')} />，文件就是用户上传的那首";
            case CAPTIONS -> "on".equals(item.value())
                    ? "字幕要看得见、对得上：Caption 的 startMs/endMs 是毫秒，换帧用 Math.round(ms / 1000 * fps)"
                    : "不加字幕（用户明确说了）";
            case EXCLUDED -> "用户明确不要：" + item.label() + "（截帧时确认画面上确实没有）";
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
