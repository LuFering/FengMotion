package com.fengmotion.server.creation.api;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.domain.CreateRequest;
import com.fengmotion.server.creation.store.CreationProgressStore;
import com.fengmotion.server.harness.client.ApprovalHandler.Operation;
import com.fengmotion.server.harness.domain.PermissionMode;
import java.util.List;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@ActiveProfiles("test")
@AutoConfigureMockMvc
class ApprovalApiTest {
    @Autowired MockMvc mvc;
    @Autowired CreationProgressStore progress;
    @Autowired ObjectMapper json;

    @Test void missingProjectIsJson404BeforeOpeningStreams() throws Exception {
        for (String route : List.of("bot-tasks/stream", "creation-progress/stream?sessionId=s")) {
            mvc.perform(get("/api/projects/missing-project/" + route).accept("text/event-stream"))
                    .andExpect(status().isNotFound()).andExpect(request().asyncNotStarted())
                    .andExpect(jsonPath("$.error.code").value("not_found"));
        }
    }

    @Test void compatibilityAndPlanFirst() throws Exception {
        assertEquals(PermissionMode.PLAN, json.readValue("{\"outputMode\":\"ask\"}", CreateRequest.class).permission());
        assertEquals(PermissionMode.PLAN, json.readValue("{\"outputMode\":\"draft\",\"permissionMode\":\"plan\"}", CreateRequest.class).permission());
        assertEquals(PermissionMode.FULL_ACCESS, json.readValue("{}", CreateRequest.class).permission());
        // 不再根据自然语言正则硬切只读模式：只有显式 ask / plan 才进入只读。
        for (String text : List.of("先出方案", "先制订一个准确方案", "先制定方案，不要改", "先给我看方案，不要开始制作")) {
            var req = json.treeToValue(json.createObjectNode().put("intent", text).put("outputMode", "draft")
                    .put("permissionMode", "full_access"), CreateRequest.class);
            req.validateOutputMode();
            assertFalse(req.askOnly());
            assertTrue(req.draftOnly());
        }
        var explicitPlan = json.treeToValue(json.createObjectNode().put("intent", "先给我看方案").put("outputMode", "draft")
                .put("permissionMode", "plan").put("botDispatch", true), CreateRequest.class);
        explicitPlan.validateOutputMode();
        assertTrue(explicitPlan.askOnly());
        assertFalse(explicitPlan.draftOnly());
        for (var mode : PermissionMode.values()) {
            var req = json.treeToValue(json.createObjectNode().put("permissionMode", mode.wire())
                    .put("requestId", "turn").put("sessionId", "session").put("harness", "codex"), CreateRequest.class);
            req.validateOutputMode();
            assertEquals(mode, req.withSkill("auto").withSkillStep(null).engineSelection().permissionMode());
        }
        var dsh = json.readValue("{\"permissionMode\":\"auto\",\"harness\":\"dsh-sdk\"}", CreateRequest.class);
        assertEquals("capability_unavailable", assertThrows(ApiException.class, dsh::validateOutputMode).getCode());
        mvc.perform(post("/api/projects/p/creation-jobs").contentType("application/json")
                .content("{\"permissionMode\":\"AUTO\",\"requestId\":\"invalid\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error.code").value("validation_error"));
    }

    @Test void snapshotReplayOwnershipAndExactlyOnce() throws Exception {
        progress.begin("p", "s", "r");
        var frames = new LinkedBlockingQueue<CreationProgressStore.StreamEvent>();
        try (var sub = progress.subscribe("p", "s", frames::add);
             var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var initial = frames.remove();
            var task = pool.submit(() -> progress.approvals("p", "r").await(
                    new Operation("command", "Bash", "", List.of(), "pwd", "pwd")));
            try {
                var event = frames.poll(2, TimeUnit.SECONDS);
                assertTrue(event.snapshot().awaitingApproval());
                var item = event.snapshot().pendingApprovals().getFirst();
                assertNull(progress.get("p", "other"));
                mvc.perform(get("/api/creation-approvals"))
                        .andExpect(jsonPath("$[0].approvalId").value(item.approvalId()))
                        .andExpect(jsonPath("$[0].command").doesNotExist());
                mvc.perform(get("/api/projects/p/creation-progress?sessionId=s"))
                        .andExpect(jsonPath("$.pendingApprovals[0].approvalId").value(item.approvalId()));
                try (var replay = progress.subscribe("p", "s", "r:" + initial.seq(), frames::add)) {
                    assertEquals(event.snapshot(), frames.remove().snapshot());
                }
                String path = "/api/projects/{project}/creation-jobs/{request}/approvals/{id}";
                for (var ids : List.of(List.of("x","r"), List.of("p","x")))
                    mvc.perform(post(path, ids.getFirst(), ids.getLast(), item.approvalId()).contentType("application/json")
                            .content("{\"decision\":\"allow_once\"}")).andExpect(status().isConflict());
                mvc.perform(post(path, "p", "r", item.approvalId()).contentType("application/json")
                        .content("{\"decision\":\"wrong\"}")).andExpect(status().isBadRequest());
                for (int n = 0; n < 2; n++)
                    mvc.perform(post(path, "p", "r", item.approvalId()).contentType("application/json")
                            .content("{\"decision\":\"deny\",\"reason\":\"先等等\"}"))
                            .andExpect(n == 0 ? status().isNoContent() : status().isConflict());
                assertEquals("先等等", task.get(1, TimeUnit.SECONDS).reason());
                assertFalse(frames.remove().snapshot().awaitingApproval());
                assertTrue(progress.waitingTurns().isEmpty());
            } finally { progress.finish("p", "r"); }
        }
    }
}
