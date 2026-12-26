package com.fengmotion.server.creation.api;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.common.ApiExceptionHandler;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;

/** 冻结的 HTTP 契约：Binding|null、PUT 三字段和 DELETE 204。 */
class ProjectWorkflowBindingControllerTest {
    final ProjectWorkflowBindingService bindings = mock(ProjectWorkflowBindingService.class);
    MockMvc mvc;
    final ProjectWorkflowBindingService.Binding binding = new ProjectWorkflowBindingService.Binding(
            "wf-1", "来源工作流", "00000000-0000-4000-8000-000000000001.0123456789ab", "source-skill", "owner/repo",
            "a".repeat(40), "skills/source/SKILL.md", "00000000-0000-4000-8000-000000000001", "2026-11-28T00:00:00Z", true, null);

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.standaloneSetup(new ProjectWorkflowBindingController(bindings))
                .setControllerAdvice(new ApiExceptionHandler()).build();
    }

    @Test
    void missingBindingIsJsonNullAndReadsAreNotCached() throws Exception {
        mvc.perform(get("/api/projects/p-1/workflow-binding"))
                .andExpect(status().isOk()).andExpect(content().string("null"))
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    void acceptsOnlyTheFrozenBindingCommandAndReturnsCatalogSnapshot() throws Exception {
        when(bindings.put(eq("p-1"), any())).thenReturn(binding);
        mvc.perform(put("/api/projects/p-1/workflow-binding").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"workflowId":"wf-1","workflowName":"来源工作流","skillId":"00000000-0000-4000-8000-000000000001.0123456789ab"}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.workflowId").value("wf-1"))
                .andExpect(jsonPath("$.workflowName").value("来源工作流"))
                .andExpect(jsonPath("$.skillId").value(binding.skillId()))
                .andExpect(jsonPath("$.name").value("source-skill"))
                .andExpect(jsonPath("$.source").value("owner/repo"))
                .andExpect(jsonPath("$.commitSha").value(binding.commitSha()))
                .andExpect(jsonPath("$.skillPath").value("skills/source/SKILL.md"))
                .andExpect(jsonPath("$.packageId").value(binding.packageId()))
                .andExpect(jsonPath("$.boundAt").value(binding.boundAt()))
                .andExpect(jsonPath("$.available").value(true))
                .andExpect(jsonPath("$.unavailableReason").doesNotExist());
        verify(bindings).put("p-1", new ProjectWorkflowBindingService.Request("wf-1", "来源工作流", binding.skillId()));
    }

    @Test
    void readExposesUnavailableBindingInsteadOfReturningNull() throws Exception {
        when(bindings.read("p-1")).thenReturn(new ProjectWorkflowBindingService.Binding(binding.workflowId(), binding.workflowName(),
                binding.skillId(), binding.name(), binding.source(), binding.commitSha(), binding.skillPath(), binding.packageId(),
                binding.boundAt(), false, "来源技能已停用"));
        mvc.perform(get("/api/projects/p-1/workflow-binding"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.skillId").value(binding.skillId()))
                .andExpect(jsonPath("$.available").value(false)).andExpect(jsonPath("$.unavailableReason").value("来源技能已停用"));
    }

    @Test
    void deleteReturns204AndSyncConflictRetainsStableErrorCode() throws Exception {
        mvc.perform(delete("/api/projects/p-1/workflow-binding")).andExpect(status().isNoContent()).andExpect(content().string(""));
        verify(bindings).delete("p-1");
        when(bindings.put(eq("p-1"), any())).thenThrow(new ApiException(HttpStatus.CONFLICT, "workflow_not_synced", "工作流同步后重试"));
        mvc.perform(put("/api/projects/p-1/workflow-binding").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"workflowId\":\"wf-1\",\"workflowName\":\"来源工作流\",\"skillId\":\"" + binding.skillId() + "\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error.code").value("workflow_not_synced"));
    }

    @Test
    void conditionalPutAndDeleteForwardExpectedWorkflowId() throws Exception {
        when(bindings.put(eq("p-1"), any(), eq("wf-old"))).thenReturn(binding);
        mvc.perform(put("/api/projects/p-1/workflow-binding").param("expectedWorkflowId", "wf-old")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"workflowId":"wf-1","workflowName":"来源工作流","skillId":"%s"}
                                """.formatted(binding.skillId())))
                .andExpect(status().isOk()).andExpect(jsonPath("$.workflowId").value("wf-1"));
        verify(bindings).put("p-1", new ProjectWorkflowBindingService.Request("wf-1", "来源工作流", binding.skillId()), "wf-old");

        mvc.perform(delete("/api/projects/p-1/workflow-binding").param("expectedWorkflowId", "wf-old"))
                .andExpect(status().isNoContent());
        verify(bindings).delete("p-1", "wf-old");

        when(bindings.put(eq("p-1"), any(), eq(""))).thenThrow(new ApiException(
                HttpStatus.CONFLICT, "workflow_binding_changed", "项目默认技能已变更"));
        mvc.perform(put("/api/projects/p-1/workflow-binding").param("expectedWorkflowId", "")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"workflowId":"wf-1","workflowName":"来源工作流","skillId":"%s"}
                                """.formatted(binding.skillId())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("workflow_binding_changed"));

        doThrow(new ApiException(HttpStatus.CONFLICT, "workflow_binding_changed", "项目默认技能已变更"))
                .when(bindings).delete("p-1", "");
        mvc.perform(delete("/api/projects/p-1/workflow-binding").param("expectedWorkflowId", ""))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("workflow_binding_changed"));
    }
}
