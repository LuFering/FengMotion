package com.fengmotion.server.creation.domain;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;

/** 结构化修改范围 scope（契约 §12.2）：形状校验、按版本校验、提示段落与原样回显。 */
class CreationScopeTest {
    private final ObjectMapper json = new ObjectMapper();
    private static final CreationScope.VersionSpec V3 = new CreationScope.VersionSpec(3, 3000L, 1920, 1080, 30.0);

    private CreationScope parse(String text) throws Exception { return json.readValue(text, CreationScope.class); }

    private static void assertInvalid(Runnable action) {
        var failure = assertThrows(ApiException.class, action::run);
        assertEquals(HttpStatus.BAD_REQUEST, failure.getStatus());
        assertEquals("validation_error", failure.getCode());
    }

    @Test void contractExampleRoundTripsUnchanged() throws Exception {
        String text = "{\"kind\":\"region\",\"baseVersion\":3,\"timeRange\":{\"startMs\":1039,\"endMs\":2113},\"atMs\":1500,"
                + "\"region\":{\"x\":640,\"y\":300.5,\"width\":420,\"height\":260},\"frameWidth\":1920,\"frameHeight\":1080}";
        var scope = parse(text);
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
    }

    @Test void validTimeRangeWithinOneFrameTolerance() throws Exception {
        var scope = parse("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3030}}");
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        assertFalse(json.writeValueAsString(scope).contains("region"), "没有的字段不回显");
    }

    @Test void liveRangeUsesWorktreeDurationAndNeverBorrowsFilmFps() throws Exception {
        String text = """
                {"kind":"timeRange","baseVersion":3,"timeRange":{"startMs":3500,"endMs":5000,"liveDurationMs":6000}}
                """;
        var scope = parse(text);
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
        assertTrue(scope.promptBlock(V3, false).contains("实时工作稿"));
        assertEquals(scope.promptBlock(null, false), scope.promptBlock(V3, false));
        assertInvalid(() -> sh(text.replace("6000", "4000")));
        assertInvalid(() -> sh(text.replace("6000", "-1")));
        assertInvalid(() -> sh(text.replace("3500", "5000")));
        assertInvalid(() -> sh(text.replace("6000}", "6000},\"atMs\":25")));
        assertThrows(ApiException.class, () -> scope.validateAgainst(CreationScope.VersionSpec.unknown(4)));
        var first = parse(text.replace("Version\":3", "Version\":0"));
        first.validateShape(0L);
        first.validateAgainst(CreationScope.VersionSpec.unknown(0));
    }

    @Test void rejectsMalformedScopes() throws Exception {
        assertInvalid(() -> sh("{\"kind\":\"shot\",\"baseVersion\":3}"));
        assertInvalid(() -> sh("{\"kind\":\"timeRange\",\"baseVersion\":3}"));
        assertInvalid(() -> sh("{\"kind\":\"timeRange\",\"timeRange\":{\"startMs\":0,\"endMs\":10}}"));
        assertInvalid(() -> sh("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":500,\"endMs\":500}}"));
        assertInvalid(() -> sh("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":-1,\"endMs\":500}}"));
        assertInvalid(() -> sh("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":100}}"));
        assertInvalid(() -> sh("{\"kind\":\"frame\",\"baseVersion\":3,\"frameWidth\":1920,\"frameHeight\":1080}"));
        assertInvalid(() -> sh("{\"kind\":\"frame\",\"baseVersion\":3,\"atMs\":100}"));
        assertInvalid(() -> sh("{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":100,\"frameWidth\":1920,\"frameHeight\":1080}"));
        assertInvalid(() -> sh("{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":100,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":1800,\"y\":0,\"width\":200,\"height\":100}}"));
        assertInvalid(() -> sh("{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":100,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":10,\"y\":10,\"width\":0,\"height\":100}}"));
        assertInvalid(() -> { try { parse("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":10}}").validateShape(2L); }
                catch (Exception e) { throw e instanceof RuntimeException r ? r : new RuntimeException(e); } });
    }

