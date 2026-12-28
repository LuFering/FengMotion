package com.fengmotion.server.project.api;

import java.util.List;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.project.service.SourceCheckpointService;

import lombok.RequiredArgsConstructor;

/**
 * 轮次级源码检查点（Checkpoint / Diff / Revert）接口。
 *
 * <p>补齐未出片改稿阶段的可观测与回退能力：列出最近 10 轮真实文件改动、查看行级 diff 并一键回退。</p>
 */
@RestController
@RequestMapping("/api/projects/{projectId}/checkpoints")
@RequiredArgsConstructor
public class SourceCheckpointController {
    private final SourceCheckpointService checkpoints;

    @GetMapping
    public ResponseEntity<CheckpointListResponse> list(@PathVariable String projectId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new CheckpointListResponse(projectId, checkpoints.list(projectId)));
    }

    @GetMapping("/{checkpointId}/diff")
    public ResponseEntity<SourceCheckpointService.DiffResponse> diff(
            @PathVariable String projectId, @PathVariable String checkpointId) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(checkpoints.diff(projectId, checkpointId));
    }

    @PostMapping("/{checkpointId}/revert")
    public SourceCheckpointService.RevertResponse revert(
            @PathVariable String projectId, @PathVariable String checkpointId) {
        return checkpoints.revert(projectId, checkpointId);
    }

    public record CheckpointListResponse(String projectId, List<SourceCheckpointService.CheckpointRecord> items) { }
}
