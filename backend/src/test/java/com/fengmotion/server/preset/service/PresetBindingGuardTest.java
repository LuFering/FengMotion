package com.fengmotion.server.preset.service;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Optional;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.service.CreationJobs;
import com.fengmotion.server.creation.service.ProjectWorkflowBindingService;
import com.fengmotion.server.preset.domain.PresetMapping;
import com.fengmotion.server.preset.domain.WorkflowPreset;
import com.fengmotion.server.preset.store.WorkflowPresetRepository;
import com.fengmotion.server.project.domain.Project;
import com.fengmotion.server.project.service.ProjectOperationLock;
import com.fengmotion.server.project.store.ProjectRepository;
import com.fengmotion.server.skill.store.SkillPackageRepository;
import com.fengmotion.server.workflow.service.WorkflowDraftService;

class PresetBindingGuardTest {
    @TempDir Path root;

    @Test
    void oldWorkflowCannotApplyDifferentPresetOverNewBindingAndExplicitUnbindOpensReplacement() throws Exception {
        ObjectMapper json = new ObjectMapper();
        ProjectRepository projects = mock(ProjectRepository.class);
        WorkflowPresetRepository presets = mock(WorkflowPresetRepository.class);
        SkillPackageRepository packages = mock(SkillPackageRepository.class);
        WorkflowDraftService drafts = mock(WorkflowDraftService.class);
        CreationJobs jobs = mock(CreationJobs.class);
        ProjectOperationLock operations = new ProjectOperationLock();
        var service = new PresetApplyService(projects, presets, packages, drafts, operations, jobs, json);
        when(projects.findById("p-1")).thenReturn(Optional.of(new Project("p-1", "project", "general", null, root.toString(), Instant.now())));
        WorkflowPreset preset = mock(WorkflowPreset.class);
        when(preset.status()).thenReturn(WorkflowPreset.ACTIVE);
        when(preset.skillPackageId()).thenReturn("00000000-0000-4000-8000-000000000002");
        when(presets.findById("old-preset")).thenReturn(Optional.of(preset));
        Files.createDirectories(root.resolve(".fengmotion"));
        var binding = new ProjectWorkflowBindingService.Binding("new-workflow", "新工作流",
                "00000000-0000-4000-8000-000000000001.0123456789ab", "new-skill", "owner/new", "a".repeat(40),
                "skills/new/SKILL.md", "00000000-0000-4000-8000-000000000001", Instant.now().toString(), true, null);
        Files.writeString(root.resolve(".fengmotion/workflow-binding.json"), json.writeValueAsString(binding));
        Files.writeString(root.resolve("skill-guide.md"), "旧指引保留");
        Files.writeString(root.resolve(".fengmotion/preset.json"), "旧凭据保留");
        Files.writeString(root.resolve("lookdev-brief.md"), "用户确认方向");

        var failure = assertThrows(ApiException.class, () -> service.apply("p-1", "old-preset"));
        assertEquals("workflow_binding_conflict", failure.getCode());
        assertEquals("旧指引保留", Files.readString(root.resolve("skill-guide.md")));
        assertEquals("旧凭据保留", Files.readString(root.resolve(".fengmotion/preset.json")));
        assertEquals("用户确认方向", Files.readString(root.resolve("lookdev-brief.md")));
        assertFalse(operations.isBusy("p-1"));
        verify(packages, never()).findById(anyString());
        verifyNoInteractions(drafts);

        // 明确替换出口仍存在：删除独立绑定后，可以重新应用已启用的旧预设。
        Files.delete(root.resolve(".fengmotion/workflow-binding.json"));
        PresetMapping mapping = mock(PresetMapping.class);
        when(preset.mapping()).thenReturn(mapping);
        when(preset.id()).thenReturn("old-preset");
        when(preset.name()).thenReturn("旧预设");
        when(preset.sourceRepo()).thenReturn("owner/old");
        when(preset.commitSha()).thenReturn("b".repeat(40));
        when(preset.skillPath()).thenReturn("skills/old/SKILL.md");
        when(mapping.name()).thenReturn("旧预设");
        when(mapping.description()).thenReturn("显式替换后恢复旧方法");
        assertEquals("old-preset", service.apply("p-1", "old-preset").presetId());
        assertTrue(Files.readString(root.resolve("skill-guide.md")).contains("显式替换后恢复旧方法"));
        assertFalse(operations.isBusy("p-1"));
    }
}
