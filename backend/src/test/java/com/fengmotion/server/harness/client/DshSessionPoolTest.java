package com.fengmotion.server.harness.client;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;

class DshSessionPoolTest {

    private DshProcess spawnFakeSdk(Path dir) throws Exception {
        Path exe = dir.resolve("fake-dsh-" + System.nanoTime() + ".py");
        Files.writeString(exe, """
                #!/usr/bin/env python3
                import sys, json
                for line in sys.stdin:
                    msg = json.loads(line)
                    m = msg.get('method')
                    if m == 'initialize':
                        print(json.dumps({'jsonrpc':'2.0','id':msg['id'],'result':{'serverInfo':{'name':'fake-dsh'}}}), flush=True)
                    elif m == 'session/prompt':
                        print(json.dumps({'jsonrpc':'2.0','id':msg['id'],'result':{}}), flush=True)
                        print(json.dumps({'jsonrpc':'2.0','method':'session/event','params':{'type':'assistant_message','text':'hi'}}), flush=True)
                        print(json.dumps({'jsonrpc':'2.0','method':'session/idle','params':{}}), flush=True)
                """);
        assertTrue(exe.toFile().setExecutable(true));
        Process p = new ProcessBuilder(exe.toString()).directory(dir.toFile()).start();
        return new DshProcess(p, true);
    }

    @Test
    void reusesWarmProcessOnSameKeyAndDiscardsOnFailure(@TempDir Path dir) throws Exception {
        var launcher = mock(DshLauncher.class);
        when(launcher.startSdk()).thenAnswer(inv -> spawnFakeSdk(dir));
        var json = new ObjectMapper();
        var pool = new DshSessionPool(2, 60_000L);
        try {
            var key = new DshSessionPool.Key("s-1", dir.toString(), "deepseek", "m1", "");

            var first = pool.borrow(key, launcher, json, Duration.ofSeconds(5));
            assertFalse(first.reused());
            assertTrue(first.process().isAlive());
            pool.release(first);
            assertEquals(1, pool.idleCount());

            // 同一会话第二次借出直接命中热进程，不再重新 spawn
            var second = pool.borrow(key, launcher, json, Duration.ofSeconds(5));
            assertTrue(second.reused());
            assertSame(first.process(), second.process());
            verify(launcher, times(1)).startSdk();

            // 异常淘汰时立即关闭并移出池
            pool.discard(second);
            assertEquals(0, pool.idleCount());

            // 再次借出会启动全新进程
            var third = pool.borrow(key, launcher, json, Duration.ofSeconds(5));
            assertFalse(third.reused());
            verify(launcher, times(2)).startSdk();
            pool.release(third);
        } finally {
            pool.shutdown();
            assertEquals(0, pool.idleCount());
        }
    }
}
