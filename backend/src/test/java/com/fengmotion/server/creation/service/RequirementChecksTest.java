package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class RequirementChecksTest {
    static final String MORNING = "做一条 10 秒的竖屏 9:16 短视频开场，用于小红书：暖粉色渐变背景，上方大标题「30 天早起挑战」，"
            + "中间三条打卡要点依次弹出：6:00 起床、喝一杯温水、写下今天的 3 件事，底部出现「第 1 天」进度条从 0 涨到 1/30。";

    private static List<String> labels(RequirementChecks.Requirements r) {
        return r.items().stream().map(RequirementChecks.Item::label).toList();
    }

    @Test
    void extractsQuotedTextDurationAspectAndNumbersConservatively() {
        var r = RequirementChecks.extract(List.of(MORNING));
        assertEquals(List.of("画幅 9:16", "时长 10 秒", "「30 天早起挑战」", "「第 1 天」", "1/30", "6:00"), labels(r));
    }

    @Test
    void supportsAllQuoteStylesAndDoesNotDuplicateNumbersInsideQuotes() {
        var r = RequirementChecks.extract(List.of("配文“用户已写下 120 万篇笔记”，副标题『每天一页』，结尾「Inkwell」"));
        assertEquals(List.of("「用户已写下 120 万篇笔记」", "「每天一页」", "「Inkwell」"), labels(r));
    }

    @Test
    void extractsBigNumbersPercentAndSkipsPlainNumbers() {
        var r = RequirementChecks.extract(List.of("柱状图显示增长 50%，用户 3.5 亿，共 3 个镜头，第 2 镜放大"));
        assertEquals(List.of("3.5亿", "50%"), labels(r));
    }

    @Test
    void choiceMessagesContributeNoTextOrNumbers() {
        String sketch = "[sketch — tech] 用「技术分解」这个方向";
        String form = "[form answers — direction]\n- 想要哪种感觉？: 主动降噪：一声“静音”，城市噪音被抽走（推荐）\n- 续航？: 电量一路数到「30 小时」";
        assertTrue(RequirementChecks.isChoiceMessage(sketch));
        assertTrue(RequirementChecks.isChoiceMessage(form));
        assertFalse(RequirementChecks.isChoiceMessage("直接做，标题用「静音」"));
        assertTrue(RequirementChecks.extract(List.of(sketch)).items().isEmpty());
        var r = RequirementChecks.extract(List.of("结尾出现「Inkwell」", form, sketch));
        assertEquals(List.of("「Inkwell」"), labels(r).stream().filter(l -> l.startsWith("「")).toList());
        assertTrue(r.items().stream().noneMatch(i -> i.value().contains("技术分解") || i.value().contains("静音") || i.value().contains("30")));
    }

    @Test
    void ambiguousDurationOrAspectIsNotExtracted() {
        assertEquals("", RequirementChecks.durationOf("开场 3 秒的标题，结尾 5 秒的 Logo"));
        assertNull(RequirementChecks.durationOf("每 2 秒切一次"));
        assertEquals("12", RequirementChecks.durationOf("总时长 12 秒，节奏轻快"));
        /* P 轮口播实测：停顿阈值、间隔、单镜头时长都不是片长 */
        assertNull(RequirementChecks.durationOf("剪掉超过 0.25 秒的停顿，语气词也剪掉"));
        assertNull(RequirementChecks.durationOf("把 0.5 秒以上的停顿剪掉"));
        assertNull(RequirementChecks.durationOf("每个镜头 2 秒的切换"));
        assertNull(RequirementChecks.durationOf("剪掉大于 1 秒的空白"));
        assertEquals("15", RequirementChecks.durationOf("做一条 15 秒的竖屏视频，剪掉超过 0.3 秒的停顿"));
        assertEquals("", RequirementChecks.aspectOf("横屏 9:16"));
        assertEquals("", RequirementChecks.aspectOf("先做 16:9 再出 9:16"));
        assertEquals("portrait", RequirementChecks.aspectOf("竖屏短视频"));
        assertEquals("9:16", RequirementChecks.aspectOf("画幅：9:16"));
        assertNull(RequirementChecks.aspectOf("比分 3:2 的海报".replace("3:2", "7:5")));
        var r = RequirementChecks.extract(List.of("开场 3 秒的标题，结尾 5 秒的 Logo"));
        assertTrue(r.items().stream().noneMatch(i -> i.kind().equals(RequirementChecks.DURATION)));
    }

    @Test
    void verifyClassifiesPassedMissingAndUnverifiable() {
        var r = RequirementChecks.extract(List.of(MORNING));
        String source = RequirementChecks.normalize("<h1>30天早起挑战</h1><p>第 1 天</p><span>６:００ 起床</span>");
        var result = RequirementChecks.verify(r, source, new RequirementChecks.Meta(300, 1080, 1920, 30));
        assertEquals(6, result.total());
        assertEquals(5, result.passed());
        assertEquals(List.of("1/30"), result.missing());
        assertTrue(result.hasMissing());

        var noMeta = RequirementChecks.verify(r, source, null);
        assertEquals(List.of("画幅 9:16", "时长 10 秒"), noMeta.unverifiable());

        var wrongSpec = RequirementChecks.verify(r, source, new RequirementChecks.Meta(150, 1920, 1080, 30));
        assertTrue(wrongSpec.missing().containsAll(List.of("画幅 9:16", "时长 10 秒")));
    }

    @Test
    void bigNumberMatchesPlainDigitsInSource() {
        var r = RequirementChecks.extract(List.of("数据卡片显示 120 万"));
        var hit = RequirementChecks.verify(r, RequirementChecks.normalize("count={1200000}"), null);
        assertEquals(1, hit.passed());
        var comma = RequirementChecks.verify(r, RequirementChecks.normalize("'1,200,000'"), null);
        assertEquals(1, comma.passed());
    }

    @Test
    void textOnlyInOlderSourceIsUnverifiableNotMissing() {
        var r = RequirementChecks.extract(List.of("标题「旧标题」", "把标题改成「新标题」"));
        var result = RequirementChecks.verify(r, RequirementChecks.normalize("新标题"), null);
        assertEquals(List.of(), result.missing());
        assertEquals(List.of("「旧标题」"), result.unverifiable());
    }

    @Test
    void sourcesStripTemplateTimestampsAndMarkers(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "# 原始创作提示词\n\n> 说明 2026-11-26\n\n" + MORNING + "\n");
        Files.writeString(root.resolve("corrections.md"), "# 用户纠正（追加）\n\n## 2026-11-26T21:00:00+08:00\n\n"
                + "<!-- fengmotion-request:abc:def -->\n- 用户原话：标题改成「早起 30 天」\n");
        var sources = RequirementChecks.sources(root, "标题改成「早起 30 天」");
        assertEquals(2, sources.size(), "本轮意图与最近纠正相同，不重复计入");
        assertFalse(sources.get(0).contains("原始创作提示词"));
        var r = RequirementChecks.extract(sources);
        assertTrue(labels(r).contains("「早起 30 天」"));
        assertTrue(labels(r).stream().noneMatch(l -> l.contains("21:00")), "时间戳标题不能被当成时刻");
    }

    @Test
    void templatePromptYieldsNothingAndSourceTextIgnoresComments(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "# 原始创作提示词\n\n（在这里粘贴用户原始高级提示词、参考说明、硬要求。）\n");
        assertTrue(RequirementChecks.extract(RequirementChecks.sources(root, null)).isEmpty());
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "// 30 天早起挑战\n/* 第 1 天 */\nexport const t = '真实文字';\n");
        String text = RequirementChecks.sourceText(root);
        assertFalse(text.contains("30天早起挑战"), "注释里的文字不算画面文字");
        assertTrue(text.contains("真实文字"));
    }

    @Test
    void instructionAndFollowUpListItems() {
        var r = RequirementChecks.extract(List.of(MORNING));
        String block = RequirementChecks.instructionBlock(r);
        assertTrue(block.contains("必须满足的具体项"));
        assertTrue(block.contains("「30 天早起挑战」"));
        assertTrue(block.contains("durationInFrames = 10 × fps"));
        var result = RequirementChecks.verify(r, "", new RequirementChecks.Meta(300, 1080, 1920, 30));
        String followUp = RequirementChecks.followUpInstruction(result);
        assertTrue(followUp.contains("「第 1 天」"));
        assertFalse(followUp.contains("时长 10 秒"), "已满足项不回灌");
        assertEquals("", RequirementChecks.instructionBlock(new RequirementChecks.Requirements(List.of())));
    }

    @Test
    void stillsBudgetWritesLimitAndReadsUsage(@TempDir Path root) throws Exception {
        assertEquals(6, StillsBudget.limit(false));
        assertEquals(3, StillsBudget.limit(true));
        assertEquals(-1, StillsBudget.used(root));
        StillsBudget.write(root, 3);
        String json = Files.readString(root.resolve(StillsBudget.FILE));
        assertTrue(json.contains("\"limit\":3"));
        assertEquals(0, StillsBudget.used(root));
        Files.writeString(root.resolve(StillsBudget.FILE), "{\"limit\":3,\"used\":2}");
        assertEquals(2, StillsBudget.used(root));
    }
}
