package com.fengmotion.server.project.api;

import java.util.ArrayList;
import java.util.List;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.fengmotion.server.project.domain.ProjectTrack;
import com.fengmotion.server.project.domain.ProjectTrackClip;
import com.fengmotion.server.project.service.ProjectQueryService;
import com.fengmotion.server.project.store.ProjectTrackStore;

import lombok.RequiredArgsConstructor;

/**
 * 项目当前轨道端点。
 *
 * <p>返回的是「项目现在有哪些轨、轨上有什么」，与某一版成片的清单互相独立：
 * 前者随编辑变化，后者是出片时刻的定格。工作台在还没有成片时读这里，
 * 没有成片也不会只剩一片空白。</p>
 */
@RestController
@RequestMapping("/api/projects/{projectId}/tracks")
@RequiredArgsConstructor
public class ProjectTrackController {

    private final ProjectTrackStore tracks;
    private final ProjectQueryService projects;

    @ModelAttribute
    public void noStore(jakarta.servlet.http.HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
    }

    /**
     * 读取项目当前轨道与片段。
     *
     * @param projectId 项目 ID
     * @return 轨道及各自片段
     */
    @GetMapping
    public ResponseEntity<Tracks> read(@PathVariable String projectId) {
        projects.get(projectId);
        List<ProjectTrack> rows = tracks.tracks(projectId);
        List<ProjectTrackClip> clips = tracks.clips(projectId);
        List<Track> result = new ArrayList<>();
        for (ProjectTrack track : rows) {
            List<Clip> own = new ArrayList<>();
            for (ProjectTrackClip clip : clips) {
                if (!clip.trackId().equals(track.trackId())) continue;
                own.add(new Clip(clip.clipId(), clip.name(), clip.kind(), clip.startMs(), clip.durationMs()));
            }
            result.add(new Track(track.trackId(), track.name(), track.kind(), track.ordinal(), track.origin(), own));
        }
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Tracks(projectId, result));
    }

    /** 轨道集合。 */
    public record Tracks(String projectId, List<Track> tracks) { }

    /** 一条轨道及其片段。 */
    public record Track(String id, String name, String kind, int ordinal, String origin, List<Clip> clips) { }

    /** 轨道上的片段。 */
    public record Clip(String id, String name, String kind, long startMs, long durationMs) { }
}
