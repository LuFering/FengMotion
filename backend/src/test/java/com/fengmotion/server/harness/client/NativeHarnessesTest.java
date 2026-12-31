package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessDescriptor;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

class NativeHarnessesTest {
    @TempDir Path dir;
    static Path pythonHarness(Path dir, String id, String script) throws java.io.IOException {
        Path exe = dir.resolve(id);
        Files.writeString(exe, "#!/usr/bin/env python3\n" + script);
        assertTrue(exe.toFile().setExecutable(true));
        return exe;
    }

    NativeHarnesses adapter(String id, String script) throws Exception {
        Path exe = pythonHarness(dir, id, script);
        HarnessProperties p = new HarnessProperties();
        if (id.equals("codex")) p.setCodexBin(exe.toString()); else p.setClaudeBin(exe.toString());
        return new NativeHarnesses(new ObjectMapper(), p, new LocalApiUrl());
    }
    @Test void codexDiscoversPagesAndRoutesModelAndImages() throws Exception {
        var harness = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list':
  a={'id':'a','displayName':'Local A','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'medium'}]}
  b={'id':'b','displayName':'Local B','serviceTiers':[{'id':'priority'}]}
  print(json.dumps({'id':f['id'],'result':{'data':[b if p.get('cursor') else a],'nextCursor':None if p.get('cursor') else 'next'}}),flush=True)
 if m=='thread/start':
  assert p['model']=='b' and p['sandbox']=='workspace-write'
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'test'}}}),flush=True)
 if m=='turn/start':
  assert p['serviceTierForTurn']==('priority' if p['input'][0]['text']=='fast' else 'default')
  assert len(p['input'])==2 and p['input'][1]['type']=='image'
  assert 'sandboxPolicy' not in p
  print(json.dumps({'method':'item/agentMessage/delta','params':{'delta':'ok'}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','text':'ok'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""");
        var p = harness.probe("codex");
        assertEquals(HarnessDescriptor.Status.AVAILABLE, p.descriptor().status());
        assertEquals(List.of("a", "b"), p.models().stream().map(m -> m.id()).toList());
        assertThrows(IllegalArgumentException.class, () -> harness.validate(new NativeHarnesses.Selection("codex", "missing", null)));
        var progress = new StringBuilder();
        assertEquals(List.of("standard","fast"), p.models().get(1).executionModes());
        assertThrows(IllegalArgumentException.class, () -> harness.validate(new NativeHarnesses.Selection("codex","a",null,"fast")));
        assertThrows(IllegalArgumentException.class, () -> harness.validate(new NativeHarnesses.Selection("codex","b",null,"ultracode")));
        harness.run(new NativeHarnesses.Selection("codex", "b", null, "fast"), dir, "fast",
            List.of(new DshSdkSession.InlineImage("abcd", "image/png")), new Listener(new StringBuilder()), Duration.ofSeconds(5), process -> {});
        String reply = harness.run(new NativeHarnesses.Selection("codex", "b", null, "standard"), dir, "hello",
            List.of(new DshSdkSession.InlineImage("abcd", "image/png")), new Listener(progress), Duration.ofSeconds(5), process -> {});
        assertEquals("ok", reply); assertEquals("ok", progress.toString());
    }
    @Test void creationUsesFullAccessSandboxNegotiatesExperimentalApiHandlesImageViewAndApprovals() throws Exception {
        var harness = adapter("codex", """
import sys,json,os
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize':
  assert p.get('capabilities',{}).get('experimentalApi') is True
  print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'high'}]}],'nextCursor':None}}),flush=True)
 if m=='thread/start':
  assert p['sandbox']=='danger-full-access' and p['approvalPolicy']=='never'
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'creation'}}}),flush=True)
 if m=='turn/start':
  assert p['model']=='a' and p['effort']=='high' and p['summary']=='auto'
  policy=p['sandboxPolicy']
  assert policy['type']=='dangerFullAccess'
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'turn-1'}}}),flush=True)
  print(json.dumps({'method':'item/started','params':{'item':{'type':'imageView','id':'img1','path':'styles/diorama.png'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'imageView','id':'img1','path':'styles/diorama.png','status':'completed'}}}),flush=True)
  print(json.dumps({'id':77,'method':'item/commandExecution/requestApproval','params':{'command':'node render.mjs'}}),flush=True)
  resp=json.loads(sys.stdin.readline())
  assert resp['id']==77 and resp['result']['decision']=='accept'
  print(json.dumps({'method':'item/agentMessage/delta','params':{'delta':'正在处理画面。'}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'progress','phase':'commentary','text':'正在处理画面。'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'render ready'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""");
        var progress = new StringBuilder();
        var tools = new ArrayList<String>();
        var diagnostics = new ArrayList<String>();
        var listener = new Listener(progress) {
            @Override public void onToolCall(String id, String n, String a) { tools.add(n + ":" + a); }
            @Override public void onDiagnostic(String kind, String detail) { diagnostics.add(kind + ":" + detail); }
        };
        try {
            assertEquals("render ready", harness.runCreation(new NativeHarnesses.Selection("codex", "a", "high"), dir,
                    "make a film", List.of(), listener, Duration.ofSeconds(5), process -> {}));
            assertEquals("正在处理画面。", progress.toString(), "阶段说明仍保留在过程流，最终回复不再重放全文");
            assertTrue(tools.contains("imageView:styles/diorama.png"), "Codex imageView 审图事件应透传到工具流");
        } finally {
            harness.shutdownPools();
        }
    }

    @Test void payloadTooLargeStopsAtFirstRetry() throws Exception {
        var harness = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method')
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'high'}]}],'nextCursor':None}}),flush=True)
 if m=='thread/start': print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-diag'}}}),flush=True)
 if m=='turn/start':
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'turn-diag'}}}),flush=True)
  print(json.dumps({'method':'error','params':{'threadId':'thr-diag','turnId':'turn-diag','willRetry':True,'error':{'message':'reconnecting','additionalDetails':'413 Payload Too Large'}}}),flush=True)
