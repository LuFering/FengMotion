package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicReference;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationScope;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.domain.SourceTarget;
import com.fengmotion.server.project.domain.ProjectScene;
import com.fengmotion.server.project.domain.ProjectSceneVersion;
import com.fengmotion.server.render.service.VideoTimeline;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.service.ProjectWorktreeService;
import com.fengmotion.server.project.store.CreationStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.project.store.ProjectSceneRepository;
import com.fengmotion.server.workflow.service.WorkflowProjectService;

/** 带 scope 的工作稿修改：按版本片长校验，范围以结构化段落写进 Agent 提示。 */
class ProjectDraftScopeTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();

    private ProjectCreationService service(CreateAgentRunner agent, ProjectSceneRepository scenes) {
        return service(agent, scenes, null);
    }

    private ProjectCreationService service(CreateAgentRunner agent, ProjectSceneRepository scenes, SourceTargetService targets) {
        var projects = mock(ProjectRepository.class);
        when(projects.findById("project")).thenReturn(Optional.of(new Project("project", "Draft", null, null, root.toString(), Instant.now())));
        var resources = mock(ResourceContextBuilder.class);
        when(resources.build(any())).thenReturn(ResourceContextBuilder.ResourceContext.EMPTY);
        return new ProjectCreationService(projects, scenes, agent, resources, new CreationStateStore(json),
                mock(CreationTaskStore.class), mock(CreationSessionAccess.class), new ProjectOperationLock(),
                mock(ProjectFilmRenderService.class), mock(WorkflowProjectService.class), targets);
    }

    private ProjectSceneRepository versionThree() throws Exception {
        var scenes = mock(ProjectSceneRepository.class);
        var film = json.readTree("{\"kind\":\"project-render\",\"output\":{\"durationInFrames\":90,\"width\":1920,\"height\":1080,\"fps\":30}}");
        when(scenes.find("project")).thenReturn(Optional.of(new ProjectScene("project", 3, film, null, Instant.now())));
        return scenes;
    }

    private CreateRequest request(String id, long startMs, long endMs) throws Exception {
        var scope = json.readValue("{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":" + startMs
                + ",\"endMs\":" + endMs + "}}", CreationScope.class);
        return new CreateRequest("这一段里让中间的方块轻轻晃一下", null, null, 3L, null, id, null, null, null, null, null,
                null, null, "draft", ProjectWorktreeService.fingerprint(root), null, scope);
    }

    @Test void multipleSourceTargetsUseOneRestrictedDraftRun() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = <><A/><B/></>;");
        var agent = mock(CreateAgentRunner.class);
        var targets = mock(SourceTargetService.class);
        var service = service(agent, versionThree(), targets);
        var notes = List.of(
                new CreateRequest.SourceNote("改蓝", new SourceTarget("src/index.tsx", 1, 20, "a".repeat(64), "<A/>")),
                new CreateRequest.SourceNote("改绿", new SourceTarget("src/index.tsx", 1, 24, "a".repeat(64), "<B/>")));
        var request = new CreateRequest("修改两处", null, null, 3L, null, "multi", null, null, null, null, null,
                null, null, "draft", ProjectWorktreeService.fingerprint(root), null, null, null, null, notes);
        service.validateDraftRequest("project", request);
        verify(targets).validateBatch(root, notes);
        when(targets.run(eq(root), eq(request), anyString(), any(), eq(agent), eq("project"))).thenAnswer(call -> {
            Files.writeString(root.resolve("src/index.tsx"), "export const A = <><A blue/><B green/></>;");
            return new CreateAgentRunner.AgentOutcome("两处已改", 3, true, true, true, "a", "b");
        });
        assertEquals("edited", service.createDraft("project", request).state());
        verify(targets).run(eq(root), eq(request), anyString(), any(), eq(agent), eq("project"));
        verify(agent, never()).run(any(Path.class), any(), any(), any(), any(), any(), any(), any());
    }

    @Test void scopeBecomesAStructuredPromptSection() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var instruction = new AtomicReference<String>();
        when(agent.run(any(Path.class), any(), any(), isNull(), eq("project"), isNull(), eq("scoped"), isNull())).thenAnswer(call -> {
            instruction.set(call.getArgument(1));
            Files.writeString(((Path) call.getArgument(0)).resolve("src/index.tsx"), "export const A = 2;");
            return new CreateAgentRunner.AgentOutcome("只让 1.0–2.0 秒中间的方块晃了一下", 3, true, true, true, "a", "b");
        });
        var result = service(agent, versionThree()).createDraft("project", request("scoped", 1000, 2000));
        assertEquals("edited", result.state());
        String text = instruction.get();
        assertTrue(text.contains("## 本轮修改范围（结构化参数，后端已校验）"), text);
        assertTrue(text.contains("- 时间段：1.000 秒 – 2.000 秒（1000–2000 毫秒；约第 30–59 帧，30 fps）"), text);
        assertTrue(text.indexOf("## 本轮修改范围") > text.indexOf("轻轻晃一下"), "段落跟在用户原话之后");
        assertTrue(text.contains("仅修改工作稿"), text);
        assertTrue(text.contains("多轨保留"), text);
        assertTrue(text.contains("只改上述指定范围内的片段/画面"), text);
        assertTrue(text.contains("其余时间段、轨道、叠层、音频、字幕、样式与共享结构保持不动"), text);
        assertTrue(text.contains("保持原画面内容与帧时序不变"), text);
        assertTrue(text.contains("## 真实多轨与改稿范围"), "目标改稿同时携带通用多轨改稿规则");
    }

    @Test void scopeBeyondTheVersionIsRejectedBeforeTheAgentRuns() throws Exception {
        var agent = mock(CreateAgentRunner.class);
        var failure = assertThrows(ApiException.class,
                () -> service(agent, versionThree()).createDraft("project", request("too-long", 2000, 5000)));
        assertEquals("validation_error", failure.getCode());
        verifyNoInteractions(agent);
    }

    private CreateRequest clipRequest(String origin, String clipId, int end) throws Exception {
        var scope = json.readValue("""
                {"kind":"trackClip","baseVersion":3,"timeRange":{"startMs":0,"endMs":%d},
                 "clip":{"origin":"%s","trackId":"titles","trackName":"文字","clipId":"%s","clipName":"主标题"}}
                """.formatted(end, origin, clipId), CreationScope.class);
        return new CreateRequest("改为蓝色", null, null, 3L, null, "clip", null, null, null, null, null,
                null, null, "draft", ProjectWorktreeService.fingerprint(root), null, scope);
    }

    @Test void filmClipMustMatchBothItsOwnTrackAndTheActualRender() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var scenes = versionThree();
        var saved = new ProjectSceneVersion("project", 3, null, null, "", "", "v3.mp4", "task", null, Instant.now());
        when(scenes.findVersion("project", 3L)).thenReturn(Optional.of(saved));
        var manifest = json.readTree("""
                {"schemaVersion":2,"fps":30,"durationSeconds":3,"detail":"sequences","tracks":[
                  {"id":"titles","name":"文字","clips":[{"id":"hero","name":"主标题","kind":"text","start":0,"duration":3}]},
                  {"id":"bg","name":"背景","clips":[{"id":"sky","name":"天空","kind":"shape","start":0,"duration":3}]}]}
                """);
        Path video = Files.writeString(root.resolve("v3.mp4"), "test");
        VideoTimeline.write(json, video, "v3.mp4", manifest, 90, 30, ProjectWorktreeService.fingerprint(root), false);
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, scenes);
        service.validateDraftRequest("project", clipRequest("film", "hero", 3000));
        for (var invalid : java.util.List.of(clipRequest("film", "sky", 3000), clipRequest("film", "hero", 2999))) {
            assertEquals("source_changed", assertThrows(ApiException.class, () -> service.validateDraftRequest("project", invalid)).getCode());
        }
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 2;");
        var changed = clipRequest("film", "hero", 3000);
        assertThrows(ApiException.class, () -> service.validateDraftRequest("project", changed));
        verifyNoInteractions(agent);
    }

    @Test void filmClipRejectsIndistinguishableNamesAndTimesEvenWhenIdsDiffer() throws Exception {
        var scenes = versionThree();
        var saved = new ProjectSceneVersion("project", 3, null, null, "", "", "v3.mp4", "task", null, Instant.now());
        when(scenes.findVersion("project", 3L)).thenReturn(Optional.of(saved));
        var manifest = json.readTree("""
                {"schemaVersion":2,"fps":30,"durationSeconds":3,"detail":"sequences","tracks":[
                  {"id":"other","name":"文字","clips":[{"id":"second","name":"主标题","kind":"text","start":0,"duration":3}]},
                  {"id":"titles","name":"文字","clips":[{"id":"hero","name":"主标题","kind":"text","start":0,"duration":3}]}]}
                """);
        Path video = Files.writeString(root.resolve("v3.mp4"), "test");
        VideoTimeline.write(json, video, "v3.mp4", manifest, 90, 30, ProjectWorktreeService.fingerprint(root), false);
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, scenes);
        var request = clipRequest("film", "hero", 3000);
        var failure = assertThrows(ApiException.class, () -> service.validateDraftRequest("project", request));
        assertEquals("source_changed", failure.getCode());
        assertTrue(failure.getMessage().contains("完全相同"));
        verifyNoInteractions(agent);
    }

    @Test void liveClipUsesItsOwnDurationAndNamesInTheInstruction() throws Exception {
        var request = clipRequest("live", "hero", 5000);
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, versionThree());
        service.validateDraftRequest("project", request);
        var text = request.scope().promptBlock(service.versionSpec("project", 3), false);
        assertTrue(text.contains("「文字」轨的「主标题」"));
        assertTrue(text.contains("保留同期其他轨道"));
        assertFalse(text.contains("30 fps"));
        assertEquals(request.scope(), json.readValue(json.writeValueAsString(request.scope()), CreationScope.class));
        var malformed = clipRequest("live", "", 3000);
        assertThrows(ApiException.class, malformed::validateOutputMode);
    }

    private CreateRequest annotationsRequest(String id, String... items) throws Exception {
        var sb = new StringBuilder("{\"kind\":\"annotations\",\"baseVersion\":3,\"items\":[");
        for (int i = 0; i < items.length; i++) {
            if (i > 0) sb.append(',');
            sb.append("{\"instruction\":\"批注").append(i + 1).append("\",\"scope\":").append(items[i]).append('}');
        }
        var scope = json.readValue(sb.append("]}").toString(), CreationScope.class);
        return new CreateRequest("两处分别调整", null, null, 3L, null, id, null, null, null, null, null, null, null,
                "draft", ProjectWorktreeService.fingerprint(root), null, scope);
    }

    private static String filmClip(String clipId, String name, int endMs) {
        return filmClip("titles", "文字", clipId, name, endMs);
    }

    private static String filmClip(String trackId, String trackName, String clipId, String name, int endMs) {
        return "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":" + endMs + "},"
                + "\"clip\":{\"origin\":\"film\",\"trackId\":\"" + trackId + "\",\"trackName\":\"" + trackName + "\",\"clipId\":\"" + clipId + "\",\"clipName\":\"" + name + "\"}}";
    }

    @Test void annotationsCheckEveryFilmClipAgainstTheManifest() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var scenes = versionThree();
        var saved = new ProjectSceneVersion("project", 3, null, null, "", "", "v3.mp4", "task", null, Instant.now());
        when(scenes.findVersion("project", 3L)).thenReturn(Optional.of(saved));
        var manifest = json.readTree("""
                {"schemaVersion":2,"fps":30,"durationSeconds":3,"detail":"sequences","tracks":[
                  {"id":"titles","name":"文字","clips":[{"id":"hero","name":"主标题","kind":"text","start":0,"duration":2}]},
                  {"id":"bg","name":"背景","clips":[{"id":"sky","name":"天空","kind":"shape","start":2,"duration":1}]}]}
                """);
        Path video = Files.writeString(root.resolve("v3.mp4"), "test");
        VideoTimeline.write(json, video, "v3.mp4", manifest, 90, 30, ProjectWorktreeService.fingerprint(root), false);
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, scenes);
        // 清单里 sky 从 2 秒开始、长 1 秒：范围要写成 2000–3000，而不是 0–3000
        String sky = "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3000},"
                + "\"clip\":{\"origin\":\"film\",\"trackId\":\"bg\",\"trackName\":\"背景\",\"clipId\":\"sky\",\"clipName\":\"天空\"}}";
        // 两条 film 片段都在清单里：通过
        service.validateDraftRequest("project", annotationsRequest("ok", filmClip("hero", "主标题", 2000), sky));
        // 第二条把天空说成「文字」轨：清单对不上，整单拒绝
        var secondBad = annotationsRequest("bad", filmClip("hero", "主标题", 2000),
                filmClip("titles", "文字", "sky", "天空", 3000));
        assertEquals("source_changed", assertThrows(ApiException.class,
                () -> service.validateDraftRequest("project", secondBad)).getCode());
        // 工作稿变了：执行前复核拦下
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 2;");
        assertThrows(ApiException.class, () -> service.validateDraftRequest("project",
                annotationsRequest("stale", filmClip("hero", "主标题", 2000), sky)));
        verifyNoInteractions(agent);
    }

    @Test void annotationsBecomeOnePromptSectionListingEachScope() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var instruction = new AtomicReference<String>();
        when(agent.run(any(Path.class), any(), any(), isNull(), eq("project"), isNull(), eq("notes"), isNull())).thenAnswer(call -> {
            instruction.set(call.getArgument(1));
            Files.writeString(((Path) call.getArgument(0)).resolve("src/index.tsx"), "export const A = 2;");
            return new CreateAgentRunner.AgentOutcome("第 1 条：改了主标题颜色；第 2 条：换了 2–3 秒的背景", 3, true, true, true, "a", "b");
        });
        var liveClip = "{\"kind\":\"trackClip\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000},"
                + "\"clip\":{\"origin\":\"live\",\"trackId\":\"t1\",\"trackName\":\"文字\",\"clipId\":\"c1\",\"clipName\":\"主标题\"}}";
        var range = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":2000,\"endMs\":3000,\"liveDurationMs\":6000}}";
        var request = annotationsRequest("notes", liveClip, range);
        var result = service(agent, versionThree()).createDraft("project", request);
        assertEquals("edited", result.state());
        String text = instruction.get();
        assertTrue(text.contains("## 本轮修改范围（结构化参数，后端已校验）"), text);
        assertTrue(text.contains("多条批注（共 2 条"), text);
        assertTrue(text.contains("- 用户原话：批注1") && text.contains("- 用户原话：批注2"), text);
        assertTrue(text.contains("「文字」轨的「主标题」片段") && text.contains("2.000 秒 – 3.000 秒（2000–3000 毫秒"), text);
        assertTrue(text.indexOf("## 本轮修改范围") > text.indexOf("两处分别调整"), "段落跟在用户原话之后");
        assertTrue(text.contains("只改上述指定范围内的片段/画面"), text);
        assertTrue(text.contains("## 真实多轨与改稿范围"), text);
        assertEquals(request.scope(), json.readValue(json.writeValueAsString(request.scope()), CreationScope.class));
    }

    private CreateRequest regionAnnotationsRequest(String id, String previewImage, String... items) throws Exception {
        var request = annotationsRequest(id, items);
        return new CreateRequest(request.intent(), null, previewImage, request.baseVersion(), null, request.requestId(), null, null, null,
                null, null, null, null, "draft", request.sourceHash(), null, request.scope());
    }

    private static final String PNG = "data:image/png;base64,iVBORw0KGgo=";

    // 前端用同一份 JSON 断言从实际取帧到发送的结构化范围。
    @ParameterizedTest
    @ValueSource(strings = {"frame", "region", "annotations"})
    void beforeFirstRenderLiveCaptureReachesAgentAndAChangedWorktreeRejectsIt(String kind) throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, mock(ProjectSceneRepository.class));
        var fixture = json.readTree(getClass().getResource("/live-frame-scopes.json")).get(kind);
        var scope = json.treeToValue(fixture, CreationScope.class);
        var request = new CreateRequest("调整画面", null, PNG, 0L, null, kind, null, null, null, null, null,
                null, null, "draft", ProjectWorktreeService.fingerprint(root), null, scope);
        service.validateDraftRequest("project", request);
        assertEquals(fixture, json.readTree(json.writeValueAsString(scope)));
        when(agent.run(any(Path.class), any(), any(), eq(PNG), eq("project"), isNull(), eq(kind), isNull())).thenAnswer(call -> {
            String prompt = call.getArgument(1);
            assertTrue(prompt.contains("实时工作稿"), prompt);
            assertTrue(prompt.contains("0.500 秒"), prompt);
            if (!"frame".equals(kind)) assertTrue(prompt.contains("x 240、y 135、宽 480、高 270"), prompt);
            Files.writeString(((Path) call.getArgument(0)).resolve("src/index.tsx"), "export const A = 2;");
            return new CreateAgentRunner.AgentOutcome("调整画面", 3, true, true, true, "a", "b");
        });
        assertEquals("edited", service.createDraft("project", request).state());
        assertEquals("source_changed", assertThrows(ApiException.class,
                () -> service.validateDraftRequest("project", request)).getCode());
    }

    @Test void regionAnnotationsReachTheAgentWithTheCollageAndPromptMapping() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var instruction = new AtomicReference<String>();
        var image = new AtomicReference<String>();
        when(agent.run(any(Path.class), any(), any(), any(), eq("project"), isNull(), eq("regions"), isNull())).thenAnswer(call -> {
            instruction.set(call.getArgument(1));
            image.set(call.getArgument(3));
            Files.writeString(((Path) call.getArgument(0)).resolve("src/index.tsx"), "export const A = 2;");
            return new CreateAgentRunner.AgentOutcome("第 1 条：改了中间方块；第 2 条：换了 1 秒内的字幕颜色；第 3 条：调了左上角标题", 3, true, true, true, "a", "b");
        });
        String regionA = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}";
        String range = "{\"kind\":\"timeRange\",\"baseVersion\":3,\"timeRange\":{\"startMs\":0,\"endMs\":1000}}";
        String regionB = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}}";
        var request = regionAnnotationsRequest("regions", PNG, regionA, range, regionB);
        var service = service(agent, versionThree());
        // 受理前校验：区域按 v3 成片尺寸 / 片长逐项核对，拼图走图片校验
        service.validateDraftRequest("project", request);
        verifyNoInteractions(agent);
        assertEquals("edited", service.createDraft("project", request).state());
        assertEquals(PNG, image.get(), "拼图原样作为 previewImage 交给 Agent");
        String text = instruction.get();
        assertTrue(text.contains("## 本轮修改范围（结构化参数，后端已校验）"), text);
        assertTrue(text.contains("多条批注（共 3 条"), text);
        assertTrue(text.contains("参考图：随请求附带一张拼图"), text);
        assertTrue(text.contains("拼图共 2 格"), text);
        assertTrue(text.contains("编号与下方「第 n 条批注」的 n 完全一致"), text);
        assertTrue(text.contains("- 参考拼图编号：1\n") && text.contains("- 参考拼图编号：3\n"), text);
        assertFalse(text.contains("- 参考拼图编号：2\n"), "时间段批注不占格");
        assertTrue(text.contains("截帧时间：1.500 秒（约第 45 帧）；参考拼图里标注同样编号的那一格就是这一处的画面"), text);
        assertTrue(text.contains("画面区域：x 640、y 300、宽 420、高 260（视频像素，画面 1920×1080，左上角为原点）"), text);
        assertTrue(text.contains("只改上述指定范围内的片段/画面"), text);
        assertEquals(request.scope(), json.readValue(json.writeValueAsString(request.scope()), CreationScope.class));
    }

    @Test void regionAnnotationsRejectMissingOrInvalidCollageBeforeTheAgentRuns() throws Exception {
        Files.createDirectories(root.resolve("src"));
        Files.writeString(root.resolve("src/index.tsx"), "export const A = 1;");
        var agent = mock(CreateAgentRunner.class);
        var service = service(agent, versionThree());
        String regionA = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":640,\"y\":300,\"width\":420,\"height\":260}}";
        String regionB = "{\"kind\":\"region\",\"baseVersion\":3,\"atMs\":1500,\"frameWidth\":1920,\"frameHeight\":1080,"
                + "\"region\":{\"x\":100,\"y\":100,\"width\":300,\"height\":200}}";
        // 缺拼图：受理时拒绝
        var missing = regionAnnotationsRequest("no-image", null, regionA, regionB);
        assertEquals("validation_error", assertThrows(ApiException.class, () -> service.validateDraftRequest("project", missing)).getCode());
        // 拼图格式无效：受理时拒绝，不等 Agent 启动
        for (var bad : java.util.List.of("data:image/png;base64,AAAA", "data:image/png;base64,/9j/", "data:image/gif;base64,R0lG", "x")) {
            var invalid = regionAnnotationsRequest("bad-image", bad, regionA, regionB);
            assertEquals("validation_error", assertThrows(ApiException.class,
                    () -> service.validateDraftRequest("project", invalid)).getCode(), bad);
        }
        // 区域超出该版本画面：成片区域按成片尺寸核对
        var wrongSize = regionAnnotationsRequest("wrong-size", PNG, regionA.replace("1920", "1280").replace("1080", "720"),
                regionB.replace("1920", "1280").replace("1080", "720"));
        assertEquals("validation_error", assertThrows(ApiException.class, () -> service.validateDraftRequest("project", wrongSize)).getCode());
        verifyNoInteractions(agent);
    }
}
