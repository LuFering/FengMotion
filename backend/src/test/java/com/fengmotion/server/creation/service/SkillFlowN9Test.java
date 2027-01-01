package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/** 附件续带与简洁方向沟通上下文测试。 */
class SkillFlowN9Test {

    private static final ObjectMapper JSON = new ObjectMapper();

    private static JsonNode refs(String json) throws Exception {
        return JSON.readTree(json);
    }

    @Test
    @DisplayName("回答轮带了整片目标引用，上一轮的上传附件照样续带进本轮")
    void answerRoundKeepsPreviousUploads() throws Exception {
        JsonNode now = refs("[{\"kind\":\"project\",\"role\":\"target\",\"action\":\"workflow_modify\"}]");
        JsonNode before = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"},{\"kind\":\"reference\",\"segmentId\":\"s\"}]");
        var carried = ProjectCreationService.carryUploads(now, before);
        assertEquals(1, carried.added());
        assertEquals(2, carried.references().size());
        assertEquals(1, ProjectCreationService.countUploads(carried.references()));
        assertEquals("f1", carried.references().get(1).path("fileId").asText());
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("awaiting_info"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("failed"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("cancelled"));
        assertTrue(ProjectCreationService.shouldCarryPreviousUploads("interrupted"));
        assertFalse(ProjectCreationService.shouldCarryPreviousUploads("rendered"));
    }

    @Test
    @DisplayName("本轮已带同一文件不重复；上一轮没有附件时原样返回")
    void carryIsIdempotent() throws Exception {
        JsonNode now = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"}]");
        JsonNode before = refs("[{\"kind\":\"upload\",\"fileId\":\"f1\",\"purpose\":\"audio\"}]");
        assertEquals(0, ProjectCreationService.carryUploads(now, before).added());
        assertEquals(now, ProjectCreationService.carryUploads(now, refs("[]")).references());
        var fromNull = ProjectCreationService.carryUploads(null, before);
        assertEquals(1, fromNull.added());
        assertEquals(1, fromNull.references().size());
    }

    @Test
    @DisplayName("方向沟通附件说明保持客观简洁")
    void directionNoteMatchesReality() {
        var round = new com.fengmotion.server.creation.store.CreationTaskStore.Record("r1", "p", "s", "m", "h",
                "awaiting_info", "awaiting_info", "用这首歌做个视频", "<question-form>…", null, null, null, true,
                java.time.Instant.now(), java.time.Instant.now());
        String none = DirectionContext.instruction(List.of(round), "[form answers — direction]\n- 画幅: 9:16", 0, 0);
        assertTrue(none.contains("没有上传附件"));
        assertFalse(none.contains("假装用上了"));
        String carried = DirectionContext.instruction(List.of(round), "[form answers — direction]", 1, 1);
        assertTrue(carried.contains("已带上此前上传的 1 个文件"));
        assertFalse(carried.contains("这一轮必须开始制作，不要再提问"));
    }
}