""");
        try {
            var error = assertThrows(java.io.IOException.class, () -> harness.runCreation(
                    new NativeHarnesses.Selection("codex", "a", "high"), dir, "test", List.of(),
                    new Listener(new StringBuilder()), Duration.ofSeconds(5), process -> {}));
            assertEquals("payload_too_large", error.getMessage());
        } finally {
            harness.shutdownPools();
        }
    }

    @Test void codexForwardsWillRetryTerminalErrorAndContextCompaction() throws Exception {
        var harness = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method')
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True,'supportedReasoningEfforts':[{'reasoningEffort':'high'}]}],'nextCursor':None}}),flush=True)
 if m=='thread/start': print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-diag'}}}),flush=True)
 if m=='turn/start':
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'turn-diag'}}}),flush=True)
  print(json.dumps({'method':'error','params':{'threadId':'thr-diag','turnId':'turn-diag','willRetry':True,'error':{'message':'upstream lost','additionalDetails':'stream disconnected (1/5)'}}}),flush=True)
  print(json.dumps({'method':'error','params':{'threadId':'thr-diag','turnId':'turn-diag','willRetry':False,'error':{'message':'quota exceeded'}}}),flush=True)
  print(json.dumps({'method':'item/started','params':{'threadId':'thr-diag','item':{'type':'contextCompaction','id':'cmp-1'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':'thr-diag','item':{'type':'contextCompaction','id':'cmp-1'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':'thr-diag','item':{'type':'agentMessage','id':'m1','phase':'final_answer','text':'ok'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':'thr-diag','turn':{'id':'turn-diag','status':'completed'}}}),flush=True)
""");
        var diags = new ArrayList<String>();
        var listener = new Listener(new StringBuilder()) {
            @Override public void onDiagnostic(String kind, String detail) { diags.add(kind + ":" + detail); }
        };
        try {
            assertEquals("ok", harness.runCreation(new NativeHarnesses.Selection("codex", "a", "high"), dir,
                    "test", List.of(), listener, Duration.ofSeconds(5), process -> {}));
            assertTrue(diags.contains("retry:stream disconnected (1/5)"), "willRetry=true 应优先取 additionalDetails 并透传为 retry：" + diags);
            assertTrue(diags.contains("interrupted:quota exceeded"), "willRetry=false 不应误报为 retry，而应记为 interrupted：" + diags);
            assertTrue(diags.stream().anyMatch(d -> d.equals("compaction:正在自动压缩整理上下文…")), "item/started contextCompaction 应透传：" + diags);
            assertTrue(diags.stream().anyMatch(d -> d.equals("compaction:上下文已自动压缩整理，继续当前任务。")), "item/completed contextCompaction 应透传：" + diags);
        } finally {
            harness.shutdownPools();
        }
    }

    @Test void codexTracksTurnIdForInterruptAndInjectsBundledFfmpeg() throws Exception {
        Path fakeFfmpegDir = Files.createDirectories(dir.resolve("bundled-ffmpeg"));
        Path fakeFfmpeg = fakeFfmpegDir.resolve("ffmpeg");
        Files.writeString(fakeFfmpeg, "#!/bin/sh\nexit 0\n");
        assertTrue(fakeFfmpeg.toFile().setExecutable(true));
        Path exe = dir.resolve("codex-int");
        Files.writeString(exe, "#!/usr/bin/env python3\n" + """
import sys,json,os
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start':
  assert os.environ.get('FFMPEG','').endswith('bundled-ffmpeg/ffmpeg')
  assert 'LD_LIBRARY_PATH' not in os.environ
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-int'}}}),flush=True)
 if m=='turn/start':
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'turn-xyz'}}}),flush=True)
  print(json.dumps({'method':'turn/started','params':{'turn':{'id':'turn-xyz'}}}),flush=True)
 if m=='turn/interrupt':
  assert p.get('threadId')=='thr-int' and p.get('turnId')=='turn-xyz', f'bad interrupt params: {p}'
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'interrupted','error':{'message':'interrupted-with-turnId'}}}}),flush=True)
""");
        assertTrue(exe.toFile().setExecutable(true));
        HarnessProperties hp = new HarnessProperties();
        hp.setCodexBin(exe.toString());
        var codex = new NativeHarnesses(new ObjectMapper(), hp, new LocalApiUrl(), fakeFfmpeg.toString());
        var exec = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            var future = exec.submit(() -> codex.runCreationSession(
                    new NativeHarnesses.Selection("codex", "a", null), dir,
                    "long task", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, null, "req-cx-int"));
            long deadline = System.currentTimeMillis() + 3000;
            while (!ActiveProcessRegistry.isRegistered("req-cx-int") && System.currentTimeMillis() < deadline) {
                Thread.sleep(20);
            }
            Thread.sleep(120);
            assertTrue(ActiveProcessRegistry.cancel("req-cx-int", 500L));
            var ex = assertThrows(java.util.concurrent.ExecutionException.class, () -> future.get(3, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(ex.getCause() instanceof java.io.IOException);
            assertTrue(ex.getCause().getMessage().contains("interrupted-with-turnId"), "turn/interrupt 必须携带 turnId 并由 Codex 协议中断");
        } finally {
            exec.shutdownNow();
            codex.shutdownPools();
        }
    }

    @Test void codexFiltersSubagentThreadNotificationsAndTurnCompletedWithoutDeadlockingSubagentApprovals() throws Exception {
        var codex = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start':
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-main'}}}),flush=True)
 if m=='turn/start':
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'turn-main'}}}),flush=True)
  print(json.dumps({'method':'turn/started','params':{'threadId':'thr-main','turn':{'id':'turn-main'}}}),flush=True)
  # 子代理在独立子线程上发思考、命令审批、文本与 turn/completed
  print(json.dumps({'method':'item/reasoning/summaryTextDelta','params':{'threadId':'thr-sub-1','turnId':'turn-sub-1','delta':'subagent-thinking'}}),flush=True)
  print(json.dumps({'id':88,'method':'item/commandExecution/requestApproval','params':{'threadId':'thr-sub-1','command':'ls'}}),flush=True)
  resp=json.loads(sys.stdin.readline())
  assert resp['id']==88 and resp['result']['decision']=='decline'
  print(json.dumps({'method':'item/agentMessage/delta','params':{'threadId':'thr-sub-1','turnId':'turn-sub-1','delta':'已将这个结果告知父代理'}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':'thr-sub-1','turnId':'turn-sub-1','item':{'type':'agentMessage','id':'sub-msg','phase':'final_answer','text':'已将这个结果告知父代理'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':'thr-sub-1','turn':{'id':'turn-sub-1','status':'completed'}}}),flush=True)
  # 主代理随后完成真正回复
  print(json.dumps({'method':'item/reasoning/summaryTextDelta','params':{'threadId':'thr-main','turnId':'turn-main','delta':'main-thinking'}}),flush=True)
  print(json.dumps({'method':'item/agentMessage/delta','params':{'threadId':'thr-main','turnId':'turn-main','delta':'主代理最终回复'}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':'thr-main','turnId':'turn-main','item':{'type':'agentMessage','id':'main-msg','phase':'final_answer','text':'主代理最终回复'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':'thr-main','turn':{'id':'turn-main','status':'completed'}}}),flush=True)
