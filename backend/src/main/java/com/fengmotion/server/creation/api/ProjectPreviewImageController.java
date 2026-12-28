package com.fengmotion.server.creation.api;

import java.nio.file.Path;

import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.creation.service.SketchCollector;
import com.fengmotion.server.project.store.ProjectRepository;

import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

/**
 * 项目内受控只读预览图端点：供对话回复里的 Markdown 相对路径图片（如 {@code storyboard-preview.jpg}、{@code sketches/01.png}）安全加载。
 * 仅允许项目根目录下的真实位图（PNG / JPEG / WebP / GIF），严禁路径穿越、符号链接与隐藏目录。
 */
@RestController
@RequestMapping("/api/projects/{projectId}/preview-image")
@RequiredArgsConstructor
public class ProjectPreviewImageController {
    private final ProjectRepository projects;

    @GetMapping
    public ResponseEntity<byte[]> read(@PathVariable String projectId, @RequestParam("path") String relativePath,
                                       HttpServletResponse response) {
        var project = projects.findById(projectId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "project_not_found", "项目不存在"));
        if (project.rootPath() == null || project.rootPath().isBlank()) {
            throw new ApiException(HttpStatus.NOT_FOUND, "preview_image_not_found", "没有这张预览图");
        }
        var image = SketchCollector.readProjectPreviewImage(Path.of(project.rootPath()), relativePath)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "preview_image_not_found", "没有这张预览图"));
        response.setHeader("Cache-Control", "private, max-age=60");
        response.setHeader("X-Content-Type-Options", "nosniff");
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(image.mediaType()))
                .body(image.bytes());
    }
}
