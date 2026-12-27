package com.fengmotion.server.creation.service;

import com.fengmotion.server.creation.store.CreationTaskStore;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.domain.CreationSessionAccess;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.LocalStateStore;
import com.fengmotion.server.project.store.ProjectRepository;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** 排队如实：占满四个核心线程，第五、六条排队时给出前面还有几个，取消/前面完成后递减，开跑后转为运行。 */
class CreationJobsQueueTest {
    @TempDir Path dir;

    private static CreateRequest draft(String id) {
        return new CreateRequest("edit", null, null, null, null, id, null, null, null, null, null, null, null, "draft");
    }

    @Test void queuePositionCountsOnlyWaitingJobsAheadAndAdvances() throws Exception {
        var jdbc = new JdbcTemplate(new DriverManagerDataSource("jdbc:sqlite:" + dir.resolve("queue.db")));
        var json = new ObjectMapper();
        var store = new LocalStateStore(jdbc, json);
        var init = LocalStateStore.class.getDeclaredMethod("init"); init.setAccessible(true); init.invoke(store);
        var creation = mock(ProjectCreationService.class);
        var projects = mock(ProjectRepository.class);
        when(projects.findById(anyString())).thenAnswer(i -> Optional.of(new Project(i.getArgument(0), "Draft", null, null, dir.toString(), Instant.now())));
        // 先占满四个核心线程，后面的 c、d 才是真正等待中的任务。
        var running = List.of("a", "b", "worker3", "worker4");
        var ids = new java.util.ArrayList<>(running);
        ids.addAll(List.of("c", "d"));
        var gates = new java.util.concurrent.ConcurrentHashMap<String, CountDownLatch>();
        for (String id : ids) gates.put(id, new CountDownLatch(1));
        var entered = new java.util.concurrent.ConcurrentHashMap<String, CountDownLatch>();
        for (String id : ids) entered.put(id, new CountDownLatch(1));
        when(creation.createDraft(anyString(), any())).thenAnswer(i -> {
            String id = ((CreateRequest) i.getArgument(1)).requestId();
            entered.get(id).countDown();
            gates.get(id).await(5, TimeUnit.SECONDS);
            return new ProjectCreationService.CreateOutcome("edited", "done", 1, null, null, null, List.of());
        });
        var operations = new ProjectOperationLock();
        var preempted = new CountDownLatch(1);
        var jobs = new CreationJobs(store, mock(CreationTaskStore.class), creation, projects, mock(CreationSessionAccess.class), json, operations);
        try (var background = operations.participateBackground("p-c", preempted::countDown)) {
            for (String id : ids) jobs.submit("p-" + id, draft(id));
            for (String id : running) assertTrue(entered.get(id).await(3, TimeUnit.SECONDS), id);

            // 任务记录由 ProjectCreationService 写入，这里是 mock，state 停在 accepted；是否开跑看 queued / startedAt
            var a = jobs.get("p-a", "a");
            assertEquals(Boolean.FALSE, a.queued());
            assertNull(a.queueAhead());
            assertNotNull(a.startedAt());

            var c = jobs.get("p-c", "c");
            assertEquals("accepted", c.state(), "state 语义不变，排队走附加字段");
            assertEquals(Boolean.TRUE, c.queued());
            assertEquals(0, c.queueAhead());
            assertEquals(0, preempted.getCount(), "入队即通知停止后台预览");
            assertThrows(com.fengmotion.server.common.ApiException.class,
                    () -> operations.participateBackground("p-c", () -> {}));
            assertNull(c.startedAt());
            assertNull(c.progressFrame());
            assertEquals(1, jobs.get("p-d", "d").queueAhead());
            assertTrue(jobs.progressFrame("p-c", "c").isEmpty(), "排队中没有过程画面");

            assertEquals("cancelled", jobs.cancel("p-c", "c").state());
            try (var next = operations.participateBackground("p-c", () -> {})) { assertNotNull(next); }
            assertNull(jobs.get("p-c", "c").queued(), "结束后不再带排队字段");
            assertEquals(0, jobs.get("p-d", "d").queueAhead(), "前面的取消后递减");

            gates.get("a").countDown();
            assertTrue(entered.get("d").await(3, TimeUnit.SECONDS), "前面完成后转为运行");
            CreationJobs.Job d = null;
            for (int i = 0; i < 100; i++) { d = jobs.get("p-d", "d"); if (Boolean.FALSE.equals(d.queued())) break; Thread.sleep(10); }
            assertEquals(Boolean.FALSE, d.queued());
            assertNull(d.queueAhead());
            assertNotNull(d.startedAt());

            CreationJobs.Job doneA = null;
            for (int i = 0; i < 100; i++) { doneA = jobs.get("p-a", "a"); if (doneA.state().equals("edited")) break; Thread.sleep(10); }
            assertEquals("edited", doneA.state());
            assertNull(doneA.queued());
            assertNull(doneA.startedAt());
            assertTrue(jobs.progressFrame("p-a", "a").isEmpty(), "任务结束后过程画面一律不存在");
        } finally {
            gates.values().forEach(CountDownLatch::countDown);
            jobs.close();
        }
    }
}