    private void sh(String text) {
        try { parse(text).validateShape(3L); }
        catch (ApiException e) { throw e; }
        catch (Exception e) { throw new AssertionError(e); }
    }

    @Test void rejectsScopesOutsideTheVersion() throws Exception {
        var tooLong = parse("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3100}}");
        assertInvalid(() -> tooLong.validateAgainst(V3));
        var lateFrame = parse("{\"kind\":\"frame\",\"baseVersion\":3,\"atMs\":5000,\"frameWidth\":1920,\"frameHeight\":1080}");
        assertInvalid(() -> lateFrame.validateAgainst(V3));
        var wrongSize = parse("{\"kind\":\"frame\",\"baseVersion\":3,\"atMs\":500,\"frameWidth\":1280,\"frameHeight\":720}");
        assertInvalid(() -> wrongSize.validateAgainst(V3));
        var stale = parse("{\"kind\":\"timeRange\",\"baseVersion\":2,\"timeRange\":{\"startMs\":0,\"endMs\":10}}");
        var conflict = assertThrows(ApiException.class, () -> stale.validateAgainst(V3));
        assertEquals("version_conflict", conflict.getCode());
        // 片长读不到时不拿默认值冒充：不校验上限
        tooLong.validateAgainst(CreationScope.VersionSpec.unknown(3));
    }

    @Test void filmClipRecoversFrameBoundariesAfterMillisecondRounding() throws Exception {
        var scope = parse("""
                {"kind":"trackClip","baseVersion":3,"timeRange":{"startMs":1533,"endMs":1967},
                 "clip":{"origin":"film","trackId":"titles","trackName":"文字","clipId":"last","clipName":"片尾"}}
                """);
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        String block = scope.promptBlock(V3, false);
        assertTrue(block.contains("约第 46–58 帧"), block);
    }

    @Test void promptBlockIsStructured() throws Exception {
        var range = parse("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":1039,\"endMs\":2113}}");
        String block = range.promptBlock(V3, false);
        assertTrue(block.startsWith("## 本轮修改范围（结构化参数，后端已校验）"), block);
        assertTrue(block.contains("- 范围类型：时间段"), block);
        assertTrue(block.contains("- 基准版本：v3"), block);
        assertTrue(block.contains("- 时间段：1.039 秒 – 2.113 秒（1039–2113 毫秒；约第 31–63 帧，30 fps）"), block);
        assertTrue(block.contains("共享常量") && block.contains("追问") && block.contains("不要猜"), block);
        assertTrue(block.contains("一句画面语言说明改动范围"), block);
        var region = parse("{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}");
        String regionBlock = region.promptBlock(V3, true);
        assertTrue(regionBlock.contains("- 截帧时间：1.500 秒（约第 45 帧）；随请求附带的截图就是这一帧"), regionBlock);
        assertTrue(regionBlock.contains("- 画面区域：x 640、y 300、宽 420、高 260（视频像素，画面 1920×1080，左上角为原点）"), regionBlock);
    }

