package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.ObjectMapper;

/** 创作任务保存回复时带的出片结论：形状同对话流 render 帧，只追问时没有结论。 */
class CreationRenderConclusionTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test void renderedCarriesVersionAndArtifact() throws Exception {
        assertEquals(json.readTree("{\"state\":\"rendered\",\"version\":3,\"artifactPath\":\"renders/v3.mp4\",\"message\":\"已出片 v3。\"}").toString(),
                ProjectCreationService.conclusionOf("rendered", 3L, "renders/v3.mp4").toString());
    }

    @Test void editedOmitsVersionAndArtifact() throws Exception {
        var edited = ProjectCreationService.conclusionOf("edited", null, null);
        assertEquals("edited", edited.path("state").asText());
        assertNull(edited.get("version"));
        assertNull(edited.get("artifactPath"));
    }

    @Test void awaitingInfoAndFailedTasksHaveNoReconstructedConclusion() {
        assertNull(ProjectCreationService.conclusionOf("awaiting_info", null, null), "只追问不改工程，没有出片结论");
        assertNull(ProjectCreationService.conclusionOf("rendered", null, null), "没有版本号不能声称已出片");
    }

    @Test void failedConclusionKeepsOnlyStateAndMessage() throws Exception {
        assertEquals(json.readTree("{\"state\":\"failed\",\"message\":\"出片失败：超时\"}"),
                ProjectCreationService.renderConclusion("failed", null, null, "出片失败：超时"));
    }
}
