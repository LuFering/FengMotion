package com.fengmotion.server.harness.client;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.harness.config.HarnessProperties;
import com.fengmotion.server.harness.domain.HarnessDescriptor.Status;
import com.fengmotion.server.harness.domain.HarnessEngine;
import com.fengmotion.server.harness.service.HarnessService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class AcpHarnessesTest {
    @TempDir Path dir;
    private final HarnessProperties properties = new HarnessProperties();
    private final NativeHarnesses engines = new NativeHarnesses(new ObjectMapper(), properties, new LocalApiUrl());

    @AfterEach void shutdown() { engines.shutdownPools(); }

    private String executable(String name, String body) throws IOException {
        var file = Files.writeString(dir.resolve(name), "#!/usr/bin/env python3\nimport sys\n" + body);
        assertTrue(file.toFile().setExecutable(true));
        return file.toString();
    }

    @Test void registeredIdsAndCatalogsKeepProviderIdentity() {
        assertEquals(HarnessEngine.DSH, HarnessEngine.selected("deepseek"));
        assertEquals(HarnessEngine.DSH, HarnessEngine.selected(null));
        assertThrows(IllegalArgumentException.class, () -> HarnessEngine.selected("other"));
        assertThrows(IllegalArgumentException.class, () -> engines.command("other"));
        var models = AcpHarnesses.parseModels(HarnessEngine.OPENCODE, "INFO: Fetching...\na/b\nc/b\na/b\n");
        assertEquals(List.of("a/b", "c/b"), models.stream().map(HarnessService.ModelEntry::id).toList());
        assertNull(models.getFirst().reasoningEfforts());
        var agy = AcpHarnesses.parseModels(HarnessEngine.AGY, "Fetching available models...\ngemini-4-neon   Gemini Neon\n");
        assertEquals(1, agy.size());
        assertEquals("Gemini Neon", agy.getFirst().label());
    }

    @Test void discoveryDoesNotOpenSessionsAndRefreshIsIndependent() throws Exception {
        properties.setOpencodeBin(executable("open code", """
                if sys.argv[1]=='--version': print('opencode v2.6.4')
                elif sys.argv[1]=='models': print('provider/model')
                else: raise AssertionError()
                """));
        properties.setAgyBin(executable("agy", """
                if sys.argv[1]=='--version': print('1.6.3')
                elif sys.argv[1]=='models':
                    print('Please sign in to view available models.',file=sys.stderr)
                    sys.exit(1)
                """));
        var first = engines.probe("opencode");
        assertEquals(Status.AVAILABLE, first.descriptor().status());
        assertEquals("opencode v2.6.4", first.descriptor().version());
        assertEquals("auth_required", engines.probe("agy").reasonCode());
        assertEquals(Status.MISCONFIGURED, engines.probe("agy").descriptor().status());
        engines.refresh("agy");
        assertSame(first, engines.probe("opencode"));
        assertThrows(IllegalArgumentException.class, () -> engines.options("opencode", "bad"));
        var selected = new NativeHarnesses.Selection("opencode", "provider/model", "high");
        assertThrows(IOException.class, () -> engines.runCreationSessionLazy(selected, dir, "read", () -> "context",
                List.of(), null, Duration.ofSeconds(3), process -> fail("must not launch ACP for ask"), null, "test", true));
        Files.delete(Path.of(properties.getOpencodeBin()));
        engines.refresh("opencode");
        var stale = engines.probe("opencode");
        assertTrue(stale.stale());
        assertEquals("not_installed", stale.reasonCode());
        assertEquals(first.models(), stale.models());
        assertEquals(Status.UNAVAILABLE, stale.descriptor().status());
        assertThrows(IllegalArgumentException.class, () -> engines.validate(selected));
    }

    @Test void timeoutIsBoundedAndDisabledEnginesStayOff() throws Exception {
        properties.setAgyBin(executable("slow", "import time\ntime.sleep(30)"));
        properties.setProbeTimeoutMs(500);
        assertTimeoutPreemptively(Duration.ofSeconds(4), () -> assertEquals("timeout", engines.probe("agy").reasonCode()));
        properties.setEnabled(false);
        assertTrue(engines.probe("opencode").models().isEmpty());
        assertThrows(IllegalArgumentException.class, () -> engines.options("agy", "model"));
    }
    @Test void routesBothEnginesThroughAcpAndChecksTheSessionBeforeSending() throws Exception {
        var fake = executable("acp tool", """
                import json,os
                if sys.argv[1]=='--version': print('1.2.3'); sys.exit()
                if sys.argv[1]=='models': print('provider/model'); sys.exit()
                assert sys.argv[1]=='acp'
                effort='low'
                model='other'
                def options():
                    return [{'category':'model','id':'model','type':'select','currentValue':model,'options':[{'value':v,'name':v} for v in ['other','provider/model']]},
                            {'category':'thought_level','id':'depth','type':'select','currentValue':effort,'options':[{'value':v,'name':v} for v in ['low','high']]}]
                for line in sys.stdin:
                    f=json.loads(line); method=f['method']; p=f.get('params',{}); res={}
                    if method=='initialize':
                        res={'protocolVersion':1,'agentCapabilities':{'sessionCapabilities':{'resume':{},'delete':{},'close':{}}}}
                    elif method in ('session/new','session/resume'):
                        assert os.path.realpath(p['cwd'])==os.path.realpath(os.getcwd())
                        res={'sessionId':'engine-session','configOptions':options()}
                    elif method=='session/set_config_option':
                        if p['configId']=='model': model=p['value']
                        elif p['configId']=='depth': effort=p['value']
                        else: raise AssertionError()
                        res={'configOptions':options()}
                    elif method=='session/prompt':
                        assert model=='provider/model' and effort=='high'
                        print(json.dumps({'method':'session/update','params':{'sessionId':'engine-session','update':{'sessionUpdate':'agent_message_chunk','content':{'type':'text','text':'answer'}}}}),flush=True)
                        res={'stopReason':'end_turn'}
                    if 'id' in f: print(json.dumps({'jsonrpc':'2.0','id':f['id'],'result':res}),flush=True)
                """);
        properties.setOpencodeBin(fake);
        properties.setAgyBin(fake);
        for (String id : List.of("opencode", "agy")) {
            var options = engines.options(id, "provider/model");
            assertEquals(List.of("low", "high"), options.stream().filter(m -> m.id().equals("provider/model")).findFirst().orElseThrow().reasoningEfforts());
            var selection = new NativeHarnesses.Selection(id, "provider/model", "high");
            var listener = new NativeHarnessesTest.Listener(new StringBuilder());
            var result = engines.runCreationSessionLazy(selection, dir, "hello", () -> "context", List.of(), listener,
                    Duration.ofSeconds(5), handle -> assertTrue(handle.isAlive()), null, "check-" + id, false);
            assertEquals("answer", result.answer());
            assertEquals("engine-session", result.sessionId());
            assertFalse(ActiveProcessRegistry.isRegistered("check-" + id));
            var resumed = engines.runCreationSessionLazy(selection, dir, "next", () -> fail("resume must not reimport context"),
                    List.of(), listener, Duration.ofSeconds(5), handle -> {}, result.sessionId(), "check-" + id, false);
            assertTrue(resumed.resumed());
        }
    }
}
