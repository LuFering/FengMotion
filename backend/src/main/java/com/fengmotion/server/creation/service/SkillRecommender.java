package com.fengmotion.server.creation.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

import com.fengmotion.server.skill.service.SkillCatalog;

/**
 * 自动模式下的技能粗匹配（确定性，不靠模型）：按需求文字 + 附件类型给出「本轮推荐使用 X（原因）」。
 *
 * <p><strong>为什么要后端推荐</strong>：第九轮 M 实测自动模式全靠 Agent 自己看清单决定，产品片没选中技能、
 * 照常从零手写。这里只做一件事：把三类片（产品宣传 / 音乐短片 / 口播）各自的强信号算一遍，
 * 选出最像的一类，再在启用的技能里挑这一类的技能（内置优先）。Agent 仍可改选或不用，但要在 decisions.md 写理由。</p>
 *
 * <p>附件信号比文字更可靠（用户常只说一句「做个视频」）：上传了音频 → 音乐；上传了带人声的视频 → 口播；
 * 上传了图片 → 产品。文字关键词做加分与消歧（「给这首歌做 MV」「把这段口播剪一下」「给耳机做宣传片」）。
 * 两类得分相同或都太低就不推荐 —— 推荐错比不推荐更糟。</p>
 */
public final class SkillRecommender {

    private SkillRecommender() { }

    /** 三类片。 */
    public enum Kind {
        PROMO("产品宣传", List.of("宣传", "产品", "卖点", "带货", "种草", "广告", "推广", "上新", "新品", "发布会", "品牌",
                "价格", "促销", "电商", "promo", "product", "launch", "trailer")),
        MUSIC("音乐短片", List.of("音乐", "歌", "卡点", "mv", "节拍", "bgm", "旋律", "鼓点", "副歌", "高潮", "可视化", "lyric",
                "music", "song", "beat")),
        TALKING("口播", List.of("口播", "字幕", "访谈", "讲话", "演讲", "说话", "采访", "vlog", "语气词", "嗯啊", "停顿", "剪一下",
                "剪掉", "人名条", "talking", "caption", "subtitle"));

        final String label;
        final List<String> words;

        Kind(String label, List<String> words) {
            this.label = label;
            this.words = words;
        }
    }

    /**
     * 附件信号。
     *
     * @param audio        上传了音频（用作音频，或 mp3/wav/m4a）
     * @param speechVideo  上传了转写出人声的视频
     * @param video        上传了视频（不论有没有人声）
     * @param image        上传了图片
     */
    public record Signals(boolean audio, boolean speechVideo, boolean video, boolean image) {
        static final Signals NONE = new Signals(false, false, false, false);
    }

    /**
     * 推荐结果。
     *
     * @param skill  推荐的技能
     * @param kind   判定的片型
     * @param reason 给 Agent 和用户看的原因（一句话）
     */
    public record Recommendation(SkillCatalog.AvailableSkill skill, Kind kind, String reason) { }

    /** 从本轮资源（附件已放置或未放置均可）读出信号。 */
    public static Signals signals(ResourceContextBuilder.ResourceContext resources) {
        if (resources == null) return Signals.NONE;
        boolean audio = false, speechVideo = false, video = false, image = false;
        for (var item : resources.resolved()) {
            if (!"upload".equals(item.kind())) continue;
            String ext = extension(item.path() != null ? item.path() : item.label());
            boolean isAudio = "audio".equals(item.usage()) || List.of("mp3", "wav", "m4a").contains(ext);
            boolean isVideo = List.of("mp4", "mov", "webm").contains(ext);
            boolean isImage = List.of("png", "jpg", "jpeg", "webp", "gif").contains(ext);
            boolean speech = item.speech() != null && "ok".equals(item.speech().status())
                    && item.speech().captionCount() != null && item.speech().captionCount() > 0;
            if (isVideo) {
                video = true;
                if (speech) speechVideo = true;
            } else if (isAudio) {
                audio = true;
            } else if (isImage) {
                image = true;
            }
        }
        for (var pending : resources.uploads()) {
            switch (pending.kind() == null ? "" : pending.kind()) {
                case "audio" -> audio = true;
                case "video" -> {
                    video = true;
                    if (pending.speech() != null && pending.speech().hasCaptions()) speechVideo = true;
                }
                case "image" -> image = true;
                default -> { }
            }
        }
        return new Signals(audio, speechVideo, video, image);
    }

