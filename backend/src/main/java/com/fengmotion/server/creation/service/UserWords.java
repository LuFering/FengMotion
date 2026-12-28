package com.fengmotion.server.creation.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * 把创作意图里的「用户原话」和前端 / 系统拼进去的说明分开（第九轮 N-SK-FLOW，RC5）。
 *
 * <p>前端发来的意图不全是用户说的话：选时间段时开头有「修改时间段：第 X 秒 至 第 Y 秒（时长 Z 秒）」和几行固定说明，
 * 引用画面时末尾有整段目标 JSON（id 形如 {@code preview:scene:2:live:20067}），最后还有一句固定提醒。
 * 实测这些文字被原样记成 corrections.md 的「用户原话」，需求核对把「时长 20.067 秒」当成片时长回灌，
 * Agent 也把 id 里的 20067 当成目标毫秒数，片长 873 → 602 帧。</p>
 *
 * <ul>
 *   <li>{@link #said}：只剩用户原话，进 corrections.md 与需求提取；</li>
 *   <li>{@link #forAgent}：用户原话 + 白话的定位说明（改动范围 / 被指的画面时间），进 Agent 提示词。</li>
 * </ul>
 * <p>认不出的文字一律算用户原话（宁可多算，不吞用户的话）。</p>
 */
public final class UserWords {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String NUM = "([0-9]+(?:[.][0-9]+)?)";
    /** 前端 timeSpanBrief 的首行。 */
    private static final Pattern SPAN_HEAD = Pattern.compile(
            "^修改时间段：第 *" + NUM + " *秒 *至 *第 *" + NUM + " *秒（时长 *[0-9.]+ *秒）。? *$");
    /** N-FE-B 之后 timeSpanBrief 的首行：「改动范围：第 X 秒 到 第 Y 秒之间的画面（…不是成片的目标时长…）。」 */
    private static final Pattern SPAN_HEAD_V2 = Pattern.compile(
            "^改动范围：第 *" + NUM + " *秒 *到 *第 *" + NUM + " *秒之间的画面（[^）]*）。? *$");
    /** N-FE-B 之后 referenceBrief 写进意图的画面引用白话（选帧 / 选段 / 框选）与末尾的片长提醒：本身已是给 Agent 的说明。 */
    private static final List<Pattern> PREVIEW_NOTES = List.of(
            Pattern.compile("^改动范围：用户圈的是第 .+ 之间的画面.*。这是要改的位置，不是成片的目标时长。$"),
            Pattern.compile("^用户指着第 .+。这是被指的画面时间，不是目标时长。$"),
            Pattern.compile("^用户在画面里框出了一块区域.*。$"),
            Pattern.compile("^用户没有明确要求改时长时，成片总时长保持不变。$"));
    /** useRealModify 落盘的 correction：timeSpanBrief 之后再附一行「用户原话：…」，与「用户对这几秒的要求」重复。 */
    private static final String SAID_LINE = "用户原话：";
    private static final String SPAN_ASK = "用户对这几秒的要求：";
    private static final List<String> SPAN_NOTES = List.of("时间范围就是这次要改的目标", "「尽量不变」是目标而不是承诺",
            "如果你无法定位到这一段");
    private static final String BASE_NOTE = "本次修改基于";
    /** 前端 creationIntent 拼的目标 JSON 段标题。 */
    static final String LOCATIONS = "用户指定的目标与上下文（时间单位为秒；bbox 为画面归一化坐标）：";
    private static final String TAIL = "若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。";
    private static final Pattern TARGET_LINE = Pattern.compile("^修改目标：(.+)。 *$");
    private static final Pattern SCENE = Pattern.compile("^scene:([0-9]+)$");
    /** 用户要求片长不变的说法。 */
    private static final Pattern KEEP_DURATION = Pattern.compile(
            "(?:片长|时长|长度|总长)[^。！？!?]{0,8}?(?:别动|不要动|不动|别改|不要改|不改|不变)"
            + "|(?:还是|保持)原来(?:那么|一样)?长|别(?:改|动)(?:片长|时长)");

    /** 本机回环地址前缀（端口每次启动都不同，写进工程状态就成了死链）。 */
    private static final Pattern LOOPBACK = Pattern.compile("https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):[0-9]{2,5}(?=/)");

    private UserWords() { }

    /** 去掉本机回环地址前缀，只留 {@code /api/...} 这样的相对路径（RC：source.file 写死 http://127.0.0.1:8092）。 */
    public static String withoutLoopback(String text) {
        return text == null ? null : LOOPBACK.matcher(text).replaceAll("");
    }

    /** 引用 JSON 里所有字符串去掉本机回环地址前缀；没有变化时返回原对象。 */
    public static JsonNode withoutLoopback(JsonNode node) {
        if (node == null || !node.toString().matches("(?s).*https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):.*")) return node;
        try {
            return JSON.readTree(withoutLoopback(JSON.writeValueAsString(node)));
        } catch (Exception failure) {
            return node;
        }
    }

    /**
     * @param said  用户原话
     * @param notes 白话的定位说明（给 Agent 看，不算用户要求）
     */
    public record Parts(String said, List<String> notes) { }

    /** 拆成用户原话与定位说明。 */
    public static Parts split(String intent) {
        if (intent == null || intent.isBlank()) return new Parts(intent == null ? "" : intent, List.of());
        List<String> notes = new ArrayList<>();
        String text = intent.replace(TAIL, "");
        int at = text.indexOf(LOCATIONS);
        if (at >= 0) {
            int start = at + LOCATIONS.length();
            /* JSON.stringify 缩进输出里没有空行：第一个空行就是这段的结尾。 */
            int end = text.indexOf("\n\n", start);
            if (end < 0) end = text.length();
            notes.addAll(describeTargets(text.substring(start, end).trim()));
            text = text.substring(0, at) + text.substring(end);
        }
        List<String> kept = new ArrayList<>();
        for (String line : text.split("\n", -1)) {
            String trimmed = line.trim();
            Matcher span = SPAN_HEAD.matcher(trimmed);
            if (!span.matches()) span = SPAN_HEAD_V2.matcher(trimmed);
            if (span.matches()) {
                notes.add("改动范围：第 " + seconds(span.group(1)) + " 秒到第 " + seconds(span.group(2))
                        + " 秒这一段。这是本轮要改的范围，不是成片时长，成片总长度不因选了这一段而改变；"
                        + "只改这一段，其余时间尽量保持原有画面与节奏，必须动到相邻内容时先说清动了哪里、为什么");
                continue;
            }
            if (trimmed.startsWith(SPAN_ASK)) {
                kept.add(trimmed.substring(SPAN_ASK.length()));
                continue;
            }
            if (trimmed.startsWith(SAID_LINE)) {
                String words = trimmed.substring(SAID_LINE.length()).trim();
                if (!kept.contains(words)) kept.add(words);
                continue;
            }
            if (PREVIEW_NOTES.stream().anyMatch(p -> p.matcher(trimmed).matches())) {
                notes.add(trimmed);
                continue;
            }
            if (trimmed.startsWith(BASE_NOTE)) {
                notes.add(trimmed);
                continue;
            }
            if (SPAN_NOTES.stream().anyMatch(trimmed::startsWith)) continue;
            Matcher target = TARGET_LINE.matcher(trimmed);
            if (target.matches()) {
                notes.add("用户在界面上选的修改目标：" + target.group(1));
                continue;
            }
            kept.add(line);
        }
        String said = String.join("\n", kept).replaceAll("\n{3,}", "\n\n").trim();
        return new Parts(said, List.copyOf(notes));
    }

    /** 只剩用户原话。 */
    public static String said(String intent) {
        return intent == null ? null : split(intent).said();
    }

    /** 给 Agent 的版本：用户原话在前，系统定位说明用白话另起一段并标明不是用户原话。没有可改写的内容时原样返回。 */
    public static String forAgent(String intent) {
        if (intent == null) return null;
        Parts parts = split(intent);
        boolean keep = keepsDuration(parts.said());
        if (parts.notes().isEmpty() && !keep) {
            return (intent.contains(LOCATIONS) || intent.contains(TAIL)) && !parts.said().isBlank()
                    ? parts.said() : intent;
        }
        StringBuilder out = new StringBuilder(parts.said().isBlank() ? "按已有要求修改" : parts.said());
        out.append("\n\n## 本轮说明（系统按用户在界面上的选择写的，不是用户原话）\n");
        for (String note : parts.notes()) out.append("- ").append(note).append('\n');
        if (keep) out.append("- 用户要求片长不变：不得修改 durationInFrames，各段加起来的总长度保持原样；出片前后端会核对。\n");
        if (!parts.notes().isEmpty()) out.append("- 无法定位目标或做不到保留要求时，先说明并询问，不要悄悄扩大修改范围。\n");
        return out.toString();
    }

    /** 用户原话里说了片长 / 时长不要动。 */
    public static boolean keepsDuration(String said) {
        return said != null && KEEP_DURATION.matcher(said).find();
    }

    /** 目标 JSON 写成白话：时间写成「第 20.07 秒这一帧」，不给 Agent 看裸 id。 */
    static List<String> describeTargets(String json) {
        List<String> out = new ArrayList<>();
        JsonNode nodes;
        try {
            nodes = JSON.readTree(json);
        } catch (Exception failure) {
            return List.of("用户在界面上指定了修改目标（格式无法解析，按用户原话理解）");
        }
        if (nodes == null || !nodes.isArray()) return out;
        for (JsonNode ref : nodes) {
            boolean target = "target".equals(ref.path("role").asText());
            String where = place(ref);
            if (ref.path("timeSeconds").isNumber()) {
                out.add((target ? "用户指着" : "用户提到") + "第 " + seconds(ref.path("timeSeconds").asText()) + " 秒这一帧"
                        + (where.isEmpty() ? "" : "（" + where + "）")
                        + (ref.hasNonNull("bbox") ? "，并框出了画面里的一块区域" : "")
                        + "——这是被指的画面时间，不是目标时长");
            } else if ("project".equals(ref.path("kind").asText())) {
                /* 整片本就是默认对话范围；只有显式作为参考上下文时才说明，不再给每轮普通对话塞「要改的范围：整片」样板段。 */
                if (!target) out.add("参考范围：整片");
            } else {
                String label = ref.path("label").asText("");
                String name = !label.isBlank() ? label : !where.isEmpty() ? where : ref.path("kind").asText("画面");
                out.add((target ? "要改的目标：" : "参考：") + name);
            }
        }
        return out;
    }

    private static String place(JsonNode ref) {
        Matcher scene = SCENE.matcher(ref.path("source").path("visualId").asText(""));
        return scene.matches() ? "场景 " + scene.group(1) : "";
    }

    /** 秒数最多两位小数：20.067 → 20.07，3.000 → 3。 */
    static String seconds(String raw) {
        try {
            return String.format(Locale.ROOT, "%.2f", Double.parseDouble(raw)).replaceAll("[.]?0+$", "");
        } catch (NumberFormatException failure) {
            return raw;
        }
    }
}
