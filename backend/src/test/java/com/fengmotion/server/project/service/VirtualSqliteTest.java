package com.fengmotion.server.project.service;

import static org.junit.jupiter.api.Assertions.*;

import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.Future;
import java.util.concurrent.CompletableFuture;
import org.springframework.boot.web.embedded.tomcat.TomcatWebServer;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.core.task.AsyncTaskExecutor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class VirtualSqliteTest {
    @Autowired @Qualifier("applicationTaskExecutor") AsyncTaskExecutor executor;
    @Autowired JdbcTemplate jdbc;
    @Autowired ProjectOperationLock lock;

    @Test void embeddedTomcatUsesVirtualThreads(@Autowired ServletWebServerApplicationContext context) throws Exception {
        var server = assertInstanceOf(TomcatWebServer.class, context.getWebServer());
        var thread = new CompletableFuture<Boolean>();
        server.getTomcat().getConnector().getProtocolHandler().getExecutor()
                .execute(() -> thread.complete(Thread.currentThread().isVirtual()));
        assertTrue(thread.get(5, TimeUnit.SECONDS));
    }

    @Test void concurrentWritesAcrossProjectsAndSameProjectExclusion() throws Exception {
        String prefix = UUID.randomUUID().toString();
        assertEquals(10000, jdbc.queryForObject("PRAGMA busy_timeout", Integer.class));
        try {
            for (int i = 0; i < 8; i++) jdbc.update("INSERT INTO projects (id,name,created_at,width) VALUES(?,?,?,0)", prefix+i,"test","now");
            var writes = new ArrayList<Future<?>>();
            for (int i = 0; i < 8; i++) {
                String id = prefix+i;
                writes.add(executor.submit(() -> {
                    assertTrue(Thread.currentThread().isVirtual());
                    lock.acquire(id);
                    try {
                        executor.submit(() -> assertThrows(com.fengmotion.server.common.ApiException.class,
                                () -> lock.acquire(id))).get(5, TimeUnit.SECONDS);
                        for (int j = 0; j < 20; j++) jdbc.update("UPDATE projects SET width=width+1 WHERE id=?", id);
                    } finally { lock.release(id); }
                    return null;
                }));
            }
            for (var write : writes) write.get(30, TimeUnit.SECONDS);
            assertEquals(160, jdbc.queryForObject("SELECT SUM(width) FROM projects WHERE id LIKE ?", Integer.class, prefix+"%"));
        } finally { jdbc.update("DELETE FROM projects WHERE id LIKE ?", prefix+"%"); }
    }
}
