package com.fengmotion.server.creation.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.fengmotion.server.harness.client.CodexTurnTools;
import com.fengmotion.server.harness.client.DshSdkSession;
import com.fengmotion.server.harness.client.LocalApiUrl;
import com.fengmotion.server.harness.client.NativeHarnesses;
import com.fengmotion.server.harness.config.HarnessProperties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BotDispatchProtocolTest {
    @TempDir Path root;
    private final ObjectMapper json = new ObjectMapper();

    @Test void rejectsMissingAndForeignAuthorityBeforeInvokingOrRecording() {
        var tools = mock(CodexTurnTools.class);
        var listener = mock(DshSdkSession.Listener.class);
        var params = json.createObjectNode().put("threadId", "thread").put("turnId", "turn")
                .put("callId", "call").put("tool", "fm_bot_list");
        for (ObjectNode invalid : List.of(params.deepCopy().put("threadId", "foreign"),
                params.deepCopy().put("turnId", "stale"), params.deepCopy().put("namespace", "other"),
                params.deepCopy().put("callId", ""))) {
            assertFalse(CodexTurnTools.respond(tools, "thread", "turn", invalid, listener).get("success").asBoolean());
        }
        assertFalse(CodexTurnTools.respond(null, "thread", "turn", params, listener).get("success").asBoolean());
        verifyNoInteractions(tools, listener);
    }

    @Test void registersToolsAndHandlesStringRpcIdsWithoutLeakingArgumentsAcrossWarmTurns() throws Exception {
        Path cli = root.resolve("codex");
        Files.writeString(cli, """
                #!/usr/bin/env python3
                import sys,json
                def send(frame): print(json.dumps(frame),flush=True)
                n=0
                for line in sys.stdin:
                  f=json.loads(line)
                  m=f['method']
                  if m=='initialize': send({'id':f['id'],'result':{}})
                  if m=='model/list':
                    model={'id':'gpt-6.3-astra','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'medium'}]}
                    send({'id':f['id'],'result':{'data':[model],'nextCursor':None}})
                  if m=='thread/start':
                    assert len(f['params']['dynamicTools'])==5
                    send({'id':f['id'],'result':{'thread':{'id':'th'}}})
                  if m=='turn/start':
                    n+=1
                    tid='t'+str(n)
                    send({'id':f['id'],'result':{'turn':{'id':tid}}})
                    send({'method':'turn/started','params':{'threadId':'th','turn':{'id':'stale'}}})
                    def tool(name, args):
                      params={'threadId':'th','turnId':tid,'callId':name,'tool':'fm_bot_'+name,'arguments':args}
                      item={'id':name,'type':'dynamicToolCall','tool':params['tool'],'arguments':args}
                      send({'method':'item/started','params':{'threadId':'th','turnId':tid,'item':item}})
                      send({'id':'req-'+name,'method':'item/tool/call','params':params})
                      response=json.loads(sys.stdin.readline())
                      assert response['id']=='req-'+name and response['result']['success']==(n==1)
                      send({'method':'item/completed','params':{'threadId':'th','turnId':tid,'item':item}})
                      return json.loads(response['result']['contentItems'][0]['text'])
                    if n==1:
                      bot=tool('list',{})['bots'][0]
                      args=dict(key='once',botId=bot['botId'],capability=bot['capability'],text='private',maxChars=4)
                      task=tool('dispatch',args)
                      assert tool('cancel',dict(taskId=task['taskId']))['state']=='cancelled'
                    else:
                      assert tool('dispatch',args)['error']=='capability_unavailable'
                    send({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'msg','text':'ok'}}})
                    send({'method':'turn/completed','params':{'turn':{'id':tid,'status':'completed'}}})
                """);
        assertTrue(cli.toFile().setExecutable(true));
        var props = new HarnessProperties();
        props.setCodexBin(cli.toString());
        var harness = new NativeHarnesses(json, props, new LocalApiUrl());
        var selection = new NativeHarnesses.Selection("codex", "gpt-6.3-astra", "medium");
        try {
            String session;
            try (var bots = new BotTurn(root, "project", "session", "parent", new ArrayDeque<Runnable>()::add)) {
                var trace = new ArrayList<String>();
                var first = harness.runCreationSession(selection, root, "test", null, List.of(), recording(bots, trace),
                        Duration.ofSeconds(10), ignored -> {}, null, "parent");
                session = first.sessionId();
                assertEquals("ok", first.answer());
                assertEquals(3, trace.size());
                assertFalse(trace.toString().contains("private"));
                assertTrue(trace.getLast().contains("cancelled"));
            }
            var ordinary = mock(DshSdkSession.Listener.class);
            assertTrue(harness.runCreationSession(selection, root, "next", null, List.of(), ordinary,
                    Duration.ofSeconds(10), ignored -> {}, session, "next").resumed());
            verify(ordinary, never()).onToolCall(anyString(), anyString(), anyString());
            verify(ordinary, never()).onToolResult(anyString(), anyString(), anyBoolean());
        } finally {
            harness.shutdownPools();
        }
    }

    /** Opt in explicitly. Hold the real check in the queue so model latency cannot race its completion. */
    @Test @EnabledIfSystemProperty(named = "fengmotion.bot.codex.live", matches = "true")
    void realCodexCancelsQueuedTaskThenResumesWithFreshScope() throws Exception {
        var queue = new ArrayDeque<Runnable>();
        var trace = new ArrayList<String>();
        var props = new HarnessProperties();
        String session;
        try (var bots = new BotTurn(root, "project", "session", "first", queue::add)) {
            session = run(props, bots, trace,
                    "我想试试能不能撤回。请把「山风吹过一片茶园」交给字幕同事按六字上限检查，刚提交就取消，告诉我有没有取消成功。不要动文件。", null).sessionId();
            assertEquals(1, queue.size(), trace.toString());
            assertTrue(trace.stream().anyMatch(s -> s.startsWith("fm_bot_cancel") && s.contains("cancelled")), trace.toString());
            queue.remove().run();
            assertFalse(Files.exists(root.resolve(".fengmotion/bot-reports")));
        }
        trace.clear();
        try (var bots = new BotTurn(root, "project", "session", "second")) {
            assertTrue(run(props, bots, trace, "这次请让字幕同事重新查一下刚才那行，按六字上限，告诉我实际超了几个字。不要改稿。", session).resumed());
            assertTrue(trace.stream().anyMatch(s -> s.startsWith("fm_bot_result") && s.contains("delivered")), trace.toString());
        }
    }

    private DshSdkSession.Listener recording(BotTurn bots, List<String> trace) {
        var listener = mock(DshSdkSession.Listener.class);
        when(listener.codexTools()).thenReturn(bots);
        doAnswer(call -> trace.add(call.getArgument(1, String.class) + call.getArgument(2, String.class)))
                .when(listener).onToolCall(anyString(), anyString(), anyString());
        return listener;
    }

    private NativeHarnesses.RunResult run(HarnessProperties props, BotTurn bots, List<String> trace,
                                           String prompt, String session) throws Exception {
        var harness = new NativeHarnesses(json, props, new LocalApiUrl());
        try {
            return harness.runCreationSession(new NativeHarnesses.Selection("codex", "gpt-6.3-astra", "medium"),
                    root, prompt, null, List.of(), recording(bots, trace), Duration.ofSeconds(90), ignored -> {}, session, "parent");
        } finally {
            harness.shutdownPools();
        }
    }
}
