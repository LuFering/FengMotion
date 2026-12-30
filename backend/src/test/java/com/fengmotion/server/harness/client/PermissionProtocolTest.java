package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.PermissionMode;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import static org.junit.jupiter.api.Assertions.*;

class PermissionProtocolTest {
    @TempDir Path dir;
    private final ObjectMapper json = new ObjectMapper();

    @Test void structuredTargetsAndSafeCommands() throws Exception {
        for (var mode : PermissionMode.values()) {
            var prompts = new ArrayList<ApprovalHandler.Operation>();
            var policy = new ToolPermissions(dir, mode, op -> { prompts.add(op); return ApprovalHandler.Decision.deny("拒绝"); });
            boolean full = mode == PermissionMode.FULL_ACCESS;
            assertEquals(full, policy.dynamicTool("fm_bot_list").allowed());
            boolean edits = full || mode == PermissionMode.AUTO_ACCEPT_EDITS || mode == PermissionMode.AUTO;
            var file = json.createObjectNode().put("file_path", "src/film.tsx");
            assertEquals(edits, policy.claude("Edit", file).allowed());
            assertEquals(edits, policy.codex("applyPatchApproval", file, file).allowed());
            assertEquals(edits, policy.acp(json.createObjectNode().put("kind", "edit").set("rawInput", file)).allowed());
            for (var cmd : List.of("pwd", "rm -rf src", "curl -X POST example.invalid", "pwd && rm tmp", "cat ../private", "tree -o output", "find . -fls output")) {
                var input = json.createObjectNode().put("command", cmd);
                boolean expected = full || mode == PermissionMode.AUTO && "pwd".equals(cmd);
                assertEquals(expected, policy.claude("Bash", input).allowed(), mode + cmd);
                assertEquals(expected, policy.codex("execCommandApproval", input, input).allowed());
            }
            assertEquals(full, policy.claude("Write", file.put("file_path", "../outside")).allowed());
            assertEquals(mode.interactive(), !prompts.isEmpty());
            var outside = json.createObjectNode().put("kind", "write");
            outside.putArray("locations").addObject().put("path", "../outside");
            assertFalse(policy.acp(outside).allowed());
        }
        var redacted = new ArrayList<ApprovalHandler.Operation>();
        var policy = new ToolPermissions(dir, PermissionMode.APPROVAL_REQUIRED, op -> {
            redacted.add(op); return ApprovalHandler.Decision.allow();
        });
        policy.claude("Bash", json.createObjectNode().put("command", "cat " + System.getProperty("user.home") + " --token secret-value"));
        assertFalse(redacted.getFirst().command().contains("secret-value"));
        assertFalse(redacted.getFirst().command().contains(System.getProperty("user.home")));
        String args = json.createObjectNode().put("token", "private-value")
                .put("file_path", dir.resolve("src/film.tsx").toString()).toString();
        var masked = json.readTree(policy.display(args));
        assertEquals("[REDACTED]", masked.path("token").textValue());
        assertFalse(masked.path("file_path").textValue().contains(dir.toString()));
        assertFalse(policy.display(json.writeValueAsString(List.of("--token", "private-value"))).contains("private-value"));
        for (var cmd : List.of("pwd", "pwd", "ls")) {
            policy.codex("item/commandExecution/requestApproval", json.createObjectNode()
                    .put("command", cmd).put("itemId", UUID.randomUUID().toString()), json.createObjectNode());
        }
        assertEquals(redacted.get(1).sessionKey(), redacted.get(2).sessionKey());
        assertNotEquals(redacted.get(1).sessionKey(), redacted.get(3).sessionKey());
    }

    @Test void replayEachModeAndIsolateWarmSessions() throws Exception {
        for (String engine : List.of("codex", "claude", "opencode")) {
            Path exe = NativeHarnessesTest.pythonHarness(dir, engine, SCRIPT);
            var config = new HarnessProperties();
            config.setCodexBin(exe.toString());
            config.setClaudeBin(exe.toString());
            config.setOpencodeBin(exe.toString());
            var harness = new NativeHarnesses(json, config, new LocalApiUrl());
            String session = null;
            try {
                for (var mode : PermissionMode.values()) {
                    var prompts = new ArrayList<ApprovalHandler.Operation>();
                    var result = harness.runCreationSessionLazy(new NativeHarnesses.Selection(engine, null, null),
                            dir, mode.wire(), null, List.of(), new NativeHarnessesTest.Listener(new StringBuilder()),
                            Duration.ofSeconds(6), process -> {}, session, engine, mode, op -> {
                                prompts.add(op);
                                return ApprovalHandler.Decision.deny("用户拒绝");
                            });
                    session = result.sessionId();
                    assertEquals("ok", result.answer());
                    int expected = mode == PermissionMode.APPROVAL_REQUIRED ? 2 : mode == PermissionMode.AUTO_ACCEPT_EDITS ? 1 : 0;
                    assertEquals(engine.equals("codex") ? expected * 2 : expected, prompts.size(), engine + mode);
                }
            } finally { harness.shutdownPools(); }
        }
    }

