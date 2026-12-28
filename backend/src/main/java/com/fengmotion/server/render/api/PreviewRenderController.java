package com.fengmotion.server.render.api;

import java.nio.file.Path;
import java.util.concurrent.TimeUnit;

import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.render.service.PreviewRenderService;

import lombok.RequiredArgsConstructor;

/** 工作台视频预览区「渲染后播放」快速预渲染接口。 */
@RestController
@RequestMapping("/api/projects/{projectId}/preview-render")
@RequiredArgsConstructor
public class PreviewRenderController {
    private final PreviewRenderService service;

    @GetMapping
    public ResponseEntity<PreviewRenderService.Status> inspect(@PathVariable String projectId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(service.inspect(projectId));
    }

    @PostMapping
    public ResponseEntity<PreviewRenderService.Status> start(
            @PathVariable String projectId,
            @RequestParam(defaultValue = "false") boolean background,
            @RequestParam(required = false) String sourceHash,
            @RequestParam(required = false) String requestId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(background ? service.startBackground(projectId, sourceHash, requestId) : service.start(projectId));
    }

    @DeleteMapping
    public ResponseEntity<PreviewRenderService.Status> cancel(
            @PathVariable String projectId,
            @RequestParam(defaultValue = "false") boolean background,
            @RequestParam(required = false) String requestId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(background ? service.cancelBackground(projectId, requestId) : service.cancel(projectId));
    }

    @GetMapping("/video/{fileName}")
    public ResponseEntity<Resource> video(@PathVariable String projectId, @PathVariable String fileName) {
        Path file = service.resolveVideo(projectId, fileName);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("video/mp4"))
                .cacheControl(CacheControl.maxAge(365, TimeUnit.DAYS).cachePublic().immutable())
                .body(new FileSystemResource(file));
    }
}
