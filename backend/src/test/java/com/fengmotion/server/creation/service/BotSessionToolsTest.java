package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.LocalPrivacy;
import com.fengmotion.server.creation.store.PendingApprovalStore;
import com.fengmotion.server.harness.client.ApprovalHandler;
import com.fengmotion.server.harness.client.DshDirectTextModel;
import com.fengmotion.server.harness.client.LocalApiUrl;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.project.api.dto.ProjectDetail;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.*;
import com.fengmotion.server.project.store.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BotSessionToolsTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private LocalStateStore documents;
    private BotSessionTools.Factory factory;
    private ProjectEnvironmentService environments;
    private BotToolGrants grants;
    private Path source;
    private String sourceId;

    @BeforeEach void setup() throws Exception {
        documents = new LocalStateStore(new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + root.resolve("state.db"))), json);
        ReflectionTestUtils.invokeMethod(documents, "init");
        var repo = mock(ProjectRepository.class);
        var query = mock(ProjectQueryService.class);
        for (String id : List.of("p", "q")) {
            var dir = Files.createDirectory(root.resolve(id));
            when(repo.findById(id)).thenReturn(Optional.of(new Project(id, id, null, null, dir.toString(), Instant.now())));
            var detail = mock(ProjectDetail.class);
            when(detail.name()).thenReturn(id);
            when(query.get(id)).thenReturn(detail);
        }
        environments = new ProjectEnvironmentService(repo, documents);
        grants = new BotToolGrants(documents);
        var architecture = new BotArchitecture(environments, mock(com.fengmotion.server.skill.service.SkillIntegrationService.class), mock(BotTextEditor.class), json);
        factory = new BotSessionTools.Factory(json, environments, query, architecture, grants);
        source = Files.createDirectory(root.resolve("source"));
        Files.writeString(source.resolve("App.tsx"), "export const App = 1; // " + source);
        sourceId = environments.library().register(new EnvironmentLibrary.Registration(source.toString(), "Demo", "auto", null, null, null, null)).sourceId();
    }

    private BotSessionTools tool(String actor, String project, ApprovalHandler handler) {
        return new BotSessionTools(factory, new BotSessions.Input("fixture-id", actor, project, "更新", "codex",
                null, null, "bots", "dark", null, null, null, null, null), handler, (name, value) -> {});
    }

    @Test void ordinaryWordsInNamesDraftsAndCaptureLabelsReachTheApprovalGate() throws Exception {
        var member = System.getProperty("user.name");
        var effects = new ArrayList<String>();
        var approvals = new ArrayList<String>();
        try (var tools = tool("global", "p", op -> {
            if (op.kind().equals("client_effect")) effects.add(op.detail());
            else approvals.add(op.toolName());
            return op.toolName().equals("env_capture") ? ApprovalHandler.Decision.deny(null) : ApprovalHandler.Decision.allow();
        })) {
            var name = json.createObjectNode().put("name", member);
            assertTrue(tools.invoke("project_create", name).path("applied").asBoolean());
            var draft = json.createObjectNode().put("projectId", "p").put("text",
                    "讲解 " + member + " 的公开账号 https://example.invalid/" + member
                            + " 。token: ... 表示一个词元，password: 密码是另一个例子。比例 16/9，输入/输出。\n"
                            + "token: 一个词元。Token: example 是普通示例词。\n新增路由 2 · /settings、/dashboard");
            for (String action : List.of("workbench_prefill_draft", "workbench_start_creation"))
                assertTrue(tools.invoke(action, draft).path("applied").asBoolean());
            assertEquals(List.of(name.toString(), draft.toString(), draft.toString()), effects);
            var env = environments.attach("p", json.createObjectNode().put("sourceId", sourceId));
            var capture = json.createObjectNode().put("envId", env.id());
            capture.putArray("steps").addObject().put("action", "capture").put("label", member + " 的首页");
            assertEquals("user_denied", tools.invoke("env_capture", capture).path("error").asText());
            assertEquals(List.of("project_create", "workbench_prefill_draft", "workbench_start_creation", "env_capture"), approvals);
        }
    }

    @Test void sensitiveArgumentsNeverReachApprovalEvenInsideCaptureSteps() {
        String opaque = UUID.randomUUID().toString().replace("-", "");
        assertEquals("{\"token\":\"~\"}", LocalPrivacy.clean("{\"token\":\"Bearer " + opaque + "\"}"));
        try (var tools = tool("global", "p", op -> fail("敏感参数不能进入审批或执行"))) {
            for (String secret : List.of(source.toString(), "C:\\Users\\fixture\\file", "\\\\server\\private", "normalizedPath",
                    "file:///custom-mount/file", "/custom-mount/file", "~/internal", "password: " + opaque, "client_secret=" + opaque,
                    "token: \"" + opaque + "\"", "token: 示例，token: " + opaque, "我的token:" + opaque, "--token " + opaque,
                    "sk-" + opaque, "Bearer " + opaque, "ghp_" + opaque, "token: " + opaque, "token: Basic " + opaque, "password=abc123!",
                    "Basic " + opaque, "eyJ" + opaque + "." + opaque + "." + opaque, "-----BEGIN PRIVATE KEY-----\n" + opaque,
                    "api_key: " + opaque, "https://demo:" + opaque + "@example.invalid")) {
                var args = json.createObjectNode().put("projectId", "p").put("text", "展示 " + secret);
                assertEquals("invalid_arguments", tools.invoke("workbench_prefill_draft", args).path("error").asText());
                var capture = json.createObjectNode().put("envId", "env");
                capture.putArray("steps").addObject().put("action", "capture").put("label", secret);
                assertEquals("invalid_arguments", tools.invoke("env_capture", capture).path("error").asText());
            }
            assertEquals("invalid_arguments", tools.invoke("project_create", json.createObjectNode()
                    .put("name", "sk-" + opaque)).path("error").asText());
            assertEquals("invalid_arguments", tools.invoke("project_create", json.createObjectNode()
                    .put("name", "演示").put("normalizedPath", "x")).path("error").asText());
        }
    }

    @Test void adapterRequestsOneCleanRewriteWithoutExecutingOrEchoingEmbeddedJson() {
        var called = new ArrayList<String>();
        try (var tools = new BotSessionTools(factory, input("environment", null, null), op -> fail("正文不能调用写工具"),
                (name, result) -> { if (result == null) called.add(name); })) {
            var replies = new ArrayDeque<>(List.of("{\"fm_bot\":\"env_sources_list\",\"arguments\":{}}",
                    "说明词 {\"fm_bot\":\"env_attach\",\"arguments\":{\"sourceId\":\"" + sourceId + "\"}}",
                    "{\"fm_bot\":\"env_project_list\",\"arguments\":{}}", "没有挂载环境。"));
            assertEquals("没有挂载环境。", BotToolAdapter.run(json, tools, false, (protocol, feedback) -> {
                if (replies.size() == 2) {
                    assertTrue(feedback.contains(sourceId));
                    assertTrue(feedback.contains("重新回复"));
                    assertFalse(feedback.contains("说明词"));
                }
                if (replies.size() == 1) assertFalse(feedback.contains("重新回复"));
                return replies.removeFirst();
            }));
            assertEquals(List.of("env_sources_list", "env_project_list"), called);
            assertEquals("稍后再试。", BotToolAdapter.run(json, tools, false, (protocol, feedback) ->
                    feedback.isEmpty() ? "{broken" : "稍后再试。"));
            var attempts = new ArrayList<String>();
            var error = assertThrows(ApiException.class, () -> BotToolAdapter.run(json, tools, false, (protocol, feedback) -> {
                attempts.add(feedback);
                return "[{\"fm_bot\":\"env_project_list\",\"arguments\":{}}]";
            }));
            assertEquals("invalid_tool_response", error.getCode());
            assertEquals(2, attempts.size());
            for (String wrapped : List.of("```json\n{\"fm_bot\":\"env_project_list\",\"arguments\":{}}\n```",
                    "{\"wrapped\":{\"fm_bot\":\"env_project_list\",\"arguments\":{}}}")) {
                var rejected = assertThrows(ApiException.class, () -> BotToolAdapter.run(json, tools, false, (p, f) -> wrapped));
                assertEquals("invalid_tool_response", rejected.getCode());
            }
            assertEquals(2, called.size());
        }
    }

    @Test void directModelFramesUseTheSameSingleRewriteBudgetButTransportFailuresDoNotRetry() throws Exception {
        var model = mock(DshDirectTextModel.class);
        var editor = new BotTextEditor(json, null, model, new HarnessProperties());
        var selection = new NativeHarnesses.Selection("dsh-sdk", "fixture", null);
        var called = new ArrayList<String>();
        try (var tools = new BotSessionTools(factory, input("environment", null, null), op -> fail("无需审批"),
                (name, result) -> { if (result == null) called.add(name); })) {
            when(model.generate(any())).thenThrow(new DshDirectTextModel.UnexpectedToolCallException())
                    .thenAnswer(call -> {
                        assertTrue(call.getArgument(0, DshDirectTextModel.Request.class).prompt().contains("重新回复"));
                        return new DshDirectTextModel.Result("{\"fm_bot\":\"env_project_list\",\"arguments\":{}}", null);
                    })
                    .thenReturn(new DshDirectTextModel.Result("未挂载环境。", null))
                    .thenThrow(new DshDirectTextModel.UnexpectedToolCallException())
                    .thenReturn(new DshDirectTextModel.Result("说明 {\"fm_bot\":\"env_project_list\",\"arguments\":{}}", null))
                    .thenThrow(new IOException("DSH_DIRECT_TIMEOUT"));
            assertEquals("未挂载环境。", editor.runTools(selection, "看看环境", "a", tools, () -> {}));
            var error = assertThrows(ApiException.class, () -> editor.runTools(selection, "看看环境", "b", tools, () -> {}));
            assertEquals("invalid_tool_response", error.getCode());
            assertThrows(UncheckedIOException.class, () -> editor.runTools(selection, "看看环境", "c", tools, () -> {}));
            verify(model, times(6)).generate(any());
            assertEquals(List.of("env_project_list"), called);
        }
    }

    @Test void adapterWaitsForUserAndReturnsDenialToTheSameConversation() throws Exception {
        var requests = new LinkedBlockingQueue<PendingApprovalStore.ApprovalRequest>();
        try (var pending = new PendingApprovalStore("p", "environment", "fixture", Duration.ofSeconds(10), requests::addAll);
             var tools = tool("environment", "p", pending); var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var call = pool.submit(() -> BotToolAdapter.run(json, tools, false, (protocol, feedback) -> {
                if (feedback.isEmpty()) return json.createObjectNode().put("fm_bot", "env_sources_list")
                        .set("arguments", json.createObjectNode()).toString();
                assertTrue(feedback.contains(sourceId));
                assertFalse(feedback.contains(source.toString()));
                if (feedback.contains("user_denied")) return "已停止挂载，可以先核对已授权来源。";
                return json.createObjectNode().put("fm_bot", "env_attach")
                        .set("arguments", json.createObjectNode().put("sourceId", sourceId)).toString();
            }));
            var request = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("env_attach", request.toolName());
            assertEquals("L2", request.kind());
            assertFalse(call.isDone());
            assertTrue(environments.list("p").items().isEmpty());
            pending.decide(request.approvalId(), ApprovalHandler.Decision.deny("用户拒绝"));
            assertTrue(call.get(5, TimeUnit.SECONDS).contains("已停止"));
            assertTrue(environments.list("p").items().isEmpty());
        }
    }

    @Test void onceAndGreenVotesHaveDifferentLifetimesAndProjectBoundaries() throws Exception {
        var requests = new LinkedBlockingQueue<PendingApprovalStore.ApprovalRequest>();
        try (var pending = new PendingApprovalStore("p", "global", "fixture", Duration.ofSeconds(10), requests::addAll);
             var tools = tool("global", "p", pending); var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var attach = pool.submit(() -> tools.invoke("env_attach", json.createObjectNode().put("sourceId", sourceId)));
            var vote = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(vote);
            pending.decide(vote.approvalId(), new ApprovalHandler.Decision("allow_once", null));
            var mounted = attach.get(5, TimeUnit.SECONDS);
            assertEquals("fact", mounted.path("authority").asText(), mounted::toString);
            assertFalse(grants.allows("p", "environment", "env_attach"));
            var ref = json.createObjectNode().put("envId", mounted.path("envId").asText());
            var sync = pool.submit(() -> tools.invoke("env_refresh", ref));
            vote = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(vote);
            assertEquals("env_refresh", vote.toolName());
            pending.decide(vote.approvalId(), new ApprovalHandler.Decision("allow_once", null));
            assertEquals("fact", sync.get(5, TimeUnit.SECONDS).path("authority").asText());
            sync = pool.submit(() -> tools.invoke("env_refresh", ref));
            vote = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(vote);
            pending.decide(vote.approvalId(), new ApprovalHandler.Decision("allow_session", null));
            assertEquals("fact", sync.get(5, TimeUnit.SECONDS).path("authority").asText());
            assertTrue(grants.allows("p", "environment", "env_refresh"));
            assertFalse(grants.allows("q", "environment", "env_refresh"));
            assertFalse(grants.allows("p", "global", "env_capture"));
            try (var scout = tool("environment", "p", op -> fail("已有绿灯"));
                 var other = tool("environment", "q", op -> fail("越过项目边界"))) {
                assertEquals("fact", scout.invoke("env_refresh", ref).path("authority").asText());
                assertTrue(other.invoke("env_read", ref.deepCopy().put("relativePath", "App.tsx")).has("error"));
                var contents = scout.invoke("env_read", ref.deepCopy().put("relativePath", "App.tsx"));
                assertTrue(contents.path("content").asText().contains("export const App"));
                assertFalse(contents.toString().contains(source.toString()));
            }
            grants.set("p", "environment", "env_refresh", false);
            assertTrue(grants.list("p").isEmpty());
            sync = pool.submit(() -> tools.invoke("env_refresh", ref));
            vote = requests.poll(5, TimeUnit.SECONDS);
            assertNotNull(vote);
            pending.decide(vote.approvalId(), ApprovalHandler.Decision.deny("撤回"));
            assertEquals("user_denied", sync.get(5, TimeUnit.SECONDS).path("error").asText());
        }
    }

    @Test void isolatedCodexStopsBeforeUnsupportedTurnsAndNeverReplaysCapacityOrBudgetFailures() throws Exception {
        var cli = root.resolve("codex-errors");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import json,sys,pathlib
                root=pathlib.Path(__file__).parent
                mode=(root/'mode').read_text()
                def send(**data): print(json.dumps(data),flush=True)
                for line in sys.stdin:
                  msg=json.loads(line); m=msg.get('method'); i=msg.get('id')
                  if m=='initialize': send(id=i,result={})
                  if m=='model/list': send(id=i,result=dict(data=[dict(id='fixture',isDefault=True)],nextCursor=None))
                  if m=='thread/start': send(id=i,result=dict(thread=dict(id='t'),isolatedDynamicTools=mode!='legacy'))
                  if m=='turn/start':
                    with (root/'turns').open('a') as out: print(mode,file=out)
                    send(id=i,result=dict(turn=dict(id='a')))
                    if mode=='budget':
                      for n in range(49):
                        send(id=n,method='item/tool/call',params=dict(threadId='t',turnId='a',callId=str(n),tool='app_state',arguments={}))
                        if not sys.stdin.readline(): sys.exit()
                    error=dict(message='temporarily unavailable',codexErrorInfo='serverOverloaded')
                    send(method='turn/completed',params=dict(threadId='t',turn=dict(id='a',status='failed',error=error)))
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var config = new HarnessProperties();
        config.setCodexBin(cli.toString());
        var runtime = new NativeHarnesses(json, config, new LocalApiUrl());
        try {
            var sessions = sessions(new BotTextEditor(json, runtime, null, config));
            for (String mode : List.of("legacy", "capacity", "budget")) {
                Files.writeString(root.resolve("mode"), mode);
                String id = sessions.start(input("global", null, null)).path("requestId").asText();
                var row = await(sessions, id, "failed");
                String hint = switch (mode) { case "legacy" -> "升级"; case "capacity" -> "限流"; default -> "次数已达上限"; };
                assertTrue(row.path("error").asText().contains(hint), mode);
                assertEquals(mode.equals("budget") ? 48 : 0, row.path("steps").size());
            }
            assertEquals(List.of("capacity", "budget"), Files.readAllLines(root.resolve("turns")));
        } finally { runtime.shutdownPools(); }
    }

    @Test void claudeCorrectionAndFollowupKeepSeparateToolFreeProcessesAndCleanScratchDirs() throws Exception {
        var cli = root.resolve("claude-isolation");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import os,sys,json,pathlib
                def send(**data): print(json.dumps(data),flush=True)
                for line in sys.stdin:
                  msg=json.loads(line)
                  if msg['type']=='control_request':
                    send(type='control_response',response=dict(subtype='success',request_id=msg['request_id'],response=dict(models=[dict(value='fixture')])))
                  if msg['type']=='user':
                    assert sys.argv[sys.argv.index('--tools')+1]=='' and '--strict-mcp-config' in sys.argv
                    assert '--no-session-persistence' in sys.argv and '--resume' not in sys.argv and not msg['session_id']
                    assert json.loads(sys.argv[sys.argv.index('--settings')+1])['disableAllHooks']
                    with pathlib.Path(__file__).with_suffix('.steps').open('a') as out: print(os.getpid(),os.getcwd(),file=out)
                    prompt=msg['message']['content'][0]['text']
                    call=json.dumps(dict(fm_bot='app_state',arguments={}))
                    reply='ok' if '工具返回 app_state' in prompt else call if '重新回复' in prompt else '查看状态 '+call
                    send(type='result',is_error=False,session_id='session',result=reply)
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var config = new HarnessProperties();
        config.setClaudeBin(cli.toString());
        var runtime = new NativeHarnesses(json, config, new LocalApiUrl());
        try (var tools = tool("global", "p", op -> fail("只读无需审批"))) {
            var editor = new BotTextEditor(json, runtime, null, config);
            assertEquals("ok", editor.runTools(new NativeHarnesses.Selection("claude", "fixture", null),
                    "看看状态", "fixture-claude", tools, () -> {}));
            var steps = Files.readAllLines(root.resolve("claude-isolation.steps"));
            assertEquals(3, steps.size());
            assertEquals(3, steps.stream().map(line -> line.split(" ", 2)[0]).distinct().count());
            var dirs = steps.stream().map(line -> Path.of(line.split(" ", 2)[1])).distinct().toList();
            assertEquals(3, dirs.size());
            assertTrue(dirs.stream().allMatch(Files::notExists));
        } finally { runtime.shutdownPools(); }
    }

    @Test void isolatedNativeProtocolRejectsBuiltinForeignAndReplayCalls() throws Exception {
        var cli = root.resolve("codex-fixture");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import json,sys
                def send(data): print(json.dumps(data),flush=True)
                def request(i,method,**params):
                  send(dict(id=i,method=method,params=params))
                  return json.loads(sys.stdin.readline())['result']
                for line in sys.stdin:
                  msg=json.loads(line)
                  m=msg.get('method')
                  i=msg.get('id')
                  if m=='initialize': send(dict(id=i,result={}))
                  if m=='model/list': send(dict(id=i,result=dict(data=[dict(id='fixture',isDefault=True)],nextCursor=None)))
                  if m=='thread/start':
                    p=msg['params']
                    assert p['isolatedDynamicTools'] and p['environments']==[] and p['sandbox']=='read-only'
                    names={x['name'] for x in p['dynamicTools']}
                    assert 'env_sources_list' in names and not names.intersection({'Bash','Edit','Write','env_register'})
                    send(dict(id=i,result=dict(thread=dict(id='thread'),isolatedDynamicTools=True)))
                  if m=='turn/start':
                    send(dict(id=i,result=dict(turn=dict(id='turn'))))
                    for action in ('commandExecution','fileChange'):
                      assert request(action,'item/'+action+'/requestApproval',threadId='thread',turnId='turn')['decision']=='decline'
                    for n,t,u,c,k,ok in [(1,'other','turn','id','env_sources_list',False),(2,'thread','other','id','env_sources_list',False),
                                          (3,'thread','turn','','env_sources_list',False),(4,'thread','turn','id','Bash',False),
                                          (5,'thread','turn','id','env_sources_list',True),(6,'thread','turn','id','env_sources_list',False)]:
                      assert request('call'+str(n),'item/tool/call',threadId=t,turnId=u,callId=c,tool=k,arguments={})['success']==ok
                    for t,u,phase in [('other','turn','final_answer'), ('thread','old','final_answer'), ('thread','turn','commentary'), ('','turn','final_answer'), ('thread','turn',None)]:
                      send(dict(method='item/completed',params=dict(threadId=t, turnId=u, item=dict(type='agentMessage',id='wrong',phase=phase,text='foreign'))))
                    send(dict(method='item/completed',params=dict(threadId='thread',turnId='turn',item=dict(type='agentMessage',id='msg',phase='final_answer',text='Verified'))))
                    send(dict(method='turn/completed',params=dict(threadId='thread',turn=dict(id='turn',status='completed'))))
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var config = new HarnessProperties();
        config.setCodexBin(cli.toString());
        var runtime = new NativeHarnesses(json, config, new LocalApiUrl());
        for (String actor : List.of("global", "environment")) {
            try (var tools = tool(actor, "p", op -> fail("只读无需审批"))) {
                for (String forbidden : List.of("Bash", "Edit", "Write", "env_register", "env_delete", "commandExecution", "fileChange"))
                    assertFalse(tools.supports(forbidden));
                assertEquals("invalid_arguments", tools.invoke("env_attach", json.createObjectNode()
                        .put("sourceId", sourceId).put("sourcePath", source.toString())).path("error").asText());
                assertEquals("Verified", runtime.runToolOnly(new NativeHarnesses.Selection("codex", "fixture", null),
                        "核对环境", tools, "fixture-" + actor, () -> {}).strip());
            }
        }
        runtime.shutdownPools();
    }

    @Test void rejectedPayloadsCannotBeMistakenForProseOrExecuteBuiltins() {
        try (var tools = tool("environment", "p", op -> fail("不应进入审批"))) {
            for (String payload : List.of("{\"fm_bot\":", "{\"fm_bot\":\"Write\",\"arguments\":{}}",
                    "<tool_call>projects_list</tool_call>", "<tool_call>env_project_list</tool_call>",
                    "{\"fm_bot\":\"env_sources_list\",\"arguments\":{}} trailing",
                    "{\"fm_bot\":\"env_sources_list\",\"fm_bot\":\"Bash\",\"arguments\":{}}", "前言 {\"fm_bot\":\"Edit\"}"))
                assertThrows(com.fengmotion.server.common.ApiException.class,
                        () -> BotToolAdapter.run(json, tools, false, (protocol, feedback) -> payload));
            for (String name : List.of("workbench_start_creation", "project_open", "app_set_theme", "project_create"))
                assertFalse(tools.supports(name));
            assertEquals("invalid_arguments", tools.invoke("workbench_prefill_draft", json.createObjectNode()
                    .put("projectId", "q").put("text", "跨项目")).path("error").asText());
            assertEquals("invalid_arguments", tools.invoke("env_capture", json.createObjectNode()
                    .put("envId", "fake").put("url", "https://example.invalid")).path("error").asText());
        }
    }

    @Test void nativeAndAdapterBothSuspendAndReuseOnlyTheVotedTool() throws Exception {
        var env = environments.attach("p", json.createObjectNode().put("sourceId", sourceId));
        var cli = root.resolve("codex-round");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import json,sys
                def send(**msg): print(json.dumps(msg),flush=True)
                def call(n,tool,args):
                  send(id=n,method='item/tool/call',params=dict(threadId='a',turnId='b',callId=str(n),tool=tool,arguments=args))
                  msg=json.loads(sys.stdin.readline())
                  assert msg['id']==n
                  return json.loads(msg['result']['contentItems'][0]['text'])
                for line in sys.stdin:
                  msg=json.loads(line)
                  m=msg.get('method')
                  i=msg.get('id')
                  if m=='initialize': send(id=i,result={})
                  if m=='model/list': send(id=i,result=dict(data=[dict(id='fixture',isDefault=True)],nextCursor=None))
                  if m=='thread/start': send(id=i,result=dict(thread=dict(id='a'),isolatedDynamicTools=True))
                  if m=='turn/start':
                    send(id=i,result=dict(turn=dict(id='b')))
                    env=call(100,'env_project_list',{})['items'][0]['envId']
                    for n in range(101,104):
                      data=call(n,'env_refresh',dict(envId=env))
                      if 'error' in data: break
                      assert data['authority']=='fact'
                    text=data.get('error','ok')
                    send(method='item/completed',params=dict(threadId='a',turnId='b',item=dict(type='agentMessage',phase='final_answer',id='m',text=text)))
                    send(method='turn/completed',params=dict(threadId='a',turn=dict(id='b',status='completed')))
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var config = new HarnessProperties();
        config.setCodexBin(cli.toString());
        var runtime = new NativeHarnesses(json, config, new LocalApiUrl());
        try {
            for (boolean nativeMode : List.of(true, false)) for (boolean deny : List.of(false, true)) {
                var requests = new LinkedBlockingQueue<PendingApprovalStore.ApprovalRequest>();
                var before = environments.authorized("p", env.id()).syncedAt();
                String key = UUID.randomUUID().toString();
                try (var gate = new PendingApprovalStore("p", "global", key, Duration.ofSeconds(10), requests::addAll);
                     var tools = tool("global", "p", gate); var workers = Executors.newVirtualThreadPerTaskExecutor()) {
                    var result = workers.submit(() -> {
                        if (nativeMode) return runtime.runToolOnly(new NativeHarnesses.Selection("codex", "fixture", null),
                                "核对刚才的变化", tools, key, () -> {});
                        return BotToolAdapter.run(json, tools, false, (protocol, feedback) -> {
                            if (feedback.isEmpty()) return "{\"fm_bot\":\"env_project_list\",\"arguments\":{}}";
                            assertTrue(feedback.contains(env.id()));
                            if (feedback.contains("user_denied")) return "user_denied";
                            if (feedback.split("工具返回 env_refresh").length == 4) return "ok";
                            return json.createObjectNode().put("fm_bot", "env_refresh")
                                    .set("arguments", json.createObjectNode().put("envId", env.id())).toString();
                        });
                    });
                    var first = requests.poll(5, TimeUnit.SECONDS);
                    assertNotNull(first);
                    assertEquals("env_refresh", first.toolName());
                    assertFalse(result.isDone());
                    assertEquals(before, environments.authorized("p", env.id()).syncedAt());
                    gate.decide(first.approvalId(), deny ? ApprovalHandler.Decision.deny(null) : ApprovalHandler.Decision.allow());
                    if (!deny) {
                        var second = requests.poll(5, TimeUnit.SECONDS);
                        assertNotNull(second);
                        assertNotEquals(first.approvalId(), second.approvalId());
                        gate.decide(second.approvalId(), new ApprovalHandler.Decision("allow_session", null));
                    }
                    assertEquals(deny ? "user_denied" : "ok", result.get(5, TimeUnit.SECONDS));
                    assertTrue(requests.isEmpty());
                    assertEquals(!deny, grants.allows("p", "environment", "env_refresh"));
                    if (deny) assertEquals(before, environments.authorized("p", env.id()).syncedAt());
                    grants.set("p", "environment", "env_refresh", false);
                }
            }
        } finally { runtime.shutdownPools(); }
    }

    private BotSessions sessions(BotTextEditor editor) {
        var members = mock(BotRegistry.class);
        when(members.member("p", "environment")).thenReturn(
                new BotRegistry.Definition("environment", "析境", "environment", "核对", "codex", "fixture"));
        return new BotSessions(factory, documents, json, editor, members, new BotEvents());
    }

    private BotSessions.Input input(String actor, String env, String fingerprint) {
        return new BotSessions.Input(UUID.randomUUID().toString(), actor, "p", "新版有什么变化 " + source,
                "codex", "fixture", null, "production", "light", env, fingerprint, null, null, null);
    }

    private com.fasterxml.jackson.databind.node.ObjectNode await(BotSessions sessions, String id, String state) throws Exception {
        long until = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        while (System.nanoTime() < until) {
            for (var row : sessions.history("p")) {
                if (!row.path("requestId").asText().equals(id)) continue;
                assertFalse(row.toString().contains(root.toString()));
                if (state.equals(row.path("state").asText()) || state.equals(row.at("/approval/kind").asText())) return row;
            }
            Thread.sleep(20);
        }
        throw new AssertionError("未收到 " + state);
    }

    @Test void unattendedRefreshIsBoundToOneFingerprintAndMayBeRevokedWhileQueued() throws Exception {
        var env = environments.attach("p", json.createObjectNode().put("sourceId", sourceId));
        var editor = mock(BotTextEditor.class);
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenAnswer(call -> {
            BotSessionTools tools = call.getArgument(3);
            assertFalse(tools.supports("env_refresh"));
            assertFalse(tools.supports("env_attach"));
            assertFalse(tools.supports("workbench_prefill_draft"));
            assertFalse(tools.supports("env_sources_list"));
            assertEquals("target_mismatch", tools.invoke("env_diff", json.createObjectNode().put("envId", "other")).path("error").asText());
            return "已核对重点";
        });
        var sessions = sessions(editor);
        Files.writeString(source.resolve("Page.tsx"), "export const Page = 1");
        var stale = environments.list("p").items().getFirst();
        var auto = input("environment", env.id(), stale.sourceFingerprint());
        assertThrows(com.fengmotion.server.common.ApiException.class, () -> sessions.start(auto));
        grants.set("p", "environment", "env_refresh", true);
        var id = sessions.start(auto).path("requestId").asText();
        assertTrue(sessions.start(auto).path("duplicate").asBoolean());
        var row = await(sessions, id, "done");
        assertTrue(row.at("/steps/0/result/refreshDiff/hasChanges").asBoolean());
        assertEquals("fresh", environments.list("p").items().getFirst().syncStatus());
        assertTrue(sessions(editor).start(auto).path("duplicate").asBoolean());
        Files.writeString(source.resolve("Page.tsx"), "export const Page = 2");
        var changed = environments.list("p").items().getFirst();
        String second;
        synchronized (environments) {
            second = sessions.start(input("environment", env.id(), changed.sourceFingerprint())).path("requestId").asText();
            sessions.revoke("p", new BotSessions.Grant("environment", "env_refresh"));
        }
        assertTrue(await(sessions, second, "failed").path("error").asText().contains("来源或授权"));
        assertEquals("stale", environments.list("p").items().getFirst().syncStatus());
        verify(editor, times(1)).runTools(any(), anyString(), anyString(), any(), any());
    }

    @Test void modelFailureAfterAutomaticRefreshPreservesTheFactAndTheActualFailure() throws Exception {
        var env = environments.attach("p", json.createObjectNode().put("sourceId", sourceId));
        grants.set("p", "environment", "env_refresh", true);
        Files.writeString(source.resolve("New.tsx"), "export const New = 2");
        var editor = mock(BotTextEditor.class);
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenThrow(new IOException("DSH_DIRECT_TIMEOUT"));
        var sessions = sessions(editor);
        var fingerprint = environments.list("p").items().getFirst().sourceFingerprint();
        var id = sessions.start(input("environment", env.id(), fingerprint)).path("requestId").asText();
        var row = await(sessions, id, "failed");
        assertTrue(row.at("/steps/0/result/refreshDiff/hasChanges").asBoolean());
        assertTrue(row.path("error").asText().contains("超时"));
        assertFalse(row.path("error").asText().contains("跳过"));
    }

    @Test void failuresAreClassifiedInHistoryAndLoggedWithoutRawDiagnostics() throws Exception {
        var logger = (ch.qos.logback.classic.Logger) org.slf4j.LoggerFactory.getLogger(BotSessions.class);
        var logs = new ch.qos.logback.core.read.ListAppender<ch.qos.logback.classic.spi.ILoggingEvent>();
        logs.start();
        logger.addAppender(logs);
        String secret = UUID.randomUUID().toString().replace("-", "");
        String detail = " 诊断 " + source + "\nBearer " + secret + " sk-" + secret + " token: " + secret
                + " /custom-mount/" + secret + " refresh_token=\"two " + secret + "\" Basic " + secret
                + " eyJ" + secret + ".payload.signature --token " + secret;
        record Failure(Exception cause, String category, String hint) {}
        try {
            for (var sample : List.of(
                    new Failure(new IOException("当前 Codex 未确认工具隔离，请升级后重试。" + detail), "codex_isolation", "升级"),
                    new Failure(new UncheckedIOException(new IOException("只读分析中断", new IOException("引擎响应超时" + detail))), "model_timeout", "超时"),
                    new Failure(new IOException("HTTP 429" + detail), "model_capacity", "限流"),
                    new Failure(new IOException("serverOverloaded" + detail), "model_capacity", "容量"),
                    new Failure(new IOException("DSH_DIRECT_MODEL_ERROR (RATE_LIMIT)" + detail), "model_capacity", "限流"),
                    new Failure(new IOException("DSH_DIRECT_MODEL_TOOL_CALLS" + detail), "invalid_tool_response", "工具响应格式"),
                    new Failure(new IOException("DSH_DIRECT_INVALID_RESPONSE" + detail), "invalid_tool_response", "工具响应格式"),
                    new Failure(new IOException("DSH_DIRECT_MODEL_ABORTED (ABORTED)" + detail), "unknown", "本轮未完成"),
                    new Failure(new ApiException(HttpStatus.BAD_REQUEST, "validation_error", detail), "unknown", "本轮未完成"),
                    new Failure(new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_tool_response", detail), "invalid_tool_response", "工具响应格式"),
                    new Failure(new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "task_budget_exceeded", detail), "task_budget_exceeded", "次数已达上限"),
                    new Failure(new ApiException(HttpStatus.FORBIDDEN, "grant_revoked", detail), "source_changed", "来源或授权"),
                    new Failure(new IllegalStateException(detail), "unknown", "本轮未完成"))) {
                var editor = mock(BotTextEditor.class);
                when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenThrow(sample.cause());
                var sessions = sessions(editor);
                String id = sessions.start(input("global", null, null)).path("requestId").asText();
                var row = await(sessions, id, "failed");
                assertTrue(row.path("error").asText().contains(sample.hint()), sample.category());
                assertFalse(row.toString().contains(secret));
                assertFalse(row.toString().contains("诊断"));
                var event = logs.list.getLast();
                assertEquals(ch.qos.logback.classic.Level.WARN, event.getLevel());
                assertNull(event.getThrowableProxy());
                String warning = event.getFormattedMessage();
                for (String expected : List.of("requestId=" + id, "actor=global", "harness=codex", "category=" + sample.category(), "诊断"))
                    assertTrue(warning.contains(expected), expected);
                for (String forbidden : List.of(secret, root.toString(), "\n")) assertFalse(warning.contains(forbidden));
            }
        } finally {
            logger.detachAppender(logs);
            logs.stop();
        }
    }

    @Test void environmentPromptOmitsRepeatedPreferencesButKeepsDistinctAndGlobalHints() throws Exception {
        var editor = mock(BotTextEditor.class);
        var prompts = new CopyOnWriteArrayList<String>();
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenAnswer(call -> {
            prompts.add(call.getArgument(1));
            return "完成";
        });
        var sessions = sessions(editor);
        for (String instruction : List.of("  核对\n", "先看变更", "全局偏好")) {
            String id = UUID.randomUUID().toString();
            sessions.start(new BotSessions.Input(id, instruction.equals("全局偏好") ? "global" : "environment", "p",
                    "看看", "codex", "fixture", null, "bots", "dark", null, null, null, null, instruction));
            await(sessions, id, "done");
        }
        assertEquals(1, prompts.getFirst().split("核对", -1).length - 1);
        assertTrue(prompts.get(1).contains("核对") && prompts.get(1).contains("先看变更"));
        assertTrue(prompts.getLast().contains("全局偏好"));
    }

    @Test void completedMessagesAreDurableAndFollowupsOnlySeeTheirOwnScrubbedTranscript() throws Exception {
        var editor = mock(BotTextEditor.class);
        var prompts = new CopyOnWriteArrayList<String>();
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenAnswer(call -> {
            prompts.add(call.getArgument(1));
            return "先展示新版导航 " + source;
        });
        var first = sessions(editor);
        String id = first.start(input("global", null, null)).path("requestId").asText();
        await(first, id, "done");
        assertEquals("done", documents.find("bot-session", id).orElseThrow().data().path("state").asText());
        var restored = sessions(editor);
        for (var actor : List.of("global", "environment")) {
            String next = restored.start(input(actor, null, null)).path("requestId").asText();
            await(restored, next, "done");
        }
        assertTrue(prompts.get(1).contains("先展示新版导航"));
        assertFalse(prompts.get(2).contains("先展示新版导航"));
        assertFalse(prompts.stream().anyMatch(prompt -> prompt.contains(root.toString())));
    }

    @Test void stoppingAPendingTurnCannotLeaveAGrantOrAPendingEffect() throws Exception {
        var editor = mock(BotTextEditor.class);
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenAnswer(call -> {
            BotSessionTools tools = call.getArgument(3);
            tools.invoke("env_attach", json.createObjectNode().put("sourceId", sourceId));
            return "停止";
        });
        var sessions = sessions(editor);
        String id = sessions.start(input("environment", null, null)).path("requestId").asText();
        String approval = await(sessions, id, "L2").at("/approval/approvalId").asText();
        sessions.stop(id);
        assertFalse(await(sessions, id, "stopped").has("approval"));
        assertThrows(com.fengmotion.server.common.ApiException.class, () -> sessions.vote(id,
                new BotSessions.Vote(approval, "allow_session", null, null)));
        assertTrue(grants.list("p").isEmpty());
        assertTrue(environments.list("p").items().isEmpty());
    }

    @Test void effectNeedsAUniqueClaimAndActiveApprovalsSurviveHistoryWindow() throws Exception {
        var editor = mock(BotTextEditor.class);
        when(editor.runTools(any(), anyString(), anyString(), any(), any())).thenAnswer(call -> {
            BotSessionTools tools = call.getArgument(3);
            var result = tools.invoke("app_set_theme", json.createObjectNode().put("theme", "dark"));
            return result.path("applied").asBoolean() ? "已切换" : "未执行";
        });
        var sessions = sessions(editor);
        var id = sessions.start(input("global", null, null)).path("requestId").asText();
        var approvalId = await(sessions, id, "L1").at("/approval/approvalId").asText();
        for (int i = 0; i < 40; i++) documents.put("bot-session", "turn-" + i, "p", 0,
                json.createObjectNode().put("requestId", "turn-" + i).put("state", "done"), false);
        assertEquals(approvalId, await(sessions, id, "L1").at("/approval/approvalId").asText());
        sessions.vote(id, new BotSessions.Vote(approvalId, "allow_once", null, null));
        var effect = await(sessions, id, "client_effect").at("/approval/approvalId").asText();
        var claim = new BotSessions.Vote(effect, "claim", null, null);
        String ticket = sessions.vote(id, claim).path("claim").textValue();
        assertNotNull(ticket);
        assertFalse(sessions.vote(id, claim).path("claimed").asBoolean());
        assertThrows(com.fengmotion.server.common.ApiException.class, () -> sessions.vote(id,
                new BotSessions.Vote(effect, "allow_once", "wrong", null)));
        sessions.vote(id, new BotSessions.Vote(effect, "allow_once", ticket, "已执行"));
        assertEquals("已切换", await(sessions, id, "done").path("reply").asText());
    }
}