""");
        var text = new StringBuilder();
        var thinking = new StringBuilder();
        var listener = new Listener(text) {
            @Override public void onThinkingDelta(String t) { thinking.append(t); }
        };
        try {
            var res = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                    "start", null, List.of(), listener, Duration.ofSeconds(5), p -> {}, null);
            assertEquals("主代理最终回复", res.answer());
            assertFalse(text.toString().contains("父代理"), "子代理文本不得混入主对话流");
            assertEquals("main-thinking", thinking.toString(), "子代理思考不得混入主思考流");
        } finally {
            codex.shutdownPools();
        }
    }
    @Test void claudeUsesItsOwnCatalogAndSelectedModel() throws Exception {
        var harness = adapter("claude", """
import sys,json
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'custom-sonnet','supportedEffortLevels':['medium']} ]}}}),flush=True)
 if f.get('type')=='user':
  assert '--model' in sys.argv and sys.argv[sys.argv.index('--model')+1]=='sonnet'
  assert '--effort' in sys.argv and sys.argv[sys.argv.index('--effort')+1]=='medium'
  print(json.dumps({'type':'assistant','message':{'content':[{'type':'text','text':'answer'}]}}),flush=True)
  print(json.dumps({'type':'result','is_error':False,'result':'answer'}),flush=True)