    /**
     * 推荐本轮用哪个技能。
     *
     * @param text    需求文字（本轮指令，含此前的方向沟通）
     * @param signals 附件信号
     * @param listed  本轮列出的技能
     * @return 推荐；信号不够明确或清单里没有这一类技能时为空
     */
    public static Optional<Recommendation> recommend(String text, Signals signals, List<SkillCatalog.AvailableSkill> listed) {
        if (listed == null || listed.isEmpty()) return Optional.empty();
        /* RC12：关键词只看用户原话。界面拼的定位说明、Agent 上一轮的提问（「要不要配乐」「高潮怎么处理」）
           都不是用户说的，实测会把口播素材推成音乐类。 */
        String lower = userText(text).toLowerCase(Locale.ROOT);
        Signals s = signals == null ? Signals.NONE : signals;
        /* RC12：附件比文字可靠。上传了有人声的视频、又没单独给音乐，就是口播 —— 不让「卡点」「高潮」这类词翻盘。 */
        if (s.speechVideo() && !s.audio()) {
            var talking = pick(Kind.TALKING, listed);
            if (talking.isPresent()) {
                return Optional.of(new Recommendation(talking.get(), Kind.TALKING,
                        Kind.TALKING.label + "类：上传了有人声的视频（按附件类型优先）"));
            }
        }
        int[] score = new int[Kind.values().length];
        List<List<String>> why = new ArrayList<>();
        for (Kind kind : Kind.values()) why.add(new ArrayList<>());
        /* 附件：每类最强的单一信号给 3 分，文字关键词每个 1 分（最多 3 分）。 */
        if (s.audio()) add(score, why, Kind.MUSIC, 3, "上传了音频");
        if (s.speechVideo()) add(score, why, Kind.TALKING, 3, "上传了有人声的视频");
        else if (s.video()) add(score, why, Kind.TALKING, 1, "上传了视频");
        if (s.image()) add(score, why, Kind.PROMO, 2, "上传了图片");
        for (Kind kind : Kind.values()) {
            List<String> hits = new ArrayList<>();
            for (String word : kind.words) if (lower.contains(word) && hits.size() < 3) hits.add(word);
            if (!hits.isEmpty()) add(score, why, kind, hits.size(), "需求提到「" + String.join("」「", hits) + "」");
        }
        Kind best = null;
        int bestScore = 0;
        boolean tie = false;
        for (Kind kind : Kind.values()) {
            int v = score[kind.ordinal()];
            if (v > bestScore) { best = kind; bestScore = v; tie = false; }
            else if (v == bestScore && v > 0) tie = true;
        }
        if (best == null || tie || bestScore < 2) return Optional.empty();
        SkillCatalog.AvailableSkill skill = pick(best, listed).orElse(null);
        if (skill == null) return Optional.empty();
        return Optional.of(new Recommendation(skill, best,
                best.label + "类：" + String.join("、", why.get(best.ordinal()))));
    }

    /** 指令里属于用户的话：去掉界面拼的定位说明，以及方向沟通里 Agent 的说明 / 问题。 */
    static String userText(String text) {
        if (text == null) return "";
        StringBuilder out = new StringBuilder();
        boolean agent = false;
        for (String line : UserWords.said(text).split("\n")) {
            String trimmed = line.strip();
            if (trimmed.startsWith("你的回复：") || trimmed.startsWith("Agent 上一轮") || trimmed.startsWith("- Agent") || trimmed.startsWith("**Agent")
                    || trimmed.startsWith("Agent：") || trimmed.startsWith("Agent:")) { agent = true; continue; }
            if (trimmed.startsWith("用户") || trimmed.startsWith("- 用户") || trimmed.startsWith("**用户")
                    || trimmed.startsWith("### ") || trimmed.startsWith("## ")) agent = false;
            if (!agent) out.append(line).append('\n');
        }
        return out.toString();
    }

    /** 这一类里的技能：用户安装的外部技能优先于内置默认技能，再看名称/描述命中的关键词数。 */
    static Optional<SkillCatalog.AvailableSkill> pick(Kind kind, List<SkillCatalog.AvailableSkill> listed) {
        SkillCatalog.AvailableSkill best = null;
        int bestScore = -1;
        for (var skill : listed) {
            if (classify(skill) != kind) continue;
            int v = (skill.builtin() ? 0 : 100) + hits(kind, skill.name() + " " + skill.description());
            if (v > bestScore) { best = skill; bestScore = v; }
        }
        return Optional.ofNullable(best);
    }

    /** 技能属于哪一类：名称 + 描述里命中关键词最多的那类；都不命中或打平为 null。 */
    static Kind classify(SkillCatalog.AvailableSkill skill) {
        /* 内置技能的类别是我们定的，不靠描述里的关键词猜（描述里难免提到别类的词）。 */
        if (skill.builtin() && skill.slug() != null) {
            if (skill.slug().startsWith("fm-promo-video")) return Kind.PROMO;
            if (skill.slug().startsWith("fm-music-video")) return Kind.MUSIC;
            if (skill.slug().startsWith("fm-talking-video")) return Kind.TALKING;
        }
        String text = (skill.name() == null ? "" : skill.name()) + " " + (skill.description() == null ? "" : skill.description());
        Kind best = null;
        int bestHits = 0;
        boolean tie = false;
        for (Kind kind : Kind.values()) {
            int h = hits(kind, text);
            if (h > bestHits) { best = kind; bestHits = h; tie = false; }
            else if (h == bestHits && h > 0) tie = true;
        }
        return tie ? null : best;
    }

    private static int hits(Kind kind, String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        int n = 0;
        for (String word : kind.words) if (lower.contains(word)) n++;
        return n;
    }

    private static void add(int[] score, List<List<String>> why, Kind kind, int points, String reason) {
        score[kind.ordinal()] += points;
        why.get(kind.ordinal()).add(reason);
    }

    private static String extension(String path) {
        if (path == null) return "";
        int dot = path.lastIndexOf('.');
        return dot < 0 ? "" : path.substring(dot + 1).toLowerCase(Locale.ROOT);
    }
}
