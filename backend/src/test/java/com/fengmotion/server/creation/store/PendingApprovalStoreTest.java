package com.fengmotion.server.creation.store;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.harness.client.ActiveProcessRegistry;
import com.fengmotion.server.harness.client.ApprovalHandler.Decision;
import com.fengmotion.server.harness.client.ApprovalHandler.Operation;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PendingApprovalStoreTest {
    final Operation edit = new Operation("file_change", "Edit", "", List.of("src/main.ts"), null, "edit");
    final BlockingQueue<String> events = new LinkedBlockingQueue<>();

    PendingApprovalStore turn(String project, String id, long ms) {
        return new PendingApprovalStore(project, "session", id, Duration.ofMillis(ms), items -> {
            if (!items.isEmpty()) events.add(items.getLast().approvalId());
        });
    }

    String next() throws InterruptedException {
        var id = events.poll(2, TimeUnit.SECONDS);
        assertNotNull(id);
        return id;
    }

    @Test void grantsAreScopedAndNeverLeak() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor(); var store = turn("a", "one", 3000)) {
            for (var vote : List.of(Decision.allow(), Decision.deny("请换一种方式"), new Decision("allow_session", null))) {
                var answer = pool.submit(() -> store.await(edit));
                String id = next();
                store.decide(id, vote);
                assertEquals(vote, answer.get(1, TimeUnit.SECONDS));
                assertThrows(ApiException.class, () -> store.decide(id, vote));
            }
            assertTrue(store.await(edit).allowed());
            assertTrue(events.isEmpty());
            try (var other = turn("b", "two", 3000); var later = turn("a", "three", 3000)) {
                for (var isolated : List.of(other, later)) {
                    var answer = pool.submit(() -> isolated.await(edit));
                    isolated.decide(next(), Decision.deny("no"));
                    assertFalse(answer.get(1, TimeUnit.SECONDS).allowed());
                }
            }
        }
    }

    @Test void cancellationWakesEveryWaiterBeforeProcessShutdown() throws Exception {
        try (var pool = Executors.newVirtualThreadPerTaskExecutor(); var store = turn("a", "stop", 10000)) {
            var first = pool.submit(() -> store.await(edit));
            var second = pool.submit(() -> store.await(edit));
            next(); next();
            long start = System.nanoTime();
            assertTrue(ActiveProcessRegistry.cancel("stop"));
            for (var handle : List.of(first, second)) {
                assertEquals(Decision.deny("cancelled"), handle.get(500, TimeUnit.MILLISECONDS));
            }
            assertTrue(System.nanoTime() - start < TimeUnit.MILLISECONDS.toNanos(500));
            assertFalse(store.await(edit).allowed());
        }
    }

    @Test void timeoutDeniesAndRejectsLateVotes() throws Exception {
        try (var store = turn("a", "expire", 30)) {
            var answer = store.await(edit);
            assertFalse(answer.allowed());
            assertTrue(answer.reason().contains("超时"));
            var id = next();
            assertThrows(ApiException.class, () -> store.decide(id, Decision.allow()));
        }
    }
}