""");
        assertEquals("custom-sonnet", harness.probe("claude").models().getFirst().label());
        assertThrows(IllegalArgumentException.class, () -> harness.validate(new NativeHarnesses.Selection("claude", "sonnet", "ultra")));
        assertEquals("answer", harness.run(new NativeHarnesses.Selection("claude", "sonnet", "medium"), dir,
            "hello", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}));
    }
    @Test void disabledDiscoveryDoesNotLaunchInstalledBinaries() {
        HarnessProperties properties = new HarnessProperties();
        properties.setEnabled(false);
        var nativeHarnesses = new NativeHarnesses(new ObjectMapper(), properties, new LocalApiUrl());
        assertEquals(HarnessDescriptor.Status.UNAVAILABLE, nativeHarnesses.probe("codex").descriptor().status());
        assertTrue(nativeHarnesses.probe("claude").models().isEmpty());
    }

    @Test void missingBinaryAndSlowProbeStayUnavailable() throws Exception {
        HarnessProperties p = new HarnessProperties();
        p.setCodexBin(dir.resolve("missing-binary").toString());
        var missing = new NativeHarnesses(new ObjectMapper(), p, new LocalApiUrl()).probe("codex");
        assertEquals(HarnessDescriptor.Status.UNAVAILABLE, missing.descriptor().status());
        assertTrue(missing.models().isEmpty());
        Path exe = dir.resolve("slow");
        Files.writeString(exe, "#!/bin/sh\nsleep 30\n");
        assertTrue(exe.toFile().setExecutable(true));
        p.setCodexBin(exe.toString()); p.setProbeTimeoutMs(500);
        long start = System.nanoTime();
        var slow = new NativeHarnesses(new ObjectMapper(), p, new LocalApiUrl()).probe("codex");
        assertEquals(HarnessDescriptor.Status.UNAVAILABLE, slow.descriptor().status());
        assertTrue(Duration.ofNanos(System.nanoTime() - start).toSeconds() < 6, "Probe must actually time out");
    }

    @Test void codexAndClaudeResumeExistingSessionsAndFallbackCleanly() throws Exception {
        var codex = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/resume':
  if p.get('threadId')=='thr-ok':
   print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-ok'}}}),flush=True)
  else:
   print(json.dumps({'id':f['id'],'error':{'code':-32000,'message':'thread not found'}}),flush=True)
 if m=='thread/start':
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-fresh'}}}),flush=True)
 if m=='turn/start':
  txt=p['input'][0]['text']
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'echo:'+txt}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""");
        var resumed = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                "继续", "完整回退上下文", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "thr-ok");
        assertTrue(resumed.resumed());
        assertEquals("thr-ok", resumed.sessionId());
        assertEquals("echo:继续", resumed.answer());

        var lazyFallbackCalls = new java.util.concurrent.atomic.AtomicInteger();
        var lazyResumed = codex.runCreationSessionLazy(new NativeHarnesses.Selection("codex", "a", null), dir,
                "再继续", () -> { lazyFallbackCalls.incrementAndGet(); return "不应触发回退检索"; },
                List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "thr-ok", null);
        assertTrue(lazyResumed.resumed());
        assertEquals("echo:再继续", lazyResumed.answer());
        assertEquals(0, lazyFallbackCalls.get(), "原生 resume 成功时不得触发昂贵的回退上下文/检索构造");

        var fallback = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                "继续", "完整回退上下文", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "thr-missing");
        assertFalse(fallback.resumed());
        assertEquals("thr-fresh", fallback.sessionId());
        assertEquals("echo:完整回退上下文", fallback.answer());

        var claude = adapter("claude", """
import sys,json
has_resume='--resume' in sys.argv
res_id=sys.argv[sys.argv.index('--resume')+1] if has_resume else ''
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'sonnet','supportedEffortLevels':['medium']}]}}}),flush=True)
 if f.get('type')=='user':
  txt=f['message']['content'][0]['text']
  if has_resume and res_id=='cl-bad':
   print(json.dumps({'type':'result','is_error':True,'result':'No conversation found with session ID: cl-bad'}),flush=True)
   break
  if has_resume and res_id=='cl-midturn':
   print(json.dumps({'type':'result','is_error':True,'result':'API Error: 529 overloaded after 80 minutes'}),flush=True)
   break
  sid=res_id if has_resume else 'cl-new-1'
  print(json.dumps({'type':'assistant','session_id':sid,'message':{'content':[{'type':'text','text':'cl:'+txt}]}}),flush=True)
  print(json.dumps({'type':'result','session_id':sid,'is_error':False,'result':'cl:'+txt}),flush=True)
""");
        var clResumed = claude.runCreationSession(new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                "继续", "回退上下文", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "cl-ok");
        assertTrue(clResumed.resumed());
        assertEquals("cl-ok", clResumed.sessionId());
        assertEquals("cl:继续", clResumed.answer());

        var clFallback = claude.runCreationSession(new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                "继续", "回退上下文", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "cl-bad");
        assertFalse(clFallback.resumed());
        assertEquals("cl-new-1", clFallback.sessionId());
        assertEquals("cl:回退上下文", clFallback.answer());

        // 轮内失败（不是会话不存在）：如实报错，绝不带着首轮完整包装开新会话把整轮重做一遍
        var midTurn = assertThrows(java.io.IOException.class, () -> claude.runCreationSession(
                new NativeHarnesses.Selection("claude", "sonnet", null), dir, "继续", "回退上下文", List.of(),
                new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "cl-midturn"));
        assertTrue(midTurn.getMessage().contains("529"));
        codex.shutdownPools();
    }

    @Test void codexReusesWarmChannelAndCapturesStructuredUserQuestions() throws Exception {
        var codex = adapter("codex", """
import sys,json
init_count=0
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize':
  init_count+=1
  print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start':
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-warm'}}}),flush=True)
 if m=='turn/start':
  txt=p['input'][0]['text']
  if txt=='ask':
   print(json.dumps({'id':99,'method':'item/tool/requestUserInput','params':{'questions':[{'id':'style','label':'选画风','type':'radio','options':['霓虹','水墨']}]}}),flush=True)
  else:
   print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'warm:'+str(init_count)+':'+txt}}}),flush=True)
   print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
 if f.get('id')==99 and 'result' in f:
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""");
        try {
            var r1 = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                    "round1", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, null);
            assertEquals("thr-warm", r1.sessionId());
            assertEquals("warm:1:round1", r1.answer());

            // 第二轮命中热进程池，不再重新 initialize/thread/resume
            var tools = new ArrayList<String>();
            var listener = new Listener(new StringBuilder()) {
                @Override public void onToolCall(String id, String n, String a) { tools.add(n + ":" + a); }
            };
            var r2 = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                    "ask", null, List.of(), listener, Duration.ofSeconds(5), p -> {}, "thr-warm");
            assertTrue(r2.resumed());
            assertTrue(tools.stream().anyMatch(t -> t.startsWith("AskUserQuestion:") && t.contains("选画风")));
            assertFalse(r2.answer().isBlank());
        } finally {
            codex.shutdownPools();
        }
    }

    @Test void claudeCreationUsesBypassPermissionsAllowsToolsReusesWarmProcessAndInterrupts() throws Exception {
        var claude = adapter("claude", """
import sys,json,time
assert '--permission-mode' in sys.argv
mode=sys.argv[sys.argv.index('--permission-mode')+1]
turn=0
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  sub=f.get('request',{}).get('subtype')
  if sub=='initialize':
   print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'sonnet','supportedEffortLevels':['medium']}]}}}),flush=True)
  elif sub=='interrupt':
   print(json.dumps({'type':'result','session_id':'cl-warm-1','is_error':True,'result':'interrupted'}),flush=True)
 if f.get('type')=='user':
  assert mode=='bypassPermissions', f'unexpected creation mode: {mode}'
  turn+=1
  txt=f['message']['content'][0]['text']
  if txt=='round1':
   # 发起工具权限请求，验证创作模式回复 allow 且附带 updatedInput
   print(json.dumps({'type':'control_request','request_id':'perm-1','request':{'subtype':'can_use_tool','tool_name':'Bash','input':{'command':'echo hi'}}}),flush=True)
   resp=json.loads(sys.stdin.readline())
   assert resp['type']=='control_response'
   body=resp['response']['response']
   assert body['behavior']=='allow'
   assert body['updatedInput']['command']=='echo hi'
   print(json.dumps({'type':'assistant','session_id':'cl-warm-1','message':{'content':[{'type':'text','text':'ok:'+str(turn)}]}}),flush=True)
   print(json.dumps({'type':'result','session_id':'cl-warm-1','is_error':False,'result':'ok:'+str(turn)}),flush=True)
  elif txt=='round2':
   print(json.dumps({'type':'assistant','session_id':'cl-warm-1','message':{'content':[{'type':'text','text':'warm:'+str(turn)}]}}),flush=True)
   print(json.dumps({'type':'result','session_id':'cl-warm-1','is_error':False,'result':'warm:'+str(turn)}),flush=True)
  elif txt=='hang':
   # 等待 interrupt control_request
   pass
""");
        try {
            var r1 = claude.runCreationSession(new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                    "round1", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, null, "req-cl-1");
            assertEquals("cl-warm-1", r1.sessionId());
            assertEquals("ok:1", r1.answer());

            // 第二轮命中 Claude 热进程池（同一子进程内 turn 递增为 2，不再重新 spawn）
            var r2 = claude.runCreationSession(new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                    "round2", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, "cl-warm-1", "req-cl-2");
            assertTrue(r2.resumed());
            assertEquals("warm:2", r2.answer());

            // 第三轮测试 ActiveProcessRegistry 发送 Claude 协议级 interrupt 立刻打断
            var exec = java.util.concurrent.Executors.newSingleThreadExecutor();
            try {
                var future = exec.submit(() -> claude.runCreationSession(
                        new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                        "hang", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, "cl-warm-1", "req-cl-hang"));
                long deadline = System.currentTimeMillis() + 3000;
                while (!ActiveProcessRegistry.isRegistered("req-cl-hang") && System.currentTimeMillis() < deadline) {
                    Thread.sleep(20);
                }
                assertTrue(ActiveProcessRegistry.cancel("req-cl-hang", 300L));
                var ex = assertThrows(java.util.concurrent.ExecutionException.class, () -> future.get(3, java.util.concurrent.TimeUnit.SECONDS));
                assertTrue(ex.getCause() instanceof java.io.IOException);
            } finally {
                exec.shutdownNow();
            }
        } finally {
            claude.shutdownPools();
        }
    }

    @Test void planModeEnforcesReadOnlyPermissionsForClaudeAndCodex() throws Exception {
        var claude = adapter("claude", """
import sys,json
mode=sys.argv[sys.argv.index('--permission-mode')+1]
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'sonnet','supportedEffortLevels':['medium']}]}}}),flush=True)
 if f.get('type')=='user':
  assert mode=='plan', f'expected plan mode, got {mode}'
  # 模拟模型在 Plan 模式里越权请求 Bash，后端必须回复 deny
  print(json.dumps({'type':'control_request','request_id':'p-1','request':{'subtype':'can_use_tool','tool_name':'Bash','input':{'command':'rm -rf x'}}}),flush=True)
  resp=json.loads(sys.stdin.readline())
  assert resp['response']['response']['behavior']=='deny'
  print(json.dumps({'type':'assistant','session_id':'cl-plan-1','message':{'content':[{'type':'text','text':'plan-ok'}]}}),flush=True)
  print(json.dumps({'type':'result','session_id':'cl-plan-1','is_error':False,'result':'plan-ok'}),flush=True)
""");
        var codex = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start':
  assert p['sandbox']=='read-only', f"expected read-only, got {p.get('sandbox')}"
  print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-plan-1'}}}),flush=True)
 if m=='turn/start':
  assert p['sandboxPolicy']['type']=='readOnly'
  assert p['collaborationMode']['mode']=='plan'
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'codex-plan-ok'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""");
        try {
            var clRes = claude.runCreationSessionLazy(new NativeHarnesses.Selection("claude", "sonnet", null), dir,
                    "只回答问题", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, null, null, true);
            assertEquals("plan-ok", clRes.answer());
            var cxRes = codex.runCreationSessionLazy(new NativeHarnesses.Selection("codex", "a", null), dir,
                    "只回答问题", null, List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(5), p -> {}, null, null, true);
            assertEquals("codex-plan-ok", cxRes.answer());
        } finally {
            claude.shutdownPools();
            codex.shutdownPools();
        }
    }

    static class Listener implements DshSdkSession.Listener {
        final StringBuilder text;
        Listener(StringBuilder t) { text=t; }
        public void onTurnStarted(int t) { }
        public void onStepStarted(int t,int s) { }
        public void onToolCall(String id,String n,String a) { }
        public void onToolResult(String id,String t,boolean e) { }
        public void onTextDelta(String t) { text.append(t); }
        public void onThinkingDelta(String t) { }
        public void onAssistantMessage(String t,String r) { }
        public void onTurnEnded(boolean f,String r) { }
        public void onIdle() { }
    }

    @Test
    void codexAppServerDisablesProactiveMultiAgent() {
        assertEquals("app-server", NativeHarnesses.CODEX_APP_SERVER_ARGS.getFirst());
        assertTrue(NativeHarnesses.CODEX_APP_SERVER_ARGS.contains("features.multi_agent=false"));
        assertTrue(NativeHarnesses.CODEX_APP_SERVER_ARGS.contains("features.multi_agent_v2=false"));
    }

    @Test void codexResumeHandlesArchivedClosingAndActiveWriter() throws Exception {
        Path state = dir.resolve("closing-count");
        var codex = adapter("codex", """
import sys,json,os
state=%s
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/unarchive': open(state+'.unarchived','w').write('1'); print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='thread/resume':
  t=p.get('threadId'); assert p.get('excludeTurns') is True
  if t=='thr-archived' and not os.path.exists(state+'.unarchived'):
   print(json.dumps({'id':f['id'],'error':{'code':-32600,'message':'session thr-archived is archived; run codex unarchive'}}),flush=True)
  elif t=='thr-closing':
   n=int(open(state).read()) if os.path.exists(state) else 0
   open(state,'w').write(str(n+1))
   if n<2: print(json.dumps({'id':f['id'],'error':{'code':-32600,'message':'thread thr-closing is closing'}}),flush=True)
   else: print(json.dumps({'id':f['id'],'result':{'thread':{'id':t}}}),flush=True)
  elif t=='thr-busy':
   print(json.dumps({'id':f['id'],'error':{'code':-32600,'message':'thread thr-busy already has an active writer'}}),flush=True)
  else:
   print(json.dumps({'id':f['id'],'result':{'thread':{'id':t}}}),flush=True)
 if m=='thread/start': print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr-fresh'}}}),flush=True)
 if m=='turn/start':
  cm=p.get('collaborationMode',{})
  print(json.dumps({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'mode:'+cm.get('mode','none')}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'turn':{'status':'completed'}}}),flush=True)
