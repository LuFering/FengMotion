package com.fengmotion.server.harness.client;

import static org.junit.jupiter.api.Assertions.*;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class ActiveProcessRegistryTest {

    @Test
    void cancelRunsGracefulImmediatelyAndForceClosesAfterGrace() throws Exception {
        AtomicInteger graceful = new AtomicInteger();
        CountDownLatch forced = new CountDownLatch(1);
        try (var ignored = ActiveProcessRegistry.register("req-force-1", graceful::incrementAndGet, forced::countDown)) {
            assertTrue(ActiveProcessRegistry.isRegistered("req-force-1"));
            assertTrue(ActiveProcessRegistry.cancel("req-force-1", 40L));
            assertEquals(1, graceful.get());
            assertTrue(forced.await(2, TimeUnit.SECONDS), "宽限期过后应触发精确强关");
        }
        assertFalse(ActiveProcessRegistry.isRegistered("req-force-1"));
    }

    @Test
    void unregisterBeforeGraceSkipsForceClose() throws Exception {
        AtomicInteger graceful = new AtomicInteger();
        AtomicInteger forced = new AtomicInteger();
        var reg = ActiveProcessRegistry.register("req-clean-1", graceful::incrementAndGet, forced::incrementAndGet);
        assertTrue(ActiveProcessRegistry.cancel("req-clean-1", 120L));
        assertEquals(1, graceful.get());
        reg.close();
        Thread.sleep(180L);
        assertEquals(0, forced.get(), "宽限期内已正常退出的请求不应触发强关");
        assertFalse(ActiveProcessRegistry.cancel("req-clean-1", 10L));
    }
}
