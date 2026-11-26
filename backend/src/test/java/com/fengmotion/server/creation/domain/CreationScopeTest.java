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
}