""".formatted("'" + state.toString().replace("'", "") + "'"));
        var sel = new NativeHarnesses.Selection("codex", "a", null);
        var archived = codex.runCreationSession(sel, dir, "继续", "全量", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, "thr-archived");
        assertTrue(archived.resumed(), "已归档线程应先 unarchive 再续接，而不是开新线程");
        assertEquals("thr-archived", archived.sessionId());
        assertEquals("mode:default", archived.answer(), "制作轮必须显式下发 collaborationMode=default");

        var closing = codex.runCreationSession(sel, dir, "继续", "全量", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(15), p -> {}, "thr-closing");
        assertTrue(closing.resumed(), "线程正在关闭时应等待重试，而不是丢掉整段会话");

        var busy = assertThrows(java.io.IOException.class, () -> codex.runCreationSession(sel, dir, "继续", "全量", List.of(),
                new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, "thr-busy"));
        assertTrue(busy.getMessage().contains("其他客户端占用"));
        codex.shutdownPools();
    }

    @Test void codexRetriesServerOverloadedTurnWithBackoff() throws Exception {
        Path state = dir.resolve("overload-count");
        var codex = adapter("codex", """
import sys,json,os
state=%s
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start': print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr'}}}),flush=True)
 if m=='turn/start':
  n=int(open(state).read()) if os.path.exists(state) else 0
  open(state,'w').write(str(n+1))
  if n==0:
   print(json.dumps({'method':'turn/completed','params':{'threadId':'thr','turn':{'id':'t1','status':'failed','error':{'message':'overloaded','codexErrorInfo':'serverOverloaded'}}}}),flush=True)
  else:
   print(json.dumps({'method':'item/completed','params':{'threadId':'thr','item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'done'}}}),flush=True)
   print(json.dumps({'method':'turn/completed','params':{'threadId':'thr','turn':{'id':'t2','status':'completed'}}}),flush=True)
""".formatted("'" + state.toString().replace("'", "") + "'"));
        List<String> diags = new ArrayList<>();
        var listener = new Listener(new StringBuilder()) {
            @Override public void onDiagnostic(String kind, String detail) { diags.add(kind + ":" + detail); }
        };
        var result = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir, "做", "做", List.of(),
                listener, Duration.ofSeconds(15), p -> {}, null);
        assertEquals("done", result.answer());
        assertEquals("2", Files.readString(state));
        assertTrue(diags.stream().anyMatch(d -> d.startsWith("retry:上游容量不足")));
        codex.shutdownPools();
    }

    @Test void codexResumeErrorClassificationMatchesT3() {
        assertEquals(NativeHarnesses.CodexResumeError.ARCHIVED, NativeHarnesses.classifyCodexResumeError("session abc is archived"));
        assertEquals(NativeHarnesses.CodexResumeError.CLOSING, NativeHarnesses.classifyCodexResumeError("thread abc is closing"));
        assertEquals(NativeHarnesses.CodexResumeError.ACTIVE_WRITER, NativeHarnesses.classifyCodexResumeError("thread abc already has an active writer"));
        assertEquals(NativeHarnesses.CodexResumeError.NOT_FOUND, NativeHarnesses.classifyCodexResumeError("thread not found: abc"));
        assertTrue(NativeHarnesses.isClaudeResumeUnavailable("No conversation found with session ID: x"));
        assertFalse(NativeHarnesses.isClaudeResumeUnavailable("API Error: 529 overloaded"));
        assertEquals(600_000L, NativeHarnesses.PROVIDER_RETRY_BUDGET_MS);
        assertEquals(10_000L, ActiveProcessRegistry.DEFAULT_GRACE_MS);
    }

    @Test void claudeModeIsBoundToModelAndProcess() throws Exception {
        var cli = adapter("claude", """
import sys,json
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  data={'models':[{'value':'opus','supportsFastMode':True,'supportedEffortLevels':['high','xhigh']},{'value':'small'}],
        'commands':[{'name':'workflow-launch-exec'}],'fast_mode_disabled_reason':'sdk_opt_in_required'}
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':data}}),flush=True)
 if f.get('type')=='user':
  speed=json.loads(sys.argv[sys.argv.index('--settings')+1])['fastMode']
  effort=sys.argv[sys.argv.index('--effort')+1]
  answer=('fast' if speed else 'standard')+'-'+effort
  print(json.dumps({'type':'result','session_id':'s1','is_error':False,'result':answer}),flush=True)
""");
        assertEquals(List.of("standard","fast","ultracode"), cli.probe("claude").models().getFirst().executionModes());
        assertThrows(IllegalArgumentException.class, () -> cli.validate(new NativeHarnesses.Selection("claude","small",null,"fast")));
        assertThrows(IllegalArgumentException.class, () -> cli.validate(new NativeHarnesses.Selection("claude","opus","high","ultracode")));
        for (String mode : List.of("fast","standard","ultracode")) {
            var selected = new NativeHarnesses.Selection("claude","opus",mode.equals("ultracode") ? null : "high",mode);
            String reply = cli.run(selected,dir,"test",List.of(),new Listener(new StringBuilder()),Duration.ofSeconds(5),p -> {});
            assertEquals(mode.equals("ultracode") ? "standard-ultracode" : mode+"-high", reply);
        }
        cli.shutdownPools();
    }

    @Test void claudeFinalAnswerIsOnlyTheLastMessageAndUnsupportedEffortIsRejected() throws Exception {
        var claude = adapter("claude", """
import sys,json
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request':
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'sonnet','supportedEffortLevels':['low','high']}]}}}),flush=True)
 if f.get('type')=='user':
  print(json.dumps({'type':'assistant','session_id':'s1','message':{'content':[{'type':'text','text':'先读技能说明'}]}}),flush=True)
  print(json.dumps({'type':'assistant','session_id':'s1','message':{'content':[{'type':'text','text':'样图做好了'}]}}),flush=True)
  print(json.dumps({'type':'result','session_id':'s1','is_error':False,'result':'样图做好了'}),flush=True)
