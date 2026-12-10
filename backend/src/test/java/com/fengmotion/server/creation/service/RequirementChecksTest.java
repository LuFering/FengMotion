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
    void styleOrOptionQuotedPhrasesAreNotExtractedAsOnScreenText() {
        var r = RequirementChecks.extract(List.of(
                "横屏 16:9，画风选「复古都市动画，线条明确、色块与颗粒感」，氛围走“雨夜忧郁”，标题「夜雨来电」"));
        assertEquals(List.of("画幅 16:9", "「夜雨来电」"), labels(r));
    }

    @Test
    void formPriceQuestionDoesNotCreateExclusionInCorrectionHistory(@TempDir Path root) throws Exception {
        Files.writeString(root.resolve("prompt.original.md"), "给耳机做个宣传视频");
        Files.writeString(root.resolve("corrections.md"), """
                ## 第一轮
                - 用户原话：[form answers — direction]
                - 结尾要不要价格？: 显示价格，但不写购买按钮
                - 还有什么要补充的？（选填）: 首发价 ¥399。时长 15 到 20 秒都可以。
                """);
        var sources = RequirementChecks.sources(root, null);
        assertEquals(2, sources.size());
        var requirements = RequirementChecks.extract(sources);
        assertFalse(labels(requirements).contains("不出现价格"));
        assertFalse(RequirementChecks.instructionBlock(requirements).contains("用户明确不要"));
    }

    @Test
    void formAttitudesComeOnlyFromSelectedAnswers() {
        var selected = RequirementChecks.extract(List.of("""
                [form answers — direction]
                - 要不要配乐？: 加上配乐
                - 要不要字幕？: 加字幕
                - 不要价格还是显示价格？: 显示价格
                - 不要任何文字还是加上文字？: 加上文字
                """));
        assertTrue(selected.items().stream().anyMatch(i -> RequirementChecks.AUDIO.equals(i.kind())));
        assertTrue(selected.items().stream().anyMatch(i -> RequirementChecks.CAPTIONS.equals(i.kind()) && "on".equals(i.value())));
        assertTrue(selected.items().stream().noneMatch(i -> RequirementChecks.EXCLUDED.equals(i.kind())));

        var skipped = RequirementChecks.extract(List.of("""
                [form answers — direction]
                - 要不要配乐？: (跳过)
                - 要不要字幕？: (跳过)
                - 要不要价格？: (跳过)
                - 要不要 Logo？: (跳过)
                """));
        assertTrue(skipped.isEmpty(), "题目本身不代表任何音频、字幕或排除要求");
    }

    @Test
    void selectedAnswersKeepActualNegativesAndMultilineAdditions() {
        var requirements = RequirementChecks.extract(List.of("用这首歌做视频，加字幕", """
                [form answers — direction]
                - 要不要配乐？: 不要配乐
                - 要不要字幕？: 不加字幕
                - 结尾要不要价格？: 不显示价格
                - 补充？: 画面要求：干净
                不要任何文字，不要水印，不要logo
                """), true);
        assertFalse(requirements.items().stream().anyMatch(i -> RequirementChecks.AUDIO.equals(i.kind())));
        assertEquals(List.of("不加字幕", "画面上不出现任何文字", "不出现价格", "不出现水印", "不出现 Logo"), labels(requirements));
    }

    @Test
    void formDurationAndAspectStillUseQuestionContext() {
        var requirements = RequirementChecks.extract(List.of("""
                [form answers — direction]
                - 总时长: 15 秒
                - 画幅: 竖屏 9:16
                - 结尾要不要价格？: 显示价格，但不写购买按钮
                """));
        assertEquals(List.of("画幅 9:16", "时长 15 秒"), labels(requirements));
    }

    @Test
    void explicitLaterAdditionsCancelOnlyMatchingExclusions() {
        for (String addition : List.of("加上价格", "要价格", "价格加回", "结尾把首发价 ¥399 加上", "显示价格，但不写购买按钮",
                "我表单里选的是要显示价格，结尾把首发价 ¥399 加上，不用购买按钮。",
                "[form answers — direction]\n- 结尾要不要价格？: 显示价格，但不写购买按钮")) {
            var requirements = RequirementChecks.extract(List.of("不要价格，不要水印", addition));
            assertEquals(List.of("不出现水印"), labels(requirements), addition);
        }
        for (String addition : List.of("加上文字", "加回标题", "恢复文字", "显示价格", "加上字幕")) {
            var requirements = RequirementChecks.extract(List.of("不要任何文字，不要水印", addition));
            assertFalse(labels(requirements).contains("画面上不出现任何文字"), addition);
            assertTrue(labels(requirements).contains("不出现水印"), addition);
        }
    }

    @Test
    void questionsMentionsAndNegatedAdditionsDoNotCancelExclusions() {
        for (String correction : List.of("结尾要不要价格？", "价格以后再讨论", "只把耳机放大", "不要加上价格",
                "别显示价格", "不用恢复价格", "没有添加价格", "不需要价格", "不想要价格", "不要把首发价 ¥399 加上", "要不要显示价格？",
                "[form answers — direction]\n- 显示价格还是不要价格？: (跳过)")) {
            var requirements = RequirementChecks.extract(List.of("不要价格，不要任何文字", correction));
            assertEquals(List.of("画面上不出现任何文字", "不出现价格"), labels(requirements), correction);
        }
        assertTrue(RequirementChecks.extract(List.of("要不要价格？要不要配乐？要不要字幕？要不要logo？")).isEmpty());
    }

    @Test
    void laterNegativeCanRestoreAnExclusionAfterAddingTheElementBack() {
        var requirements = RequirementChecks.extract(List.of("不要价格，不要任何文字", "加上价格，加上文字", "不要价格"));
        assertEquals(List.of("不出现价格"), labels(requirements));
        assertTrue(requirements.items().getFirst().current());
        var repeated = RequirementChecks.extract(List.of("不要价格", "不要价格"));
        assertTrue(repeated.items().getFirst().current(), "最新重申的排除项仍属于当前来源");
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

        var aspectAudioOnly = RequirementChecks.extract(List.of("16:9 横屏，30 秒，不要字幕"), true);
        String slimBlock = RequirementChecks.instructionBlock(aspectAudioOnly);
        assertTrue(slimBlock.contains("16:9"));
        assertTrue(slimBlock.contains("成片要有声音"));
        assertTrue(slimBlock.contains("durationInFrames / fps / width / height"));
        assertFalse(slimBlock.contains("引号里的文字与数值"), "无文字/数值项时不应附带文字硬规则");
        assertFalse(slimBlock.contains("进度条"), "无数值项时不应附带比例进度条说明");
    }

    @Test
    void narrativeAndMoodQuotedDescriptionsAreNotExtractedAsOnScreenText() {
        var r = RequirementChecks.extract(List.of(
                "纯画面讲一段「雨夜在城市街头分别后赶回家，在副歌高潮拨通电话、情绪被暖光照亮」的连贯故事，表现「孤独夜行后迎来黎明」的氛围；标题「30天早起挑战」，配文「今晚见」"));
        assertEquals(List.of("「30天早起挑战」", "「今晚见」"), labels(r));
    }

    @Test
    void referencedSecondsAndListsNeverBecomeFilmLength() {
        for (String text : List.of("第11秒的视频有问题", "9秒和11秒的图形也要有完整外轮廓", "77到84秒的画面太空了",
                "第9秒仍只有四个点，第11秒仍是椭圆，第58秒只有小白点；9秒和11秒的图形请修好")) {
            assertNull(RequirementChecks.durationOf(text), text);
        }
        assertEquals("91", RequirementChecks.durationOf("第11秒的图形要修，片长91秒"));
        assertEquals("18", RequirementChecks.durationOf("做一条18秒的宣传片，9秒和11秒的图形要清楚"));
    }

    @Test
    void clipTimeRangesAreNotExtractedAsOnScreenClockNumbers() {
        var r = RequirementChecks.extract(List.of(
                "用这首歌的副歌高潮（01:14 到 01:29，做 15 秒 16:9 横屏）做一段有电影感的叙事 MV，截取 0:42–1:12 备用，从 02:05 起播"));
        assertTrue(labels(r).stream().noneMatch(l -> l.equals("1:14") || l.equals("1:29") || l.equals("0:42") || l.equals("1:12") || l.equals("2:05")),
                "音频/视频截取时间段不应被抽成必须上屏的画面数值：" + labels(r));

        var explicit = RequirementChecks.extract(List.of("开头屏幕显示 06:30，闹钟 07:00 响起"));
        assertTrue(labels(explicit).contains("6:30"), "显式要求上屏的时刻应保留：" + labels(explicit));
        assertTrue(labels(explicit).contains("7:00"), "显式闹钟时刻应保留：" + labels(explicit));
    }

    @Test
    void stillsBudgetWritesLimitAndReadsUsage(@TempDir Path root) throws Exception {
        assertEquals(12, StillsBudget.limit(false));
        assertEquals(6, StillsBudget.limit(true));
        assertEquals(-1, StillsBudget.used(root));
        StillsBudget.write(root, 3);
        String json = Files.readString(root.resolve(StillsBudget.FILE));
        assertTrue(json.contains("\"limit\":3"));
        assertEquals(0, StillsBudget.used(root));
        Files.writeString(root.resolve(StillsBudget.FILE), "{\"limit\":3,\"used\":2}");
        assertEquals(2, StillsBudget.used(root));
    }
}
