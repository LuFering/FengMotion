package com.fengmotion.server.creation.service;

import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;

import org.springframework.stereotype.Service;

import com.fengmotion.server.project.domain.WorkflowBindingReferenceGuard;
import com.fengmotion.server.project.store.ProjectRepository;

import lombok.RequiredArgsConstructor;

/** 读取项目绑定凭据，供本机文档写入前核对引用；不启动制作，也不改写任何记录。 */
@Service
@RequiredArgsConstructor
public class ProjectWorkflowBindingDocumentGuard implements WorkflowBindingReferenceGuard {
    private final ProjectRepository projects;

    @Override
    public boolean referencesWorkflow(String projectId, String workflowId) {
        if (workflowId == null || workflowId.isBlank() || projectId == null || projectId.isBlank()) return false;
        var project = projects.findById(projectId).orElse(null);
        if (project == null || project.rootPath() == null || project.rootPath().isBlank()) return false;
        Path root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        if (Files.isSymbolicLink(root) || !Files.isDirectory(root, LinkOption.NOFOLLOW_LINKS)) return false;
        return ProjectWorkflowBindingService.readStored(root)
                .map(binding -> workflowId.equals(binding.workflowId()))
                .orElse(false);
    }
}