""");
        List<String> diags = new ArrayList<>();
        var listener = new Listener(new StringBuilder()) {
            @Override public void onDiagnostic(String kind, String detail) { diags.add(kind + ":" + detail); }
        };
        assertThrows(IllegalArgumentException.class, () -> claude.runCreationSession(
                new NativeHarnesses.Selection("claude", "sonnet", "max"), dir, "做", "做", List.of(),
                listener, Duration.ofSeconds(5), p -> {}, null));
        var res = claude.runCreationSession(new NativeHarnesses.Selection("claude", "sonnet", "high"), dir, "做", "做", List.of(),
                listener, Duration.ofSeconds(5), p -> {}, null);
        assertEquals("样图做好了", res.answer(), "最终回复只取最后一条助手消息，阶段说明不再拼进去");
        assertTrue(diags.stream().noneMatch(d -> d.startsWith("effort:")));
        claude.shutdownPools();
    }

    @Test void runningTurnAcceptsSteeringForCodexAndClaude() throws Exception {
        var codex = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/start': print(json.dumps({'id':f['id'],'result':{'thread':{'id':'thr'}}}),flush=True)
 if m=='turn/start': print(json.dumps({'method':'turn/started','params':{'threadId':'thr','turn':{'id':'turn-1'}}}),flush=True)
 if m=='turn/steer':
  assert p['expectedTurnId']=='turn-1' and p['threadId']=='thr'
  txt=p['input'][0]['text']
  print(json.dumps({'id':f['id'],'result':{'turnId':'turn-1'}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':'thr','item':{'type':'agentMessage','id':'m','phase':'final_answer','text':'steered:'+txt}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':'thr','turn':{'id':'turn-1','status':'completed'}}}),flush=True)
""");
        var codexResult = runAndSteer(codex, new NativeHarnesses.Selection("codex", "a", null), "steer-codex", "别磨样图了，先给我看");
        assertEquals("steered:别磨样图了，先给我看", codexResult.answer());
        assertFalse(ActiveSteering.isRegistered("steer-codex"), "回合结束后注销插话入口");
        codex.shutdownPools();

        var claude = adapter("claude", """
import sys,json
for line in sys.stdin:
 f=json.loads(line)
 if f.get('type')=='control_request' and f['request'].get('subtype')=='initialize':
  print(json.dumps({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet','resolvedModel':'sonnet','supportedEffortLevels':['medium']}]}}}),flush=True)
 if f.get('type')=='user' and f.get('priority')=='next':
  txt=f['message']['content'][0]['text']
  print(json.dumps({'type':'assistant','session_id':'s1','message':{'content':[{'type':'text','text':'steered:'+txt}]}}),flush=True)
  print(json.dumps({'type':'result','session_id':'s1','is_error':False,'result':'steered:'+txt}),flush=True)
""");
        var claudeResult = runAndSteer(claude, new NativeHarnesses.Selection("claude", "sonnet", null), "steer-claude", "改成竖屏");
        assertEquals("steered:改成竖屏", claudeResult.answer());
        claude.shutdownPools();
        assertFalse(ActiveSteering.steer("steer-none", "没有运行中的回合"));
    }

    private NativeHarnesses.RunResult runAndSteer(NativeHarnesses harness, NativeHarnesses.Selection sel, String requestId, String text) throws Exception {
        var future = java.util.concurrent.CompletableFuture.supplyAsync(() -> {
            try {
                return harness.runCreationSession(sel, dir, "开始做", "开始做", List.of(), new Listener(new StringBuilder()),
                        Duration.ofSeconds(15), p -> {}, null, requestId);
            } catch (java.io.IOException failure) {
                throw new java.io.UncheckedIOException(failure);
            }
        });
        long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(10);
        boolean delivered = false;
        while (!delivered && System.nanoTime() < deadline) {
            try { delivered = ActiveSteering.steer(requestId, text); } catch (java.io.IOException notYet) { delivered = false; }
            if (!delivered) Thread.sleep(50);
        }
        assertTrue(delivered, "运行中的回合应能收到插话");
        return future.get(15, java.util.concurrent.TimeUnit.SECONDS);
    }

    @Test
    void codexAndClaudeTokenUsageHelpersEmitPromptAndContextWindowWithoutDoubleCountingCache() throws Exception {
        var json = new com.fasterxml.jackson.databind.ObjectMapper();
        long[] codexWindow = {-1L};
        DshSdkSession.Listener.TokenUsage[] codexUsage = {null};
        var codexListener = new Listener(new StringBuilder()) {
            @Override public void onContextWindow(long cw) { codexWindow[0] = cw; }
            @Override public void onUsage(DshSdkSession.Listener.TokenUsage u) { codexUsage[0] = u; }
        };
        NativeHarnesses.emitCodexTokenUsage(json.readTree("""
                {"modelContextWindow":272000,"last":{"inputTokens":120000,"cachedInputTokens":90000,"outputTokens":2000,"totalTokens":122000}}
                """), codexListener);
        assertEquals(272_000L, codexWindow[0]);
        assertNotNull(codexUsage[0]);
        // Codex inputTokens 已包含 cachedInputTokens：拆成 30000 + 90000，避免 prompt 重复计入
        assertEquals(30_000L, codexUsage[0].inputTokens());
        assertEquals(90_000L, codexUsage[0].cacheReadTokens());

        long[] claudeWindow = {-1L};
        DshSdkSession.Listener.TokenUsage[] claudeUsage = {null};
        var claudeListener = new Listener(new StringBuilder()) {
            @Override public void onContextWindow(long cw) { claudeWindow[0] = cw; }
            @Override public void onUsage(DshSdkSession.Listener.TokenUsage u) { claudeUsage[0] = u; }
        };
        NativeHarnesses.emitClaudeUsage(json.readTree("""
                {"input_tokens":8000,"cache_read_input_tokens":42000,"cache_creation_input_tokens":1000,"output_tokens":900}
                """), claudeListener);
        NativeHarnesses.emitClaudeModelContextWindow(json.readTree("""
                {"claude-opus-4-6":{"contextWindow":200000}}
                """), claudeListener);
        assertEquals(200_000L, claudeWindow[0]);
        assertNotNull(claudeUsage[0]);
        assertEquals(8_000L, claudeUsage[0].inputTokens());
        assertEquals(42_000L, claudeUsage[0].cacheReadTokens());

        // 验证压缩后 Codex 上报 inputTokens=0, totalTokens=22930 时能正确承接新水位
        codexUsage[0] = null;
        NativeHarnesses.emitCodexTokenUsage(json.readTree("""
                {"modelContextWindow":null,"last":{"inputTokens":0,"cachedInputTokens":0,"outputTokens":0,"totalTokens":22930}}
                """), codexListener);
        assertNotNull(codexUsage[0]);
        assertEquals(22_930L, codexUsage[0].inputTokens());
        assertEquals(0L, codexUsage[0].cacheReadTokens());

        // 验证只读回查 Codex rollout JSONL 的 token_count（兼容 model_context_window=null 及压缩后 total_tokens）
        Path sessionsDir = dir.resolve("codex home/sessions/2026/12/06");
        Files.createDirectories(sessionsDir);
        Files.writeString(sessionsDir.resolve("rollout-2026-12-06T16-09-44-01a24a66-dccf-7dd1-b3b0-11fa2ca9ea92.jsonl"), """
                {"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":120000,"cached_input_tokens":80000},"model_context_window":null}}}
                {"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":325213,"cached_input_tokens":220821},"model_context_window":null}}}
                """);
        var props = new HarnessProperties();
        props.setCodexHome(dir.resolve("codex home").toString());
        var configured = new NativeHarnesses(new ObjectMapper(), props, new LocalApiUrl());
        var rolled = configured.readCodexSessionUsage("01a24a66-dccf-7dd1-b3b0-11fa2ca9ea92").orElseThrow();
        assertEquals(325_213L, rolled.promptTokens());
        assertEquals(220_821L, rolled.cacheReadTokens());
        assertEquals(-1L, rolled.contextWindow());

        Files.writeString(sessionsDir.resolve("rollout-2026-12-06T16-09-44-01a24a66-dccf-7dd1-b3b0-11fa2ca9ea92.jsonl"), """
                {"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":325213,"cached_input_tokens":220821,"total_tokens":326000},"model_context_window":null}}}
                {"type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":0,"cached_input_tokens":0,"output_tokens":0,"total_tokens":22930},"model_context_window":null}}}
                """);
        var afterCompact = configured.readCodexSessionUsage("01a24a66-dccf-7dd1-b3b0-11fa2ca9ea92").orElseThrow();
        assertEquals(22_930L, afterCompact.promptTokens());
        assertEquals(0L, afterCompact.cacheReadTokens());
    }

    @Test
    void codexCompactWaitsForPostCompactionUsageAndTurnCompleted() throws Exception {
        var codex = adapter("codex", """
import sys,json
for line in sys.stdin:
 f=json.loads(line);m=f.get('method');p=f.get('params',{})
 if m=='initialize': print(json.dumps({'id':f['id'],'result':{}}),flush=True)
 if m=='model/list': print(json.dumps({'id':f['id'],'result':{'data':[{'id':'a','isDefault':True}],'nextCursor':None}}),flush=True)
 if m=='thread/resume': print(json.dumps({'id':f['id'],'result':{'thread':{'id':p['threadId']}}}),flush=True)
 if m=='thread/compact/start':
  print(json.dumps({'id':f['id'],'result':{}}),flush=True)
  print(json.dumps({'method':'turn/started','params':{'threadId':p['threadId'],'turn':{'id':'cmp-1'}}}),flush=True)
  print(json.dumps({'method':'item/started','params':{'threadId':p['threadId'],'item':{'type':'contextCompaction','id':'cc-1'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':p['threadId'],'item':{'type':'contextCompaction','id':'cc-1'}}}),flush=True)
  print(json.dumps({'method':'thread/tokenUsage/updated','params':{'threadId':p['threadId'],'tokenUsage':{'modelContextWindow':272000,'last':{'inputTokens':0,'cachedInputTokens':0,'outputTokens':0,'totalTokens':22930}}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':p['threadId'],'turn':{'id':'cmp-1','status':'completed'}}}),flush=True)
 if m=='turn/start':
  print(json.dumps({'id':f['id'],'result':{'turn':{'id':'t-after'}}}),flush=True)
  print(json.dumps({'method':'item/completed','params':{'threadId':p['threadId'],'item':{'type':'agentMessage','id':'m1','phase':'final_answer','text':'压缩后续接正常'}}}),flush=True)
  print(json.dumps({'method':'turn/completed','params':{'threadId':p['threadId'],'turn':{'id':'t-after','status':'completed'}}}),flush=True)
""");
        try {
            var res = codex.compactSession(new NativeHarnesses.Selection("codex", "a", null), dir, "thr-cmp-1", Duration.ofSeconds(10));
            assertTrue(res.compacted());
            assertEquals(22_930L, res.promptTokens(), "应等待压缩完成后的 thread/tokenUsage/updated 并读取 totalTokens");
            assertEquals(272_000L, res.contextWindow());
            // 复用的暖连接不得残留 turn/completed 尾帧，下一轮对话应正常完成
            var next = codex.runCreationSession(new NativeHarnesses.Selection("codex", "a", null), dir,
                    "继续", "继续", List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, "thr-cmp-1");
            assertEquals("压缩后续接正常", next.answer());
        } finally {
            codex.shutdownPools();
        }
    }

    @Test
    void codexEvictsWarmProcessWhenResumingAcrossPermissionAndCwd() throws Exception {
        Path lockFile = dir.resolve("thr-lock.lock");
        var codex = adapter("codex", """
import fcntl, json, sys
LOCK_PATH = %s
lock_fd = None
def acquire_lock():
 global lock_fd
 if lock_fd is not None:
  return True
 f = open(LOCK_PATH, 'a+')
 try:
  fcntl.flock(f.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
 except BlockingIOError:
  f.close()
  return False
 lock_fd = f
 return True
for line in sys.stdin:
 f = json.loads(line)
 m = f.get('method')
 p = f.get('params', {})
 if m == 'initialize':
  print(json.dumps({'id': f['id'], 'result': {}}), flush=True)
 if m == 'model/list':
  print(json.dumps({'id': f['id'], 'result': {'data': [{'id': 'a', 'isDefault': True}], 'nextCursor': None}}), flush=True)
 if m == 'thread/start':
  assert acquire_lock(), 'thread/start should acquire lock'
  print(json.dumps({'id': f['id'], 'result': {'thread': {'id': 'thr-lock'}}}), flush=True)
 if m == 'thread/resume':
  if not acquire_lock():
   print(json.dumps({'id': f['id'], 'error': {'code': -32000, 'message': 'thread already has an active writer'}}), flush=True)
   continue
  print(json.dumps({'id': f['id'], 'result': {'thread': {'id': p['threadId']}}}), flush=True)
 if m == 'turn/start':
  reply = '第二轮已续接' if 'build' in p['input'][0]['text'] else '第一轮规划完成'
  print(json.dumps({'id': f['id'], 'result': {'turn': {'id': 'turn-1'}}}), flush=True)
  print(json.dumps({'method': 'item/completed', 'params': {'threadId': p['threadId'], 'item': {'type': 'agentMessage', 'id': 'm1', 'phase': 'final_answer', 'text': reply}}}), flush=True)
  print(json.dumps({'method': 'turn/completed', 'params': {'threadId': p['threadId'], 'turn': {'id': 'turn-1', 'status': 'completed'}}}), flush=True)
""".formatted(new ObjectMapper().writeValueAsString(lockFile.toString())));
        try {
            var selection = new NativeHarnesses.Selection("codex", "a", null);
            var first = codex.runCreationSessionLazy(selection, dir, "plan", () -> "plan",
                    List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, null, "k1",
                    com.fengmotion.server.harness.domain.PermissionMode.PLAN, null);
            assertEquals("thr-lock", first.sessionId());
            assertEquals("第一轮规划完成", first.answer());

            Path workspace = Files.createDirectories(dir.resolve("agent-workspace"));
            var second = codex.runCreationSessionLazy(selection, workspace, "build", () -> "build",
                    List.of(), new Listener(new StringBuilder()), Duration.ofSeconds(10), p -> {}, "thr-lock", "k2",
                    com.fengmotion.server.harness.domain.PermissionMode.FULL_ACCESS, null);
            assertTrue(second.resumed());
            assertEquals("thr-lock", second.sessionId());
            assertEquals("第二轮已续接", second.answer());
        } finally {
            codex.shutdownPools();
        }
    }
}
