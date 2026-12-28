package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** 第九轮 N-SK-FLOW：RC5 系统前缀不进用户原话 / 需求核对，帧引用写成白话，片长不变可核对。 */
class UserWordsN9Test {

    /** 前端 timeSpanBrief 的实际输出（口播 M 测第 4 轮）。 */
    private static final String SPAN = String.join("\n",
            "修改时间段：第 0.000 秒 至 第 20.067 秒（时长 20.067 秒）。",
            "用户对这几秒的要求：前 20 秒加上逐字字幕，剪辑和卡片全都别动，片子还是原来那么长。",
            "本次修改基于版本 v3（final-v3.mp4）。",
            "时间范围就是这次要改的目标：请只改这一段的表现，其余时间段尽量保持原有画面与节奏。",
            "「尽量不变」是目标而不是承诺：如果你判断为了让这一秒接得上、必须动到相邻内容，先说清动了哪里、为什么，再动手。",
            "如果你无法定位到这一段（片段里没有对应内容、时间对不上、或找不到这一段的实现），请直接说明并询问，不要自行扩大修改范围。");

    /** 前端 creationIntent 的实际输出（帧引用轮）。 */
    private static final String FRAME = "你看这一帧：人怎么只在左上角一小块，要整个竖屏铺满。\n\n"
            + UserWords.LOCATIONS + "\n[\n  {\n    \"id\": \"preview:scene:2:live:20067:\",\n    \"role\": \"target\",\n"
            + "    \"kind\": \"preview\",\n    \"source\": {\n      \"visualId\": \"scene:2\"\n    },\n"
            + "    \"timeSeconds\": 20.067,\n    \"label\": \"场景 2 · 实时画面 20.1（第 602 帧）\"\n  }\n]\n\n"
            + "若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。";

    @Test
    @DisplayName("RC5：时间段前缀与固定说明不算用户原话，只留用户对这几秒的要求")
    void spanPrefixIsNotUserWords() {
        String said = UserWords.said(SPAN);
        assertEquals("前 20 秒加上逐字字幕，剪辑和卡片全都别动，片子还是原来那么长。", said);
        assertFalse(said.contains("20.067"));
    }

    @Test
    @DisplayName("RC5：给 Agent 的时间段写成「改动范围」，明说不是成片时长；片长别动列成硬要求")
    void spanForAgentIsPlain() {
        String agent = UserWords.forAgent(SPAN);
        assertTrue(agent.contains("改动范围：第 0 秒到第 20.07 秒这一段"), agent);
        assertTrue(agent.contains("不是成片时长"));
        assertTrue(agent.contains("不得修改 durationInFrames"));
        assertFalse(agent.contains("时长 20.067 秒"));
    }

    @Test
    @DisplayName("RC5：帧引用不给裸 id，写成「用户指着第 20.07 秒这一帧（场景 2）——不是目标时长」")
    void frameReferenceIsPlain() {
        assertEquals("你看这一帧：人怎么只在左上角一小块，要整个竖屏铺满。", UserWords.said(FRAME));
        String agent = UserWords.forAgent(FRAME);
        assertFalse(agent.contains("live:20067"), agent);
        assertFalse(agent.contains("\"id\""));
        assertTrue(agent.contains("用户指着第 20.07 秒这一帧（场景 2）——这是被指的画面时间，不是目标时长"), agent);
    }

    @Test
    @DisplayName("RC5：没有系统拼接时原样返回，不吞用户的话")
    void plainIntentUntouched() {
        String text = "做一个 15 秒的竖屏宣传片，配文「用户已写下 120 万篇笔记」";
        assertEquals(text, UserWords.said(text));
        assertEquals(text, UserWords.forAgent(text));
    }

    @Test
    @DisplayName("RC5：需求提取不把「选中时间段多长」当成片时长；片长别动 → 核对「片长不变」")
    void extractionIgnoresSpanLength(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "# 原始需求\n把这段口播剪成 30 秒的竖屏短视频，加字幕\n");
        /* 旧工程：系统前缀已经被原样记成「用户原话」，读取时同样要剥掉。 */
        Files.writeString(root.resolve("corrections.md"), "# 用户纠正（追加）\n\n## 2026-11-27T08:54:49+08:00\n\n- 用户原话："
                + SPAN + "\n");
        var sources = RequirementChecks.sources(root, SPAN);
        assertTrue(sources.stream().noneMatch(s -> s.contains("20.067")), sources.toString());
        var req = RequirementChecks.extract(sources);
        assertTrue(req.items().stream().noneMatch(i -> RequirementChecks.DURATION.equals(i.kind())), req.toString());
        assertTrue(req.keepsDuration());

