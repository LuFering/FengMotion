package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.harness.client.ActiveProcessRegistry;
import com.fengmotion.server.harness.client.DshSdkSession;
import com.fengmotion.server.harness.client.LocalApiUrl;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.*;
import com.fengmotion.server.project.store.*;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class BotCrewTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();
    private final BotRenderRepair renders = mock(BotRenderRepair.class);
    private final BotTextEditor editor = mock(BotTextEditor.class);
    private BotProjectTasks tasks;
    private BotRegistry registry;
    private ProjectEnvironmentService environments;
    private final com.fengmotion.server.skill.service.SkillIntegrationService skills = mock(com.fengmotion.server.skill.service.SkillIntegrationService.class);
    private CreateRequest request;
    private final com.fengmotion.server.creation.domain.CreationSessionAccess sessions =
            mock(com.fengmotion.server.creation.domain.CreationSessionAccess.class);
    private CountDownLatch probes = new CountDownLatch(0);

    @BeforeEach void setup() throws Exception {
        var projects = mock(ProjectRepository.class);
        when(projects.findById("p")).thenReturn(Optional.of(new Project("p", "Test", null, null, root.toString(), Instant.now())));
        var documents = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + root.resolve("test.db"))), json);
        ReflectionTestUtils.invokeMethod(documents, "init");
        var ops = new ProjectOperationLock();
        var films = mock(ProjectFilmRenderService.class);
        when(films.readMeta(any())).thenReturn(new RequirementChecks.Meta(30, 64, 64, 30));
        when(films.probeRenderable(any(), any(), anyLong(), anyLong())).thenAnswer(call -> {
            probes.countDown();
            assertTrue(probes.await(8, TimeUnit.SECONDS), "三名成员未同时进入试渲");
            Path frames = Files.createDirectories(call.<Path>getArgument(0).resolve(RenderCheck.OUT_DIR));
            javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(64, 64, 1), "png", frames.resolve("frame-00000.png").toFile());
            return List.of(0);
        });
        var events = new BotEvents();
        registry = new BotRegistry(documents, json, events, films, mock(BotHelpers.class));
        environments = new ProjectEnvironmentService(projects, documents);
        tasks = new BotProjectTasks(documents, projects, ops, new ProjectWorktreeService(projects, mock(ProjectSceneRepository.class), ops),
                new ProjectSourceSnapshots(), films, json, new BotCaptionReflow(json, editor), renders, events, editor, registry, sessions, new BotArchitecture(environments, skills, editor, json));
        request = json.readValue("""
                {"requestId":"parent","sessionId":"chat","userMessageId":"message","intent":"修复入口","baseVersion":0,
                 "harness":"codex","outputMode":"draft","botDispatch":true,"sourceHash":"files=0;sha256=empty"}
                """, CreateRequest.class);
    }

    private ObjectNode waitFor(String id) throws Exception {
        for (int i=0; i<500; i++) {
            var task = tasks.list("p").stream().filter(t -> id.equals(t.path("taskId").asText())).findFirst().orElseThrow();
            if (!List.of("running", "queued", "cancelling").contains(task.path("state").asText())) return task;
            Thread.sleep(20);
        }
        throw new AssertionError("task timeout");
    }

    @Test void frozenAtDispatchAndNonBlockingStatusAndSafeMerge() throws Exception {
        var release = new CountDownLatch(1);
        when(renders.prepare(any(), any())).thenAnswer(call -> {
            if (!release.await(10, TimeUnit.SECONDS)) throw new AssertionError();
            Path workspace = call.getArgument(0);
            Files.writeString(workspace.resolve("film.config.json"), "fixed");
            var result = json.createObjectNode().put("summary", "fixed");
            result.putArray("changedFiles").add("film.config.json");
            return result;
        });
        try (var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY)) {
            Files.writeString(root.resolve("film.config.json"), "parent");
            var args = json.readTree("""
                    {"key":"fix","botId":"review","capability":"render.repair.v1","input":{}}
                    """);
            var task = turn.invoke("fm_bot_dispatch", args);
            assertEquals(ProjectWorktreeService.fingerprint(root), task.path("sourceHash").asText());
            var id = task.path("taskId").asText();
            var ref = json.createObjectNode().put("taskId", id);
            assertTimeoutPreemptively(Duration.ofMillis(800), () -> { turn.invoke("fm_bot_status", ref); });
            Files.writeString(root.resolve("next.ts"), "later");
            release.countDown();
            var done = waitFor(id);
            assertEquals("delivered", done.path("state").asText(), done.toString());
            assertEquals(1, tasks.previews("p", id).size());
            assertFalse(done.has("previews"));
            assertFalse(done.has("patch") || done.has("snapshot") || done.has("input"));
            Files.writeString(root.resolve("film.config.json"), "different");
            var failure = assertThrows(ApiException.class, () -> tasks.apply("p", id, task.path("sourceHash").asText()));
            assertEquals("merge_conflict", failure.getCode());
            assertEquals("different", Files.readString(root.resolve("film.config.json")));
            Files.writeString(root.resolve("film.config.json"), "parent");
            var adopted = tasks.apply("p", id, task.path("sourceHash").asText());
            assertTrue(adopted.hasNonNull("checkpointId"));
            assertEquals("later", Files.readString(root.resolve("next.ts")));
            assertEquals("fixed", Files.readString(root.resolve("film.config.json")));
        } finally { release.countDown(); }
    }

    @Test void coldResumeRegistersToolsAndInterruptReachesTheProcessDuringReview() throws Exception {
        var cli = root.resolve("codex");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import sys,json,pathlib
                def send(data): print(json.dumps(data),flush=True)
                def call(action,args):
                  send(dict(id=action,method='item/tool/call',params=dict(threadId='existing',turnId='t',callId=action,tool='fm_bot_'+action,arguments=args)))
                  reply=json.loads(sys.stdin.readline())['result']
                  assert reply['success']
                  return json.loads(reply['contentItems'][0]['text'])
                for line in sys.stdin:
                  msg=json.loads(line)
                  method=msg.get('method')
                  if method=='initialize': send(dict(id=msg['id'],result={}))
                  if method=='model/list': send(dict(id=msg['id'],result=dict(data=[dict(id='fixture',isDefault=True)],nextCursor=None)))
                  if method=='thread/resume':
                    assert {'env_list','env_read','env_search','fm_bot_result'} <= {item['name'] for item in msg['params']['dynamicTools']}
                    send(dict(id=msg['id'],result=dict(thread=dict(id='existing'))))
                  if method=='turn/start':
                    send(dict(id=msg['id'],result=dict(turn=dict(id='t'))))
                    task=call('dispatch',dict(key='probe',botId='review',capability='render.repair.v1',input={}))
                    status=call('status',dict(taskId=task['taskId']))
                    assert status['state'] in ['queued','running']
                    pathlib.Path('ready').touch()
                  if method=='turn/interrupt':
                    assert msg['params']==dict(threadId='existing',turnId='t')
                    pathlib.Path('interrupted').touch()
                    send(dict(method='turn/completed',params=dict(turn=dict(status='interrupted',error=dict(message='stopped')))))
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var properties = new HarnessProperties();
        properties.setCodexBin(cli.toString());
        var harness = new NativeHarnesses(json, properties, new LocalApiUrl());
        var release = new CountDownLatch(1);
        when(renders.prepare(any(), any())).thenAnswer(call -> {
            release.await(15, TimeUnit.SECONDS);
            return json.createObjectNode();
        });
        Files.writeString(root.resolve("film.config.json"), "{}");
        try (var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY);
             var pool = java.util.concurrent.Executors.newVirtualThreadPerTaskExecutor()) {
            var listener = mock(DshSdkSession.Listener.class);
            when(listener.codexTools()).thenReturn(turn);
            var run = pool.submit(() -> harness.runCreationSession(new NativeHarnesses.Selection("codex", "fixture", null),
                    root, "test", null, List.of(), listener, Duration.ofSeconds(20), ignored -> {}, "existing", "crew-interrupt"));
            for (int n=0; n<500 && !Files.exists(root.resolve("ready")) && !run.isDone(); n++) Thread.sleep(20);
            assertTrue(Files.exists(root.resolve("ready")), "恢复工具或查询状态失败");
            var cancel = pool.submit(() -> ActiveProcessRegistry.cancel("crew-interrupt"));
            assertTimeoutPreemptively(Duration.ofSeconds(1), () -> {
                while (!Files.exists(root.resolve("interrupted"))) Thread.sleep(5);
            });
            assertTrue(cancel.get(5, TimeUnit.SECONDS));
            assertThrows(java.util.concurrent.ExecutionException.class, () -> run.get(10, TimeUnit.SECONDS));
        } finally {
            release.countDown();
            harness.shutdownPools();
        }
        // 取消请求返回后，后台任务仍需向临时 SQLite 写入最终状态再回收隔离库。
        var id = tasks.list("p").getFirst().path("taskId").asText();
        assertEquals("cancelled", waitFor(id).path("state").asText());
    }

    @Test void threeCrewTasksMergeWithoutLosingTheOtherDeliveries() throws Exception {
        probes = new CountDownLatch(3);
        var barrier = new CountDownLatch(2);
        when(editor.generate(any(), anyString(), anyString())).thenAnswer(call -> {
            barrier.countDown();
            if (!barrier.await(10, TimeUnit.SECONDS)) throw new AssertionError("未并行执行");
            return json.writeValueAsString(List.of("第一行\n第二行"));
        });
        when(renders.prepare(any(), any())).thenAnswer(call -> {
            barrier.countDown();
            if (!barrier.await(10, TimeUnit.SECONDS)) throw new AssertionError("未并行执行");
            Path workspace = call.getArgument(0);
            Files.writeString(workspace.resolve("film.config.json"), "fixed");
            var data = json.createObjectNode().put("summary", "fixed");
            data.putArray("changedFiles").add("film.config.json");
            return data;
        });
        Files.writeString(root.resolve("film.config.json"), "original");
        var scene = Files.createDirectories(root.resolve("src")).resolve("Scene.tsx");
        Files.writeString(scene, "const text = staticFile('captions/main.json'); const style = {whiteSpace: 'pre-line'}; const img = staticFile('images/hero.png')");
        Files.writeString(Files.createDirectories(root.resolve("public/captions")).resolve("main.json"),
                "[{\"startMs\":0,\"endMs\":900,\"text\":\"第一行第二行\"}]");
        var original = Files.createDirectories(root.resolve("public/uploads")).resolve("hero.png");
        javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(4, 4, 1), "png", original.toFile());
        ObjectNode payload = json.valueToTree(request);
        payload.put("intent", "请修复入口，字幕断行，用 uploads/hero.png 补回缺图并采用。");
        var command = json.convertValue(payload, CreateRequest.class);
        try (var turn = new BotTurn(root, "p", command, tasks, ResourceContextBuilder.ResourceContext.EMPTY)) {
            var refs = new java.util.ArrayList<ObjectNode>();
            for (var role : List.of("review", "subtitle", "visual")) {
                var args = json.createObjectNode().put("key", role).put("botId", role).put("capability", BotProjectTasks.capability(role));
                var input = args.putObject("input");
                if ("subtitle".equals(role)) input.put("maxChars", 3);
                if ("visual".equals(role)) input.put("replacement", "uploads/hero.png");
                var response = turn.invoke("fm_bot_dispatch", args);
                assertTrue(response.hasNonNull("taskId"), response.toString());
                refs.add(json.createObjectNode().put("taskId", response.get("taskId").asText()));
            }
            for (var ref : refs) {
                // 按主创实际使用的协议等候，不能假设另一条连接看到 SQLite 提交时内存投影已同步。
                var done = turn.invoke("fm_bot_status", ref);
                for (int n = 0; n < 500 && List.of("queued", "running").contains(done.path("state").asText()); n++) {
                    Thread.sleep(20);
                    done = turn.invoke("fm_bot_status", ref);
                }
                assertEquals("delivered", done.path("state").asText(), done.toString());
                assertEquals("delivered", turn.invoke("fm_bot_result", ref).path("state").asText());
                assertEquals("delivered", waitFor(ref.get("taskId").asText()).path("state").asText());
            }
            var blocked = turn.invoke("fm_bot_apply", refs.get(1));
            assertEquals("entry_repair_required", blocked.path("error").asText());
            assertEquals("original", Files.readString(root.resolve("film.config.json")));
            for (var ref : refs) {
                var row = turn.invoke("fm_bot_apply", ref);
                assertEquals("applied", row.path("state").asText(), row.toString());
            }
        }
        assertEquals("fixed", Files.readString(root.resolve("film.config.json")));
        assertTrue(Files.readString(scene).contains("captions/reflow-"));
        assertEquals(-1, Files.mismatch(original, root.resolve("public/images/hero.png")));
    }

    @Test void repairUsesTheSelectedPinAndProtectsTheOriginalCaption() throws Exception {
        Files.createDirectories(root.resolve("public/captions"));
        Files.writeString(root.resolve("index.tsx"), """
                staticFile('captions/a.json'); staticFile('captions/b.json'); const style = {whiteSpace: 'pre-line'}
                """);
        String original = "[{\"startMs\":0,\"endMs\":900,\"text\":\"清晨的山谷里微风吹过茶园采茶人已经出发了\"}]";
        Path second = root.resolve("public/captions/b.json");
        Files.writeString(root.resolve("public/captions/a.json"), original);
        Files.writeString(second, original);
        when(renders.prepare(any(), any())).thenReturn(json.createObjectNode().put("summary", "已检查"));
        when(editor.generate(any(), anyString(), anyString())).thenReturn(json.writeValueAsString(List.of("清晨的山谷里微风吹过茶园\n采茶人已经出发了")));
        var review = tasks.dispatch("p", new BotProjectTasks.Dispatch("check", "review", null, null, null, null, null, null, null, null));
        var report = waitFor(review.path("taskId").asText());
        int index = report.path("pins").size() - 1;
        assertEquals("captions/b.json", report.path("pins").path(index).path("track").asText());
        var selection = json.createObjectNode().put("reviewTaskId", report.get("taskId").asText()).put("pinIndex", index);
        var job = tasks.dispatch("p", new BotProjectTasks.Dispatch("fix", "subtitle", null, null, null, null, null, null, null, selection));
        var result = waitFor(job.get("taskId").asText());
        assertEquals("delivered", result.path("state").asText(), result.toString());
        assertEquals("captions/b.json", result.path("track").asText());
        Files.writeString(second, original.replace("清晨", "傍晚"));
        var conflict = assertThrows(ApiException.class, () -> tasks.apply("p", job.get("taskId").asText(), job.get("sourceHash").asText()));
        assertEquals("merge_conflict", conflict.getCode());
        assertEquals("public/captions/b.json", conflict.getDetails().get("file"));
        assertTrue(Files.readString(root.resolve("index.tsx")).contains("captions/b.json"));
        var stale = assertThrows(ApiException.class, () -> tasks.dispatch("p", new BotProjectTasks.Dispatch("late", "subtitle", null, null, null, null, null, null, null, selection)));
        assertEquals("source_changed", stale.getCode());
    }

    @Test void selectedFrameAndCaptionBindingFollowTheAdoptedRevision() {
        var row = json.createObjectNode().put("trackId", "sub").put("botId", "subtitle")
                .put("track", "captions/a.json").put("outputTrack", "captions/reflow-1.json");
        row.putObject("selection").put("atSeconds", 0.5);
        var meta = new RequirementChecks.Meta(30, 64, 64, 30);
        var result = json.createObjectNode();
        BotProjectTasks.selectSample(row, result, meta);
        assertEquals(500, result.path("sampleMs").asLong());
        assertTrue(ProjectFilmRenderService.probeFrames(meta, 500, result.path("sampleEndMs").asLong()).contains(15));
        registry.bind("p", new BotRegistry.Binding("sub", "subtitle", 14, "auto", "captions/a.json"));
        registry.followApplied("p", row);
        assertEquals("captions/reflow-1.json", registry.binding("p", "sub").track());
        registry.bind("p", new BotRegistry.Binding("sub", "subtitle", 16, "review", "captions/b.json"));
        registry.followApplied("p", row);
        assertEquals("captions/b.json", registry.binding("p", "sub").track());
    }

    @Test void captionPinsUseActualTimeCodesAndOnlyReferencedTracks() throws Exception {
        Files.createDirectories(root.resolve("public/captions"));
        Files.writeString(root.resolve("index.tsx"), "staticFile('captions/main.json')");
        Files.writeString(root.resolve("public/captions/main.json"), """
                [{"startMs":800,"endMs":1600,"text":"12345678901234567"},{"startMs":1800,"endMs":2000,"text":"ok"}]
                """);
        var report = json.createObjectNode();
        new BotCaptionReflow(json, null).review(root, report, 2);
        assertEquals(1, report.path("pins").size());
        assertEquals(0.8, report.path("pins").get(0).path("time").asDouble());
    }

    @Test void mentionedSubtitleFollowupKeepsBothPreferencesAndMessage() throws Exception {
        var member = new BotRegistry.Definition("subtitle", "小字", "subtitle", "保留标点", null, null);
        registry.sync(new BotRegistry.Profiles(List.of(member), List.of()));
        Files.writeString(root.resolve("index.tsx"),
                "staticFile('captions/main.json'); staticFile('captions/other.json'); const style = {whiteSpace: 'pre-line'};");
        var folder = Files.createDirectories(root.resolve("public/captions"));
        for (String name : List.of("main.json", "other.json"))
            Files.writeString(folder.resolve(name), """
                    [{"startMs":0,"endMs":900,"text":"第一行第二行"}]
                    """);
        when(editor.generate(any(), anyString(), anyString())).thenReturn(json.writeValueAsString(List.of("第一行\n第二行")));
        var selection = json.createObjectNode().put("sourceHash", ProjectWorktreeService.fingerprint(root));
        var queued = tasks.dispatch("p", new BotProjectTasks.Dispatch("ask", "subtitle", "title", 4, "短句优先",
                "codex", null, null, null, selection, "subtitle", "chat", "message", null));
        var waiting = waitFor(queued.path("taskId").asText());
        assertEquals("awaiting_info", waiting.path("state").asText(), waiting::toString);
        var next = tasks.dispatch("p", new BotProjectTasks.Dispatch("answer", "subtitle", null, null, null,
                "codex", null, waiting.path("taskId").asText(), "captions/main.json", null));
        var delivered = waitFor(next.path("taskId").asText());
        assertEquals("delivered", delivered.path("state").asText(), delivered::toString);
        assertEquals("message", delivered.path("userMessageId").asText());
        assertEquals("title", delivered.path("trackId").asText());
        assertEquals("subtitle", delivered.path("mentionedBotId").asText());
        verify(editor).generate(any(), argThat(prompt -> prompt.contains("保留标点") && prompt.contains("短句优先")), anyString());
    }

    @Test void sharedProfilesAndMentionsKeepTrackAndSessionIsolated() throws Exception {
        String id = "member-" + java.util.UUID.randomUUID();
        var writer = new BotRegistry.Definition(id, "品牌文案", "polish", "短句", "dsh-sdk", "writer", "high");
        var architect = new BotRegistry.Definition("architect", "析木", "architect", "核对依赖", "codex", "planner");
        registry.sync(new BotRegistry.Profiles(List.of(writer, architect), List.of()));
        assertEquals(writer, registry.member("other", id));
        assertEquals("planner", registry.roster("other").path("architect").path("model").asText());
        assertEquals(6, registry.roster("p").path("members").size());
        assertThrows(ApiException.class, () -> registry.bind("p", new BotRegistry.Binding("sub", "architect", 16, "review", null)));
        registry.bind("p", new BotRegistry.Binding("text", id, 16, "review", null));
        registry.bind("p", new BotRegistry.Binding("audio", "review", 16, "review", null));
        var selection = json.createObjectNode().put("clipId", "line-7").put("sourceHash", ProjectWorktreeService.fingerprint(root));
        selection.putObject("timeRange").put("startMs", 10).put("endMs", 230);
        var body = new BotProjectTasks.Dispatch("mention", id, "text", null, "原稿", "codex", null, null, null, selection,
                id, "chat", "message", null);
        when(editor.writeCopy(eq(writer), eq(new NativeHarnesses.Selection("dsh-sdk", "writer", "high")), eq("原稿"), anyString(), any(BotCopyContext.class), any()))
                .thenReturn(json.createObjectNode().put("copy", "短句"));
        var job = tasks.dispatch("p", body);
        verify(sessions).validate("p", "chat", "message");
        String taskId = job.path("taskId").asText();
        var result = waitFor(taskId);
        assertEquals("短句", result.path("copy").asText(), result::toString);
        assertEquals("message", result.path("userMessageId").asText());
        assertEquals("chat", result.path("sessionId").asText());
        assertEquals(id, result.path("mentionedBotId").asText());
        assertEquals("text", result.path("trackId").asText());
        assertEquals(selection, result.path("selection"));
        assertEquals(taskId, tasks.dispatch("p", body).path("taskId").asText());
        assertThrows(ApiException.class, () -> tasks.dispatch("p", new BotProjectTasks.Dispatch("bad", "polish", "text",
                null, "原稿", "codex", null, null, null, selection, id, "chat", "message", null)));
        assertThrows(ApiException.class, () -> registry.disconnect("p", new BotRegistry.Disconnect("audio", "review", List.of(taskId))));
        assertThrows(ApiException.class, () -> registry.disconnect("p", new BotRegistry.Disconnect("text", "review", List.of())));
        registry.disconnect("p", new BotRegistry.Disconnect("text", id, List.of(taskId), true));
        assertNotNull(registry.binding("p", "text"));
        var detached = registry.disconnect("p", new BotRegistry.Disconnect("text", id, List.of(taskId)));
        assertNull(registry.binding("p", "text"));
        assertNotNull(registry.binding("p", "audio"));
        assertEquals(taskId, detached.path("detached").path(0).asText());
        assertFalse(registry.roster("other").has("detached"));
        registry.bind("p", new BotRegistry.Binding("text", "review", 16, "review", null));
        assertEquals("review", registry.binding("p", "text").botId());
        registry.sync(new BotRegistry.Profiles(List.of(), List.of(id, "architect")));
        assertThrows(ApiException.class, () -> registry.member("p", id));
        assertEquals("析木", registry.member("other", "architect").name());
    }

    @Test void registeredEnginesCanDispatchACustomWriterUsingItsOwnModel() throws Exception {
        var roster = registry.define("p", new BotRegistry.Definition(null, "品牌文案", "polish", "短句", "dsh-sdk", "writer"));
        String member = roster.path("members").get(5).get("botId").asText();
        registry.bind("p", new BotRegistry.Binding("music", member, 16, "advisory", null));
        var writer = new NativeHarnesses.Selection("dsh-sdk", "writer", null);
        when(editor.writeCopy(any(), eq(writer), eq("原稿"), anyString(), any(BotCopyContext.class), any())).thenReturn(json.createObjectNode().put("copy", "成稿"));
        for (String engine : List.of("codex", "claude", "opencode", "dsh-sdk")) {
            ObjectNode payload = json.valueToTree(request);
            payload.remove("workflow");
            payload.put("harness", engine).put("requestId", "parent-" + engine);
            var command = json.treeToValue(payload, CreateRequest.class);
            command.validateOutputMode();
            try (var turn = new BotTurn(root, "p", command, tasks, ResourceContextBuilder.ResourceContext.EMPTY)) {
                var call = json.createObjectNode().put("fm_bot", "fm_bot_dispatch");
                call.putObject("arguments").put("botId", member).put("key", "copy").put("capability", "copy.polish.v1")
                        .putObject("input").put("text", "原稿");
                String answer = BotToolAdapter.run(json, turn, "codex".equals(engine), (instructions, feedback) ->
                        feedback.isEmpty() ? call.toString() : feedback);
                var response = json.readTree(answer.substring(answer.indexOf('{')));
                var done = waitFor(response.get("taskId").asText());
                assertEquals("reviewed", done.path("state").asText());
                assertEquals("成稿", done.path("copy").asText());
            }
        }
        verify(editor, times(4)).writeCopy(any(), eq(writer), eq("原稿"), anyString(), any(BotCopyContext.class), any());
    }

    @Test void onlyAWholeJsonEnvelopeInvokesAndTheTraceExcludesArguments() {
        var turn = mock(com.fengmotion.server.harness.client.CodexTurnTools.class);
        var events = mock(CreateAgentRunner.ActivitySink.class);
        when(turn.supports("fm_bot_status")).thenReturn(true);
        when(turn.invoke(eq("fm_bot_status"), any())).thenReturn(json.createObjectNode()
                .put("taskId", "id").put("state", "running").put("copy", "私有正文"));
        String fenced = "```json\n{\"fm_bot\":\"fm_bot_status\",\"arguments\":{\"taskId\":\"id\"}}\n```";
        for (String invalid : List.of("示例" + fenced, fenced + "尾部", fenced + fenced, fenced.replace("{}", "[]") + "!")) {
            assertEquals(invalid, BotToolAdapter.run(json, turn, false, (a, b) -> invalid, events));
        }
        verifyNoInteractions(events);
        assertEquals("结束", BotToolAdapter.run(json, turn, false, (a, b) -> b.isEmpty() ? fenced : "结束", events));
        verify(events).onToolCall(anyString(), eq("fm_bot_status"), eq("{\"taskId\":\"id\",\"state\":\"running\"}"));
        verify(events).onToolResult(anyString(), eq(false));
    }

    @Test void memberDiscoveryAndManualRetryAndChoiceValidation() throws Exception {
        var roster = registry.define("p", new BotRegistry.Definition(null, "入口核对", "review", "", null, null));
        String member = roster.path("members").get(5).path("botId").asText();
        registry.bind("p", new BotRegistry.Binding("track", member, 16, "review", null));
        assertThrows(ApiException.class, () -> registry.member("other", member));
        assertThrows(ApiException.class, () -> registry.bind("p", new BotRegistry.Binding("track", member, 16, "auto", null)));
        var question = json.createObjectNode().put("question", "选入口").put("field", "entry");
        question.putArray("choices").add("src/a.tsx").add("src/b.tsx");
        when(renders.prepare(any(), any())).thenReturn(question);
        var body = new BotProjectTasks.Dispatch("key", member, "track", null, null, null, null, null, null, null);
        var id = tasks.dispatch("p", body).path("taskId").asText();
        assertEquals(id, tasks.dispatch("p", body).path("taskId").asText());
        assertEquals("awaiting_info", waitFor(id).path("state").asText());
        assertThrows(ApiException.class, () -> tasks.dispatch("p", new BotProjectTasks.Dispatch("bad", member, null, null, null, null, null, id, "forged", null)));
        var answer = tasks.dispatch("p", new BotProjectTasks.Dispatch("ok", member, null, null, null, null, null, id, "src/a.tsx", null));
        assertEquals(id, waitFor(answer.path("taskId").asText()).path("previousTaskId").asText());
        var duplicate = assertThrows(ApiException.class, () -> tasks.dispatch("p",
                new BotProjectTasks.Dispatch("other", member, null, null, null, null, null, id, "src/b.tsx", null)));
        assertEquals("task_already_answered", duplicate.getCode());
        try (var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY)) {
            assertEquals("完成", BotToolAdapter.run(json, turn, false, (instructions, feedback) -> {
                if (feedback.isEmpty()) return "{\"fm_bot\":\"fm_bot_list\",\"arguments\":{}}";
                assertTrue(feedback.contains(member));
                return "完成";
            }));
        }
    }
    @Test void shortWaitReleasesTheTurnLockAndCancellationWakesIt() throws Exception {
        var entered = new CountDownLatch(1);
        var release = new CountDownLatch(1);
        when(renders.prepare(any(), any())).thenAnswer(call -> {
            entered.countDown();
            release.await(8, TimeUnit.SECONDS);
            return json.createObjectNode();
        });
        try (var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY)) {
            Files.writeString(root.resolve("film.config.json"), "{}");
            var input = json.readTree("""
                    {"key":"waiting","botId":"review","capability":"render.repair.v1","input":{}}
                    """);
            var task = turn.invoke("fm_bot_dispatch", input);
            assertTrue(entered.await(2, TimeUnit.SECONDS));
            var id = json.createObjectNode().put("taskId", task.get("taskId").textValue());
            assertEquals("invalid_arguments", turn.invoke("fm_bot_status", id.deepCopy().put("waitSeconds", 9)).path("error").asText());
            assertEquals("invalid_arguments", turn.invoke("fm_bot_result", id.deepCopy().put("waitSeconds", 2)).path("error").asText());
            var waiting = new java.util.concurrent.FutureTask<>(() -> turn.invoke("fm_bot_status", id.deepCopy().put("waitSeconds", 8)));
            Thread thread = Thread.startVirtualThread(waiting);
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (thread.getState() != Thread.State.TIMED_WAITING && System.nanoTime() < deadline)
                java.util.concurrent.locks.LockSupport.parkNanos(200_000);
            assertFalse(waiting.isDone());
            long start = System.nanoTime();
            turn.invoke("fm_bot_cancel", id);
            var stopped = waiting.get(100, TimeUnit.MILLISECONDS);
            long elapsed = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);
            assertTrue(elapsed < 100, "取消唤醒耗时 " + elapsed);
            assertTrue(List.of("cancelled", "cancelling").contains(stopped.path("state").asText()));
            assertFalse(stopped.has("input"));
            System.out.println("Bot 等待取消唤醒 ms=" + elapsed);
            for (int i = 0; i < 200 && !"cancelled".equals(tasks.list("p").getFirst().get("state").asText()); i++)
                java.util.concurrent.locks.LockSupport.parkNanos(5_000_000L);
            assertEquals("cancelled", tasks.list("p").getFirst().get("state").asText());
        } finally { release.countDown(); }
    }

    @Test void injectedCopyContextAndProgressAreBoundToTheFrozenProject() throws Exception {
        var dir = Files.createDirectories(root.resolve("public/uploads"));
        for (var name : List.of("brand.png", "logo.png", "detail.png"))
            javax.imageio.ImageIO.write(new java.awt.image.BufferedImage(24, 24, 1), "png", dir.resolve(name).toFile());
        Files.writeString(root.resolve("film.config.json"), """
                {"compositionId":"Main","width":1080,"height":1920,"fps":25,"durationInFrames":750,"token":"should-not-leak"}
                """);
        var resources = new ResourceContextBuilder.ResourceContext(true, "hidden", List.of(
                new ResourceContextBuilder.ResolvedResource("upload", "id", "品牌原图.png", "仅作参考", "public/uploads/logo.png", null, null)));
        var captured = org.mockito.ArgumentCaptor.forClass(BotCopyContext.class);
        when(editor.writeCopy(any(), any(), anyString(), anyString(), captured.capture(), any()))
                .thenReturn(json.createObjectNode().put("copy", "成稿").put("summary", "稿件已交付"));
        try (var turn = new BotTurn(root, "p", request, tasks, resources)) {
            var task = turn.invoke("fm_bot_dispatch", json.readTree("""
                    {"key":"brand","botId":"script","capability":"script.outline.v1","input":{"text":"介绍品牌"}}
                    """));
            var result = turn.invoke("fm_bot_result", json.createObjectNode().put("taskId", task.get("taskId").asText()).put("untilReady", true));
            assertEquals("成稿", result.path("copy").asText());
            var facts = captured.getValue().facts();
            assertEquals(3, facts.path("uploadCount").asInt());
            assertEquals(3, captured.getValue().images().size());
            assertTrue(facts.toString().contains("品牌原图.png"));
            assertFalse(facts.toString().contains("should-not-leak"));
            assertFalse(facts.toString().contains(root.toString()));
            assertEquals(25, facts.at("/draft/fps").asInt());
            assertEquals("codex", result.get("engine").textValue());
            assertTrue(result.hasNonNull("model"));
            assertTrue(result.get("elapsedMs").asLong() >= 0);
            assertEquals("稿件已交付", result.get("phase").asText());
            assertEquals(result.get("elapsedMs").asLong(), tasks.list("p").getFirst().get("elapsedMs").asLong());
        }
    }

    @Test void catalogAndPresetsPersistAndNeverReplaceAnExistingBinding() {
        registry.initializeMembers();
        var catalog = registry.global();
        assertEquals(7, catalog.path("members").size());
        assertEquals(catalog, registry.global());
        var custom = new BotRegistry.Definition("script", "导演", "script", "少用形容词", "codex", "editor");
        registry.sync(new BotRegistry.Profiles(List.of(custom), List.of(), catalog.get("revision").longValue(), null));
        assertThrows(ApiException.class, () -> registry.sync(new BotRegistry.Profiles(List.of(), List.of("script"), catalog.get("revision").longValue(), null)));
        assertEquals(custom, registry.member("other", "script"));
        var presets = registry.savePresets(registry.presets());
        assertEquals(presets, registry.presets());
        registry.bind("p", new BotRegistry.Binding("a", "script", 12, "review", null));
        var applied = registry.bindFree("p", List.of(new BotRegistry.Binding("a", "visual", 14, "review", null),
                new BotRegistry.Binding("b", "subtitle", 14, "review", null)));
        assertEquals(1, applied.path("assigned").asInt());
        assertEquals("script", registry.binding("p", "a").botId());
        assertEquals("subtitle", registry.binding("p", "b").botId());
    }

    @Test void approvedEnvironmentTasksAreFactsAndCannotRegisterPaths(@TempDir Path source) throws Exception {
        Files.writeString(source.resolve("App.tsx"), "export function Workspace() {}");
        var saved = environments.library().register(new com.fengmotion.server.project.service.EnvironmentLibrary.Registration(
                source.toString(), "Demo", "auto", null, null, null, null));
        registry.sync(new BotRegistry.Profiles(List.of(new BotRegistry.Definition("environment", "析境", "environment",
                "逐项引用", "codex", "small", "low")), List.of()));
        var input = json.createObjectNode().put("mode", "attach").put("sourceId", saved.sourceId());
        assertThrows(ApiException.class, () -> tasks.dispatch("p", environmentRequest("bad", input.deepCopy().put("sourcePath", source.toString()))));
        var attach = waitFor(tasks.dispatch("p", environmentRequest("mount", input)).path("taskId").asText());
        assertEquals("reviewed", attach.path("state").asText(), attach::toString);
        assertEquals(1, attach.path("componentCount").asInt());
        assertEquals(saved.sourceId(), attach.at("/upstreamInput/sourceId").asText());
        Files.writeString(source.resolve("New.tsx"), "export const NewView = 1");
        var refresh = waitFor(tasks.dispatch("p", environmentRequest("sync", json.createObjectNode().put("mode", "refresh"))).path("taskId").asText());
        assertEquals("fact", refresh.path("authority").asText(), refresh::toString);
        assertEquals("NewView", refresh.at("/refreshDiff/addedComponents/samples/0").asText());
        assertFalse(refresh.toString().contains(source.toString()));
        var manifest = json.createObjectNode().put("envId", refresh.path("envId").asText())
                .put("relativePath", refresh.path("manifestPath").asText());
        assertTrue(tasks.environmentTools("p").invoke("env_read", manifest).path("content").asText().contains("New.tsx"));
        var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY);
        var args = json.createObjectNode().put("key", "unsafe").put("botId", "environment").put("capability", "env.scout.v1");
        args.set("input", input);
        assertTrue(turn.invoke("fm_bot_dispatch", args).has("error"));
        turn.close();
    }

    private BotProjectTasks.Dispatch environmentRequest(String key, com.fasterxml.jackson.databind.node.ObjectNode input) {
        return new BotProjectTasks.Dispatch(key, "environment", null, null, "同步环境", null, null, null, null,
                null, null, null, null, null, input);
    }

    @Test void scoutSharesOriginalsWithParentAndKeepsAdviceOutOfFacts(@TempDir Path source) throws Exception {
        Files.writeString(source.resolve("App.tsx"), "export function Workspace() {}");
        var env = environments.inject("p", new ProjectEnvironmentService.InjectRequest(source.toString(), null,
                "product-ui", null, null, null, null));
        registry.sync(new BotRegistry.Profiles(List.of(new BotRegistry.Definition("environment", "析境", "environment",
                "逐项引用", "codex", "small", "low")), List.of()));
        assertEquals("env.scout.v1", registry.roster("p").at("/environment/capability").asText());
        assertThrows(ApiException.class, () -> registry.bind("p", new BotRegistry.Binding("text", "environment", 16, "review", null)));
        var turn = new BotTurn(root, "p", request, tasks, ResourceContextBuilder.ResourceContext.EMPTY);
        var list = turn.invoke("fm_bot_list", json.createObjectNode());
        assertTrue(list.toString().contains("env.scout.v1"));
        var args = json.createObjectNode().put("key", "scout").put("botId", "environment").put("capability", "env.scout.v1");
        args.putObject("input").put("envId", env.id()).put("mode", "index");
        var dispatched = turn.invoke("fm_bot_dispatch", args);
        var ref = json.createObjectNode().put("taskId", dispatched.path("taskId").asText()).put("untilReady", true);
        var result = turn.invoke("fm_bot_result", ref);
        assertEquals("reviewed", result.path("state").asText(), result::toString);
        assertEquals("fact", result.path("authority").asText());
        assertEquals(request.intent(), result.at("/upstreamInput/requirement").asText());
        assertEquals(2, result.path("downstreamArtifacts").size());
        assertTrue(result.path("evidence").toString().contains("App.tsx#L1"));
        assertEquals("small", result.path("model").asText());
        assertEquals("low", result.path("reasoningEffort").asText());
        assertFalse(result.toString().contains(source.toString()));
        assertEquals("result_required", turn.invoke("fm_bot_apply", json.createObjectNode().set("taskId", ref.get("taskId"))).path("error").asText());
        Files.writeString(source.resolve("missed.tsx"), "first\nexport const MissingView = 1");
        assertFalse(environments.facts("p", env.id()).toString().contains("MissingView"));
        var query = json.createObjectNode().put("envId", env.id());
        assertTrue(turn.invoke("env_list", query).toString().contains("missed.tsx"));
        var hit = turn.invoke("env_search", query.deepCopy().put("query", "MissingView")).at("/hits/0");
        assertEquals("missed.tsx", hit.path("relativePath").asText());
        var read = turn.invoke("env_read", query.deepCopy().put("relativePath", "missed.tsx").put("startLine", hit.path("line").asInt()));
        assertTrue(read.path("content").asText().startsWith("export const MissingView"));
        turn.close();
        assertEquals("turn_closed", turn.invoke("env_list", query).path("error").asText());

        when(editor.generate(eq(new NativeHarnesses.Selection("codex", "small", "low")), anyString(), anyString()))
                .thenReturn("{\"tool\":\"env_search\",\"arguments\":{\"query\":\"MissingView\"}}", "建议用空镜 " + source);
        var selection = json.createObjectNode().put("sourceHash", ProjectWorktreeService.fingerprint(root));
        var body = new BotProjectTasks.Dispatch("explicit", "environment", null, null, "推荐分镜", "codex", "parent",
                null, null, selection, "environment", "chat", "message", "medium");
        var advice = waitFor(tasks.dispatch("p", body).path("taskId").asText());
        assertEquals("advisory", advice.path("authority").asText());
        assertTrue(advice.path("copy").asText().contains("建议用空镜"));
        assertFalse(advice.toString().contains(source.toString()));
        assertTrue(advice.path("evidence").toString().contains("missed.tsx#L2"));
        assertEquals(advice.path("taskId"), tasks.dispatch("p", body).path("taskId"));
        assertEquals(2, tasks.list("p").size());
        for (String name : List.of("environment-in-use.md", env.manifestPath(), "environment/" + env.id() + "/files/env-fact-index.json"))
            assertFalse(Files.readString(root.resolve(name)).contains("建议用空镜"));
    }

    @Test void legacyReceiptsExposeProvenanceWithoutPrivateState() {
        for (String bot : List.of("script", "polish", "review", "subtitle", "visual", "architect", "environment")) {
            var row = json.createObjectNode().put("role", bot).put("state", "reviewed").put("sourceHash", "original");
            row.putObject("input").put("text", "请检查 " + root);
            BotReceipt.attach(row);
            assertTrue(row.path("upstreamInput").isObject());
            assertFalse(row.path("upstreamInput").toString().contains(root.toString()));
            assertTrue(row.path("evidence").isArray());
            assertTrue(row.path("downstreamArtifacts").isArray());
            assertEquals(List.of("script", "polish").contains(bot) ? "advisory" : "fact", row.path("authority").asText());
        }
        var patch = json.createObjectNode().put("role", "subtitle").put("state", "delivered");
        patch.putArray("changedFiles").add("captions/demo.json");
        BotReceipt.attach(patch);
        assertEquals("candidate_patch", patch.path("authority").asText());
        assertEquals("captions/demo.json", patch.at("/downstreamArtifacts/0").asText());
    }
}
