package com.fengmotion.server.creation.service;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class CorrectionFilterTest {
    @Test
    void onlyRealCorrectionsAreRecorded() {
        assertTrue(ProjectCreationService.isRealCorrection("背景太暗了，女主换成短发"));
        assertTrue(ProjectCreationService.isRealCorrection("继续，但是把霓虹去掉"));
        assertFalse(ProjectCreationService.isRealCorrection("继续"));
        assertFalse(ProjectCreationService.isRealCorrection("可以。"));
        assertFalse(ProjectCreationService.isRealCorrection("按推荐做"));
        assertFalse(ProjectCreationService.isRealCorrection("你看着办"));
        assertFalse(ProjectCreationService.isRealCorrection("[form answers — direction]\n- 画幅: 横屏"));
        assertFalse(ProjectCreationService.isRealCorrection("  "));
        assertFalse(ProjectCreationService.isRealCorrection(null));
    }

    @Test
    void projectSpecNoteFormatsOnlyConfiguredSpecs() {
        var now = java.time.Instant.now();
        var empty = new com.fengmotion.server.project.domain.Project("p1", "空项目", null, null, "/tmp/p1", now);
        assertEquals("", ProjectCreationService.projectSpecNote(empty));

        var configured = new com.fengmotion.server.project.domain.Project(
                "p2", "竖屏短片", null, 20000L, "/tmp/p2", now, 1080, 1920, 29.97);
        String note = ProjectCreationService.projectSpecNote(configured);
        assertTrue(note.contains("1080×1920"));
        assertTrue(note.contains("29.97 fps"));
        assertTrue(note.contains("20 秒"));
    }
}