        var withBase = req.withBaseline(new RequirementChecks.Meta(873, 1080, 1920, 30));
        var kept = withBase.items().stream().filter(i -> RequirementChecks.DURATION_KEPT.equals(i.kind())).findFirst().orElseThrow();
        assertEquals("29.1", kept.value());
        var shrunk = RequirementChecks.verify(withBase, "", new RequirementChecks.Meta(602, 1080, 1920, 30));
        assertTrue(shrunk.missing().contains(kept.label()), shrunk.toString());
        var same = RequirementChecks.verify(withBase, "", new RequirementChecks.Meta(873, 1080, 1920, 30));
        assertFalse(same.missing().contains(kept.label()));
    }

    @Test
    @DisplayName("RC5：需求按轮次以最新原话为准——新一轮说片长别动，旧的「30 秒」作废；读不到基准记为无法核对")
    void latestRoundWins() {
        var req = RequirementChecks.extract(List.of("剪成 30 秒的短视频", "字幕改大一点，时长别动"));
        assertTrue(req.items().stream().noneMatch(i -> RequirementChecks.DURATION.equals(i.kind())));
        var result = RequirementChecks.verify(req.withBaseline(null), "", new RequirementChecks.Meta(900, 1080, 1920, 30));
        assertEquals(1, result.unverifiable().size(), result.toString());
        assertTrue(UserWords.keepsDuration("片子还是原来那么长"));
        assertFalse(UserWords.keepsDuration("把片长改成 20 秒"));
    }

    /** N-FE-B 之后前端 timeSpanBrief 的实际输出（首行改成「改动范围」，不再写「（时长 Z 秒）」）。 */
    private static final String SPAN_V2 = String.join("\n",
            "改动范围：第 10.000 秒 到 第 15.000 秒之间的画面（这是要改的位置，不是成片的目标时长；成片总时长保持不变，除非用户明确要求）。",
            "用户对这几秒的要求：这一段太平了，加点动感，片长别动。",
            "本次修改基于版本 v2（final-v2.mp4）。",
            "时间范围就是这次要改的目标：请只改这一段的表现，其余时间段尽量保持原有画面与节奏。",
            "「尽量不变」是目标而不是承诺：如果你判断为了让这一秒接得上、必须动到相邻内容，先说清动了哪里、为什么，再动手。",
            "如果你无法定位到这一段（片段里没有对应内容、时间对不上、或找不到这一段的实现），请直接说明并询问，不要自行扩大修改范围。");

    @Test
    @DisplayName("N-FE-B 新格式：「改动范围」首行同样不算用户原话，给 Agent 的说明照常改写")
    void spanV2PrefixIsNotUserWords() {
        assertEquals("这一段太平了，加点动感，片长别动。", UserWords.said(SPAN_V2));
        String agent = UserWords.forAgent(SPAN_V2);
        assertTrue(agent.contains("改动范围：第 10 秒到第 15 秒这一段"), agent);
        assertTrue(agent.contains("不得修改 durationInFrames"), agent);
    }

    @Test
    @DisplayName("N-FE-B 落盘 correction 末尾的「用户原话：…」不重复记两遍")
    void correctionSaidLineNotDuplicated() {
        String correction = SPAN_V2 + "\n\n用户原话：这一段太平了，加点动感，片长别动。";
        assertEquals("这一段太平了，加点动感，片长别动。", UserWords.said(correction));
    }

    @Test
    @DisplayName("N-FE-B 新格式：referenceBrief 的画面引用白话与片长提醒归入说明，不算用户原话")
    void previewBriefIsNote() {
        String intent = "这一帧 -42dB 被耳机挡住了，挪开\n\n"
                + "用户指着第 4.20 秒 这一帧（画面：场景 2）。这是被指的画面时间，不是目标时长。\n"
                + "用户没有明确要求改时长时，成片总时长保持不变。";
        assertEquals("这一帧 -42dB 被耳机挡住了，挪开", UserWords.said(intent));
        String agent = UserWords.forAgent(intent);
        assertTrue(agent.contains("用户指着第 4.20 秒 这一帧"), agent);
        assertTrue(agent.contains("不是用户原话"), agent);
    }

    @Test
    @DisplayName("普通整片对话不拼「要改的范围：整片」与样板提醒，直接传回用户原话")
    void wholeProjectTargetReturnsPlainUserWords() {
        String whole = "开始制作\n\n"
                + UserWords.LOCATIONS + "\n[\n  {\n    \"id\": \"project\",\n    \"role\": \"target\",\n    \"kind\": \"project\"\n  }\n]\n\n"
                + "若无法定位目标、缺少实际画面或不能满足保留条件，请说明并询问，不要悄悄扩大修改范围。";
        assertEquals("开始制作", UserWords.said(whole));
        assertEquals("开始制作", UserWords.forAgent(whole));
    }
}
