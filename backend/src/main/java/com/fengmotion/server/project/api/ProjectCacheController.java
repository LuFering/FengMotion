package com.fengmotion.server.project.api;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.project.service.ArtifactMaintenance;
import com.fengmotion.server.project.store.ProjectRepository;
import java.nio.file.Path;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequiredArgsConstructor
@RequestMapping("/api/projects/{projectId}/cache")
public class ProjectCacheController {
    private final ArtifactMaintenance maintenance;
    private final ProjectRepository projects;

    @GetMapping
    public ResponseEntity<ArtifactMaintenance.CacheStats> inspect(@PathVariable String projectId) {
        return cache(projectId, false);
    }

    @DeleteMapping
    public ResponseEntity<ArtifactMaintenance.CacheStats> clear(@PathVariable String projectId) {
        return cache(projectId, true);
    }

    private ResponseEntity<ArtifactMaintenance.CacheStats> cache(String id, boolean clear) {
        var project = projects.findById(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) {
            throw new ApiException(HttpStatus.CONFLICT, "project_root_missing", "项目目录不可用");
        }
        var root = Path.of(project.rootPath()).toAbsolutePath().normalize();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(maintenance.cache(id, root, clear));
    }
}
