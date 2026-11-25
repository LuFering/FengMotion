package com.fengmotion.server.fx.api;

import java.io.IOException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import com.fengmotion.server.common.ApiException;
import com.fengmotion.server.fx.service.preview.FxImportStills;
import com.fengmotion.server.fx.service.preview.FxPreviewRenderJobs;
import com.fengmotion.server.fx.service.preview.FxPreviewRuntime.Scene;
import com.fengmotion.server.fx.service.preview.FxPreviewStore;
import lombok.RequiredArgsConstructor;

/**
 * 特效卡片预览视频：后台渲染队列与视频文件。
 *
 * <ul>
 *   <li>{@code GET  /previews} 状态快照（批量进度、当前渲染、已缓存数量与体积、有状态的条目）</li>
 *   <li>{@code POST /previews/request} 悬停 / 详情页单条：排到队列最前</li>
 *   <li>{@code POST /previews/batch} 批量渲染（items 为空 = 全部未生成或待更新）；pause / resume / cancel</li>
 *   <li>{@code DELETE /previews/cache} 清除全部已渲染视频（只在用户点按钮时）</li>
 *   <li>{@code GET  /previews/files/{name}} 视频本身；文件名含指纹，按 immutable 缓存，支持 Range</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/fx-techniques/previews")
@RequiredArgsConstructor
public class FxPreviewController {
    private final FxPreviewRenderJobs jobs;
    private final FxPreviewStore store;
    private final FxImportStills stills;

    public record SceneRef(String project, String path) { }
    public record BatchRequest(List<SceneRef> items) { }

    /* 状态接口不缓存；视频文件名含指纹，按 immutable 缓存。
       不能先统一写 no-store 再覆盖：实测两条 Cache-Control 会同时发出，浏览器按 no-store 处理，每次重下。 */
    @ModelAttribute
    public void noCache(jakarta.servlet.http.HttpServletRequest request, HttpServletResponse response) {
        String uri = request.getRequestURI();
        if (!uri.contains("/previews/files/") && !uri.contains("/previews/stills/")) response.setHeader("Cache-Control", "no-store");
    }

    @GetMapping
    public FxPreviewRenderJobs.Snapshot snapshot() { return jobs.snapshot(); }

    @PostMapping("/request")
    public FxPreviewRenderJobs.Item request(@RequestBody SceneRef ref) {
        if (ref == null) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "缺少 project 或 path");
        return jobs.request(ref.project(), ref.path());
    }

    @PostMapping("/batch")
    public FxPreviewRenderJobs.Batch batch(@RequestBody(required = false) BatchRequest request) {
        List<Scene> refs = request == null || request.items() == null ? List.of() : request.items().stream()
                .filter(ref -> ref != null && ref.project() != null && ref.path() != null)
                .map(ref -> new Scene(FxPreviewStore.key(ref.project(), ref.path()), ref.project(), ref.path(), null))
                .toList();
        if (request != null && request.items() != null && !request.items().isEmpty() && refs.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "validation_error", "items 里没有有效的 project/path");
        }
        return jobs.startBatch(refs);
    }

    @PostMapping("/batch/pause")
    public FxPreviewRenderJobs.Batch pause() { return jobs.pause(); }

    @PostMapping("/batch/resume")
    public FxPreviewRenderJobs.Batch resume() { return jobs.resume(); }

    @PostMapping("/batch/cancel")
    public FxPreviewRenderJobs.Batch cancel() { return jobs.cancelBatch(); }

    @DeleteMapping("/cache")
    public Map<String, Integer> clear() throws IOException { return Map.of("removed", jobs.clearCache()); }

    /** 导入 TSX 的静帧；文件名含源码哈希，同样按 immutable 缓存。 */
    @GetMapping("/stills/{name}")
    public ResponseEntity<Resource> still(@PathVariable String name) {
        var file = stills.file(name).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "静帧不存在"));
        return ResponseEntity.ok()
                .contentType(MediaType.IMAGE_JPEG)
                .cacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable())
                .body(new FileSystemResource(file));
    }

    @GetMapping("/files/{name}")
    public ResponseEntity<Resource> file(@PathVariable String name) {
        var file = store.file(name).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "not_found", "预览视频不存在"));
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("video/mp4"))
                .cacheControl(CacheControl.maxAge(Duration.ofDays(365)).cachePrivate().immutable())
                .body(new FileSystemResource(file));
    }
}