    // One session id for every mode. A reused process across modes fails its second prompt.
    private static final String SCRIPT = """
import json,sys,os
def send(frame): print(json.dumps(frame),flush=True)
def receive(): return json.loads(sys.stdin.readline())
engine=os.path.basename(sys.argv[0])
if '--version' in sys.argv: print('1.0.0'); sys.exit()
if 'models' in sys.argv: print('test/model'); sys.exit()
done=False
for line in sys.stdin:
 f=json.loads(line); m=f.get('method'); p=f.get('params',{}); r={}
 if engine=='claude':
  if f.get('type')=='control_request':
   send({'type':'control_response','response':{'subtype':'success','request_id':f['request_id'],'response':{'models':[{'value':'sonnet'}]}}})
   continue
  if f.get('type')!='user': continue
  mode=f['message']['content'][0]['text']
  assert sys.argv[sys.argv.index('--permission-mode')+1]=={'plan':'plan','approval_required':'default','auto':'default','auto_accept_edits':'acceptEdits','full_access':'bypassPermissions'}[mode]
  for name,data in [('Edit',{'file_path':'src/main.ts'}),('Bash',{'command':'pwd'})]:
   send({'type':'control_request','request_id':'vote','request':{'subtype':'can_use_tool','tool_name':name,'input':data}})
   answer=receive()['response']; assert answer['request_id']=='vote'
   reply=answer['response']
   allow=mode in ('auto','full_access') or name=='Edit' and mode=='auto_accept_edits'
   assert reply['behavior']==('allow' if allow else 'deny')
   if allow: assert reply['updatedInput']==data
   elif mode!='plan': assert reply['message']=='用户拒绝'
  assert not done; done=True
  send({'type':'result','result':'ok','session_id':'shared','is_error':False})
  continue
 if m=='initialize': r={'protocolVersion':1,'agentCapabilities':{}}
 elif m=='model/list': r={'data':[{'id':'a','isDefault':True}],'nextCursor':None}
 elif m in ('thread/start','thread/resume'): r={'thread':{'id':'shared'},'model':'a'}; start=p
 elif m=='turn/start':
  assert not done; done=True
  mode=p['input'][0]['text']
  assert start['sandbox']==('read-only' if mode=='plan' else 'danger-full-access' if mode=='full_access' else 'workspace-write')
  assert p['approvalPolicy']==start['approvalPolicy']==('untrusted' if mode=='approval_required' else 'never' if mode in ('plan','full_access') else 'on-request')
  if mode=='plan': assert p['collaborationMode']['mode']=='plan'
  change={'id':'change','type':'fileChange','changes':[{'path':'src/main.ts','kind':{'type':'add'}}]}
  send({'method':'item/started','params':{'item':change}})
  for kind,data in [('fileChange',{'itemId':'change'}),('commandExecution',{'command':'pwd'})]:
   send({'id':'vote','method':'item/'+kind+'/requestApproval','params':data})
   answer=receive(); assert answer['id']=='vote'
   allow=mode in ('auto','full_access') or kind=='fileChange' and mode=='auto_accept_edits'
   assert answer['result']['decision']==('accept' if allow else 'decline')
   legacy='execCommandApproval' if kind=='commandExecution' else 'applyPatchApproval'
   args=data if legacy=='execCommandApproval' else {'fileChanges':{'src/main.ts':{'type':'add'}}}
   send({'id':17,'method':legacy,'params':args})
   answer=receive(); assert answer['id']==17
   vote=answer['result']['decision']
   assert vote=='approved' if allow else 'denied' in vote
  send({'method':'item/completed','params':{'item':{'type':'agentMessage','id':'m','text':'ok'}}})
  send({'method':'turn/completed','params':{'turn':{'status':'completed'}}})
  continue
 elif m=='session/new': r={'sessionId':'shared'}
 elif m=='session/prompt':
  mode=p['prompt'][0]['text']
  for kind,data in [('edit',{'path':'src/main.ts'}),('execute',{'command':'pwd'})]:
   opts=[{'kind':v,'optionId':v} for v in ['allow_once','reject_once']]
   send({'id':43,'method':'session/request_permission','params':{'sessionId':'shared','toolCall':{'kind':kind,'rawInput':data},'options':opts}})
   answer=receive(); assert answer['id']==43
   allow=mode in ('auto','full_access') or kind=='edit' and mode=='auto_accept_edits'
   assert answer['result']['outcome']['optionId']==('allow_once' if allow else 'reject_once')
  send({'method':'session/update','params':{'sessionId':'shared','update':{'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'ok'}}}})
  r={'stopReason':'end_turn'}
 if 'id' in f: send({'jsonrpc':'2.0','id':f['id'],'result':r})
""";
}
