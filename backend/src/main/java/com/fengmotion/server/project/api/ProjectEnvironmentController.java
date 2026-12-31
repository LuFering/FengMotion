package com.fengmotion.server.project.api;

import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.project.service.ProjectEnvironmentService;

import lombok.RequiredArgsConstructor;

/**
 * 项目环境上下文注入 HTTP 接口（前缀 {@code /api/projects/{projectId}/environments}）。
 */
@RestController
@RequestMapping("/api/projects/{projectId}/environments")
@RequiredArgsConstructor
public class ProjectEnvironmentController {

    private final ProjectEnvironmentService environments;

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    @GetMapping
    public ResponseEntity<ProjectEnvironmentService.ListResponse> list(@PathVariable String projectId) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(environments.list(projectId));
    }

    @PostMapping("/probe")
    public ProjectEnvironmentService.ProbeResult probe(
            @PathVariable String projectId,
            @RequestBody ProjectEnvironmentService.ProbeRequest request
    ) {
        // 校验项目存在性
        environments.list(projectId);
        return environments.probe(request == null ? null : request.sourcePath(), request == null ? null : request.kind());
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public ProjectEnvironmentService.EnvironmentView inject(
            @PathVariable String projectId,
            @RequestBody ProjectEnvironmentService.InjectRequest request
    ) {
        return environments.inject(projectId, request);
    }

    @PostMapping("/attach")
    public ProjectEnvironmentService.EnvironmentView attach(@PathVariable String projectId,
            @RequestBody com.fasterxml.jackson.databind.node.ObjectNode request) {
        return environments.attach(projectId, request);
    }

    @PostMapping("/{envId}/refresh")
    public ProjectEnvironmentService.EnvironmentView refresh(
            @PathVariable String projectId,
            @PathVariable String envId
    ) {
        return environments.refresh(projectId, envId);
    }

    @PostMapping("/{envId}/capture")
    public ProjectEnvironmentService.EnvironmentView captureLive(
            @PathVariable String projectId,
            @PathVariable String envId,
            @RequestBody(required = false) ProjectEnvironmentService.CaptureRequest request
    ) {
        return environments.captureLive(projectId, envId, request);
    }

    @PostMapping("/{envId}/{tool:env_list|env_read|env_search}")
    public com.fasterxml.jackson.databind.JsonNode query(@PathVariable String projectId, @PathVariable String envId,
            @PathVariable String tool, @RequestBody com.fasterxml.jackson.databind.JsonNode request) {
        return environments.query(projectId, envId, tool, request);
    }

    @GetMapping("/{envId}/facts")
    public com.fasterxml.jackson.databind.JsonNode facts(@PathVariable String projectId, @PathVariable String envId) {
        return environments.facts(projectId, envId);
    }

    @GetMapping(value = "/{envId}/captures/{captureId}", produces = "image/png")
    public byte[] image(@PathVariable String projectId, @PathVariable String envId, @PathVariable String captureId) {
        return environments.captureImage(projectId, envId, captureId);
    }

    @DeleteMapping("/{envId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@PathVariable String projectId, @PathVariable String envId) {
        environments.remove(projectId, envId);
    }
}
