package com.fengmotion.server.creation.service;

import java.io.IOException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class BotEventsTest {
    @Test void failedSendsReleaseSubscriptionWithoutCompletingTwice() throws Exception {
        for (Throwable error : List.of(new IOException("closed"), new IllegalStateException("recycled"))) {
            var events = new BotEvents();
            var emitter = mock(SseEmitter.class);
            doThrow(error).when(emitter).send(any(SseEmitter.SseEventBuilder.class));
            var worker = events.listen("project", List::of, Map::of, emitter);
            assertTrue(worker.join(java.time.Duration.ofSeconds(3)));
            assertEquals(0, events.subscriberCount());
            verify(emitter).send(any(SseEmitter.SseEventBuilder.class));
            verify(emitter, never()).completeWithError(any());
            verify(emitter, never()).complete();
        }
    }
}