    @Test void scopeRequiresDraftWithBaseVersionAndSourceHash() throws Exception {
        var scope = parse("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":10}}");
        var render = new CreateRequest("晃一下", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "render", null, null, scope);
        assertInvalid(render::validateOutputMode);
        var noHash = new CreateRequest("晃一下", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", null, null, scope);
        assertInvalid(noHash::validateOutputMode);
        var ok = new CreateRequest("晃一下", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", "files=1;sha256=empty", null, scope);
        ok.validateOutputMode();
        var mismatch = new CreateRequest("晃一下", null, null, 4L, null, "r", null, null, null, null, null, null, null,
                "draft", "files=1;sha256=empty", null, scope);
        assertInvalid(mismatch::validateOutputMode);
    }

    /* ───────── 多条批注 kind=annotations ───────── */

    private static final String LIVE_CLIP = "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000},"
            + "\"clip\":{\"origin\":\"live\",\"trackId\":\"t1\",\"trackName\":\"文字\",\"clipId\":\"c1\",\"clipName\":\"主标题\"}}";
    private static final String LIVE_CLIP_2 = "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":1000,\"endMs\":2000},"
            + "\"clip\":{\"origin\":\"live\",\"trackId\":\"t1\",\"trackName\":\"文字\",\"clipId\":\"c2\",\"clipName\":\"副标题\"}}";
    private static final String FILM_CLIP = "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000},"
            + "\"clip\":{\"origin\":\"film\",\"trackId\":\"t1\",\"trackName\":\"文字\",\"clipId\":\"c1\",\"clipName\":\"主标题\"}}";
    private static final String RANGE_A = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000,"
            + "\"liveDurationMs\":6000}}";
    private static final String RANGE_B = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3000,"
            + "\"liveDurationMs\":6000}}";

    private static String annotations(String... items) {
        var sb = new StringBuilder("{\"kind\":\"annotations\",\"baseVersion\":3,\"items\":[");
        for (int i = 0; i < items.length; i++) {
            if (i > 0) sb.append(',');
            sb.append("{\"instruction\":\"批注").append(i + 1).append("\",\"scope\":").append(items[i]).append('}');
        }
        return sb.append("]}").toString();
    }

    @Test void annotationsRoundTripAndValidateEachItemAgainstTheVersion() throws Exception {
        String text = annotations(RANGE_A, LIVE_CLIP, LIVE_CLIP_2);
        var scope = parse(text);
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
        assertTrue(scope.annotations() && scope.allLive() && scope.filmClips().isEmpty());
        // 外层基线与版本不一致 → 409；子项跟着外层走
        assertEquals("version_conflict", assertThrows(ApiException.class, () -> scope.validateAgainst(
                new CreationScope.VersionSpec(4, 3000L, 1920, 1080, 30.0))).getCode());
        // film 子项按成片片长逐项校验：第二条超出 v3 片长
        var filmOver = parse(annotations(FILM_CLIP,
                "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3100}}"));
        filmOver.validateShape(3L);
        assertInvalid(() -> filmOver.validateAgainst(V3));
    }

    @Test void annotationsKeepMultilineTextAndValidateBeforeReadingTheFirstOrigin() throws Exception {
        var multiline = parse(annotations(RANGE_A, LIVE_CLIP).replace("批注1", "标题变亮\\n副标题不动"));
        multiline.validateShape(3L);
        assertTrue(multiline.promptBlock(V3, false).contains("标题变亮\n  副标题不动"));
        assertInvalid(() -> sh(annotations("{\"kind\":\"annotations\",\"baseVersion\":3}", RANGE_A)));
        String filmRange = RANGE_A.replace(",\"liveDurationMs\":6000", "");
        assertInvalid(() -> sh(annotations(filmRange, LIVE_CLIP)));
        assertInvalid(() -> sh(annotations(RANGE_B, filmRange)));
        assertInvalid(() -> sh(annotations(filmRange.replace("\"timeRange\":", "\"atMs\":0,\"timeRange\":"), FILM_CLIP)));
    }

    @Test void annotationsRejectBadShapes() throws Exception {
        assertInvalid(() -> sh(annotations(RANGE_A)));
        assertInvalid(() -> sh(annotations("{}", RANGE_A)));
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_A, RANGE_A, RANGE_A, RANGE_A, RANGE_A, RANGE_A, RANGE_A, RANGE_B)));
        assertInvalid(() -> sh("{\"kind\":\"annotations\",\"baseVersion\":3}"));
        assertInvalid(() -> sh("{\"kind\":\"annotations\",\"baseVersion\":3,\"items\":[]}"));
        // 外层混入单范围字段
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_B).replace("\"items\"", "\"atMs\":100,\"items\"")));
        // 指令为空 / 太长
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_B).replace("\"批注2\"", "\"  \"")));
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_B).replace("\"批注2\"", "\"" + "x".repeat(2001) + "\"")));
        // 子项不是 timeRange / trackClip，或嵌套
        assertInvalid(() -> sh(annotations(RANGE_A, "{\"kind\":\"frame\",\"baseVersion\":3,\"atMs\":100}")));
        assertInvalid(() -> sh(annotations(RANGE_A, "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":100,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":1,\"y\":1,\"width\":10,\"height\":10}}")));
        assertInvalid(() -> sh(annotations(RANGE_A, annotations(RANGE_A, RANGE_B))));
        // 子项基线与外层不一致
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_B.replace("\"baseVersion\":3", "\"baseVersion\":2"))));
        // live 与 film 混用
        assertInvalid(() -> sh(annotations(LIVE_CLIP, FILM_CLIP)));
        // 重复目标：同轨同片段 ID / 相同时间段
        assertInvalid(() -> sh(annotations(LIVE_CLIP, LIVE_CLIP.replace("\"endMs\":1000", "\"endMs\":500"))));
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_A)));
        // 单范围 scope 不能带 items
        assertInvalid(() -> sh(RANGE_A.replace("\"liveDurationMs\":6000}", "\"liveDurationMs\":6000},\"items\":[]")));
    }

    @Test void annotationsInstructionIsOneJobWithItemScopesAndKeepsTheRest() throws Exception {
        var scope = parse(annotations(RANGE_A, LIVE_CLIP));
        String block = scope.promptBlock(V3, false);
        assertTrue(block.startsWith("## 本轮修改范围（结构化参数，后端已校验）"), block);
        assertTrue(block.contains("多条批注（共 2 条"), block);
        assertTrue(block.contains("- 用户原话：批注1") && block.contains("- 用户原话：批注2"), block);
        assertTrue(block.contains("第 1 条批注") && block.contains("第 3 条") == false, block);
        assertTrue(block.contains("0.000 秒 – 1.000 秒（0–1000 毫秒）"), block);
        assertTrue(block.contains("「文字」轨的「主标题」片段"), block);
        assertTrue(block.contains("同一轮改稿") && block.contains("不要只做其中几条"), block);
        assertTrue(block.contains("没有被任何批注指到的时间段、轨道、叠层、音频、字幕、样式和共享结构保持原样"), block);
        assertEquals(1, block.split("范围规则", -1).length, "整体规则只写一次");
    }

    @Test void annotationsCannotMixWithTargetOrPreviewImage() throws Exception {
        var scope = parse(annotations(RANGE_A, RANGE_B));
        var hash = "files=1;sha256=empty";
        var plain = new CreateRequest("两处都改", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, null, scope);
        plain.validateOutputMode();
        var withImage = new CreateRequest("两处都改", null, "data:image/png;base64,AAAA", 3L, null, "r", null, null, null, null, null,
                null, null, "draft", hash, null, scope);
        assertInvalid(withImage::validateOutputMode);
        var withTarget = new CreateRequest("两处都改", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, new com.fengmotion.server.project.domain.SourceTarget("src/index.tsx", 1, 2, "h", "x"), scope);
        assertInvalid(withTarget::validateOutputMode);
    }

    /* ───────── 多条批注里的画面区域子项 kind=region ───────── */

    private static final String FILM_REGION = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
            + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}";
    private static final String FILM_REGION_2 = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
            + "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}}";
    private static final String FILM_REGION_OTHER_TIME = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":2000,\"frameWidth\":1920,\"frameHeight\":1080,"
            + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}";
    private static final String FILM_RANGE = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000}}";
    private static final String LIVE_REGION = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
            + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260},\"live\":{\"liveDurationMs\":6000}}";
    private static final String LIVE_REGION_2 = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":2500,\"frameWidth\":1920,\"frameHeight\":1080,"
            + "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200},\"live\":{\"liveDurationMs\":6000}}";

    @Test void liveFramesAndRegionsOnlyUseTheWorktreeTimeAndGeometry() throws Exception {
        String frame = """
                {"kind":"frame","baseVersion":3,"atMs":6000,"frameWidth":1280,"frameHeight":720,
                 "live":{"liveDurationMs":6000}}
                """;
        String region = LIVE_REGION.replace("1920", "1280").replace("1080", "720").replace("1500", "4500");
        for (String text : java.util.List.of(frame, region)) {
            var scope = parse(text);
            scope.validateShape(3L);
            scope.validateAgainst(V3);
            assertTrue(scope.allLive());
            assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
            assertTrue(scope.promptBlock(V3, true).contains("实时工作稿"));
            assertEquals(scope.promptBlock(null, true), scope.promptBlock(V3, true));
            assertEquals("version_conflict", assertThrows(ApiException.class, () ->
                    scope.validateAgainst(CreationScope.VersionSpec.unknown(4))).getCode());
            for (String value : java.util.List.of("null", "-1", "0", "100")) {
                assertInvalid(() -> sh(text.replace("\"liveDurationMs\":6000", "\"liveDurationMs\":" + value)));
            }
            assertInvalid(() -> sh(text.replace("\"live\":", "\"timeRange\":{\"startMs\":0,\"endMs\":1},\"live\":")));
            assertInvalid(() -> sh(text.replaceFirst("\"atMs\":\\d+,", "")));
            assertInvalid(() -> sh(text.replace("\"frameWidth\":1280", "\"frameWidth\":0")));
            var filmAtZero = parse(text.replace("\"baseVersion\":3", "\"baseVersion\":0")
                    .replaceAll(",\\s*\"live\":\\{\"liveDurationMs\":6000}", ""));
            assertInvalid(() -> filmAtZero.validateShape(0L));
        }
        assertInvalid(() -> sh(region.replace("\"x\":640", "\"x\":1200")));
        assertInvalid(() -> sh(region.replace("\"kind\":\"region\"", "\"kind\":\"frame\"")));
        assertInvalid(() -> sh(annotations(frame, region)));
    }

    @Test void regionItemsRoundTripAndValidateAgainstTheVersion() throws Exception {
        // 成片区域 + 成片时间段 + 另一处成片区域：联合提交，原样回显，逐项按成片核对
        String text = annotations(FILM_REGION, FILM_RANGE, FILM_REGION_2);
        var scope = parse(text);
        scope.validateShape(3L);
        scope.validateAgainst(V3);
        assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
        assertTrue(scope.annotations() && !scope.allLive() && scope.hasRegionItems());
        assertEquals(2, scope.items().stream().filter(item -> item.scope().hasRegion()).count());
        // 区域超出成片尺寸 / 时刻超出成片片长：按该版本逐项拦截
        var wrongSize = parse(annotations(FILM_REGION.replace("1920", "1280").replace("1080", "720"), FILM_RANGE));
        wrongSize.validateShape(3L);
        assertInvalid(() -> wrongSize.validateAgainst(V3));
        var lateFrame = parse(annotations(FILM_REGION.replace("\"atMs\":1500", "\"atMs\":5000"), FILM_RANGE));
        lateFrame.validateShape(3L);
        assertInvalid(() -> lateFrame.validateAgainst(V3));
    }

    @Test void liveRegionItemsUseTheirOwnDurationAndSkipTheFilmChecks() throws Exception {
        // 实时区域允许基线 v0，不按旧成片的尺寸和片长核对；atMs 不能超出实时总时长
        String text = annotations(LIVE_REGION.replace("Version\":3", "Version\":0"), LIVE_REGION_2.replace("Version\":3", "Version\":0"))
                .replace("\"baseVersion\":3,\"items\"", "\"baseVersion\":0,\"items\"");
        var scope = parse(text);
        scope.validateShape(0L);
        // v0 没有成片：尺寸 / 时长读不到也不报错
        scope.validateAgainst(CreationScope.VersionSpec.unknown(0));
        assertEquals(json.readTree(text), json.readTree(json.writeValueAsString(scope)));
        assertTrue(scope.allLive() && scope.filmClips().isEmpty());
        assertEquals(java.util.List.of(6000L, 6000L), scope.items().stream().map(item -> item.scope().live().liveDurationMs()).toList());
        String block = scope.promptBlock(null, true);
        assertTrue(block.contains("参考图：随请求附带一张拼图"), block);
        assertTrue(block.contains("拼图共 2 格"), block);
        assertTrue(block.contains("- 参考拼图编号：1") && block.contains("- 参考拼图编号：2"), block);
        assertTrue(block.contains("来自实时工作稿"), block);
        assertFalse(block.contains("30 fps"), "实时区域不借用成片帧率");
        // 即使带着旧成片规格（1920×1080 / 3 秒），实时区域也不按它核对
        var mismatchedFilm = parse(annotations(LIVE_REGION.replace("1920", "1280").replace("1080", "720").replace("Version\":3", "Version\":0"),
                LIVE_REGION_2.replace("1920", "1280").replace("1080", "720").replace("Version\":3", "Version\":0"))
                .replace("\"baseVersion\":3,\"items\"", "\"baseVersion\":0,\"items\""));
        mismatchedFilm.validateShape(0L);
        assertThrows(ApiException.class, () -> mismatchedFilm.validateAgainst(V3)); // 外层版本不一致 → 409
        // 实时区域可以与同来源的实时时间段 / 实时片段联合
        var mixed = parse(annotations(LIVE_REGION, RANGE_A));
        mixed.validateShape(3L);
        mixed.validateAgainst(V3);
        assertTrue(mixed.allLive() && mixed.hasRegionItems());
        assertEquals(1, mixed.items().stream().filter(item -> item.scope().hasRegion()).count());
        // 坏形状：liveDurationMs 缺失 / 非正 / atMs 超出
        assertInvalid(() -> sh(annotations(LIVE_REGION.replace(",\"live\":{\"liveDurationMs\":6000}", ""), LIVE_REGION_2)));
        assertInvalid(() -> sh(annotations(LIVE_REGION.replace("6000", "0"), LIVE_REGION_2)));
        assertInvalid(() -> sh(annotations(LIVE_REGION.replace("6000", "-5"), LIVE_REGION_2)));
        assertInvalid(() -> sh(annotations(LIVE_REGION.replace("6000", "1000"), LIVE_REGION_2)));
        // 实时子项报告的时长必须一致（区域 vs 区域、区域 vs 时间段）
        assertInvalid(() -> sh(annotations(LIVE_REGION, LIVE_REGION_2.replace("6000", "7000"))));
        assertInvalid(() -> sh(annotations(LIVE_REGION, RANGE_A.replace("6000", "7000"))));
        // 时间段、轨道片段和批注外层仍不能带 live。
        assertInvalid(() -> sh(LIVE_CLIP.replace("\"clip\":", "\"live\":{\"liveDurationMs\":6000},\"clip\":")));
        assertInvalid(() -> sh(RANGE_A.replace("\"timeRange\":", "\"live\":{\"liveDurationMs\":6000},\"timeRange\":")));
        assertInvalid(() -> sh(annotations(RANGE_A, RANGE_B).replace("\"items\"", "\"live\":{\"liveDurationMs\":6000},\"items\"")));
    }

    @Test void regionItemsRejectBadCombinations() throws Exception {
        // 不能与 film 来源混用（区域 vs 时间段 / 片段）
        assertInvalid(() -> sh(annotations(LIVE_REGION, FILM_RANGE)));
        assertInvalid(() -> sh(annotations(FILM_REGION, RANGE_A)));
        assertInvalid(() -> sh(annotations(LIVE_REGION, FILM_CLIP)));
        // 同一时刻同一像素区域重复（1.0 与 1 视为同一坐标）；不同时刻的同一区域允许
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION.replace("300", "300.0"))));
        parse(annotations(FILM_REGION, FILM_REGION_OTHER_TIME)).validateShape(3L);
        // 画面尺寸不一致
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("1920", "1280").replace("1080", "720"))));
        // region 子项不能带时间段 / 轨道 / 嵌套批注
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("\"region\":", "\"timeRange\":{\"startMs\":0,\"endMs\":1000},\"region\":"))));
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("\"region\":",
                "\"clip\":{\"origin\":\"film\",\"trackId\":\"t\",\"trackName\":\"文字\",\"clipId\":\"c\",\"clipName\":\"主\"},\"region\":"))));
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("\"region\":", "\"items\":[],\"region\":"))));
        // 成片区域缺 live 时按原规则：atMs / frameWidth / frameHeight / region 必填
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("\"atMs\":1500,", ""))));
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace("\"frameWidth\":1920,", ""))));
        assertInvalid(() -> sh(annotations(FILM_REGION, FILM_REGION_2.replace(",\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}", ""))));
    }

    @Test void regionItemsRequireTheAnnotatedPreviewImageAndKeepTargetExclusive() throws Exception {
        var hash = "files=1;sha256=empty";
        String png = "data:image/png;base64,iVBORw0KGgo=";
        var withRegions = parse(annotations(FILM_REGION, FILM_REGION_2));
        var noImage = new CreateRequest("这两处改一下", null, null, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, null, withRegions);
        var failure = assertThrows(ApiException.class, noImage::validateOutputMode);
        assertEquals("validation_error", failure.getCode());
        assertTrue(failure.getMessage().contains("参考拼图"), failure.getMessage());
        var withImage = new CreateRequest("这两处改一下", null, png, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, null, withRegions);
        withImage.validateOutputMode();
        var withTarget = new CreateRequest("这两处改一下", null, png, 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, new com.fengmotion.server.project.domain.SourceTarget("src/index.tsx", 1, 2, "h", "x"), withRegions);
        assertInvalid(withTarget::validateOutputMode);
        // 空白图片等同于没带
        assertInvalid(() -> new CreateRequest("这两处改一下", null, "  ", 3L, null, "r", null, null, null, null, null, null, null,
                "draft", hash, null, withRegions).validateOutputMode());
    }

    @Test void regionItemsDescribeTheCollageGeometryAndItemMappingInThePrompt() throws Exception {
        var scope = parse(annotations(FILM_REGION, FILM_RANGE, FILM_REGION_2));
        String block = scope.promptBlock(V3, true);
        assertTrue(block.startsWith("## 本轮修改范围（结构化参数，后端已校验）"), block);
        assertTrue(block.contains("多条批注（共 3 条"), block);
        assertTrue(block.contains("拼图共 2 格"), "只有区域批注占格");
        assertTrue(block.contains("编号与下方「第 n 条批注」的 n 完全一致（按整个批注列表的顺序编号，时间段 / 轨道批注也占号）"), block);
        assertTrue(block.contains("1920×1080 视频像素的原画面，可能等比缩小"), block);
        assertTrue(block.contains("不要从拼图的排版反推坐标"), block);
        // 区域批注标出拼图编号；时间段批注不占格、不标编号
        assertTrue(block.contains("- 参考拼图编号：1\n") && block.contains("- 参考拼图编号：3\n"), block);
        assertEquals(2, block.split("- 参考拼图编号", -1).length - 1, "只有两条区域批注带编号");
        assertTrue(block.contains("范围类型：画面区域"), block);
        assertTrue(block.contains("截帧时间：1.500 秒（约第 45 帧）；参考拼图里标注同样编号的那一格就是这一处的画面"), block);
        assertTrue(block.contains("画面区域：x 640、y 300、宽 420、高 260（视频像素，画面 1920×1080，左上角为原点）"), block);
        // 没有拼图时（例如旧调用方只传时间段）不描述参考图
        assertFalse(parse(annotations(RANGE_A, RANGE_B)).promptBlock(V3, true).contains("拼图"), "无区域批注不提拼图");
        assertFalse(scope.promptBlock(V3, false).contains("参考图："), "没有附带图片时不声称有拼图");
        assertEquals(2, block.split("批注规则", -1).length, "整体规则只写一次");
    }
}
